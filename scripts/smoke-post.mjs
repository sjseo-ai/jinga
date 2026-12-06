// 자치구 연재 글감(_post.mjs) 스모크 테스트 — 순수 계산, 네트워크 없음
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GU_ORDER, isSorted, yearOf, toComplex, rentPct, guFacts, schedule, man, pct,
  MIN_DONG_COMPLEXES, MIN_DONG_TRADES, minDongCount, MIN_PARK_PER, orderWithFirst,
} from '../scripts/_post.mjs';
import { draft } from '../scripts/post-draft.mjs';
import { parseFeed, guOfTitle, merge, donePairs } from '../scripts/post-log.mjs';

test('자치구 25개가 가나다순으로 빠짐없이', () => {
  assert.equal(GU_ORDER.length, 25);
  assert.equal(new Set(GU_ORDER).size, 25, '중복 없음');
  assert.equal(isSorted(), true, '가나다순이 아닙니다');
  assert.equal(GU_ORDER[0], '강남구');
  assert.equal(GU_ORDER[24], '중랑구');
  assert.equal(isSorted(['강동구', '강남구']), false, '검사가 실제로 거르는지');
});

test('준공일 읽기 — 이상한 값은 「모름」', () => {
  assert.equal(yearOf('19970828'), 1997);
  assert.equal(yearOf('20250101'), 2025);
  assert.equal(yearOf(''), null);
  assert.equal(yearOf(null), null);
  assert.equal(yearOf('1997'), null, '8자리가 아니면');
  assert.equal(yearOf('18000101'), null, '너무 옛날이면 잘못된 값');
});

// [id, name, gu, dong, under50, far, bcr, lat, lng, maxFloor, hall, approved, households, rentUnits]
const row = (o = {}) => [
  o.id ?? 1, o.name ?? '가나아파트', o.gu ?? '강동구', o.dong ?? '명일동', 0,
  o.far ?? 250, 20, 37.5, 127.1, o.maxFloor ?? 15, o.hall ?? '계단식',
  o.approved ?? '20100101', o.households ?? 500, o.rentUnits ?? 0,
];

test('단지 한 줄 읽기', () => {
  const c = toComplex(row({ name: '테스트', households: 500, rentUnits: 100, far: 180 }));
  assert.equal(c.name, '테스트');
  assert.equal(c.households, 500);
  assert.equal(c.far, 180);
  assert.equal(c.year, 2010);
  assert.equal(rentPct(c), 20);
});

test('임대 비율 — 세대수를 모르면 셈하지 않습니다', () => {
  assert.equal(rentPct({ households: 1000, rentUnits: 300 }), 30);
  assert.equal(rentPct({ households: 841, rentUnits: 737 }), 87.6);
  assert.equal(rentPct({ households: 500, rentUnits: 0 }), 0, '임대 0세대는 진짜 0');
  assert.equal(rentPct({ households: null, rentUnits: 100 }), null);
  assert.equal(rentPct({ households: 500, rentUnits: null }), null, '모르는 것을 0% 라고 하면 안 됩니다');
});

const DATA = {
  asOf: '2026.09.11',
  seoul: { avgPerPyeong: 6000 },
  gu: {
    강동구: {
      count: 60, households: 90000, avgPerPyeong: 7000,
      dongs: [
        { name: '둔촌동', count: 21, avgPerPyeong: 9500 },
        { name: '명일동', count: 21, avgPerPyeong: 7100 },
        { name: '천호동', count: 10, avgPerPyeong: 4000 },
      ],
    },
  },
  complexes: [
    row({ id: 1, name: '큰단지', households: 3000, approved: '20200101', far: 300 }),
    row({ id: 2, name: '낡은단지', households: 800, approved: '19850101', far: 160 }),
    row({ id: 3, name: '임대많은단지', households: 1000, rentUnits: 700, approved: '20100101' }),
    row({ id: 4, name: '작은단지', households: 120, approved: '20000101' }),
    row({ id: 5, name: '남의구', gu: '강남구', households: 900 }),
  ],
  kapt: {
    1: { households: 3000, parkUnder: 4500, parkGround: 100, subwayStation: '둔촌동', subwayLine: '9호선' },
    2: { households: 800, parkUnder: 0, parkGround: 400 },
    3: { households: 1000, parkUnder: 900, parkGround: 50, subwayStation: '명일', subwayLine: '5호선' },
  },
  // KB 가 보는 주차 — K-apt 와 같은 쪽을 가리키게 둡니다(1: 1.53, 2: 0.5, 3: 0.95)
  kbPark: {
    1: { total: 4700, per: 1.57 },
    2: { total: 420, per: 0.53 },
    3: { total: 960, per: 0.96 },
  },
  union: { sites: [
    { gu: '강동구', name: '낡은단지 재건축정비사업 조합', step: '조합설립인가', live: true },
    { gu: '강동구', name: '끝난곳 재건축정비사업 조합', step: '조합해산', live: false },
    { gu: '강남구', name: '남의구 조합', step: '조합설립인가', live: true },
  ] },
};

