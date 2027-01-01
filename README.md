# Noter

[noter.ryankrajniak.com](https://noter.ryankrajniak.com/) · [Open Now](https://noter.ryankrajniak.com/base/now) · [Release checklist](RELEASE.md) · [Local tests](tests/README.md)

A personal notebook for iPhone and desktop with offline edits, checklists, photos, encrypted backups and two-way sync. Cloudflare Pages serves the site at [noter.ryankrajniak.com](https://noter.ryankrajniak.com/). Firebase Authentication handles sign-in, and Firestore stores encrypted notebook data and pictures. **Before adding personal data, verify the [Firebase owner rules](RELEASE.md#firebase-owner-setup).**

## Using Noter

1. Set up the single Firebase account and publish the owner rules before the first use. Sign in with email and password, then create a **separate passphrase** of at least 16 characters on one device. Store it in a trusted password manager. Losing it can mean losing every note. Resetting the account password cannot recover it.
2. On each device, open the notebook online once. In iPhone Safari, open [Now](https://noter.ryankrajniak.com/base/now), then choose **Share → Add to Home Screen** and turn on **Open as Web App** if offered. Launch the new N icon online before relying on it offline. Installed copies have separate caches. Replace old shortcuts manually.
3. The regular site opens Scratch. The Home Screen icon opens Now by default, or the paired Scratch when Scratch-first is enabled. Use **+** for custom notes. The open custom note occupies one slot between **+** and **Scratch**. Switching away removes that shortcut. The note stays in **All Notes**. **All Notes** lists custom notes. Search also checks Scratch, Now, Short-Term and Long-term. **More** has theme, font, notebook, Trash and backup controls.
4. Stay signed in for normal use. On a personal device, check **Keep unlocked on this device** when entering the passphrase to reopen without another prompt. Otherwise the notebook locks after five idle minutes or on reload. Keep your device screen lock enabled. Use **More → Sign Out** to remove trust here and end the Firebase session. A new sign-in or cleared browser storage requires the passphrase. For iPhone AutoFill, save the passphrase separately under **Noter unlock** for the same website. Keep your email login entry for the sign-in page. Safari and the Home Screen app may each ask for sign-in once.

### Recovering access

Use **More → Backup → Check saved passphrase** to verify the separate **Noter unlock** entry in your password manager. Run this from a second trusted device too. The check runs locally, never changes your notes and never signs you out. If the check fails, keep the working device signed in. Changing the Firebase password cannot recover encrypted notes. Keep access to the password manager independent of Noter.

## Optional iPhone widget

1. Install [Scriptable](https://apps.apple.com/us/app/scriptable/id1405459188). The widget needs no purchase.
2. Open the notebook whose Scratch page you want. Under **More → iPhone widget**, tap **Copy script**. In Scriptable tap **+**, paste the script and name it **Scratch**.
3. In Noter tap **Enable preview**, then **Copy pairing code**. Run the script with **▶**. Paste only that code into **Pair**. Once the preview appears, copy something harmless to replace the code on your clipboard. Never paste your Noter password or passphrase into Scriptable.
4. Hold a blank spot on the Home Screen. Tap **Edit → Add Widget → Scriptable** and choose the wide **Medium** size. Hold the widget, choose **Edit Widget** and set **Script** to **Scratch**. Tap the title or body to try opening the installed Noter web app. The widget uses the unofficial iOS `webapp://` link with the app ID `/`. iOS may open Now or resume your last page.
5. If a tap stops at All Scripts, open **More → iPhone widget → Widget opens Scriptable? → Copy app link**. In Apple Shortcuts, create **Open Noter**, add **Open URLs** and paste the link. Press ▶ to verify the installed app opens. The link is `webapp://noter.ryankrajniak.com/base/now`. If the installed icon uses a different path, use its exact path. Support for this launch method varies by iOS release.
6. If that works, tap **Test shortcut** in Noter. Hold the widget, choose **Edit “Scriptable”**, replace the whole **Parameter** with `shortcut`, refresh and tap the note text. If offered, set **When Interacting → Open URL** to `shortcuts://run-shortcut?name=Open%20Noter` as well. The widget sends no note text, clipboard or pairing code to Shortcuts. The N icon remains available if iOS ignores the link.

Use `shortcut` for the installed iPhone app. With an active pairing, **More → iPhone widget → Open Scratch whenever Noter opens on this iPhone** defaults to on. Open the paired notebook online once after updating. This also applies when switching back to the app normally, because iOS can resume an existing session without passing along the widget link. Active transfers, unsaved edits and dialogs are protected. Turn this setting off to resume the previous screen instead.

**Updating an existing widget** — Wait for **Synced: Firebase**. In **More → iPhone widget**, tap **Update preview**, then **Copy script**. Replace all the text in your existing Scratch script in Scriptable. Save and run it once. The widget reuses your pairing.

The Medium widget shows nine rows per column, using two columns when that fits more entries. Read down the left column first. Blank lines and pictures are skipped. Numbered lists, bold and underline are preserved. Long entries wrap and can fill multiple rows.

**Refresh** — Tap the timestamp or **↻** in the upper right. **Checked** shows the latest successful widget read. **Preview** shows when Noter prepared that copy. A fresh read can return the previous version. Wait for **Synced: Firebase** in Noter, choose **More → iPhone widget → Update preview**, then tap **↻** again. Cloudflare may take a minute or more to make changes visible from another network.

An unlocked, connected session publishes a changed preview after typing pauses and Firebase confirms the edit. Automatic writes normally wait at least 15 seconds between changes. Returning to the Home Screen can trigger an earlier upload, but iOS can suspend the app. iOS also controls automatic widget reloads. The widget is separate from sync and backups.

Anyone who sees your screen can read the preview, even while Noter is locked. Keep sensitive text out of Scratch. The script intentionally skips Lock Screen widget sizes. The code grants read access to this preview until revoked. Keep it private and use only trusted scripts in Scriptable. The script stores the code in Scriptable’s Keychain. Its separate preview key never goes to the server in plaintext. The owner can recover the pairing from a copy encrypted under the notebook key. Cloudflare KV stores the encrypted preview separately from backups and expires it after 30 days without updates.

To stop sharing, remove the widget, tap **More → iPhone widget → Turn off**, then run the script and choose **Forget code**. Cloudflare changes can take time to propagate and iOS may keep an old snapshot until the widget refreshes. To change notebooks, turn off the old preview before enabling the new one.

## Editing

- **Select All** beside the title selects the note body and scrolls the first selected content into view. Select a passage and open the purple **Send text** menu. **Copy to** leaves it in place. **Cut to** moves it. Choose Now, Short or Long within this notebook. Transfers require a connection. Cut updates both notes in a single transaction. If the outcome is uncertain, check both notes before retrying.
- **Undo** steps back through up to 200 edits in the open note. A typed word with its leading space, pasted passage, line break or swipe takes one step. Your keyboard may submit a suggestion or composed text as one edit. **Redo** restores one step. Opening another note or loading a replacement from another device resets this history.
- At the start of a numbered line, press Backspace once to remove the number and return the paragraph to the left margin. The previous item stays numbered. You can also tap the number itself. A second Backspace removes the blank paragraph without bringing the marker back.
- Press Enter as usual. Drag the dots on the right of a paragraph. A preview follows your finger and a mint line marks where it will land. Bullets, numbered items and checkboxes can be reordered within their own list. A wrapped paragraph moves as one line.
- Tap the six dots to set an optional priority from 1 to 10 or an estimate from 5 minutes to 8 hours. The priority appears to the left of the time. Pick a shortcut or drag the slider horizontally or vertically. Steps are 5 minutes through 1 hour, then 15 minutes through 8 hours. Tap outside the panel or **Done** to save. **Cancel** discards changes. Tap a selected priority again to remove it, or choose **Clear both** to remove both values. You can also drag the time badge up or down directly and release to save.
- Saving a priority or time orders ranked tasks in that note from 10 to 1. Within one rank, shorter estimates come first, then untimed tasks. Equal times and untimed ties keep their relative order. Blank lines, photos and headings keep their places. A task stays in its note. You can drag to adjust the order. To sort an existing note, tap a task’s dots and **Done**. One **Undo** reverses the change and its sort. Opening or typing in a note never triggers sorting.
- Hold the dots or a line of text for a quarter second, then release without dragging. **Line copied** briefly confirms success. If the browser blocks copying, the line stays selected for the system Copy command. The system clipboard and email are outside the encrypted notebook. The purple menu uses a saved selection so the phone's native edit callout can close.
- Swipe left on the text until **Done** turns mint, then release to remove the line. Slide back before releasing to cancel. Tap **Undo** to put it back. Short swipes, vertical scrolling, photo lines and active text selections are excluded.
- **Undo** and **Redo** sit beside **Select All**. Available actions appear in mint. Each formatting command gets a separate undo step. Opening a different note, reloading, or receiving a replacement from another device starts a fresh edit history.
- Tap, click or hold a photo to enlarge it. Pinch or use **−** and **+** to zoom, drag to pan, and tap **Fit** to see the whole picture. **Select** highlights the photo inside your note. Tap empty space outside the photo, use **×** or press **Escape** to close the viewer.
- Each phone navigation target is 58 pixels tall. The 17-pixel strip above the targets ignores taps. The plus sign flashes mint when pressed, and the new note takes the active tab.

## Saving and backup

- Purple **Saving…** means a local write is in progress. Blue **Sync pending** means the current edit is saved here and waiting for Firebase. Green **Synced: Firebase** means the device upload queue is empty and the current note and active notebook match the latest server-confirmed Firestore snapshot. The comparison includes the note identity, revision, title, rich text, search text and photo references. A cached snapshot or one with pending writes cannot confirm a save. The indicator does not verify each picture file, unsent edits on another device or the separate cloud backup. **Checking** means confirmation is pending. **Saved here · Offline** means edits can only sync after reconnecting. Leave Noter open and unlocked until sync finishes. For **Not saved**, keep the page open, copy the text and retry.
- Tap **Synced: Firebase** in a note for an independent check. Noter requests that note from Firestore, compares the decrypted version and downloads and decodes each referenced picture directly from Firestore. **Note verified** or **Verified · 1 photo** applies to that version at the time checked. **Unverified · Retry** means the check did not complete or the server copy could not be confirmed. Stay connected, keep the note intact and retry. The check never restores or uploads data.
- To check without restoring, let all devices sync, then use **More → Backup → Verify latest backup**. Noter downloads, checks and decrypts the latest Cloudflare archive, checks the included photos, then compares the active notes and notebooks with a fresh Firebase read. **Backup verified** applies at the time of the check. For a different version use **Back up now**, wait for completion and verify again. Cloudflare supplies the date and time, displayed in your local time zone.
- Open **More → Backup**, choose the date and time you want, then confirm **Restore**. Noter verifies the selected copy and saves and verifies the current state before applying changes. **Cancel** leaves everything alone.
- Restore covers the notes, images and names of the notebooks in that copy. Newer custom notes in those notebooks move to Trash. Newer notebooks and personal settings stay in place. Notes restored from the backup return to active use even if they were deleted. Other Trash stays intact. Changes sync to other devices. Stop editing on other devices and let them finish syncing first.
- While open, visible, unlocked and online, Noter checks for changes on opening, reconnecting and syncing. After an upload there is a three-minute wait before the next automatic copy in that session. Local changes still awaiting backup confirmation after ten minutes trigger a warning. Reconnect and use **More → Backup → Verify latest backup**. An unchanged notebook needs no new date. Unchanged versions are skipped. A synced edit can still be newer than the last backup. Automatic backups exclude Trash and pending local edits.
- Before uploading, Noter checks the notebook structure, required notes and referenced photos against the restore requirements. An unavailable picture with no usable local copy or an encrypted file over 24 MiB blocks automatic backup. A separate automatic photo check reads new picture IDs from Firebase and decodes them one at a time. It rechecks on a fresh session or after a day of use. A warning means a Firebase photo could not be verified. Keep local data and use **Check again**. A readable local photo can still go into a backup. If you see **Backup failed**, open **More → Backup**. Noter retries automatically. You can also tap **Back up now**.
- To keep a separate file, let every device sync first. On one device, choose **More → Backup → Save encrypted copy**. This downloads active notes and photos from a fresh server snapshot without rotating cloud versions. It works independently of the cloud upload limit. Test the file in the offline viewer before replacing your previous copy. Store the passphrase separately. A Firebase password reset cannot decrypt a backup.
- Active note changes are applied in one Firestore transaction. If the transaction is too large or a note changes during restore, the transaction fails as a unit. An absent photo or notebook container can be recreated in preparation for that transaction. If a network interruption obscures the outcome, reconnect and check the notes before retrying.
- Automatic copies use the same passphrase and file format as manual downloads. Rotation keeps the six most recent versions and the first copy from each of the last fourteen days with backups. Some versions count toward both. Rotation happens after a successful upload. Deleting a note does not erase it from earlier copies. Save a separate download to keep a version indefinitely.
- The Pages endpoint checks the Firebase ID token against the owner-only Firestore key and confirms that a protected test path is denied. It stores encrypted exports and version metadata in the dedicated KV namespace. If Firebase is unavailable, the Cloudflare account owner can export a value from **Workers KV → noter-backups → KV Pairs** under `v1/<uid>/` as a JSON file and use the offline reader. Keep the viewer and passphrase separately available.
- Tap below the last line to append, or tap within text to place the cursor. The title and formatting row stay with the top controls while the text scrolls. The thin strip directly above the navigation buttons ignores taps.
- Moving a custom note to Trash syncs to other devices. All Notes confirms the count after Firebase accepts the change. **More → Trash** offers Restore, permanent deletion of one note, and **Empty Trash** for this notebook. Review the count before confirming. Emptying Trash permanently removes those note records. Independently stored picture data and prior backup files are separate. If another device changes the selection, reopen Trash to check what remains.
- Noter can combine edits to different plain paragraphs. If both devices append distinct plain paragraphs to an unchanged original, the online additions appear first. If edits overlap or the structure is ambiguous, both devices show **Open copy** when the conflict copy arrives. Review or dismiss the notice on each device. The copy stays in **All Notes**. The original keeps the server version. If a server response is missing any permanent section, Noter retains the device cache and warns you. Keep app data intact and retry when your connection returns. Initial sign-in, adding pictures, deletions and notebook administration require a connection. Opened pictures are cached when space permits.
- Offline **Download Backup** and **Download available data only** after a backup error are emergency options. These files include available notes, pending local edits and available pictures. They may be incomplete. Save the [offline backup viewer](https://noter.ryankrajniak.com/recover) separately to open exported JSON files without Firebase. The viewer is read-only.
- Email opens an unencrypted draft for the selected text. With no selection it uses the note title and text. Anyone with access to the resulting email can read it.

## Emergency recovery if Firebase is unavailable

Cloudflare keeps separate encrypted copies. Normal in-app recovery uses Firebase to check owner access. During a Firebase outage, the Cloudflare owner can retrieve the latest archive directly without changing production. This is an emergency procedure, not a recurring download.

1. Use a trusted computer with Node and [Wrangler](https://developers.cloudflare.com/workers/wrangler/commands/kv/) installed. Sign in with `wrangler login` and confirm the account with `wrangler whoami`.
2. In Cloudflare, check the KV namespace bound to **NOTER_BACKUPS** in the production Pages project. Copy its namespace ID.
3. From this repository run `node scripts/recover.mjs YOUR_NAMESPACE_ID`. The tool only lists and reads archive keys, checks the latest file against its saved digest, and writes a new encrypted JSON file. It stops on an integrity failure. Keep the original namespace intact.
4. Open [public/recover.html](public/recover.html) locally with networking off. Select that JSON file, enter the original encryption passphrase and check text and photos. The reader has no write access. If the newest copy is unusable, preserve the other dated keys.

This recovers the last completed backup. An edit that never left a device must be recovered there. A permanent Firebase closure would require a new backend before sync could resume.

## Privacy boundaries

The sign-in screen and source are public. [Firestore rules](firestore.rules) restrict access to one configured Firebase UID. The checked-in template denies everyone until configured. There is no public signup flow. Disable self-service signup in Firebase as well. The app requires the private key-record path to be readable and a reserved safety path to be denied before online setup.

New notebook names, custom titles, text, formatted content, picture references, photos, pending changes and backup contents use client-side AES-256-GCM with fresh random nonces and record-specific authenticated context. The browser derives the in-memory key with PBKDF2-HMAC-SHA-256, a random 32-byte salt and 600,000 iterations. Firebase handles sign-in independently. Trusted devices keep a wrapped copy of the notebook key and a non-exportable Web Crypto wrapping key in this browser’s IndexedDB. The passphrase is never stored by Noter. A trusted profile can read its cached notes offline. Anyone with access to that unlocked profile can read them too. Sign out before handing over a device. IDs, timestamps, settings, size and activity metadata remain visible. A person controlling an unlocked session, compromised device or deployed code could access readable data. This is not an audited password manager. Store credentials and recovery codes in a dedicated password manager.

Version 1 uses separate Firestore collections and a separate IndexedDB cache. It leaves old unencrypted test records, old downloads and old browser caches untouched. New photos are compressed to JPEG and encrypted in separate, size-limited Firestore records without public download links. Removed pictures can leave encrypted objects behind so references in conflict copies survive. The previous Storage bucket is unnecessary for new uploads. The [Storage template](storage.rules) closes client access on a dedicated legacy bucket. Revoke old download tokens separately.

## Development

Use Node 22 or 24 and npm. Run `npm ci`, `npm run check` and `npm run build`. Use `npm start` for production service-worker tests. See [tests/README.md](tests/README.md) for the emulator setup. Keep production accounts and test builds separate.

## Cloudflare Pages

The live project `noter-ryankrajniak` uses **Direct Upload**. Pushing to GitHub updates the source only. The Pages deployment and Firebase rules each have their own release step.

1. Start from a clean checkout of the intended commit on `main` with Node 22 or 24. Run `npm ci` and `npm run check`.
2. Set `NOTER_FIREBASE_WEB` in the local build environment to the existing Firebase web app JSON. Use the six fields `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId` and `appId`. These public web settings are compiled into the browser bundle. Keep the configuration out of Git. Never use service account credentials.
3. Run `npm run build:cloudflare`. Use only the production `out` directory. Check that it includes `index.html`, `_next`, `_headers`, `_redirects`, `_routes.json`, `noter-widget.js`, `_worker.js`, `sw.js` and `manifest.json` at the top level. Keep test builds and source files out of the upload.
4. In Cloudflare, open **Workers & Pages → noter-ryankrajniak → Create deployment**. Upload the contents of `out` as a folder or a ZIP with `index.html` at its root. Use a preview for testing before publishing to production. Bind the production KV namespace `noter-backups` as `NOTER_BACKUPS` before deployment. Only `/api/backup` runs the Pages Worker. Keep the production store separate from previews and local tests.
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
