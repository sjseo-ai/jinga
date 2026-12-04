@echo off
chcp 65001 >nul
rem 연재 회차 자료 최신화 — 올리는 날 아침에 그날 기준으로 다시 받아 둡니다.
rem   1) 정적 페이지  2) 초안 25편  3) 초안 HTML
rem
rem 평당가는 **국토교통부 실거래**입니다(2026-11-26 부터). 자료 갱신은 주간 작업이 합니다 —
rem 이 배치는 갱신된 자료로 페이지·초안만 다시 만듭니다.
rem
rem 배포는 **일부러 하지 않습니다.** 숫자를 사람이 한 번 보고 결정해야 하고,
rem 사진(shot-gu.mjs)은 배포된 화면을 찍기 때문에 배포보다 먼저 찍으면 옛 숫자가 박힙니다
rem (2026-10-30 강남구에서 실제로 그렇게 나갔습니다).
rem
rem 실행 기록: reports\serial-refresh.log
cd /d "%~dp0.."
if not exist reports mkdir reports
echo ===== %date% %time% 연재 자료 최신화 시작 >> reports\serial-refresh.log
rem 2026-11-26 — KB 지역시세 전수 수집을 여기서도 돌리지 않습니다.
rem weekly-report.bat 은 2026-11-19 에 바로 이 호출을 약관 때문에 껐는데(「매주 수천 건을 긁어
rem 쌓아 두는 것이 무단 수집에 가장 가깝다」), 이 배치는 그대로 돌리고 있었습니다. 그리고 그
rem 평당가가 **발행되는 글 본문에** 실렸습니다 — 끈 쪽과 안 끈 쪽이 공존했습니다.
rem 이제 초안은 trade-price-seoul.json(국토교통부 실거래)을 씁니다.
rem 옛 KB 평당가로 견주어 보려면 손으로: npm run kb:gu  그리고  post-draft.mjs <구> --source=kb
rem 2026-11-26 — KB 주차 수집을 여기서 돌리지 않습니다.
rem 2026-11-24 에 KB 파생물을 site/public 에서 전부 뺐고, 주차는 K-apt 신고값만 씁니다.
rem 이 줄이 남아 있던 탓에, 한 번 돌리면 금지된 kb-seoul-parking.json 이 배포 폴더에 되살아나
rem 테스트를 깨고, 다음 build-pages 가 KB 주차 숫자를 단지 페이지 본문에 찍고(_pages.mjs 203·227행),
rem weekly-report.bat 이 그것을 무인으로 배포했습니다. 읽는 곳도 이제 없습니다.
rem 두 출처가 얼마나 엇갈리는지 다시 재려면 손으로: node scripts\build-kb-parking.mjs seoul
rem (결과는 data\work\ 에 떨어지는 내부본입니다)
node scripts\build-pages.mjs >> reports\serial-refresh.log 2>&1
node scripts\post-draft.mjs --all --save >> reports\serial-refresh.log 2>&1
node scripts\build-post-html.mjs >> reports\serial-refresh.log 2>&1
echo ===== %date% %time% 끝 (배포·사진은 사람이) >> reports\serial-refresh.log
