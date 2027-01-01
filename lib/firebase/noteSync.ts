import {
  collection,
  doc,
  getDocsFromServer,
  query,
  runTransaction,
  where,
  writeBatch,
} from 'firebase/firestore';
import { mergeChanges } from './merge';
import { db, auth } from './config';
import { noteLimit, openNote, sealNote, unlocked, type SealedNote } from '../vault';
import { Note } from '@/lib/types';
import { acknowledge, getSyncQueue, matches, Pending } from '@/lib/utils/localStorage';

const assertOwner = (uid: string) => {
  if (!unlocked(uid) || !navigator.onLine || auth.currentUser?.uid !== uid)
    throw Error('Waiting for sign-in or connection');
};

async function upload(item: Pending & { data: Note }) {
  const note = item.data;
  const ref = doc(db, 'noterNotes', note.id);
  const uid = note.userId;
  assertOwner(uid);
  if (item.create) {
    // Reuse both IDs across crashes. The owner-filtered query also works with
    // older rules which disallow reading a document that does not exist.
    const existing = await getDocsFromServer(
      query(collection(db, 'noterNotes'), where('userId', '==', uid), where('id', '==', note.id)),
    );
    if (existing.empty) {
      assertOwner(uid);
      const saved = { ...note, changeId: item.changeId!, revision: 1 };
      const batch = writeBatch(db);
      if (note.tabId !== 'staple') {
        batch.set(doc(db, 'noterTabs', note.tabId), {
          id: note.tabId,
          name: 'Note',
          icon: '📄',
          order: 0,
          isLocked: false,
          isStaple: false,
          createdAt: note.createdAt,
          notebookId: note.notebookId,
        });
      }
      batch.set(ref, sealNote(saved));
      await batch.commit();
      return { saved, conflict: false };
    }
  }
  return runTransaction(db, async (transaction) => {
    assertOwner(uid);
    const snapshot = await transaction.get(ref);
    const data = snapshot.data();
    if (!data || data.userId !== uid || data.notebookId !== note.notebookId) {
      throw Error('Original unavailable. Draft retained on this device.');
    }
    const remote = openNote({
      ...data,
      id: ref.id,
      createdAt: data.createdAt.toDate(),
      updatedAt: data.updatedAt.toDate(),
      deletedAt: data.deletedAt?.toDate() ?? null,
    } as SealedNote);
    if (!remote.deletedAt && matches(remote, note)) return { saved: remote, conflict: false };
    const merged = matches(item.base, remote) ? note : mergeChanges(item.base, note, remote);
    if (remote.deletedAt || !merged) return { saved: remote, conflict: true };
    if (matches(merged, remote)) return { saved: remote, conflict: false };
    const updates = {
      title: merged.title,
      content: merged.content,
      contentPlain: merged.contentPlain,
      images: merged.images,
      updatedAt: note.updatedAt,
      changeId: item.changeId!,
      revision: (remote.revision || 0) + 1,
    };
    assertOwner(uid);
    const encrypted = sealNote({ ...remote, ...updates });
    if (encrypted.box.length > noteLimit) return { saved: remote, conflict: true };
    transaction.set(ref, encrypted);
    return { saved: { ...remote, ...updates }, conflict: false };
  });
}

async function drain(uid: string) {
  if (!unlocked(uid)) return;
  const queue = await getSyncQueue(uid);
  for (const item of queue) {
    if (!unlocked(uid) || !navigator.onLine || auth.currentUser?.uid !== uid) break;
    window.dispatchEvent(new CustomEvent('note-syncing', { detail: { noteId: item.noteId } }));
    try {
      const { saved, conflict } = await upload(item);
      const ack = await acknowledge(item, saved, conflict);
      if (!ack) {
        requested = true;
        continue;
      }
      if (!unlocked(uid) || auth.currentUser?.uid !== uid) break;
      // A browser storage quota must not suppress the confirmed receipt.
      try { localStorage.setItem('lastSyncTime:' + uid, String(Date.now())); } catch { /* other tabs also check Firebase */ }
      window.dispatchEvent(
        new CustomEvent('note-synced', { detail: { noteId: saved.id, saved, copy: ack.copy } }),
      );
      if (ack.copy) window.dispatchEvent(new CustomEvent('note-conflict', { detail: ack.copy }));
    } catch (error) {
      // A session change cancels this drain. Leave the original user's item
      // queued without notifying the new account about its contents or status.
      if (!unlocked(uid) || auth.currentUser?.uid !== uid) break;
      window.dispatchEvent(new CustomEvent('note-sync-error', { detail: { noteId: item.noteId, error } }));
    }
  }
}

let active: Promise<void> | null = null;
let requested = false;
export function syncNow(): Promise<void> {
  requested = true;
  if (active) return active;
  active = (async () => {
    while (requested) {
      requested = false;
      await auth.authStateReady();
      const uid = auth.currentUser?.uid;
      if (!uid || !unlocked(uid) || !navigator.onLine) return;
      if (navigator.locks) await navigator.locks.request('note-sync', () => drain(uid));
      else await drain(uid);
    }
  })()
    .catch((error) => {
      if (!unlocked(auth.currentUser?.uid || '')) return;
      window.dispatchEvent(new CustomEvent('note-sync-error', { detail: { error } }));
    })
    .finally(() => {
      active = null;
    });
  return active;
}
