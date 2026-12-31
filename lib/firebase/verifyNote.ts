import { doc, getDocFromServer } from 'firebase/firestore';
import type { Note } from '../types';
import { extractImageUrls } from '../utils/imageHelpers';
import { sameVersion } from '../utils/localStorage';
import { openBytes, unlocked } from '../vault';
import { auth, db } from './config';
import { readNote } from './firestore';
import { photoID } from './storage';

// A deliberate read-back. Do not use the photo cache, merge the response
// into the editor, or let this operation acknowledge a queued write.
export async function verifyNote(note: Note, signal: AbortSignal) {
  function check() {
    if (signal.aborted || !navigator.onLine || !unlocked(note.userId) ||
        auth.currentUser?.uid !== note.userId) throw Error('Verification interrupted');
  }
  async function read(collection: string, id: string) {
    check();
    const snapshot = await getDocFromServer(doc(db, collection, id));
    check();
    if (!snapshot.exists() || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites ||
        snapshot.get('userId') !== note.userId) throw Error('Unconfirmed server read');
    return snapshot;
  }
  const remote = readNote(await read('noterNotes', note.id));
  if (!sameVersion(note, remote)) throw Error('Version changed');
  const refs = new Set([...remote.images, ...extractImageUrls(remote.content)]);
  // Process one picture at a time to keep memory bounded on iPhone.
  for (const value of refs) {
    const id = photoID(value);
    if (!id) throw Error('Unknown photo reference');
    const box = (await read('noterPictures', id)).get('box');
    const bytes = openBytes('photo:' + id, box);
    const image = new Image();
    const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: 'image/jpeg' }));
    try {
      image.src = url;
      await image.decode();
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  check();
  return refs.size;
}
