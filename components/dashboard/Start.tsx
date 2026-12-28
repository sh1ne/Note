'use client';

import { useAuth } from '@/contexts/AuthContext';
import { useEffect, useState } from 'react';
import { navigate as router } from '@/lib/navigation';
import { getNotebooks, createNotebook, createTab, createNote } from '@/lib/firebase/firestore';
import { getUserPreferences, updateUserPreferences } from '@/lib/firebase/firestore';
import LoadingSpinner from '@/components/common/LoadingSpinner';
import ErrorMessage from '@/components/common/ErrorMessage';
import { getAllNotebooksLocally } from '@/lib/utils/localStorage';
import { unlocked } from '@/lib/vault';

const STAPLE_NOTES = [
  { name: 'Scratch', icon: '✏️', order: 1 },
  { name: 'Now', icon: '⏰', order: 2 },
  { name: 'Short-Term', icon: '📅', order: 3 },
  { name: 'Long-term', icon: '📆', order: 4 },
];

export default function NotebookPage({ startNow = false }: { startNow?: boolean }) {
  const { user } = useAuth();
  const uid = user?.uid;
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const delay = setTimeout(() => setSlow(true), 3500);
    return () => clearTimeout(delay);
  }, [attempt]);
  useEffect(() => {
    if (!uid) return;
    let live = true;
    const open = (slug: string) => {
      if (live && unlocked(uid)) router.replace('/' + slug + (startNow ? '/now' : '/scratch'));
    };
    async function start(owner: string) {
      // Never create a new book because a cached or slow read was empty.
      const cached = getAllNotebooksLocally()
        .then((books) => books.filter((b) => b.userId === owner))
        .catch(() => []);
      const offline = async () => {
        const books = await cached;
        return (
          books.find((b) => b.isDefault) ??
          books.find((b) => b.id === localStorage.getItem('last-book:' + owner))
        );
      };
      if (!navigator.onLine) {
        const book = await offline();
        if (!book) throw Error('Open this notebook online first.');
        return open(book.slug);
      }
      const remote = Promise.all([getUserPreferences(owner), getNotebooks(owner)]);
      // Prefer the current server default, but don't block a returning device on a slow network.
      const cachedDefault = offline().catch(() => undefined);
      const early = await Promise.race([
        remote,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 400)),
      ]);
      if (!early) {
        const book = await cachedDefault;
        if (book?.isDefault) return open(book.slug);
      }
      const [prefs, books] = early ?? (await remote);
      if (!live || !unlocked(owner)) return;
      const book =
        books.find((b) => b.id === prefs?.currentNotebookId) ?? books.find((b) => b.isDefault) ?? books[0];
      if (book) return open(book.slug);
      if ((await cached).length)
        throw Error('Could not verify your existing notebook. Keep this device’s data and retry.');
      if (live && unlocked(owner)) await createDefaultNotebook(open);
    }
    void start(uid).catch(() => {
      if (live) setError('Could not open your notebook. Check your connection and retry.');
    });
    return () => {
      live = false;
    };
  }, [uid, startNow, attempt]);

  const createDefaultNotebook = async (open: (slug: string) => void) => {
    if (!user) return;

    try {
      setError('');
      // Create default notebook
      const notebookId = await createNotebook({
        userId: user.uid,
        name: 'My Notebook',
        createdAt: new Date(),
        updatedAt: new Date(),
        isDefault: true,
      });

      // Create the 4 staple notes (Scratch, Now, Short-Term, Long-term)
      for (const staple of STAPLE_NOTES) {
        await createNote({
          userId: user.uid,
          notebookId,
          tabId: 'staple', // Special tabId for staple notes
          title: staple.name,
          content: '',
          contentPlain: '',
          images: [],
          createdAt: new Date(),
          updatedAt: new Date(),
          isArchived: false,
          deletedAt: null,
        });

        // Create a "tab" entry for navigation (but it's really a note)
        await createTab({
          notebookId,
          name: staple.name,
          icon: staple.icon,
          order: staple.order,
          isLocked: true,
          isStaple: true,
          createdAt: new Date(),
        });
      }

      // Create "All Notes" and "More" tabs
      await createTab({
        notebookId,
        name: 'All Notes',
        icon: '📋',
        order: 5,
        isLocked: true,
        isStaple: true,
        createdAt: new Date(),
      });

      await createTab({
        notebookId,
        name: 'More',
        icon: '⋯',
        order: 6,
        isLocked: true,
        isStaple: true,
        createdAt: new Date(),
      });

      // Save current notebook preference
      await updateUserPreferences(user.uid, { currentNotebookId: notebookId });

      // Get notebook to get its slug for redirect
      const notebooks = await getNotebooks(user.uid);
      const newNotebook = notebooks.find((nb) => nb.id === notebookId);
      if (newNotebook) {
        open(newNotebook.slug);
      } else {
        // Fallback to ID if slug not found (shouldn't happen)
        router.replace(`/notebook/${notebookId}`);
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to create notebook';
      console.error('Error creating default notebook:', err);
      setError(errorMessage);
    }
  };

  if (error) {
    return (
      <ErrorMessage
        message={error}
        onRetry={() => {
          setError('');
          setSlow(false);
          retry((n) => n + 1);
        }}
      />
    );
  }

  return (
    <LoadingSpinner message={slow ? 'Waiting for Firebase. Check your connection…' : 'Opening notebook…'} />
  );
}
