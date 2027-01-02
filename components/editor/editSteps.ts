import { Extension } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import type { Node } from '@tiptap/pm/model';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { headingMarks, sameSections } from './taskOrder';

// Allow for the widest number, even for pasted lists starting at e.g. 99.
// This is a view decoration, so the gutter is never stored in the note.
function rowDecorations(doc: Node) {
  const marks = headingMarks(doc);
  doc.descendants((node, pos) => {
    if (node.isTextblock) return false;
    if (node.type.name !== 'orderedList') return;
    const first = Number(node.attrs.start);
    const digits = Math.max(String(first).length, String(first + node.childCount - 1).length);
    // Safari needs an explicit list role when native markers are hidden.
    marks.push(Decoration.node(pos, pos + node.nodeSize,
      { role: 'list', style: `--number-width: ${digits}ch` }));
  });
  return DecorationSet.create(doc, marks);
}

const rowLayout = new Plugin<DecorationSet>({
  state: {
    init: (_, state) => rowDecorations(state.doc),
    apply(tr, marks) {
      if (!tr.docChanged) return marks;
      return sameSections(tr) ? marks.map(tr.mapping, tr.doc) : rowDecorations(tr.doc);
    },
  },
  props: { decorations(state) { return this.getState(state); } },
});

// A word includes its leading space, so Undo on "buy milk" leaves "buy".
// Keyboard suggestions, paste, list edits, swipes and formatting stand alone.
type Run = 'space' | 'word' | number | null;
const run = new PluginKey<Run>('wordUndo');

function kind(tr: Transaction): Run {
  const composition = tr.getMeta('composition');
  if (typeof composition === 'number') return composition;
  const [step] = tr.steps;
  if (tr.steps.length !== 1 || !(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd ||
      ['paste', 'drop'].includes(tr.getMeta('uiEvent')) || tr.getMeta('paste')) return null;
  // Select All can replace the entire document with a one-letter paragraph.
  // That first letter belongs to the next word, including its replacement.
  if (step.slice.content.childCount !== 1) return null;
  const child = step.slice.content.firstChild!;
  const text = child.isTextblock && child.childCount === 1 ? child.firstChild?.text : child.text;
  if (!text || text.length > 2 || [...text].length !== 1) return null;
  return /\s/u.test(text) ? 'space' : 'word';
}

export const EditSteps = Extension.create({
  name: 'editSteps',
  priority: 1,
  addProseMirrorPlugins() {
    return [rowLayout, new Plugin<Run>({
      key: run,
      state: {
        init: () => null,
        apply(tr, prev, before) {
          if (tr.getMeta('appendedTransaction')) return prev;
          if (tr.docChanged) return tr.getMeta('addToHistory') === false ? null : kind(tr);
          return tr.selection.eq(before.selection) ? prev : null;
        },
      },
      filterTransaction(tr, state) {
        if (!tr.docChanged || tr.getMeta('addToHistory') === false || tr.getMeta('taskCleanup')) return true;
        const prev = run.getState(state);
        const next = kind(tr);
        if (next === null || (!state.selection.empty && typeof next !== 'number') ||
            (prev !== next && !(prev === 'space' && next === 'word')))
          closeHistory(tr);
        return true;
      },
    })];
  },
});

// The iOS fallback in ProseMirror waits up to 200 ms for a native
// paragraph mutation. A quick Backspace or another word can arrive
// first. Run the normal Enter keymap synchronously for a cancellable
// Return. Leave IME confirmation, soft breaks and modified keys alone.
export function mobileReturn(view: EditorView, event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.keyCode !== 13 || !event.cancelable || event.isComposing ||
      view.composing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      !/Apple Computer/.test(navigator.vendor) ||
      (!/Mobile\//.test(navigator.userAgent) && navigator.maxTouchPoints <= 2)) return false;
  if (!view.someProp('handleKeyDown', handler => handler(view, event))) return false;
  event.preventDefault();
  return true;
}
