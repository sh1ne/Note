import { doc, getDocFromServer } from 'firebase/firestore';
import type { Note } from '../types';
import { extractImageUrls } from '../utils/imageHelpers';
import { getDB, sameVersion } from '../utils/localStorage';
import { openBytes, unlocked } from '../vault';
import { auth, db } from './config';
import { readNote } from './firestore';
import { photoID } from './storage';

function check(uid: string, signal: AbortSignal) {
  if (signal.aborted || !navigator.onLine || !unlocked(uid) || auth.currentUser?.uid !== uid)
    throw Error('Verification interrupted');
}

async function read(uid: string, collection: string, id: string, signal: AbortSignal) {
  check(uid, signal);
  const snapshot = await getDocFromServer(doc(db, collection, id));
  check(uid, signal);
  if (!snapshot.exists() || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites ||
      snapshot.get('userId') !== uid) throw Error('Unconfirmed server read');
  return snapshot;
}

// Fetch and decode one picture at a time. Only a verified server copy can
// refresh the local cache. Never discard a good local copy on a failed read.
async function verifyPicture(uid: string, id: string, signal: AbortSignal) {
  if (!id) throw Error('Unknown photo reference');
  const box = (await read(uid, 'noterPictures', id, signal)).get('box');
  const bytes = openBytes('photo:' + id, box);
  const image = new Image();
  const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: 'image/jpeg' }));
  try {
    image.src = url;
    await image.decode();
  } finally {
    URL.revokeObjectURL(url);
  }
  check(uid, signal);
  await (await getDB()).put('pictures', box, id).catch(() => {});
}

function references(note: Note) {
  return [...note.images, ...extractImageUrls(note.content)].map(photoID);
}

// Manual verification always reads the requested version directly.
export async function verifyNote(note: Note, signal: AbortSignal) {
  const remote = readNote(await read(note.userId, 'noterNotes', note.id, signal));
  if (!sameVersion(note, remote)) throw Error('Version changed');
  const ids = new Set(references(remote));
  for (const id of ids) await verifyPicture(note.userId, id, signal);
  check(note.userId, signal);
  return ids.size;
}

// Immutable picture IDs only need one automatic check per session/day.
// The explicit verify button above always bypasses this optimization.
export function photoAudit(uid: string, signal: AbortSignal) {
  const checked = new Map<string, number>();
  return async (notes: Note[]) => {
    const ids = new Set(notes.flatMap(references));
    for (const id of checked.keys()) if (!ids.has(id)) checked.delete(id);
    let failed = false;
    for (const id of ids) {
      const last = checked.get(id);
      if (last !== undefined && performance.now() - last < 86400000) continue;
      check(uid, signal);
      try {
        await verifyPicture(uid, id, signal);
        checked.set(id, performance.now());
      } catch {
        check(uid, signal);
        failed = true;
      }
    }
    return failed;
  };
}
