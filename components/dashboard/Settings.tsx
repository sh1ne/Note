'use client';

import { navigate as router } from '@/lib/navigation';
import { syncNow } from '@/lib/firebase/noteSync';
import { unlocked } from '@/lib/vault';
import { useBook } from './Book';
import { useAuth } from '@/contexts/AuthContext';
import { logOut } from '@/lib/firebase/auth';
import { useTheme } from '@/contexts/ThemeContext';
import {
  getNotebooks,
  getNotes,
  getTabs,
  deleteNotebook,
  updateUserPreferences,
} from '@/lib/firebase/firestore';
import TrashDialog from './TrashDialog';
import { Notebook } from '@/lib/types';
import { useEffect, useRef, useState } from 'react';

import ConfirmDialog from '@/components/common/ConfirmDialog';
import Toast from '@/components/common/Toast';

import BottomNav from '@/components/layout/BottomNav';
import { useTabs } from '@/hooks/useTabs';
import { useTabNavigation } from '@/hooks/useTabNavigation';
import { newNote } from '@/lib/utils/noteHelpers';

import { getSyncQueue } from '@/lib/utils/localStorage';
import WidgetSetup from './WidgetSetup';
import BackupPicker from './BackupPicker';
import { backup } from '@/lib/firebase/storage';
import { completeBackup } from '@/lib/firebase/automaticBackup';

const icons = {
  Notebooks: 'M5 3h13a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5zM9 3v18M3 7h3M3 12h3M3 17h3',
  Appearance: 'M3 18 9 5l6 13M5 14h8M16 10c5-2 5 1 5 4v4m0-4c-8-1-6 7 0 3',
  'Backup': 'M7 18a5 5 0 0 1-.9-9.9A6.2 6.2 0 0 1 18 9a4.5 4.5 0 0 1 0 9M12 12v9m-3-3 3 3 3-3',
  'iPhone widget': 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM7 9h6m-6 5h10',
  Trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
};
function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
function Section({
  title,
  children,
  hint,
}: {
  title: Exclude<keyof typeof icons, 'Trash'>;
  children: React.ReactNode;
  hint?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details name="settings" data-section={title} className="more-item" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>
        <Icon name={title} />
        {title}
        <span>{hint}</span>
      </summary>
      <div className="px-4 pb-4 space-y-3 text-sm">{title === 'iPhone widget' && !open ? null : children}</div>
    </details>
  );
}

