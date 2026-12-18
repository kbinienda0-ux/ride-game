#!/bin/bash
cd "$(dirname "$0")"
if command -v node >/dev/null 2>&1; then
  node serve.mjs 8080 --lan
else
  echo "Na telefonie (ta sama sieć Wi-Fi) wpisz w przeglądarce:"
  echo "   http://$(ipconfig getifaddr en0 2>/dev/null || echo ADRES_IP_MACA):8080/"
  python3 -m http.server 8080 --bind 0.0.0.0
fi
