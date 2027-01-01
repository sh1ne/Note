import {
  collection, QueryDocumentSnapshot,
  doc,
  getDoc,
  getDocs, getDocsFromServer,
  setDoc, writeBatch,
  updateDoc,
  deleteDoc,
  query,
  where,
  Timestamp,
} from 'firebase/firestore';
import { db } from './config';
import { builtInTabs, stapleNames, Notebook, Tab, Note, UserPreferences } from '../types';
import { openNote, sealNote, seal, unseal, type SealedNote } from '../vault';

async function retryFirestoreOperation<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (err) {
      const error = err as { code?: string; message?: string };
      if (attempt >= 3 || (error?.code !== 'unavailable' && !error?.message?.includes('offline'))) throw err;
      await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
    }
  }
}

export async function createNotebook(userId: string, name: string, isDefault = false) {
  const ref = doc(collection(db, 'noterBooks'));
  const now = new Date();
  const book: Notebook = {
    userId, name, isDefault, id: ref.id,
    slug: isDefault ? 'my-notebook' : 'book-' + crypto.randomUUID(),
    createdAt: now, updatedAt: now,
  };
  const batch = writeBatch(db);
  for (const [index, { name: label, icon }] of builtInTabs.entries()) {
    const tab = doc(collection(db, 'noterTabs'));
    batch.set(tab, {
      id: tab.id, notebookId: ref.id, name: label, icon, order: index + 1,
      isLocked: true, isStaple: true, createdAt: now,
    });
    if (!stapleNames.includes(label)) continue;
    const note = doc(collection(db, 'noterNotes'));
    batch.set(note, sealNote({
      id: note.id, notebookId: ref.id, userId, tabId: 'staple', title: label,
      content: '', contentPlain: '', images: [], createdAt: now, updatedAt: now,
      isArchived: false, deletedAt: null,
    }));
  }
  if (isDefault) batch.set(doc(db, 'noterPrefs', userId), { currentNotebookId: ref.id }, { merge: true });
  // The rules check the existing parent. Commit all its children together.
  await setDoc(ref, { ...book, name: seal('book:' + ref.id, name) });
  await batch.commit();
  try {
    const { saveNotebookLocally } = await import('../utils/localStorage');
    await saveNotebookLocally(book);
  } catch { /* The server copy can refill the cache. */ }
  return book;
}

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
    collection(db, 'noterBooks'),
    where('userId', '==', userId)
  );
  const snapshot = await getDocsFromServer(q);
  const notebooks: Notebook[] = [];
  for (const docSnapshot of snapshot.docs) {
    const data = docSnapshot.data();
    const slug = data.slug;
    data.name = unseal<string>('book:'+docSnapshot.id,data.name);
    notebooks.push({
      id: docSnapshot.id,
      ...data,
      slug,
      createdAt: data.createdAt.toDate(),
      updatedAt: data.updatedAt.toDate(),
    } as Notebook);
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
  const notebookRef = doc(db, 'noterBooks', notebookId);
  
  await updateDoc(notebookRef, {
    ...updates,
    ...(updates.name ? {name:seal('book:'+notebookId,updates.name)} : {}),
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
          name: unseal<string>('book:'+notebookDoc.id,data.name),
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
    collection(db, 'noterBooks'),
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
    name: unseal<string>('book:'+doc.id,doc.data().name),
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
  
  const q = query(collection(db, 'noterNotes'), ...constraints);
  const snapshot = await getDocs(q);
  
  let deletedCount = 0;
  for (const noteDoc of snapshot.docs) {
    try {
      await deleteDoc(doc(db, 'noterNotes', noteDoc.id));
      deletedCount++;
    } catch (error) {
      throw error;
    }
  }
  
  return deletedCount;
};

/**
 * Delete all tabs for a notebook (including staple tabs)
 */
export const deleteAllTabsForNotebookIncludingStaple = async (notebookId: string): Promise<number> => {
  const tabsRef = collection(db, 'noterTabs');
  const q = query(tabsRef, where('notebookId', '==', notebookId));
  const snapshot = await getDocs(q);
  
  let deletedCount = 0;
  for (const tabDoc of snapshot.docs) {
    try {
      await deleteDoc(doc(db, 'noterTabs', tabDoc.id));
      deletedCount++;
    } catch (error) {
      throw error;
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
  await deleteDoc(doc(db, 'noterBooks', notebookId));
  const { getDB } = await import('../utils/localStorage');
  await (await getDB()).delete('notebooks',notebookId);
};

// Tabs
export const getTabs = async (notebookId: string): Promise<Tab[]> => {
  const q = query(
    collection(db, 'noterTabs'),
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

export function readNote(snapshot: QueryDocumentSnapshot): Note {
  const data = snapshot.data();
  return openNote({
    ...data, id: snapshot.id, createdAt: data.createdAt.toDate(),
    updatedAt: data.updatedAt.toDate(), deletedAt: data.deletedAt?.toDate() || null,
  } as SealedNote);
}

export async function getNotes(notebookId: string, tabId: string | undefined, userId: string): Promise<Note[]> {
  const { getAllNotesLocally, cacheRemote } = await import('../utils/localStorage');
  let notes: Note[];
  if (!navigator.onLine) {
    notes = (await getAllNotesLocally()).filter(n => n.userId === userId && n.notebookId === notebookId && !n.deletedAt);
  } else {
    const q = query(collection(db, 'noterNotes'), where('notebookId', '==', notebookId),
      where('userId', '==', userId), where('deletedAt', '==', null));
    const snapshot = await getDocs(q);
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
      notes = (await getAllNotesLocally()).filter(n => n.userId === userId && n.notebookId === notebookId && !n.deletedAt);
    } else notes = await cacheRemote(snapshot.docs.map(readNote), userId, notebookId, true);
  }
  return notes.filter(n => !tabId || n.tabId === tabId).sort((a,b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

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
  
  const q = query(collection(db, 'noterNotes'), ...constraints);
  const snapshot = await getDocsFromServer(q);
  const allNotes = snapshot.docs.map(readNote);
  // Filter for deleted notes (deletedAt is not null)
  const deletedNotes = allNotes.filter((n) => n.deletedAt !== null && n.tabId !== 'staple');
  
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
  const prefRef = doc(db, 'noterPrefs', userId);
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
  const prefRef = doc(db, 'noterPrefs', userId);
  await setDoc(prefRef, updates, { merge: true });
};

