'use client';

import { navigate as router } from '@/lib/navigation';
import { syncNow } from '@/lib/firebase/noteSync';
import { unlocked } from '@/lib/vault';
import { useBook } from './Book';
import { useAuth } from '@/contexts/AuthContext';
import { logOut } from '@/lib/firebase/auth';
import { useTheme } from '@/contexts/ThemeContext';
import { getNotebooks, getNotes, getNotebookBySlug, createNote, createTab, deleteNotebook, updateUserPreferences } from '@/lib/firebase/firestore';
import { Notebook, Note } from '@/lib/types';
import { useEffect, useState } from 'react';

import ConfirmDialog from '@/components/common/ConfirmDialog';
import Toast from '@/components/common/Toast';

import BottomNav from '@/components/layout/BottomNav';
import { useTabs } from '@/hooks/useTabs';
import { useTabNavigation } from '@/hooks/useTabNavigation';
import { newNote } from '@/lib/utils/noteHelpers';

function StorageUsageDisplay({ userId }: { userId: string }) {
  const [usage, setUsage] = useState<{ notes: number; estimatedSize: string } | null>(null);

  useEffect(() => {
    if (userId) {
      calculateStorage();
    }
  }, [userId]);

  const calculateStorage = async () => {
    try {
      const { getNotebooks } = await import('@/lib/firebase/firestore');
      const notebooks = await getNotebooks(userId);

      // Get notes from all notebooks
      let totalNotes = 0;
      for (const notebook of notebooks) {
        const notes = await getNotes(notebook.id, undefined, userId);
      // Exclude staple notes and deleted notes from count
      const regularNotes = notes.filter((n) => n && n.tabId !== 'staple' && !n.deletedAt);
        totalNotes += regularNotes.length;
      }

      // Rough estimate: each note ~1-5KB, images are stored separately
      const estimatedBytes = totalNotes * 3000; // 3KB average per note
      const estimatedMB = (estimatedBytes / (1024 * 1024)).toFixed(2);
      setUsage({
        notes: totalNotes,
        estimatedSize: estimatedMB,
      });
    } catch (error) {
      if (unlocked(userId)) console.error('Error calculating storage:', error);
    }
  };

  if (!usage) {
    return (
      <>
        <p className="text-text-secondary text-sm">Calculating...</p>
        <p className="text-xs text-text-secondary mt-2">Estimating storage usage</p>
      </>
    );
  }

  return (
    <>
        <div className="flex justify-between items-center">
        <div className="flex items-center gap-4">
          <span className="text-sm text-text-secondary">Notes:</span>
          <span className="text-sm text-text-primary font-semibold">{usage.notes}</span>
        </div>
        <div className="flex items-center gap-4">
          <span className="text-sm text-text-secondary">Estimated Size:</span>
          <span className="text-sm text-text-primary font-semibold">{usage.estimatedSize} MB</span>
        </div>
      </div>
    </>
  );
}

// Helper function to format relative time
function formatRelativeTime(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSecs = Math.floor(diffMs / 1000);
  const diffMins = Math.floor(diffSecs / 60);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSecs < 10) {
    return 'Just now';
  } else if (diffSecs < 60) {
    return `${diffSecs}s ago`;
  } else if (diffMins < 60) {
    return `${diffMins}m ago`;
  } else if (diffHours < 24) {
    return `${diffHours}h ago`;
  } else if (diffDays < 7) {
    return `${diffDays}d ago`;
  } else {
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  }
}

