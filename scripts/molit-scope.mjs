#!/usr/bin/env node
/**
 * 국토교통부 실거래·건축물대장 API 가 **지금 어디까지 열렸는지** 한 번에 확인합니다.
 *
 *   node scripts/molit-scope.mjs
 *
 * 왜 필요한가 — 활용신청은 사람이 공공데이터포털에 로그인해 눌러야 하고, 승인은 며칠 뒤에
 * 조용히 떨어집니다. 그래서 「신청했는데 됐나?」를 추측으로 다루게 됩니다. 이 명령이
 * 실제로 한 번 호출해 보고 **됨/막힘**을 적어 주고, 막힌 것의 신청 링크를 함께 찍습니다.
 *
 * 열려 있는 둘(아파트 매매 상세·아파트 전월세)이 이 앱의 모든 숫자의 바탕입니다.
 * 나머지는 아파트 밖(오피스텔·연립다세대·단독다가구)으로 넓힐 때 필요합니다.
 *
 * 키는 `.secrets/molit.json` 의 `apiKey` 를 씁니다. **Encoding 형태라 다시 인코딩하면 403** 입니다
 * (그 실수로 「전부 막혔다」는 잘못된 결론을 낸 적이 있습니다 — 2026-12-06).
 * 키는 화면에도 로그에도 찍지 않습니다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const B = 'https://apis.data.go.kr/1613000';
const LINK = id => `https://www.data.go.kr/data/${id}/openapi.do`;

/** 쓰는 것 · 넓힐 때 필요한 것 — 자료 번호와 호출 주소는 2026-12-06 에 포털에서 확인했습니다 */
export const SCOPE = [
  { name: '아파트 매매 실거래 상세', id: '15126468', url: `${B}/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev`, use: '지금 씁니다 — 모든 시세의 바탕' },
  { name: '아파트 전월세 실거래',    id: '15126474', url: `${B}/RTMSDataSvcAptRent/getRTMSDataSvcAptRent`,         use: '지금 씁니다 — 전세가율·전환율·갱신' },
  { name: '오피스텔 매매',           id: '15126464', url: `${B}/RTMSDataSvcOffiTrade/getRTMSDataSvcOffiTrade`,     use: '아파트 밖으로 넓힐 때' },
  { name: '오피스텔 전월세',         id: '15126475', url: `${B}/RTMSDataSvcOffiRent/getRTMSDataSvcOffiRent`,       use: '아파트 밖으로 넓힐 때' },
  { name: '연립다세대 매매',         id: '15126467', url: `${B}/RTMSDataSvcRHTrade2/getRTMSDataSvcRHTrade2`,        use: '아파트 밖으로 넓힐 때' },
  { name: '연립다세대 전월세',       id: '15126473', url: `${B}/RTMSDataSvcRHRent/getRTMSDataSvcRHRent`,           use: '아파트 밖으로 넓힐 때' },
  { name: '단독/다가구 매매',        id: '15126465', url: `${B}/RTMSDataSvcSHTrade/getRTMSDataSvcSHTrade`,         use: '아파트 밖으로 넓힐 때' },
  { name: '단독/다가구 전월세',      id: '15126472', url: `${B}/RTMSDataSvcSHRent/getRTMSDataSvcSHRent`,           use: '아파트 밖으로 넓힐 때' },
  { name: '아파트 분양권전매',       id: '15126471', url: `${B}/RTMSDataSvcSilvTrade/getRTMSDataSvcSilvTrade`,     use: '분양권까지 볼 때' },
  { name: '건축물대장 표제부',       id: '15134735', url: `${B}/BldRgstHubService/getBrTitleInfo`, kind: 'bld',     use: '용적률 복원 — 단지 페이지의 재건축 여력' },
  // 「매물현황」을 공개 자료로 채울 수 있는 유일한 길입니다(2026-12-06 확인).
  // 기존 아파트 호가는 KB 뿐이고 이용허락이 없어 공개할 수 없습니다 — 신규 분양은 다릅니다.
  { name: '청약홈 APT 분양정보',     id: '15098547', kind: 'odcloud',
    url: 'https://api.odcloud.kr/api/ApplyhomeInfoDetailSvc/v1/getAPTLttotPblancDetail',
    use: '「매물현황」 — 지금 공급되는 신규 분양(이용허락범위 제한 없음)' },
  { name: '청약홈 경쟁률',           id: '15098905', kind: 'odcloud',
    url: 'https://api.odcloud.kr/api/ApplyhomeInfoCmpetRtSvc/v1/getAPTLttotPblancCmpet',
    use: '분양 수요 — 그 분양이 실제로 얼마나 몰렸는지' },
];

