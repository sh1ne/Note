import { Note, Tab } from '@/lib/types';
import { createSlug } from './slug';
import { writeDraft, getAllNotesLocally } from './localStorage';
import { navigate } from '@/lib/navigation';

export { stapleNames } from '../types';
export function findNoteTab(note: Note, tabs: Tab[]) {
  return note.tabId === 'staple'
    ? tabs.find(t => t.name === note.title && t.isStaple)
    : tabs.find(t => !t.isStaple && t.id === 'entry:' + note.id);
}

export function notePath(book: string, note: Note) {
  const slug = note.tabId === 'staple' ? createSlug(note.title) : 'entry';
  return '/' + book + '/' + (slug === 'more' ? 'note' : slug) +
    (note.tabId === 'staple' ? '' : '?id=' + encodeURIComponent(note.id));
}

// iOS needs a real focus during the + tap, before the asynchronous save.
// Hand the keyboard and any early keystrokes to this new editor exactly once.
export function focusCreatedNote(id: string, editor: import('@tiptap/react').Editor) {
  const field = document.getElementById('creating-' + id);
  if (!(field instanceof HTMLTextAreaElement) || editor.isDestroyed) return;
  const text = field.value;
  field.value = '';
  const focus = document.activeElement === field || document.activeElement === document.body;
  if (focus) editor.view.focus();
  field.remove();
  if (text) editor.view.dispatch(editor.state.tr.insertText(text, 1, 1));
}

export async function newNote(book: string, notebookId: string, userId: string, save?: () => Promise<boolean>) {
  if (document.querySelector('textarea[data-creating]')) return;
  const id = crypto.randomUUID();
  const field = document.createElement('textarea');
  field.id = 'creating-' + id;
  field.dataset.creating = '';
  field.setAttribute('aria-label', 'New note');
  field.autocomplete = 'off';
  field.style.cssText = 'position:fixed;top:25%;left:1px;width:1px;height:1px;opacity:0;pointer-events:none;font-size:16px';
  document.body.appendChild(field);
  field.focus({ preventScroll: true });
  const origin = location.href;
  let opened = false;
  try {
    if (save && !await save()) return;
    const all = await getAllNotesLocally(notebookId);
    const used = new Set(all.filter(n => n.userId === userId)
      .map(n => createSlug(n.title)));
    let title = 'Note';
    for (let i = 1; used.has(createSlug(title)); i++) title = 'Note' + i;
    const note: Note = { id, tabId: 'tab-' + id, notebookId, userId, title, content: '', contentPlain: '',
      images: [], createdAt: new Date(), updatedAt: new Date(), isArchived: false, deletedAt: null };
    await writeDraft(note);
    if (location.href !== origin) return;
    navigate.push(notePath(book, note));
    opened = true;
    if (field.isConnected) window.setTimeout(() => field.remove(), 5000);
  } finally {
    if (!opened) field.remove();
  }
}
