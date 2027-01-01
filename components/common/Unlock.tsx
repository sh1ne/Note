'use client';

import { useState, useEffect } from 'react';
import { doc, getDocFromServer, runTransaction } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase/config';
import { logOut } from '@/lib/firebase/auth';
import { deviceKey, readDevice, trustDevice } from '@/lib/trustedDevice';
import { activate, checkedSession, prepare, type Header } from '@/lib/vault';

export default function Unlock({ uid, complete }: { uid: string; complete: (trusted: boolean) => void }) {
  const [header, setHeader] = useState<Header | null>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const cache = 'noter:key-info:' + uid;
  useEffect(() => {
    let live = true;
    const stored = readDevice(uid);
    async function open(header: Header) {
      const key = await deviceKey(uid, header, stored);
      if (!live || auth.currentUser?.uid !== uid) { key?.fill(0); return; }
      if (key) {
        try {
          activate(checkedSession(uid, header, key));
          complete(true);
          return;
        } catch { /* Require the real passphrase on any mismatch. */ }
      }
      setHeader(header);
    }
    async function check() {
      setError('');
      setHeader(undefined);
      const saved = localStorage.getItem(cache);
      if (!navigator.onLine) {
        if (!saved) throw Error('Open Noter online once before using it offline.');
        return open(JSON.parse(saved));
      }
      // A broad catch-all rule would also allow reading this reserved, empty path.
      const safety = getDocFromServer(doc(db, 'noterSafety', 'blocked')).then(
        () => {
          throw Error('Access rules are too broad. Check the Firebase setup guide.');
        },
        (err) => {
          if (err.code !== 'permission-denied') throw err;
        },
      );
      const [snapshot] = await Promise.all([getDocFromServer(doc(db, 'noterKeys', uid)), safety]);
      if (!live) return;
      if (!snapshot.exists() && saved)
        throw Error('Missing online key information. Keep the local copy and check Firebase.');
      if (saved && snapshot.data()?.check !== JSON.parse(saved).check)
        throw Error('The key information changed. Keep existing backups.');
      if (snapshot.exists()) return open(snapshot.data() as Header);
      setHeader(null);
    }
    const timeout = setTimeout(() => {
      if (live) setError('Still waiting for Firebase. Check your connection and retry.');
    }, 8500);
    void check()
      .then(() => {
        if (live) setError('');
      })
      .catch((err) => {
        if (live)
          setError(
            err.code
              ? err.code === 'permission-denied'
                ? 'This account is not enabled. Check the owner UID and published Firestore rules.'
                : 'Cannot reach Firebase. Check the connection or reopen in Airplane Mode.'
              : err.message,
          );
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      live = false;
    };
  }, [uid, cache, attempt, complete]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || header === undefined) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const phrase = String(data.get('phrase'));
    if (header === null && (phrase.trim().length < 16 || phrase !== data.get('confirm'))) {
      setError('Use at least 16 characters and enter the same passphrase twice.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const next = await prepare(uid, phrase, header ?? undefined);
      if (header === null) {
        const ref = doc(db, 'noterKeys', uid);
        await runTransaction(db, async (tx) => {
          if ((await tx.get(ref)).exists()) throw Error('Already created');
          tx.set(ref, next.header);
        });
      }
      if (!form.isConnected || auth.currentUser?.uid !== uid) { next.key.fill(0); return; }
      localStorage.setItem(cache, JSON.stringify(next.header));
      const remember = data.has('remember');
      if (remember) {
        try {
          await trustDevice(uid, next.header, next.key);
        } catch {
          next.key.fill(0);
          setHeader(next.header);
          setBusy(false);
          setError('Could not remember this device. Uncheck Keep unlocked and try again.');
          return;
        }
      }
      if (!form.isConnected || auth.currentUser?.uid !== uid) { next.key.fill(0); return; }
      form.reset();
      activate(next);
      complete(remember);
    } catch {
      setError(
        header
          ? 'Could not unlock. Check your passphrase and try again.'
          : 'Could not finish setup. Reload and check the owner rules before retrying.',
      );
      setBusy(false);
    }
  }

  const creating = header === null;
  return (
    <main className="min-h-dvh bg-black text-white flex items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-5">
        <img src="/icon-192.png" width="58" height="58" alt="" className="rounded-xl" />
        <h1 className="text-3xl font-bold">{creating ? 'Protect your notes' : 'Unlock Noter'}</h1>
        {header === undefined ? (
          !error ? (
            <p>Checking access…</p>
          ) : (
            <button onClick={() => setAttempt((a) => a + 1)} className="underline">
              Retry
            </button>
          )
        ) : (
          <form className="space-y-4" onSubmit={submit} method="post" id="noter-unlock">
            {/* A separate, non-email identity keeps this entry distinct from Firebase sign-in. */}
            <input
              className="sr-only"
              aria-hidden="true"
              tabIndex={-1}
              name="username"
              readOnly
              autoComplete="username"
              value="Noter unlock"
            />
            <p className="text-sm text-gray-300">
              {creating
                ? 'Choose a unique passphrase of at least 16 characters, separate from your sign-in password. Save it in your password manager. It cannot be reset or recovered. You’ll need it on each device.'
                : 'Signed in. Unlock with your passphrase.'}
            </p>
            <label className="block">
              Passphrase
              <input
                name="phrase"
                type="password"
                autoComplete={creating ? 'new-password' : 'current-password'}
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint={creating ? 'next' : 'go'}
                required
                className="mt-2 w-full bg-gray-900 border border-gray-600 rounded-lg p-3"
              />
            </label>
            {creating && (
              <label className="block">
                Confirm passphrase
                <input
                  name="confirm"
                  type="password"
                  autoComplete="new-password"
                  enterKeyHint="go"
                  required
                  className="mt-2 w-full bg-gray-900 border border-gray-600 rounded-lg p-3"
                />
              </label>
            )}
            <label className="block text-sm">
              <span className="flex items-center gap-2 min-h-10">
                <input type="checkbox" name="remember" className="size-5 accent-emerald-300" />
                Keep unlocked on this device
              </span>
              <span className="block text-gray-400">Anyone using this device can open your notes until you sign out.</span>
            </label>
            <button
              type="submit"
              disabled={busy}
              className="w-full bg-white text-black font-semibold rounded-lg p-3"
            >
              {busy ? 'Opening…' : creating ? 'Create private notebook' : 'Unlock'}
            </button>
          </form>
        )}
        {error && (
          <p role="alert" className="text-amber-300">
            {error}
          </p>
        )}
        <button
          className="text-gray-300 underline text-sm"
          onClick={async () => {
            await logOut();
            location.replace('/login');
          }}
        >
          Sign Out
        </button>
      </div>
    </main>
  );
}
