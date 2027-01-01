import { openDB, type DBSchema } from 'idb';
import type { Note, Notebook } from '../types';
import { stapleNames } from '../types';
import { noteLimit, current, seal, unseal, openNote, sealNote, type SealedNote } from '../vault';

export type Base = Pick<Note, 'content' | 'title'>;
export interface Pending {
  noteId: string;
  data: Note;
  timestamp: number;
  changeId: string;
  base?: Base;
  create: boolean;
}
type Queued = Omit<Pending, 'data' | 'base'> & { data: SealedNote; base?: string };
interface NotesDB extends DBSchema {
  notes: { key: string; value: SealedNote };
  syncQueue: { key: string; value: Queued };
  notebooks: { key: string; value: Notebook };
  pictures: { key: string; value: string };
}

// Leave the old test database untouched. Each owner has an isolated encrypted cache.
let cached: ReturnType<typeof openDB<NotesDB>> | undefined;
let owner = '';
export function getDB() {
  const { uid } = current();
  if (owner === uid && cached) return cached;
  if (cached) void cached.then((db) => db.close()).catch(() => {});
  owner = uid;
  cached = openDB<NotesDB>('noter-v1-' + uid, 1, {
    upgrade(db) {
      db.createObjectStore('notes', { keyPath: 'id' });
      db.createObjectStore('syncQueue', { keyPath: 'noteId' });
      db.createObjectStore('notebooks', { keyPath: 'id' });
      db.createObjectStore('pictures');
    },
    blocking(_old, _next, event) {
      (event.target as IDBDatabase)?.close();
      cached = undefined;
    },
    terminated() {
      cached = undefined;
    },
  });
  cached.catch(() => {
    cached = undefined;
  });
  return cached;
}
export const body = (note: Note): Base => ({ content: note.content, title: note.title });
export const matches = (a: Base | undefined, b: Base) =>
  !!a && a.content === b.content && a.title === b.title;

// A device draft inherits the previous change ID until its upload commits.
// Compare the actual contents as well as the server revision and identity.
export function sameVersion(local: Note, server?: Note) {
  if (!server || local.deletedAt || server.deletedAt) return false;
  if (local === server) return true;
  const photos = local.images ?? [], remotePhotos = server.images ?? [];
  return local.id === server.id && local.userId === server.userId &&
    local.notebookId === server.notebookId && local.tabId === server.tabId &&
    local.revision === server.revision && local.changeId === server.changeId &&
    matches(local, server) && local.contentPlain === server.contentPlain &&
    photos.length === remotePhotos.length && photos.every((src, i) => remotePhotos[i] === src);
}

function queued(data: SealedNote, base?: string, create = false): Queued {
  return { noteId: data.id, data, timestamp: Date.now(), changeId: crypto.randomUUID(), base, create };
}
function readQueue(entry: Queued): Pending {
  return {
    ...entry,
    data: openNote(entry.data),
    base: entry.base ? unseal('base:' + entry.noteId, entry.base) : undefined,
  };
}
export async function writeDraft(note: Note, before?: Note) {
  const db = await getDB();
  const data = sealNote(note);
  if (data.box.length > noteLimit) throw Error('Split this note into smaller notes.');
  const tx = db.transaction(['notes', 'syncQueue'], 'readwrite');
  const queue = tx.objectStore('syncQueue');
  const old = await queue.get(note.id);
  const entry = queued(
    data,
    old ? old.base : before && seal('base:' + note.id, body(before)),
    old ? old.create : !before,
  );
  await Promise.all([tx.objectStore('notes').put(data), queue.put(entry), tx.done]);
  window.dispatchEvent(new CustomEvent('note-queued', { detail: note }));
}
export async function getAllNotesLocally(notebookId?: string) {
  const rows = await (await getDB()).getAll('notes');
  return rows.filter(row => !notebookId || (row.notebookId === notebookId && !row.deletedAt)).map(openNote);
}
export async function isPending(id: string) {
  return !!(await (await getDB()).getKey('syncQueue', id));
}
export async function getSyncQueue(userId: string) {
  return (await (await getDB()).getAll('syncQueue')).filter((e) => e.data.userId === userId).map(readQueue);
}
export async function acknowledge(item: Pending, saved: Note, conflict: boolean) {
  const tx = (await getDB()).transaction(['notes', 'syncQueue'], 'readwrite');
  const notes = tx.objectStore('notes');
  const queue = tx.objectStore('syncQueue');
  const entry = await queue.get(item.noteId);
  if (!entry || entry.data.userId !== saved.userId) return;
  const latest = readQueue(entry);
  if (latest.changeId !== item.changeId) {
    if (!conflict && (matches(latest.base, item.base ?? body(saved)) || (latest.create && item.create))) {
      // A newer keystroke was based on the submitted draft. If the server
      // merged other lines, those changes still need to reach this draft.
      await queue.put({ ...entry, base: seal('base:' + item.noteId, body(item.data)), create: false });
    }
    await tx.done;
    return;
  }
  let copy: Note | undefined;
  const original = sealNote(saved);
  if (conflict) {
    const token = crypto.randomUUID();
    copy = {
      ...item.data,
      id: token,
      tabId: 'tab-' + token,
      title: item.data.title + ' (conflict copy ' + token.slice(0, 8) + ')',
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    };
    const record = sealNote(copy);
    await notes.put(record);
    await queue.put(queued(record, undefined, true));
  }
  await notes.put(original);
  await queue.delete(item.noteId);
  await tx.done;
  if (copy) window.dispatchEvent(new CustomEvent('note-queued', { detail: copy }));
  return { copy };
}

