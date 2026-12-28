import { useEffect } from 'react';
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
    run();
    const interval = setInterval(run, 30000);
    window.addEventListener('online', run);
    window.addEventListener('focus', run);
    window.addEventListener('note-queued', schedule);
    document.addEventListener('visibilitychange', run);
    return () => {
      clearInterval(interval);
      clearTimeout(timer);
      window.removeEventListener('online', run);
      window.removeEventListener('focus', run);
      window.removeEventListener('note-queued', schedule);
      document.removeEventListener('visibilitychange', run);
    };
  }, [user?.uid]);
}
