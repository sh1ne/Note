# Noter release checklist

The target is [Noter](https://noter.ryankrajniak.com/) with [Now](https://noter.ryankrajniak.com/base/now) as the Home Screen launch route. Check off live items only after testing them in the owner account.

## Repository

- [x] Use the existing Next.js app, GitHub repository and Firebase project.
- [x] Brand the page, manifest, icons and Apple web app as Noter.
- [x] Keep notebook and custom note names out of URLs.
- [x] Disable the production signup screen and add a separate passphrase.
- [x] Encrypt private note fields, drafts, queued edits, pictures and JSON backups.
- [x] Preserve the previous test data separately without copying it into the new notebook.
- [x] Add single-owner rule templates and tests with a separate account and a guest.
- [x] Add a standalone backup reader and a manual lock.
- [x] Add anti-framing, referrer, indexing and content policies for both the current host and the Cloudflare Pages build.

## Firebase owner setup

- [ ] In the existing project's Authentication → Users, verify the owner email and copy that row's UID. Add an account via the console if necessary. Keep email/password sign-in enabled.
- [ ] Disable end-user account creation and deletion under Authentication → Settings → User actions where available. Add the hostname `noter.ryankrajniak.com` under Authorized domains.
- [ ] Save the current deployed rules privately. Confirm this project serves only this app. If shared, preserve other apps’ narrow permissions and remove any overlapping broad permissions.
- [ ] In a private copy of [firestore.rules](firestore.rules), replace the empty string in `owner()` with the single owner UID in quotes. Publish in Firestore Database → Rules. Never publish the blank template over a configured database.
- [ ] In Rules Playground test a get for `noterKeys/<owner UID>` with no user, a different UID and the owner. Expect deny, deny and allow respectively.
- [ ] If a previous dedicated Storage bucket exists, review and apply the [legacy bucket rules](storage.rules) and revoke old photo download tokens. No new bucket is needed.
- [ ] Review administrator access and enable strong authentication for the hosting and Google accounts.

## Hosting and metadata

- [x] Confirm that the original Cloudflare DNS entry reaches Vercel and serves the expected app over HTTPS.
- [x] Add a Cloudflare Pages export with the same login, Home Screen, private bookmark and backup URLs.
- [x] Disable automatic Vercel deployments in the repository. Keep the last working deployment online for the transition.
- [ ] In Cloudflare → Workers & Pages → Create application, choose Pages and import this GitHub repository. Use the [build settings](README.md#cloudflare-pages). Restrict GitHub access to this repository.
- [ ] Verify the production Pages deployment at its assigned pages.dev address. Check /login, /base/now, /manifest.json, /recover.html and /sw.js. Test with a fresh browser session.
- [ ] Save the current DNS target privately for rollback. In Pages → Custom domains, add `noter.ryankrajniak.com`. Review the proposed replacement for the single `noter` CNAME. Leave all unrelated records and redirects untouched.
- [ ] Wait for Active and HTTPS. Verify the custom domain shows `X-Noter-Host: cloudflare-pages` on a fresh login response. Check that the installed shortcut can refresh online and reopen offline. A successful sign-in followed by a Firestore access warning needs the owner rules above.
- [ ] After cutover, disconnect the previous Git deployment and pause the old Note project. Verify the custom hostname again before permanently removing any old resources. If cutover fails, keep the existing deployment running and restore the saved record.
- [ ] Update the GitHub About website to the custom domain and check its description. This is a repository setting separate from the README.

## Acceptance

- [ ] Use only disposable content until these checks pass. Create the passphrase once, save it safely, then sign in and unlock on each additional device.
- [ ] Test signed-out access, incorrect passphrase, manual lock, idle lock and sign-out.
- [ ] Verify encrypted records contain no readable notebook name, title, note body or image link.
- [ ] Verify the Home Screen icon from Safari opens Now in the default notebook, including after changing the default.
- [ ] Verify text and pictures on desktop, iPhone Safari and the installed web app. Check a camera photo and a screenshot in both directions.
- [ ] Edit offline, wait for On device, close the app, reopen and unlock offline. Reconnect with the app open. Check for exactly one updated note.
- [ ] Confirm simultaneous edits produce a conflict copy and preserve both versions.
- [ ] Check lists, formatting, search, Trash, restore, theme, font, notebook management and an encrypted export opened in the offline reader.
- [ ] If any release fails, keep local copies intact. Revert app commits only to a compatible encrypted build. Do not relax permission rules to recover access.
