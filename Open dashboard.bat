@echo off
setlocal
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  start "" "%~dp0index.html"
  exit /b 0
)
start "Dashboard Satisfactory - serveur" /min python "%~dp0scripts\server.py" --open
