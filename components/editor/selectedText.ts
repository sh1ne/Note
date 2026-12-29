import { getHTMLFromFragment, getText, getTextSerializersFromSchema, type Editor } from '@tiptap/core';
import type { Selection } from '@tiptap/pm/state';
import type { Node } from '@tiptap/pm/model';

export function selectedText(editor: Editor, range: Selection, cut: boolean) {
  if (editor.isDestroyed || editor.view.composing || range.empty || range.$from.doc !== editor.state.doc)
    return;
  const { schema, state } = editor;
  const serialize = (node: Node) => ({
    content: getHTMLFromFragment(node.content, schema),
    contentPlain: getText(node, {textSerializers: getTextSerializersFromSchema(schema)}),
  });
  const part = schema.topNodeType.create(null, range.content().content);
  if (!part.textContent.trim()) return;
  part.check();
  if (!cut) return { part: serialize(part) };
  const { $from, $to } = range;
  const tr = state.tr.setSelection(range);
  if ($from.depth === 1 && $to.depth === 1 && $from.parentOffset === 0 &&
      $to.parentOffset === $to.parent.content.size) {
    tr.delete($from.before(), $to.after());
  } else if ($from.depth === 3 && $to.depth === 3 && $from.node(1) === $to.node(1) &&
      $from.parentOffset === 0 && $to.parentOffset === $to.parent.content.size &&
      $from.index(2) === 0 && $to.index(2) === $to.node(2).childCount - 1) {
    if ($from.index(1) === 0 && $to.index(1) === $to.node(1).childCount - 1)
      tr.delete($from.before(1), $to.after(1));
    else tr.delete($from.before(2), $to.after(2));
  } else tr.deleteSelection();
  tr.doc.check();
  if (tr.doc.eq(state.doc)) return;
  return { part: serialize(part), remainder: serialize(tr.doc) };
}
