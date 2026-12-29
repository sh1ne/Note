'use client';

import { Extension } from '@tiptap/core';
import { Fragment, type Node } from '@tiptap/pm/model';
import { Plugin, Selection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import type { Editor } from '@tiptap/react';
import { useEffect, useRef, useState } from 'react';

// Both values live in the encrypted rich text. No second list of tasks, IDs,
// dates or clear-text metadata. Lists keep the values on their first paragraph.
const estimates = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 75, 90, 105, 120,
  150, 180, 210, 240, 270, 300, 330, 360, 390, 420, 450, 480];
const priorities = Array.from({ length: 10 }, (_, i) => i + 1);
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
              (!node.content.size || (split && pos === next.before() &&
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
// Match the first-line spacer to the visible time in the current font.
// All selectors and labels come from the fixed slider stops, never note content.
export const estimateStyles = estimates.slice(1).map(n =>
  `.tiptap [data-minutes="${n}"]::before{content:"${duration(n)}"}`
).join('');

export type PlanTarget = { doc: Node; pos: number; group: number; node: Node };
function canSort(node: Node) {
  return node.type.name === 'paragraph' && !!node.textContent.trim() &&
    !node.content.content.some(child => child.type.name === 'image');
}

function apply(editor: Editor, row: PlanTarget, priority: number, minutes: number) {
  const { doc, pos, group, node } = row;
  if (editor.isDestroyed || editor.view.composing || editor.state.doc !== doc || doc.nodeAt(pos) !== node)
    return;
  const original = details(node);
  if (original.priority === priority && original.minutes === minutes) return;
  const text = node.isTextblock ? node : node.firstChild;
  if (!text?.isTextblock) return;
  const updated = text.type.create({ ...text.attrs, priority: priority || null, minutes: minutes || null },
    text.content, text.marks);
  const item = node.isTextblock ? updated : node.copy(node.content.replaceChild(0, updated));
  const tr = closeHistory(editor.state.tr);
  const parent = group === -1 ? doc : doc.nodeAt(group)!;
  const index = doc.resolve(pos).index();
  let start = index, end = index;
  // Rank only the current group. Blank lines, headings and photos separate
  // plain lists. A time change never undoes a manual drag.
  if (original.priority !== priority && (group >= 0 || canSort(node))) {
    const peer = (n: Node) => group >= 0 || canSort(n);
    while (start > 0 && peer(parent.child(start - 1))) start--;
    while (end + 1 < parent.childCount && peer(parent.child(end + 1))) end++;
  }
  const siblings = parent.content.content.slice(start, end + 1);
  siblings[index - start] = item;
  siblings.sort((a, b) => details(b).priority - details(a).priority);
  const left = group + 1 + parent.content.content.slice(0, start).reduce((sum, n) => sum + n.nodeSize, 0);
  const fragment = Fragment.fromArray(siblings);
  tr.replaceWith(left, left + fragment.size, fragment);
  const newPos = left + siblings.slice(0, siblings.indexOf(item)).reduce((sum, n) => sum + n.nodeSize, 0);
  tr.setSelection(Selection.near(tr.doc.resolve(newPos + (node.isTextblock ? 1 : 2))));
  editor.view.dispatch(tr);
  editor.view.dispatch(closeHistory(editor.state.tr));
  const el = editor.view.nodeDOM(newPos);
  if (el instanceof HTMLElement) {
    el.scrollIntoView({ block: 'nearest' });
    el.animate([{backgroundColor:'#2eb99845'}, {backgroundColor:'transparent'}], {duration: 560});
  }
}

export default function LinePlan({ editor, row, close }: { editor: Editor; row: PlanTarget; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const outside = useRef(false);
  const [priority, setPriority] = useState(details(row.node).priority);
  const [minutes, setMinutes] = useState(details(row.node).minutes);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function save() {
    close();
    apply(editor, row, priority, minutes);
  }
  return (
    <dialog ref={dialog} className="task-plan" aria-label="Line details"
      onCancel={close}
      onPointerDown={e => { outside.current = e.target === e.currentTarget; }}
      onClick={e => { if (outside.current && e.target === e.currentTarget) save(); }}>
      <div>
        <header>
          <button type="button" onClick={close}>Cancel</button>
          <strong>{row.node.textContent}</strong>
          <button type="button" onClick={save}>Done</button>
        </header>
        <div className="plan-field">Priority
          <button type="button" aria-label="Clear priority" onClick={() => setPriority(0)}
            disabled={!priority}>{priority ? 'Clear' : 'None'}</button>
        </div>
        <div className="plan-levels">
          {priorities.map(n => <button key={n} type="button" data-rank={n} aria-label={'Priority ' + n}
            aria-pressed={priority === n} onClick={() => setPriority(priority === n ? 0 : n)}>{n}</button>)}
        </div>
        <div className="plan-field">
          <label htmlFor="task-time">Estimate</label>
          <output htmlFor="task-time">{minutes ? duration(minutes) : 'None'}</output>
          {!!minutes && <button type="button" aria-label="Clear estimate" onClick={() => setMinutes(0)}>Clear</button>}
        </div>
        <input id="task-time" type="range" min={0} max={estimates.length-1} step={1}
          value={estimates.indexOf(minutes)} aria-valuetext={minutes ? duration(minutes) : 'None'}
          onChange={e => setMinutes(estimates[Number(e.currentTarget.value)])}/>
        <div className="time-stops">
          {[0, 15, 30, 60, 120, 240, 480].map(value => <button type="button" key={value}
            onClick={() => setMinutes(value)} aria-pressed={minutes === value}>{value ? duration(value) : 'Off'}</button>)}
        </div>
      </div>
    </dialog>
  );
}
