'use client';

import { useEffect, useState, useRef } from 'react';
import { navigate as router } from '@/lib/navigation';
import { useAuth } from '@/contexts/AuthContext';
import SyncStatus from '@/components/common/SyncStatus';
import { Note } from '@/lib/types';
import { useBook } from './Book';
import RichTextEditor from '@/components/editor/RichTextEditor';
import BottomNav from '@/components/layout/BottomNav';
import LoadingSpinner from '@/components/common/LoadingSpinner';
import Toast from '@/components/common/Toast';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { useNote } from '@/hooks/useNote';
import { useTabs } from '@/hooks/useTabs';
import { useTabNavigation } from '@/hooks/useTabNavigation';
import { findNoteTab, newNote, notePath } from '@/lib/utils/noteHelpers';
import { createSlug } from '@/lib/utils/slug';

// Search must never add formatting to the document or remove real highlights.
function clearAllHighlights(_editor: any) {
  CSS.highlights?.delete('note-match');
}
function highlightSearchResults(editor: any, query: string) {
  clearAllHighlights(editor);
  if (!query || !editor) return;
  const matches: Range[] = [];
  const nodes = document.createTreeWalker(editor.view.dom, NodeFilter.SHOW_TEXT);
  const needle = query.toLowerCase();
  while (nodes.nextNode()) {
    const text = nodes.currentNode.textContent?.toLowerCase() || '';
    for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) {
      const range = document.createRange();
      range.setStart(nodes.currentNode, i);
      range.setEnd(nodes.currentNode, i + needle.length);
      matches.push(range);
    }
  }
  if (CSS.highlights) CSS.highlights.set('note-match', new Highlight(...matches));

}

export default function EditorPage() {
  const { notes, fresh } = useBook();
  const [, book, slug] = location.pathname.split('/');
  const id = new URLSearchParams(location.search).get('id');
  const selected = useRef<string | null>(id);
  const match = selected.current ? notes.find(n => n.id === selected.current) :
    notes.find(n => createSlug(n.title) === slug && n.tabId === 'staple') ||
    notes.find(n => createSlug(n.title) === slug);
  if (!match) {
    if (!fresh && navigator.onLine) return <LoadingSpinner message="Opening note…" />;
    return <div className="p-5">Note unavailable. <button className="underline"
      onClick={() => router.replace('/' + book + '?view=all-notes')}>Open All Notes</button></div>;
  }
  selected.current = match.id;
  return <Editor key={match.id} initialNote={match} notebookSlug={book} />;
}

