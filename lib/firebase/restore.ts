import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  query,
  runTransaction,
  setDoc,
  Timestamp,
  where,
  writeBatch,
  type QuerySnapshot,
} from 'firebase/firestore';
import { db, auth } from './config';
import { photoID } from './storage';
import { readNote } from './firestore';
import { noteLimit, openBytes, seal, unlocked, unseal } from '../vault';
import type { Note, Notebook } from '../types';
import { extractImageUrls } from '../utils/imageHelpers';
import { stapleNames } from '../utils/noteHelpers';
import { getDB } from '../utils/localStorage';

export type Archive = {
  userId: string;
  version: string;
  notebooks: (Notebook & { notes: Note[] })[];
  pictures: Record<string, string>;
  missing: string[];
  pending: unknown[];
};

export class RestoreError extends Error {}

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new RestoreError('This backup is incomplete or damaged.');
}
function unchanged(ok: unknown): asserts ok {
  if (!ok) throw new RestoreError('Notes changed during restore. Wait for sync and try again.');
}

export async function checkReady(uid: string, signal: AbortSignal) {
  if (signal.aborted || !navigator.onLine || !unlocked(uid) || auth.currentUser?.uid !== uid)
    throw new RestoreError('Connect and unlock Noter to restore.');
  if (await (await getDB()).count('syncQueue'))
    throw new RestoreError('Wait for all edits to sync before restoring.');
}

// Validate the entire authenticated archive before touching live data. In
// particular a partial offline export must never be used to roll back a book.
export function inspectArchive(uid: string, data: Archive) {
  requireValid(
    data?.version === '1.0' &&
      data.userId === uid &&
      data.missing?.length === 0 &&
      data.pending?.length === 0 &&
      data.notebooks?.length,
  );
  const books = new Map<string, Notebook>();
  const notes = new Map<string, Note>();
  const pictures = new Map<string, string>();
  const validID = (id: string) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
  for (const book of data.notebooks) {
    requireValid(
      book.userId === uid &&
        validID(book.id) &&
        !books.has(book.id) &&
        typeof book.name === 'string' &&
        /^(my-notebook|book-[a-f0-9-]{36})$/.test(book.slug),
    );
    books.set(book.id, book);
    const staples = new Set(stapleNames);
    for (const n of book.notes) {
      requireValid(
        validID(n.id) &&
          !notes.has(n.id) &&
          n.userId === uid &&
          n.notebookId === book.id &&
          n.deletedAt === null &&
          validID(n.tabId) &&
          typeof n.title === 'string' &&
          typeof n.content === 'string' &&
          typeof n.contentPlain === 'string' &&
          Array.isArray(n.images) &&
          typeof n.isArchived === 'boolean' &&
          Number.isSafeInteger(n.revision ?? 0),
      );
      if (n.tabId === 'staple') requireValid(staples.delete(n.title));
      for (const source of new Set([...n.images, ...extractImageUrls(n.content)])) {
        const id = photoID(source);
        const box = data.pictures?.[id];
        requireValid(id && typeof box === 'string');
        if (!pictures.has(id)) {
          requireValid(openBytes('photo:' + id, box).length);
          pictures.set(id, box);
        }
      }
      notes.set(n.id, n);
    }
    requireValid(staples.size === 0);
  }
  return { books, notes, pictures };
}

type Plan = ReturnType<typeof inspectArchive>;
type Before = { docs: QuerySnapshot; books: QuerySnapshot };

// Photos are immutable. Rules may deny even a read of a missing document.
// Recreate only an absent picture. An existing one cannot be overwritten.
async function ensurePicture(uid: string, id: string, box: string) {
  const ref = doc(db, 'noterPictures', id);
  const existing = await getDocFromServer(ref).catch((e) => {
    if (e.code !== 'permission-denied') throw e;
    return undefined;
  });
  if (!existing?.exists()) await setDoc(ref, { userId: uid, box });
  else unchanged(existing.get('userId') === uid && existing.get('box') === box);
}

