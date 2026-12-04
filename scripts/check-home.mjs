// 첫 화면(site/public/index.html)이 **진짜 브라우저에서 도는지** 확인합니다.
//   node scripts/check-home.mjs --headless      조용히
//   node scripts/check-home.mjs                 창을 띄워서
//   node scripts/check-home.mjs --live          배포된 사이트를 봄
//
// 왜 생겼나 — 첫 화면은 이 서비스의 **주 화면인데 브라우저 점검이 아예 없었습니다.**
// 415KB 짜리 HTML 안의 인라인 스크립트는 `node --check` 로 볼 수 없고, `npm test` 는 글자만 봅니다.
// 2026-11-26 에 전세가율을 붙이다 `'</td>'+` 뒤에 `})()` 가 와서 **스크립트 전체가 죽는** 오류를 냈는데,
// 그때 이것이 없어 배포 빌드의 압축 실패 메시지로 겨우 알아챘습니다.
//
// 뼈대(서버·Chrome 붙이기)는 `scripts/_browser.mjs` 를 씁니다 — check-decision.mjs 와 같은 것.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, connect, ev, until, tally, wait, CHROME } from './_browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(ROOT, 'site', 'public');
const HEADLESS = process.argv.includes('--headless');
const LIVE = process.argv.includes('--live');

