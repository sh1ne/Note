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
  # Only the throwaway test copy can talk to emulator Auth and Firestore.
  sed -i.bak 's|note-3cc91|demo-note|g;s|https://firestore.googleapis.com|http://127.0.0.1:8080|g' "$testdir/_worker.js"
  rm "$testdir/_worker.js.bak"
  state=$(mktemp -d)
  export NOTER_KV_TEST_STATE="$state"
  "$PAGES_TEST_BIN" pages dev "$testdir" --kv NOTER_BACKUPS --persist-to "$state" --ip 127.0.0.1 --port 3111 --compatibility-date 2026-01-01 &
else
  node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3111 > /dev/null &
fi
server=$!
trap 'kill "$server" 2>/dev/null || true; if [[ -n "${testdir:-}" ]]; then rm -rf "$testdir" "$state"; fi' EXIT
for n in {1..60}; do if curl -sf http://127.0.0.1:3111/login >/dev/null; then break; fi; sleep 0.5; done
if [[ -n "${PAGES_TEST_BIN:-}" ]]; then
  curl -fsSI http://127.0.0.1:3111/base/now | grep -i 'x-noter-host: cloudflare-pages'
fi
node tests/backup.mjs
if [[ -n "${PAGES_TEST_BIN:-}" ]]; then node tests/widget.mjs; fi
node tests/permissions.cjs
if [[ "${NOTER_DEVICE_TEST:-}" = 1 ]]; then
  export PATH="$(dirname "$PAGES_TEST_BIN"):$PATH"
  python3 -u tests/device.py
else
  python3 -u tests/offline.py
fi
