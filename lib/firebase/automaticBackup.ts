import { collection, getDocsFromServer, query, where } from 'firebase/firestore';
import { useEffect, useRef, useState } from 'react';
import { getSyncQueue } from '../utils/localStorage';
import type { Note } from '../types';
import { unlocked, unseal } from '../vault';
import { auth, db } from './config';
import { readNote } from './firestore';
import { backup } from './storage';

type Version = { id: string; at: string; revision: string; sha: string };
type History = { versions: Version[]; message: string; failed?: boolean };
const initial: History = { versions: [], message: 'Waiting for Firebase' };
const tooLarge = 'Backup exceeds 24 MB. Download a copy below.';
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
  if (!docs.size) return;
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
    ...d.data(),
    id: d.id,
    name: unseal<string>('book:' + d.id, d.get('name')),
    notes: notes.filter((n) => n.notebookId === d.id),
  }));
  if (notebooks.reduce((n, book) => n + book.notes.length, 0) !== notes.length)
    throw Error('Notebook list changed');
  const encrypted = await backup(
    { userId: uid, notebooks, pending: [], exportDate: new Date().toISOString(), version: '1.0' },
    true,
  );
  const { version, salt, check } = encrypted.header;
  const body = JSON.stringify({ ...encrypted, header: { version, salt, check } });
  if (body.length > 24 * 1024 * 1024) throw Error(tooLarge);
  return { body, revision };
}

export function useAutomaticBackup(uid: string, fresh: boolean, notes: Note[] | undefined) {
  const [history, setHistory] = useState<History>(initial);
  const schedule = useRef<() => void>(() => {});
  const ready = useRef(false);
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
      window.clearTimeout(timer);
      timer = window.setTimeout(run, Math.max(2500, next - Date.now()));
    }
    async function run() {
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
          const response = await request(uid, '', signal, copy.body, copy.revision);
          const saved: Version = await response.json();
          if (!saved.id || saved.revision !== copy.revision) throw Error('Invalid receipt');
          if (response.status === 201) {
            if (saved.sha !== (await sha(copy.body))) throw Error('Backup not verified');
          } else {
            // Another device archived this revision with a different random nonce.
            await verifiedDownload(uid, saved, signal);
          }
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
  return history;
}

async function verifiedDownload(uid: string, version: Version, signal: AbortSignal) {
  const response = await request(uid, '?id=' + encodeURIComponent(version.id), signal);
  const raw = await response.text();
  if ((await sha(raw)) !== version.sha || !unlocked(uid)) throw Error('Backup unavailable');
  const data = JSON.parse(raw);
  if (data.uid !== uid || data.format !== 'noter-1') throw Error('Invalid backup');
  unseal('export', data.box);
  return raw;
}

export async function downloadVersion(uid: string, version: Version) {
  const raw = await verifiedDownload(uid, version, AbortSignal.timeout(60000));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
  link.download = 'noter-' + version.at.replace(/[:.]/g, '-') + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
