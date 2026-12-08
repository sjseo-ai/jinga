@echo off
chcp 65001 >nul
rem 메일 로그인이 왜 거부되는지 — 조합을 하나씩 걸어 보고 서버 응답을 그대로 보여 줍니다
cd /d "%~dp0.."
node scripts\mail-check.mjs
pause
