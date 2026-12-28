'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { preservePreviousVersion } from '@/lib/utils/localStorage';
import { auth } from '@/lib/firebase/config';
import { getAuthState, saveAuthState, clearAuthState } from '@/lib/utils/authState';

type Identity = { uid: string; email: string | null };
const AuthContext = createContext<{user: Identity | null; loading: boolean}>({ user: null, loading: true });
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Identity | null>(null);
  const [storageError, setStorageError] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let generation = 0;
    const resolve = async (identity: Identity | null) => {
      const ticket = ++generation;
      if (identity) {
        await saveAuthState(identity.uid, identity.email || '');
      } else if (!navigator.onLine) {
        // Offline identity only unlocks this device's cache. Uploads require Firebase.
        const cached = await getAuthState();
        if (cached) identity = { uid: cached.userId, email: cached.email };
      } else {
        await clearAuthState();
      }
      if (identity && ticket === generation) {
        try { await preservePreviousVersion(identity.uid); }
        catch { if (ticket === generation) setStorageError(true); return; }
      }
      if (ticket === generation) {
        setUser(identity);
        setLoading(false);
      }
    };
    const stop = onAuthStateChanged(auth, resolve);
    const reconnect = () => auth.authStateReady().then(() => resolve(auth.currentUser));
    window.addEventListener('online', reconnect);
    if (!navigator.onLine) void resolve(auth.currentUser);
    return () => {
      generation++;
      stop();
      window.removeEventListener('online', reconnect);
    };
  }, []);
  if (storageError) return <div className="p-6" role="alert">
    Could not protect existing drafts. Check free space and browser storage permissions, then reload.
    Keep this site's data intact.
  </div>;
  return <AuthContext.Provider value={{ user, loading }}>{children}</AuthContext.Provider>;
}
