'use client';

import { useEffect, useRef, useState } from 'react';
import type { Note } from '@/lib/types';
import { getDeletedNotes } from '@/lib/firebase/firestore';
import { changeTrash } from '@/lib/firebase/trash';
import ConfirmDialog from '@/components/common/ConfirmDialog';

type Props = { notebookId: string; uid: string; close: () => void };

export default function TrashDialog({ notebookId, uid, close }: Props) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [confirmation, setConfirmation] = useState<{ items: Note[]; all: boolean } | null>(null);
  const [status, setStatus] = useState('Loading Trash…');
  const [warning, setWarning] = useState('');
  const busy = useRef(false);

  useEffect(() => {
    let live = true;
    getDeletedNotes(notebookId, uid)
      .then((items) => {
        if (live) setNotes(items);
      })
      .catch(() => {
        if (live) setWarning('Could not load Trash. Check your connection and reopen it.');
      })
      .finally(() => {
        if (live) setStatus('');
      });
    return () => {
      live = false;
    };
  }, [notebookId, uid]);

  async function apply(items: Note[], action: 'purge' | 'restore') {
    if (busy.current || status || warning) return;
    busy.current = true;
    setConfirmation(null);
    setStatus(action === 'restore' ? 'Restoring…' : 'Deleting permanently…');
    try {
      await changeTrash(notebookId, items, action);
      const ids = new Set(items.map((item) => item.id));
      setNotes((list) => list.filter((note) => !ids.has(note.id)));
    } catch {
      // A stale confirmation must never be replayed against a changed list.
      setWarning('Could not confirm every change. Reopen Trash while online to check what remains.');
    } finally {
      busy.current = false;
      setStatus('');
    }
  }

  const count = confirmation?.items.length ?? 0;
  return (
    <>
      <div
        className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-sm"
        inert={!!confirmation}
        role="dialog"
        aria-modal="true"
        aria-label="Trash"
      >
        <div className="bg-bg-secondary rounded-2xl p-4 max-w-xl w-full mx-4 max-h-[80dvh] overflow-hidden flex flex-col">
          <div className="flex shrink-0 items-center gap-2 mb-2">
            <button className="w-11 h-11 -ml-2 shrink-0 text-text-secondary" disabled={busy.current} onClick={close}>
              ✕
            </button>
            <h2 className="text-lg font-semibold mr-auto">Trash ({notes.length})</h2>
            {notes.length > 0 && (
              <button
                type="button"
                className="min-h-11 shrink-0 px-3 rounded-xl text-sm font-semibold text-red-500 border border-red-500/50 disabled:opacity-50"
                disabled={!!status || !!warning}
                onClick={() => setConfirmation({ items: notes, all: true })}
              >
                Empty Trash
              </button>
            )}
          </div>
          {warning && (
            <p role="alert" className="pb-3">
              {warning}
            </p>
          )}
          {status && (
            <p role="status" className="pb-3 text-text-secondary">
              {status}
            </p>
          )}
          {!notes.length && !warning && !status && (
            <p className="text-center py-8 text-text-secondary">Trash is empty</p>
          )}
          <div className="overflow-y-auto space-y-2">
            {notes.map((note) => (
              <div key={note.id} className="px-3 pt-3 bg-bg-primary rounded-xl">
                <h3 className="font-medium break-words">{note.title || 'Untitled'}</h3>
                {note.contentPlain && (
                  <p className="text-sm text-text-secondary line-clamp-2 break-words">
                    {note.contentPlain.slice(0, 120)}
                  </p>
                )}
                <div className="flex items-center gap-3 text-sm">
                  <span className="mr-auto text-xs text-text-secondary">
                    {note.deletedAt?.toLocaleDateString()}
                  </span>
                  <button
                    type="button"
                    title="Restore note"
                    className="min-h-11 font-medium"
                    disabled={!!status || !!warning}
                    onClick={() => void apply([note], 'restore')}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    title="Permanently delete"
                    className="min-h-11 text-red-500"
                    disabled={!!status || !!warning}
                    onClick={() => setConfirmation({ items: [note], all: false })}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <ConfirmDialog
        isOpen={!!confirmation}
        title={confirmation?.all ? 'Empty Trash?' : 'Permanently delete note?'}
        message={
          confirmation?.all
            ? `Permanently delete ${count === 1 ? '1 note' : 'all ' + count + ' notes'} from this notebook’s Trash on all devices? This cannot be undone.`
            : `Permanently delete “${confirmation?.items[0].title || 'Untitled'}” on all devices? This cannot be undone.`
        }
        onConfirm={() => {
          if (confirmation) void apply(confirmation.items, 'purge');
        }}
        onCancel={() => setConfirmation(null)}
        confirmText={confirmation?.all ? 'Delete All Forever' : 'Delete Permanently'}
      />
    </>
  );
}
