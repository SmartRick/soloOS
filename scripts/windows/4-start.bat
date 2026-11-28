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
echo Maitian server starting. Dashboard: http://localhost:8790/
echo Keep this window open - closing it stops Maitian.
call pnpm start
pause
