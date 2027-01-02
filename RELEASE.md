# Noter release checklist

The live site is [Noter](https://noter.ryankrajniak.com/) with [Now](https://noter.ryankrajniak.com/base/now) as the Home Screen launch route. Check off live items only after testing them in the owner account.

## Repository

- [x] Use the existing Next.js app, GitHub repository and Firebase project.
- [x] Brand the page, manifest, icons and Apple web app as Noter.
- [x] Keep notebook and custom note names out of URLs.
- [x] Disable the production signup screen and add a separate passphrase.
- [x] Encrypt private note fields, drafts, queued edits, pictures and JSON backups.
- [x] Preserve the previous test data separately without copying it into the new notebook.
- [x] Add single-owner rule templates. Pass 106 local checks for owner access, a different account, signed-out requests, validation, the first unlock, notes, pictures and legacy records.
- [x] Add a standalone backup reader and automatic idle locking.
- [x] Add anti-framing, referrer, indexing and content policies for both the current host and the Cloudflare Pages build.

## Firebase owner setup

- [x] Verify the owner account in Authentication → Users. Use its Firebase UID privately and keep email/password sign-in enabled.
- [x] Verify `noter.ryankrajniak.com` is already under Authentication → Settings → Authorized domains.
- [x] Disable end-user account creation and deletion under Authentication → Settings → User actions. Reload and confirm both are off and email enumeration protection remains on.
- [x] Back up the deployed rules privately and review the legacy collections. Preserve unrelated applications when working with a shared project.
- [x] Publish the private, single-owner version of [firestore.rules](firestore.rules) to the default database. Reload and compare the active rules with the tested version. Keep the UID out of Git. Never deploy the blank template over the active rules.
- [x] In Rules Playground, repeat the unlock checks against the published rules. Reads of `noterKeys/<owner UID>` were denied for a guest and a different UID, and allowed for the owner. The reserved `noterSafety/blocked` path was denied even for the owner.
- [x] Test photo permissions in Rules Playground. The same simulated encrypted picture upload succeeded for the owner and failed for a different account and a signed-out visitor. Live signed-out reads returned permission denied for all six Noter collections.
- [ ] On the live site, confirm that the owner can set up or unlock the notebook, save a disposable note with a picture and retrieve both after a fresh sign-in.
- [ ] If a previous dedicated Storage bucket exists, review and apply the [legacy bucket rules](storage.rules) and revoke old photo download tokens. No new bucket is needed.
- [ ] Review administrator access and enable strong authentication for the hosting and Google accounts.

## Hosting and metadata

- [x] Verify the original hosting record and save the previous target privately for rollback.
- [x] Export the app for Cloudflare Pages and disable automatic Vercel deployments in the repository.
- [x] Deploy the [tested build](https://github.com/sh1ne/Note/commit/df6ffa44998bd8df9f15e28fc2af7a86b0e03080) via [Direct Upload](README.md#cloudflare-pages). Future releases require a separate deployment.
- [x] Check the Pages address and custom domain against the same build. Verify the HTML, scripts, styles, login, disabled signup, recovery reader, manifest, service worker, icons and response policies.
- [x] Switch only the `noter` CNAME to `noter-ryankrajniak.pages.dev`. Verify Cloudflare reports Active with SSL enabled. Check the main domain redirect and the other app still work.
- [x] Verify a fresh HTTPS response includes `X-Noter-Host: cloudflare-pages`. Open `/base/now` signed out and confirm the login screen preserves the destination.
- [x] Pause the old Vercel project after the previous DNS cache window. Its root and login returned `503 DEPLOYMENT_PAUSED`. The custom login and shortcut both returned HTTP 200 from Cloudflare. Keep the old project dormant for rollback.
- [x] Verify that the GitHub About link opens the Cloudflare site. The repository website is a separate setting from the README.

## Section sorting and capacity
- [ ] Verify on iPhone that changing a priority below a bold or underlined title or plain label ending with a colon preserves the sections above and below. Check numbering, time ties and Undo.
- [x] Confirm only the edited section reorders, even if another has a custom drag order.
- [x] Check 80% warnings using encrypted text and simulated backup size metadata. Confirm warnings clear below the threshold in the isolated project.

- [x] Check the new note body receives focus and both picture buttons fit on phone screens.
- [x] Move prioritized numbered tasks across titles, undo and redo, reopen, then change another priority to check the manual position.
- [x] Check 40 MiB and over-limit uploads, failed publication, missing pieces, repeated versions and older encrypted backups.
- [x] Owner confirmed trusted unlock, both saved passphrases and the restore drill on phone and computer.
- [ ] Check keyboard presentation after tapping + on a physical iPhone.

## Acceptance

- [ ] Use only disposable content until these checks pass. Create the passphrase once, save it safely, then sign in and unlock on each additional device.
- [ ] Test signed-out access, incorrect passphrase, idle lock and sign-out.
- [ ] Verify encrypted records contain no readable notebook name, title, note body or image link.
- [ ] Verify the Home Screen icon from Safari opens Now in the default notebook, including after changing the default.
- [ ] Open Now from Safari and the installed app with Scratch-first disabled. Time the launch and unlock separately. After idle lock, confirm that AutoFill offers the passphrase and that the email login is still separate.
- [ ] With test data, pair **More → iPhone widget** in Scriptable. Verify bold, underline, wrapping and more than four rows on Medium. Try 18 short entries and confirm the two columns read top to bottom. Check numbered lists, system font and tight margins. If tapping the body stays in Scriptable, test **Open Noter** first in Shortcuts, then from the widget with **Parameter** set to `shortcut`. Check that the refresh arrow still updates the preview.
- [ ] Replace the script on a paired phone. After a desktop edit, tap **Update preview** and **↻**. Verify **Checked** advances on a successful read and the edit appears without pairing again. Verify **Turn off** revokes access.
- [ ] Keep the Scriptable parameter on `shortcut`. Open the paired notebook online and confirm **Open Scratch whenever Noter opens on this iPhone** is checked. Tap the widget from Long, More and after fully closing a synced app. Check that each opens the paired Scratch. Turn the setting off and resume normally to check the previous screen stays open. Check that a file picker or unsaved edit stays in place.
- [ ] After a failed local write, confirm Retry saves the visible text to the second device. Confirm a normal unpaired tab still opens Now at `/base/now`.
- [ ] Type three words quickly. Tap Undo three times and check that one word disappears per tap. Redo all three. Paste a phrase, then Undo once.
- [ ] Start a second numbered item. Press Backspace at the start with and without text. The first item keeps its number and the second returns to the left margin. Check the actual caret and first letter on a new blank item and the third item of five. Tap a number to remove just that marker. After removing an empty number press Backspace again and verify the blank line disappears without restarting numbering.
- [ ] Tap **Synced: Firebase** on a text-only note and verify the result. Add a test picture, repeat and check the count. Confirm an offline edit immediately removes the old result. Use a separate private browser session to confirm the exact text and image without a device cache.
- [ ] On iPhone, swipe left from the text until Done turns mint and release. Confirm Undo restores the line. Check a short swipe, sliding back and vertical scrolling leave it in place.
- [ ] With a test note, turn off Wi-Fi and cellular, edit and switch sections. Reconnect, wait for Synced and verify the exact text from a second device. Repeat in the opposite direction.
- [ ] Tap, click or hold a photo. Pinch to zoom, drag, use the zoom buttons, fit the image, then choose Select and check the correct photo is highlighted. Scroll over the photo and check that it stays closed.
- [ ] Hold a text line or its grip for a quarter second. Confirm the highlight, release and check **Line copied** disappears within a second. Paste elsewhere and verify only the line text was copied.
- [ ] Drag a long line up and down by the dots. Verify the preview follows the finger, the mint marker matches where it lands and Undo restores the order. Dragging and swiping should leave the clipboard alone.
- [ ] Set equal ranks on either side of a blank line, including timed and untimed ties. Change only the estimate. Check descending rank then ascending time, stable ties, one Undo and no changes in another note.
- [ ] Tap the grip on a long task, choose priority 8 and 10 minutes, then tap outside. Check that the task moves above lower ranks. The number, outlined time and dots should line up with the first line. Wrapped text should stay clear of all three.
- [ ] Drag the 10m badge up to 15m. In the panel pick 4h, drag up to 4h 15m, then slide horizontally. Verify the line stays in place and the badge fits a narrow screen.
- [ ] Tap **Clear both** then **Cancel** and verify both values survive. Repeat with **Done** and verify both are gone after reopening. Check a blank separator and a checked item.
- [ ] On iPhone, select two words with the native handles and tap Send text. Confirm the iOS selection menu disappears and both rows fit and both destinations in each row are reachable from Now.
- [ ] Scroll down past two lines followed by many blank lines. Tap Select All, confirm the first words become visible, then delete and undo once. Select All and toggle all four text styles. Undo and redo them individually. Use the purple button to copy two selected words to a different list. Check that the source is unchanged and only those words were appended. Cut them to a third list and verify both notes after a refresh.
- [ ] Drag a paragraph and a checklist item. Swipe a text line left and undo it. Confirm ordinary scrolling, selecting text and touching a picture leave their contents intact.
- [ ] Check + and More in portrait and landscape. Confirm only one tab is highlighted, a custom note appears between + and Scratch, and tapping above the buttons leaves the keyboard closed. Dismiss Find and Share by tapping outside each. Tap below text, then tap inside a word. Verify caret position and that the action bar and title stay visible with the keyboard open.
- [ ] Verify text and pictures on desktop, iPhone Safari and the installed web app. Check a camera photo and a screenshot in both directions.
- [ ] Edit offline, wait for Saved here · Offline, close the app, reopen and unlock offline. Reconnect with the app open. Check for exactly one updated note.
- [ ] Add different plain paragraphs at the end of an unchanged plain note on both devices. Verify both additions survive reconnect.
- [ ] Edit the same line differently on both devices while one is offline. Reconnect, check for a notice on both devices, reload one and check again. Dismiss on one device and choose **Open copy** on the other. Verify both versions are accessible.
- [ ] On iPhone, type offline with the keyboard open. The header stays still and the final line stays just above the keyboard controls after several Returns. Dismiss the keyboard and scroll to the end. Only the tap buffer should remain above the bottom buttons.
- [ ] Compare the start of a plain paragraph with the first digit of 1, 10 and 100. Check tap-to-remove and Backspace, including the first typed character after lifting an item.
- [ ] Check a wide photo at two zoom levels. Tapping a black bar closes it. Dragging or pinching from the same bar keeps it open.
- [ ] Check lists, formatting, search, theme, font, notebook management and an encrypted export opened in the offline viewer.
- [ ] Check the save indicator with a text edit and a photo. Delete disposable notes from All Notes, verify the confirmed count, then restore one from another device. Cancel Empty Trash and confirm all remaining notes are still there. Only test permanent deletion with disposable records in isolation.
- [ ] If any release fails, keep local copies intact. Revert app commits only to a compatible encrypted build. Do not relax permission rules to recover access.


## Automatic backup verification

- [ ] With a test note and photo, wait for Firebase confirmation and a dated backup in More.
- [ ] Use **Verify latest backup**. Check that stale and damaged copies do not give a green result. Recheck after an upload and confirm no restore occurred.
- [ ] Choose **Save encrypted copy**. Open that file in the offline reader and confirm the test text and picture are readable without restoring over live notes.
- [ ] On a disposable notebook, select a dated copy under More → Backup and cancel. Confirm a restore and verify the text, photos, Trash and pre-restore copy on a second device.
- [x] Owner reported **Backup verified** for Test 5 on January 1, 2027.
- [x] Owner confirmed permanent unlock.
- [ ] Check an offline cold launch. Enable **Keep unlocked on this device** only on a personal device. Reopen via the paired widget, leave idle for six minutes, and check offline access. Check that a fresh profile still requires sign-in and the passphrase.
- [x] Owner verified the saved **Noter unlock** entry under **More → Backup → Check saved passphrase** on both devices.
- [x] Confirm a signed-out request to each of `/api/backup` and `/api/widget` returns 401 and no archive data.
- [ ] Verify the bottom row touches the screen edge with the keyboard closed. Tap the bottom of a short note, type and verify Back, Undo and sync stay visible in the installed iPhone app.
