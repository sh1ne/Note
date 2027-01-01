# Offline, privacy and sync regression suite

Use a clean, isolated checkout with no production environment files or Firebase variables. Run from the repository root in Bash. Use Node 22 or 24, Python 3 with Playwright and a Java version required by the installed Firebase CLI. The CLI's Java requirement changes across releases. The local test harness also accepts an absolute path to a compatible CLI via FIREBASE_TEST_BIN.

1. Run `npm ci`, `python3 -m pip install playwright`, and `python3 -m playwright install chromium`. TEST_BROWSER may point at a local Chromium executable.
2. Create a temporary ignored `.env.local` file with exactly the demo configuration below. Never deploy this environment.
3. Run `npm run check`, `npm run build`, then `bash tests/emulators.sh`. Local ports 3111, 8080 and 9099 must be free. Each run uses fresh emulator data. Remove the temporary demo environment after testing.

```text
NEXT_PUBLIC_FIREBASE_API_KEY=demo-key
NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-note
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=demo-note.firebaseapp.com
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=demo-note.appspot.com
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=1234567
NEXT_PUBLIC_FIREBASE_APP_ID=demo-note-app
```

The shell harness personalizes only a temporary copy of the rules for a fixed demo UID. It starts Firebase emulators and a production-mode local app. The test identities are synthetic. HTTPS requests in the browser profiles are blocked. Use fresh emulators only.

- [permissions.cjs](permissions.cjs) checks first unlock, existing records, valid and invalid writes, note and picture ownership, and access to legacy collections. Tests use a signed-out client and a second signed-in account as well as the owner. All identities and documents stay in the emulators.
- [offline.py](offline.py) covers cold launches, sign-in, wrong passphrases, the Now shortcut, two independent device profiles, offline shutdown and reload, conflicts, exports, photos, editing, search, notebook management and locking. It exercises multi-select removal, canceling Empty Trash, stale confirmations after a second device restores a note, and permanent removal of test records. WebKit also checks blank-area taps, inline caret placement, viewport resizing and the pinned controls.
- Run `npm audit --omit=dev` for a production dependency check.

These tests use Chromium and a phone-sized touch profile. For the additional mobile WebKit checks, install the Playwright WebKit browser and its dependencies, then run `NOTER_TEST_WEBKIT=1 bash tests/emulators.sh` with the same demo build. They do not validate physical iOS, live Firebase permissions, production billing limits, actual DNS, email delivery or the native iOS share sheet. Use the [release checklist](../RELEASE.md) for those checks.

## Cloudflare Pages

Use the same demo settings in an isolated checkout. Export them into the shell and run the full suite against the static build. Set `PAGES_TEST_BIN` to the path to a local Wrangler 4 executable.

```bash
set -a
source .env.local
set +a
NOTER_LOCAL_TEST=1 npm run build:cloudflare
PAGES_TEST_BIN="$(command -v wrangler)" bash tests/emulators.sh
```

The test harness serves a temporary copy of the export, enabling loopback connections only in that copy. It checks the Cloudflare response header before the tests. Never publish an emulator build.

The Pages run includes [widget.mjs](widget.mjs), which runs the generated clipboard script with simulated Scriptable APIs, and [backup.mjs](backup.mjs), which checks viewer permissions, stale writes and revocation alongside archive rotation. Browser tests verify an active note and a picture directly against the Firestore emulator, pair the widget, independently decrypt styled and numbered text, exercise manual refresh and verify that turning it off blocks reads. They also cover the offline header, a simulated keyboard overlay, list marker widths, offline additions and opening a conflict copy. Use a physical iPhone to check Home Screen rendering and iOS refresh timing.

The two-device tests force a failed local write and verify the retried text in another browser. With WebKit and Pages enabled, the suite simulates standalone iOS, including paired resume, a fresh shortcut launch, opt-out and revocation. A physical iPhone is still needed to check the handoff between Scriptable, Shortcuts and the installed app.

### Trusted device and recovery drill

Run `NOTER_DEVICE_TEST=1 PAGES_TEST_BIN="$(command -v wrangler)" bash tests/emulators.sh` with the isolated demo Pages export above, local Firestore and Auth emulators, and both Playwright engines installed. This run uses fresh data. It checks trust across launches and logout, password-manager verification, network-independent recovery from the temporary KV store, image integrity and overdue backup warnings. The local recovery CLI reads only the disposable KV namespace. No production account is required.

## Public hosting check

Run `python3 tests/hosting.py` from the production checkout with curl on your path. This read-only check requests the public site at `noter.ryankrajniak.com`. It checks response policies, login and signup routing, the shortcut, icons, service worker and recovery reader. It uses no credentials and makes no Firebase requests. Run the emulator suite separately to test signed-in behavior.
