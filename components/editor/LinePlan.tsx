'use client';

import { Fragment, type Node } from '@tiptap/pm/model';
import { Selection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import type { Editor } from '@tiptap/react';
import { useEffect, useRef, useState } from 'react';
import { details, priorities } from './taskFields';
import TimeEstimate from './TimeEstimate';

export type PlanTarget = { doc: Node; pos: number; group: number; node: Node };
function canSort(node: Node) {
  return node.type.name === 'paragraph' && !!node.textContent.trim() &&
    !node.content.content.some(child => child.type.name === 'image');
}

export function applyPlan(editor: Editor, row: PlanTarget, priority: number, minutes: number) {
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
    if (newPos !== pos) el.scrollIntoView({ block: 'nearest' });
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      el.animate([{ backgroundColor: '#2eb99845' }, { backgroundColor: 'transparent' }], 280);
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
    applyPlan(editor, row, priority, minutes);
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
          <button type="button" disabled={!priority && !minutes}
            onClick={() => { setPriority(0); setMinutes(0); }}>Clear both</button>
        </div>
        <div className="plan-levels">
          {priorities.map(n => <button key={n} type="button" data-rank={n} aria-label={'Priority ' + n}
            aria-pressed={priority === n} onClick={() => setPriority(priority === n ? 0 : n)}>{n}</button>)}
        </div>
        <TimeEstimate minutes={minutes} onChange={setMinutes} />
      </div>
    </dialog>
  );
}
