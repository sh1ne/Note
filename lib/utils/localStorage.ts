import { openDB, DBSchema, IDBPDatabase } from 'idb';
import { Note, Notebook } from '../types';

export interface AuthState {
  id: 'current'; // Always "current" - single auth state record
  userId: string;
  email: string;
  lastVerified: Date;
  token?: string; // Optional Firebase ID token
}

interface NotesDB extends DBSchema {
  notes: {
    key: string;
    value: Note;
    indexes: { 'by-updatedAt': Date };
  };
  syncQueue: {
    key: string;
    value: Pending;
  };
  backups: {
    key: number; // keyPath is 'timestamp', which is a number
    value: { timestamp: number; data: any };
    indexes: { 'by-timestamp': number };
  };
  notebooks: {
    key: string;
    value: Notebook;
    indexes: { 'by-userId': string; 'by-slug': string };
  };
  auth: {
    key: 'current';
    value: AuthState;
  };
}

let db: IDBPDatabase<NotesDB> | null = null;

export const getDB = async (): Promise<IDBPDatabase<NotesDB>> => {
  if (db) return db;
  
  // Always try to open with the highest version we support (5)
  // This prevents issues where cached old code tries to use lower versions
  const TARGET_VERSION = 5;
  
  try {
    db = await openDB<NotesDB>('notes-db', TARGET_VERSION, {
      upgrade(db, oldVersion) {
        console.log(`[IndexedDB] Upgrading from version ${oldVersion} to ${TARGET_VERSION}`);
        
        // Create stores if they don't exist (handles both new DBs and upgrades)
        if (!db.objectStoreNames.contains('notes')) {
          const notesStore = db.createObjectStore('notes', { keyPath: 'id' });
          notesStore.createIndex('by-updatedAt', 'updatedAt');
        }
        
        if (!db.objectStoreNames.contains('syncQueue')) {
          db.createObjectStore('syncQueue', { keyPath: 'noteId' });
        }
        
        if (!db.objectStoreNames.contains('backups')) {
          const backupsStore = db.createObjectStore('backups', { keyPath: 'timestamp' });
          backupsStore.createIndex('by-timestamp', 'timestamp');
        }
        
        if (!db.objectStoreNames.contains('notebooks')) {
          const notebooksStore = db.createObjectStore('notebooks', { keyPath: 'id' });
          notebooksStore.createIndex('by-userId', 'userId');
          notebooksStore.createIndex('by-slug', 'slug');
        }
        
        // Create auth store if it doesn't exist (version 5+)
        if (!db.objectStoreNames.contains('auth')) {
          db.createObjectStore('auth', { keyPath: 'id' });
        }
      },
    });
    console.log(`[IndexedDB] Successfully opened database at version ${TARGET_VERSION}`);
  } catch (error: any) {
    // Handle version errors - database might be at a different version
    if (error?.name === 'VersionError' || error?.message?.includes('version')) {
      console.warn('[IndexedDB] VersionError detected:', error.message);
      console.warn('[IndexedDB] Attempting to resolve version conflict...');
      
      // Reset the db reference
      db = null;
      
      // Try to open with an even higher version to force upgrade
      // This handles cases where the database is at a version higher than we expect
      try {
        const HIGHER_VERSION = TARGET_VERSION + 1;
        db = await openDB<NotesDB>('notes-db', HIGHER_VERSION, {
          upgrade(db, oldVersion) {
            console.log(`[IndexedDB] Upgrading from version ${oldVersion} to ${HIGHER_VERSION}`);
            
            // Ensure all stores exist
            if (!db.objectStoreNames.contains('notes')) {
              const notesStore = db.createObjectStore('notes', { keyPath: 'id' });
              notesStore.createIndex('by-updatedAt', 'updatedAt');
            }
            if (!db.objectStoreNames.contains('syncQueue')) {
              db.createObjectStore('syncQueue', { keyPath: 'noteId' });
            }
            if (!db.objectStoreNames.contains('backups')) {
              const backupsStore = db.createObjectStore('backups', { keyPath: 'timestamp' });
              backupsStore.createIndex('by-timestamp', 'timestamp');
            }
            if (!db.objectStoreNames.contains('notebooks')) {
              const notebooksStore = db.createObjectStore('notebooks', { keyPath: 'id' });
              notebooksStore.createIndex('by-userId', 'userId');
              notebooksStore.createIndex('by-slug', 'slug');
            }
            
            // Create auth store if it doesn't exist (version 5+)
            if (!db.objectStoreNames.contains('auth')) {
              db.createObjectStore('auth', { keyPath: 'id' });
            }
          },
        });
        console.log(`[IndexedDB] Successfully opened database at version ${HIGHER_VERSION}`);
      } catch (retryError: any) {
        console.error('[IndexedDB] Failed to resolve version conflict:', retryError);
        // If we still can't open, log the error but don't throw
        // This allows the app to continue functioning (though IndexedDB features won't work)
        console.error('[IndexedDB] IndexedDB operations will be unavailable. Error:', retryError.message);
        throw new Error(`Failed to open IndexedDB: ${retryError.message}`);
      }
    } else {
      // For non-version errors, throw immediately
      console.error('[IndexedDB] Error opening database:', error);
      throw error;
    }
  }
  
  return db;
};

