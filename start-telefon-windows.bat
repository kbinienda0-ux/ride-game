@echo off
cd /d "%~dp0"
where node >nul 2>nul
if %errorlevel%==0 (
  node serve.mjs 8080 --lan
  pause
  goto :eof
)
echo Do grania na telefonie potrzebny jest Node.js: https://nodejs.org
pause