function readKey() {
  const p = path.join(ROOT, '.secrets', 'molit.json');
  if (!fs.existsSync(p)) throw new Error('인증키가 없습니다 — npm run molit:key 로 먼저 넣어 주세요');
  const k = JSON.parse(fs.readFileSync(p, 'utf8')).apiKey;
  if (!k) throw new Error('.secrets/molit.json 에 apiKey 가 없습니다');
  return k;   // Encoding 형태 — 그대로 붙입니다
}

/** 한 자료를 실제로 한 번 불러 봅니다 → { ok, http, why, total } */
export async function probe(item, key, { gu = '11680', ym = '202611' } = {}) {
  const q = item.kind === 'bld'
    ? `sigunguCd=${gu}&bjdongCd=10300&numOfRows=1&pageNo=1`
    : item.kind === 'odcloud'
      ? 'page=1&perPage=1'                 // odcloud 는 묻는 말이 다릅니다
      : `LAWD_CD=${gu}&DEAL_YMD=${ym}&pageNo=1&numOfRows=1`;
  try {
    const r = await fetch(`${item.url}?serviceKey=${key}&${q}`, { signal: AbortSignal.timeout(20000) });
    const t = await r.text();
    const grab = re => ((t.match(re) || [])[1] || '').trim();
    if (item.kind === 'odcloud') {
      // odcloud 는 JSON 으로 답하고, 인증키가 없으면 401 에 code -4 를 줍니다
      let j = null; try { j = JSON.parse(t); } catch { /* 본문이 JSON 이 아님 */ }
      return { ok: r.ok && j && Array.isArray(j.data), http: r.status,
        why: (j && (j.msg || j.message)) || t.slice(0, 60),
        total: j && j.totalCount != null ? String(j.totalCount) : '' };
    }
    const code = grab(/<resultCode>([^<]*)</);
    const why = grab(/<resultMsg>([^<]*)</) || grab(/<returnAuthMsg>([^<]*)</) || grab(/<errMsg>([^<]*)</);
    return { ok: r.ok && /^0+$/.test(code), http: r.status, why, total: grab(/<totalCount>([^<]*)</) };
  } catch (e) { return { ok: false, http: 0, why: e.message, total: '' }; }
}

async function main() {
  const key = readKey();
  console.log(`국토교통부 자료 이용 범위 — ${new Date().toISOString().slice(0, 10)} 확인\n`);
  const shut = [];
  for (const item of SCOPE) {
    const r = await probe(item, key);
    const mark = r.ok ? '✔ 열림' : '✘ 막힘';
    const tail = r.ok
      ? (r.total ? (item.kind === 'odcloud' ? `전국 ${Number(r.total).toLocaleString('ko-KR')}건`
          : `강남구 2026-11 ${Number(r.total).toLocaleString('ko-KR')}건`) : '')
      : `HTTP ${r.http} ${r.why}`;
    console.log(`  ${mark}  ${item.name.padEnd(18)} ${tail}`);
    if (!r.ok) shut.push(item);
  }
  if (!shut.length) { console.log('\n열 번 다 열려 있습니다.'); return; }
  console.log(`\n막힌 ${shut.length}개 — 포털에서 「활용신청」을 눌러야 열립니다(로그인 필요, 보통 즉시~며칠):\n`);
  for (const s of shut) console.log(`  ${s.name.padEnd(18)} ${LINK(s.id)}\n${' '.repeat(22)}${s.use}`);
  console.log(`\n신청한 뒤 이 명령을 다시 돌리면 무엇이 통과했는지 바로 보입니다.`);
}

if (process.argv[1] && process.argv[1].endsWith('molit-scope.mjs')) {
  main().catch(e => { console.error(`확인 실패: ${e.message}`); process.exitCode = 1; });
}
