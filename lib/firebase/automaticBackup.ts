import { collection, getDocsFromServer, query, where } from 'firebase/firestore';
import { useEffect, useRef, useState } from 'react';
import { getSyncQueue } from '../utils/localStorage';
import type { Note, Notebook } from '../types';
import { unlocked, unseal } from '../vault';
import { auth, db } from './config';
import { readNote } from './firestore';
import { backup } from './storage';
import { applyArchive, inspectArchive, checkReady, RestoreError, type Archive } from './restore';

export type Version = { id: string; at: string; revision: string; sha: string };
type History = { versions: Version[]; message: string; failed?: boolean };
const initial: History = { versions: [], message: 'Waiting for Firebase' };
const tooLarge = 'Cloud backup exceeds 24 MB. Save an encrypted copy below.';
const interval = 5 * 60_000;

async function sha(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function request(uid: string, path: string, signal: AbortSignal, body?: string, revision?: string) {
  const user = auth.currentUser;
  if (user?.uid !== uid || !unlocked(uid)) throw Error('Locked');
  const token = await user.getIdToken();
  if (!unlocked(uid) || auth.currentUser !== user || signal.aborted) throw Error('Locked');
  const response = await fetch('/api/backup' + path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    mode: 'same-origin',
    // WebKit sends a null Origin for a POST under no-referrer. Send only
    // the site origin to this same-origin endpoint, never the note URL.
    referrerPolicy: 'strict-origin',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body
        ? {
            'Content-Type': 'application/json',
            'X-Noter-Revision': revision!,
          }
        : {}),
    },
    signal:
      typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, AbortSignal.timeout(90000)])
        : signal,
    body,
  });
  if (response.status === 413) throw Error(tooLarge);
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json'))
    throw Error('Backup unavailable');
  return response;
}

// Never merge this read into the editor. A concurrent edit remains in the
// normal sync queue. Only active notes from confirmed server reads are eligible.
async function snapshot(uid: string, last?: Version) {
  const mine = where('userId', '==', uid);
  const [books, docs] = await Promise.all([
    getDocsFromServer(query(collection(db, 'noterBooks'), mine)),
    getDocsFromServer(query(collection(db, 'noterNotes'), mine, where('deletedAt', '==', null))),
  ]);
  if (
    !unlocked(uid) ||
    !books.size ||
    [books, docs].some((s) => s.metadata.fromCache || s.metadata.hasPendingWrites)
  )
    throw Error('Unconfirmed snapshot');
  if (!docs.size) throw Error('No active notes to back up');
  // Hash ciphertext and revision metadata only. A new random export nonce
  // would otherwise make an unchanged notebook appear new on every device.
  const revision = await sha(
    JSON.stringify([
      books.docs.map((d) => [d.id, d.get('name'), d.get('isDefault')]),
      docs.docs.map((d) => [d.id, d.get('box'), d.get('revision'), d.get('tabId')]),
    ]),
  );
  if (last?.revision === revision) return;
  const notes = docs.docs.map(readNote);
  const notebooks = books.docs.map((d) => ({
    ...(d.data() as Notebook),
    id: d.id,
    name: unseal<string>('book:' + d.id, d.get('name')),
    notes: notes.filter((n) => n.notebookId === d.id),
  }));
  if (notebooks.reduce((n, book) => n + book.notes.length, 0) !== notes.length)
    throw Error('Notebook list changed');
  const encrypted = await backup(
    { userId: uid, notebooks, pending: [], exportDate: new Date().toISOString(), version: '1.0' },
    inspectArchive,
  );
  const { version, salt, check } = encrypted.header;
  const body = JSON.stringify({ ...encrypted, header: { version, salt, check } });
  return { body, revision, books, docs };
}

// An independent download uses fresh server data. It never advances the
// rotation window or overwrites a dated copy in Cloudflare.
export async function completeBackup(uid: string, signal: AbortSignal) {
  await checkReady(uid, signal);
  const copy = await snapshot(uid);
  if (!copy) throw Error('No backup');
  await checkReady(uid, signal);
  return copy.body;
}

async function upload(uid: string, copy: { body: string; revision: string }, signal: AbortSignal) {
  if (copy.body.length > 24 * 1024 * 1024) throw Error(tooLarge);
  const response = await request(uid, '', signal, copy.body, copy.revision);
  const saved: Version = await response.json();
  if (!saved.id || saved.revision !== copy.revision) throw Error('Invalid receipt');
  if (response.status === 201) {
    if (saved.sha !== (await sha(copy.body))) throw Error('Backup not verified');
  } else {
    // A second device may have used a different random encryption nonce.
    inspectArchive(uid, await verifiedDownload(uid, saved, signal));
  }
  return saved;
}

