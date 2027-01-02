import { Fragment, type Node } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { Decoration } from '@tiptap/pm/view';
import { details, justTyping } from './taskFields';

export const taskLists = new Set(['bulletList', 'orderedList', 'taskList']);

type Row = { pos: number; node: Node; list?: Node; priority: number; minutes: number };

// Only a standalone label starts a section. Formatting a word inside a task,
// bold list items and tasks with an explicit plan must not split the list.
function title({node, list, priority, minutes}: Row) {
  if (node.type.name === 'heading') return true;
  if (list || priority || minutes || node.type.name !== 'paragraph') return false;
  const text = node.textContent.replace(/[\u200b\ufeff]/g, '').trim();
  if (!text || node.content.content.some(child => !child.isText)) return false;
  return /[:：]$/.test(text) || node.content.content.every(child =>
    !child.textContent.replace(/[\u200b\ufeff]/g, '').trim() ||
    child.marks.some(mark => ['bold', 'underline'].includes(mark.type.name)));
}

function rows(doc: Node) {
  const ordered: Row[] = [];
  function add(node: Node, pos: number, list?: Node) {
    ordered.push({ pos, node, list, ...details(node) });
  }
  doc.forEach((block, at) => {
    if (taskLists.has(block.type.name)) {
      block.forEach((item, offset) => add(item, at + 1 + offset, block));
    } else add(block, at);
  });
  return ordered;
}

function manual(row: Row, value: boolean) {
  const text = row.list ? row.node.firstChild : row.node;
  if (text?.type.name !== 'paragraph' || !!text.attrs.manual === value) return;
  const updated = text.type.create({ ...text.attrs, manual: value }, text.content, text.marks);
  row.node = row.list ? row.node.copy(row.node.content.replaceChild(0, updated)) : updated;
}

// User placement wins until that task's plan changes. Adjacent lists of
// the same type adopt the moved item, including the destination numbering.
export function moveRow(doc: Node, from: number, to: number) {
  const ordered = rows(doc);
  const source = ordered.findIndex(r => r.pos === from);
  const dest = ordered.findIndex(r => r.pos === to);
  if (source < 0 || dest < 0 || source === dest) return;
  const [row] = ordered.splice(source, 1);
  if (row.priority || row.minutes) manual(row, true);
  if (row.list) {
    const adjacent = [ordered[dest], ordered[dest - 1]].find(r => r?.list?.type === row.list?.type);
    // If the item starts a separate list, don't continue numbering across a title.
    row.list = adjacent?.list ?? row.list.type.create(row.list.attrs, row.node, row.list.marks);
  }
  ordered.splice(dest, 0, row);
  return rebuild(ordered, row.node);
}

// Tapping a heading targets the rows below it. From a task, find the
// enclosing section, including any untitled group before the first heading.
function bounds(ordered: Row[], target: number) {
  const heading = title(ordered[target]);
  let start = heading ? target + 1 : target;
  if (!heading) while (start > 0 && !title(ordered[start - 1])) start--;
  let end = start;
  while (end < ordered.length && !title(ordered[end])) end++;
  return { start, end, heading };
}

function isTask(row: Row) {
  const text = row.list ? row.node.firstChild : row.node;
  return text?.type.name === 'paragraph' && text.textContent.trim() &&
    !text.content.content.some(child => child.type.name === 'image');
}

function sortable(ordered: Row[], start: number, end: number) {
  let count = 0, ranked = false;
  for (let i = start; i < end; i++) {
    if (!isTask(ordered[i])) continue;
    count++;
    if (ordered[i].priority) ranked = true;
    if (count >= 2 && ranked) return true;
  }
  return false;
}

export function sortLabel(doc: Node, pos: number) {
  const ordered = rows(doc);
  const target = ordered.findIndex(row => row.pos === pos);
  if (target < 0) return;
  const { start, end } = bounds(ordered, target);
  if (!sortable(ordered, start, end)) return;
  return start === 0 && end === ordered.length ? 'Sort note' : 'Sort section';
}

// Reserve room only on a heading with sortable tasks. Keep both the button
// and its label outside the editable text, clipboard and saved HTML.
export function headingMarks(doc: Node) {
  const ordered = rows(doc);
  const marks: Decoration[] = [];
  for (let i = 0; i < ordered.length;) {
    const row = ordered[i];
    if (!title(row)) { i++; continue; }
    const { start, end } = bounds(ordered, i);
    if (sortable(ordered, start, end))
      marks.push(Decoration.node(row.pos, row.pos + row.node.nodeSize, { class: 'sortable-heading' }));
    i = end;
  }
  return marks;
}

// Most typing only shifts positions. A newly typed or deleted colon can
// change two sections, even without changing the paragraph's height.
export function sameSections(tr: Transaction) {
  if (!justTyping(tr)) return false;
  const step = tr.steps[0];
  if (!('from' in step) || typeof step.from !== 'number') return false;
  const pos = step.from;
  const at = (doc: Node) => {
    const { depth, parent: node } = doc.resolve(pos);
    return depth === 1 && title({ pos, node, ...details(node) });
  };
  return at(tr.before) === at(tr.doc);
}

// An explicit sort includes dragged tasks. Ordinary plan edits preserve them.
export function taskOrder(doc: Node, pos: number, updated?: Node) {
  const ordered = rows(doc);
  const target = ordered.findIndex(r => r.pos === pos);
  if (target < 0) throw Error('Invalid task position');
  if (updated) ordered[target] = { ...ordered[target], node: updated, ...details(updated) };
  const { start, end, heading } = bounds(ordered, target);
  if (updated && heading) return rebuild(ordered, updated);
  if (!updated) for (let i = start; i < end; i++) manual(ordered[i], false);
  const anchor = ordered[target].node;

  // Keep blank lines, pictures and manually placed tasks in their slots.
  const ranked: Row[] = [], other: Row[] = [];
  const slots: number[] = [];
  const destinations = new Set<number>();
  let slot = 0;
  for (let i = start; i < end; i++) {
    const row = ordered[i];
    const text = row.list ? row.node.firstChild : row.node;
    if (!text || !isTask(row)) {
      // Explicit sorting spans blank lines in this section. Leave those
      // lines in place and preserve the existing grouping for auto-sort.
      if (updated || !text?.isTextblock || text.content.size) slot = slots.length;
      continue;
    }
    if (text.attrs.manual) continue;
    slots.push(i);
    if (row.priority) {
      ranked.push(row);
      destinations.add(slots[slot++]);
    } else other.push(row);
  }
  ranked.sort((a, b) => b.priority - a.priority ||
    (a.minutes || Number.MAX_SAFE_INTEGER) - (b.minutes || Number.MAX_SAFE_INTEGER));

  let rank = 0, plain = 0;
  for (const i of slots) {
    const wrapper = ordered[i].list;
    const row = destinations.has(i) ? ranked[rank++] : other[plain++];
    ordered[i] = wrapper && row.list?.type === wrapper.type ? { ...row, list: wrapper } : row;
  }
  if (rank !== ranked.length || plain !== other.length) throw Error('Invalid task order');
  return rebuild(ordered, anchor);
}

function rebuild(ordered: Row[], updated: Node) {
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
  if (landing < 0) throw Error('Invalid task order');
  return { fragment: Fragment.fromArray(blocks), landing };
}
