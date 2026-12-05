#!/bin/bash
cd "$(dirname "$0")"
export DATA_DIR="$PWD/data" HOST=0.0.0.0 PORT=8787 HTTPS_PORT=8443
mkdir -p data
if ! command -v node >/dev/null; then
  osascript -e 'display dialog "Node.js n’est pas installé.\n\nTéléchargez la version LTS (22) sur https://nodejs.org/ puis relancez Lancer Voyage." buttons {"OK"}'
  open "https://nodejs.org/"
  exit 1
fi
if [ ! -f dist/index.html ]; then
  osascript -e 'display dialog "Dossier dist/ manquant. Utilisez le paquet voyage-pc.zip complet." buttons {"OK"}'
  exit 1
fi
exec node server/index.js
