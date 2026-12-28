import {
  collection, QueryDocumentSnapshot,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import { db } from './config';
import { Notebook, Tab, Note, UserPreferences } from '../types';
import { createSlug, ensureUniqueSlug } from '../utils/slug';
import { extractImageUrls } from '../utils/imageHelpers';

// Retry helper for Firestore operations
// NOTE: This is kept separate from lib/utils/retry.ts because Firestore requires special handling:
// - Only retries on 'unavailable' or 'offline' errors (network issues)
// - Immediately throws other errors (permissions, validation, etc.) without retrying
// - Uses simple linear backoff instead of exponential (sufficient for network retries)
// The general retry utility in lib/utils/retry.ts handles all retryable errors with exponential backoff,
// which is not appropriate for Firestore operations that should fail fast on non-network errors.
const retryFirestoreOperation = async <T>(
  operation: () => Promise<T>,
  maxRetries = 3,
  delay = 1000
): Promise<T> => {
  let lastError: Error | null = null;
  
  for (let i = 0; i < maxRetries; i++) {
    try {
      // Don't call enableNetwork here - it's handled in config.ts to prevent duplicate calls
      return await operation();
    } catch (error: any) {
      lastError = error;
      // If it's an offline error, wait and retry
      if (error?.code === 'unavailable' || error?.message?.includes('offline')) {
        if (i < maxRetries - 1) {
          await new Promise(resolve => setTimeout(resolve, delay * (i + 1)));
          continue;
        }
      }
      // For other errors, throw immediately
      throw error;
    }
  }
  
  throw lastError || new Error('Operation failed after retries');
};

// Notebooks
export const createNotebook = async (notebook: Omit<Notebook, 'id' | 'slug'> & { name: string; userId: string }) => {
  if (typeof window === 'undefined') {
    throw new Error('Firestore can only be used in browser');
  }
  
  // Generate unique slug
  const baseSlug = createSlug(notebook.name);
  const existingNotebooks = await getNotebooks(notebook.userId);
  const existingSlugs = existingNotebooks.map(nb => nb.slug || '');
  const uniqueSlug = ensureUniqueSlug(baseSlug, existingSlugs);
  
  const notebookRef = doc(collection(db, 'notebooks'));
  const notebookData = {
    ...notebook,
    slug: uniqueSlug,
    id: notebookRef.id,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
  await setDoc(notebookRef, notebookData);
  
  // Cache the new notebook
  const newNotebook: Notebook = {
    id: notebookRef.id,
    ...notebook,
    slug: uniqueSlug,
    createdAt: notebookData.createdAt.toDate(),
    updatedAt: notebookData.updatedAt.toDate(),
  } as Notebook;
  
  try {
    const { saveNotebookLocally } = await import('../utils/localStorage');
    await saveNotebookLocally(newNotebook);
  } catch (cacheError) {
    console.error('Error caching new notebook:', cacheError);
    // Don't fail the operation if caching fails
  }
  
  return notebookRef.id;
};

export const getNotebooks = async (userId: string): Promise<Notebook[]> => {
  const isOffline = typeof window !== 'undefined' && !navigator.onLine;
  
  // If offline, try local cache first
  if (isOffline) {
    try {
      const { getAllNotebooksLocally } = await import('../utils/localStorage');
      const cachedNotebooks = await getAllNotebooksLocally();
      const userNotebooks = cachedNotebooks.filter((nb) => nb.userId === userId);
      if (userNotebooks.length > 0) {
        return userNotebooks.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      }
    } catch (cacheError) {
      console.error('Error loading notebooks from cache:', cacheError);
    }
    // If not found in cache and offline, return empty array
    return [];
  }
  
  // Online: query Firestore
  return retryFirestoreOperation(async () => {
  const q = query(
    collection(db, 'notebooks'),
    where('userId', '==', userId)
  );
  const snapshot = await getDocs(q);
  const notebooks: Notebook[] = [];
  const batch = writeBatch(db);
  let needsUpdate = false;
  
  for (const docSnapshot of snapshot.docs) {
    const data = docSnapshot.data();
    // Ensure slug exists (for backwards compatibility with existing notebooks)
    let slug = data.slug;
    if (!slug) {
      slug = createSlug(data.name || 'notebook');
      // Ensure uniqueness
      const existingSlugs = notebooks.map(nb => nb.slug || '');
      slug = ensureUniqueSlug(slug, existingSlugs);
      // Update in Firestore
      batch.update(docSnapshot.ref, { slug });
      needsUpdate = true;
    }
    
    notebooks.push({
      id: docSnapshot.id,
      ...data,
      slug,
      createdAt: data.createdAt.toDate(),
      updatedAt: data.updatedAt.toDate(),
    } as Notebook);
  }
  
  // Persist slugs if any were missing (non-blocking)
  // Don't block the app from loading if this fails
  if (needsUpdate) {
    batch.commit().catch((err) => {
      console.error('Failed to persist slugs to Firestore:', err);
      // Log but don't throw - notebooks are already in memory with slugs
    });
  }
  
    // Cache all notebooks for offline access
    try {
      const { saveNotebookLocally } = await import('../utils/localStorage');
      for (const notebook of notebooks) {
        await saveNotebookLocally(notebook);
      }
    } catch (cacheError) {
      console.error('Error caching notebooks:', cacheError);
      // Don't fail the operation if caching fails
  }
  
  // Sort by createdAt client-side to avoid needing an index
  return notebooks.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  });
};

export const updateNotebook = async (
  notebookId: string,
  updates: Partial<Notebook>
) => {
  const notebookRef = doc(db, 'notebooks', notebookId);
  
  // If name is being updated, regenerate slug
  if (updates.name) {
    const currentNotebook = await getDoc(notebookRef);
    if (currentNotebook.exists()) {
      const currentData = currentNotebook.data() as Notebook;
      const baseSlug = createSlug(updates.name);
      const existingNotebooks = await getNotebooks(currentData.userId);
      const existingSlugs = existingNotebooks
        .filter(nb => nb.id !== notebookId)
        .map(nb => nb.slug || '');
      const uniqueSlug = ensureUniqueSlug(baseSlug, existingSlugs);
      updates.slug = uniqueSlug;
    }
  }
  
  await updateDoc(notebookRef, {
    ...updates,
    updatedAt: Timestamp.now(),
  });
  
  // Update cache
  try {
    const { getNotebookLocally, saveNotebookLocally } = await import('../utils/localStorage');
    const cachedNotebook = await getNotebookLocally(notebookId);
    if (cachedNotebook) {
      const updatedNotebook: Notebook = {
        ...cachedNotebook,
        ...updates,
        updatedAt: new Date(),
      };
      await saveNotebookLocally(updatedNotebook);
    } else {
      // If not in cache, try to get from Firestore and cache it
      const notebookDoc = await getDoc(notebookRef);
      if (notebookDoc.exists()) {
        const data = notebookDoc.data();
        const notebook: Notebook = {
          id: notebookDoc.id,
          ...data,
          createdAt: data.createdAt.toDate(),
          updatedAt: data.updatedAt.toDate(),
        } as Notebook;
        await saveNotebookLocally(notebook);
      }
    }
  } catch (cacheError) {
    console.error('Error updating notebook cache:', cacheError);
    // Don't fail the operation if caching fails
  }
};

// Get notebook by slug
export const getNotebookBySlug = async (userId: string, slug: string): Promise<Notebook | null> => {
  const isOffline = typeof window !== 'undefined' && !navigator.onLine;
  
  // If offline, try local cache first
  if (isOffline) {
    try {
      const { getNotebookBySlugLocally } = await import('../utils/localStorage');
      const cachedNotebook = await getNotebookBySlugLocally(userId, slug);
      if (cachedNotebook) {
        return cachedNotebook;
      }
    } catch (cacheError) {
      console.error('Error loading notebook from cache:', cacheError);
    }
    // If not found in cache and offline, return null
    return null;
  }
  
  // Online: query Firestore
  try {
  const q = query(
    collection(db, 'notebooks'),
    where('userId', '==', userId),
    where('slug', '==', slug)
  );
  const snapshot = await getDocs(q);
    if (snapshot.empty) {
      // Not found in Firestore, try cache as fallback
      try {
        const { getNotebookBySlugLocally } = await import('../utils/localStorage');
        return await getNotebookBySlugLocally(userId, slug);
      } catch (cacheError) {
        console.error('Error loading notebook from cache fallback:', cacheError);
      }
      return null;
    }
  
  const doc = snapshot.docs[0];
    const notebook = {
    id: doc.id,
    ...doc.data(),
    createdAt: doc.data().createdAt.toDate(),
    updatedAt: doc.data().updatedAt.toDate(),
  } as Notebook;
    
    // Cache the notebook for offline access
    try {
      const { saveNotebookLocally } = await import('../utils/localStorage');
      await saveNotebookLocally(notebook);
    } catch (cacheError) {
      console.error('Error caching notebook:', cacheError);
      // Don't fail the operation if caching fails
    }
    
    return notebook;
  } catch (error) {
    console.error('Error loading notebook from Firestore:', error);
    // If Firestore fails, try cache as fallback
    try {
      const { getNotebookBySlugLocally } = await import('../utils/localStorage');
      return await getNotebookBySlugLocally(userId, slug);
    } catch (cacheError) {
      console.error('Error loading notebook from cache fallback:', cacheError);
    }
    return null;
  }
};

/**
 * Delete all notes for a specific notebook
 */
export const deleteAllNotesForNotebook = async (notebookId: string, userId?: string): Promise<number> => {
  const constraints = [
    where('notebookId', '==', notebookId)
  ];
  
  if (userId) {
    constraints.push(where('userId', '==', userId));
  }
  
  const q = query(collection(db, 'notes'), ...constraints);
  const snapshot = await getDocs(q);
  
  let deletedCount = 0;
  for (const noteDoc of snapshot.docs) {
    try {
      await deleteDoc(doc(db, 'notes', noteDoc.id));
      deletedCount++;
    } catch (error) {
      console.error(`Error deleting note ${noteDoc.id}:`, error);
    }
  }
  
  return deletedCount;
};

/**
 * Delete all tabs for a notebook (including staple tabs)
 */
export const deleteAllTabsForNotebookIncludingStaple = async (notebookId: string): Promise<number> => {
  const tabsRef = collection(db, 'tabs');
  const q = query(tabsRef, where('notebookId', '==', notebookId));
  const snapshot = await getDocs(q);
  
  let deletedCount = 0;
  for (const tabDoc of snapshot.docs) {
    try {
      await deleteDoc(doc(db, 'tabs', tabDoc.id));
      deletedCount++;
    } catch (error) {
      console.error(`Error deleting tab ${tabDoc.id}:`, error);
    }
  }
  
  return deletedCount;
};

export const deleteNotebook = async (notebookId: string, userId?: string) => {
  // First, delete all notes for this notebook
  const deletedNotesCount = await deleteAllNotesForNotebook(notebookId, userId);
  console.log(`Deleted ${deletedNotesCount} notes for notebook ${notebookId}`);
  
  // Then, delete all tabs for this notebook (including staple tabs)
  const deletedTabsCount = await deleteAllTabsForNotebookIncludingStaple(notebookId);
  console.log(`Deleted ${deletedTabsCount} tabs for notebook ${notebookId}`);
  
  // Finally, delete the notebook itself
  await deleteDoc(doc(db, 'notebooks', notebookId));
};

// Tabs
export const createTab = async (tab: Omit<Tab, 'id'>) => {
  const tabRef = doc(collection(db, 'tabs'));
  const tabData = {
    ...tab,
    id: tabRef.id,
    createdAt: Timestamp.now(),
  };
  await setDoc(tabRef, tabData);
  return tabRef.id;
};

export const getTabs = async (notebookId: string): Promise<Tab[]> => {
  const q = query(
    collection(db, 'tabs'),
    where('notebookId', '==', notebookId)
  );
  const snapshot = await getDocs(q);
  const tabs = snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
    createdAt: doc.data().createdAt.toDate(),
  })) as Tab[];
  
  // Sort by order client-side to avoid needing an index
  return tabs.sort((a, b) => a.order - b.order);
};

