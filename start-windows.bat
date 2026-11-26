@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Node.js（需要 v18+），请先前往 https://nodejs.org/ 安装。
  pause
  exit /b 1
)
node start.mjs
pause
