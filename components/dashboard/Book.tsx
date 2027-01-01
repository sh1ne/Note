'use client';

import { createContext, useContext, useEffect, useState, useRef } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase/config';
import { getNotebookBySlug, readNote } from '@/lib/firebase/firestore';
import { cacheRemote, getAllNotesLocally, getNotebookBySlugLocally, IncompleteNotebook, sameVersion } from '@/lib/utils/localStorage';
import { usePendingSync } from '@/components/common/SyncStatus';
import { useScratchWidget } from '@/lib/firebase/scratchWidget';
import { useAutomaticBackup } from '@/lib/firebase/automaticBackup';
import { changeTrash } from '@/lib/firebase/trash';
import { Note } from '@/lib/types';
import ConflictNotice from './ConflictNotice';

import ErrorMessage from '@/components/common/ErrorMessage';
import LoadingSpinner from '@/components/common/LoadingSpinner';

type BookData = { notebookId: string; notes: Note[]; fresh: boolean; server?: ReadonlyMap<string, Note> };
type Actions = { widget?: ReturnType<typeof useScratchWidget>; history?: ReturnType<typeof useAutomaticBackup>; moving: boolean; moved: number; moveToTrash: (notes: Note[]) => Promise<boolean> };
const BookContext = createContext<BookData & Actions & { sync: ReturnType<typeof usePendingSync> }>({
  notebookId: '', notes: [], fresh: false, sync: {online: false, status: 'Checking'},
  moving: false, moved: 0, moveToTrash: async () => false});
export const useBook = () => useContext(BookContext);