function Editor({ initialNote, notebookSlug }: {initialNote: Note; notebookSlug: string}) {
  const { user } = useAuth();
  const { notebookId, fresh, moveToTrash } = useBook();
  const { note, status, setEditor, saveNote, handleContentChange, handleTitleChange, retry } = useNote(initialNote, fresh);
  const content = note.content;
  const plainText = note.contentPlain;
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState(note.title);
  const [editor, setEditorState] = useState<any>(null);
  const [showFind, setShowFind] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [uploads, setUploads] = useState(0);
  async function addPhoto(file: File, size = 'auto') {
    if (!user || !editor || editor.isDestroyed) return;
    setUploads(n => n + 1);
    try {
      const { uploadImage } = await import('@/lib/firebase/storage');
      const src = await uploadImage(file, user.uid, initialNote.id);
      if (editor.isDestroyed) return;
      const attrs = size === 'auto' ? { src } : { src, width: size };
      if (!editor.chain().focus(undefined, {scrollIntoView: false}).setImage(attrs).run())
        throw Error('Could not insert photo.');
      await saveNote();
    } catch {
      setToast({ message: 'Could not add the photo. Connect and try a JPEG or PNG under 25 MB.', type: 'error' });
    } finally {
      setUploads(n => n - 1);
    }
  }
  const findRef = useRef<HTMLInputElement>(null);
  function closePanels() {
    clearAllHighlights(null);
    setFindQuery('');
    setShowFind(false);
    setShowShareMenu(false);
  }
  useEffect(() => {
    const refresh = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    return () => {
      clearAllHighlights(null);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
    };
  }, []);
  useEffect(() => {
    if (!isEditingTitle) setTitleValue(note.title);
  }, [note.title, isEditingTitle]);

  useEffect(() => {
    if (!showShareMenu && !showFind) return;
    if (showFind) findRef.current?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closePanels();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [showShareMenu, showFind]);

  const { tabs: storedTabs } = useTabs({ notebookId });
  const tabs = note.tabId === 'staple' ? storedTabs : [...storedTabs, {
    id: 'entry:' + note.id, name: note.title, notebookId, icon: '📄', isLocked: false, isStaple: false,
    order: 0, createdAt: note.createdAt,
  }];
  const activeTabId = findNoteTab(note, tabs)?.id || '';
  const { navigateToTab } = useTabNavigation({ notebookId, notebookSlug, userId: user?.uid || '' });

  const handleTitleChangeWithUpdate = async (value: string) => {
    const title = value.trim() || 'Note';
    if (title === note.title || note.tabId === 'staple') return;
    const originalPath = location.href;
    if (await handleTitleChange(title) && await saveNote() && location.href === originalPath) {
      router.replace(notePath(notebookSlug, { ...note, title }));
    }
  };

  function canLeave() {
    if (!uploads) return true;
    setToast({message: 'Wait for the photo to finish saving.', type: 'info'});
    return false;
  }
  const handleTabClick = async (id: string) => {
    if (!canLeave()) return;
    const origin = location.href;
    const tab = tabs.find(t => t.id === id);
    if (tab && tab.id !== activeTabId && await saveNote() && location.href === origin) navigateToTab(tab);
  };
  const handleCreateNote = async () => {
    if (!canLeave() || !user || !await saveNote()) return;
    try { await newNote(notebookSlug, notebookId, user.uid); }
    catch { setToast({message: 'Could not save a new note on this device.', type: 'error'}); }
  };
  const handleBack = async () => { if (canLeave() && await saveNote()) router.back(); };

  const handleDelete = () => {
    if (!note || !canLeave()) return;
    setShowDeleteConfirm(true);
  };

  const handleDeleteConfirm = async () => {
    if (!note) return;
    setIsDeleting(true);
    setShowDeleteConfirm(false);
    const originalPath = location.href;
    if (await moveToTrash([note]) && location.href === originalPath)
      router.replace('/' + notebookSlug + '?view=all-notes');
    else setIsDeleting(false);
  };

  if (isDeleting) return <LoadingSpinner message="Moving to Trash…" />;

  const feedback = status === 'Not saved' ? status :
    isEditingTitle && titleValue !== note.title ? 'Editing title' :
    status === 'Saving' ? 'Saving…' :
    uploads > 0 ? (isOnline ? 'Saving photo…' : 'Photo pending') :
    !isOnline ? 'Saved here · Offline' :
    status === 'Pending' ? 'Sync pending' :
    status === 'Retrying' ? 'Sync retrying' :
    status === 'Synced' && fresh ? 'Synced: Firebase' : 'Checking';

  return (
    <div className="editor-shell bg-bg-primary text-text-primary">
      {status === 'Not saved' ? (
        <div role="alert" className="p-3 bg-red-900 text-white">
          Unable to save. Keep this tab open and copy your text.
          <button className="underline ml-3" onClick={retry}>Retry</button>
        </div>
      ) : !isOnline && status !== 'Saving' && !isEditingTitle && (
        <p className="p-2 text-center text-xs text-amber-200">Keep Noter open when you reconnect to sync with Firebase.</p>
      )}
      {/* Header Bar */}
      <div className={`relative shrink-0 notebook-header bg-bg-primary border-b border-bg-secondary ${showFind || showShareMenu ? 'z-[60]' : 'z-20'}`}>
        <div className="flex items-center justify-between py-2 px-1.5 sm:px-4">
          <div className="flex items-center sm:gap-1">
            <button
              onClick={handleBack}
              className="p-1 text-text-primary hover:text-text-secondary hover:bg-bg-secondary rounded-lg transition-colors"
              title="Back"
              aria-label="Back"
            >
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M19 12H5M12 19l-7-7 7-7"/>
              </svg>
            </button>
            <button
              onClick={() => {
                if (editor) {
                  editor.chain().focus(undefined, { scrollIntoView: false }).undo().run();
                }
              }}
              disabled={editor && !editor.can().undo()}
              className="p-1 text-text-primary hover:text-text-secondary hover:bg-bg-secondary rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              title="Undo"
              aria-label="Undo"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 7v6h6"/>
                <path d="M21 17a9 9 0 00-9-9 9 9 0 00-6 2.3L3 13"/>
              </svg>
            </button>
            <button
              onClick={() => {
                if (editor) {
                  editor.chain().focus(undefined, { scrollIntoView: false }).redo().run();
                }
              }}
              disabled={editor && !editor.can().redo()}
              className="p-1 text-text-primary hover:text-text-secondary hover:bg-bg-secondary rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              title="Redo"
              aria-label="Redo"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 7v6h-6"/>
                <path d="M3 17a9 9 0 019-9 9 9 0 016 2.3L21 13"/>
              </svg>
            </button>
          </div>
          <div className="flex-1 flex items-center justify-center">
            <SyncStatus status={feedback} />
          </div>
          <div className="flex items-center">
            {/* Image Upload Button */}
            <button
              onClick={async (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!editor || !user?.uid || !initialNote?.id) return;

                if (!navigator.onLine) {
                  setToast({ message: 'Connect to the internet to upload an image.', type: 'info' });
                  return;
                }
                // Create file input element
                const fileInput = document.createElement('input');
                fileInput.type = 'file';
                fileInput.accept = 'image/*';
                fileInput.style.display = 'none';

                // Handle file selection
                fileInput.onchange = async (event: any) => {
                  const file = (event.target as HTMLInputElement).files?.[0];
                  if (!file || !file.type.startsWith('image/')) {
                    // Clean up
                    fileInput.remove();
                    return;
                  }

                  // Show resize dialog before uploading
                  const selectedSize = await new Promise<string | null>((resolve) => {
                    const dialog = document.createElement('div');
                    dialog.className = 'fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm';
                    dialog.innerHTML = `
                      <div class="bg-bg-secondary border border-bg-primary rounded-lg p-6 max-w-sm w-full mx-4">
                        <h3 class="text-lg font-semibold text-text-primary mb-4">Choose Image Size</h3>
                        <div class="flex flex-col gap-2 mb-4">
                          <button class="px-4 py-2 bg-bg-primary text-text-primary rounded hover:bg-bg-secondary border border-bg-secondary text-left" data-size="100px">Small (100px)</button>
                          <button class="px-4 py-2 bg-bg-primary text-text-primary rounded hover:bg-bg-secondary border border-bg-secondary text-left" data-size="150px">Medium (150px)</button>
                          <button class="px-4 py-2 bg-bg-primary text-text-primary rounded hover:bg-bg-secondary border border-bg-secondary text-left" data-size="300px">Large (300px)</button>
                          <button class="px-4 py-2 bg-bg-primary text-text-primary rounded hover:bg-bg-secondary border border-bg-secondary text-left" data-size="auto">Original Size</button>
                        </div>
                        <button class="w-full px-4 py-2 bg-bg-primary text-text-primary rounded hover:bg-bg-secondary border border-bg-secondary" data-cancel>Cancel</button>
                      </div>
                    `;
                    document.body.appendChild(dialog);

                    dialog.querySelectorAll('button[data-size]').forEach((btn) => {
                      btn.addEventListener('click', () => {
                        const size = (btn as HTMLElement).dataset.size;
                        document.body.removeChild(dialog);
                        resolve(size || null);
                      });
                    });

                    dialog.querySelector('button[data-cancel]')?.addEventListener('click', () => {
                      document.body.removeChild(dialog);
                      resolve(null);
                    });
                  });

                  if (!selectedSize) {
                    fileInput.remove();
                    return;
                  }

                  fileInput.remove();
                  await addPhoto(file, selectedSize);
                };

                // Handle cancellation
                fileInput.oncancel = () => {
                  fileInput.remove();
                };

                // Add to DOM, trigger click, then remove
                document.body.appendChild(fileInput);
                fileInput.click();
              }}
              disabled={!editor || !user?.uid || !initialNote?.id}
              className="p-2 text-blue-400 hover:text-blue-300 hover:bg-bg-secondary rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              title="Insert Image (Images only)"
              aria-label="Insert Image"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                <circle cx="8.5" cy="8.5" r="1.5"/>
                <polyline points="21 15 16 10 5 21"/>
              </svg>
            </button>
            <div className="relative" >
              <button
                aria-expanded={showShareMenu} onClick={() => { closePanels(); setShowShareMenu(!showShareMenu); }}
                className="p-2 text-purple-400 hover:text-purple-300 hover:bg-bg-secondary rounded-lg transition-colors"
                title="Share Note"
                aria-label="Share Note"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="18" cy="5" r="3"/>
                  <circle cx="6" cy="12" r="3"/>
                  <circle cx="18" cy="19" r="3"/>
                  <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/>
                  <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
                </svg>
              </button>
              {showShareMenu && (
                <div className="absolute right-0 top-full mt-2 bg-bg-secondary border border-bg-primary rounded-lg shadow-lg z-50 min-w-[200px]">
                  <div className="flex items-center justify-between px-4 py-2 border-b border-bg-primary">
                    <span className="text-xs font-semibold text-text-primary">Share unencrypted text</span>
                    <button
                      onClick={() => setShowShareMenu(false)}
                      className="text-text-secondary hover:text-text-primary transition-colors"
                      aria-label="Close menu"
                    >
                      ✕
                    </button>
                  </div>
            <button
              onClick={async () => {
                if (!note) return;
                      const textToShare = `${note.title || 'Untitled Note'}\n\n${plainText || ''}`;
                      try {
                        await navigator.clipboard.writeText(textToShare);
                        setToast({ message: 'Note copied to clipboard!', type: 'success' });
                        setShowShareMenu(false);
                        setTimeout(() => setToast(null), 3000);
                      } catch (err) {
                        setToast({ message: 'Failed to copy note. Please try again.', type: 'error' });
                        setTimeout(() => setToast(null), 3000);
                      }
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-text-primary hover:bg-bg-primary transition-colors"
                  >
                    📋 Copy to Clipboard
                  </button>
                  <button
                    onClick={async (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!note) return;
                      setShowShareMenu(false);

                const textToShare = `${note.title || 'Untitled Note'}\n\n${plainText || ''}`;
                      const mailtoLink = `mailto:?subject=${encodeURIComponent(note.title || 'Untitled Note')}&body=${encodeURIComponent(textToShare)}`;

                      // Never copy private text as a side effect of opening an email draft.
                      window.location.href = mailtoLink;
                      setToast({message:'If no mail app opens, choose Copy to Clipboard.',type:'info'});
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-text-primary hover:bg-bg-primary transition-colors"
                  >
                    📧 Share via Email
                  </button>
                  {navigator.share && (
                    <button
                      onClick={async () => {
                        if (!note) return;
                        // Close menu immediately so user doesn't see it while native dialog is open
                        setShowShareMenu(false);
                        try {
                          // Check if share is actually available
                          if (!navigator.share) {
                            setToast({ message: 'Share not available on this device', type: 'error' });
                            setTimeout(() => setToast(null), 3000);
                            return;
                          }

                    await navigator.share({
                      title: note.title || 'Untitled Note',
                      text: plainText || '',
                    });
                          setToast({ message: 'Shared successfully!', type: 'success' });
                          setTimeout(() => setToast(null), 2000);
                  } catch (err: any) {
                    if (err.name === 'AbortError') {
                            // User cancelled native share dialog - no action needed, menu already closed
                            // The native dialog has its own close/cancel button
                          } else {
                            setToast({message:'Sharing was unavailable. Choose Copy to Clipboard if needed.',type:'error'});
                          }
                }
              }}
                      className="w-full text-left px-4 py-2 text-sm text-text-primary hover:bg-bg-primary transition-colors"
                    >
                      📤 Share via App
            </button>
                  )}
                  <button
                    onClick={async () => {
                      if (!note) return;
                      // Export as plain text file
                      const textToShare = `${note.title || 'Untitled Note'}\n\n${plainText || ''}`;
                      const blob = new Blob([textToShare], { type: 'text/plain' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = 'Noter-export.txt';
                      document.body.appendChild(a);
                      a.click();
                      document.body.removeChild(a);
                      URL.revokeObjectURL(url);
                      setShowShareMenu(false);
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-text-primary hover:bg-bg-primary transition-colors"
                  >
                    💾 Export as Text File
                  </button>
                </div>
              )}
            </div>
            <button
              onClick={() => {
                closePanels();
                setShowFind(!showFind);
              }}
              aria-expanded={showFind}
              className="p-2 text-cyan-400 hover:text-cyan-300 hover:bg-bg-secondary rounded-lg transition-colors"
              title="Find"
              aria-label="Find"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"/>
                <line x1="21" y1="21" x2="16.65" y2="16.65"/>
              </svg>
            </button>
              <button
              onClick={handleCreateNote}
              className="hidden md:flex items-center justify-center w-10 h-10 bg-green-600 hover:bg-green-700 text-white rounded transition-colors font-semibold"
              title="Create New Note"
              aria-label="Create New Note"
              >
              <span className="text-3xl leading-none">+</span>
              </button>
          </div>
        </div>
      {/* Find Bar */}
      {showFind && (
        <div className="absolute inset-x-0 top-full bg-bg-secondary shadow-lg px-3 py-2">
          <div className="max-w-4xl mx-auto flex items-center gap-2">
            <input
              type="text"
              value={findQuery}
              onChange={(e) => {
                setFindQuery(e.target.value);
                // Clear previous highlights
                if (editor) {
                  clearAllHighlights(editor);
                }
                // Highlight matches as user types
                if (editor && e.target.value) {
                  highlightSearchResults(editor, e.target.value);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && editor && findQuery) {
                  highlightSearchResults(editor, findQuery);
                }
                if (e.key === 'Escape') {
                  if (editor) {
                    clearAllHighlights(editor);
                  }
                  setShowFind(false);
                  setFindQuery('');
                }
              }}
              placeholder="Search in note..."
              className="flex-1 min-w-0 px-3 py-2 bg-bg-primary border border-text-secondary rounded text-text-primary focus:outline-none focus:border-text-primary"
              ref={findRef}
            />
            <button
              onClick={() => {
                if (editor && findQuery) {
                  highlightSearchResults(editor, findQuery);
                }
              }}
              className="px-4 py-2 bg-bg-primary text-text-primary rounded hover:bg-bg-secondary"
            >
              Find
            </button>
            <button
              onClick={() => {
                if (editor) {
                  clearAllHighlights(editor);
                }
                setShowFind(false);
                setFindQuery('');
              }}
              aria-label="Close search" className="px-4 py-2 text-text-secondary hover:text-text-primary"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      </div>
      {/* Catch the whole dismissal tap before it can focus the note underneath. */}
      {(showFind || showShareMenu) && (
        <button type="button" aria-label="Dismiss panel" onClick={closePanels}
          className="fixed inset-0 z-[55] cursor-default" />
      )}

      <ConfirmDialog
        isOpen={showDeleteConfirm}
        title="Delete Note"
        message={`Are you sure you want to delete "${note?.title || 'this note'}"? You can restore the note from Trash.`}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setShowDeleteConfirm(false)}
        confirmText="Delete"
        cancelText="Cancel"
      />

      <div className="note-heading shrink-0 bg-bg-secondary border-b border-bg-secondary px-4 py-2">
        <div className="max-w-4xl mx-auto">
          {isEditingTitle ? (
            <input
              type="text"
              value={titleValue}
              onChange={(e) => setTitleValue(e.target.value)}
              onBlur={() => {
                setIsEditingTitle(false);
                handleTitleChangeWithUpdate(titleValue);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                }
                if (e.key === 'Escape') {
                  setIsEditingTitle(false);
                  setTitleValue(note.title || 'Untitled Note');
                }
              }}
              className="text-2xl font-bold bg-transparent border-b-2 border-text-secondary focus:border-text-primary focus:outline-none w-full text-text-primary"
              autoFocus
            />
          ) : (
            <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex flex-col gap-0.5">
              <h1
                className={note.tabId === 'staple' ? 'text-2xl font-bold' : 'text-2xl font-bold cursor-pointer break-all hover:text-text-secondary'}
                onClick={() => { if (note.tabId !== 'staple') setIsEditingTitle(true); }}
                title={note.tabId !== 'staple' ? 'Click to edit title' : undefined}
              >
                {note.title || 'Untitled Note'}
              </h1>
            </div>
              {note.tabId && note.tabId !== 'staple' && (
                <button
                  onClick={handleDelete}
                  className="p-2 text-red-500 hover:text-red-400 hover:bg-bg-secondary rounded-lg transition-colors"
                  title="Delete Note"
                  aria-label="Delete Note"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                  </svg>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Editor */}
      <div className="editor-scroll">
      <div className="editor-body max-w-4xl mx-auto">
        <RichTextEditor
          onPhoto={addPhoto}
          content={content}
          onChange={handleContentChange}
          placeholder="Start writing..."
          onEditorReady={(ed) => {
            setEditor(ed);
            setEditorState(ed);
          }}
        />
      </div>

      </div>

      {/* Bottom Navigation */}
      {tabs.length > 0 && (
        <BottomNav
          tabs={tabs}
          activeTabId={activeTabId}
          onTabClick={handleTabClick}
          onCreateNote={handleCreateNote}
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
