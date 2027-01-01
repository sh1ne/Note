'use client';

import { useEffect, useState } from 'react';
import { getDB } from '@/lib/utils/localStorage';

// Share one queue check across the editor, All Notes and settings.
export function usePendingSync(fresh: boolean) {
  const [online, setOnline] = useState(navigator.onLine);
  const [count, setCount] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let version = 0;
    let timer: number | undefined;
    const refresh = async (event?: Event) => {
      const ticket = ++version;
      clearTimeout(timer);
      setOnline(navigator.onLine);
      if (event?.type === 'note-queued') setCount(n => n || 1);
      if (event?.type === 'note-sync-error') setFailed(true);
      try {
        const size = await (await getDB()).count('syncQueue');
        if (ticket !== version) return;
        setCount(size);
        if (!size || event?.type === 'note-syncing') setFailed(false);
        // Recover a missed receipt without polling while idle.
        if (size && navigator.onLine && document.visibilityState === 'visible')
          timer = window.setTimeout(refresh, 3000);
      } catch {
        if (ticket !== version) return;
        setFailed(true);
        if (document.visibilityState === 'visible') timer = window.setTimeout(refresh, 3000);
      }
    };
    const events = [
      'note-synced',
      'note-queued',
      'note-syncing',
      'note-sync-error',
      'offline',
      'online',
      'focus',
    ];
    events.forEach((event) => window.addEventListener(event, refresh));
    const storage = (e: StorageEvent) => {
      if (e.key?.startsWith('lastSyncTime:')) void refresh();
    };
    window.addEventListener('storage', storage);
    document.addEventListener('visibilitychange', refresh);
    void refresh();
    return () => {
      version++;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('storage', storage);
      events.forEach((event) => window.removeEventListener(event, refresh));
    };
  }, []);
  const status = !online
    ? count
      ? 'Saved here · Offline'
      : 'Offline'
    : failed
      ? 'Sync retrying'
      : count === null
        ? 'Checking'
        : count
          ? 'Sync pending'
          : fresh
            ? 'Synced: Firebase'
            : 'Checking';
  return { online, status };
}

export default function SyncStatus({ status }: { status: string }) {
  const saved = status === 'Synced: Firebase';
  const dot =
    status === 'Not saved'
      ? 'bg-red-500'
      : status.startsWith('Saving')
        ? 'bg-violet-400'
        : status === 'Sync pending'
          ? 'bg-sky-400 motion-safe:animate-pulse'
          : status === 'Checking'
            ? 'bg-gray-400'
            : 'bg-amber-500';
  return (
    <span
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="flex items-center justify-center gap-1 text-center text-xs text-text-secondary leading-tight"
    >
      {saved ? (
        <svg
          viewBox="0 0 16 16"
          width="14"
          height="14"
          aria-hidden="true"
          className="shrink-0 text-green-500"
        >
          <path
            d="m2.5 8.5 3.5 3.4 7.4-8"
            stroke="currentColor"
            fill="none"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      ) : (
        <span aria-hidden="true" className={'shrink-0 h-2 w-2 rounded-full ' + dot} />
      )}
      {status}
    </span>
  );
}
