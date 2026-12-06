// 브라우저 점검 뼈대 — 임시 정적 서버 + headless Chrome(CDP) 붙이기 (T009 검수 도구).
//
// 왜 따로 있나 — `npm test` 는 HTML 글자와 계산 엔진만 봅니다. **고른 값이 화면에 흘러가는지,
// 자료가 실제로 내려오는지, 눌렀을 때 숫자가 나오는지는 브라우저가 아니면 알 수 없습니다.**
// Chrome 이 필요하므로 `npm test` 에는 넣지 않습니다(CI 에서 깨지면 안 되니까).
//
// 이 파일에는 **점검 내용이 없습니다** — 서버·브라우저를 붙였다 떼는 일만 합니다.
// 실제 점검은 `check-decision.mjs`(/decision), `check-home.mjs`(첫 화면) 가 각각 적습니다.
// 두 점검기가 같은 뼈대를 쓰므로, 한쪽에서 고친 붙이기 방식이 다른 쪽에도 그대로 적용됩니다.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

export const wait = ms => new Promise(r => setTimeout(r, ms));

export const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p => fs.existsSync(p));

const TYPE = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.ico': 'image/x-icon',
};

/**
 * 폴더를 그대로 내주는 임시 서버 — 배포 환경과 같은 절대경로(`/decision-index.json`)를 쓰기 위해.
 * 밖으로 새 나가지 않도록 폴더 밖 경로는 404 로 막습니다.
 */
export function serve(dir) {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (!path.extname(p) && !p.endsWith('/')) p += '/';
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(dir, p);
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('no'); return; }
    res.writeHead(200, { 'content-type': TYPE[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ srv, port: srv.address().port })));
}

/**
 * Chrome 을 띄워 CDP 로 붙습니다.
 * `logs` 에 **콘솔 오류와 예외를 모읍니다** — 화면은 멀쩡해 보이면서 반쪽만 도는 일이 흔해서,
 * 하나라도 놓치면 점검이 거짓 통과를 냅니다.
 * 점검기를 동시에 돌릴 수 있도록 `port`·`profile` 을 받습니다(같이 쓰면 서로 물립니다).
 */
export async function connect({ headless = true, port = 9333, profile = 'jinga-check' } = {}) {
  if (!CHROME) throw new Error('Chrome 을 찾지 못했습니다');
  const chrome = spawn(CHROME, [...(headless ? ['--headless=new'] : []), `--remote-debugging-port=${port}`,
    '--disable-gpu', '--hide-scrollbars', '--window-size=1200,1000',
    '--user-data-dir=' + (process.env.TEMP || '/tmp') + '/' + profile, '--no-first-run', 'about:blank'],
    { stdio: 'ignore' });
  const get = async p => {
    for (let i = 0; i < 60; i++) { try { return await (await fetch(`http://127.0.0.1:${port}${p}`)).json(); } catch { await wait(300); } }
    throw new Error('Chrome 에 붙지 못했습니다');
  };
  const target = (await get('/json/list')).find(t => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  let id = 0; const pending = new Map(); const logs = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
      logs.push(`[${m.params.type}] ${(m.params.args || []).map(a => a.value ?? a.description ?? '').join(' ')}`);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      logs.push(`[예외] ${m.params.exceptionDetails.text} ${m.params.exceptionDetails.exception?.description || ''}`);
    }
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  return { send, logs, close: () => { try { ws.close(); } catch { /* 이미 닫힘 */ } chrome.kill(); } };
}

/** 페이지에서 식을 실행해 값을 가져옵니다. 스크립트가 터지면 조용히 null 을 주지 않고 던집니다. */
export const ev = async (send, expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  const err = r.result && r.result.exceptionDetails;
  if (err) {
    // `.text` 는 늘 "Uncaught" 입니다 — 실제 메시지는 exception.description 에 있습니다
    const why = (err.exception && (err.exception.description || err.exception.value)) || err.text || '알 수 없음';
    const at = err.lineNumber != null ? ` (식 ${err.lineNumber + 1}번째 줄)` : '';
    throw new Error(`스크립트 오류${at}: ${String(why).slice(0, 180)}`);
  }
  return r.result && r.result.result ? r.result.result.value : null;
};

