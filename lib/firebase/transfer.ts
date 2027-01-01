import { doc, runTransaction } from 'firebase/firestore';
import { auth, db } from './config';
import { readNote } from './firestore';
import { noteLimit, sealNote, unlocked } from '../vault';
import { getDB, matches } from '../utils/localStorage';
import { extractImageUrls } from '../utils/imageHelpers';
import type { Note } from '../types';

type Body = Pick<Note, 'content' | 'contentPlain'>;

// Append against the latest server version. A cut commits both notes in one
// transaction, so a failed destination write cannot remove the original.
export async function transfer(source: Note, target: Note, part: Body, remainder: Body | undefined,
  current: () => boolean) {
  const uid = source.userId;
  const check = () => {
    if (!current() || !unlocked(uid) || auth.currentUser?.uid !== uid || !navigator.onLine ||
        target.userId !== uid || target.notebookId !== source.notebookId || target.id === source.id)
      throw Error('Selection changed');
  };
  check();
  const cache = await getDB();
  const from = doc(db, 'noterNotes', source.id);
  const to = doc(db, 'noterNotes', target.id);
  await runTransaction(db, async tx => {
    check();
    const [a, b] = await Promise.all([tx.get(from), tx.get(to)]);
    if (!a.exists() || !b.exists()) throw Error('Unavailable');
    const src = readNote(a), dst = readNote(b);
    if (![src,dst].every(n => n.userId === uid && n.notebookId === source.notebookId && !n.deletedAt) ||
        !matches(src, source) || dst.tabId !== 'staple' || dst.title !== target.title ||
        await cache.getKey('syncQueue', src.id) || await cache.getKey('syncQueue', dst.id))
      throw Error('Sync in progress');
    check();
    const updated = (note: Note, body: Body) => {
      const next = sealNote({ ...note, ...body, images: extractImageUrls(body.content),
        changeId: crypto.randomUUID(), revision: (note.revision ?? 0) + 1, updatedAt: new Date() });
      if (next.box.length > noteLimit) throw Error('Note too large');
      return { box: next.box, updatedAt: next.updatedAt, revision: next.revision, changeId: next.changeId };
    };
    const empty = !dst.content || dst.content === '<p></p>';
    tx.update(to, updated(dst, empty ? part : {
      content: dst.content + part.content,
      contentPlain: dst.contentPlain + '\n\n' + part.contentPlain,
    }));
    if (remainder) tx.update(from, updated(src, remainder));
  });
}
