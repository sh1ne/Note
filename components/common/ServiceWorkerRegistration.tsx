'use client';

import { useEffect } from 'react';

export default function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    const register = () => {
      if (!navigator.onLine) return;
      navigator.serviceWorker.register('/sw.js?v=' + process.env.NEXT_PUBLIC_SHELL_VERSION, {
        scope: '/', updateViaCache: 'none',
      }).catch(() => console.warn('Offline launch is not available yet.'));
    };
    register();
    window.addEventListener('online', register);
    return () => window.removeEventListener('online', register);
  }, []);
  return null;
}
