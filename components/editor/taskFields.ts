import { Extension } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { Plugin, type Transaction } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';

// Ordinary text edits need neither task cleanup nor new drag handles.
// A newly blank or newly populated row always takes the full path.
export function justTyping(tr: Transaction) {
  const step = tr.steps[0];
  if (tr.steps.length !== 1 || !(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd)
    return false;
  const from = tr.before.resolve(step.from);
  if (!from.parent.isTextblock || step.to > from.end() ||
      step.slice.content.content.some(n => !n.isText)) return false;
  return !!from.parent.textContent.trim() && !!tr.doc.resolve(step.from).parent.textContent.trim();
}

// Both values live in the encrypted rich text. No second list of tasks, IDs,
// dates or clear-text metadata. Lists keep the values on their first paragraph.
export const estimates = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 75, 90, 105, 120,
  150, 180, 210, 240, 270, 300, 330, 360, 390, 420, 450, 480];
export const priorities = Array.from({ length: 10 }, (_, i) => i + 1);
function field(name: string, values: number[]) {
  const attr = 'data-' + name;
  return {
    default: null, keepOnSplit: false,
    parseHTML(el: HTMLElement) {
      const value = Number(el.getAttribute(attr));
      return value && values.includes(value) ? value : null;
    },
    renderHTML(attrs: Record<string, number>) {
      return attrs[name] ? { [attr]: attrs[name] } : {};
    },
  };
}
export const TaskFields = Extension.create({
  name: 'taskFields',
  addGlobalAttributes() {
    return [{ types: ['paragraph', 'heading'], attributes: {
      priority: field('priority', priorities), minutes: field('minutes', estimates),
    }}];
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      appendTransaction(changes, before, after) {
        if (!changes.some(change => change.docChanged)) return;
        if (changes.length === 1 && justTyping(changes[0])) return;
        const tr = after.tr;
        // Enter in the middle of a paragraph can duplicate its attributes.
        // Keep them on the original task, never on an empty line.
        const old = before.selection.$from;
        const next = after.selection.$from;
        const split = before.selection.empty && old.parent.isTextblock && old.parentOffset > 0 &&
          after.doc.content.size > before.doc.content.size && !next.parentOffset &&
          next.parent.isTextblock && old.parent.textContent.slice(old.parentOffset) === next.parent.textContent &&
          changes.some(t => t.steps.some(step => 'slice' in step && (step.slice as { openStart: number }).openStart > 0 &&
            'from' in step && 'to' in step && step.from === step.to && step.from === old.pos));
        after.doc.descendants((node, pos) => {
          if (!node.isTextblock) return;
          if ((node.attrs.priority || node.attrs.minutes) &&
              (!node.textContent.trim() || (split && pos === next.before() &&
               node.attrs.priority === old.parent.attrs.priority && node.attrs.minutes === old.parent.attrs.minutes)))
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, priority: null, minutes: null });
          return false;
        });
        return tr.docChanged ? tr : null;
      },
    })];
  },
});

export function details(node: Node) {
  const attrs = (node.isTextblock ? node : node.firstChild)?.attrs;
  return { priority: Number(attrs?.priority) || 0, minutes: Number(attrs?.minutes) || 0 };
}
export function duration(value: number) {
  if (value < 60) return value + 'm';
  return Math.floor(value / 60) + 'h' + (value % 60 ? ' ' + value % 60 + 'm' : '');
}