export default function MorePage() {
  const { user } = useAuth();
  const { theme, setTheme } = useTheme();
  const notebookSlug = location.pathname.split('/')[1];
  const { notebookId, fresh, history, sync, widget } = useBook();
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);

  const [showDefaultConfirm, setShowDefaultConfirm] = useState<{
    notebookId: string;
    notebookName: string;
  } | null>(null);
  const [showDeleteNotebookConfirm, setShowDeleteNotebookConfirm] = useState<{
    notebookId: string;
    notebookName: string;
  } | null>(null);
  const [showDeletedNotes, setShowDeletedNotes] = useState(false);
  const [showCreateNotebookDialog, setShowCreateNotebookDialog] = useState(false);
  const [showRenameDialog, setShowRenameDialog] = useState<{
    notebookId: string;
    currentName: string;
  } | null>(null);
  const [notebookNameInput, setNotebookNameInput] = useState('');
  const [fontSize, setFontSize] = useState<'small' | 'medium' | 'large'>('medium');
  const { online: isOnline, status } = sync;
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
  // Use tabs for bottom navigation
  const { tabs, activeTabId, getTabById } = useTabs({
    notebookId: notebookId || '',
    defaultTabName: 'More',
  });

  // iOS can resume the installed app in More without forwarding the tap URL.
  // A paired phone may resume Scratch from the menu or widget setup only.
  // Never pull the user out of a note, backup, or an unfinished dialog.
  const resumeScratch = !!widget?.code && widget.available && !widget.busy && !exporting &&
    !showDeletedNotes && !showDefaultConfirm && !showDeleteNotebookConfirm && !showCreateNotebookDialog && !showRenameDialog;
  useEffect(() => {
    if (!resumeScratch || !(navigator as Navigator & { standalone?: boolean }).standalone) return;
    let left = false;
    function resume() {
      if (document.hidden) { left = true; return; }
      if (!left) return;
      left = false;
      if (document.querySelector('dialog[open], .more-item[open]:not([data-section="iPhone widget"])')) return;
      if (location.pathname === '/' + notebookSlug + '/more') router.replace('/' + notebookSlug + '/scratch');
    }
    document.addEventListener('visibilitychange', resume);
    return () => document.removeEventListener('visibilitychange', resume);
  }, [resumeScratch, notebookSlug]);

  const { navigateToTab } = useTabNavigation({
    notebookId: notebookId || '',
    notebookSlug: notebookSlug,
    userId: user?.uid || '',
  });

  useEffect(() => {
    if (!user) return;
    void loadNotebooks();
    const size = localStorage.getItem('fontSize');
    if (size === 'small' || size === 'large' || size === 'medium') setFontSize(size);
  }, [user]);

  const download = useRef<AbortController | null>(null);
  useEffect(() => () => download.current?.abort(), [user?.uid]);

  async function downloadBackup(complete = false) {
    if (!user || exporting) return;
    setExporting(true);
    const controller = new AbortController();
    download.current = controller;
    try {
      const exportDate = new Date().toISOString();
      let body: string;
      if (complete) {
        body = await completeBackup(user.uid, controller.signal);
      } else {
        const books = await getNotebooks(user.uid);
        if (!books.length) throw Error('No notebooks are available.');
        const notebooks = await Promise.all(
          books.map(async (book) => ({
            ...book,
            tabs: navigator.onLine ? await getTabs(book.id) : [],
            notes: await getNotes(book.id, undefined, user.uid),
          })),
        );
        const pending = await getSyncQueue(user.uid);
        body = JSON.stringify(await backup({ userId: user.uid, notebooks, pending, exportDate, version: '1.0' }));
      }
      if (controller.signal.aborted || !unlocked(user.uid)) return;
      const blob = new Blob([body], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'noter-backup-' + exportDate.slice(0, 19).replaceAll(':', '-') + 'Z.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    } catch {
      if (!controller.signal.aborted && unlocked(user.uid))
        setToast({ message: 'Copy not saved. Check your connection and wait for sync.', type: 'error' });
    } finally {
      setExporting(false);
    }
  }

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
    } catch (error) {
      if (unlocked(user.uid)) console.error('Error loading notebooks:', error);
    }
  };

  const handleCreateNotebook = async () => {
    if (!notebookNameInput.trim() || !user || !navigator.onLine) return;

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
      window.dispatchEvent(new Event('noter-books-changed'));
      setShowCreateNotebookDialog(false);
      setNotebookNameInput('');
    } catch (error) {
      console.error('Error creating notebook:', error);
      alert('Failed to create notebook');
    }
  };

  const handleRenameNotebook = async () => {
    if (
      !showRenameDialog ||
      !notebookNameInput.trim() ||
      notebookNameInput.trim() === showRenameDialog.currentName ||
      !user
    )
      return;

    try {
      const { updateNotebook } = await import('@/lib/firebase/firestore');
      await updateNotebook(showRenameDialog.notebookId, { name: notebookNameInput.trim() });
      await loadNotebooks();
      window.dispatchEvent(new Event('noter-books-changed'));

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

      if (
        user &&
        (await getSyncQueue(user.uid)).length &&
        !confirm('Some edits are still on this device. Sign out and sync them next time you sign in?')
      )
        return;
      await logOut();
      router.replace('/login');
    } catch (error) {
      console.error('Error logging out:', error);
      alert('Error logging out. Please try again.');
    }
  };

  return (
    <div className="notebook-page min-h-dvh bg-bg-primary text-text-primary">
      <main className="max-w-xl mx-auto px-5 py-6">
        <header className="flex items-center justify-between mb-6">
          <h1 className="text-3xl font-bold tracking-tight">More</h1>
          {status !== 'Synced: Firebase' && <span className="text-sm text-text-secondary" role="status">{status}</span>}
        </header>
        <div className="more-list">
          <Section title="Notebooks">
            {notebooks.map((book) => (
              <div key={book.id} className="bg-bg-primary rounded-xl px-3 py-2">
                <div>
                  <a
                    href={'/' + book.slug}
                    className="block py-2 font-medium break-words"
                    onClick={(event) => {
                      event.preventDefault();
                      router.push('/' + book.slug);
                    }}
                  >
                    {book.name}
                    {book.isDefault && <span className="ml-2 text-xs text-text-secondary">Default</span>}
                  </a>
                </div>
                <div className="flex flex-wrap gap-x-5">
                  <button
                    className="min-h-10"
                    title="Rename notebook"
                    onClick={() => {
                      setNotebookNameInput(book.name);
                      setShowRenameDialog({ notebookId: book.id, currentName: book.name });
                    }}
                  >
                    Rename
                  </button>
                  {!book.isDefault && (
                    <>
                      <button
                        className="min-h-10"
                        title="Set as default"
                        onClick={() =>
                          setShowDefaultConfirm({ notebookId: book.id, notebookName: book.name })
                        }
                      >
                        Set default
                      </button>
                      <button
                        className="min-h-10 text-red-500"
                        title="Delete notebook"
                        disabled={!isOnline}
                        onClick={() =>
                          setShowDeleteNotebookConfirm({ notebookId: book.id, notebookName: book.name })
                        }
                      >
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
            <button
              className="min-h-11 w-full rounded-xl bg-bg-primary disabled:opacity-50"
              disabled={!isOnline}
              title="Create new notebook"
              onClick={() => {
                setNotebookNameInput('');
                setShowCreateNotebookDialog(true);
              }}
            >
              + New notebook
            </button>
          </Section>
          <Section title="Appearance">
            <div className="flex items-center justify-between">
              Theme
              <div className="flex">
                {(['dark', 'light', 'purple', 'blue'] as const).map((t) => (
                  <button
                    key={t}
                    className="grid place-items-center w-11 h-11"
                    aria-pressed={theme === t}
                    title={t[0].toUpperCase() + t.slice(1)}
                    onClick={() => setTheme(t)}
                  >
                    <span
                      className={
                        'w-6 h-6 rounded-full border border-gray-500 ' +
                        (theme === t ? 'ring-2 ring-offset-2 ring-current ring-offset-transparent' : '')
                      }
                      style={{
                        background: { dark: '#090909', light: '#fff', purple: '#884ce2', blue: '#3473e4' }[t],
                      }}
                    />
                  </button>
                ))}
              </div>
            </div>
            <div
              className="grid grid-cols-3 p-1 gap-1 bg-bg-primary rounded-xl"
              role="group"
              aria-label="Text size"
            >
              {(['small', 'medium', 'large'] as const).map((size) => (
                <button
                  key={size}
                  className={'min-h-10 rounded-lg ' + (size === fontSize ? 'bg-bg-secondary' : '')}
                  aria-pressed={size === fontSize}
                  onClick={() => {
                    setFontSize(size);
                    document.body.setAttribute('data-font-size', size);
                    localStorage.setItem('fontSize', size);
                    if (user)
                      void updateUserPreferences(user.uid, { fontSize: size }).catch(() =>
                        setToast({ message: 'Text size changed on this device only.', type: 'info' }),
                      );
                  }}
                >
                  {size[0].toUpperCase() + size.slice(1)}
                </button>
              ))}
            </div>
          </Section>
          <Section title="Backup" hint={history?.failed ? 'Retry' : ''}>
            {isOnline ? (
              <BackupPicker onRestored={() => {
                void loadNotebooks();
                setToast({message:'Backup restored',type:'success'});
              }} fallback={
                <button className="block min-h-11 underline" onClick={() => downloadBackup()} disabled={exporting}>
                  {exporting ? 'Preparing…' : 'Download available data only'}
                </button>
              }/>
            ) : (
              <>
                <p>Reconnect to restore. Offline copies include only data saved here.</p>
                <button className="min-h-11 underline" onClick={() => downloadBackup()} disabled={exporting}>
                  {exporting ? 'Preparing…' : 'Download Backup'}
                </button>
              </>
            )}
            {isOnline && (
              <button className="min-h-11 underline disabled:opacity-60" onClick={() => downloadBackup(true)} disabled={exporting}>
                {exporting ? 'Preparing…' : 'Save encrypted copy'}
              </button>
            )}
          </Section>
          <Section title="iPhone widget">
            {isOnline ? <WidgetSetup /> : <p>Reconnect to set up your widget.</p>}
          </Section>
          <button
            className="more-trash"
            onClick={() => {
              if (!navigator.onLine) return setToast({ message: 'Connect to open Trash.', type: 'info' });
              setShowDeletedNotes(true);
            }}
          >
            <Icon name="Trash" />
            Trash
          </button>
        </div>
        <div className="mt-4 flex justify-end text-text-secondary text-sm">
          <button className="px-1 min-h-11" onClick={handleLogout}>Sign Out</button>
        </div>
      </main>
      {/* Make Default Confirmation Dialog */}
      <ConfirmDialog
        isOpen={!!showDefaultConfirm}
        title="Set Default Notebook"
        message={`Set "${showDefaultConfirm?.notebookName}" as your default notebook?`}
        onConfirm={async () => {
          if (!showDefaultConfirm || !user) return;
          try {
            const { updateNotebook, getNotebooks, updateUserPreferences } =
              await import('@/lib/firebase/firestore');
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
            window.dispatchEvent(new Event('noter-books-changed'));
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

            if (
              !navigator.onLine ||
              (await getSyncQueue(user.uid)).some((item) => item.data.notebookId === deletedNotebookId)
            ) {
              alert('Connect and finish syncing this notebook before deleting it.');
              return;
            }
            await deleteNotebook(deletedNotebookId, user.uid);

            // If this was the current notebook, redirect to default notebook
            if (deletedNotebookId === notebookId) {
              const remainingNotebooks = await getNotebooks(user.uid);
              const defaultNotebook = remainingNotebooks.find((nb) => nb.isDefault);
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
              window.dispatchEvent(new Event('noter-books-changed'));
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
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-sm">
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
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-bg-secondary rounded-lg p-6 max-w-md w-full mx-4 border border-bg-primary">
            <h3 className="text-lg font-semibold text-text-primary mb-4">Rename Notebook</h3>
            <input
              type="text"
              value={notebookNameInput}
              onChange={(e) => setNotebookNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  notebookNameInput.trim() &&
                  notebookNameInput.trim() !== showRenameDialog.currentName
                ) {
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
                disabled={
                  !notebookNameInput.trim() || notebookNameInput.trim() === showRenameDialog.currentName
                }
                className="px-4 py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Rename
              </button>
            </div>
          </div>
        </div>
      )}

      {showDeletedNotes && user && <TrashDialog notebookId={notebookId} uid={user.uid}
        close={() => setShowDeletedNotes(false)} />}

      {/* Bottom Navigation */}
      {tabs.length > 0 && (
        <BottomNav
          tabs={tabs}
          activeTabId={activeTabId}
          onTabClick={async (tabId: string) => {
            const tab = getTabById(tabId);
            if (!tab) return;
            await navigateToTab(tab);
          }}
          onCreateNote={async () => {
            if (!user || !notebookId) return;
            try {
              await newNote(notebookSlug, notebookId, user.uid);
            } catch {
              setToast({ message: 'Unable to save on this device.', type: 'error' });
            }
          }}
        />
      )}

      <Toast
        message={toast?.message || ''}
        type={toast?.type || 'info'}
        isVisible={!!toast}
        onClose={() => setToast(null)}
      />
    </div>
  );
}
