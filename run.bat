@echo off
title MISA AMIS Mini CRM
cd /d "%~dp0"

echo ===================================================
echo   MISA AMIS Mini CRM
echo ===================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [LOI] Chua cai Node.js. Tai ban LTS tai https://nodejs.org roi chay lai run.bat.
  echo.
  pause
  exit /b 1
)

rem Check Node version, install packages when needed, prepare backend\.env
node "%~dp0scripts\setup.mjs"
if errorlevel 1 (
  pause
  exit /b 1
)

echo.
echo Dang khoi chay Backend (cong 5000) va Frontend (cong 5173)...
start "MISA CRM - Backend" cmd /k "cd /d "%~dp0backend" && node server.js"
start "MISA CRM - Frontend" cmd /k "cd /d "%~dp0frontend" && npm run dev -- --port 5173 --strictPort"

node "%~dp0scripts\setup.mjs" --wait
if errorlevel 1 (
  pause
  exit /b 1
)

start "" http://localhost:5173
echo.
echo Da mo http://localhost:5173 tren trinh duyet.
echo De tat CRM: dong 2 cua so "MISA CRM - Backend" va "MISA CRM - Frontend".
echo.
timeout /t 10