test('구 글감 — 다른 구 단지는 섞이지 않습니다', () => {
  const f = guFacts('강동구', DATA);
  assert.equal(f.gu, '강동구');
  assert.equal(f.scale.total, 4, '강남구 단지는 빠짐');
  assert.equal(f.scale.households, 3000 + 800 + 1000 + 120);
  assert.equal(f.scale.biggest[0].name, '큰단지');
  assert.equal(guFacts('없는구', DATA), null);
});

test('시세 — 서울 평균 대비와 동네 격차', () => {
  const p = guFacts('강동구', DATA).price;
  assert.equal(p.perPyeong, 7000);
  assert.equal(p.vsSeoul, 116.7, '7000/6000');
  assert.equal(p.topDongs[0].name, '둔촌동', '비싼 동이 앞');
  // 이 표본은 동이 셋뿐이라 셋 다 위 목록에 들어갑니다 — 「싼 쪽」에 또 적으면 같은 동을 두 번 적는 셈입니다
  assert.deepEqual(p.lowDongs, []);
  assert.equal(p.spread, 2.4, '9500/4000');
});

test('주차 — 세대당 1대 못 미치는 곳과 지하주차장 없는 곳', () => {
  const p = guFacts('강동구', DATA).parking;
  assert.equal(p.count, 3);
  assert.equal(p.best[0].name, '큰단지', '세대당 1.53대');
  assert.equal(p.best[0].per, 1.53);
  assert.equal(p.worst[0].name, '낡은단지', '세대당 0.5대');
  assert.equal(p.under1, 2, '낡은단지 0.5대 · 임대많은단지 0.95대 — 0.95도 1대 미만입니다');
  assert.equal(p.noUnder, 1, '지하 0대인 곳');
});

test('재건축 여력 — 용적률 낮고 오래된 곳 + 살아 있는 조합만', () => {
  const r = guFacts('강동구', DATA).rebuild;
  assert.equal(r.lowFarCount, 1, '용적률 160% · 1985년');
  assert.equal(r.lowFar[0].name, '낡은단지');
  assert.equal(r.unions.length, 1, '해산한 조합과 남의 구는 빠짐');
  assert.equal(r.unions[0].step, '조합설립인가');
});

test('임대 비율 높은 단지', () => {
  const r = guFacts('강동구', DATA).rent;
  assert.equal(r.over30, 1);
  assert.equal(r.highest[0].name, '임대많은단지');
  assert.equal(r.highest[0].pct, 70);
});

test('자료가 비면 그 꼭지는 통째로 빠집니다 — 0 으로 적지 않습니다', () => {
  const bare = { complexes: DATA.complexes, gu: {}, seoul: {}, kapt: {}, union: { sites: [] } };
  const f = guFacts('강동구', bare);
  assert.equal(f.price, null, '시세 자료가 없으면 null');
  assert.equal(f.parking, null, '주차 자료가 없으면 null');
  assert.equal(f.subway, null);
  assert.equal(f.rebuild.unions.length, 0);
  assert.ok(f.scale.total > 0, '단지 목록만으로 되는 것은 남습니다');
});

test('연재 일정 — 화·금, 가나다순, 25편', () => {
  const s = schedule('2026-10-14');
  assert.equal(s.length, 25);
  assert.equal(s[0].gu, '강남구');
  assert.equal(s[24].gu, '중랑구');
  // 2026-10-14 는 수요일 → 첫 글은 16일(금)
  assert.equal(s[0].date, '2026-10-16');
  assert.equal(s[1].date, '2026-10-20', '다음은 화요일');
  for (const r of s) {
    const d = new Date(r.date + 'T00:00:00Z').getUTCDay();
    assert.ok(d === 2 || d === 5, `${r.date} 가 화·금이 아닙니다`);
  }
  // 시작일이 바로 화요일이면 그날부터
  assert.equal(schedule('2026-10-13')[0].date, '2026-10-13');
  assert.throws(() => schedule('어제'), /날짜/);
});

