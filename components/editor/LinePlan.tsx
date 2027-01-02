'use client';

import { type Node } from '@tiptap/pm/model';
import { Selection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import type { Editor } from '@tiptap/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { details, priorities } from './taskFields';
import { sortLabel, taskOrder } from './taskOrder';
import TimeEstimate from './TimeEstimate';

export type PlanTarget = { doc: Node; pos: number; node: Node };
export function applyPlan(editor: Editor, row: PlanTarget, priority: number, minutes: number) {
  const { node } = row;
  const text = node.isTextblock ? node : node.firstChild;
  if (!text?.isTextblock) return;
  const previous = details(node);
  if (previous.priority === priority && previous.minutes === minutes) return;
  const updated = text.type.create({ ...text.attrs, manual: false, priority: priority || null, minutes: minutes || null },
    text.content, text.marks);
  const item = node.isTextblock ? updated : node.copy(node.content.replaceChild(0, updated));
  reorder(editor, row, item);
}

export function reorder(editor: Editor, row: PlanTarget, item?: Node) {
  const { doc, pos, node } = row;
  if (editor.isDestroyed || editor.view.composing || editor.state.doc !== doc || doc.nodeAt(pos) !== node)
    return 'Try sorting again';
  const { fragment, landing: newPos } = taskOrder(doc, pos, item);
  if (!doc.type.validContent(fragment)) return 'Could not sort';
  if (doc.content.eq(fragment)) return 'Already sorted';
  const tr = closeHistory(editor.state.tr);
  tr.replaceWith(0, doc.content.size, fragment);
  tr.setSelection(Selection.near(tr.doc.resolve(newPos + (node.isTextblock ? 1 : 2))));
  editor.view.dispatch(tr);
  editor.view.dispatch(closeHistory(editor.state.tr));
  const el = editor.view.nodeDOM(newPos);
  if (el instanceof HTMLElement) {
    if (newPos !== pos) el.scrollIntoView({ block: 'nearest' });
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      el.animate([{ backgroundColor: '#2eb99845' }, { backgroundColor: 'transparent' }], 280);
  }
  return 'Sorted';
}

export default function LinePlan({ editor, row, close, onSort }: {
  editor: Editor; row: PlanTarget; close: () => void; onSort: (row: PlanTarget) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const outside = useRef(false);
  const original = details(row.node);
  const [priority, setPriority] = useState(original.priority);
  const [minutes, setMinutes] = useState(original.minutes);
  const label = useMemo(() => sortLabel(row.doc, row.pos), [row]);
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
        {label && priority === original.priority && minutes === original.minutes &&
          <button type="button" className="w-full font-semibold text-[var(--accent)]"
            onClick={() => { close(); onSort(row); }}>{label}</button>}
      </div>
    </dialog>
  );
}