// A local edit and the work needed to upload it must commit together. Keep the
// original base across keystrokes so a remote edit can be detected on reconnect.
export type Base = Pick<Note, 'content' | 'title'>;
export interface Pending {
  noteId: string;
  data: Partial<Note>;
  timestamp: number;
  changeId?: string;
  base?: Base;
  create?: boolean;
}
export const body = (note: Note): Base => ({ content: note.content, title: note.title });
export const matches = (a: Base | undefined, b: Base) =>
  !!a && a.content === b.content && a.title === b.title;

function pending(note: Note, base?: Base, create = false): Pending {
  return { noteId: note.id, data: note, timestamp: Date.now(), changeId: crypto.randomUUID(), base, create };
}
export async function writeDraft(note: Note, before?: Note) {
  const tx = (await getDB()).transaction(['notes', 'syncQueue'], 'readwrite');
  const queue = tx.objectStore('syncQueue');
  const previous = await queue.get(note.id);
  const entry = pending(note, previous ? previous.base : before && body(before),
    previous ? previous.create ?? note.id.startsWith('temp-') : !before);
  await Promise.all([tx.objectStore('notes').put(note), queue.put(entry), tx.done]);
  window.dispatchEvent(new CustomEvent('note-queued', {detail: note}));
}

// Preserve the previous app's device-only drafts before the first remote read.
export async function preservePreviousVersion(userId: string) {
  const db = await getDB();
  const tx = db.transaction(['notes', 'syncQueue', 'backups'], 'readwrite');
  const backups = tx.objectStore('backups');
  const previous = (await backups.getAll()).some(b => b.data?.migration === 1 && b.data.userId === userId);
  if (!previous) {
    const notes = (await tx.objectStore('notes').getAll()).filter(n => n.userId === userId);
    const owned = new Set(notes.map(n => n.id));
    const edits = (await tx.objectStore('syncQueue').getAll()).filter(item =>
      item.data.userId === userId || (!item.data.userId && owned.has(item.noteId)));
    await backups.add({ timestamp: Date.now(), data: { migration: 1, userId, notes, edits } });
  }
  await tx.done;
}
export async function getAllNotesLocally() {
  return (await getDB()).getAll('notes');
}
export async function isPending(id: string) {
  return !!(await (await getDB()).getKey('syncQueue', id));
}

// Old versions stored only a patch. Recover its owner from the local note.
// Never attribute an orphaned legacy patch to whoever happens to sign in.
export async function getSyncQueue(userId: string) {
  const tx = (await getDB()).transaction(['notes', 'syncQueue'], 'readwrite');
  const store = tx.objectStore('syncQueue');
  const items: (Pending & { data: Note })[] = [];
  for (const entry of await store.getAll()) {
    if (!entry.changeId) {
      const saved = await tx.objectStore('notes').get(entry.noteId);
      if (!saved || saved.userId !== userId || (entry.data.userId && entry.data.userId !== userId)) continue;
      const draft = { ...saved, ...entry.data, id: saved.id, userId, notebookId: saved.notebookId };
      Object.assign(entry, pending(draft, undefined, saved.id.startsWith('temp-')));
      await tx.objectStore('notes').put(draft);
      await store.put(entry);
    }
    if (entry.data.userId === userId) items.push({ ...entry, data: entry.data as Note });
  }
  await tx.done;
  return items;
}

