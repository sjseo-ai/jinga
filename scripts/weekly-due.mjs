// 이번 주 보고서가 **아직 안 나갔는지** 봅니다. 주간 작업의 맨 앞에서 부릅니다.
//   종료코드 0 = 보내야 함(작업 계속)   1 = 이미 나감(작업 건너뜀)
//
// 왜 — 월요일 08:30 한 번만 노리면 그 순간을 놓치는 순간 **일주일이 통째로 날아갑니다.**
// 실제로 2026-11-30 과 12-07 두 주를 놓쳤고, 작업 스케줄러 기록 로그가 꺼져 있어
// 이유조차 남지 않았습니다. 그래서 **매일 돌리되 이미 나갔으면 2초 만에 끝내는** 쪽으로 바꿉니다.
//
// 「나갔다」의 기준은 로그가 아니라 **구독자 기록**(lastWeeklySentAt)입니다 —
// 보고서를 만들었는지가 아니라 **사람이 받았는지**가 중요합니다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMailConfig, listSubscribers, finish } from './mail-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const log = m => console.log(`[${new Date().toLocaleTimeString('ko-KR', { hour12: false })}] ${m}`);

/** 한국 시간 기준 이번 주 월요일 00:00 (UTC 시각으로) */
export function weekStart(now = new Date()) {
  const k = new Date(now.getTime() + 9 * 3600e3);
  const back = (k.getUTCDay() + 6) % 7;                 // 월=0 … 일=6
  const d = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() - back));
  return new Date(d.getTime() - 9 * 3600e3);            // KST 자정 → UTC
}

/** 아직 이번 주 보고서를 못 받은 구독자 */
export function pending(subs, now = new Date()) {
  const from = weekStart(now).getTime();
  return (subs || []).filter(s => s.status === 'confirmed'
    && !(s.lastWeeklySentAt && Date.parse(s.lastWeeklySentAt) >= from));
}

if (process.argv[1] && process.argv[1].endsWith('weekly-due.mjs')) {
  const ws = weekStart();
  const label = new Date(ws.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
  let subs = null;
  try {
    subs = await listSubscribers(readMailConfig());
  } catch (e) {
    // 구독자 목록을 못 읽으면 **보내는 쪽으로** 기웁니다 — 안 보내는 실수가 더 나쁩니다
    log(`구독자 목록을 읽지 못했습니다(${e.message}) — 안전하게 작업을 진행합니다`);
  }
  if (!subs) {
    await finish(0);
  } else {
    const left = pending(subs);
    const confirmed = subs.filter(s => s.status === 'confirmed').length;
    if (!left.length) {
      log(`이번 주(${label}~) 보고서는 이미 ${confirmed}명에게 나갔습니다 — 건너뜁니다`);
      await finish(1);
    } else {
      log(`이번 주(${label}~) 아직 못 받은 구독자 ${left.length}/${confirmed}명 — 작업을 진행합니다`);
      await finish(0);
    }
  }
}
