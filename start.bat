@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
title Twiggy Genie
echo Twiggy Genie
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [x] Node.js is not installed. Install version 24 or newer from https://nodejs.org and run this again.
  goto :fail
)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODE_MAJOR=%%v
if !NODE_MAJOR! LSS 24 (
  echo [x] Node.js !NODE_MAJOR! is too old. Install version 24 or newer from https://nodejs.org and run this again.
  goto :fail
)

for %%f in (restaurants.json dishes.json) do if not exist "data\%%f" (
  echo [x] data\%%f is missing. Restore the data folder from the repository.
  goto :fail
)

if not exist ".env" (
  copy /y ".env.example" ".env" >nul
  echo [i] Created .env from the template.
)
set "PORT=3000"
set "HAS_KEY="
for /f "usebackq eol=# tokens=1,* delims==" %%a in (".env") do (
  if /i "%%a"=="PORT" if not "%%b"=="" set "PORT=%%b"
  if /i "%%a"=="GEMINI_API_KEY" if not "%%b"=="" set "HAS_KEY=1"
)
if not defined HAS_KEY echo [i] GEMINI_API_KEY is empty in .env, so chat is off. Everything else works.

netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul
if not errorlevel 1 (
  echo [x] Port %PORT% is already in use. Close that program, or change PORT in .env, and run this again.
  goto :fail
)

call :deps "." "server"
if errorlevel 1 goto :fail
call :deps "web" "web app"
if errorlevel 1 goto :fail

echo [.] Building
call npm run -s build
if errorlevel 1 goto :fail
call npm --prefix web run -s build >nul
if errorlevel 1 (
  echo [x] The web app did not build. Run "npm --prefix web run build" to see why.
  goto :fail
)

echo [.] Starting on http://localhost:%PORT%  (press Ctrl+C to stop)
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 60;$i++){try{Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://localhost:%PORT%/healthz | Out-Null; Start-Process http://localhost:%PORT%; break}catch{Start-Sleep 1}}"
call npm run -s start
if errorlevel 1 goto :fail
exit /b 0

:deps
rem Installs into this project only, and again when the lock file has changed.
fc /b "%~1\package-lock.json" "%~1\node_modules\.installed-lock" >nul 2>nul
if not errorlevel 1 exit /b 0
echo [.] Installing %~2 packages
call npm --prefix "%~1" ci --no-audit --no-fund --loglevel=error
if errorlevel 1 (
  echo [x] Could not install %~2 packages. Check your internet connection and run this again.
  exit /b 1
)
copy /y "%~1\package-lock.json" "%~1\node_modules\.installed-lock" >nul
exit /b 0

:fail
echo.
pause
exit /b 1
