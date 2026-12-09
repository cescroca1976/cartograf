#!/bin/sh
# Cartògraf: servidor local (macOS / Linux). Obre http://localhost:8777/
cd "$(dirname "$0")"
( sleep 1; (open http://localhost:8777/ 2>/dev/null || xdg-open http://localhost:8777/ 2>/dev/null) ) &
python3 -m http.server 8777
