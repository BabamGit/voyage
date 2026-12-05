#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
export DATA_DIR="$PWD/data" HOST=0.0.0.0 PORT=8787 HTTPS_PORT=8443
mkdir -p data
if ! command -v node >/dev/null; then
  echo "Node.js n'est pas installé."
  echo "Ubuntu/Debian :  sudo apt install nodejs  (ou installez Node 22 LTS depuis https://nodejs.org/)"
  echo "Fedora :         sudo dnf install nodejs"
  echo "Ou : https://nodejs.org/ → LTS 22"
  exit 1
fi
if [ ! -f dist/index.html ]; then
  echo "Dossier dist/ manquant. Utilisez le paquet voyage-pc.zip."
  exit 1
fi
exec node server/index.js
