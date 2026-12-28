set -euo pipefail
[[ "$GCLOUD_PROJECT" == 'demo-note' && "$FIRESTORE_EMULATOR_HOST" == '127.0.0.1:8080' && "$FIREBASE_AUTH_EMULATOR_HOST" == '127.0.0.1:9099' ]]
testdir=
if [[ -n "${PAGES_TEST_BIN:-}" ]]; then
  # Never expose the local endpoints in the deployable headers.
  grep -rFq 'demo-note.firebaseapp.com' out/_next/static || { echo 'Build the demo export first'; exit 1; }
  testdir=$(mktemp -d)
  cp -R out/. "$testdir/"
  sed -i.bak 's|connect-src |connect-src http://127.0.0.1:8080 http://127.0.0.1:9099 |' "$testdir/_headers"
  rm "$testdir/_headers.bak"
  "$PAGES_TEST_BIN" pages dev "$testdir" --ip 127.0.0.1 --port 3111 --compatibility-date 2026-01-01 &
else
  node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3111 > /dev/null &
fi
server=$!
trap 'kill "$server" 2>/dev/null || true; if [[ -n "${testdir:-}" ]]; then rm -rf "$testdir"; fi' EXIT
for n in {1..60}; do if curl -sf http://127.0.0.1:3111/login >/dev/null; then break; fi; sleep 0.5; done
if [[ -n "${PAGES_TEST_BIN:-}" ]]; then
  curl -fsSI http://127.0.0.1:3111/base/now | grep -i 'x-noter-host: cloudflare-pages'
fi
node tests/permissions.cjs
python3 -u tests/offline.py
