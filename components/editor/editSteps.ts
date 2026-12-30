import { Extension } from '@tiptap/core';
import { lift } from '@tiptap/pm/commands';
import { closeHistory } from '@tiptap/pm/history';
import { liftListItem } from '@tiptap/pm/schema-list';
import { Plugin, TextSelection } from '@tiptap/pm/state';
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

export const EditSteps = Extension.create({
  name: 'editSteps',
  // Run after normalizers, so a single edit includes its attribute cleanup.
  priority: 1,
  addProseMirrorPlugins() {
    return [new Plugin({
      appendTransaction(changes, _before, after) {
        // Keep one composed character or keyboard suggestion together.
        // Ordinary keystrokes, paste, Enter and deletion each get one step.
        if (changes.some(t => t.docChanged && t.getMeta('addToHistory') !== false &&
            t.getMeta('composition') == null && !t.getMeta('appendedTransaction')))
          return closeHistory(after.tr);
        return null;
      },
    })];
  },
});