test('숫자 꾸미기', () => {
  assert.equal(man(12032), '12,032');
  assert.equal(man(null), null);
  assert.equal(pct(56, 66), 84.8);
  assert.equal(pct(1, 0), null, '0 으로 나누지 않습니다');
});

test('「동네 평균」 걸름값은 원천에 따라 다릅니다', () => {
  // KB 의 count 는 **단지 수**, 실거래의 count 는 **거래 건수**입니다. 같은 2 를 쓰면
  // 실거래에서는 2건짜리 동이 동네 평균으로 올라갑니다 — 한 집이 동네를 대표합니다.
  assert.equal(minDongCount('개 단지'), MIN_DONG_COMPLEXES);
  assert.equal(minDongCount(undefined), MIN_DONG_COMPLEXES, '원천을 모르면 보수적으로 KB 기준');
  assert.equal(minDongCount('건'), MIN_DONG_TRADES);
  assert.ok(MIN_DONG_TRADES > MIN_DONG_COMPLEXES, '거래 건수 기준이 더 높아야 합니다');
});

test('실거래로 쓰면 거래가 얄팍한 동이 동네 평균에서 빠집니다', () => {
  const d = JSON.parse(JSON.stringify(DATA));
  d.dongUnit = '건';                                   // 실거래 원천
  d.priceSource = '국토교통부 실거래가';
  d.gu.강동구.dongs.push({ name: '두건뿐인동', count: 2, avgPerPyeong: 30000 });
  d.gu.강동구.dongs.push({ name: '열건인동', count: 10, avgPerPyeong: 9000 });
  const f = guFacts('강동구', d);

  assert.equal(f.dongMin, MIN_DONG_TRADES, '쓴 걸름값을 글감에 남겨야 합니다');
  assert.ok(!f.price.topDongs.some(x => x.name === '두건뿐인동'),
    '거래 2건으로 동네 평균을 내면 한 집이 동네를 대표합니다');
  assert.ok(f.price.topDongs.some(x => x.name === '열건인동'), '10건은 들어가야 합니다');

  // KB 원천이면 같은 자료에서 2건짜리도 들어옵니다(그때 count 는 「단지 2곳」이라 맞는 값)
  const kbF = guFacts('강동구', { ...d, dongUnit: '개 단지' });
  assert.equal(kbF.dongMin, MIN_DONG_COMPLEXES);
  assert.ok(kbF.price.topDongs.some(x => x.name === '두건뿐인동'));
});

test('본문이 적는 걸름값이 실제로 센 걸름값과 같습니다', () => {
  // 2026-11-26 까지 본문은 「거래가 10건 이상인 동만 셉니다」라고 적으면서 **2건부터 셌습니다.**
  // 글귀를 손으로 적어 두면 셈이 바뀔 때 같이 바뀌지 않습니다 — 그래서 숫자를 글감에서 가져옵니다.
  for (const unit of ['건', '개 단지']) {
    const d = JSON.parse(JSON.stringify(DATA));
    d.dongUnit = unit;
    const f = guFacts('강동구', d);
    const body = draft(f);
    if (!f.price || f.price.topDongs.length < 2) continue;      // 그 꼭지가 없으면 검사할 것도 없습니다
    const m = body.match(/\((?:거래가|단지가) ([\d,]+)(?:건|곳) 이상인 동만 셉니다\)/);
    assert.ok(m, `걸름값을 적은 줄이 없습니다 (${unit})`);
    assert.equal(Number(m[1].replace(/,/g, '')), f.dongMin,
      `글은 ${m[1]} 이라고 적는데 실제로는 ${f.dongMin} 부터 셌습니다 (${unit})`);
  }
});

test('단지 한 곳뿐인 동은 「동네 평균」으로 쓰지 않습니다', () => {
  // 종로구 평동(단지 1곳 · 평당 10,260만원)이 구 전체를 8배 격차로 보이게 했습니다
  const d = JSON.parse(JSON.stringify(DATA));
  d.gu.강동구.dongs.push({ name: '한곳뿐인동', count: 1, avgPerPyeong: 30000 });
  const p = guFacts('강동구', d).price;
  assert.equal(MIN_DONG_COMPLEXES, 2);
  assert.ok(!p.topDongs.some(x => x.name === '한곳뿐인동'), '표본 1곳은 순위에서 빠져야 합니다');
  assert.equal(p.spread, 2.4, '격차 계산에도 섞이면 안 됩니다(30000/4000=7.5 가 되어선 안 됨)');
});

