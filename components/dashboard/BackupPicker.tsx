'use client';

import { useRef, useState } from 'react';
import { useBook } from './Book';
import { backupSize, type Version } from '@/lib/firebase/automaticBackup';
import { RestoreError } from '@/lib/firebase/restore';

const date = (value: string) =>
  new Date(value).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

export default function BackupPicker({
  onRestored,
  fallback,
}: {
  onRestored: () => void;
  fallback: React.ReactNode;
}) {
  const { history, fresh, sync } = useBook();
  const dialog = useRef<HTMLDialogElement>(null);
  const [chosen, choose] = useState<Version>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!history) return null;
  // An automatic safety check can start while the dialog is already open.
  // Leave Cancel available and never queue a restore for a later time.
  const waiting = !fresh || history.checking;

  async function restore() {
    if (!chosen || busy || waiting || !history) return;
    setBusy(true);
    setError('');
    try {
      await history.restore(chosen);
      onRestored();
    } catch (e) {
      setError(
        e instanceof RestoreError
          ? e.message
          : 'Restore could not be confirmed. Check your connection and try again.',
      );
    } finally {
      setBusy(false);
      dialog.current?.close();
    }
  }

  return (
    <>
      {history.backupPercent >= 80 && <p className="text-sm font-medium text-amber-700 dark:text-amber-300">
        Latest backup uses {history.backupPercent}% of 40 MiB. Photos count toward this limit.
        Pause new photos and save an encrypted copy. Existing backups remain available.
      </p>}
      {history.overdue && !history.failed && history.verification !== 'behind' && (
        <button className="min-h-11 underline" disabled={waiting} onClick={history.retry}>Back up now</button>
      )}
      {history.failed && (
        <div>
          <p role="alert" className="text-amber-500">
            {history.message}
          </p>
          <button className="min-h-11 underline" disabled={waiting} onClick={history.retry}>
            Back up now
          </button>
          {fallback}
        </div>
      )}
      {error && (
        <p role="alert" className="text-amber-500">
          {error}
        </p>
      )}
      {history.versions.length ? (
        <div>
          {!history.failed && <>
            <button className="min-h-11 font-semibold underline disabled:opacity-60"
              disabled={waiting || sync.status !== 'Synced: Firebase'} onClick={history.verify}>
              {history.verification === 'reading' ? 'Verifying…' : 'Verify latest backup'}
            </button>
            {history.verification === 'verified' &&
              <p role="status" className="pb-2 text-emerald-600 dark:text-emerald-400">✓ Backup verified</p>}
            {history.verification === 'behind' && <div role="alert">
              Latest backup differs from Firebase.{' '}
              <button className="min-h-11 underline" disabled={waiting} onClick={history.retry}>Back up now</button>
            </div>}
            {history.verification === 'unavailable' &&
              <p role="alert">Couldn’t verify this backup. Wait a minute and try again.</p>}
          </>}
          <div className="flex flex-wrap items-center justify-between gap-x-2 text-text-secondary pb-1">
            <span>Restore from</span>
            {history.versions[0]?.bytes && <span className="text-xs">Latest · {backupSize(history.versions[0].bytes)}</span>}
          </div>
          <div className="max-h-[40dvh] overflow-auto">
            {history.versions.map((v) => (
              <button
                type="button"
                key={v.id}
                className="backup-date flex w-full justify-between items-center min-h-12 text-left"
                disabled={busy || waiting}
                onClick={() => {
                  setError('');
                  choose(v);
                  dialog.current?.showModal();
                }}
              >
                {date(v.at)}
                <span className="text-text-secondary text-lg" aria-hidden="true">
                  ›
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        !history.failed && <p className="text-text-secondary">{history.message}</p>
      )}
      <dialog
        ref={dialog}
        aria-labelledby="restore-heading"
        aria-describedby="restore-warning"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        className="m-auto rounded-2xl bg-bg-secondary text-text-primary p-5 w-[min(92vw,25rem)] backdrop:bg-black/70"
      >
        <h2 id="restore-heading" className="text-lg font-semibold mb-2">
          Restore this backup?
        </h2>
        <p className="font-medium">{chosen && date(chosen.at)}</p>
        <p className="text-text-secondary mt-2 mb-4" id="restore-warning">
          Noter will save a copy first, then restore notes and photos in the backed-up notebooks. Newer
          notes in those notebooks will move to Trash.
        </p>
        <div className="flex justify-end gap-3">
          <button className="min-h-11 px-3" disabled={busy} onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button
            className="min-h-11 px-4 rounded-lg bg-emerald-700 text-white"
            disabled={busy || waiting}
            onClick={restore}
          >
            {busy ? 'Restoring…' : waiting ? 'Checking…' : 'Restore'}
          </button>
        </div>
      </dialog>
    </>
  );
}