export const updateTab = async (tabId: string, updates: Partial<Tab>) => {
  const tabRef = doc(db, 'tabs', tabId);
  await updateDoc(tabRef, updates);
};

export const deleteTab = async (tabId: string) => {
  await deleteDoc(doc(db, 'tabs', tabId));
};

// Notes
export const createNote = async (note: Omit<Note, 'id'>) => {
  const noteRef = doc(collection(db, 'notes'));
  const noteData = {
    ...note,
    id: noteRef.id,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
    deletedAt: null,
  };
  await setDoc(noteRef, noteData);
  return noteRef.id;
};

export function readNote(snapshot: QueryDocumentSnapshot): Note {
  const data = snapshot.data();
  return {
    ...data, id: snapshot.id, content: data.content || '', contentPlain: data.contentPlain || '',
    images: data.images?.length ? data.images : extractImageUrls(data.content),
    createdAt: data.createdAt.toDate(), updatedAt: data.updatedAt.toDate(),
    deletedAt: data.deletedAt?.toDate() || null,
  } as Note;
}

export async function getNotes(notebookId: string, tabId: string | undefined, userId: string): Promise<Note[]> {
  const { getAllNotesLocally, cacheRemote } = await import('../utils/localStorage');
  let notes: Note[];
  if (!navigator.onLine) {
    notes = (await getAllNotesLocally()).filter(n => n.userId === userId && n.notebookId === notebookId && !n.deletedAt);
  } else {
    const q = query(collection(db, 'notes'), where('notebookId', '==', notebookId),
      where('userId', '==', userId), where('deletedAt', '==', null));
    const snapshot = await getDocs(q);
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
      notes = (await getAllNotesLocally()).filter(n => n.userId === userId && n.notebookId === notebookId && !n.deletedAt);
    } else notes = await cacheRemote(snapshot.docs.map(readNote), userId, notebookId, true);
  }
  return notes.filter(n => !tabId || n.tabId === tabId).sort((a,b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

export const deleteNote = async (noteId: string) => {
  const { isPending, getDB } = await import('../utils/localStorage');
  if (!navigator.onLine || await isPending(noteId)) throw Error('Sync this note before deleting it.');
  const noteRef = doc(db, 'notes', noteId);
  await updateDoc(noteRef, {
    deletedAt: Timestamp.now(),
  });
  const database = await getDB();
  const tx = database.transaction(['notes','syncQueue'], 'readwrite');
  if (!(await tx.objectStore('syncQueue').getKey(noteId))) await tx.objectStore('notes').delete(noteId);
  await tx.done;
};

export const restoreNote = async (noteId: string) => {
  const noteRef = doc(db, 'notes', noteId);
  await updateDoc(noteRef, {
    deletedAt: null,
    updatedAt: Timestamp.now(),
  });
};

export const permanentlyDeleteNote = async (noteId: string) => {
  await deleteDoc(doc(db, 'notes', noteId));
};

/**
 * Delete ALL notes for a user (use with caution!)
 */
export const deleteAllNotesForUser = async (userId: string): Promise<number> => {
  const notesRef = collection(db, 'notes');
  const q = query(notesRef, where('userId', '==', userId));
  const snapshot = await getDocs(q);
  
  let deletedCount = 0;
  for (const noteDoc of snapshot.docs) {
    try {
      await deleteDoc(doc(db, 'notes', noteDoc.id));
      deletedCount++;
    } catch (error) {
      console.error(`Error deleting note ${noteDoc.id}:`, error);
    }
  }
  
  return deletedCount;
};

/**
 * Delete ALL tabs for a notebook (use with caution!)
 * This will delete all tabs except staple tabs (Scratch, Now, etc.)
 */
export const deleteAllTabsForNotebook = async (notebookId: string, keepStapleTabs: boolean = true): Promise<number> => {
  const tabsRef = collection(db, 'tabs');
  const q = query(tabsRef, where('notebookId', '==', notebookId));
  const snapshot = await getDocs(q);
  
  let deletedCount = 0;
  for (const tabDoc of snapshot.docs) {
    const tabData = tabDoc.data();
    // Skip staple tabs if keepStapleTabs is true
    if (keepStapleTabs && tabData.isStaple) {
      continue;
    }
    
    try {
      await deleteDoc(doc(db, 'tabs', tabDoc.id));
      deletedCount++;
    } catch (error) {
      console.error(`Error deleting tab ${tabDoc.id}:`, error);
    }
  }
  
  return deletedCount;
};

/**
 * Delete ALL tabs for a user across all notebooks (use with caution!)
 */
export const deleteAllTabsForUser = async (userId: string, keepStapleTabs: boolean = true): Promise<number> => {
  // Get all notebooks for user
  const notebooks = await getNotebooks(userId);
  let totalDeleted = 0;
  
  for (const notebook of notebooks) {
    const deleted = await deleteAllTabsForNotebook(notebook.id, keepStapleTabs);
    totalDeleted += deleted;
  }
  
  return totalDeleted;
};

export const getDeletedNotes = async (
  notebookId: string,
  userId?: string
): Promise<Note[]> => {
  // Firestore doesn't support != null queries directly
  // So we query all notes and filter client-side
  const constraints = [
    where('notebookId', '==', notebookId)
  ];
  
  if (userId) {
    constraints.push(where('userId', '==', userId));
  }
  
  const q = query(collection(db, 'notes'), ...constraints);
  const snapshot = await getDocs(q);
  const allNotes = snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
    createdAt: doc.data().createdAt.toDate(),
    updatedAt: doc.data().updatedAt.toDate(),
    deletedAt: doc.data().deletedAt?.toDate() || null,
  })) as Note[];
  
  // Filter for deleted notes (deletedAt is not null)
  const deletedNotes = allNotes.filter((n) => n.deletedAt !== null);
  
  // Sort client-side by deletion date (most recent first)
  return deletedNotes.sort((a, b) => {
    const aTime = a.deletedAt?.getTime() || 0;
    const bTime = b.deletedAt?.getTime() || 0;
    return bTime - aTime;
  });
};

// User Preferences
export const getUserPreferences = async (
  userId: string
): Promise<UserPreferences | null> => {
  if (!navigator.onLine) return null;
  const prefRef = doc(db, 'userPreferences', userId);
  const snapshot = await getDoc(prefRef);
  if (snapshot.exists()) {
    return snapshot.data() as UserPreferences;
  }
  return null;
};

export const updateUserPreferences = async (
  userId: string,
  updates: Partial<UserPreferences>
) => {
  const prefRef = doc(db, 'userPreferences', userId);
  await setDoc(prefRef, updates, { merge: true });
};

