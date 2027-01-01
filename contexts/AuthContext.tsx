'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase/config';
import { lock, unlocked } from '@/lib/vault';
import Unlock from '@/components/common/Unlock';

type Identity = { uid: string; email: string | null };
const AuthContext = createContext<{ user: Identity | null; loading: boolean }>({
  user: null,
  loading: true,
});
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Identity | null>();
  const [isOpen, setOpen] = useState(false);
  const [trusted, setTrusted] = useState(false);
  const complete = useCallback((remember: boolean) => {
    setTrusted(remember);
    setOpen(true);
  }, []);
  useEffect(
    () =>
      onAuthStateChanged(auth, (identity) => {
        if (!identity || !unlocked(identity.uid)) {
          lock();
          setOpen(false);
        }
        setUser(identity);
      }),
    [],
  );
  useEffect(() => {
    if (!isOpen || !user) return;
    let last = Date.now();
    const close = () => {
      lock();
      setOpen(false);
    };
    const check = () => {
      if (!trusted && Date.now() - last >= 300000) close();
    };
    const active = () => {
      check();
      last = Date.now();
    };
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('noter-lock') : null;
    if (channel) channel.onmessage = close;
    const manual = () => {
      channel?.postMessage('lock');
      close();
    };
    const events = trusted ? [] : ['keydown', 'pointerdown', 'input', 'scroll', 'touchstart'];
    events.forEach((name) => window.addEventListener(name, active, true));
    window.addEventListener('noter-lock', manual);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    const interval = trusted ? undefined : setInterval(check, 5000);
    return () => {
      clearInterval(interval);
      events.forEach((name) => window.removeEventListener(name, active, true));
      window.removeEventListener('noter-lock', manual);
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', check);
      channel?.close();
    };
  }, [isOpen, user, trusted]);
  if (user && !isOpen && location.pathname !== '/login' && location.pathname !== '/signup')
    return <Unlock key={user.uid} uid={user.uid} complete={complete} />;
  return (
    <AuthContext.Provider value={{ user: isOpen ? (user ?? null) : null, loading: user === undefined }}>
      {children}
    </AuthContext.Provider>
  );
}
