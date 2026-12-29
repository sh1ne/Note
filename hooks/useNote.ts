import { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import type { Note } from '@/lib/types';
import { isPending, matches, writeDraft } from '@/lib/utils/localStorage';
import { syncNow } from '@/lib/firebase/noteSync';
import { extractImageUrls } from '@/lib/utils/imageHelpers';

type Status = 'Checking' | 'Saving' | 'Pending' | 'Synced' | 'Retrying' | 'Not saved';

// Mounted once per note. Only network writes are debounced.
export function useNote(initial: Note, fresh: boolean) {
  const [note, setNote] = useState(initial);
  const [status, setStatus] = useState<Status>('Checking');
  const current = useRef(initial);
  const editor = useRef<Editor | null>(null);
  const writing = useRef(false);
  const failed = useRef(false);
  const latest = useRef(Promise.resolve(true));
  const setEditor = useCallback((instance: Editor) => { editor.current = instance; }, []);

  useEffect(() => {
    let active = true;
    const receive = async (incoming: Note, verified: boolean) => {
      const before = current.current;
      if (incoming.id !== before.id || writing.current || failed.current) return;
      const pending = await isPending(incoming.id);
      if (!active || current.current !== before || writing.current || failed.current) return;
      if (pending) { setStatus('Pending'); return; }
      if ((incoming.revision || 0) < (before.revision || 0)) return;
      if (!matches(before, incoming) && before.content !== incoming.content) {
        editor.current?.commands.setContent(incoming.content, false);
      }
      current.current = incoming;
      setNote(incoming);
      setStatus(verified ? 'Synced' : navigator.onLine ? 'Checking' : 'Pending');
    };
    void receive(initial, fresh).catch(() => setStatus('Not saved'));
    const synced = (e: Event) => {
      const saved = (e as CustomEvent).detail?.saved;
      if (saved) void receive(saved, true).catch(() => setStatus('Not saved'));
    };
    const retry = (e: Event) => {
      const id = (e as CustomEvent).detail?.noteId;
      if ((!id || id === initial.id) && !failed.current && !writing.current) setStatus('Retrying');
    };
    const sending = (e: Event) => {
      if ((e as CustomEvent).detail?.noteId === initial.id && !failed.current && !writing.current)
        setStatus('Pending');
    };
    window.addEventListener('note-syncing', sending);
    window.addEventListener('note-synced', synced);
    window.addEventListener('note-sync-error', retry);
    return () => {
      active = false;
      window.removeEventListener('note-syncing', sending);
      window.removeEventListener('note-synced', synced);
      window.removeEventListener('note-sync-error', retry);
    };
  }, [initial, fresh]);

  const edit = useCallback((update: Partial<Note>) => {
    const before = current.current;
    const next = { ...before, ...update, updatedAt: new Date() };
    current.current = next;
    writing.current = true;
    setNote(next);
    setStatus('Saving');
    const request = writeDraft(next, before).then(() => {
      if (current.current === next) {
        writing.current = failed.current = false;
        setStatus('Pending');
      }
      return true;
    }, () => {
      if (current.current === next) {
        writing.current = false;
        failed.current = true;
        setStatus('Not saved');
      }
      return false;
    });
    latest.current = request;
    return request;
  }, []);

  const handleContentChange = useCallback((content: string, contentPlain: string) => {
    if (content !== current.current.content) void edit({content, contentPlain, images: extractImageUrls(content)});
  }, [edit]);
  const handleTitleChange = (title: string) => edit({ title: title.trim() || 'Note' });
  const saveNote = async (_immediate = true) => {
    let pending;
    do {
      pending = latest.current;
      if (!await pending) return false;
    } while (latest.current !== pending);
    if (navigator.onLine) void syncNow();
    return true;
  };
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (failed.current || writing.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  return {note, status, setEditor, handleContentChange, handleTitleChange, saveNote, retry: () => edit({})};
}
