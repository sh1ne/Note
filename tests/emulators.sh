#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export NO_PROXY="localhost,127.0.0.1" no_proxy="localhost,127.0.0.1" CI=true
export GCLOUD_PROJECT=demo-note
export TEST_BROWSER="${TEST_BROWSER:-}"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
cp firebase.json "$temp/"
sed "s/request.auth.uid == ''/request.auth.uid == 'noter-demo-owner'/" firestore.rules > "$temp/firestore.rules"
export NOTE_TEST_ROOT="$PWD"
if [[ -n "${FIREBASE_TEST_BIN:-}" ]]; then
  cli=("$FIREBASE_TEST_BIN")
else
  cli=(npx -y firebase-tools@latest)
fi
"${cli[@]}" emulators:exec --config "$temp/firebase.json" --only auth,firestore --project demo-note 'cd "$NOTE_TEST_ROOT" && bash tests/run.sh'
