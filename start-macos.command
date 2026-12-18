#!/bin/bash
cd "$(dirname "$0")"
if command -v node >/dev/null 2>&1; then
  (sleep 1; open "http://localhost:8080/") &
  node serve.mjs 8080
elif command -v python3 >/dev/null 2>&1; then
  (sleep 1; open "http://localhost:8080/") &
  python3 -m http.server 8080 --bind 127.0.0.1
else
  echo "Nie znaleziono Node.js ani Pythona 3. Zainstaluj Node.js z https://nodejs.org"
  read -n 1
fi
