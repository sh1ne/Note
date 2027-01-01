import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { auth } from './config';
import { lock } from '../vault';
import { forgetDevice } from '../trustedDevice';

export async function signIn(email: string, password: string) {
  const result = await signInWithEmailAndPassword(auth, email.trim(), password);
  // A fresh password sign-in never inherits trust from a previous session.
  await forgetDevice(result.user.uid).catch(() => {});
  return result;
}
export async function logOut() {
  const uid = auth.currentUser?.uid;
  lock();
  if (uid) await forgetDevice(uid).catch(() => {});
  await signOut(auth);
}
