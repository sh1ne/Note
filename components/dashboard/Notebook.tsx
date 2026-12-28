'use client';

import { useEffect, useState } from 'react';
import { navigate as router } from '@/lib/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { useBook } from './Book';
import BottomNav from '@/components/layout/BottomNav';
import NoteList from '@/components/notes/NoteList';
import { useTabs } from '@/hooks/useTabs';
import { useTabNavigation } from '@/hooks/useTabNavigation';
import { newNote, notePath } from '@/lib/utils/noteHelpers';

export default function NotebookPage() {
  const notebookSlug = location.pathname.split('/')[1];
  const { user } = useAuth();
  const { notebookId, notes: all } = useBook();
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const { tabs, getTabById } = useTabs({notebookId});
  const activeTabId = tabs.find(t => t.name === 'All Notes')?.id || '';
  const { navigateToTab } = useTabNavigation({notebookSlug, notebookId, userId: user?.uid || ''});
  const notes = all.filter(n => searchQuery ? (n.title + ' ' + n.contentPlain)
    .toLowerCase().includes(searchQuery.toLowerCase()) : n.tabId !== 'staple')
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  useEffect(() => {
    if (!location.search.includes('view=all-notes')) router.replace('/' + notebookSlug + '/scratch');
  }, [notebookSlug]);
  const handleCreateNote = async () => {
    if (!user) return;
    try { await newNote(notebookSlug, notebookId, user.uid); }
    catch { alert('Could not create a note on this device.'); }
  };
  const handleTabClick = (id: string) => {
    const tab = getTabById(id);
    if (tab) navigateToTab(tab);
  };

  return (
    <div className="min-h-screen bg-bg-primary text-text-primary notebook-page">
        <div className="sticky notebook-header bg-bg-primary border-b border-bg-secondary z-20">
          <div className="flex items-center justify-between p-4">
            <div className="flex items-center gap-1">
              <button
                onClick={() => router.back()}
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
                  // Undo/redo not applicable for note list
                }}
                disabled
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
                  // Undo/redo not applicable for note list
                }}
                disabled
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
            <div className="flex items-center">
              <button
                onClick={() => {
                  setShowSearch(!showSearch);
                  if (showSearch) {
                    setSearchQuery('');
                  }
                }}
                className="p-2 text-cyan-400 hover:text-cyan-300 hover:bg-bg-secondary rounded-lg transition-colors"
                title="Search"
                aria-label="Search"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8"/>
                  <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                </svg>
              </button>
              <button
                onClick={handleCreateNote}
                className="flex items-center justify-center w-12 h-12 bg-green-600 hover:bg-green-700 text-white rounded transition-colors font-semibold"
                title="Create New Note"
                aria-label="Create New Note"
              >
                <span className="text-3xl leading-none">+</span>
              </button>
            </div>
          </div>
          {showSearch && (
            <div className="px-4 pb-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  // Clear previous highlights
                }}
                placeholder="Search notes..."
                className="w-full px-3 py-2 bg-bg-secondary border border-text-secondary rounded text-text-primary focus:outline-none focus:border-text-primary"
                autoFocus
              />
            </div>
          )}
        </div>
      <div className="container mx-auto p-4">
        <NoteList key={searchQuery} notes={notes} notebookId={notebookId}
          onNoteClick={note => router.push(notePath(notebookSlug, note))} />
      </div>
      <BottomNav
        tabs={tabs}
        activeTabId={activeTabId}
        onTabClick={handleTabClick}
        onCreateNote={handleCreateNote}
      />
    </div>
  );
}
