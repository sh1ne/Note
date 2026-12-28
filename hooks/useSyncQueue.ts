import { useEffect } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase/config';
import { useAuth } from '@/contexts/AuthContext';
import { syncNow } from '@/lib/firebase/noteSync';

export function useSyncQueue() {
  const { user } = useAuth();
  useEffect(() => {
    if (!user) return;
    let timer: ReturnType<typeof setTimeout>;
    const run = () => { if (navigator.onLine) void syncNow(); };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(run, 750);
    };
    // A restored local identity can arrive before Firebase finishes restoring
    // its credentials. The UID is the same, so a React dependency alone misses it.
    const unsubscribe = onAuthStateChanged(auth, account => {
      if (account?.uid === user.uid) run();
    });
    let retries: ReturnType<typeof setTimeout>[] = [];
    const reconnect = () => {
      retries.forEach(clearTimeout);
      run();
      retries = [1200, 4000, 10000].map(delay => setTimeout(run, delay));
    };
    const interval = setInterval(run, 30000);
    window.addEventListener('online', reconnect);
    window.addEventListener('focus', run);
    window.addEventListener('note-queued', schedule);
    document.addEventListener('visibilitychange', run);
    return () => {
      clearInterval(interval);
      clearTimeout(timer);
      unsubscribe();
      retries.forEach(clearTimeout);
      window.removeEventListener('online', reconnect);
      window.removeEventListener('focus', run);
      window.removeEventListener('note-queued', schedule);
      document.removeEventListener('visibilitychange', run);
    };
  }, [user?.uid]);
}
