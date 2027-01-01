// Raw keys stay in memory. Only an explicitly trusted device can keep a wrapped copy.
import { gcm } from '@noble/ciphers/aes.js';
import type { Note } from './types';

const utf8 = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
export type Header = { version: 1; salt: string; check: string };
let session: { uid: string; key: Uint8Array; header: Header } | undefined;

export function lock() {
  session?.key.fill(0);
  session = undefined;
}
export function unlocked(uid: string) {
  return !!session && session.uid === uid;
}
export function current() {
  if (!session) throw Error('Unlock Noter first.');
  return session;
}
export function as64(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 16384)
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(binary);
}
export function bytes64(value: string) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}
function sealWith(key: Uint8Array, label: string, bytes: Uint8Array) {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  return as64(nonce) + '.' + as64(gcm(key, nonce, utf8.encode(label)).encrypt(bytes));
}
function openWith(key: Uint8Array, label: string, box: string) {
  const parts = box.split('.');
  if (parts.length !== 2 || parts[0].length !== 16) throw Error('Invalid record');
  return gcm(key, bytes64(parts[0]), utf8.encode(label)).decrypt(bytes64(parts[1]));
}
export async function prepare(uid: string, passphrase: string, header?: Header) {
  if (header && (header.version !== 1 || bytes64(header.salt).length !== 32))
    throw Error('Unsupported version');
  const salt = header?.salt ?? as64(crypto.getRandomValues(new Uint8Array(32)));
  const input = await crypto.subtle.importKey('raw', utf8.encode(passphrase), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const key = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: bytes64(salt),
        iterations: 600000,
      },
      input,
      256,
    ),
  );
  if (header) return checkedSession(uid, header, key);
  const label = 'noter:v1:' + uid + ':check';
  const record: Header = { version: 1, salt, check: sealWith(key, label, utf8.encode('Noter')) };
  return { uid, key, header: record };
}
export function checkedSession(uid: string, header: Header, key: Uint8Array) {
  try {
    const label = 'noter:v1:' + uid + ':check';
    if (decoder.decode(openWith(key, label, header.check)) !== 'Noter') throw Error('Locked');
    return { uid, key, header };
  } catch (error) {
    key.fill(0);
    throw error;
  }
}
export function activate(next: Awaited<ReturnType<typeof prepare>>) {
  lock();
  session = next;
}
export function sealBytes(label: string, bytes: Uint8Array) {
  const { uid, key } = current();
  return sealWith(key, 'noter:v1:' + uid + ':' + label, bytes);
}
export function openBytes(label: string, box: string) {
  const { uid, key } = current();
  return openWith(key, 'noter:v1:' + uid + ':' + label, box);
}
export const seal = (label: string, data: unknown) => sealBytes(label, utf8.encode(JSON.stringify(data)));
export const unseal = <T>(label: string, box: string): T =>
  JSON.parse(decoder.decode(openBytes(label, box)));

type Fields = Pick<Note, 'title' | 'content' | 'contentPlain' | 'images'>;
export type SealedNote = Omit<Note, keyof Fields> & { box: string };
export function sealNote(note: Note): SealedNote {
  if (!unlocked(note.userId)) throw Error('Locked');
  const { title, content, contentPlain, images, ...meta } = note;
  return { ...meta, box: seal('note:' + note.id, { title, content, contentPlain, images }) };
}
export function openNote(record: SealedNote): Note {
  if (!unlocked(record.userId)) throw Error('Locked');
  const { box, ...meta } = record;
  const { title, content, contentPlain, images } = unseal<Fields>('note:' + record.id, box);
  return { ...meta, title, content, contentPlain, images };
}