export async function applyArchive(uid: string, plan: Plan, before: Before, signal: AbortSignal) {
  await checkReady(uid, signal);
  const { books, notes, pictures } = plan;
  const originals = new Map(before.books.docs.map((d) => [d.id, d]));
  const active = new Map(
    before.docs.docs.filter((d) => books.has(d.get('notebookId'))).map((d) => [d.id, d]),
  );
  const all = await getDocsFromServer(query(collection(db, 'noterNotes'), where('userId', '==', uid)));
  unchanged(!all.metadata.hasPendingWrites && !all.metadata.fromCache);
  const existing = new Map(all.docs.map((d) => [d.id, d]));
  const changed = new Map<string, Record<string, unknown>>();
  const now = Timestamp.now();
  for (const [id, d] of active) {
    unchanged(existing.get(id)?.get('box') === d.get('box') && existing.get(id)?.get('deletedAt') === null);
    if (notes.has(id)) continue;
    unchanged(d.get('tabId') !== 'staple');
    changed.set(id, {
      deletedAt: now,
      updatedAt: now,
      changeId: crypto.randomUUID(),
      revision: (d.get('revision') || 0) + 1,
    });
  }
  for (const [id, n] of notes) {
    const record = existing.get(id);
    if (record) {
      unchanged(
        record.get('notebookId') === n.notebookId &&
          record.get('tabId') === n.tabId &&
          (active.has(id) || record.get('deletedAt') != null),
      );
      const live = readNote(record);
      if (
        !live.deletedAt &&
        live.title === n.title &&
        live.content === n.content &&
        live.contentPlain === n.contentPlain &&
        JSON.stringify(live.images) === JSON.stringify(n.images)
      )
        continue;
    }
    const box = seal('note:' + id, {
      title: n.title,
      content: n.content,
      contentPlain: n.contentPlain,
      images: n.images,
    });
    requireValid(box.length <= noteLimit);
    const revision = record
      ? (record.get('revision') || 0) + 1
      : Math.max(now.toMillis(), (n.revision || 0) + 1);
    changed.set(id, {
      box,
      revision,
      changeId: crypto.randomUUID(),
      updatedAt: now,
      deletedAt: null,
      ...(record
        ? {}
        : {
            id,
            notebookId: n.notebookId,
            tabId: n.tabId,
            userId: uid,
            createdAt: now,
            isArchived: n.isArchived,
          }),
    });
  }

  // The rules require the parent notebook to exist before its notes are written.
  // Only missing containers and immutable media can be created during preparation.
  const parents = writeBatch(db);
  let missing = 0;
  for (const [id, book] of books) {
    if (originals.has(id)) continue;
    unchanged(!before.books.docs.some((d) => d.get('slug') === book.slug));
    parents.set(doc(db, 'noterBooks', id), {
      userId: uid,
      id,
      slug: book.slug,
      name: seal('book:' + id, book.name),
      createdAt: now,
      updatedAt: now,
      isDefault: false,
    });
    missing++;
  }
  for (const [id, box] of pictures) {
    await checkReady(uid, signal);
    await ensurePicture(uid, id, box);
  }
  await checkReady(uid, signal);
  if (missing) await parents.commit();

  // One transaction for all replacements, restorations and moves to Trash.
  // Re-read every affected record before writing. Never split a failed restore
  // into partial commits or apply a stale snapshot over a newer edit.
  await runTransaction(db, async (tx) => {
    await checkReady(uid, signal);
    const bookReads = await Promise.all([...books.keys()].map((id) => tx.get(doc(db, 'noterBooks', id))));
    const noteReads = await Promise.all(
      [...changed.keys()].filter((id) => existing.has(id)).map((id) => tx.get(doc(db, 'noterNotes', id))),
    );
    await checkReady(uid, signal);
    for (const read of noteReads) {
      const previous = existing.get(read.id)!;
      unchanged(
        read.exists() &&
          read.get('userId') === uid &&
          read.get('box') === previous.get('box') &&
          read.get('changeId') === previous.get('changeId') &&
          read.get('revision') === previous.get('revision') &&
          read.get('deletedAt')?.toMillis() === previous.get('deletedAt')?.toMillis(),
      );
    }
    for (const read of bookReads) {
      const original = originals.get(read.id);
      unchanged(
        read.exists() &&
          read.get('userId') === uid &&
          read.get('updatedAt').isEqual(original?.get('updatedAt') ?? now),
      );
      const name = books.get(read.id)!.name;
      if (unseal('book:' + read.id, read.get('name')) !== name)
        tx.update(read.ref, { name: seal('book:' + read.id, name), updatedAt: now });
    }
    for (const [id, change] of changed) {
      const ref = doc(db, 'noterNotes', id);
      if (existing.has(id)) tx.update(ref, change);
      else tx.set(ref, change);
    }
  });
  // A successful commit is authoritative even if the local cache is full.
  if (unlocked(uid)) {
    const cache = await getDB().catch(() => undefined);
    if (cache) for (const [id, box] of pictures) await cache.put('pictures', box, id).catch(() => {});
  }
}
