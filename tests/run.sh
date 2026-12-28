set -euo pipefail
[[ "$GCLOUD_PROJECT" == 'demo-note' && "$FIRESTORE_EMULATOR_HOST" == '127.0.0.1:8080' && "$FIREBASE_AUTH_EMULATOR_HOST" == '127.0.0.1:9099' ]]
node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3111 > /dev/null &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for n in {1..40}; do if curl -sf http://127.0.0.1:3111/login >/dev/null; then break; fi; sleep 0.5; done
node tests/permissions.cjs
python3 -u tests/offline.py
