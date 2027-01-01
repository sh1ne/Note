'use client';

import { useState } from 'react';
import { current, prepare } from '@/lib/vault';

// Verify an independently saved passphrase without replacing the live session.
export default function RecoveryCheck() {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function check(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const phrase = String(new FormData(form).get('phrase'));
    form.reset();
    setBusy(true);
    setMessage('');
    try {
      const { uid, header } = current();
      const test = await prepare(uid, phrase, header);
      test.key.fill(0);
      setMessage('✓ Passphrase verified');
    } catch {
      setMessage('Could not verify. Check the saved passphrase before signing out.');
    } finally { setBusy(false); }
  }
  return <details onToggle={event => { setOpen(event.currentTarget.open); setMessage(''); }}>
    <summary className="cursor-pointer py-3">Check saved passphrase</summary>
    {open && <form onSubmit={check} method="post" className="space-y-2" data-keep-open>
      <p>Use the Noter unlock entry in your password manager. This check runs only on this device.</p>
      <input type="text" readOnly className="sr-only" tabIndex={-1} aria-hidden="true" name="username"
        autoComplete="username" value="Noter unlock" />
      <input type="password" aria-label="Saved passphrase" placeholder="Passphrase" required
        className="w-full min-h-11 bg-bg-primary p-2 rounded text-base" name="phrase" autoComplete="current-password" />
      <button type="submit" className="min-h-11 underline" disabled={busy}>{busy ? 'Checking…' : 'Check passphrase'}</button>
      {message && <p role="status">{message}</p>}
    </form>}
  </details>;
}
