// 실거래 단지 ↔ 국토부 K-apt 단지 맞추기 (T010) — **맞춤률을 재는 것이 먼저입니다.**
//   node scripts/match-trades.mjs            맞춤률만 봅니다
//   node scripts/match-trades.mjs --save     data/trade-match.json 에 대응표를 씁니다
//
// 2026-11-26 — 색인을 **국토교통부 공식 단지목록(15057332)** 으로 바꿨습니다. 그 전에는 KB 단지목록이
// 상한이어서, 공식 목록에 있는 단지도 KB 쪽에 없으면 영원히 못 붙었습니다(세이지움태릉입구역 278건 등).
// 함께 **자치구 검산**을 넣었습니다 — 자세한 사정은 buildIndex·crossCheck 주석 참고.
//
// 왜 필요한가 — 실거래 자료에는 `aptSeq`(11740-2609) 가, K-apt 에는 `kaptCode`(A13501004) 가 있습니다.
// 둘을 잇는 공식 대응표는 없습니다. 이름과 법정동으로 맞춰야 하는데, 같은 단지가
// 「래미안강동」·「래미안 강동」·「래미안강동아파트」로 들어옵니다.
//
// **못 맞춘 단지는 가격을 보여 주지 않습니다.** 억지로 붙이면 남의 단지 가격을 보여 주게 됩니다.
// 그래서 이 스크립트가 하는 일은 「얼마나 맞았나」를 정직하게 세는 것입니다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { byComplex } from './_trades.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TRADES = path.join(ROOT, 'data', 'trades-seoul.json');
const OUT = path.join(ROOT, 'data', 'trade-match.json');

/**
 * 공식 목록의 지역 이름을 **거래 쪽 단위에 맞춥니다.**
 * 공식 목록은 구 단위(수원장안구)이고 경기 실거래는 시 단위(수원시)로 모읍니다.
 * 경기에서 구가 있는 시는 모두 이름이 두 글자라 「앞 2자 + 시」로 묶입니다.
 * 서울(○○구)과 구가 없는 시(구리시·하남시)는 그대로 둡니다.
 */
export function toSi(gu) {
  const g = String(gu || '');
  if (!g.endsWith('구')) return g;              // 구리시·하남시·남양주시…
  if (/^(종로|중|용산|성동|광진|동대문|중랑|성북|강북|도봉|노원|은평|서대문|마포|양천|강서|구로|금천|영등포|동작|관악|서초|강남|송파|강동)구$/.test(g)) return g;  // 서울 자치구
  return g.slice(0, 2) + '시';                  // 수원장안구 → 수원시
}

/**
 * 이름 고르기. 실제로 어긋난 것들을 보고 정한 규칙입니다(2026-11-19, 서울 12개월 실거래 대조).
 *   상계주공7(고층)   ↔ 상계주공7단지      → 고층·저층, N단지의 '단지'를 뗍니다
 *   에스케이북한산시티 ↔ SK북한산시티아파트  → 한글 음차를 영문 약자로, '아파트'를 뗍니다
 * 「래미안 강동(1단지)」 → 「래미안강동1」
 *
 * 2026-11-26 — **`N차` 도 `N단지` 와 똑같이 숫자로 줄입니다.** 그 전에는 `단지` 만 뗐습니다.
 * 공식 단지목록은 「신성둔촌미소지움1차」로, 실거래는 「신성둔촌미소지움1」로 들어옵니다.
 * 엄격한 열쇠가 어긋나 느슨한 열쇠(꼬리 숫자를 떼는)로 내려가면 1차·2차가 한 열쇠에 모여
 * **겹침으로 버려졌습니다.** 「중계현대2 ↔ 중계현대2차」처럼 분명한 짝이 19곳 그렇게 빠져 있었습니다.
 */
