import { Fragment, type Node } from '@tiptap/pm/model';
import { details } from './taskFields';

export const taskLists = new Set(['bulletList', 'orderedList', 'taskList']);

type Row = { node: Node; list?: Node; priority: number; minutes: number };

// A plan change is an explicit command on this document. Never sort during
// typing, remote loads or undo. Preserve list item state and all rich marks.
export function taskOrder(doc: Node, pos: number, updated: Node) {
  const other: Row[] = [];
  const wrappers: (Node | undefined)[] = [];
  const ranked: Row[] = [];
  const slots = new Set<number>();
  // All adjacent task formats share a run. Using the list boundaries here
  // would make a second sort shift tasks again after a list was split.
  let slot = 0;
  function add(original: Node, at: number, list?: Node) {
    const node = at === pos ? updated : original;
    const row = { node, list, ...details(node) };
    wrappers.push(list);
    const text = list ? node.firstChild : node;
    const task = text?.type.name === 'paragraph' && text.textContent.trim() &&
      !text.content.content.some(child => child.type.name === 'image');
    if (!task) {
      // Leave photos, section breaks and other non-task blocks in place.
      other.push(row);
      slot = wrappers.length;
    } else if (row.priority) {
      ranked.push(row);
      slots.add(slot++);
    } else other.push(row);
  }
  doc.forEach((block, at) => {
    if (!taskLists.has(block.type.name)) {
      add(block, at);
    } else {
      block.forEach((item, offset) => add(item, at + 1 + offset, block));
    }
  });
  // A stable sort makes identical ranks and times respect manual ordering.
  ranked.sort((a, b) => b.priority - a.priority ||
    (a.minutes || Number.MAX_SAFE_INTEGER) - (b.minutes || Number.MAX_SAFE_INTEGER));

  let rank = 0, plain = 0;
  const ordered = wrappers.map((wrapper, i) => {
    const row = slots.has(i) ? ranked[rank++] : other[plain++];
    // Keep the destination list's numbering when both lists have the same type.
    return wrapper && row.list?.type === wrapper.type ? { ...row, list: wrapper } : row;
  });
  const blocks: Node[] = [];
  const numbering = new Map<Node, number>();
  let landing = -1, offset = 0;
  // Rebuild only list wrappers. A checkbox stays a checkbox even if the
  // previous occupant of its slot was a plain paragraph or numbered item.
  for (let i = 0; i < ordered.length;) {
    const { node, list } = ordered[i];
    if (!list) {
      if (node === updated) landing = offset;
      blocks.push(node);
      offset += node.nodeSize;
      i++;
      continue;
    }
    const items: Node[] = [];
    offset++;
    while (i < ordered.length && ordered[i].list === list) {
      const item = ordered[i++].node;
      if (item === updated) landing = offset;
      items.push(item);
      offset += item.nodeSize;
    }
    offset++;
    const content = Fragment.fromArray(items);
    if (list.type.name === 'orderedList') {
      const start = numbering.get(list) ?? list.attrs.start ?? 1;
      blocks.push(list.type.create({ ...list.attrs, start }, content, list.marks));
      numbering.set(list, start + items.length);
    } else blocks.push(list.copy(content));
  }
  if (rank !== ranked.length || plain !== other.length || landing < 0) throw Error('Invalid task order');
  return { fragment: Fragment.fromArray(blocks), landing };
}
