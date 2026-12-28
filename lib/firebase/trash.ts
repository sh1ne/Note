import { doc, runTransaction, Timestamp } from 'firebase/firestore';
import type { Note } from '../types';
import { current, unlocked } from '../vault';
import { getDB } from '../utils/localStorage';
import { auth, db } from './config';

type Action = 'trash' | 'restore' | 'purge';

// Only act on the exact records shown when the owner confirmed. Recheck on every
// transaction retry, especially if another device restored a note in the meantime.
export async function changeTrash(notebookId: string, notes: Note[], action: Action) {
  const { uid } = current();
  const checkSession = () => {
    if (!navigator.onLine || !unlocked(uid) || auth.currentUser?.uid !== uid)
      throw Error('Connect and unlock Noter first.');
  };
  checkSession();
  if (
    !notes.length ||
    notes.some(
      (n) =>
        n.userId !== uid ||
        n.notebookId !== notebookId ||
        n.tabId === 'staple' ||
        (action === 'trash') !== (n.deletedAt === null),
    )
  ) {
    throw Error('Invalid selection.');
  }
  const local = await getDB();
  // Bound each transaction even for notes near the document size limit.
  for (let i = 0; i < notes.length; i += 8) {
    const group = notes.slice(i, i + 8);
    await runTransaction(db, async (tx) => {
      checkSession();
      const refs = group.map((n) => doc(db, 'noterNotes', n.id));
      const records = await Promise.all(refs.map((ref) => tx.get(ref)));
      const pending = new Set(await local.getAllKeys('syncQueue'));
      checkSession();
      records.forEach((snapshot, index) => {
        const before = group[index];
        const data = snapshot.data();
        if (
          !data ||
          data.userId !== uid ||
          data.notebookId !== notebookId ||
          data.tabId !== before.tabId ||
          data.id !== before.id ||
          data.changeId !== before.changeId ||
          data.revision !== before.revision ||
          data.updatedAt.toMillis() !== before.updatedAt.getTime() ||
          (data.deletedAt?.toMillis() ?? null) !== (before.deletedAt?.getTime() ?? null) ||
          pending.has(before.id)
        ) {
          throw Error('A note changed or is still syncing.');
        }
      });
      const deletedAt = action === 'trash' ? Timestamp.now() : null;
      for (const ref of refs) {
        if (action === 'purge') tx.delete(ref);
        else tx.update(ref, { deletedAt });
      }
    });
    // Discard only acknowledged removals, preserving edits queued during the request.
    if (action !== 'restore') {
      const tx = local.transaction(['notes', 'syncQueue'], 'readwrite');
      for (const note of group) {
        if (!(await tx.objectStore('syncQueue').getKey(note.id)))
          await tx.objectStore('notes').delete(note.id);
      }
      await tx.done;
    }
  }
}
