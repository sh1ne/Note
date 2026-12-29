import { Note, Tab } from '@/lib/types';
import { createSlug } from './slug';
import { writeDraft, getAllNotesLocally } from './localStorage';
import { navigate } from '@/lib/navigation';

export const stapleNames = ['Scratch', 'Now', 'Short-Term', 'Long-term'];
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

export async function newNote(book: string, notebookId: string, userId: string) {
  const all = await getAllNotesLocally();
  const used = new Set(all.filter(n => n.notebookId === notebookId && n.userId === userId && !n.deletedAt)
    .map(n => createSlug(n.title)));
  let title = 'Note';
  for (let i = 1; used.has(createSlug(title)); i++) title = 'Note' + i;
  const id = crypto.randomUUID();
  const note: Note = { id, tabId: 'tab-' + id, notebookId, userId, title, content: '', contentPlain: '',
    images: [], createdAt: new Date(), updatedAt: new Date(), isArchived: false, deletedAt: null };
  await writeDraft(note);
  navigate.push(notePath(book, note));
}