export async function acknowledge(item: Pending, saved: Note, conflict: boolean) {
  const tx = (await getDB()).transaction(['notes', 'syncQueue'], 'readwrite');
  const notes = tx.objectStore('notes');
  const queue = tx.objectStore('syncQueue');
  const current = await queue.get(item.noteId);
  if (!current || current.data.userId !== saved.userId) return;
  if (current.changeId !== item.changeId) {
    // A newer edit arrived during upload. Advance its base, never delete it.
    if (!conflict && (matches(current.base, item.base ?? body(saved)) || (current.create && item.create))) {
      await queue.put({ ...current, base: body(saved), create: false });
    }
    await tx.done;
    return;
  }
  let copy: Note | undefined;
  if (conflict) {
    const token = crypto.randomUUID();
    copy = { ...item.data as Note, id: token, tabId: 'tab-' + token,
      title: item.data.title + ' (conflict copy ' + token.slice(0, 8) + ')',
      createdAt: new Date(), updatedAt: new Date(), deletedAt: null };
    await notes.put(copy);
    await queue.put(pending(copy, undefined, true));
  }
  await notes.put(saved);
  await queue.delete(item.noteId);
  await tx.done;
  if (copy) window.dispatchEvent(new CustomEvent('note-queued', {detail: copy}));
  return { copy };
}

// A network read must never overwrite an unsent local draft. A notebook read
// may also include brand new notes which do not have cloud documents yet.
export async function cacheRemote(remote: Note[], userId: string, notebookId: string, wholeBook: boolean) {
  const tx = (await getDB()).transaction(['notes', 'syncQueue'], 'readwrite');
  const notes = tx.objectStore('notes');
  const queue = tx.objectStore('syncQueue');
  const pendingIds = new Set(await queue.getAllKeys());
  const result = new Map<string, Note>();
  for (const note of remote) {
    if (note.userId !== userId || note.notebookId !== notebookId || pendingIds.has(note.id)) continue;
    const old = await notes.get(note.id);
    if (old && (old.revision || 0) > (note.revision || 0)) result.set(note.id, old);
    else {
      await notes.put(note);
      result.set(note.id, note);
    }
  }
  if (wholeBook) {
    for (const local of await notes.getAll()) {
      if (local.userId !== userId || local.notebookId !== notebookId) continue;
      if (pendingIds.has(local.id)) result.set(local.id, local);
      else if (!result.has(local.id) && !local.deletedAt) {
        // No longer in the server's active set. Hide, but preserve the local bytes.
        await notes.put({...local, deletedAt: new Date()});
      }
    }
  }
  await tx.done;
  return [...result.values()].filter(n => !n.deletedAt);
}

// Backup functions
export const saveBackup = async (data: any) => {
  const database = await getDB();
  const timestamp = Date.now();
  await database.put('backups', { timestamp, data });
  
  // Keep only last 10 backups (delete older ones)
  const allBackups = await database.getAll('backups');
  if (allBackups.length > 10) {
    const sorted = allBackups.filter(b => !b.data?.migration).sort((a, b) => b.timestamp - a.timestamp);
    const toDelete = sorted.slice(10);
    for (const backup of toDelete) {
      // timestamp is the keyPath, so we need to pass it as the key
      await database.delete('backups', backup.timestamp);
    }
  }
};

export const getLatestBackup = async () => {
  const database = await getDB();
  const backups = await database.getAll('backups');
  if (backups.length === 0) return null;
  return backups.sort((a, b) => b.timestamp - a.timestamp)[0];
};

export const getAllBackups = async () => {
  const database = await getDB();
  return await database.getAll('backups');
};

// Notebook storage functions
export const saveNotebookLocally = async (notebook: Notebook) => {
  const database = await getDB();
  await database.put('notebooks', {
    ...notebook,
    updatedAt: new Date(),
  });
};

export const getNotebookLocally = async (notebookId: string): Promise<Notebook | undefined> => {
  const database = await getDB();
  return await database.get('notebooks', notebookId);
};

export const getAllNotebooksLocally = async (): Promise<Notebook[]> => {
  try {
    const database = await getDB();
    return await database.getAll('notebooks');
  } catch (error: any) {
    // If IndexedDB is unavailable (e.g., VersionError), return empty array
    // This allows navigation to continue working even if IndexedDB fails
    console.warn('[IndexedDB] Failed to get all notebooks locally, returning empty array:', error?.message);
    return [];
  }
};

export const getNotebookBySlugLocally = async (userId: string, slug: string): Promise<Notebook | null> => {
  try {
    const database = await getDB();
    const tx = database.transaction('notebooks', 'readonly');
    const index = tx.store.index('by-slug');
    const notebooks = await index.getAll(slug);
    await tx.done;
    
    // Filter by userId and slug (index only filters by slug)
    const matchingNotebook = notebooks.find((nb) => nb.userId === userId && nb.slug === slug);
    return matchingNotebook || null;
  } catch (error: any) {
    // If IndexedDB is unavailable (e.g., VersionError), return null
    // This allows navigation to continue working even if IndexedDB fails
    console.warn('[IndexedDB] Failed to get notebook by slug locally, returning null:', error?.message);
    return null;
  }
};
