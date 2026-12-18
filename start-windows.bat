@echo off
cd /d "%~dp0"
where node >nul 2>nul
if %errorlevel%==0 (
  start "" http://localhost:8080/
  node serve.mjs 8080
  goto :eof
)
where py >nul 2>nul
if %errorlevel%==0 (
  start "" http://localhost:8080/
  py -m http.server 8080 --bind 127.0.0.1
  goto :eof
)
where python >nul 2>nul
if %errorlevel%==0 (
  start "" http://localhost:8080/
  python -m http.server 8080 --bind 127.0.0.1
  goto :eof
)
echo Nie znaleziono Node.js ani Pythona. Zainstaluj Node.js z https://nodejs.org i uruchom ponownie.
pause
