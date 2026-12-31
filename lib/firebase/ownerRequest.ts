import { unlocked } from '../vault';
import { auth } from './config';

export async function sha(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Only the two same-origin owner APIs receive a Firebase token. The widget
// itself uses an unrelated, read-only credential.
export async function ownerRequest(
  uid: string, path: `/api/backup${string}` | '/api/widget', signal: AbortSignal,
  { method = 'GET', body, revision, keepalive }: { method?: string; body?: string; revision?: string; keepalive?: boolean } = {},
) {
  const user = auth.currentUser;
  if (user?.uid !== uid || !unlocked(uid)) throw Error('Locked');
  const token = await user.getIdToken();
  if (!unlocked(uid) || auth.currentUser !== user || signal.aborted) throw Error('Locked');
  return fetch(path, {
    method, body, keepalive, cache: 'no-store', credentials: 'omit', redirect: 'error', mode: 'same-origin',
    // Avoid a null Origin on WebKit without sending the note URL.
    referrerPolicy: 'strict-origin',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(revision ? { 'X-Noter-Revision': revision } : {}),
    },
    signal: typeof AbortSignal.any === 'function'
      ? AbortSignal.any([signal, AbortSignal.timeout(90000)]) : signal,
  });
}