test('「빠듯한 곳」은 세대당 1대 미만만 — 넉넉한 곳과 겹치면 안 됩니다', () => {
  // 자료가 적은 구에서 best 5 와 worst 5 가 같은 단지로 채워지던 문제
  const d = JSON.parse(JSON.stringify(DATA));
  d.kapt = {
    1: { households: 3000, parkUnder: 4500, parkGround: 100 },   // 1.53
    3: { households: 1000, parkUnder: 1200, parkGround: 50 },    // 1.25
  };
  d.kbPark = { 1: { total: 4700, per: 1.57 }, 3: { total: 1260, per: 1.26 } };
  const p = guFacts('강동구', d).parking;
  assert.equal(MIN_PARK_PER, 1);
  assert.equal(p.under1, 0, '둘 다 1대 이상');
  assert.deepEqual(p.worst, [], '1대 넘는 단지를 「빠듯한 곳」이라 적으면 거짓입니다');
  assert.equal(p.best.length, 2);
  const names = new Set([...p.best, ...p.worst].map(x => x.name));
  assert.equal(names.size, p.best.length + p.worst.length, '양쪽에 같은 단지가 올라오지 않습니다');
});

test('하지 않은 교차검증을 했다고 적지 않습니다', () => {
  // 2026-11-24 에 KB 주차 자료를 배포에서 뺀 뒤 `kbPer` 가 늘 null 이 되어, 「두 자료가 같은 쪽을
  // 가리키는 단지만」 걸러낸 이름 목록이 **통째로 비었습니다.** 그런데 본문은 그 문구를 계속
  // 적고 있었습니다 — 비어 있는 목록을 가리키면서. 2026-11-26 에 잡았습니다.
  const d = JSON.parse(JSON.stringify(DATA));
  delete d.kbPark;                                  // KB 주차 자료가 없는 지금 상태

  const f = guFacts('강동구', d);
  assert.equal(f.parking.crossChecked, false, '견줄 자료가 없으면 교차검증이 아닙니다');
  assert.ok(f.parking.best.length + f.parking.worst.length > 0,
    'KB 자료가 없어도 K-apt 신고값으로 이름은 올려야 합니다 — 목록이 조용히 사라지면 안 됩니다');

  const body = draft(f);
  assert.ok(!/두 자료가 모두 같은 쪽을 가리키는 단지만/.test(body),
    '하지 않은 교차검증을 했다고 적고 있습니다');
  assert.ok(!/국토부·KB 두 자료로 교차 확인/.test(body), '제목도 같습니다');
  assert.match(body, /이 한 가지 출처만 보고 적었습니다/, '한 출처뿐임을 밝혀야 합니다');

  // KB 자료가 **있으면** 예전 규칙이 그대로 살아 있어야 합니다
  const withKb = guFacts('강동구', DATA);
  assert.equal(withKb.parking.crossChecked, true);
  const body2 = draft(withKb);
  assert.match(body2, /두 자료가 모두 같은 쪽을 가리키는 단지만/,
    '두 출처가 있으면 엇갈리는 단지를 빼고 그렇게 적어야 합니다');
});

test('표본 건수는 **그 자치구의 것**을 적는다', () => {
  // 2026-12-01 에 잡았습니다. 「도봉구 아파트 평당가는 2,573만원 … ※ 최근 3개월 실거래
  // **10,040건**의 중앙값입니다」 — 10,040 은 **서울 전체**이고 도봉구는 576건이었습니다.
  // 표본을 17배 부풀려 말한 셈이고, 표본 크기는 「이 숫자를 얼마나 믿을까」의 유일한 단서입니다.
  const d = JSON.parse(JSON.stringify(DATA));
  d.dongUnit = '건';
  d.priceMonths = 3;
  d.priceSource = '국토교통부 실거래가';
  d.seoul = { avgPerPyeong: 4625, count: 10040 };       // 서울 전체 — 이 숫자가 본문에 오면 안 됩니다
  const f = guFacts('강동구', d);
  const body = draft(f);

  assert.ok(f.price.count > 0, '그 구의 건수가 글감에 있어야 합니다');
  assert.ok(f.price.count !== 10040, '테스트 자료에서 구 건수와 서울 건수가 달라야 의미가 있습니다');
  const m = body.match(/최근 (\d+)개월 (\S+) 실거래 ([\d,]+)건의 중앙값/);
  assert.ok(m, '표본을 밝힌 줄이 없습니다');
  assert.equal(m[2], '강동구', '어느 지역의 표본인지 적어야 합니다');
  assert.equal(Number(m[3].replace(/,/g, '')), f.price.count, '그 구의 건수여야 합니다');
  assert.ok(!/실거래 10,040건의 중앙값/.test(body), '서울 전체 건수를 그 구의 표본으로 적고 있습니다');
});

