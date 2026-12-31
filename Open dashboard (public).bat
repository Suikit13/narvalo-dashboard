@echo off
setlocal
cd /d "%~dp0"
title Dashboard Satisfactory - acces public
where python >nul 2>nul
if errorlevel 1 (
  echo Python est requis pour lancer le partage public.
  pause
  exit /b 1
)
python "%~dp0scripts\share.py" --open
echo.
echo Le partage public est arrete : l'URL publique n'est plus active.
pause
