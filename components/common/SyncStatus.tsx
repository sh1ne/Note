'use client';

import { useEffect, useState } from 'react';
import { getDB } from '@/lib/utils/localStorage';

// Off the editor, follow the device queue, including uploads continuing after a tab switch.
export function usePendingSync() {
  const [online, setOnline] = useState(navigator.onLine);
  const [count, setCount] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let version = 0;
    const refresh = async (event?: Event) => {
      const ticket = ++version;
      setOnline(navigator.onLine);
      if (event?.type === 'note-sync-error') setFailed(true);
      try {
        const size = await (await getDB()).count('syncQueue');
        if (ticket !== version) return;
        setCount(size);
        if (!size || event?.type === 'note-syncing') setFailed(false);
      } catch {
        if (ticket === version) setFailed(true);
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
    void refresh();
    return () => {
      version++;
      events.forEach((event) => window.removeEventListener(event, refresh));
    };
  }, []);
  const status = !online
    ? 'Offline'
    : failed
      ? 'Retrying'
      : count === null
        ? 'Checking'
        : count
          ? 'Syncing…'
          : 'Synced: Firebase';
  return { online, status };
}

export default function SyncStatus({ status }: { status: string }) {
  const saved = status === 'Synced: Firebase';
  const warn = ['Not saved', 'Retrying', 'Offline', 'On device', 'Check connection'].includes(status);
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
        <span
          aria-hidden="true"
          className={
            'shrink-0 h-2 w-2 rounded-full ' +
            (warn ? 'bg-amber-500' : 'bg-sky-400 motion-safe:animate-pulse')
          }
        />
      )}
      {status}
    </span>
  );
}