test('먼저 다룰 구를 앞으로 — 나머지는 가나다순 그대로', () => {
  const o = orderWithFirst(['노원구', '강서구', '성북구']);
  assert.equal(o.length, 25, '빠지거나 늘어나지 않습니다');
  assert.equal(new Set(o).size, 25, '중복 없음');
  assert.deepEqual(o.slice(0, 3), ['노원구', '강서구', '성북구'], '준 순서 그대로 앞에');
  assert.equal(o[3], '강남구', '나머지는 가나다순');
  assert.ok(!o.slice(3).includes('노원구'), '앞으로 뺀 구가 뒤에 또 나오지 않습니다');
  assert.deepEqual(orderWithFirst([]), GU_ORDER, '아무것도 안 주면 그대로');
  assert.deepEqual(orderWithFirst(['없는구']), GU_ORDER, '목록에 없는 이름은 무시');
  // 일정에도 그대로 실립니다
  const s = schedule('2026-10-20', o);
  assert.equal(s[0].gu, '노원구');
  assert.equal(s[0].date, '2026-10-20');
  assert.equal(s.length, 25);
});

test('두 자료가 엇갈리는 단지는 초안 목록에서 빠지고, 몇 곳을 뺐는지 남깁니다', () => {
  // 2026-11-12 명일 신동아 — K-apt 0.62 로 「빠듯한 곳」에 적었는데 KB 는 1.05 였습니다
  const d = JSON.parse(JSON.stringify(DATA));
  d.kbPark = {
    1: { total: 4700, per: 1.57 },
    2: { total: 850, per: 1.06 },   // K-apt 0.5 ↔ KB 1.06 — 엇갈립니다
    3: { total: 960, per: 0.96 },
  };
  const p = guFacts('강동구', d).parking;
  assert.equal(p.disputed, 1);
  assert.ok(!p.worst.some(x => x.name === '낡은단지'), '엇갈리는 단지는 이름을 올리지 않습니다');
  assert.equal(p.worst[0].name, '임대많은단지', '둘 다 1대 미만인 곳만 남습니다');
  assert.equal(p.under1, 2, '세어 보는 숫자는 K-apt 그대로 — 목록에서 뺐다고 없던 일이 되진 않습니다');
});

test('「싼 쪽」에 위에서 이미 적은 동이 또 나오면 안 됩니다', () => {
  // 관악구는 단지 2곳 이상인 동이 봉천·남현·신림 셋뿐이라, 비싼 순 3곳과 싼 순 3곳이 통째로 겹쳤습니다
  // — 「가장 비싼 봉천동」 바로 아래에 「싼 쪽은 … 봉천동」이 나왔습니다.
  const d = JSON.parse(JSON.stringify(DATA));
  d.gu['강동구'].dongs = [
    { name: '봉천동', count: 43, avgPerPyeong: 5005 },
    { name: '남현동', count: 6, avgPerPyeong: 3665 },
    { name: '신림동', count: 49, avgPerPyeong: 3335 },
  ];
  const p = guFacts('강동구', d).price;
  assert.equal(p.dongCount, 3);
  assert.deepEqual(p.topDongs.map(x => x.name), ['봉천동', '남현동', '신림동']);
  assert.deepEqual(p.lowDongs, [], '셋뿐이면 「싼 쪽」은 비워 둡니다 — 같은 동을 두 번 적느니 안 적습니다');

  // 동이 넉넉하면 겹치지 않는 아래쪽만 남습니다
  d.gu['강동구'].dongs = [1, 2, 3, 4, 5, 6, 7].map((n, i) => ({ name: `동${n}`, count: 5, avgPerPyeong: 9000 - i * 500 }));
  const q = guFacts('강동구', d).price;
  assert.deepEqual(q.topDongs.map(x => x.name), ['동1', '동2', '동3', '동4', '동5']);
  assert.deepEqual(q.lowDongs.map(x => x.name), ['동7', '동6'], '싼 순이되 위 목록과 겹치지 않는 것만');
  assert.equal(new Set([...q.topDongs, ...q.lowDongs].map(x => x.name)).size, 7, '같은 동이 양쪽에 오르지 않습니다');
});

