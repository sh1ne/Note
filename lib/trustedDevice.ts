import { openDB } from 'idb';
import { bytes64, type Header } from './vault';

// Only this origin and browser profile can use the non-exportable wrapping
// key. Access to an unlocked device or same-origin code is access to notes.
const flag = (uid: string) => 'noter:trusted:' + uid;
const database = () => openDB('noter-device', 1, {
  upgrade(db) { db.createObjectStore('devices'); },
});
const context = (uid: string, header: Header) => new TextEncoder().encode(
  JSON.stringify(['noter-device-v1', location.origin, uid, header.salt, header.check]),
);

export async function forgetDevice(uid: string) {
  localStorage.removeItem(flag(uid));
  const db = await database();
  try { await db.delete('devices', uid); } finally { db.close(); }
}

export async function trustDevice(uid: string, header: Header, key: Uint8Array) {
  const device = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: context(uid, header) }, device, Uint8Array.from(key),
  );
  const id = crypto.randomUUID();
  const db = await database();
  try {
    await db.put('devices', { id, device, iv, box }, uid);
    localStorage.setItem(flag(uid), id);
  } finally { db.close(); }
  // Some browsers can write a CryptoKey but cannot use it after a round trip.
  const check = await deviceKey(uid, header);
  if (!check) {
    await forgetDevice(uid);
    throw Error('Device storage unavailable');
  }
  check.fill(0);
}

// Read only the wrapped record in parallel with the online owner checks.
export async function readDevice(uid: string) {
  try {
    const id = localStorage.getItem(flag(uid));
    if (!id) return;
    const db = await database();
    const item = await db.get('devices', uid).finally(() => db.close());
    if (!item || item.id !== id || item.device.extractable !== false) return;
    return { id, item };
  } catch { return; }
}

export async function deviceKey(uid: string, header: Header, stored = readDevice(uid)) {
  try {
    const record = await stored;
    if (!record || header.version !== 1 || bytes64(header.salt).length !== 32) return;
    const { id, item } = record;
    const key = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: item.iv, additionalData: context(uid, header) }, item.device, item.box,
    );
    if (key.byteLength === 32 && localStorage.getItem(flag(uid)) === id) return new Uint8Array(key);
  } catch { /* A missing or unreadable record always requires the passphrase. */ }
}