/** 어떤 식이 참이 될 때까지 기다립니다(최대 tries × gap). 끝내 안 되면 마지막 값을 돌려줍니다. */
export async function until(send, expr, { tries = 50, gap = 200 } = {}) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    last = await ev(send, expr);
    if (last) return last;
    await wait(gap);
  }
  return last;
}

/** 점검 결과 모으기 — 한 줄씩 찍고, 끝에 몇 개 통과했는지 셉니다. */
export function tally() {
  const checks = [];
  const ok = (name, pass, detail = '') => {
    checks.push({ name, pass: !!pass, detail });
    console.log(`  ${pass ? '✔' : '✘'} ${name}${detail ? ` — ${detail}` : ''}`);
  };
  const done = () => {
    const pass = checks.filter(c => c.pass).length;
    console.log(`\n${pass}/${checks.length} 통과`);
    const bad = checks.filter(c => !c.pass);
    if (bad.length) console.log('안 된 것: ' + bad.map(c => c.name).join(' · '));
    return { pass, total: checks.length, failed: bad };
  };
  return { ok, checks, done };
}

/**
 * 읽을 수 있는지 재는 공통 자 — 명암비·글자 크기·가장 작은 글씨를 한 번에.
 *
 * 왜 공통으로 두나 — 첫 화면과 /decision 이 **같은 자**를 써야 합니다.
 * 한쪽에만 있던 자가 틀려서, 멀쩡한 화면을 미달 8곳으로 잘못 신고했습니다(2026-12-06).
 *
 * 배경을 구할 때 두 가지를 놓치면 자가 거짓말을 합니다:
 *  ① `rgba(255,255,255,.1)` 처럼 **반투명한 배경** — 알파를 무시하면 흰 배경으로 읽습니다.
 *  ② `linear-gradient(...)` 로 깐 배경 — `backgroundColor` 가 투명이라 **아예 지나칩니다.**
 *    `/decision` 의 `.hero` 가 네이비 그라데이션인데, 그걸 지나쳐 본문 배경(#F1F3F5)을 읽고
 *    네이비 위의 흰 글자를 「흰 바탕의 흰 글자」로 신고했습니다 — 화면은 멀쩡했습니다.
 *
 * 그래서 위에서 아래로 **겹쳐 계산**하고, 그라데이션은 색 멈춤마다 후보를 만들어
 * **가장 불리한 쪽**으로 판정합니다. 배경이 사진·아이콘(url(...))이면 색을 알 수 없으므로
 * 조용히 통과시키지 않고 `unknown` 으로 세어 돌려줍니다.
 */