export default function MorePage() {

  const { user } = useAuth();
  const { theme, setTheme } = useTheme();
  const notebookSlug = location.pathname.split('/')[1];
  const { notebookId } = useBook();
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [notebookNoteCounts, setNotebookNoteCounts] = useState<Record<string, number>>({});
  const [showDefaultConfirm, setShowDefaultConfirm] = useState<{ notebookId: string; notebookName: string } | null>(null);
  const [showDeleteNotebookConfirm, setShowDeleteNotebookConfirm] = useState<{ notebookId: string; notebookName: string } | null>(null);
  const [showDeletedNotes, setShowDeletedNotes] = useState(false);
  const [showCreateNotebookDialog, setShowCreateNotebookDialog] = useState(false);
  const [showRenameDialog, setShowRenameDialog] = useState<{ notebookId: string; currentName: string } | null>(null);
  const [notebookNameInput, setNotebookNameInput] = useState('');
  const [deletedNotes, setDeletedNotes] = useState<Note[]>([]);
  const [fontSize, setFontSize] = useState<'small' | 'medium' | 'large'>('medium');
  const [lastSyncTime, setLastSyncTime] = useState<Date | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStartTime, setSyncStartTime] = useState<Date | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncDuration, setSyncDuration] = useState(0);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isManualSyncing, setIsManualSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [showDeletePermanentConfirm, setShowDeletePermanentConfirm] = useState<{ noteId: string; noteTitle: string } | null>(null);

  // Use tabs for bottom navigation
  const { tabs, activeTabId, setActiveTabId, getTabById } = useTabs({
    notebookId: notebookId || '',
    defaultTabName: 'More'
  });

  const { navigateToTab } = useTabNavigation({
    notebookId: notebookId || '',
    notebookSlug: notebookSlug,
    userId: user?.uid || '',
  });

  // Set "More" tab as active when page loads
  useEffect(() => {
    if (tabs.length > 0 && notebookId) {
      const moreTab = tabs.find(tab => tab.name === 'More');
      if (moreTab) {
        setActiveTabId(moreTab.id);
      }
    }
  }, [tabs, notebookId, setActiveTabId]);



  useEffect(() => {
    if (user) {
      loadNotebooks();
      loadLastSyncTime();
      loadUserPreferences();
    }
  }, [user]);

  const loadUserPreferences = async () => {
    if (!user) return;
    try {
      // CRITICAL: Remove data-font-size from html element if it exists (from old code)
      // This prevents root font-size changes that cause layout scaling
      if (typeof window !== 'undefined') {
        document.documentElement.removeAttribute('data-font-size');
      }

      const { getUserPreferences } = await import('@/lib/firebase/firestore');
      const prefs = await getUserPreferences(user.uid);
      if (prefs?.fontSize && ['small', 'medium', 'large'].includes(prefs.fontSize)) {
        setFontSize(prefs.fontSize);
        // Apply font-size to content areas only, not root to prevent layout scaling
        document.body.setAttribute('data-font-size', prefs.fontSize);
      } else {
        // Fallback to localStorage
    if (typeof window !== 'undefined') {
        const savedFontSize = localStorage.getItem('fontSize') as 'small' | 'medium' | 'large' | null;
        if (savedFontSize && ['small', 'medium', 'large'].includes(savedFontSize)) {
          setFontSize(savedFontSize);
          // Apply font-size to content areas only, not root to prevent layout scaling
          document.body.setAttribute('data-font-size', savedFontSize);
            // Sync to Firestore
            await updateUserPreferences(user.uid, { fontSize: savedFontSize });
          }
        }
      }
    } catch (error) {
      console.error('Error loading user preferences:', error);
      // Fallback to localStorage
      if (typeof window !== 'undefined') {
        const savedFontSize = localStorage.getItem('fontSize') as 'small' | 'medium' | 'large' | null;
        if (savedFontSize && ['small', 'medium', 'large'].includes(savedFontSize)) {
          setFontSize(savedFontSize);
          // Apply font-size to content areas only, not root to prevent layout scaling
          document.body.setAttribute('data-font-size', savedFontSize);
        }
      }
    }
  };

  const loadLastSyncTime = () => {
    if (typeof window !== 'undefined') {
      const lastSync = localStorage.getItem('lastSyncTime:' + user?.uid);
      if (lastSync) {
        setLastSyncTime(new Date(parseInt(lastSync)));
      }
      setIsOnline(navigator.onLine);
    }
  };

  // Monitor online/offline status
  useEffect(() => {
    if (typeof window === 'undefined') return;

    setIsOnline(navigator.onLine);

    const handleOnline = () => {
      setIsOnline(true);
      setSyncError(null);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Check sync queue and listen for sync events
  useEffect(() => {
    if (typeof window === 'undefined' || !user) return;

    const checkSyncQueue = async () => {
      try {
        const { getSyncQueue } = await import('@/lib/utils/localStorage');
        const queue = await getSyncQueue(user.uid);
        setPendingSyncCount(queue.length);
      } catch (error) {
        if (unlocked(user.uid)) console.error('Error checking sync queue:', error);
      }
    };

    const handleSyncStart = () => {
      setIsSyncing(true);
      if (!syncStartTime) {
        setSyncStartTime(new Date());
      }
    };

    const handleSync = () => {
      const now = Date.now();
      localStorage.setItem('lastSyncTime:' + user?.uid, now.toString());
      setLastSyncTime(new Date(now));
      setIsSyncing(false);
      setSyncStartTime(null);
      setSyncError(null); // Clear any errors on successful sync
      // Check queue after a brief delay to allow queue to update
      setTimeout(() => {
        checkSyncQueue();
      }, 100);
    };

    const handleSyncError = (event: Event) => {
      setIsSyncing(false);
      setSyncError(`Failed to sync note. Will retry automatically.`);
    };

    // Listen for custom sync events
    window.addEventListener('note-syncing', handleSyncStart);
    window.addEventListener('note-synced', handleSync);
    window.addEventListener('note-sync-error', handleSyncError);

    // Check sync queue and last sync time periodically
    checkSyncQueue();


    const interval = setInterval(() => {
      checkSyncQueue();
      const lastSync = localStorage.getItem('lastSyncTime:' + user?.uid);
      if (lastSync) {
        setLastSyncTime(new Date(parseInt(lastSync)));
      }
    }, 2000); // Check every 2 seconds

    return () => {
      window.removeEventListener('note-syncing', handleSyncStart);
      window.removeEventListener('note-synced', handleSync);
      window.removeEventListener('note-sync-error', handleSyncError);
      clearInterval(interval);
    };
  }, [notebookId, user]);

  // Update sync duration timer when syncing
  useEffect(() => {
    if (!isSyncing || !syncStartTime) {
      setSyncDuration(0);
      return;
    }

    const timer = setInterval(() => {
      setSyncDuration(Math.floor((Date.now() - syncStartTime.getTime()) / 1000));
    }, 1000);

    return () => clearInterval(timer);
  }, [isSyncing, syncStartTime]);


  const loadNotebooks = async () => {
    if (!user) return;
    try {
      const data = await getNotebooks(user.uid);
      // Sort: default notebook first, then by name
      const sorted = [...data].sort((a, b) => {
        if (a.isDefault && !b.isDefault) return -1;
        if (!a.isDefault && b.isDefault) return 1;
        return a.name.localeCompare(b.name);
      });
      setNotebooks(sorted);

      // Load note counts for each notebook
      const counts: Record<string, number> = {};
      for (const notebook of sorted) {
        try {
          const notes = await getNotes(notebook.id, undefined, user.uid);
          const regularNotes = notes.filter((n) => n && n.tabId !== 'staple' && !n.deletedAt);
          counts[notebook.id] = regularNotes.length;
        } catch (error) {
          if (unlocked(user.uid)) console.error(`Error loading notes for notebook ${notebook.id}:`, error);
          counts[notebook.id] = 0;
        }
      }
      setNotebookNoteCounts(counts);
    } catch (error) {
      if (unlocked(user.uid)) console.error('Error loading notebooks:', error);
    }
  };

  const handleBack = () => {
    router.push(`/${notebookSlug}`);
  };

  const handleCreateNotebook = async () => {
    if (!notebookNameInput.trim() || !user) return;

                  try {
                    const { createNotebook, createTab, createNote } = await import('@/lib/firebase/firestore');
                    const newNotebookId = await createNotebook({
        userId: user.uid,
        name: notebookNameInput.trim(),
                      createdAt: new Date(),
                      updatedAt: new Date(),
                      isDefault: false,
                    });

                    // Create default tabs for new notebook
                    const STAPLE_NOTES = [
                      { name: 'Scratch', icon: '✏️', order: 1 },
                      { name: 'Now', icon: '⏰', order: 2 },
                      { name: 'Short-Term', icon: '📅', order: 3 },
                      { name: 'Long-term', icon: '📆', order: 4 },
                    ];

                    for (const staple of STAPLE_NOTES) {
                      await createNote({
          userId: user.uid,
                        notebookId: newNotebookId,
                        tabId: 'staple',
                        title: staple.name,
                        content: '',
                        contentPlain: '',
                        images: [],
                        createdAt: new Date(),
                        updatedAt: new Date(),
                        isArchived: false,
                        deletedAt: null,
                      });

                      await createTab({
                        notebookId: newNotebookId,
                        name: staple.name,
                        icon: staple.icon,
                        order: staple.order,
                        isLocked: true,
                        isStaple: true,
                        createdAt: new Date(),
                      });
                    }

                    await createTab({
                      notebookId: newNotebookId,
                      name: 'All Notes',
                      icon: '📋',
                      order: 5,
                      isLocked: true,
                      isStaple: true,
                      createdAt: new Date(),
                    });

                    await createTab({
                      notebookId: newNotebookId,
                      name: 'More',
                      icon: '⋯',
                      order: 6,
                      isLocked: true,
                      isStaple: true,
                      createdAt: new Date(),
                    });

                    await loadNotebooks();
      setShowCreateNotebookDialog(false);
      setNotebookNameInput('');
                  } catch (error) {
                    console.error('Error creating notebook:', error);
                    alert('Failed to create notebook');
                  }
  };

  const handleRenameNotebook = async () => {
    if (!showRenameDialog || !notebookNameInput.trim() || notebookNameInput.trim() === showRenameDialog.currentName || !user) return;

    try {
      const { updateNotebook } = await import('@/lib/firebase/firestore');
      await updateNotebook(showRenameDialog.notebookId, { name: notebookNameInput.trim() });
      await loadNotebooks();

      // If this is the current notebook, redirect to new slug
      if (showRenameDialog.notebookId === notebookId) {
        const updatedNotebooks = await getNotebooks(user.uid);
        const updatedNotebook = updatedNotebooks.find(nb => nb.id === showRenameDialog.notebookId);
        if (updatedNotebook) {
          router.push(`/${updatedNotebook.slug}/more`);
        }
      }

      setShowRenameDialog(null);
      setNotebookNameInput('');
    } catch (error) {
      console.error('Error renaming notebook:', error);
      alert('Failed to rename notebook');
    }
  };

  const handleLogout = async () => {
    try {
      if (!navigator.onLine) {
        alert('Connect before signing out so pending edits can sync.');
        return;
      }
      await syncNow();
      const { getSyncQueue } = await import('@/lib/utils/localStorage');
      if (user && (await getSyncQueue(user.uid)).length &&
          !confirm('Some edits are still on this device. Sign out and sync them next time you sign in?')) return;
      await logOut();
      router.replace('/login');
    } catch (error) {
      console.error('Error logging out:', error);
      alert('Error logging out. Please try again.');
    }
  };

  if (!notebookId) {
    return <div className="min-h-screen bg-bg-primary text-text-primary flex items-center justify-center">Loading...</div>;
  }

  return (
    <div className="min-h-screen bg-bg-primary text-text-primary pb-16">
      {/* Header with Back Button */}
      <div className="sticky top-0 bg-bg-primary border-b border-bg-secondary z-10">
        <div className="flex items-center gap-4 p-4">
          <button
            onClick={handleBack}
            className="p-2 text-text-primary hover:text-text-secondary hover:bg-bg-secondary rounded-lg transition-colors"
            title="Back"
            aria-label="Back"
          >
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5M12 19l-7-7 7-7"/>
            </svg>
          </button>
          <h1 className="text-2xl font-bold">More</h1>
        </div>
      </div>

      <div className="container mx-auto p-4 space-y-6">
        {/* Account and Theme Section */}
        <div className="bg-bg-secondary rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-semibold">Account</h2>
            <button className="underline text-sm my-2" onClick={()=>window.dispatchEvent(new Event('noter-lock'))}>Lock now</button>
            <p className="text-xs text-text-secondary mb-3">Locks after five minutes of inactivity.</p>
            <div className="flex items-center gap-2">
              <span className="text-sm text-text-secondary">{user?.email || 'Not logged in'}</span>
              <button
                onClick={handleLogout}
                className="px-3 py-1 text-xs bg-red-600 text-white rounded hover:bg-red-700 transition-colors"
              >
                Sign Out
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-semibold">Theme</h2>
            <div className="flex gap-1">
              {(['dark', 'light', 'purple', 'blue'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTheme(t)}
                  className={`w-8 h-8 rounded border transition-colors ${
                    theme === t
                      ? 'border-white scale-110'
                      : 'border-gray-700 hover:border-gray-600'
                  } ${
                    t === 'dark' ? 'bg-black' :
                    t === 'light' ? 'bg-white' :
                    t === 'purple' ? 'bg-purple-600' :
                    'bg-blue-600'
                  }`}
                  title={t.charAt(0).toUpperCase() + t.slice(1)}
                />
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between mb-3">
            <span className="text-sm text-text-primary">Font Size</span>
            <div className="flex gap-2">
              {(['small', 'medium', 'large'] as const).map((size) => (
                <button
                  key={size}
                  onClick={async () => {
                    setFontSize(size);
                    // CRITICAL: Remove data-font-size from html element if it exists (from old code)
                    // This prevents root font-size changes that cause layout scaling
                    if (typeof window !== 'undefined') {
                      document.documentElement.removeAttribute('data-font-size');
                    }
                    // Apply font size to content areas only, not root to prevent layout scaling
                    document.body.setAttribute('data-font-size', size);
                    localStorage.setItem('fontSize', size);
                    // Save to Firestore
                    if (user) {
                      try {
                        const { updateUserPreferences } = await import('@/lib/firebase/firestore');
                        await updateUserPreferences(user.uid, { fontSize: size });
                      } catch (error) {
                        console.error('Error saving font size to Firestore:', error);
                        // Fallback to localStorage
                        localStorage.setItem('fontSize', size);
                      }
                    } else {
                      localStorage.setItem('fontSize', size);
                    }
                  }}
                  className={`px-2 py-1 text-xs rounded transition-colors ${
                    fontSize === size
                      ? 'bg-blue-600 text-white'
                      : 'bg-bg-primary text-text-secondary hover:bg-bg-primary/80'
                  }`}
                >
                  {size.charAt(0).toUpperCase() + size.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-text-secondary">Version</span>
            <span className="text-sm text-text-secondary">v1.0.0</span>
          </div>
        </div>

        {/* Notebooks */}
        <div className="bg-bg-secondary rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-semibold">Notebooks</h2>
            <button
              onClick={() => {
                setNotebookNameInput('');
                setShowCreateNotebookDialog(true);
              }}
              className="w-8 h-8 flex items-center justify-center bg-green-600 hover:bg-green-700 rounded text-white text-xl transition-colors"
              title="Create new notebook"
            >
              +
            </button>
          </div>
          {notebooks.length === 0 ? (
            <p className="text-text-secondary text-sm">No notebooks yet.</p>
          ) : (
            <div className="space-y-2">
              {notebooks.map((notebook) => (
                <div
                  key={notebook.id}
                  className={`block p-3 rounded transition-colors ${
                    notebook.id === notebookId
                      ? 'bg-blue-900/30 border-2 border-blue-600'
                      : 'bg-bg-secondary hover:bg-bg-secondary/80 border border-transparent'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex-1 min-w-32 break-words">
                      <a
                        onClick={e => { e.preventDefault(); router.push('/' + notebook.slug); }}
                        href={`/${notebook.slug}`}
                        className="block"
                      >
                        <h3 className="font-semibold">
                          {notebook.name}
                          {notebookNoteCounts[notebook.id] !== undefined && (
                            <span className="text-sm text-text-secondary font-normal ml-2">
                              ({notebookNoteCounts[notebook.id]})
                            </span>
                          )}
                        </h3>
                        {notebook.isDefault && (
                          <p className="text-xs text-text-secondary mt-1">Default</p>
                        )}
                      </a>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={(e) => {
                          e.preventDefault();
                          setNotebookNameInput(notebook.name);
                          setShowRenameDialog({ notebookId: notebook.id, currentName: notebook.name });
                        }}
                        className="px-3 py-1 text-xs bg-bg-primary hover:bg-bg-primary/80 rounded text-text-primary transition-colors"
                        title="Rename notebook"
                      >
                        Rename
                      </button>
                    {!notebook.isDefault && (
                      <button
                        onClick={(e) => {
                          e.preventDefault();
                          setShowDefaultConfirm({ notebookId: notebook.id, notebookName: notebook.name });
                        }}
                          className="px-3 py-1 text-xs bg-bg-primary hover:bg-bg-primary/80 rounded text-text-primary transition-colors"
                        title="Set as default"
                      >
                        Make Default
                      </button>
                    )}
                    {notebook.isDefault && (
                        <span className="px-3 py-1 text-xs bg-blue-600 text-white rounded">
                        Default
                      </span>
                    )}
                      {!notebook.isDefault && (
                        <button
                          onClick={(e) => {
                            e.preventDefault();
                            setShowDeleteNotebookConfirm({ notebookId: notebook.id, notebookName: notebook.name });
                          }}
                          className="px-3 py-1 text-xs bg-red-600 hover:bg-red-700 text-white rounded transition-colors"
                          title="Delete notebook"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Storage Usage */}
        <div className="bg-bg-secondary rounded-lg p-4">
          <h2 className="text-lg font-semibold mb-3">
            Storage Usage{' '}
            <span className="text-xs text-text-secondary font-normal">(Note: This is an estimate. Images are stored separately.)</span>
          </h2>
          {user && <StorageUsageDisplay userId={user.uid} />}
        </div>

        {/* Sync Status */}
        <div className="bg-bg-secondary rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-semibold">Sync status</h2>
            {isSyncing && syncStartTime ? (
              <span className="text-xs text-text-secondary">
                Syncing... {syncDuration}s
              </span>
            ) : lastSyncTime ? (
              <span className="text-xs text-text-secondary">
                Last synced: {formatRelativeTime(lastSyncTime)}
              </span>
            ) : (
              <span className="text-xs text-text-secondary">Will sync when you edit notes</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <div className={`w-3 h-3 rounded-full ${
              !isOnline
                ? 'bg-red-500 animate-pulse'
                : isSyncing
                ? 'bg-yellow-500 animate-pulse'
                : pendingSyncCount > 0
                ? 'bg-orange-500 animate-pulse'
                : lastSyncTime
                ? 'bg-green-500'
                : pendingSyncCount === 0
                ? 'bg-gray-500'
                : 'bg-orange-500 animate-pulse'
            }`}></div>
            <p className="text-sm text-text-secondary">
              {!isOnline
                ? 'Offline - saved locally only'
                : isSyncing
                ? 'Syncing...'
                : pendingSyncCount > 0
                ? `${pendingSyncCount} pending`
                : lastSyncTime
                ? 'All changes saved'
                : 'Ready - will sync when you edit notes'}
            </p>
        </div>
          {!isOnline && (
            <div className="mt-2 p-2 bg-red-900/30 border border-red-600 rounded">
              <p className="text-xs text-red-300 font-semibold">⚠️ You're offline</p>
              <p className="text-xs text-red-200 mt-1">
                Your notes are being saved locally and will sync to the cloud when you're back online.
                Keep this site’s data until syncing finishes.
              </p>
            </div>
          )}
          {pendingSyncCount > 0 && !isSyncing && isOnline && (
            <p className="text-xs text-orange-400 mt-2">
              {pendingSyncCount} note{pendingSyncCount !== 1 ? 's' : ''} waiting to sync
            </p>
          )}
          {syncError && isOnline && (
            <p className="text-xs text-red-400 mt-2">
              Sync error: {syncError}
            </p>
          )}

          <div className="flex items-center justify-between mt-3 pt-3 border-t border-bg-primary">
            <p className="text-xs mr-3 text-text-secondary">
              Notes save on this device as you type and sync after a short pause.
              If both devices change a note, look for a conflict copy in All Notes.
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={async () => {
                  setIsManualSyncing(true);
                  setSyncError(null);
                  try { await syncNow(); }
                  finally { setIsManualSyncing(false); }
                }}
                disabled={isManualSyncing || !isOnline}
                className={`px-3 py-1 text-xs rounded transition-colors ${
                  isSyncing || isManualSyncing
                    ? 'bg-gray-700 text-gray-400 cursor-not-allowed'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                {isManualSyncing ? 'Syncing...' : 'Sync Now'}
          </button>
            </div>
          </div>
        </div>

         {/* Encrypted backup */}
        <div className="bg-bg-secondary rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
             <h2 className="text-lg font-semibold">Encrypted backup</h2>
           </div>
           <div className="flex items-center justify-between">
             <p className="text-xs text-text-secondary">
               Encrypted JSON includes current notes, pending edits and available pictures. Offline backups cover this device’s cache. Keep the passphrase separately.
             </p>
            <button
              onClick={async () => {
                 if (!user) return;
                try {
                   const { getNotebooks } = await import('@/lib/firebase/firestore');
                   const { getTabs } = await import('@/lib/firebase/firestore');
                   const { getNotes } = await import('@/lib/firebase/firestore');

                   const notebooks = await getNotebooks(user.uid);
                   const { getSyncQueue } = await import('@/lib/utils/localStorage');

                   const exportData = {
                     version: '1.0',
                     pending: await getSyncQueue(user.uid),
                     exportDate: new Date().toISOString(),
                     userId: user.uid,
                     notebooks: await Promise.all(
                       notebooks.map(async (notebook) => {
                         const tabs = navigator.onLine ? await getTabs(notebook.id) : [];
                         const notes = await getNotes(notebook.id, undefined, user.uid);
                         return {
                           ...notebook,
                           tabs,
                           notes,
                         };
                       })
                     ),
                   };

                   const { backup } = await import('@/lib/firebase/storage');
                   const blob = new Blob([JSON.stringify(await backup(exportData))], { type: 'application/json' });
                   const url = URL.createObjectURL(blob);
                   const a = document.createElement('a');
                   a.href = url;
                   a.download = `noter-backup-${new Date().toISOString().split('T')[0]}.json`;
                   document.body.appendChild(a);
                   a.click();
                   document.body.removeChild(a);
                   setTimeout(()=>URL.revokeObjectURL(url), 30000);
                } catch (error) {
                   console.error('Error exporting data:', error);
                   alert('Failed to export data. Please try again.');
                }
              }}
               className="px-3 py-1 text-xs bg-bg-primary hover:bg-bg-primary/80 text-text-primary rounded transition-colors whitespace-nowrap ml-2"
            >
               Download Backup
            </button>
          </div>
          <a download="Noter-Backup-Reader.html" href="/recover.html" className="inline-block underline text-xs mt-3">Download offline backup reader</a>
        </div>

         {/* Trash/Deleted Notes */}
        <div className="bg-bg-secondary rounded-lg p-4">
          <h2 className="text-lg font-semibold mb-3">Trash</h2>
            <div className="flex items-center justify-between">
            <span className="text-xs text-text-secondary">Notes you moved to Trash</span>
                  <button
              onClick={async () => {
                try {
                  const firestore = await import('@/lib/firebase/firestore');
                  const notes = await firestore.getDeletedNotes(notebookId, user?.uid);
                  setDeletedNotes(notes);
                  setShowDeletedNotes(true);
                } catch (error) {
                  console.error('Error loading deleted notes:', error);
                  alert('Failed to load deleted notes');
                }
                    }}
              className="px-3 py-1 text-xs bg-bg-primary hover:bg-bg-primary/80 text-text-primary rounded transition-colors"
            >
              View Deleted Notes
                  </button>
           </div>
        </div>

        {/* Delete All Notes & Cleanup */}
        <div className="bg-bg-secondary rounded-lg p-4">
          <h2 className="text-lg font-semibold mb-3">Cleanup & Maintenance</h2>
            <div className="flex items-center justify-between">
            <div className="flex-1">
              <p className="text-xs text-text-secondary mb-1">
                Permanently delete this account’s notes and custom tabs from Firestore and this browser. <span className="text-red-400 font-semibold">This cannot be undone!</span>
             </p>
            </div>
              <button
               onClick={async () => {
                 if (!user) return;

                 const { getSyncQueue } = await import('@/lib/utils/localStorage');
                 if (!navigator.onLine || (await getSyncQueue(user.uid)).length) {
                   alert('Finish syncing your notes before using cleanup.');
                   return;
                 }
                 if (!notebooks.length) {
                   alert('Wait for your notebook list to load.');
                   return;
                 }
                 const confirmed = window.confirm('Permanently delete your notes in ALL notebooks, including Trash? This cannot be undone.');
                 if (!confirmed) return;

                 try {
                   // Delete from Firestore
                  const { deleteAllNotesForUser, deleteAllTabsForUser } = await import('@/lib/firebase/firestore');
                   const deletedNotesCount = await deleteAllNotesForUser(user.uid);
                   console.log(`✅ Deleted ${deletedNotesCount} notes from Firestore`);

                   // Delete non-staple tabs (keep staple tabs like Scratch, Now, etc.)
                   const deletedTabsCount = await deleteAllTabsForUser(user.uid, true);
                   console.log(`✅ Deleted ${deletedTabsCount} non-staple tabs from Firestore`);

                   // Recreate staple notes (they were deleted but tabs still exist)
                   console.log('🔄 Recreating staple notes...');
                   const { createNote } = await import('@/lib/firebase/firestore');
                   const stapleNotes = [
                     { name: 'Scratch', icon: '✏️' },
                     { name: 'Now', icon: '⏰' },
                     { name: 'Short-Term', icon: '📅' },
                     { name: 'Long-term', icon: '📆' },
                   ];

                   for (const book of notebooks) for (const staple of stapleNotes) {
                     try {
                       await createNote({
                         userId: user.uid,
                         notebookId: book.id,
                         tabId: 'staple',
                         title: staple.name,
                         content: '',
                         contentPlain: '',
                         images: [],
                         createdAt: new Date(),
                         updatedAt: new Date(),
                         isArchived: false,
                         deletedAt: null,
                       });
                       console.log(`✅ Recreated staple note: ${staple.name}`);
                     } catch (error) {
                       console.error(`Error recreating staple note ${staple.name}:`, error);
                     }
                   }

                   // Clear local storage
                   const { getDB } = await import('@/lib/utils/localStorage');
                   const database = await getDB();

                   const tx = database.transaction(['notes', 'syncQueue'], 'readwrite');
                   for (const note of await tx.objectStore('notes').getAll()) {
                     if (note.userId === user.uid && !(await tx.objectStore('syncQueue').getKey(note.id))) {
                       await tx.objectStore('notes').delete(note.id);
                     }
                   }
                   await tx.done;
                   // Clear lastSyncTime
                   localStorage.removeItem('lastSyncTime:' + user?.uid);

                   alert(`Removed ${deletedNotesCount} notes and ${deletedTabsCount} custom tabs.`);
                   // Refresh the page
                   window.location.reload();
                 } catch (error) {
                   console.error('Error deleting all notes:', error);
                   alert('Error deleting notes. Check console for details.');
                 }
               }}
              className="px-3 py-1 text-xs bg-red-600 hover:bg-red-700 text-white rounded transition-colors whitespace-nowrap font-bold"
              title="Delete all notes and cleanup tabs"
             >
               Delete All Notes
                  </button>
          </div>
        </div>

      </div>

      {/* Make Default Confirmation Dialog */}
      <ConfirmDialog
        isOpen={!!showDefaultConfirm}
        title="Set Default Notebook"
        message={`Set "${showDefaultConfirm?.notebookName}" as your default notebook?`}
        onConfirm={async () => {
          if (!showDefaultConfirm || !user) return;
          try {
            const { updateNotebook, getNotebooks, updateUserPreferences } = await import('@/lib/firebase/firestore');
            // Remove default from all notebooks
            const allNotebooks = await getNotebooks(user.uid);
            for (const nb of allNotebooks) {
              if (nb.isDefault) {
                await updateNotebook(nb.id, { isDefault: false });
              }
            }
            // Set this notebook as default
            await updateNotebook(showDefaultConfirm.notebookId, { isDefault: true });
            await updateUserPreferences(user.uid, { currentNotebookId: showDefaultConfirm.notebookId });
            await loadNotebooks();
            setShowDefaultConfirm(null);
          } catch (error) {
            console.error('Error setting default notebook:', error);
            alert('Failed to set default notebook');
            setShowDefaultConfirm(null);
          }
        }}
        onCancel={() => setShowDefaultConfirm(null)}
        confirmText="Set Default"
        cancelText="Cancel"
      />

      <ConfirmDialog
        isOpen={!!showDeleteNotebookConfirm}
        title="Delete Notebook"
        message={`Are you sure you want to delete "${showDeleteNotebookConfirm?.notebookName}"? This will permanently delete the notebook and all its notes. This action cannot be undone.`}
        onConfirm={async () => {
          if (!showDeleteNotebookConfirm || !user) return;
          try {
            const deletedNotebookId = showDeleteNotebookConfirm.notebookId;

            const { getSyncQueue } = await import('@/lib/utils/localStorage');
            if (!navigator.onLine || (await getSyncQueue(user.uid)).some(item => item.data.notebookId === deletedNotebookId)) {
              alert('Connect and finish syncing this notebook before deleting it.');
              return;
            }
            await deleteNotebook(deletedNotebookId, user.uid);

            // If this was the current notebook, redirect to default notebook
            if (deletedNotebookId === notebookId) {
              const remainingNotebooks = await getNotebooks(user.uid);
              const defaultNotebook = remainingNotebooks.find(nb => nb.isDefault);
              if (defaultNotebook) {
                router.push(`/${defaultNotebook.slug}`);
              } else if (remainingNotebooks.length > 0) {
                router.push(`/${remainingNotebooks[0].slug}`);
              } else {
                router.push('/notebook');
              }
            } else {
              // Just reload the notebooks list
              await loadNotebooks();
            }

            setShowDeleteNotebookConfirm(null);
          } catch (error) {
            console.error('Error deleting notebook:', error);
            alert('Failed to delete notebook');
            setShowDeleteNotebookConfirm(null);
          }
        }}
        onCancel={() => setShowDeleteNotebookConfirm(null)}
        confirmText="Delete"
        cancelText="Cancel"
      />

      {/* Create Notebook Dialog */}
      {showCreateNotebookDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-bg-secondary rounded-lg p-6 max-w-md w-full mx-4 border border-bg-primary">
            <h3 className="text-lg font-semibold text-text-primary mb-4">Create New Notebook</h3>
            <input
              type="text"
              value={notebookNameInput}
              onChange={(e) => setNotebookNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && notebookNameInput.trim()) {
                  handleCreateNotebook();
                } else if (e.key === 'Escape') {
                  setShowCreateNotebookDialog(false);
                  setNotebookNameInput('');
                }
              }}
              placeholder="Enter notebook name"
              className="w-full px-4 py-2 bg-bg-primary border border-text-secondary rounded text-text-primary focus:outline-none focus:border-text-primary mb-4"
              autoFocus
            />
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => {
                  setShowCreateNotebookDialog(false);
                  setNotebookNameInput('');
                }}
                className="px-4 py-2 text-sm bg-bg-primary hover:bg-bg-primary/80 text-text-primary rounded transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateNotebook}
                disabled={!notebookNameInput.trim()}
                className="px-4 py-2 text-sm bg-green-600 hover:bg-green-700 text-white rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename Notebook Dialog */}
      {showRenameDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-bg-secondary rounded-lg p-6 max-w-md w-full mx-4 border border-bg-primary">
            <h3 className="text-lg font-semibold text-text-primary mb-4">Rename Notebook</h3>
            <input
              type="text"
              value={notebookNameInput}
              onChange={(e) => setNotebookNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && notebookNameInput.trim() && notebookNameInput.trim() !== showRenameDialog.currentName) {
                  handleRenameNotebook();
                } else if (e.key === 'Escape') {
                  setShowRenameDialog(null);
                  setNotebookNameInput('');
                }
              }}
              placeholder="Enter notebook name"
              className="w-full px-4 py-2 bg-bg-primary border border-text-secondary rounded text-text-primary focus:outline-none focus:border-text-primary mb-4"
              autoFocus
            />
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => {
                  setShowRenameDialog(null);
                  setNotebookNameInput('');
                }}
                className="px-4 py-2 text-sm bg-bg-primary hover:bg-bg-primary/80 text-text-primary rounded transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleRenameNotebook}
                disabled={!notebookNameInput.trim() || notebookNameInput.trim() === showRenameDialog.currentName}
                className="px-4 py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Rename
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deleted Notes Dialog */}
      {showDeletedNotes && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-bg-secondary rounded-lg p-6 max-w-2xl w-full mx-4 border border-bg-secondary max-h-[80vh] overflow-hidden flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-text-primary">Deleted Notes ({deletedNotes.length})</h3>
              <button
                onClick={() => {
                  setShowDeletedNotes(false);
                  setDeletedNotes([]);
                }}
                className="text-text-secondary hover:text-text-primary"
              >
                ✕
              </button>
            </div>
            <div className="overflow-y-auto flex-1">
              {deletedNotes.length === 0 ? (
                <p className="text-text-secondary text-center py-8">No deleted notes found</p>
              ) : (
                <div className="space-y-2">
                  {deletedNotes.map((note) => (
                    <div
                      key={note.id}
                      className="p-3 bg-bg-primary rounded border border-bg-secondary"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1">
                          <h4 className="font-semibold text-text-primary">{note.title || 'Untitled'}</h4>
                          <p className="text-xs text-text-secondary mt-1">
                            Deleted: {note.deletedAt?.toLocaleDateString()} {note.deletedAt?.toLocaleTimeString()}
                          </p>
                          {note.contentPlain && (
                            <p className="text-xs text-text-secondary mt-1 line-clamp-2">
                              {note.contentPlain.substring(0, 100)}...
                            </p>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <button
                            onClick={async () => {
                              try {
                                const { restoreNote } = await import('@/lib/firebase/firestore');
                                await restoreNote(note.id);
                                // Remove from list
                                setDeletedNotes(deletedNotes.filter(n => n.id !== note.id));
                                setToast({ message: 'Note restored successfully!', type: 'success' });
                                setTimeout(() => setToast(null), 3000);
                              } catch (error) {
                                console.error('Error restoring note:', error);
                                setToast({ message: 'Failed to restore note. Please try again.', type: 'error' });
                                setTimeout(() => setToast(null), 3000);
                              }
                            }}
                            className="px-3 py-1 text-xs bg-green-600 hover:bg-green-700 text-white rounded transition-colors whitespace-nowrap"
                            title="Restore note"
                          >
                            Restore
                          </button>
                          <button
                            onClick={() => {
                              setShowDeletePermanentConfirm({ noteId: note.id, noteTitle: note.title || 'Untitled' });
                            }}
                            className="px-3 py-1 text-xs bg-red-600 hover:bg-red-700 text-white rounded transition-colors whitespace-nowrap"
                            title="Permanently delete"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Navigation */}
      {tabs.length > 0 && (
        <BottomNav
          tabs={tabs}
          activeTabId={activeTabId}
          onTabClick={async (tabId: string) => {
            const tab = getTabById(tabId);
            if (!tab) return;
            setActiveTabId(tabId);
            await navigateToTab(tab);
          }}
          onCreateNote={async () => {
            if (!user || !notebookId) return;
            try { await newNote(notebookSlug, notebookId, user.uid); }
            catch { setToast({ message: 'Unable to save on this device.', type: 'error' }); }
          }}
        />
      )}

      {/* Permanent Delete Confirmation */}
      <ConfirmDialog
        isOpen={!!showDeletePermanentConfirm}
        title="Permanently Delete Note"
        message={`Are you sure you want to permanently delete "${showDeletePermanentConfirm?.noteTitle}"? This cannot be undone.`}
        onConfirm={async () => {
          if (!showDeletePermanentConfirm) return;
          try {
            const { permanentlyDeleteNote } = await import('@/lib/firebase/firestore');
            await permanentlyDeleteNote(showDeletePermanentConfirm.noteId);
            // Remove from list
            setDeletedNotes(deletedNotes.filter(n => n.id !== showDeletePermanentConfirm.noteId));
            setToast({ message: 'Note permanently deleted.', type: 'success' });
            setTimeout(() => setToast(null), 3000);
            setShowDeletePermanentConfirm(null);
          } catch (error) {
            console.error('Error permanently deleting note:', error);
            setToast({ message: 'Failed to delete note. Please try again.', type: 'error' });
            setTimeout(() => setToast(null), 3000);
            setShowDeletePermanentConfirm(null);
          }
        }}
        onCancel={() => setShowDeletePermanentConfirm(null)}
        confirmText="Delete Permanently"
        cancelText="Cancel"
      />

      <Toast
        message={toast?.message || ''}
        type={toast?.type || 'info'}
        isVisible={!!toast}
        onClose={() => setToast(null)}
      />
    </div>
  );
}
