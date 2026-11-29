#!/bin/zsh -l
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null || ! command -v firebase >/dev/null || ! command -v java >/dev/null; then
  echo 'The local demo needs Node.js 22.12+, Firebase CLI and Java 21+. See README.md.'
  read '?Press Return to close.'
  exit 1
fi
if [ ! -f dist/index.html ]; then
  npm run build || { read '?Build failed. Press Return to close.'; exit 1; }
fi
npm run demo
