import { Fragment, type Node } from '@tiptap/pm/model';
import { details } from './taskFields';

export const taskLists = new Set(['bulletList', 'orderedList', 'taskList']);

type Row = { node: Node; list?: Node; priority: number; minutes: number };

// Only a standalone label starts a section. Formatting a word inside a task,
// bold list items and tasks with an explicit plan must not split the list.
function title({node, list, priority, minutes}: Row) {
  if (node.type.name === 'heading') return true;
  if (list || priority || minutes || node.type.name !== 'paragraph') return false;
  const text = node.textContent.trim();
  if (!text || node.content.content.some(child => !child.isText)) return false;
  return /[:：]$/.test(text) || node.content.content.every(child =>
    !child.textContent.trim() || child.marks.some(mark => ['bold', 'underline'].includes(mark.type.name)));
}

// Sorting is triggered only by editing a plan. Never re-sort other sections,
// even if the user has manually reordered them since their last plan change.
export function taskOrder(doc: Node, pos: number, updated: Node) {
  const ordered: Row[] = [];
  let target = -1;
  function add(original: Node, at: number, list?: Node) {
    if (at === pos) target = ordered.length;
    const node = at === pos ? updated : original;
    ordered.push({ node, list, ...details(node) });
  }
  doc.forEach((block, at) => {
    if (taskLists.has(block.type.name)) {
      block.forEach((item, offset) => add(item, at + 1 + offset, block));
    } else add(block, at);
  });
  if (target < 0) throw Error('Invalid task position');
  let start = target, end = target;
  if (!title(ordered[target])) {
    while (start > 0 && !title(ordered[start - 1])) start--;
    while (end < ordered.length && !title(ordered[end])) end++;
  }

  // Preserve blank lines and photos. Each run contributes its first N slots
  // for N ranked tasks, as before, but ranks never cross a title.
  const ranked: Row[] = [], other: Row[] = [];
  const slots = new Set<number>();
  let slot = start;
  for (let i = start; i < end; i++) {
    const row = ordered[i];
    const text = row.list ? row.node.firstChild : row.node;
    const task = text?.type.name === 'paragraph' && text.textContent.trim() &&
      !text.content.content.some(child => child.type.name === 'image');
    if (!task) {
      other.push(row);
      slot = i + 1;
    } else if (row.priority) {
      ranked.push(row);
      slots.add(slot++);
    } else other.push(row);
  }
  ranked.sort((a, b) => b.priority - a.priority ||
    (a.minutes || Number.MAX_SAFE_INTEGER) - (b.minutes || Number.MAX_SAFE_INTEGER));

  let rank = 0, plain = 0;
  for (let i = start; i < end; i++) {
    const wrapper = ordered[i].list;
    const row = slots.has(i) ? ranked[rank++] : other[plain++];
    ordered[i] = wrapper && row.list?.type === wrapper.type ? { ...row, list: wrapper } : row;
  }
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
