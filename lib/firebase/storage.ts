import { doc, setDoc, getDocFromServer } from 'firebase/firestore';
import { db, auth } from './config';
import { getDB } from '../utils/localStorage';
import { current, seal, sealBytes, openBytes, unlocked } from '../vault';
import type { Archive } from './restore';
import type { Note } from '../types';
import { extractImageUrls } from '../utils/imageHelpers';

const prefix = 'noter-photo:';
export function photoID(value: string) {
  if (!value.startsWith(prefix)) return '';
  const id = value.slice(prefix.length);
  return /^[a-f0-9-]{36}$/.test(id) ? id : '';
}

// A separate, bounded Firestore document keeps pictures out of the note listener.
// Use a random reference in the editor. Never put a public download URL in the note.
async function compress(file: File) {
  if (
    !/^image\/(png|jpeg|jpg|gif|webp|avif|heic|heif)$/i.test(file.type) ||
    !file.size ||
    file.size > 25000000
  )
    throw Error('Choose a supported photo under 25 MB.');
  const img = new Image();
  const uri = URL.createObjectURL(file);
  try {
    img.src = uri;
    await img.decode();
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    if (!longest || img.naturalWidth * img.naturalHeight > 65000000) throw Error('Photo too large');
    const canvas = document.createElement('canvas');
    for (const edge of [1920, 1440, 1080, 768]) {
      const scale = Math.min(1, edge / longest);
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.82));
      if (blob && blob.size <= 700000) return new Uint8Array(await blob.arrayBuffer());
    }
    throw Error('Photo too large');
  } finally {
    URL.revokeObjectURL(uri);
  }
}

export async function uploadImage(file: File, uid: string, noteId: string) {
  if (!navigator.onLine || !noteId || !unlocked(uid)) throw Error('Connect and unlock Noter first.');
  const photo = await compress(file);
  const id = crypto.randomUUID();
  if (!unlocked(uid) || auth.currentUser?.uid !== uid || !navigator.onLine) throw Error('Locked');
  const box = sealBytes('photo:' + id, photo);
  await setDoc(doc(db, 'noterPictures', id), { userId: uid, box });
  if (!unlocked(uid)) throw Error('Locked');
  await (await getDB()).put('pictures', box, id).catch(() => {});
  return prefix + id;
}

async function pictureBox(id: string) {
  const { uid } = current();
  const cache = await getDB();
  const hit = await cache.get('pictures', id);
  if (hit) return hit;
  if (!navigator.onLine) throw Error('Photo unavailable offline.');
  const snapshot = await getDocFromServer(doc(db, 'noterPictures', id));
  const data = snapshot.data();
  if (!unlocked(uid) || !data || data.userId !== uid) throw Error('Photo unavailable');
  await cache.put('pictures', data.box, id).catch(() => {});
  return data.box as string;
}
export async function pictureURL(id: string) {
  const bytes = openBytes('photo:' + id, await pictureBox(id));
  return URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: 'image/jpeg' }));
}

export async function backup(
  data: Omit<Archive, 'pictures' | 'missing' | 'pending'> & { pending: {data: Note}[]; exportDate: string },
  validate?: (uid: string, archive: Archive) => void,
) {
  const { uid, header } = current();
  const pictures: Record<string, string> = {};
  const missing: string[] = [];
  const ids = new Set(
    [...data.notebooks.flatMap(b => b.notes), ...data.pending.map(entry => entry.data)]
      .flatMap(note => [...note.images, ...extractImageUrls(note.content)].map(photoID).filter(Boolean)),
  );
  for (const id of ids) {
    try {
      pictures[id] = await pictureBox(id);
    } catch {
      missing.push(id);
    }
  }
  if (!unlocked(uid) || uid !== data.userId) throw Error('Locked');
  const archive = { ...data, pictures, missing };
  // Automatic backups and complete downloads must pass the same checks as
  // restore, including decrypting every referenced picture, before sealing.
  if (validate) validate(uid, archive);
  else if (missing.length && !confirm('Some pictures are unavailable. Save a partial backup?'))
    throw Error('Cancelled');
  return { format: 'noter-1', uid, header, box: seal('export', archive) };
}
