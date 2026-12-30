import { Extension } from '@tiptap/core';
import { lift } from '@tiptap/pm/commands';
import { closeHistory } from '@tiptap/pm/history';
import { liftListItem } from '@tiptap/pm/schema-list';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import type { EditorView } from '@tiptap/pm/view';

// The default Backspace joins the paragraph to the preceding list item.
// Lift it instead, preserving text, marks and the rest of the numbered list.
export function removeNumber(view: EditorView) {
  const { state } = view;
  const { selection } = state;
  const { $from } = selection;
  if (view.composing || !(selection instanceof TextSelection) || !selection.empty ||
      $from.parentOffset || $from.depth < 3 ||
      $from.node(-1).type.name !== 'listItem' || $from.node(-2).type.name !== 'orderedList') return false;
  // Older notes may already have a second paragraph inside the previous
  // item. Lift only that paragraph so the first one keeps its number.
  if ($from.index(-1) > 0) return lift(state, view.dispatch);
  return liftListItem(state.schema.nodes.listItem)(state, view.dispatch);
}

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
    return [new Plugin<Run>({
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
