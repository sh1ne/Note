'use client';

import { useState, useEffect } from 'react';
import { Note } from '@/lib/types';
import { useBook } from '@/components/dashboard/Book';
import { photoID, pictureURL } from '@/lib/firebase/storage';
import ConfirmDialog from '@/components/common/ConfirmDialog';

function Thumbnail({src}:{src:string}) {
  const [url,setURL]=useState('');
  useEffect(()=>{
    let active=true;
    let current='';
    const load=async()=>{
      if(current || !photoID(src)) return;
      try {
        const next=await pictureURL(photoID(src));
        if(!active || current) {URL.revokeObjectURL(next); return;}
        current=next;
        setURL(next);
      } catch { /* Leave the offline placeholder until the next connection. */ }
    };
    void load();
    window.addEventListener('online',load);
    return ()=>{active=false;window.removeEventListener('online',load);if(current)URL.revokeObjectURL(current)};
  },[src]);
  return url ? <img src={url} alt="Note preview" className="w-16 h-16 object-cover rounded" /> :
    <span className="text-xs">Picture</span>;
}

interface NoteListProps {
  notes: Note[];
  onNoteClick: (note: Note) => void;
}

export default function NoteList({ notes, onNoteClick }: NoteListProps) {
  const custom = notes.filter(n=>n.tabId!=='staple');
  const { moving, moveToTrash } = useBook();
  const [selection, confirm] = useState<Note[]>([]);
  const [selectedNotes, setSelectedNotes] = useState<Set<string>>(new Set());


  if (notes.length === 0) {
    return (
      <div className="text-center py-12 text-text-secondary">
        <p>No notes yet. Create one with the + button.</p>
      </div>
    );
  }

  const formatDateTime = (date: Date) => {
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    // Show relative time for recent notes
    if (diffMins < 1) {
      return 'Just now';
    } else if (diffMins < 60) {
      return `${diffMins}m ago`;
    } else if (diffHours < 24) {
      return `${diffHours}h ago`;
    } else if (diffDays < 7) {
      return `${diffDays}d ago`;
    } else {
      // Always show date and time for all notes
      return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
        hour: 'numeric',
        minute: '2-digit',
      }).format(date);
    }
  };

  const getPreview = (content: string) => {
    // Strip HTML and get first 100 characters
    const text = content.replace(/<[^>]*>/g, '').trim();
    return text.length > 100 ? text.substring(0, 100) + '...' : text;
  };

  const toggleNoteSelection = (noteId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedNotes((prev) => {
      const next = new Set(prev);
      if (next.has(noteId)) {
        next.delete(noteId);
      } else {
        next.add(noteId);
      }
      return next;
    });
  };

  // Only count matches still visible after a search or another device's edit.
  const selected = custom.filter(n => selectedNotes.has(n.id));
  const hasSelection = selected.length > 0;
  const allSelected = hasSelection && selected.length === custom.length;
  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedNotes(new Set());
    } else {
      setSelectedNotes(new Set(custom.map((n) => n.id)));
    }
  };

  return (
    <>
      {custom.length > 0 && <div className="mb-2 flex items-center justify-end">
        <button
          type="button"
          disabled={moving}
          onClick={toggleSelectAll}
          className="select-notes min-h-11 px-4 text-sm font-bold rounded-xl active:brightness-90 disabled:opacity-60"
        >
          {allSelected ? 'Deselect All' : 'Select All'}
        </button>
      </div>}
      {/* Bulk actions bar */}
      {hasSelection && (
        <div className="sticky top-0 bg-bg-secondary border-b border-bg-primary p-3 z-10 flex items-center justify-between mb-2">
          <span className="text-sm text-text-primary">
            {selected.length} note{selected.length !== 1 ? 's' : ''} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              disabled={moving}
              onClick={() => confirm(selected)}
              className="px-3 py-1 text-sm bg-red-600 hover:bg-red-700 text-white rounded transition-colors"
            >
              Delete ({selected.length})
            </button>
          </div>
        </div>
      )}
      <div className="space-y-1">
        {notes.map((note) => {
          const isSelected = selectedNotes.has(note.id);
          return (
            <div
              key={note.id}
              className={`relative w-full p-2 bg-bg-secondary rounded hover:bg-bg-secondary/80 transition-colors ${
                isSelected ? 'ring-2 ring-blue-500' : ''
              }`}
            >
              <div className="flex items-start gap-2">
                {/* Checkbox - larger clickable area */}
                {note.tabId !== 'staple' && <div
                  className="mt-1 flex-shrink-0 cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleNoteSelection(note.id, e as any);
                  }}
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={(e) => {
                      e.stopPropagation();
                      toggleNoteSelection(note.id, e as any);
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className="w-6 h-6 text-blue-600 rounded focus:ring-blue-500 cursor-pointer"
                  />
                </div>}
                <button
                  onClick={() => {
                    if (!isSelected) {
                      onNoteClick(note);
                    }
                  }}
                  className="flex-1 text-left"
            >
                  <div className="flex items-start justify-between mb-1 pr-8">
                    <h3 className="font-semibold text-base text-text-primary">
                  {note.title || 'Untitled Note'}
                </h3>
                <span className="text-xs text-text-secondary whitespace-nowrap ml-2">
                  {formatDateTime(note.updatedAt)}
                </span>
              </div>
              {note.contentPlain && (
                <p className="text-sm text-text-secondary line-clamp-2">
                  {getPreview(note.contentPlain)}
                </p>
              )}
              {note.images.length > 0 && (
                    <div className="mt-1 flex gap-2">
                  {note.images.slice(0, 3).map(img=><Thumbnail key={img} src={img} />)}
                </div>
              )}
            </button>
              </div>
              {/* Delete button in top right - only show when not in selection mode */}
              {!hasSelection && note.tabId !== 'staple' && (
            <button
              disabled={moving} onClick={() => confirm([note])}
                  className="absolute top-1.5 right-1.5 w-6 h-6 flex items-center justify-center text-red-500 hover:text-red-400 transition-colors"
              title="Delete note"
              aria-label="Delete note"
            >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
              )}
          </div>
          );
        })}
      </div>
      <ConfirmDialog
        isOpen={selection.length > 0}
        title="Move to Trash?"
        message={selection.length === 1 ?
          `Move “${selection[0].title || 'Untitled'}” to Trash on all devices? You can restore it later.` :
          `Move ${selection.length} notes to Trash on all devices? You can restore them later.`}
        onConfirm={() => {
          confirm([]);
          setSelectedNotes(new Set());
          void moveToTrash(selection);
        }}
        onCancel={() => confirm([])}
        confirmText="Delete"
      />
    </>
  );
}
