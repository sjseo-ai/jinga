@echo off
chcp 65001 >nul
setlocal
rem 진가 주간 작업
rem   1) 실거래·전월세 자료 갱신(최근 3개월 갈아 끼우기)
rem   2) 짝짓기 → 추정 시세 → 전세가율 → /decision 색인 → 단지 페이지·검색 색인 다시 만들기
rem   3) 주간 보고서  4) Vercel 재배포  5) 구독자에게 보고서 메일
rem
rem 2026-11-26 — 1)2) 를 여기 붙였습니다. 그 전까지 이 작업은 **갱신 없이 배포만** 해서,
rem 매주 묵은 자료를 그대로 다시 올리고 있었습니다.
rem   매매 15126468 · 전월세 15126474 를 각각 최근 3개월만 다시 받아 그 달을 통째로 갈아 끼웁니다
rem   (취소된 거래가 사라지도록 — 덧붙이면 가짜 최고가가 영구히 남습니다. docs/schema.md 참고).
rem   호출 수는 25개 자치구 x 3개월 x 2종 = 150건, 개발계정 하루 10,000건 안에서 넉넉합니다.
rem
rem 중간에 실패하면 **배포를 건너뜁니다** — 반쯤 갱신된 자료를 올리는 것보다 지난 배포를 두는 쪽이 낫습니다.
rem 보고서·메일은 갱신과 무관하므로(구독 자치구를 그때 직접 조회) 실패해도 계속 나갑니다.
rem
rem 2026-11-19 — 주 1회 서울 전체 KB 집계는 여기서 돌리지 않습니다.
rem 매주 수천 건을 긁어 쌓아 두는 것이 KB 약관 제14조 제1항 제5호가 말하는 무단 수집에 가장 가깝습니다.
rem 보고서는 구독 조건에 해당하는 자치구만 직접 조회하도록 이미 되어 있습니다(weekly-report.mjs 주석 8행).
rem rem node scripts\build-kb-gu.mjs >> reports\weekly-report.log 2>&1
rem
rem 결과: reports\YYYY-MM-DD\주간보고서.html, reports\latest.html · 실행 기록: reports\weekly-report.log
cd /d "%~dp0.."
if not exist reports mkdir reports
set SKIP_DEPLOY=
echo ===== %date% %time% >> reports\weekly-report.log

rem ---- 0) 이번 주에 이미 나갔으면 여기서 끝냅니다 -----------------------------
rem 이 작업은 **매일** 돕니다(2026-12-07 변경). 월요일 08:30 한 번만 노리면
rem 그 순간을 놓치는 즉시 일주일이 통째로 날아갑니다 — 11-30, 12-07 두 주를 그렇게 놓쳤습니다.
rem 기준은 로그가 아니라 **구독자 기록**(lastWeeklySentAt)입니다. 보고서를 만들었는지가 아니라
rem 사람이 받았는지가 중요합니다. 이미 받았으면 2초 만에 끝나므로 매일 돌려도 쌉니다.
node scripts\weekly-due.mjs >> reports\weekly-report.log 2>&1
set DUE=%errorlevel%
rem 종료코드를 **정확히** 봅니다(1=이미 나감, 0=보내야 함). `if errorlevel 1` 로 보면
rem 스크립트가 죽어 종료코드가 0xC0000409 같은 음수가 될 때 거짓이 되어, 「건너뜁니다」를
rem 찍고도 작업 전체를 돌립니다 — 2026-12-08 에 실제로 그랬습니다(scripts/mail-lib.mjs finish).
if "%DUE%"=="1" (
  echo ===== %date% %time% 건너뜀 ^(이번 주는 이미 나갔습니다^) >> reports\weekly-report.log
  endlocal
  exit /b 0
)
if not "%DUE%"=="0" echo       [주의] weekly-due.mjs 종료코드 %DUE% — 판단을 못 했으니 보내는 쪽으로 진행합니다 >> reports\weekly-report.log

rem ---- 1) 자료 갱신 --------------------------------------------------------
echo       [1/2] 실거래·전월세 최근 3개월 갱신 >> reports\weekly-report.log
node scripts\refresh-trades.mjs >> reports\weekly-report.log 2>&1
if errorlevel 1 goto datafail
node scripts\build-rents.mjs --refresh >> reports\weekly-report.log 2>&1
if errorlevel 1 goto datafail

rem ---- 2) 갱신된 자료로 다시 계산 ------------------------------------------
rem 순서가 중요합니다 — 짝짓기가 먼저여야 새로 들어온 단지가 추정 시세에 잡히고,
rem 전세가율은 매매 추정가를 분모로 쓰므로 trade-prices 뒤에 와야 합니다.
echo       [2/2] 짝짓기 → 추정 시세 → 전세가율 → /decision 색인 >> reports\weekly-report.log
rem **--save 가 빠져 있었습니다**(2026-12-06 발견) — 짝짓기를 계산만 하고 저장하지 않아,
rem 다음 단계가 묵은 data/trade-match.json 을 읽었습니다. 로그에는 매주 정상으로 보였습니다.
rem 그 사이 새로 붙은 단지는 추정 시세에 한 번도 들어가지 못했습니다.
node scripts\match-trades.mjs --save >> reports\weekly-report.log 2>&1
if errorlevel 1 goto datafail
node scripts\build-trade-prices.mjs >> reports\weekly-report.log 2>&1
if errorlevel 1 goto datafail
node scripts\build-rent-prices.mjs >> reports\weekly-report.log 2>&1
if errorlevel 1 goto datafail
node scripts\build-decision.mjs >> reports\weekly-report.log 2>&1
if errorlevel 1 goto datafail
rem 단지 페이지 1,951장 + 자치구 33장 + **통합검색 색인**을 다시 만듭니다.
rem 2026-12-03 에 넣었습니다 — 그 전까지 집계만 바뀌고 페이지는 묵은 채 배포됐습니다.
rem build-decision 뒤여야 합니다: 색인이 「보고서가 있는 단지」를 그 결과로 가립니다.
node scripts\build-pages.mjs >> reports\weekly-report.log 2>&1
if errorlevel 1 goto datafail
echo       자료 갱신·재계산 끝 >> reports\weekly-report.log
goto report

:datafail
echo *** 자료 갱신이 중간에 실패했습니다. 바로 위 기록을 보세요. >> reports\weekly-report.log
echo *** 이번 주는 배포를 건너뜁니다 — 사이트는 지난 배포 상태로 남습니다. >> reports\weekly-report.log
set SKIP_DEPLOY=1

:report
node scripts\weekly-report.mjs >> reports\weekly-report.log 2>&1
if defined SKIP_DEPLOY (
  echo *** 배포 건너뜀 >> reports\weekly-report.log
) else (
  node scripts\deploy-vercel.mjs >> reports\weekly-report.log 2>&1
)
node scripts\send-weekly-mail.mjs >> reports\weekly-report.log 2>&1
echo ===== %date% %time% 끝 >> reports\weekly-report.log
endlocal