export const normName = s => String(s || '')
  .replace(/[\s()[\]{}\-–—·.,'"]/g, '')
  .replace(/에스케이/g, 'sk').replace(/엘지/g, 'lg').replace(/지에스/g, 'gs')
  .replace(/디에이치/g, 'dh').replace(/케이씨씨/g, 'kcc').replace(/제이더블유/g, 'jw')
  .replace(/고층|저층/g, '')
  .replace(/아파트/g, '')
  .replace(/(\d+)단지/g, '$1')
  .replace(/(\d+)차/g, '$1')
  .toLowerCase();

/**
 * 느슨한 열쇠 — 꼬리의 숫자·차수까지 떼어 봅니다(「중계그린1」 ↔ 「중계그린」).
 * **후보가 딱 하나일 때만** 씁니다. 1차·2차가 따로 있는 단지에 이걸 그냥 쓰면 남의 단지에 붙습니다.
 */
export const looseName = s => normName(s).replace(/\d+차?$/, '');

/**
 * 색인 만들기 — **단지의 신원은 kaptCode 입니다.**
 *
 * 2026-11-26 까지 이 색인은 `kapt-seoul.json`(KB id 로 열리는 K-apt 상세) 하나로만 만들었고,
 * 그래서 두 가지가 구조적으로 막혀 있었습니다.
 *   ㉮ **KB 목록에 없는 단지는 영원히 못 붙습니다.** 세이지움태릉입구역(묵동 278건)은 공식 목록에
 *      있는데도 KB 쪽에 없어서 가격이 안 나갔습니다. 못 맞춘 상위가 거의 다 이런 경우였습니다.
 *   ㉯ **법정동을 KB 가 보는 값으로 견줬습니다.** KB 쪽 법정동이 틀리면 엉뚱한 kaptCode 에 붙습니다 —
 *      실제로 5곳이 자치구를 건너 붙어 있었고(거래 218건), 「가양7단지(강서구 가양동)」 이름으로
 *      도봉구 창동 가격이 /decision 에 나가 있었습니다.
 *
 * 그래서 **공식 단지목록(15057332)을 이름·자치구·법정동의 기준으로** 삼습니다. KB 가 전혀 끼지 않습니다.
 *
 * 다만 공식 목록의 이름에는 지역명이 붙어 있습니다 — 「잠실리센츠」·「개봉한마을」·「고척벽산블루밍」.
 * 실거래 자료는 「리센츠」·「한마을」·「벽산블루밍」으로 들어옵니다. 공식 목록만으로 바꾸면
 * 지금 붙어 있는 **210곳이 빠집니다**(리센츠 174건·파크리오 162건 등). 그래서 공식 항목에
 * K-apt 상세·KB 가 쓰는 이름을 **별칭으로 보태** 둡니다. 둘 중 어느 이름으로 들어와도 같은 code 에 붙습니다.
 *
 * @param kaptByComplex  kapt-seoul.json 의 byComplex (KB id → K-apt 상세) — 별칭·kbId 의 출처
 * @param kbRows         kb-{지역}-complexes.json 의 complexes — 위 열쇠의 자치구·법정동·이름
 * @param official       kapt-list-{지역}.json 의 byCode (kaptCode → {name, gu, dong}) — **기준**.
 *                       넣지 않으면 예전처럼 KB 기준으로만 만듭니다(테스트 호환).
 */
export function buildIndex(kaptByComplex, kbRows, official = null) {
  const meta = new Map(kbRows.map(c => [String(c[0]), { gu: c[2], dong: c[3], name: c[1] }]));
  const byCode = new Map();

  // ① 공식 목록 — 신원·이름·주소의 기준
  for (const [code, v] of Object.entries(official || {})) {
    byCode.set(code, {
      code, kbId: null, name: v.name, gu: v.gu, dong: v.dong,
      officialGu: v.gu,                    // **검산의 기준** — 이것과 어긋나면 붙이지 않습니다
      names: new Set([v.name].filter(Boolean)),
      dongs: new Set([v.dong].filter(Boolean)),
    });
  }

  // ② K-apt 상세·KB 이름을 별칭으로. 공식 목록에 없는 code 는 그대로 항목을 만듭니다
  //    (공식 목록이 아직 없는 신축 등 — 그때는 검산 기준이 없으므로 officialGu 가 null 입니다)
  for (const [id, v] of Object.entries(kaptByComplex)) {
    const m = meta.get(id);
    if (!m) continue;
    const code = v.code || `kb:${id}`;
    let e = byCode.get(code);
    if (!e) {
      e = { code: v.code || null, kbId: id, name: v.kaptName || m.name, gu: m.gu, dong: m.dong,
        officialGu: null, names: new Set(), dongs: new Set() };
      byCode.set(code, e);
    }
    if (!e.kbId) e.kbId = id;
    if (v.households != null) e.households = v.households;
    for (const nm of [v.kaptName, m.name]) if (nm) e.names.add(nm);
    if (m.dong) e.dongs.add(m.dong);
  }

  // ③ 이름 × 법정동으로 열쇠를 깝니다. 같은 열쇠에 **다른 code** 가 둘 이상이면 겹침입니다
  const strict = new Map(), loose = new Map();
  const add = (map, key, v) => {
    if (!map.has(key)) map.set(key, []);
    const list = map.get(key);
    if (!list.some(x => x === v || (x.code && x.code === v.code))) list.push(v);
  };
  for (const e of byCode.values()) {
    for (const nm of e.names) for (const d of e.dongs) {
      add(strict, `${normName(nm)}|${d}`, e);
      add(loose, `${looseName(nm)}|${d}`, e);
    }
  }
  return { strict, loose, byCode, official: !!official, size: strict.size };
}

/**
 * 맞춘 짝이 **같은 자치구인지** 검산합니다.
 *
 * `build-pages.mjs` 가 2026-11-20 에 똑같은 검산을 넣었습니다 — 압구정 한양5차에 쌍문한양5차의
 * 주차·세대수가 붙어 있었습니다. 「이름이 비슷해 잘못 붙은 것이라, 고치는 게 아니라 **빼는 것**이
 * 맞습니다 — 어느 쪽이 맞는지 모르니까요.」 단지 페이지는 그 문을 지나는데, /decision 으로 가는
 * 이 경로는 안 지나서 어긋난 6행이 그대로 배포돼 있었습니다. 같은 규칙을 여기에도 둡니다.
 *
 * 거래 단지의 자치구를 모르면(테스트의 `{name, dong}` 처럼) 검산할 것이 없으므로 통과시킵니다.
 */
export function crossCheck(complex, hit) {
  if (!hit || !hit.officialGu || !complex.gu) return true;
  return hit.officialGu === complex.gu;
}

/** 한 단지를 맞춰 봅니다 → { status: 'ok'|'loose'|'ambiguous'|'crossgu'|'miss', hit } */
export function matchOne(complex, index) {
  const take = (e, status) => (crossCheck(complex, e)
    ? { status, hit: e }
    // 자치구가 어긋나면 **붙이지 않습니다.** 'miss' 로 뭉개지 않고 따로 세어, 몇 건이 이렇게
    // 빠졌는지 보이게 합니다 — 조용히 사라지면 다음 사람이 또 못 봅니다.
    : { status: 'crossgu', hit: null, wrong: e });
  const got = index.strict.get(`${normName(complex.name)}|${complex.dong}`);
  if (got && got.length === 1) return take(got[0], 'ok');
  if (got && got.length > 1) return { status: 'ambiguous', hit: null, candidates: got.length };
  // 느슨한 열쇠는 **후보가 딱 하나일 때만**. 여럿이면 못 맞춘 것으로 둡니다 — 찍지 않습니다.
  const l = index.loose.get(`${looseName(complex.name)}|${complex.dong}`);
  if (l && l.length === 1) return take(l[0], 'loose');
  if (l && l.length > 1) return { status: 'ambiguous', hit: null, candidates: l.length };
  return { status: 'miss', hit: null };
}

export function report(trades, kaptByComplex, kbRows, official = null) {
  const index = buildIndex(kaptByComplex, kbRows, official);
  const complexes = byComplex(trades);
  const rows = complexes.map(c => ({ c, ...matchOne(c, index) }));
  const hit = rows.filter(r => r.hit);
  const amb = rows.filter(r => r.status === 'ambiguous');
  const miss = rows.filter(r => r.status === 'miss');
  const tradeN = rows.reduce((n, r) => n + r.c.n, 0);
  // **분모가 둘입니다.** 실거래에는 50세대 미만 나홀로 단지까지 다 들어오는데,
  // K-apt 쪽 자료는 300세대 이상만 모아 두었습니다. 두 숫자를 한 비율로 적으면 늘 낮게 나옵니다.
  // **단지의 신원은 kaptCode 입니다** — 예전에는 KB id 로 셌습니다.
  const kaptTotal = new Set(hit.map(r => r.hit.code || `kb:${r.hit.kbId}`)).size;
  const universe = Object.keys(official || {}).length || Object.keys(kaptByComplex).length;
  const cross = rows.filter(r => r.status === 'crossgu');
  return {
    indexSize: index.size,
    officialBased: index.official,
    kaptComplexes: universe,
    complexes: complexes.length,
    ok: rows.filter(r => r.status === 'ok').length,
    loose: rows.filter(r => r.status === 'loose').length,
    ambiguous: amb.length, miss: miss.length,
    // 자치구가 어긋나 **일부러 버린** 짝. 0 이 아니면 어딘가 자료가 틀어진 것입니다.
    crossgu: cross.length,
    crossguTrades: cross.reduce((n, r) => n + r.c.n, 0),
    crossguSamples: cross.sort((a, b) => b.c.n - a.c.n).slice(0, 8).map(r => ({
      name: r.c.name, gu: r.c.gu, dong: r.c.dong, n: r.c.n,
      wrongName: r.wrong.name, wrongGu: r.wrong.officialGu, code: r.wrong.code,
    })),
    coveredKapt: kaptTotal,
    kaptRate: Math.round(kaptTotal / universe * 1000) / 10,
    complexRate: Math.round(hit.length / complexes.length * 1000) / 10,
    tradeRate: Math.round(hit.reduce((n, r) => n + r.c.n, 0) / tradeN * 1000) / 10,
    bigMisses: miss.filter(r => r.c.n >= 10).slice(0, 15).map(r => ({ name: r.c.name, dong: r.c.dong, gu: r.c.gu, n: r.c.n })),
    // [실거래 seq, kaptCode, KB id(없으면 null), 이름, 어떻게 맞췄나]
    // **KB id 는 이제 있으면 좋은 값일 뿐입니다** — 단지 페이지가 KB 목록으로 도니까 남겨 둡니다.
    pairs: hit.map(r => [r.c.seq, r.hit.code, r.hit.kbId, r.c.name, r.status]),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const region = (process.argv.find(a => a.startsWith('--region=')) || '').slice(9) || 'seoul';
  const tradesFile = region === 'seoul' ? TRADES : path.join(ROOT, 'data', `trades-${region}.json`);
  const outFile = region === 'seoul' ? OUT : path.join(ROOT, 'data', `trade-match-${region}.json`);
  if (!fs.existsSync(tradesFile)) {
    console.error(`${path.relative(ROOT, tradesFile)} 이 없습니다 — 먼저 실거래를 받으세요`); process.exit(1);
  }
  const T = JSON.parse(fs.readFileSync(tradesFile, 'utf8'));
  // 서울만 KB 목록을 **별칭으로** 곁들입니다. 경기는 KB 자료가 없고 만들지 않습니다(이용허락 없음).
  const readIf = (f, pick) => { try { return pick(JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'))); } catch { return null; } };
  const kapt = (region === 'seoul' && readIf('site/public/kapt-seoul.json', j => j.byComplex)) || {};
  const kb = (region === 'seoul' && readIf('site/public/kb-seoul-complexes.json', j => j.complexes)) || [];
  // 공식 단지목록이 **기준**입니다. 없으면 예전처럼 KB 기준으로 돌지만, 그 경우 어긋난 짝을 검산할 수 없습니다.
  let official = null;
  const OFF = path.join(ROOT, `site/public/kapt-list-${region}.json`);
  if (fs.existsSync(OFF)) {
    official = JSON.parse(fs.readFileSync(OFF, 'utf8')).byCode;
    // 지역 이름 단위를 거래 쪽에 맞춥니다 — 안 맞추면 자치구 검산이 전부 「어긋남」이 됩니다
    official = Object.fromEntries(Object.entries(official).map(([k, v]) => [k, { ...v, gu: toSi(v.gu) }]));
  } else if (region === 'seoul') {
    console.log('⚠ kapt-list-seoul.json 이 없습니다 — 공식 목록 없이 KB 기준으로 맞춥니다(npm run kapt:list)');
  } else {
    console.error(`site/public/kapt-list-${region}.json 이 없습니다 — node scripts/build-kapt-list.mjs ${region} 먼저`);
    process.exit(1);
  }
  const r = report(T.trades, kapt, kb, official);
  console.log(`${r.officialBased ? '공식 단지목록' : 'K-apt(KB 기준)'} ${r.kaptComplexes.toLocaleString('ko-KR')}곳(색인 ${r.indexSize}) · 실거래 단지 ${r.complexes.toLocaleString('ko-KR')}곳`);
  console.log(`맞음 ${r.ok} · 느슨하게 맞음 ${r.loose} · 여럿 겹침 ${r.ambiguous} · 못 맞춤 ${r.miss}`);
  if (r.crossgu) {
    console.log(`**자치구가 어긋나 버린 짝 ${r.crossgu}개 · 거래 ${r.crossguTrades.toLocaleString('ko-KR')}건** — 남의 단지에 붙이지 않습니다`);
    for (const s of r.crossguSamples) {
      console.log(`   ${s.name} (${s.gu} ${s.dong}, ${s.n}건) ↛ 공식 "${s.wrongName}" (${s.wrongGu}) [${s.code}]`);
    }
  }
  console.log(`**K-apt 단지 중 가격을 붙일 수 있는 곳 ${r.coveredKapt}곳 = ${r.kaptRate}%** ← 이게 쓸 수 있는 비율입니다`);
  console.log(`(참고) 실거래 단지 전체 기준 ${r.complexRate}% · 거래 건수 기준 ${r.tradeRate}%`);
  console.log(`거래 10건 이상인데 못 맞춘 곳: ${r.bigMisses.map(m => `${m.name}(${m.dong} ${m.n}건)`).join(' / ') || '없음'}`);
  if (process.argv.includes('--save')) {
    fs.writeFileSync(outFile, JSON.stringify({ generatedAt: new Date().toISOString(), region, rate: r.complexRate, pairs: r.pairs }));
    console.log(`→ ${path.relative(ROOT, outFile).split(path.sep).join('/')} (${r.pairs.length}쌍)`);
  }
}