/* ── 연재 기록 (2026-12-06) ─────────────────────────────────────────────────
   어디까지 올렸는지가 **사람 기억에만** 있어서, 일정을 뽑을 때마다 손으로 적어야 했고
   실제로 「광진구를 올렸는지」를 몰라 일정을 추측으로 잡아 둔 적이 있습니다(올렸습니다).
   이제 블로그 RSS 를 읽어 기록합니다 — 읽기와 합치기가 틀리면 조용히 회차가 어긋나므로 묶어 둡니다. */
test('RSS 에서 자치구 편만 골라 읽는다', () => {
  const xml = `<rss><channel>
    <item><title><![CDATA[광진구 아파트 평당 6,901만원 — 2026년 11월 국토교통부 실거래가로 본 광진구]]></title>
      <link><![CDATA[https://blog.naver.com/x/1]]></link><pubDate>Fri, 20 Nov 2026 09:00:00 +0900</pubDate></item>
    <item><title><![CDATA[한은 기준금리 인상과 파급효과]]></title>
      <link><![CDATA[https://blog.naver.com/x/2]]></link><pubDate>Thu, 26 Nov 2026 09:00:00 +0900</pubDate></item>
    <item><title><![CDATA[서울에서 30대가 첫 집을 가장 많이 산 구 TOP 3 — 노원·강서·성북]]></title>
      <link><![CDATA[https://blog.naver.com/x/3]]></link><pubDate>Thu, 15 Oct 2026 09:00:00 +0900</pubDate></item>
  </channel></rss>`;
  const got = parseFeed(xml);
  assert.equal(got.length, 1, '자치구 편 하나만 — 산업분석 글과 TOP3 안내글은 회차가 아닙니다');
  assert.equal(got[0].gu, '광진구');
  assert.equal(got[0].date, '2026-11-20');
  assert.match(got[0].url, /blog\.naver\.com/);
});

test('제목에서 자치구를 집는다 — 「<자치구> 아파트 평당」 형식만', () => {
  assert.equal(guOfTitle('도봉구 아파트 평당 3,100만원 — 2026년 11월 실거래가로 본 도봉구'), '도봉구');
  assert.equal(guOfTitle('강남구 아파트값이 또 올랐다'), null, '형식이 다르면 회차로 세지 않습니다');
  assert.equal(guOfTitle(''), null);
});

test('기록은 지우지 않고 합친다 — RSS 는 최근 50편만 줍니다', () => {
  const old = [{ gu: '노원구', date: '2026-10-20', title: 'ㄱ' }, { gu: '강서구', date: '2026-10-23', title: 'ㄴ' }];
  const found = [{ gu: '강서구', date: '2026-10-23', title: 'ㄴ' }, { gu: '광진구', date: '2026-11-20', title: 'ㄷ' }];
  const m = merge(old, found);
  assert.deepEqual(m.map(x => x.gu), ['노원구', '강서구', '광진구'], '밀려난 편이 사라지지 않고, 날짜순으로');
  assert.equal(m.length, 3, '같은 자치구를 두 번 세지 않습니다');
});

test('같은 자치구가 둘이면 먼저 올린 날짜를 남긴다 — 수정 재발행이 회차를 밀지 않게', () => {
  const m = merge([{ gu: '강남구', date: '2026-10-30' }], [{ gu: '강남구', date: '2026-12-01' }]);
  assert.equal(m.length, 1);
  assert.equal(m[0].date, '2026-10-30');
});

test('일정은 기록에서 올린 편을 빼고 남은 것만 잡는다', () => {
  const log = { blog: 'x', posts: [{ gu: '노원구', date: '2026-10-20' }, { gu: '광진구', date: '2026-11-20' }] };
  const done = donePairs(log);
  assert.deepEqual(done.map(d => d.gu), ['노원구', '광진구']);
  const left = GU_ORDER.filter(g => !done.some(d => d.gu === g));
  assert.equal(left.length, 23);
  assert.equal(left.includes('광진구'), false, '올린 편이 일정에 다시 오르면 안 됩니다');
  assert.equal(schedule('2026-12-06', left)[0].gu, '강남구');
});

test('자치구가 아닌 이름은 기록에서 걸러진다', () => {
  assert.deepEqual(donePairs({ posts: [{ gu: '수원시', date: '2026-01-01' }, { gu: '중구', date: '2026-02-02' }] })
    .map(d => d.gu), ['중구']);
});