export class IncompleteNotebook extends Error {}
export async function cacheRemote(remote: Note[], userId: string, notebookId: string, wholeBook: boolean) {
  // These sections cannot be removed by the user. Never interpret an empty
  // or structurally incomplete server response as a mass deletion.
  if (wholeBook) {
    const required = new Set(stapleNames);
    for (const note of remote) {
      if (note.userId !== userId || note.notebookId !== notebookId || note.deletedAt ||
          (note.tabId === 'staple' && !required.delete(note.title))) throw new IncompleteNotebook();
    }
    if (required.size) throw new IncompleteNotebook();
  }
  const tx = (await getDB()).transaction(['notes', 'syncQueue'], 'readwrite');
  const notes = tx.objectStore('notes');
  const pendingIds = new Set(await tx.objectStore('syncQueue').getAllKeys());
  const result = new Map<string, Note>();
  for (const note of remote) {
    if (note.userId !== userId || note.notebookId !== notebookId || pendingIds.has(note.id)) continue;
    const old = await notes.get(note.id);
    if (old && (old.revision || 0) > (note.revision || 0)) result.set(note.id, openNote(old));
    else {
      if (!old || !note.changeId || old.changeId !== note.changeId || old.deletedAt)
        await notes.put(sealNote(note));
      result.set(note.id, note);
    }
  }
  if (wholeBook)
    for (const local of await notes.getAll()) {
      if (local.userId !== userId || local.notebookId !== notebookId) continue;
      if (pendingIds.has(local.id)) result.set(local.id, openNote(local));
      else if (!result.has(local.id) && !local.deletedAt)
        await notes.put({ ...local, deletedAt: new Date() });
    }
  await tx.done;
  return [...result.values()].filter((n) => !n.deletedAt);
}
export async function saveNotebookLocally(book: Notebook) {
  await saveNotebooksLocally([book]);
}
export async function saveNotebooksLocally(books: Notebook[]) {
  if (!books.length) return;
  const rows = books.map(book => {
    if (current().uid !== book.userId) throw Error('Wrong owner');
    return { ...book, name: seal('book:' + book.id, book.name) };
  });
  const tx = (await getDB()).transaction('notebooks', 'readwrite');
  await Promise.all([tx.done, ...rows.map(row => tx.store.put(row))]);
}
function openBook(book: Notebook): Notebook {
  return { ...book, name: unseal<string>('book:' + book.id, book.name) };
}
export async function getNotebookLocally(id: string) {
  const book = await (await getDB()).get('notebooks', id);
  return book && openBook(book);
}
export async function getAllNotebooksLocally() {
  return (await (await getDB()).getAll('notebooks')).map(openBook);
}
export async function getNotebookBySlugLocally(uid: string, slug: string) {
  const books = await (await getDB()).getAll('notebooks');
  const match = books.find(book => book.userId === uid && book.slug === slug);
  return match ? openBook(match) : null;
}
