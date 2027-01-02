import { collection, getDocsFromServer, query, where } from 'firebase/firestore';
import { useEffect, useRef, useState } from 'react';
import { getDB, sameVersion } from '../utils/localStorage';
import type { Note, Notebook } from '../types';
import { unlocked, unseal } from '../vault';
import { db } from './config';
import { ownerRequest, sha } from './ownerRequest';
import { readNote } from './firestore';
import { photoAudit } from './verifyNote';
import { backup } from './storage';
import { applyArchive, inspectArchive, checkReady, RestoreError, type Archive } from './restore';

export type Version = { id: string; at: string; revision: string; sha: string; bytes?: number };
type History = {
  versions: Version[]; message: string; failed?: boolean;
  verification?: 'reading' | 'verified' | 'behind' | 'unavailable';
};
const initial: History = { versions: [], message: 'Waiting for Firebase' };
const MiB = 1024 * 1024;
const partSize = 20 * MiB;
const backupLimit = 2 * partSize;
export const backupSize = (bytes: number) =>
  (bytes < MiB ? Math.max(1, Math.ceil(bytes / 1024)) + ' KiB' : (bytes / MiB).toFixed(2) + ' MiB') +
  ' of ' + backupLimit / MiB + ' MiB';
const tooLarge = 'Backup exceeds 40 MiB. Automatic backups have stopped. Save an encrypted copy below.';
// Allow a full backup attempt before a non-trusted session's five-minute lock.
const interval = 3 * 60_000;
const overdueAfter = 10 * 60_000;

// Remember the FIRST uncovered edit, even across reloads. The timestamp is
// only a warning trigger. Only a confirmed server snapshot can clear it.
function watchChanges(uid: string, warn: (value: boolean) => void) {
  const name = 'noter:backup-pending:' + uid;
  let since = 0;
  let generation = 0;
  try { since = Number(localStorage.getItem(name)) || 0; } catch { /* memory only */ }
  function check() {
    const elapsed = Date.now() - since;
    warn(!!since && (elapsed >= overdueAfter || elapsed < 0));
  }
  function mark() {
    generation++;
    if (since) return;
    since = Date.now();
    try { localStorage.setItem(name, String(since)); } catch { /* memory only */ }
  }
  function receipt(ticket: number) {
    if (!since || ticket !== generation) return;
    try {
      if (localStorage.getItem(name) === String(since)) localStorage.removeItem(name);
    } catch { /* memory only */ }
    since = 0;
    check();
  }
  check();
  const timer = window.setInterval(check, 30000);
  document.addEventListener('visibilitychange', check);
  return {
    mark, receipt, ticket: () => generation,
    stop() {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    },
  };
}

class TemporaryError extends Error {}

function checkResponse(response: Response) {
  if (response.status === 413) throw Error(tooLarge);
  if (response.status === 408 || response.status >= 500)
    throw new TemporaryError('Cloudflare could not confirm the backup.');
  if (!response.ok) throw Error('Backup unavailable');
}

function waitForPart(signal: AbortSignal, delay: number) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, delay);
    signal.addEventListener('abort', abort, { once: true });
  });
}

async function request(uid: string, path: string, signal: AbortSignal, body?: string, revision?: string) {
  const send = () => ownerRequest(uid, `/api/backup${path}`, signal, {
    method: body ? 'POST' : 'GET', body, revision,
  });
  let response = await send();
  // A different KV location can be slow to list a just-verified segment.
  // Retry only the small index, never re-upload pictures on a 409.
  for (const delay of [2000, 8000, 20000, 35000]) {
    if (!body || response.status !== 409) break;
    await waitForPart(signal, delay);
    response = await send();
  }
  checkResponse(response);
  if (!response.headers.get('Content-Type')?.includes('application/json'))
    throw Error('Backup unavailable');
  return response;
}

