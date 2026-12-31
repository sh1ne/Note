import { lift } from '@tiptap/pm/commands';
import { liftListItem } from '@tiptap/pm/schema-list';
import { Selection, TextSelection, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

// The marker belongs to the list, never to the text. Count inline nodes
// (including photos and hard breaks) so they cannot be mistaken for padding.
function boundary(state: EditorState) {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return;
  const pos = selection.$from;
  const numbered = pos.depth >= 3 && pos.node(-1).type.name === 'listItem' &&
    pos.node(-2).type.name === 'orderedList';
  const after = pos.depth === 1 && pos.parent.type.name === 'paragraph' &&
    pos.node(0).maybeChild(pos.index(0) - 1)?.type.name === 'orderedList';
  if (!numbered && !after) return;
  if (pos.parentOffset && !/^[ \t\u00a0\u200b\u202f\ufeff]/u.test(pos.parent.firstChild?.text ?? '')) return;
  const text = pos.parent.textBetween(0, pos.parent.content.size, '', '\ufffc');
  const padding = text.match(/^[ \t\u00a0\u200b\u202f\ufeff]*/u)![0].length;
  if (pos.parentOffset > padding) return;
  return { pos, numbered, padding, rest: text.slice(padding) };
}

type Edge = NonNullable<ReturnType<typeof boundary>>;

// ProseMirror's normal joinBackward wraps a plain paragraph following a
// list *back inside it*. A second Delete must never recreate the marker.
function afterList(view: EditorView, { pos, padding, rest }: Edge) {
  const { state } = view;
  const previous = Selection.findFrom(state.doc.resolve(pos.before()), -1, true);
  if (!(previous instanceof TextSelection)) return false;
  const tr = state.tr;
  if (padding) {
    // A space added by the keyboard after lifting is an ordinary edit.
    // Removing it should leave the empty plain line in place.
    view.dispatch(tr.delete(pos.start(), pos.start() + padding).scrollIntoView());
    return true;
  }
  const block = previous.$from.parent;
  if (!rest || (block.type === pos.parent.type && !pos.parent.attrs.priority && !pos.parent.attrs.minutes)) {
    tr.delete(pos.before(), pos.after());
    if (rest) tr.insert(previous.from, pos.parent.content);
  }
  // A task with its own metadata stays intact. Only move the caret.
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, previous.from)).scrollIntoView());
  return true;
}

function erase(view: EditorView, edge: Edge) {
  if (!edge.numbered) return afterList(view, edge);
  const { pos, padding } = edge;
  const tr = view.state.tr;
  // Include a direct tap on the marker and the actual lift in one undo step.
  if (view.state.selection.from !== pos.pos || !view.state.selection.empty)
    tr.setSelection(TextSelection.create(tr.doc, pos.pos));
  if (padding) tr.delete(pos.start(), pos.start() + padding);
  const state = view.state.apply(tr);
  // Old notes can have an extra paragraph inside the previous list item.
  const command = pos.index(-1) > 0 ? lift : liftListItem(state.schema.nodes.listItem);
  return command(state, lifted => {
    for (const step of lifted.steps) tr.step(step);
    const here = tr.doc.resolve(lifted.selection.from);
    if (here.parent.isTextblock && here.parent.attrs.textAlign)
      tr.setNodeMarkup(here.before(), undefined, { ...here.parent.attrs, textAlign: null });
    tr.setSelection(TextSelection.near(tr.doc.resolve(here.start())));
    view.dispatch(tr.scrollIntoView());
    // A late native edit may leave a nonbreaking or zero-width filler
    // AFTER the lift. Only repair this exact insertion in this frame.
    const clean = view.state;
    requestAnimationFrame(() => {
      if (view.isDestroyed || view.composing || clean.doc === view.state.doc) return;
      const next = view.state;
      const start = clean.selection.from;
      if (!next.selection.empty || next.selection.$from.start() !== start) return;
      const extra = next.doc.content.size - clean.doc.content.size;
      if (extra <= 0 || extra > next.selection.$from.parent.content.size) return;
      if (!/^[\u00a0\u200b\u202f\ufeff]+$/u.test(next.doc.textBetween(start, start + extra, '', '\ufffc'))) return;
      const repair = next.tr.delete(start, start + extra);
      if (repair.doc.eq(clean.doc)) view.dispatch(repair.setMeta('addToHistory', false));
    });
  });
}

const handled = new WeakSet<EditorView>();
export function listKeyDown(view: EditorView, event: KeyboardEvent) {
  handled.delete(view);
  if (event.key !== 'Backspace' || view.composing || event.isComposing ||
      event.altKey || event.metaKey || event.ctrlKey) return false;
  const edge = boundary(view.state);
  if (!edge || !erase(view, edge)) return false;
  // Some keyboards deliver beforeinput as well as the handled key event.
  handled.add(view);
  setTimeout(() => handled.delete(view), 0);
  return true;
}

export function listBeforeInput(view: EditorView, event: InputEvent) {
  if (event.inputType !== 'deleteContentBackward') return false;
  if (handled.delete(view)) {
    event.preventDefault();
    return true;
  }
  const edge = boundary(view.state);
  if (!edge) return false;
  if (event.cancelable && !view.composing && !event.isComposing) {
    if (!erase(view, edge)) return false;
    event.preventDefault();
    return true;
  }
  // A non-cancelable native edit can replace the empty line with an NBSP.
  // Document identity alone misses that case. Retry only at the same
  // numbered paragraph, with all real content and surrounding rows intact.
  if (edge.numbered) {
    const { doc } = view.state;
    requestAnimationFrame(() => {
      if (view.isDestroyed || view.composing) return;
      const now = boundary(view.state);
      if (!now?.numbered || now.pos.start() !== edge.pos.start() || now.rest !== edge.rest) return;
      if (doc !== view.state.doc && !view.state.tr
        .replaceWith(now.pos.before(), now.pos.after(), edge.pos.parent).doc.eq(doc)) return;
      erase(view, now);
    });
  }
  return false;
}

// On touch screens the left edge is hard to aim at. Tapping the number
// itself is another way to remove just that marker, without selecting text.
export function tapNumber(view: EditorView, target: EventTarget | null, x: number, y: number) {
  if (!(target instanceof Element) || view.composing || !view.state.selection.empty) return false;
  const list = target.closest('ol');
  if (!list) return false;
  // Outside markers can hit the OL instead of its LI in WebKit.
  const item = target.closest('ol > li') ?? (target === list
    ? document.elementFromPoint(list.getBoundingClientRect().right - 1, y)?.closest('ol > li') : null);
  const line = item?.firstElementChild;
  if (!line || item?.parentElement !== list || !view.dom.contains(line)) return false;
  const rect = line.getBoundingClientRect();
  if (x >= rect.left || y < rect.top || y >= rect.bottom) return false;
  const start = view.posAtDOM(line, 0);
  if (start < 1) return false;
  const state = view.state.apply(view.state.tr.setSelection(TextSelection.create(view.state.doc, start)));
  const edge = boundary(state);
  if (!edge?.numbered || !erase(view, edge)) return false;
  view.focus();
  return true;
}