export default function Book({ uid, slug, children }: {
  uid: string; slug: string; children: React.ReactNode;
}) {
  const [book, setBook] = useState<BookData>();
  const [error, setError] = useState('');
  const confirmed = !!book?.fresh && !error && book.server?.size === book.notes.length &&
    book.notes.every(n => sameVersion(n, book.server?.get(n.id)));
  const sync = usePendingSync(confirmed);
  const widget = useScratchWidget(uid, slug, sync.status === 'Synced: Firebase', book?.server);
  const history = useAutomaticBackup(uid, !!book?.fresh && !error, book?.notes);
  const [attempt, restart] = useState(0);
  useEffect(() => {
    if (book || error) return;
    const timer = setTimeout(() => setError('Firebase is taking longer than expected. Keep your device data and retry.'), 8000);
    return () => clearTimeout(timer);
  }, [book, attempt, error]);
  useEffect(() => {
    let alive = true;
    let stop: (() => void) | undefined;
    let epoch = 0;
    let notebookId = '';
    let fresh = false;
    let sequence = 0;
    let localRead = 0;
    function unverified() {
      sequence++;
      fresh = false;
      setBook(prev => prev?.fresh ? { ...prev, fresh: false } : prev);
    }
    let knownIds: Set<string> | undefined;
    async function local(ticket = epoch) {
      if (!notebookId) return;
      const read = ++localRead;
      const notes = (await getAllNotesLocally(notebookId)).filter(n => n.userId === uid &&
        n.notebookId === notebookId && !n.deletedAt && (!knownIds || knownIds.has(n.id)));
      if (alive && ticket === epoch && read === localRead && (notes.length || !navigator.onLine || fresh)) {
        const id = notebookId;
        setBook(prev => ({ notebookId: id, notes, fresh: !!prev?.fresh && fresh, server: prev?.server }));
      }
    }
    function failed(cause: unknown) {
      if (!alive) return;
      unverified();
      setError(cause instanceof IncompleteNotebook
        ? 'Firebase returned an incomplete notebook. Local data kept. Do not clear app data.'
        : 'Unable to refresh this notebook. Check your connection and sign-in.');
    }
    async function start() {
      const ticket = ++epoch;
      unverified();
      stop?.();
      const cached = await getNotebookBySlugLocally(uid, slug);
      if (!alive || ticket !== epoch) return;
      if (cached) {
        notebookId = cached.id;
        await local(ticket);
      }
      if (!alive || ticket !== epoch) return;
      if (!navigator.onLine) {
        if (!cached) setError('Open this notebook once while connected to cache it here.');
        return;
      }
      // Book IDs and slugs are immutable. Skip the second directory lookup on launch.
      const notebook = cached ?? await getNotebookBySlug(uid, slug);
      if (!alive || ticket !== epoch) return;
      if (!notebook) { setError('Notebook unavailable.'); return; }
      notebookId = notebook.id;
      localStorage.setItem('last-book:' + uid, notebook.id);
      const q = query(collection(db, 'noterNotes'), where('userId', '==', uid),
        where('notebookId', '==', notebook.id), where('deletedAt', '==', null));
      stop = onSnapshot(q, {includeMetadataChanges: true}, snapshot => {
        if (!alive || auth.currentUser?.uid !== uid || ticket !== epoch) return;
        if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
          unverified();
          return;
        }
        const serial = ++sequence;
        void Promise.resolve().then(async () => {
          // cacheRemote intentionally overlays pending device edits. Only the
          // unmodified, server-confirmed snapshot can vouch for a saved note.
          const remote = snapshot.docs.map(readNote);
          const notes = await cacheRemote(remote, uid, notebook.id, true);
          if (!alive || ticket !== epoch || serial !== sequence) return;
          localRead++;
          knownIds = new Set(notes.map(n => n.id));
          fresh = true;
          setBook({ notebookId: notebook.id, notes, fresh, server: new Map(remote.map(n => [n.id, n])) });
          setError('');
        }).catch(e => { if (ticket === epoch && serial === sequence) failed(e); });
      }, failed);
    }
    function connect() { void start().catch(failed); }
    function disconnect() {
      epoch++;
      stop?.();
      unverified();
      void local().catch(failed);
    }
    function saved(event: Event) {
      const { saved, copy } = (event as CustomEvent).detail || {};
      if (saved?.notebookId !== notebookId || saved.userId !== uid) return;
      if (copy) knownIds?.add(copy.id);
      knownIds?.add(saved.id);
      void local().catch(failed);
    }
    // Another tab may upload this tab's draft. If the snapshot arrived
    // before the shared queue cleared, it still has the draft overlay.
    // Re-read the committed revision. Only the snapshot can confirm it.
    function savedElsewhere(event: StorageEvent) {
      if (event.key === 'lastSyncTime:' + uid && event.newValue && auth.currentUser?.uid === uid)
        void local().catch(failed);
    }
    function edited(event: Event) {
      const note = (event as CustomEvent<Note>).detail;
      if (!note || note.notebookId !== notebookId || note.userId !== uid) return;
      localRead++;
      knownIds?.add(note.id);
      setBook(prev => prev && { ...prev, notes: [...prev.notes.filter(n => n.id !== note.id), note] });
    }
    connect();
    window.addEventListener('online', connect);
    window.addEventListener('offline', disconnect);
    window.addEventListener('note-synced', saved);
    window.addEventListener('storage', savedElsewhere);
    window.addEventListener('note-queued', edited);
    return () => {
      alive = false;
      stop?.();
      window.removeEventListener('online', connect);
      window.removeEventListener('offline', disconnect);
      window.removeEventListener('note-synced', saved);
      window.removeEventListener('storage', savedElsewhere);
      window.removeEventListener('note-queued', edited);
    };
  }, [uid, slug, attempt]);
  const busy = useRef(false);
  const [moving, setMoving] = useState(false);
  const [moved, setMoved] = useState(0);
  const [moveFailed, setMoveFailed] = useState(false);
  useEffect(() => {
    if (!moved) return;
    const timer = setTimeout(() => setMoved(0), 3500);
    return () => clearTimeout(timer);
  }, [moved]);
  async function moveToTrash(notes: Note[]) {
    if (busy.current || !book) return false;
    busy.current = true;
    setMoveFailed(false);
    setMoved(0);
    setMoving(true);
    try {
      await changeTrash(book.notebookId, notes, 'trash');
      setMoved(notes.length);
      return true;
    } catch {
      setMoveFailed(true);
      return false;
    } finally {
      setMoving(false);
      busy.current = false;
    }
  }
  const retry = () => { setError(''); restart(x => x + 1); };
  if (!book) return error ? <ErrorMessage message={error} onRetry={retry} /> : <LoadingSpinner message="Opening notebook…" />;
  return <BookContext.Provider value={{...book, sync, widget, history, fresh: book.fresh && !error, moving, moved, moveToTrash}}>
    <div className="book-frame">
    {history.backupPercent >= 80 && !history.failed && !history.overdue && (
      <div role="alert" className="shrink-0 bg-amber-100 text-amber-950 px-3 py-1 text-center text-sm font-semibold">
        Backup {history.backupPercent}% full. Check More → Backup.
      </div>
    )}
    {(history.overdue || (history.failed && book.fresh)) && (
      <div role="alert" className="shrink-0 bg-amber-100 text-amber-950 px-3 py-1 text-center text-sm font-semibold">
        {history.failed && book.fresh ? 'Backup failed. Check More → Backup.' :
          'Recent changes still need a confirmed backup. Keep Noter open online.'}
      </div>
    )}
    {history.photoProblem && book.fresh && (
      <div role="alert" className="shrink-0 bg-amber-100 text-amber-950 px-3 py-1 text-center text-sm font-semibold">
        Couldn’t verify a photo on Firebase. Keep your local data.
        <button className="ml-2 underline" disabled={history.checking} onClick={history.retry}>Check again</button>
      </div>
    )}
    {moveFailed && <div role="alert" className="p-3 bg-red-900 text-white">
      Could not confirm every deletion. Check your connection, All Notes and Trash before trying again.
      <button className="ml-2 underline" onClick={()=>setMoveFailed(false)}>Dismiss</button>
    </div>}
    <ConflictNotice notes={book.notes} slug={slug} />
    {error && <button onClick={retry} className="shrink-0 p-2 text-sm bg-amber-100 text-amber-950">{error} Retry</button>}
    {children}
    </div>
  </BookContext.Provider>;
}
