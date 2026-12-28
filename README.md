# Noter

[noter.ryankrajniak.com](https://noter.ryankrajniak.com/) · [Open Now](https://noter.ryankrajniak.com/base/now) · [Release checklist](RELEASE.md) · [Local tests](tests/README.md)

A personal notebook for iPhone and desktop with offline edits, checklists, photos, encrypted backups and two-way sync. The hosting target is Cloudflare Pages. Firebase Authentication and Firestore handle login and storage. See the [cutover checklist](RELEASE.md#hosting-and-metadata) for the production switch and verification. Keep private data out until the owner rules have been checked.

## Using Noter

1. Set up the single Firebase account and publish the owner rules before the first use. Sign in with email and password, then create a **separate passphrase** of at least 16 characters on one device. Store it in a trusted password manager. Losing it can mean losing every note. Resetting the account password cannot recover it.
2. On each device, open the notebook online once. In iPhone Safari, open [Now](https://noter.ryankrajniak.com/base/now), then choose **Share → Add to Home Screen** and turn on **Open as Web App** if offered. Launch the new N icon online before relying on it offline. Installed copies have separate caches. Replace old shortcuts manually.
3. The regular site opens Scratch. The Home Screen icon opens Now in the default notebook. Use **+** for custom notes. **All Notes** lists custom notes. Search also checks Scratch, Now, Short-Term and Long-term. **More** has theme, font, notebook, Trash and backup controls.
4. Use **More → Lock now** before leaving a device. The page also locks after five idle minutes or on reload. Keep your device screen lock enabled. Use **Sign Out** to end the Firebase session.

## Saving and backup

- **Saving** means a local write is underway. **On device** means this browser has the encrypted draft. Text creation, renaming and editing work offline after setup. Keep the site data until all changes sync.
- **Synced** means the server confirmed a version. If **Retrying** or **Sync pending** persists, reconnect, keep the app open and use **More → Sync Now**. If **Not saved** appears, keep the page open, copy your text to safety and retry. Split very long notes.
- When devices edit independently, check **All Notes** for a conflict copy and compare both versions. Initial sign-in, adding pictures, deletions and notebook administration require a connection. Opened pictures are cached when space permits.
- **More → Download Backup** downloads encrypted JSON, including active notes, pending edits and available pictures. Offline exports cover cached notebooks. Trash is excluded. Also download the [standalone backup reader](public/recover.html) from More. Open it locally in a modern browser to read an export without an account or server. It does not import records into the live database.
- Ordinary copy, email, system sharing and text-file export expose the selected plain text to the chosen destination. Treat these as separate from encrypted backups.

## Privacy boundaries

The sign-in screen and source are public. [Firestore rules](firestore.rules) restrict access to one configured Firebase UID. The checked-in template denies everyone until configured. There is no public signup flow. Disable self-service signup in Firebase as well. The app requires the private key-record path to be readable and a reserved safety path to be denied before online setup.

New notebook names, custom titles, text, formatted content, picture references, photos, pending changes and backup contents use client-side AES-256-GCM with fresh random nonces and record-specific authenticated context. The browser derives the in-memory key with PBKDF2-HMAC-SHA-256, a random 32-byte salt and 600,000 iterations. Firebase handles sign-in independently. IDs, timestamps, settings, size and activity metadata remain visible. A person controlling an unlocked session, compromised device or deployed code could access readable data. This is not an audited password manager. Store credentials and recovery codes in a dedicated password manager.

Version 1 uses separate Firestore collections and a separate IndexedDB cache. It leaves old unencrypted test records, old downloads and old browser caches untouched. New photos are compressed to JPEG and encrypted in separate, size-limited Firestore records without public download links. Removed pictures can leave encrypted objects behind so references in conflict copies survive. The previous Storage bucket is unnecessary for new uploads. The [Storage template](storage.rules) closes client access on a dedicated legacy bucket. Revoke old download tokens separately.

## Development

Use Node 22 or 24 and npm. Run `npm ci`, `npm run check` and `npm run build`. Use `npm start` for production service-worker tests. See [tests/README.md](tests/README.md) for the emulator setup. Keep production accounts and test builds separate.

## Cloudflare Pages

Connect this repository to Pages using Git integration. Choose `main`, framework **None**, build command `npm run build:cloudflare` and output directory `out`. Leave the root directory as-is. Use Node 22 or 24. The resulting static app needs no server functions.

Set the production build variable `NOTER_FIREBASE_WEB` to the existing Firebase web app configuration as one JSON object. Required fields are `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId` and `appId`. Supply only the web client configuration. Never use a service account file. These six public fields are compiled into the browser bundle. Keep them out of repository history. For untrusted preview builds, use a separate test project or disable previews.

The export preserves the Home Screen path, login, encrypted backup reader and service worker. Pages serves the client shell on direct notebook bookmarks. The build copies response policies from [cloudflare/_headers](cloudflare/_headers). The standard Node build remains available during migration.

For a local build, the same browser settings can be exported individually in the shell.

```text
NEXT_PUBLIC_FIREBASE_API_KEY
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
NEXT_PUBLIC_FIREBASE_PROJECT_ID
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
NEXT_PUBLIC_FIREBASE_APP_ID
```

Never commit personal rules, credentials, private notes, backups or environment files. GitHub pushes deploy app code separately from Firebase rules. Earlier troubleshooting documents describe pre-1.0 versions. Use this README, [the release checklist](RELEASE.md) and executable tests for the current build.

All rights reserved.