async function main() {
  if (!CHROME) { console.error('Chrome 을 찾지 못해 건너뜁니다'); process.exit(0); }
  const { srv, port } = LIVE ? { srv: { close() {} }, port: 0 } : await serve(PUB);
  const url = LIVE ? 'https://jinga-retech.vercel.app/' : `http://127.0.0.1:${port}/`;
  console.log(`\n첫 화면 점검 — ${url}${HEADLESS ? ' (headless)' : ''}\n`);

  const cdp = await connect({ headless: HEADLESS, port: 9334, profile: 'jinga-checkhome' });
  const { send, logs } = cdp;
  const { ok, done } = tally();

  try {
    await send('Page.navigate', { url });

    // ① 아예 뜨는가 — 스크립트가 죽으면 여기서 멈춥니다
    const title = await until(send, `document.title || ''`);
    ok('화면이 떴다', !!title, title ? String(title).slice(0, 40) : '제목이 비어 있습니다');

    const booted = await until(send, `typeof window.jingaRentRatio === 'function' ? 'yes' : ''`, { tries: 60 });
    ok('인라인 스크립트가 끝까지 돌았다', booted === 'yes',
      booted === 'yes' ? 'jingaRentRatio 까지 정의됨' : '스크립트가 중간에 죽은 것으로 보입니다');

    // ② 지역 집계가 내려왔는가
    const guCount = await until(send, `document.querySelectorAll('#guMap path').length || 0`, { tries: 60 });
    ok('자치구 지도가 그려졌다', guCount >= 20, `${guCount}개`);

    // until() 은 참이 되면 바로 돌려주므로, 「10줄 이상일 때만 참」인 식을 넘겨야 합니다.
    // 그냥 줄 수를 넘기면 자료가 오기 전의 빈 안내 줄(1줄)에서 멈춥니다.
    const dongRows = await until(send, `(() => { const n = document.querySelectorAll('#dongTableBody tr').length; return n >= 10 ? n : 0; })()`, { tries: 60 });
    ok('법정동 표가 채워졌다', dongRows >= 10, `${dongRows}줄`);

    // ③ 전세가율 (2026-11-26) — 메인 화면은 **지역 단위**라 rent-gu-seoul.json(9KB)만 받습니다.
    //    단지별 파일(256KB)을 여기서 받으면 검색만 하는 사람도 그만큼 내려받게 됩니다.
    const heavy = await ev(send, `performance.getEntriesByType('resource').some(e => e.name.includes('rent-price-seoul.json')) ? 'yes' : 'no'`);
    ok('무거운 단지별 전세 파일을 첫 화면에서 받지 않는다', heavy === 'no',
      heavy === 'no' ? 'rent-gu-seoul.json 만 받습니다' : 'rent-price-seoul.json(256KB)을 받고 있습니다');

    const ratio = await until(send, `(() => {
      const r = window.jingaRentRatio && window.jingaRentRatio('강남구');
      return r && r.ratio != null ? String(r.ratio) : '';
    })()`, { tries: 60 });
    ok('자치구 전세가율을 읽어 왔다', !!ratio, ratio ? `강남구 ${(Number(ratio) * 100).toFixed(1)}%` : '값이 없습니다');

    // 말이 되는 범위인가 — 단위가 어긋나면 0.0004 나 44 처럼 나옵니다
    const sane = Number(ratio) > 0.1 && Number(ratio) < 1;
    ok('전세가율이 말이 되는 범위다', sane, ratio ? `${(Number(ratio) * 100).toFixed(1)}% (10~100% 사이)` : '');

    // 법정동 열이 실제로 값을 보이는가 — 전부 '—' 면 붙은 척만 한 것입니다
    const dongFilled = await until(send, `(() => {
      const tds = [...document.querySelectorAll('#dongTableBody tr')].map(tr => tr.children[6]?.textContent || '');
      const withVal = tds.filter(t => t.includes('%')).length;
      return withVal ? withVal + '/' + tds.length : '';
    })()`, { tries: 30 });
    ok('법정동 표에 전세가율 값이 들어갔다', !!dongFilled, dongFilled ? `${dongFilled}줄에 값` : '전부 비어 있습니다');

    // 자치구를 눌렀을 때 상세 패널에 전세가율이 나오는가
    await ev(send, `(() => {
      const p = document.querySelector('#guMap path');
      if (p) p.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return 1;
    })()`);
    await wait(400);
    const panel = await ev(send, `document.querySelector('.gu-detail, #guDetail')?.textContent || document.body.textContent.slice(0, 0)`);
    // <script> 본문을 빼고 **사람이 보는 글자만** 봅니다 — 코드 안의 Infinity 가 숫자 사고로 잡히면 안 됩니다.
    const panelAll = await ev(send, `(() => {
      const c = document.body.cloneNode(true);
      c.querySelectorAll('script,style,template,noscript').forEach(e => e.remove());
      return c.textContent || '';
    })()`);
    ok('자치구를 누르면 전세가율이 보인다', String(panel || panelAll).includes('전세가율'),
      String(panel || panelAll).includes('전세가율') ? '상세 패널에 표시' : '패널에서 못 찾음');

    // ③-2 전월세전환율·갱신 인상률 (2026-11-30) — 둘 다 **같은 지역 파일**에 들어 있어
    //      내려받는 양이 늘지 않습니다. 그래서 「무거운 파일을 안 받는다」 점검은 위 그대로 둡니다.
    const conv = await until(send, `(() => {
      const c = window.jingaRentConv && window.jingaRentConv('강남구');
      return c && c.cv != null ? String(c.cv) : '';
    })()`, { tries: 60 });
    ok('자치구 전월세전환율을 읽어 왔다', !!conv, conv ? `강남구 연 ${Number(conv).toFixed(2)}%` : '값이 없습니다');
    // 말이 되는 범위인가 — 서울 아파트는 대개 연 4~6% 대입니다(한국부동산원 공표값과 같은 범위).
    // 0.04 나 480 처럼 나오면 단위가 어긋난 것입니다.
    const convSane = Number(conv) >= 1 && Number(conv) <= 15;
    ok('전환율이 말이 되는 범위다', convSane, conv ? `${Number(conv).toFixed(2)}% (연 1~15% 사이)` : '');

    const renew = await ev(send, `(() => {
      const r = window.jingaRentRenew && window.jingaRentRenew('강남구');
      if(!r || !r.used || !r.agreed) return '';
      return [r.used.n, r.used.withinCapPct, r.agreed.n, r.agreed.withinCapPct].join('/');
    })()`);
    ok('갱신 인상률을 권리 사용/표시 없음으로 갈라 읽어 왔다', !!renew, renew || '값이 없습니다');
    if (renew) {
      // 상한제가 자료에 보이는가 — 권리를 쓴 건이 안 쓴 건보다 5% 이내 비율이 높아야 합니다.
      // 이 둘이 뒤집히면 가르는 조건(renewRight)을 잘못 읽은 것입니다.
      const [, usedPct, , agreedPct] = renew.split('/').map(Number);
      ok('갱신요구권을 쓴 쪽이 상한 안에 더 많이 든다', usedPct > agreedPct,
        `사용 ${usedPct}% vs 표시 없음 ${agreedPct}%`);
    }

    // ④ 라벨이 자료와 맞는가 (2026-11-26)
    //    자료를 KB시세 → 국토교통부 실거래로 간 것이 2026-11-20 인데 라벨이 엿새 넘게 남아,
    //    이용자에게는 **출처가 틀리게** 보였습니다. 숫자의 뜻도 어긋나 있었습니다 —
    //    `count` 는 거래 건수인데 「단지 N곳」으로, households 는 늘 null 인데 「0세대」로 찍혔습니다.
    const mapSrc = await ev(send, `document.querySelector('.map-source')?.textContent || ''`);
    ok('지도 출처가 실거래로 적혀 있다', mapSrc.includes('국토교통부') && !mapSrc.includes('KB'),
      mapSrc ? mapSrc.slice(0, 60) : '출처 줄이 비어 있습니다');

    // 지도·법정동 구역에 KB 표기가 되살아나지 않았는지. 단지 검색·매물 추천은 **실제로** KB 를 쓰므로
    // 그 구역은 제외하고, 지도 패널과 법정동 표만 봅니다.
    const kbBack = await ev(send, `(() => {
      const parts = [
        document.querySelector('.map-source')?.textContent || '',
        document.querySelector('#mapIntroLive')?.textContent || '',
        document.querySelector('#dongCount')?.textContent || '',
        document.querySelector('#dongTableBody')?.textContent || '',
      ].join(' | ');
      return parts.includes('KB') ? parts.slice(0, 120) : '';
    })()`);
    ok('지도·법정동 구역에 KB 표기가 없다', !kbBack, kbBack || '실거래로만 적혀 있습니다');

    // 「0세대」·「단지 N곳」 같은 뜻이 어긋난 라벨이 돌아오지 않았는지
    const wrongUnit = await ev(send, `(() => {
      const t = document.querySelector('.gu-detail, #guDetail')?.textContent || document.body.innerText || '';
      if (/0세대/.test(t)) return '0세대';
      return '';
    })()`);
    ok('비어 있는 세대수를 0으로 찍지 않는다', !wrongUnit, wrongUnit || '세대수 칸을 아예 빼 두었습니다');

    // 전환율·갱신 인상률이 패널에 실제로 **글자로** 나오는가
    ok('자치구를 누르면 전월세전환율이 보인다', panelAll.includes('전월세전환율'),
      panelAll.includes('전월세전환율') ? '상세 패널에 표시' : '패널에서 못 찾음');
    ok('갱신 인상률에 상한제 조건을 함께 적었다', panelAll.includes('갱신요구권을 쓴 경우에만'),
      panelAll.includes('갱신요구권을 쓴 경우에만')
        ? '「5% 는 갱신요구권을 쓴 경우에만」을 적어 둠'
        : '상한제가 늘 걸리는 것처럼 보일 수 있습니다');

    // ④ 해석 주의를 빼놓지 않았는가 — 낮은 전세가율은 「싸다」가 아니라 재건축 기대입니다
    ok('전세가율 해석 주의가 화면에 있다', panelAll.includes('재건축 기대'),
      panelAll.includes('재건축 기대') ? '「낮다고 전세가 싼 것이 아니다」를 적어 둠' : '주의 문구가 없습니다');

    // ⑤ 출처를 적었는가
    ok('전월세 원천을 출처에 적었다', panelAll.includes('전월세 실거래가'),
      panelAll.includes('전월세 실거래가') ? '15126474 표기' : '출처 표기가 없습니다');

    // ⑤-0 통합검색 (2026-12-03)
    //
    // 이 화면에는 검색이 세 군데 따로 있었고(단지 검색·매물 추천·커뮤니티), 그 중 어느 하나에
    // 닿으려면 12,901px 를 스크롤해야 했습니다. 맨 위에 하나로 합쳤습니다.
    // 검색은 **조용히 망가지기 쉽습니다** — 결과가 안 나와도 화면은 멀쩡해 보입니다.
    const heavy2 = await ev(send, `performance.getEntriesByType('resource').some(e => e.name.includes('search-index')) ? 'yes' : 'no'`);
    ok('검색 색인을 첫 그림에 받지 않는다', heavy2 === 'no',
      heavy2 === 'no' ? '215KB 는 검색창을 건드릴 때만 받습니다' : '첫 그림에서 받고 있습니다');

    const typed = async (v) => {
      await ev(send, `(() => { const q = document.getElementById('heroQ'); if(!q) return 0;
        q.value = ${JSON.stringify(v)}; q.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
      for (let i = 0; i < 30; i++) {
        await wait(200);
        const got = await ev(send, `(() => {
          const r = document.getElementById('heroRes');
          if (!r || r.hidden) return '';
          const rows = [...r.querySelectorAll('.hero-row')];
          if (!rows.length) return '';
          return JSON.stringify(rows.map(x => ({ to: x.dataset.to || '', nm: x.querySelector('.nm').textContent,
            grp: (x.previousElementSibling && x.previousElementSibling.className === 'hero-grp')
              ? x.previousElementSibling.textContent : '' })));
        })()`);
        if (got) return JSON.parse(got);
      }
      return [];
    };

    ok('맨 위에 통합검색이 있다', !!(await ev(send, `document.getElementById('heroQ') ? 1 : 0`)), '#heroQ');

    // 이름 맞추기 — 공식 이름과 사람들이 쓰는 이름이 1,951곳 중 1,060곳(54%)에서 다릅니다.
    // 「고덕그라시움」을 쳐서 「고덕 그라시움 아파트」가 나와야 합니다.
    const r1 = await typed('고덕그라시움');
    const hit1 = r1.find(x => x.to);
    ok('띄어쓰기·「아파트」를 무시하고 단지를 찾는다', !!hit1 && /그라시움/.test(hit1.nm),
      hit1 ? `${hit1.nm} → ${hit1.to}` : '못 찾았습니다');

    // 보고서가 있는 단지는 /decision 으로, 없는 단지는 단지 페이지로 — 막다른 길이 없어야 합니다
    const r2 = await typed('은마');
    const hit2 = r2.find(x => x.to);
    ok('단지를 누르면 사업성 판단으로 간다', !!hit2 && hit2.to.startsWith('/decision/?c='),
      hit2 ? hit2.to : '결과가 없습니다');

    // 「송파」를 치는 사람은 대개 단지가 아니라 동네를 찾습니다
    const r3 = await typed('송파');
    ok('지역 이름을 치면 지역이 먼저 나온다', r3.length > 0 && /지역/.test(r3[0].grp || ''),
      r3.length ? `첫 묶음: ${(r3[0].grp || '(없음)').trim()}` : '결과가 없습니다');

    await ev(send, `(() => { const q = document.getElementById('heroQ'); if(q){ q.value=''; q.dispatchEvent(new Event('input',{bubbles:true})); } return 1; })()`);
    await wait(300);

    // ⑤-1 숫자 위계 (2026-12-02)
    //
    // 자치구 패널을 재어 보니 위계가 **두 단계뿐**이었습니다 — 42px 대표값 하나,
    // 그 아래 **열한 개 숫자가 전부 15px/600** 으로 산문 줄 속에 섞여 있었습니다.
    // 게다가 평당가가 42px 와 15px 에 **두 번** 나왔습니다.
    // 호갱노노·아실처럼 「지표 하나 = 칸 하나」로 끊고 네 단계로 세웠습니다.
    const hier = await ev(send, `(() => {
      const panel = document.querySelector('.gu-detail, #guDetail');
      if (!panel) return JSON.stringify({ ok: false, why: '패널 없음' });
      const px = e => (e ? Math.round(parseFloat(getComputedStyle(e).fontSize)) : 0);
      const hero = panel.querySelector('.gu-score-big');
      const cells = [...panel.querySelectorAll('.gd-stat')];
      const vals = cells.map(c => px(c.querySelector('.gd-stat-v')));
      const keys = cells.map(c => px(c.querySelector('.gd-stat-k')));
      // 대표값이 본문에 한 번 더 나오지 않는가 — 같은 숫자를 두 번 적으면 어느 쪽이 중요한지 흐려집니다
      const heroNum = (hero ? hero.textContent : '').replace(/[^\\d,]/g, '');
      const body = panel.innerText.replace(/\\s+/g, ' ');
      const dup = heroNum && body.split(heroNum).length - 1 > 1;
      // 격자가 한 줄에 앉는가 — 칸의 윗변이 모두 같아야 합니다
      const tops = cells.map(c => Math.round(c.getBoundingClientRect().top));
      const oneRow = tops.length > 0 && new Set(tops).size === 1;
      return JSON.stringify({ hero: px(hero), vals, keys, dup, oneRow, n: cells.length });
    })()`);
    const H = JSON.parse(hier);
    ok('자치구 패널에 지표 격자가 있다', H.n >= 1, `칸 ${H.n}개`);
    if (H.n >= 1) {
      const minV = Math.min(...H.vals), maxK = Math.max(...H.keys);
      ok('대표값 > 지표값 > 라벨 순으로 크기가 벌어진다',
        H.hero >= 36 && minV >= 20 && maxK <= 14 && minV < H.hero,
        `대표 ${H.hero}px · 지표 ${H.vals.join('/')}px · 라벨 ${H.keys.join('/')}px`);
      ok('지표 격자가 한 줄에 앉는다', H.oneRow, H.oneRow ? `${H.n}칸 한 줄` : '칸이 접혀 외톨이가 생깁니다');
      ok('대표값을 본문에 또 적지 않는다', !H.dup,
        H.dup ? '평당가가 큰 숫자와 본문에 두 번 나옵니다' : '한 번만 나옵니다');
    }

    // ⑤-2 읽을 수 있는가 (2026-12-02)
    //
    // 이 화면은 **반쪽짜리 다크 모드**를 달고 있었습니다 — jg-* 토큰만 OS 설정을 따라가고
    // 본문 배경은 늘 밝아서, OS 를 어둡게 쓰면 흰 글자가 흰 바탕에 놓였습니다(명암비 **1.02**).
    // 거기에 보조 회색이 너무 흐려(바닥글 링크 1.76) AA 미달이 **78곳**이었습니다.
    // 눈으로는 「좀 흐리네」로 넘어가는 종류라, 자로 재서 막습니다.
    const a11y = await ev(send, `(() => {
      const lum = c => { const [r,g,b] = c.map(v => { v/=255; return v<=0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); }); return 0.2126*r+0.7152*g+0.0722*b; };
      const parse = s => (s.match(/[\\d.]+/g) || []).slice(0,3).map(Number);
      const bgOf = e => { let n = e; while (n && n !== document.documentElement) { const c = getComputedStyle(n).backgroundColor; const p = parse(c); if (p.length === 3 && !/rgba\\(0, 0, 0, 0\\)/.test(c)) return p; n = n.parentElement; } const b = parse(getComputedStyle(document.body).backgroundColor); return b.length === 3 ? b : [255,255,255]; };
      const bad = [];
      let small = 0, all = 0, tiniest = 99;
      document.querySelectorAll('body *').forEach(e => {
        const own = [...e.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).map(n => n.textContent.trim()).join('');
        if (!own) return;
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden') return;
        const r = e.getBoundingClientRect();
        if (r.height <= 2 || !r.width) return;              // 스크린리더 전용(h=1) 은 봅 대상이 아닙니다
        const px = parseFloat(cs.fontSize);
        all += own.length; if (px < 14) small += own.length;
        if (px < tiniest) tiniest = px;
        if (own.length < 4) return;
        const fg = parse(cs.color); if (fg.length < 3) return;
        const L1 = lum(fg), L2 = lum(bgOf(e));
        const ratio = (Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05);
        const big = px >= 18.66 || (px >= 14 && Number(cs.fontWeight) >= 700);
        if (ratio < (big ? 3 : 4.5)) bad.push(Math.round(ratio*100)/100 + ' ' + Math.round(px) + 'px "' + own.slice(0,24) + '"');
      });
      return JSON.stringify({ bad: bad.slice(0, 5), n: bad.length,
        smallPct: all ? Math.round(small/all*1000)/10 : 0, tiniest: Math.round(tiniest*10)/10 });
    })()`);
    const A = JSON.parse(a11y);
    ok('모든 글자가 WCAG AA 명암비를 넘는다', A.n === 0, A.n ? `${A.n}곳 미달 — ${A.bad.join(' | ')}` : '미달 0곳');
    ok('깨알 글씨가 없다 (12px 이상)', A.tiniest >= 12, `가장 작은 글씨 ${A.tiniest}px`);
    // 본문 대부분이 14px 미만이면 「전체적으로 읽기 힘든」 화면이 됩니다.
    // 2026-12-02 에 **74% → 25.7%** 로 내렸습니다(선언 271개를 +2px). 되돌아가지 않게 문턱을 조입니다.
    // 남은 14px 미만은 주석·배지·범례(.disc .calc-note .sec-note .chip)라 그 자리가 맞습니다.
    ok('14px 미만 글자가 본문의 3분의 1을 넘지 않는다', A.smallPct <= 33, `14px 미만 ${A.smallPct}%`);

    // 글자를 키우면 가로로 밀릴 수 있습니다 — 휴대전화에서 좌우 스크롤이 생기면 읽기가 더 나빠집니다
    const over = await ev(send, `(() => {
      const w = document.documentElement.clientWidth;
      const spill = Math.max(0, document.documentElement.scrollWidth - w);
      if (!spill) return JSON.stringify({ spill: 0, who: [] });
      const who = [];
      document.querySelectorAll('body *').forEach(e => {
        const r = e.getBoundingClientRect();
        if (r.right > w + 1 && r.width <= w + 400) who.push(e.tagName + '.' + String(e.className||'').split(/\\s+/)[0] + ' +' + Math.round(r.right - w) + 'px');
      });
      return JSON.stringify({ spill, who: who.slice(0, 5) });
    })()`);
    const O = JSON.parse(over);
    ok('휴대전화 폭(390px)에서 가로로 밀리지 않는다', O.spill === 0,
      O.spill ? `${O.spill}px 넘침 — ${O.who.join(' | ')}` : '넘침 0px');

    // ⑥ 숫자 사고 · 콘솔
    const bad = /NaN|undefined원|Infinity/.test(panelAll);
    ok('숫자에 NaN·undefined 가 없다', !bad, bad ? (panelAll.match(/.{0,40}(NaN|undefined원|Infinity).{0,40}/) || [''])[0] : '');
    // 오류·예외만 실패로 봅니다. 이 점검은 **정적 서버**라 워커 API(시장 흐름 등)가 없어 경고가 나는데,
    // 그건 점검 환경의 한계이지 화면의 결함이 아닙니다. 경고는 숨기지 않고 따로 적어 둡니다.
    const errs = logs.filter(l => l.startsWith('[error]') || l.startsWith('[예외]'));
    const warns = logs.filter(l => !errs.includes(l));
    ok('콘솔 오류 없음', errs.length === 0, errs.slice(0, 3).join(' | '));
    if (warns.length && !LIVE) console.log(`  · 경고 ${warns.length}건 — 정적 서버에 워커 API 가 없어 나는 것입니다(실패로 보지 않음)`);
    else if (warns.length) console.log('  · 경고: ' + warns.slice(0, 3).join(' | '));

    const r = done();
    cdp.close(); srv.close();
    process.exit(r.failed.length ? 1 : 0);
  } catch (e) {
    console.error('\n점검 중 터졌습니다:', e.message);
    if (logs.length) console.error('브라우저 콘솔:\n  ' + logs.slice(0, 8).join('\n  '));
    cdp.close(); srv.close();
    process.exit(1);
  }
}

main();
