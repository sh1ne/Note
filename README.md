# Noter

[noter.ryankrajniak.com](https://noter.ryankrajniak.com/) · [Open Now](https://noter.ryankrajniak.com/base/now) · [Release checklist](RELEASE.md) · [Local tests](tests/README.md)

A personal notebook for iPhone and desktop with offline edits, checklists, photos, encrypted backups and two-way sync. Cloudflare Pages serves the site at [noter.ryankrajniak.com](https://noter.ryankrajniak.com/). Firebase Authentication handles sign-in, and Firestore stores encrypted notebook data and pictures. **Before adding personal data, verify the [Firebase owner rules](RELEASE.md#firebase-owner-setup).**

## Using Noter

1. Set up the single Firebase account and publish the owner rules before the first use. Sign in with email and password, then create a **separate passphrase** of at least 16 characters on one device. Store it in a trusted password manager. Losing it can mean losing every note. Resetting the account password cannot recover it.
2. On each device, open the notebook online once. In iPhone Safari, open [Now](https://noter.ryankrajniak.com/base/now), then choose **Share → Add to Home Screen** and turn on **Open as Web App** if offered. Launch the new N icon online before relying on it offline. Installed copies have separate caches. Replace old shortcuts manually.
3. The regular site opens Scratch. The Home Screen icon opens Now in the default notebook. Use **+** for custom notes. **All Notes** lists custom notes. Search also checks Scratch, Now, Short-Term and Long-term. **More** has theme, font, notebook, Trash and backup controls.
4. **More → Lock notes** immediately hides the notebook and requires the passphrase to reopen it. Stay signed in for normal use. The page also locks after five idle minutes or on reload. Keep your device screen lock enabled. Use **Sign Out** to end the Firebase session. For iPhone AutoFill, save the passphrase separately under **Noter unlock** for the same website. Keep your email login entry for the sign-in page. Safari and the Home Screen app may each ask for sign-in once.

## Saving and backup

- The top bar shows **Saving…** during local writes and **Syncing…** while changes wait for Firestore. **Synced: Firebase** confirms the current version. **On device** means local storage only. Allow uploads to finish before leaving a note. Text edits, titles and new notes work offline after setup. Reconnecting retries automatically while unlocked. If **Retrying** persists, keep the app open and check the connection. If **Not saved** appears, keep the page open, copy the text to safety and retry.
- Tap below the last line to append, or tap within text to place the cursor. The top controls stay above the scrolling document.
- Moving a custom note to Trash syncs to other devices. All Notes confirms the count after Firebase accepts the change. **More → Trash** offers Restore, permanent deletion of one note, and **Empty Trash** for this notebook. Review the count before confirming. Emptying Trash permanently removes those note records. Independently stored picture data and prior backup files are separate. If another device changes the selection, reopen Trash to check what remains.
- When devices edit independently, check **All Notes** for a conflict copy and compare both versions. Initial sign-in, adding pictures, deletions and notebook administration require a connection. Opened pictures are cached when space permits.
- **More → Backups → Download Backup** downloads encrypted JSON, including active notes, pending edits and available pictures. Offline exports cover cached notebooks. Trash is excluded. Choose [Download backup viewer](public/recover.html) once from the same section. Keep a separate copy of both files. Open the reader locally in a modern browser to read an export without an account or server. It does not import records into the live database.
- Ordinary copy, email, system sharing and text-file export expose the selected plain text to the chosen destination. Treat these as separate from encrypted backups.

## Privacy boundaries

The sign-in screen and source are public. [Firestore rules](firestore.rules) restrict access to one configured Firebase UID. The checked-in template denies everyone until configured. There is no public signup flow. Disable self-service signup in Firebase as well. The app requires the private key-record path to be readable and a reserved safety path to be denied before online setup.

New notebook names, custom titles, text, formatted content, picture references, photos, pending changes and backup contents use client-side AES-256-GCM with fresh random nonces and record-specific authenticated context. The browser derives the in-memory key with PBKDF2-HMAC-SHA-256, a random 32-byte salt and 600,000 iterations. Firebase handles sign-in independently. IDs, timestamps, settings, size and activity metadata remain visible. A person controlling an unlocked session, compromised device or deployed code could access readable data. This is not an audited password manager. Store credentials and recovery codes in a dedicated password manager.

Version 1 uses separate Firestore collections and a separate IndexedDB cache. It leaves old unencrypted test records, old downloads and old browser caches untouched. New photos are compressed to JPEG and encrypted in separate, size-limited Firestore records without public download links. Removed pictures can leave encrypted objects behind so references in conflict copies survive. The previous Storage bucket is unnecessary for new uploads. The [Storage template](storage.rules) closes client access on a dedicated legacy bucket. Revoke old download tokens separately.

## Development

Use Node 22 or 24 and npm. Run `npm ci`, `npm run check` and `npm run build`. Use `npm start` for production service-worker tests. See [tests/README.md](tests/README.md) for the emulator setup. Keep production accounts and test builds separate.

## Cloudflare Pages

The live project `noter-ryankrajniak` uses **Direct Upload**. Pushing to GitHub updates the source only. The Pages deployment and Firebase rules each have their own release step.

1. Start from a clean checkout of the intended commit on `main` with Node 22 or 24. Run `npm ci` and `npm run check`.
2. Set `NOTER_FIREBASE_WEB` in the local build environment to the existing Firebase web app JSON. Use the six fields `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId` and `appId`. These public web settings are compiled into the browser bundle. Keep the configuration out of Git. Never use service account credentials.
3. Run `npm run build:cloudflare`. Use only the production `out` directory. Check that it includes `index.html`, `_next`, `_headers`, `_redirects`, `sw.js` and `manifest.json` at the top level. Keep test builds and source files out of the upload.
4. In Cloudflare, open **Workers & Pages → noter-ryankrajniak → Create deployment**. Upload the contents of `out` as a folder or a ZIP with `index.html` at its root. Use a preview for testing before publishing to production. No server functions or DNS changes are needed for a normal release.
5. Run `python3 tests/hosting.py` with curl installed to verify the public site. Open [Now](https://noter.ryankrajniak.com/base/now) in a private browser window. Expect the owner sign-in screen with the return path to Now. Inspect the login response for `X-Noter-Host: cloudflare-pages` and compare the [live manifest](https://noter.ryankrajniak.com/manifest.json) with [the source](public/manifest.json). Check the [recovery page](https://noter.ryankrajniak.com/recover) and [service worker](https://noter.ryankrajniak.com/sw.js).
6. If a deployment fails, restore the last working compatible Pages deployment. Never loosen Firebase rules to fix a hosting issue.

The export preserves bookmarked routes, the Home Screen shortcut and the encrypted backup reader. [Response headers](cloudflare/_headers) apply to the Cloudflare build. For future automation, see [Cloudflare Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/). The existing project supports Wrangler deployments. Native Git integration requires a new Pages project.

For a local build, the same browser settings can be exported individually in the shell.

```text
NEXT_PUBLIC_FIREBASE_API_KEY
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
NEXT_PUBLIC_FIREBASE_PROJECT_ID
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
NEXT_PUBLIC_FIREBASE_APP_ID
```

Never commit personal rules, credentials, private notes, backups or environment files. Earlier troubleshooting documents describe pre-1.0 versions. Use this README, [the release checklist](RELEASE.md) and executable tests for the current build.

All rights reserved.
