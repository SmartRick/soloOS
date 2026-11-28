@echo off
set "ROOT=%MAITIAN_HOME%"
if not defined ROOT set "ROOT=%USERPROFILE%\maitian"
if not exist "%ROOT%\mdldm-maitian\package.json" (
  echo [STOP] Maitian is NOT installed yet - %ROOT% not found.
  echo Please run install-windows.ps1 FIRST.
  pause
  exit /b 1
)
cd /d "%ROOT%\mdldm-maitian"
echo Checking platform login status and upload pages (no upload, no fill).
echo The API must already be running (4-start.bat).
node tools\maitian.mjs doctor %*
pause