export const A11Y_JS = String.raw`(function(){
  var lum = function(c){ var f = c.map(function(v){ v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  var rgba = function(s){ var m = String(s || '').match(/-?[\d.]+/g);
    if (!m || m.length < 3) return null;
    return [Number(m[0]), Number(m[1]), Number(m[2]), m.length > 3 ? Number(m[3]) : 1]; };
  var hex = function(h){ h = h.slice(1);
    if (h.length === 3 || h.length === 4) h = h.split('').map(function(x){ return x + x; }).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    var n = [0, 2, 4].map(function(i){ return parseInt(h.substr(i, 2), 16); });
    n.push(h.length === 8 ? parseInt(h.substr(6, 2), 16) / 255 : 1);
    return n; };
  // 그라데이션 안의 색 멈춤들
  var stops = function(img){
    var out = [], re = /rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}\b/g, m;
    while ((m = re.exec(img))) { var c = m[0][0] === '#' ? hex(m[0]) : rgba(m[0]); if (c && c[3] > 0) out.push(c); }
    return out; };
  var over = function(fg, bg){ return fg[3] >= 1 ? fg.slice(0, 3)
    : [0, 1, 2].map(function(i){ return fg[i] * fg[3] + bg[i] * (1 - fg[3]); }); };

  // 배경 후보들 — 그라데이션이 끼면 멈춤마다 갈라집니다
  var bgCands = function(e){
    var layers = [], n = e, photo = false;
    for (; n && n !== document.documentElement; n = n.parentElement) {
      var cs = getComputedStyle(n);
      var img = cs.backgroundImage;
      if (img && img !== 'none') {
        var st = stops(img);
        if (st.length) layers.push({ grad: st });
        else if (/url\(/.test(img)) photo = true;        // 사진·아이콘은 색을 알 수 없습니다
      }
      var c = rgba(cs.backgroundColor);
      if (c && c[3] > 0) layers.push({ solid: c });
    }
    var root = rgba(getComputedStyle(document.documentElement).backgroundColor);
    layers.push({ solid: root && root[3] > 0 ? root : [255, 255, 255, 1] });
    layers.reverse();                                     // 아래에서 위로 겹칩니다
    var cands = [[255, 255, 255]];
    for (var i = 0; i < layers.length; i++) {
      var L = layers[i];
      if (L.solid) {
        cands = L.solid[3] >= 1 ? [L.solid.slice(0, 3)]
          : cands.map(function(b){ return over(L.solid, b); });
      } else {
        var next = [];
        for (var a = 0; a < cands.length; a++)
          for (var b2 = 0; b2 < L.grad.length && b2 < 6; b2++) next.push(over(L.grad[b2], cands[a]));
        cands = next.slice(0, 12);
      }
    }
    return { cands: cands, photo: photo }; };

  var bad = [], unknown = 0, small = 0, all = 0, tiniest = 99;
  var nodes = document.querySelectorAll('body *');
  for (var i = 0; i < nodes.length; i++) {
    var e = nodes[i], own = '';
    for (var k = 0; k < e.childNodes.length; k++) {
      var t = e.childNodes[k];
      if (t.nodeType === 3 && t.textContent.trim()) own += t.textContent.trim();
    }
    if (!own) continue;
    var cs2 = getComputedStyle(e);
    if (cs2.display === 'none' || cs2.visibility === 'hidden' || Number(cs2.opacity) === 0) continue;
    var r = e.getBoundingClientRect();
    if (r.height <= 2 || !r.width) continue;               // 스크린리더 전용(h=1) 은 볼 대상이 아닙니다
    var px = parseFloat(cs2.fontSize);
    all += own.length; if (px < 14) small += own.length;
    if (px < tiniest) tiniest = px;
    if (own.length < 4) continue;
    var fgc = rgba(cs2.color); if (!fgc) continue;
    var got = bgCands(e);
    var worst = 99, wbg = null;
    for (var j = 0; j < got.cands.length; j++) {
      var bg = got.cands[j], fg = over(fgc, bg);
      var L1 = lum(fg), L2 = lum(bg);
      var ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      if (ratio < worst) { worst = ratio; wbg = bg; }
    }
    var big = px >= 18.66 || (px >= 14 && Number(cs2.fontWeight) >= 700);
    if (worst >= (big ? 3 : 4.5)) continue;
    if (got.photo) { unknown++; continue; }                // 사진 배경은 재지 못했습니다 — 따로 셉니다
    var h2 = function(c){ return '#' + c.map(function(v){ return Math.round(v).toString(16).padStart(2, '0'); }).join(''); };
    bad.push(Math.round(worst * 100) / 100 + ' ' + Math.round(px) + 'px ' + h2(fgc.slice(0, 3)) + ' on ' + h2(wbg) +
      ' "' + own.slice(0, 24) + '"');
  }
  return JSON.stringify({ bad: bad.slice(0, 6), n: bad.length, unknown: unknown,
    smallPct: all ? Math.round(small / all * 1000) / 10 : 0, tiniest: Math.round(tiniest * 10) / 10 });
})()`;
