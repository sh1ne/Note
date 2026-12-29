'use client';

import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import type { Node } from '@tiptap/pm/model';
import { Selection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';

type Row = {
  node: Node;
  pos: number;
  group: number;
  element: HTMLElement;
  top: number;
  height: number;
  removable: boolean;
};

const lists = new Set(['bulletList', 'orderedList', 'taskList']);

// Track real paragraphs and list items, never soft wraps or character offsets
// inferred from the screen. Controls live outside the editable document.
function measure(editor: Editor, origin: number) {
  const rows: Row[] = [];
  const { view } = editor;
  function add(node: Node, pos: number, group: number) {
    const element = view.nodeDOM(pos);
    if (!(element instanceof HTMLElement)) return;
    const box = element.getBoundingClientRect();
    const simple = group === -1 || (node.childCount === 1 && node.firstChild?.isTextblock);
    const removable = !!simple && !element.querySelector('img:not(.ProseMirror-separator), table');
    rows.push({ node, pos, group, element, top: box.top - origin, height: box.height, removable });
  }
  view.state.doc.forEach((node, pos) => {
    if (node.isTextblock) add(node, pos, -1);
    else if (lists.has(node.type.name))
      node.forEach((item, offset) => add(item, pos + 1 + offset, pos));
  });
  return rows;
}

function change(editor: Editor, doc: Node, row: Row, next?: Row) {
  if (editor.isDestroyed || editor.view.composing || editor.state.doc !== doc ||
      doc.nodeAt(row.pos) !== row.node) return;
  const tr = closeHistory(editor.state.tr);
  if (next) {
    if (row.group !== next.group || row.pos === next.pos) return;
    const down = next.pos > row.pos;
    const dest = down ? next.pos + next.node.nodeSize - row.node.nodeSize : next.pos;
    tr.delete(row.pos, row.pos + row.node.nodeSize).insert(dest, row.node);
    tr.setSelection(Selection.near(tr.doc.resolve(dest + 1)));
  } else {
    if (!row.removable) return;
    // Deleting the final item removes its wrapper. A document always has
    // at least one paragraph, even after completing the last task.
    const list = row.group >= 0 ? doc.nodeAt(row.group) : null;
    if (list?.childCount === 1) tr.delete(row.group, row.group + list.nodeSize);
    else tr.delete(row.pos, row.pos + row.node.nodeSize);
  }
  editor.view.dispatch(tr);
  editor.view.dispatch(closeHistory(editor.state.tr));
}

export default function LineControls({ editor }: { editor: Editor }) {
  const layer = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    const root = layer.current!;
    const surface = root.parentElement!;
    const scroller = surface.parentElement!;
    const area = editor.view.dom;
    const marker = root.querySelector<HTMLElement>('.line-drop')!;
    let frame = 0, auto = 0;
    let drag: { id: number; doc: Node; row: Row; peers: Row[]; target: Row; start: number; y: number; moved: boolean } | undefined;
    let swipe: { doc: Node; row: Row; x: number; y: number; time: number; active: boolean } | undefined;
    // Never change class/style attributes on ProseMirror nodes. A DOM
    // mutation can redraw the paragraph and lose the rest of a touch.
    let preview: Animation | undefined;
    const clear = () => {
      cancelAnimationFrame(auto);
      preview?.cancel();
      preview = undefined;
      root.removeAttribute('data-done');
      marker.hidden = true;
      drag = swipe = undefined;
    };
    function layout() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!editor.isDestroyed && !drag && !swipe) setRows(measure(editor, root.getBoundingClientRect().top));
      });
    }
    function changed({ transaction }: { transaction: { docChanged: boolean } }) {
      if (transaction.docChanged) {
        clear();
        layout();
      }
    }
    function track() {
      if (!drag?.moved) return;
      const bounds = scroller.getBoundingClientRect();
      const dy = drag.y - bounds.top < 34 ? -7 : bounds.bottom - drag.y < 34 ? 7 : 0;
      if (dy) scroller.scrollTop += dy;
      const y = drag.y - root.getBoundingClientRect().top;
      const { row, peers } = drag;
      let target = row;
      for (const peer of peers) {
        const center = peer.top + peer.height / 2;
        if (peer.pos < row.pos && y <= center) { target = peer; break; }
        if (peer.pos > row.pos && y >= center) target = peer;
      }
      drag.target = target;
      marker.hidden = target === row;
      marker.style.top = (target.top + (target.pos > row.pos ? target.height : 0)) + 'px';
      if (dy) auto = requestAnimationFrame(track);
    }
    function handle(e: Event) {
      return e.target instanceof Element ? e.target.closest<HTMLButtonElement>('[data-line-pos]') : null;
    }
    function down(e: PointerEvent) {
      const button = handle(e);
      if (!e.isPrimary || e.button !== 0 || !button || editor.view.composing) return;
      e.preventDefault();
      clear();
      const latest = measure(editor, root.getBoundingClientRect().top);
      const row = latest.find(r => r.pos === Number(button.dataset.linePos));
      if (!row) return;
      button.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, doc: editor.state.doc, row, target: row,
        peers: latest.filter(r => r.group === row.group), start: e.clientY, y: e.clientY, moved: false };
    }
    function move(e: PointerEvent) {
      if (!drag || drag.id !== e.pointerId) return;
      drag.y = e.clientY;
      if (!drag.moved && Math.abs(drag.start - drag.y) < 5) return;
      drag.moved = true;
      preview ??= drag.row.element.animate([{ backgroundColor: '#2eb99836' }], {duration:1, fill:'forwards'});
      cancelAnimationFrame(auto);
      track();
    }
    function finish(e: PointerEvent) {
      if (!drag || drag.id !== e.pointerId) return;
      const { doc, row, target, moved } = drag;
      clear();
      if (moved) change(editor, doc, row, target);
    }
    function keyboard(e: KeyboardEvent) {
      const button = handle(e);
      if (!button || !['ArrowDown','ArrowUp','Delete'].includes(e.key)) return;
      e.preventDefault();
      const latest = measure(editor, root.getBoundingClientRect().top);
      const row = latest.find(r => r.pos === Number(button.dataset.linePos));
      if (!row) return;
      const peers = latest.filter(r => r.group === row.group);
      const next = peers[peers.indexOf(row) + (e.key === 'ArrowUp' ? -1 : 1)];
      if (e.key === 'Delete') change(editor, editor.state.doc, row);
      else if (next) change(editor, editor.state.doc, row, next);
    }

    // A deliberate horizontal swipe can complete a text line. Never hijack
    // a scroll, edge navigation, text selection, long press or photo gesture.
    function start(e: TouchEvent) {
      if (drag || e.touches.length !== 1) { clear(); return; }
      if (!(e.target instanceof Element) || e.target.closest('a,img,label,input,button') ||
          !editor.state.selection.empty || editor.view.composing) return;
      const touch = e.touches[0];
      if (touch.clientX < 24 || touch.clientX > window.innerWidth - 24) return;
      const element = e.target.closest('li') ?? e.target.closest('p,h1,h2,h3,h4,h5,h6');
      if (!element) return;
      const row = measure(editor, root.getBoundingClientRect().top).find(r => r.element === element);
      if (!row?.removable || !row.node.textContent.trim()) return;
      swipe = { doc: editor.state.doc, row, x: touch.clientX, y: touch.clientY, time: e.timeStamp, active: false };
    }
    function slide(e: TouchEvent) {
      if (!swipe) return;
      if (e.touches.length !== 1 || !editor.state.selection.empty || !e.cancelable) { clear(); return; }
      const dx = swipe.x - e.touches[0].clientX;
      const dy = Math.abs(swipe.y - e.touches[0].clientY);
      if (!swipe.active && Math.max(Math.abs(dx), dy) < 9) return;
      if (dx < 0 || dy > 32 || dx < dy * 2 || (!swipe.active && e.timeStamp - swipe.time > 330)) {
        clear(); return;
      }
      swipe.active = true;
      e.preventDefault();
      if (!preview) {
        preview = swipe.row.element.animate([{ transform: 'translateX(0)', opacity: 1 },
          { transform: 'translateX(-100px)', opacity: .55 }], { duration: 100, fill: 'both' });
        preview.pause();
      }
      preview.currentTime = Math.min(dx, 100);
      root.style.setProperty('--done-y', swipe.row.top + 'px');
      root.dataset.done = dx >= 80 ? 'ready' : 'pull';
    }
    function end(e: TouchEvent) {
      if (!swipe) return;
      const { row, doc, x, y, active } = swipe;
      const touch = e.changedTouches[0];
      clear();
      if (!active) return;
      if (e.cancelable) e.preventDefault();
      if (!e.touches.length && editor.state.selection.empty && x - touch.clientX >= 80 &&
          Math.abs(y - touch.clientY) <= 32) change(editor, doc, row);
    }
    const resizer = new ResizeObserver(layout);
    resizer.observe(area);
    editor.on('transaction', changed);
    root.addEventListener('pointerdown', down);
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', finish);
    root.addEventListener('pointercancel', clear);
    root.addEventListener('lostpointercapture', clear);
    root.addEventListener('keydown', keyboard);
    area.addEventListener('touchstart', start, {passive:true});
    area.addEventListener('touchmove', slide, {passive:false});
    area.addEventListener('touchend', end, {passive:false});
    area.addEventListener('touchcancel', clear);
    window.addEventListener('blur', clear);
    layout();
    return () => {
      clear();
      cancelAnimationFrame(frame);
      resizer.disconnect();
      editor.off('transaction', changed);
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', finish);
      root.removeEventListener('pointercancel', clear);
      root.removeEventListener('lostpointercapture', clear);
      root.removeEventListener('keydown', keyboard);
      area.removeEventListener('touchstart', start);
      area.removeEventListener('touchmove', slide);
      area.removeEventListener('touchend', end);
      area.removeEventListener('touchcancel', clear);
      window.removeEventListener('blur', clear);
    };
  }, [editor]);

  return <div ref={layer} className="line-controls">
    <div className="line-drop" hidden />
    {rows.map((row, i) => row.node.textContent.trim() && (
      <button key={row.pos} type="button" data-line-pos={row.pos} style={{top: row.top, height: Math.min(36, row.height)}}
        aria-label={'Reorder line ' + (i + 1)} title="Drag to reorder or use the arrow keys"
        aria-keyshortcuts="ArrowUp ArrowDown">
        <svg width="16" height="16" aria-hidden="true" viewBox="0 0 16 16" fill="currentColor">
          {[3,8,13].map(y => <g key={y}><circle cx="5.5" cy={y} r="1.35"/><circle cx="10.5" cy={y} r="1.35"/></g>)}
        </svg>
      </button>
    ))}
  </div>;
}
