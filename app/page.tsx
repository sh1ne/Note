'use client';

import { useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useRoute, navigate, useScratchLaunch } from '@/lib/navigation';
import Book from '@/components/dashboard/Book';
import Start from '@/components/dashboard/Start';
import Notebook from '@/components/dashboard/Notebook';
import Editor from '@/components/dashboard/Editor';
import Settings from '@/components/dashboard/Settings';
import LoadingSpinner from '@/components/common/LoadingSpinner';

// The same client shell handles bookmarked URLs and offline launches at any URL.
export default function Home() {
  const { user, loading } = useAuth();
  const route = useRoute();
  useScratchLaunch(user?.uid);
  useEffect(() => {
    if (!loading && !user && navigator.onLine) {
      const target = location.pathname + location.search;
      location.replace('/login?returnTo=' + encodeURIComponent(target));
    }
  }, [loading, user]);
  if (loading || !route) return <LoadingSpinner message="Opening notes…" />;
  if (!user) return <p className="p-6">Connect to the internet and sign in to open your notes.</p>;
  const [book, note] = route.pathname.split('/').filter(Boolean);
  const key = user.uid + ':' + route.pathname;
  if (route.pathname === '/base/scratch') return <Start key={key} />;
  if (route.pathname === '/base/now') return <Start key={key} startNow />;
  if (!book || book === 'notebook') return <Start key={key} />;
  return <Book key={user.uid + ':' + book} slug={book} uid={user.uid}>
    {note === 'more' ? <Settings key={key} /> :
     note ? <Editor key={key + route.search} /> : <Notebook key={key} />}
  </Book>;
}
