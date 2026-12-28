# Note

A personal notebook for iPhone and desktop. Open the same account on both devices. The regular tabs are Scratch, Now, Short-Term, Long-term, All Notes and More. Use **+** to create a note. All Notes lists custom notes and searches the current notebook, including the four fixed notes.

## Saving and recovery

- **Saving** means the edit is being written to this browser's IndexedDB database.
- **On device** or **Sync pending** means the local copy is available. Keep the browser's site data intact.
- **Synced** means the app has a confirmed cloud version. **Retrying** means the service has not confirmed a write. Reconnect and choose **More → Sync Now** to retry.
- **Not saved** means local storage failed. Keep the tab open, copy the text to a safe location and retry after resolving the storage issue.
- When two devices edit the same note independently, the app keeps the remote version in the original and creates a separate conflict copy under **All Notes**. Compare both before removing either one.
- Use **More → Download Backup** for JSON. This includes the current account's pending edits and any recovery snapshot made when moving from the previous version. Offline exports cover cached notebooks. Images are links. Protect the downloaded file as private data.

For offline access, first sign in and open the notebook online in the browser or installed web app you intend to use. Allow the initial service worker installation and notebook download to finish. Offline text editing, note creation and renaming work from that cache. New image uploads, first sign-in, deletion and notebook administration require connectivity. Reopen the app online to finish syncing after closing it. Browser storage can be cleared or evicted. Keep backups.

## Development

Use Node 22 or 24 and npm. Run `npm ci`, then `npm run dev` for the editor. Service worker registration is production-only. Use `npm run check`, `npm run build` and `npm start` to check the production app. See [the emulator test](tests/README.md) for a local setup that never needs real notes.

For a real project, use the existing Firebase web app's configuration in local environment variables or Vercel project settings. Preserve the existing project and bucket when upgrading. Set all six values.

```text
NEXT_PUBLIC_FIREBASE_API_KEY
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
NEXT_PUBLIC_FIREBASE_PROJECT_ID
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
NEXT_PUBLIC_FIREBASE_APP_ID
```

The web app uses Firebase email/password authentication, Cloud Firestore and Firebase Storage. Never put privileged credentials in client configuration or source control.

## Release checklist

- [ ] Confirm a clean production build and the two-session emulator suite.
- [ ] Verify the existing Vercel project uses the correct GitHub production branch and Firebase web configuration. Check the production commit and **Ready** state after release.
- [ ] Compare [firestore.rules](firestore.rules) with the rules for the intended Firebase database. Rules are managed separately from the app deployment. Check any additional collections and integrations before publishing changes. Confirm Storage permissions independently.
- [ ] Back up each device and use a disposable note to check desktop and iPhone Safari in both directions, including reopening in Airplane Mode.
- [ ] Check image upload and download on the real bucket with a non-sensitive test image.

The current code uses Next.js 16, React 19, TypeScript, TipTap and Firebase. The older troubleshooting documents record the initial implementation. This README and the executable tests describe the current save path.

## License

All rights reserved.
