#!/usr/bin/env node
/**
 * 연재 기록 — 자치구 편을 어디까지 올렸는지.
 *
 * 왜 파일로 두나 — 이게 **사람 기억에만 있었습니다.** 일정을 다시 뽑을 때마다
 * `--done=노원구:2026-10-20,강서구:2026-10-23,…` 를 손으로 적어야 했고,
 * 한 번 틀리면 올린 글과 일정표의 회차 번호가 어긋났습니다(알림창의 「n회차 / 25」가 틀어짐).
 * 실제로 「광진구를 올렸는지」를 몰라서 일정 전체를 추측으로 잡아 둔 적이 있습니다 — 올렸습니다.
 *
 * 기록의 원천은 **블로그 RSS** 입니다. 손으로 적는 장부가 아니라 올라간 글 자체를 읽습니다.
 *   node scripts/post-log.mjs            기록 보기 — 올린 편 · 남은 편 · 다음 차례
 *   node scripts/post-log.mjs --sync     블로그 RSS 를 읽어 기록 갱신
 *
 * RSS 는 최근 50편만 주므로 **지우지 않고 합칩니다** — 오래된 편이 RSS 에서 밀려나도
 * 기록에는 남습니다. 받아오기가 실패하면 기록을 건드리지 않습니다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GU_ORDER, schedule } from './_post.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LOG = path.join(ROOT, 'data', 'post-log.json');

/** 네이버 블로그 RSS 한 편의 제목이 자치구 편인지 — 「<자치구> 아파트 평당 …」 */
export function guOfTitle(title) {
  const t = String(title || '');
  for (const gu of GU_ORDER) if (t.includes(`${gu} 아파트 평당`)) return gu;
  return null;
}

/** RSS 본문 → [{ date, gu, title, url }] (자치구 편만) */
export function parseFeed(xml) {
  const out = [];
  for (const item of String(xml || '').split('<item>').slice(1)) {
    const grab = re => (item.match(re) || [])[1] || '';
    const title = grab(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/) || grab(/<title>([\s\S]*?)<\/title>/);
    const gu = guOfTitle(title);
    if (!gu) continue;
    const pub = grab(/<pubDate>([\s\S]*?)<\/pubDate>/);
    const d = new Date(pub);
    out.push({
      date: Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10),
      gu, title: title.trim(),
      // RSS 가 붙이는 추적 꼬리표(?fromRss=true&trackingCode=rss)는 떼고 적습니다 — 오래 남는 기록입니다
      url: (grab(/<link><!\[CDATA\[([\s\S]*?)\]\]><\/link>/) || grab(/<link>([\s\S]*?)<\/link>/)).trim().split('?')[0],
    });
  }
  return out;
}

/**
 * 기존 기록과 합칩니다 — **지우지 않습니다.**
 * 같은 자치구가 둘이면 먼저 올린 날짜를 남깁니다(수정 재발행이 뒤에 올 수 있어서).
 */
export function merge(oldPosts, found) {
  const by = new Map();
  for (const p of [...(oldPosts || []), ...(found || [])]) {
    if (!p || !p.gu) continue;
    const was = by.get(p.gu);
    if (!was || (p.date && was.date && p.date < was.date) || (!was.date && p.date)) by.set(p.gu, { ...was, ...p });
  }
  return [...by.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

export function readLog() {
  try { return JSON.parse(fs.readFileSync(LOG, 'utf8')); }
  catch { return { blog: 'tjtlswns95', posts: [], syncedAt: null }; }
}

/** 올린 자치구 → `--done=` 과 같은 모양 [{ gu, date }] */
export function donePairs(log = readLog()) {
  return (log.posts || []).filter(p => GU_ORDER.includes(p.gu)).map(p => ({ gu: p.gu, date: p.date || '' }));
}

async function sync(log) {
  const url = `https://rss.blog.naver.com/${log.blog}.xml`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`RSS 를 받지 못했습니다: HTTP ${res.status}`);
  const found = parseFeed(await res.text());
  if (!found.length) throw new Error('RSS 에서 자치구 편을 찾지 못했습니다 — 제목 형식이 바뀌었는지 보세요');
  const before = (log.posts || []).length;
  log.posts = merge(log.posts, found);
  log.syncedAt = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(LOG, JSON.stringify(log, null, 2) + '\n');
  console.log(`RSS ${found.length}편에서 자치구 편을 읽었습니다 — 기록 ${before} → ${log.posts.length}편\n`);
  return log;
}

function show(log) {
  const W = ['일', '월', '화', '수', '목', '금', '토'];
  const day = d => { const t = new Date(d + 'T00:00:00Z'); return Number.isNaN(t.getTime()) ? '' : `(${W[t.getUTCDay()]})`; };
  const done = donePairs(log);
  const left = GU_ORDER.filter(g => !done.some(d => d.gu === g));
  console.log(`연재 기록 — 블로그 ${log.blog}${log.syncedAt ? ` · ${log.syncedAt} 확인` : ''}\n`);
  done.forEach((d, i) => console.log(`${String(i + 1).padStart(2)}. ${d.date}${day(d.date)}  ${d.gu}   ← 올림`));
  if (!left.length) { console.log(`\n25개 자치구를 모두 올렸습니다.`); return; }
  const start = new Date().toISOString().slice(0, 10);
  const rows = schedule(start, left);
  console.log('');
  rows.forEach((r, i) => console.log(`${String(done.length + i + 1).padStart(2)}. ${r.date}${day(r.date)}  ${r.gu}`));
  console.log(`\n올린 편 ${done.length} · 남은 편 ${left.length} · 다음 차례 ${left[0]} (${rows[0].date})`);
  console.log(`\n초안:  node scripts/post-draft.mjs ${left[0]}`);
}

if (process.argv[1] && process.argv[1].endsWith('post-log.mjs')) {
  const log = readLog();
  if (process.argv.includes('--sync')) {
    sync(log).then(show).catch(e => {
      // 받아오기가 실패해도 기록은 그대로입니다 — 있는 기록으로 보여 줍니다
      console.error(`갱신하지 못했습니다: ${e.message}\n기록은 건드리지 않았습니다.\n`);
      show(log);
      process.exitCode = 1;
    });
  } else show(log);
}
