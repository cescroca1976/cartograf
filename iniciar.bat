@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0iniciar.ps1"
echo.
echo El servidor s'ha aturat. Si hi ha un error a dalt, envia'm una captura.
pause
