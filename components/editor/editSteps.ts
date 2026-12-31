import { Extension } from '@tiptap/core';
import { lift } from '@tiptap/pm/commands';
import { closeHistory } from '@tiptap/pm/history';
import { liftListItem } from '@tiptap/pm/schema-list';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import type { Node } from '@tiptap/pm/model';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { justTyping } from './taskFields';

// Allow for the widest number, even for pasted lists starting at e.g. 99.
// This is a view decoration, so the gutter is never stored in the note.
function numberWidths(doc: Node) {
  const widths: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) return false;
    if (node.type.name !== 'orderedList') return;
    const first = Number(node.attrs.start);
    const digits = Math.max(String(first).length, String(first + node.childCount - 1).length);
    if (digits > 1) widths.push(Decoration.node(pos, pos + node.nodeSize,
      { style: `--number-width: ${digits}ch` }));
  });
  return DecorationSet.create(doc, widths);
}

const listWidths = new Plugin<DecorationSet>({
  state: {
    init: (_, state) => numberWidths(state.doc),
    apply(tr, widths) {
      if (!tr.docChanged) return widths;
      return justTyping(tr) ? widths.map(tr.mapping, tr.doc) : numberWidths(tr.doc);
    },
  },
  props: { decorations(state) { return this.getState(state); } },
});

// A fresh iOS list item sometimes contains only a nonbreaking space or
// invisible placeholder. Never consume a real character or a selection.
function numberedStart(view: EditorView) {
  const { selection } = view.state;
  const { $from } = selection;
  if (view.composing || !(selection instanceof TextSelection) || !selection.empty ||
      $from.depth < 3 || $from.node(-1).type.name !== 'listItem' ||
      $from.node(-2).type.name !== 'orderedList') return;
  // Count document positions, including images and hard breaks as non-space
  // characters. iOS can leave the caret on either side of its padding.
  const text = $from.parent.textBetween(0, $from.parent.content.size, '', '\ufffc');
  const padding = text.match(/^[ \t\u00a0\u200b\u202f\ufeff]*/u)![0].length;
  if ($from.parentOffset > padding) return;
  return { pos: $from, padding };
}

export function removeNumber(view: EditorView) {
  const start = numberedStart(view);
  if (!start) return false;
  const { pos, padding } = start;
  let state = view.state;
  const tr = state.tr;
  if (padding) {
    tr.delete(pos.start(), pos.start() + padding);
    state = state.apply(tr);
  }
  // Older notes may have another paragraph under the previous number.
  // Lift just that paragraph. Group any placeholder cleanup with this edit.
  const command = pos.index(-1) > 0 ? lift : liftListItem(state.schema.nodes.listItem);
  return command(state, lifted => {
    if (!tr.docChanged) { view.dispatch(lifted); return; }
    for (const step of lifted.steps) tr.step(step);
    view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(lifted.selection.from))).scrollIntoView());
  });
}

export function numberBeforeInput(view: EditorView, event: InputEvent) {
  if (event.inputType !== 'deleteContentBackward' || event.isComposing || !numberedStart(view))
    return false;
  if (event.cancelable) {
    if (!removeNumber(view)) return false;
    event.preventDefault();
    return true;
  }
  // WebKit can issue a non-cancelable delete with no keydown. Wait for
  // its native edit and never apply a second deletion to a changed document.
  const { doc, selection } = view.state;
  requestAnimationFrame(() => {
    if (!view.isDestroyed && view.state.doc === doc && view.state.selection.eq(selection))
      removeNumber(view);
  });
  return false;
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
    return [listWidths, new Plugin<Run>({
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
