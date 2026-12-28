# Local sync regression test

Run in a clean checkout without production environment files. Use Node 22 or 24, a Java runtime compatible with the Firebase CLI, Python 3 and Playwright. The test creates throwaway accounts on the local Auth emulator and uses the corresponding Firestore emulator. Keep all three processes on the same machine.

1. Install packages with `npm ci`, `python -m pip install playwright` and `python -m playwright install chromium`.
2. Start the demo services from the repo root with `npx firebase-tools emulators:start --only auth,firestore --project demo-note`.
3. In a second terminal, create a temporary, ignored `.env.local` in this test checkout with the following values. Remove any overrides inherited from the shell. Never deploy this configuration.

```text
NEXT_PUBLIC_FIREBASE_API_KEY=demo-key
NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-note
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=demo-note.firebaseapp.com
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=demo-note.appspot.com
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=1234567
NEXT_PUBLIC_FIREBASE_APP_ID=demo-note-app
```

4. Run `npm run build`, then `npm run start -- -H 127.0.0.1 -p 3111`.
5. In a third terminal run `python tests/offline.py`. The optional TEST_BROWSER environment variable points to a local Chromium executable.

The test uses a desktop context and a separate phone-sized Chromium profile. It quits and reopens the latter with networking disabled. This checks the production service worker and local database. It does not cover a physical iPhone, real Firebase data or live Storage uploads.

For a final device check, create a disposable note on desktop. Confirm it appears on the phone. Turn on Airplane Mode, edit the note, wait for **On device**, close the installed app, reopen it offline, and check the last sentence. Reconnect with the app open. Confirm exactly one updated note on desktop, then send a different edit back. Repeat with concurrent edits and confirm the conflict copy contains the second version.
