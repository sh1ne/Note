import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { auth } from './config';
import { lock } from '../vault';

export async function signIn(email: string, password: string) {
  return signInWithEmailAndPassword(auth, email.trim(), password);
}
export async function logOut() {
  lock();
  await signOut(auth);
}