export function useAutomaticBackup(uid: string, fresh: boolean, notes: Note[] | undefined) {
  const [history, setHistory] = useState<History>(initial);
  const schedule = useRef<() => void>(() => {});
  const ready = useRef(false);
  const retryNow = useRef<() => void>(() => {});
  const restoreNow = useRef<(version: Version) => Promise<void>>(async () => {
    throw Error('Unavailable');
  });
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer = 0;
    let busy = false;
    let dirty = true;
    let next = 0;
    let versions: Version[] = [];
    setHistory(initial);
    function plan() {
      if (signal.aborted || busy || !dirty || !ready.current || !navigator.onLine || document.hidden)
        return;
      // Frequent sync events must not indefinitely postpone an existing check.
      if (!timer) timer = window.setTimeout(run, Math.max(2500, next - Date.now()));
    }
    async function run() {
      timer = 0;
      if (busy || signal.aborted || document.hidden || !ready.current || !navigator.onLine) return;
      busy = true;
      dirty = false;
      try {
        if ((await getSyncQueue(uid)).length) {
          dirty = true;
          next = Date.now() + 15000;
          return;
        }
        setHistory({ versions, message: 'Checking backup…' });
        const list: Version[] = await (await request(uid, '', signal)).json();
        if (!Array.isArray(list) || signal.aborted) throw Error();
        // A second region can see older KV metadata for a short time.
        if (!versions.length || (list.length && list[0].at >= versions[0].at)) versions = list;
        const copy = await snapshot(uid, versions[0]);
        if (signal.aborted) return;
        if (copy) {
          setHistory({ versions, message: 'Backing up…' });
          const saved = await upload(uid, copy, signal);
          versions = [saved, ...versions.filter((v) => v.id !== saved.id)].slice(0, 20);
          next = Date.now() + interval;
        }
        if (!signal.aborted)
          setHistory({ versions, message: versions.length ? '' : 'Waiting for your first note' });
      } catch (error) {
        if (signal.aborted) return;
        dirty = true;
        next = Date.now() + 60000;
        const message =
          error instanceof Error && error.message === tooLarge
            ? tooLarge
            : 'Backup failed. Noter will retry automatically.';
        setHistory({ versions, message, failed: true });
      } finally {
        busy = false;
        plan();
      }
    }
    const change = () => {
      dirty = true;
      plan();
    };
    retryNow.current = () => {
      if (busy || signal.aborted) return;
      next = 0;
      window.clearTimeout(timer);
      dirty = true;
      void run();
    };
    restoreNow.current = async (version) => {
      if (busy || !ready.current || !versions.some((v) => v.id === version.id && v.sha === version.sha))
        throw new RestoreError('Wait for sync and try again.');
      busy = true;
      clearTimeout(timer);
      timer = 0;
      try {
        await checkReady(uid, signal);
        const data = await verifiedDownload(uid, version, signal);
        const target = inspectArchive(uid, data);
        const before = await snapshot(uid);
        if (!before) throw new RestoreError('Could not back up current notes.');
        await checkReady(uid, signal);
        const saved = await upload(uid, before, signal);
        // Require a readable, authenticated safety copy before changing notes.
        inspectArchive(uid, await verifiedDownload(uid, saved, signal));
        versions = [saved, ...versions.filter((v) => v.id !== saved.id)].slice(0, 20);
        setHistory({ versions, message: '' });
        await applyArchive(uid, target, before, signal);
      } finally {
        busy = false;
        next = 0;
        change();
      }
    };
    schedule.current = change;
    const events = ['online', 'note-synced', 'pageshow', 'noter-books-changed'];
    events.forEach((event) => window.addEventListener(event, change));
    document.addEventListener('visibilitychange', change);
    const retry = window.setInterval(change, interval);
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearInterval(retry);
      events.forEach((event) => window.removeEventListener(event, change));
      document.removeEventListener('visibilitychange', change);
    };
  }, [uid]);
  useEffect(() => {
    ready.current = fresh;
    if (fresh) schedule.current();
  }, [fresh, notes, uid]);
  return { ...history, retry: () => retryNow.current(), restore: (v: Version) => restoreNow.current(v) };
}

async function verifiedDownload(uid: string, version: Version, signal: AbortSignal) {
  const response = await request(uid, '?id=' + encodeURIComponent(version.id), signal);
  const raw = await response.text();
  if ((await sha(raw)) !== version.sha || !unlocked(uid)) throw Error('Backup unavailable');
  const data = JSON.parse(raw);
  if (data.uid !== uid || data.format !== 'noter-1') throw Error('Invalid backup');
  return unseal<Archive>('export', data.box);
}