// Never merge this read into the editor. A concurrent edit remains in the
// normal sync queue. Only active notes from confirmed server reads are eligible.
async function serverState(uid: string) {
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
  return { books, docs, revision };
}

async function snapshot(uid: string, last?: Version, audit?: (notes: Note[]) => Promise<void>) {
  const { books, docs, revision } = await serverState(uid);
  const notes = docs.docs.map(readNote);
  if (audit) await audit(notes);
  if (last?.revision === revision) return;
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

// Keep small backups as one ordinary, independently readable JSON file.
// For larger files, send opaque segments and compare each returned KV read
// before committing the dated entry. No note text or key leaves the device.
async function stageArchive(uid: string, body: string, revision: string, hash: string, signal: AbortSignal) {
  const field = '"box":"';
  const start = body.indexOf(field);
  if (start < 0) throw Error('Missing encrypted data');
  const head = body.slice(0, start + field.length + 81);
  const parts: string[] = [];
  for (let offset = head.length; offset < body.length; offset += partSize) {
    const part = body.slice(offset, offset + partSize);
    const response = await ownerRequest(uid, '/api/backup?part', signal, {
      method: 'POST', body: part, revision,
    });
    checkResponse(response);
    const id = response.headers.get('X-Noter-Part');
    if (response.status !== 201 || !id || (await response.text()) !== part)
      throw Error('Backup segment could not be confirmed');
    parts.push(id);
  }
  return JSON.stringify({ ...JSON.parse(head + '"}'), parts, sha: hash, headSha: await sha(head), bytes: body.length });
}

function addVersion(versions: Version[], saved: Version) {
  const rest = versions.filter(v => v.id !== saved.id);
  if (rest[0]?.revision === saved.revision) rest.shift();
  return [saved, ...rest].slice(0, 20);
}

async function upload(uid: string, copy: { body: string; revision: string }, signal: AbortSignal) {
  if (copy.body.length > backupLimit) throw Error(tooLarge);
  const hash = await sha(copy.body);
  const payload = copy.body.length > 2 * MiB
    ? await stageArchive(uid, copy.body, copy.revision, hash, signal)
    : copy.body;
  const response = await request(uid, '', signal, payload, copy.revision);
  const saved: Version = await response.json();
  if (!saved.id || saved.revision !== copy.revision) throw Error('Invalid receipt');
  if (response.status === 201) {
    if (saved.sha !== hash || saved.bytes !== copy.body.length) throw Error('Backup not verified');
  } else {
    // A second device may have used a different random encryption nonce.
    inspectArchive(uid, await verifiedDownload(uid, saved, signal));
  }
  return saved;
}

// Read back the actual Cloudflare payload, including every referenced photo.
// The timestamp, a successful upload and a matching revision alone are insufficient.
async function verifyArchive(uid: string, version: Version, signal: AbortSignal) {
  await checkReady(uid, signal);
  const data = inspectArchive(uid, await verifiedDownload(uid, version, signal));
  const { books, docs, revision } = await serverState(uid);
  await checkReady(uid, signal);
  if (revision !== version.revision) return 'behind';
  const matches = data.books.size === books.size && data.notes.size === docs.size &&
    books.docs.every(d => {
      const book = data.books.get(d.id);
      return book && book.name === unseal<string>('book:' + d.id, d.get('name')) &&
        book.slug === d.get('slug') && book.isDefault === d.get('isDefault');
    }) && docs.docs.every(d => {
      const note = readNote(d), saved = data.notes.get(d.id);
      return sameVersion(note, saved) && note.isArchived === saved?.isArchived;
    });
  return matches ? 'verified' : 'unavailable';
}

export function useAutomaticBackup(uid: string, fresh: boolean, notes: Note[] | undefined) {
  const [history, setHistory] = useState<History>(initial);
  const [checking, setChecking] = useState(false);
  const [overdue, setOverdue] = useState(false);
  const [photoProblem, setPhotoProblem] = useState(false);
  const schedule = useRef<() => void>(() => {});
  const ready = useRef(false);
  const verifyNow = useRef<() => void>(() => {});
  const retryNow = useRef<() => void>(() => {});
  const restoreNow = useRef<(version: Version) => Promise<void>>(async () => {
    throw Error('Unavailable');
  });
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const coverage = watchChanges(uid, setOverdue);
    const inspectPhotos = photoAudit(uid, signal);
    let problem = false;
    async function audit(all: Note[]) {
      problem = await inspectPhotos(all);
      if (!signal.aborted) setPhotoProblem(problem);
    }
    let timer = 0;
    let busy = false;
    let dirty = true;
    let connection = 0;
    let retrying = false;
    const offline = () => {
      connection++;
      dirty = true;
      clearTimeout(timer);
      timer = 0;
    };
    // The system clock can jump when the user corrects the time.
    let next = 0;
    let versions: Version[] = [];
    setChecking(false);
    setHistory(initial);
    function plan() {
      if (signal.aborted || busy || !dirty || !ready.current || !navigator.onLine || document.hidden)
        return;
      // Frequent sync events must not indefinitely postpone an existing check.
      if (!timer) timer = window.setTimeout(run, Math.max(2500, next - performance.now()));
    }
    async function run() {
      timer = 0;
      if (busy || signal.aborted || document.hidden || !ready.current || !navigator.onLine) return;
      busy = true;
      setChecking(true);
      dirty = false;
      const started = connection;
      try {
        const ticket = coverage.ticket();
        if (await (await getDB()).count('syncQueue')) {
          coverage.mark();
          dirty = true;
          next = performance.now() + 15000;
          return;
        }
        setHistory({ versions, message: 'Checking backup…' });
        const list: Version[] = await (await request(uid, '', signal)).json();
        if (!Array.isArray(list) || signal.aborted) throw Error();
        // A second region can see older KV metadata for a short time.
        if (!versions.length || (list.length && list[0].at >= versions[0].at)) versions = list;
        const copy = await snapshot(uid, versions[0], audit);
        if (signal.aborted) return;
        if (copy) {
          setHistory({ versions, message: 'Backing up…' });
          const saved = await upload(uid, copy, signal);
          versions = addVersion(versions, saved);
          next = performance.now() + interval;
        } else {
          // Coalesce duplicate listener and focus events without extending
          // the wait for changes that arrive during an active check.
          next = performance.now() + 10000;
        }
        retrying = false;
        if (problem) {
          dirty = true;
          next = performance.now() + interval;
        }
        if (!signal.aborted) {
          if (versions.length && ready.current && !(await (await getDB()).count('syncQueue')) && !signal.aborted)
            coverage.receipt(ticket);
          setHistory({ versions, message: versions.length ? '' : 'Waiting for your first note' });
        }
      } catch (error) {
        if (signal.aborted) return;
        dirty = true;
        // Resume on reconnect. Give a temporary network failure one quick
        // retry. A pending attempt never issues a coverage receipt.
        if (started !== connection || !navigator.onLine) {
          next = 0;
          setHistory({ versions, message: 'Waiting for connection' });
          return;
        }
        const transient = error instanceof TemporaryError || error instanceof TypeError ||
          (error instanceof DOMException && error.name === 'TimeoutError') ||
          (error instanceof Error && 'code' in error &&
            ['unavailable', 'deadline-exceeded', 'auth/network-request-failed'].includes(String(error.code)));
        if (transient && !retrying) {
          retrying = true;
          next = performance.now() + 3000;
          setHistory({ versions, message: 'Retrying backup…' });
          return;
        }
        next = performance.now() + 60000;
        const message = error instanceof Error && error.message === tooLarge ? tooLarge :
          error instanceof TemporaryError ? error.message + ' Retrying automatically.' :
          'Backup failed. Noter will retry automatically.';
        setHistory({ versions, message, failed: true });
      } finally {
        busy = false;
        if (!signal.aborted) setChecking(false);
        plan();
      }
    }
    const change = () => {
      dirty = true;
      plan();
    };
    verifyNow.current = async () => {
      if (busy || signal.aborted || !ready.current || !versions.length) return;
      busy = true;
      setChecking(true);
      setHistory(prev => ({ ...prev, verification: 'reading' }));
      try {
        const list: Version[] = await (await request(uid, '', signal)).json();
        if (!Array.isArray(list) || !list.length || list[0].at < versions[0].at)
          throw Error('Backup list is still updating');
        versions = list;
        const ticket = coverage.ticket();
        const verification = await verifyArchive(uid, versions[0], signal);
        if (!signal.aborted && verification === 'verified') coverage.receipt(ticket);
        if (!signal.aborted && verification === 'behind') coverage.mark();
        if (!signal.aborted) setHistory({ versions, message: '', verification });
      } catch {
        if (!signal.aborted) setHistory(prev => ({ ...prev, verification: 'unavailable' }));
      } finally {
        busy = false;
        if (!signal.aborted) setChecking(false);
        plan();
      }
    };
    retryNow.current = () => {
      if (busy || signal.aborted) return;
      next = 0;
      window.clearTimeout(timer);
      dirty = true;
      void run();
    };
    restoreNow.current = async (version) => {
      if (busy || !ready.current) throw new RestoreError('Wait for sync and try again.');
      if (!versions.some((v) => v.id === version.id && v.sha === version.sha))
        throw new RestoreError('This backup is no longer listed. Choose another date.');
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
        versions = addVersion(versions, saved);
        setHistory({ versions, message: '' });
        await applyArchive(uid, target, before, signal);
        coverage.mark();
      } finally {
        busy = false;
        next = 0;
        change();
      }
    };
    schedule.current = change;
    const events = ['online', 'note-synced', 'pageshow', 'noter-books-changed'];
    const edits = ['note-queued', 'note-synced', 'noter-books-changed'];
    edits.forEach(event => window.addEventListener(event, coverage.mark));
    window.addEventListener('offline', offline);
    events.forEach((event) => window.addEventListener(event, change));
    document.addEventListener('visibilitychange', change);
    // Confirmed edits and connectivity changes already schedule work.
    // Idle sessions need a slower catch-up for changes in other notebooks.
    const retry = window.setInterval(change, 15 * 60_000);
    return () => {
      controller.abort();
      edits.forEach(event => window.removeEventListener(event, coverage.mark));
      coverage.stop();
      window.removeEventListener('offline', offline);
      clearTimeout(timer);
      clearInterval(retry);
      events.forEach((event) => window.removeEventListener(event, change));
      document.removeEventListener('visibilitychange', change);
    };
  }, [uid]);
  useEffect(() => {
    ready.current = fresh;
    setHistory(prev => prev.verification === 'verified' ? { ...prev, verification: undefined } : prev);
    if (fresh) schedule.current();
  }, [fresh, notes, uid]);
  const backupPercent = Math.floor((history.versions[0]?.bytes || 0) * 100 / backupLimit);
  return { ...history, backupPercent, overdue, photoProblem, checking, verify: () => verifyNow.current(), retry: () => retryNow.current(), restore: (v: Version) => restoreNow.current(v) };
}

async function verifiedDownload(uid: string, version: Version, signal: AbortSignal) {
  const response = await request(uid, '?id=' + encodeURIComponent(version.id), signal);
  const raw = await response.text();
  if ((await sha(raw)) !== version.sha || !unlocked(uid)) throw Error('Backup unavailable');
  // Older KV entries predate size metadata. Manual verification already
  // downloads the archive, so it can also measure those without a second read.
  version.bytes ??= new TextEncoder().encode(raw).length;
  const data = JSON.parse(raw);
  if (data.uid !== uid || data.format !== 'noter-1') throw Error('Invalid backup');
  return unseal<Archive>('export', data.box);
}
