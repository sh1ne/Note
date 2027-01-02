'use client';

import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import type { Node } from '@tiptap/pm/model';
import { Selection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { moveRow, sortLabel, taskLists as lists } from './taskOrder';
import { copyLineText } from './lineCopy';
import LinePlan, { applyPlan, reorder, type PlanTarget } from './LinePlan';
import { details, duration, estimates, justTyping, timeAfterDrag } from './taskFields';
import { closeHistory } from '@tiptap/pm/history';

// Share one width rule between the text and its handle for compound times.
// Only slider values go into CSS. No per-line measurements or saved styles.
const longTimes = estimates.filter(n => n > 60 && n % 60).map(n => `[data-minutes="${n}"]`);
const estimateStyles = `.writing-surface :is(${longTimes.join(',')}){--time-width:54px}`;

type Row = {
  node: Node;
  pos: number;
  group: number;
  element: HTMLElement;
  top: number;
  height: number;
  removable: boolean;
};

const doneDistance = 56;
const leftSwipe = (dx: number, dy: number) => dx >= doneDistance && dx >= dy * 1.5;

// Only measure the touched line during scrolling and long presses.
function measureRow(node: Node, pos: number, group: number, element: HTMLElement, origin: number): Row {
  const box = element.getBoundingClientRect();
  const simple = group === -1 || (node.childCount === 1 && node.firstChild?.isTextblock);
  const removable = !!simple && !element.querySelector('img:not(.ProseMirror-separator), table');
  return { node, pos, group, element, top: box.top - origin, height: box.height, removable };
}

function touchedRow(editor: Editor, element: HTMLElement, root: HTMLElement) {
  const { view } = editor;
  const inside = view.posAtDOM(element, 0);
  if (inside < 1) return;
  const $pos = view.state.doc.resolve(inside);
  const list = $pos.depth === 2 && lists.has($pos.node(1).type.name);
  if (!list && !($pos.depth === 1 && $pos.parent.isTextblock)) return;
  if (view.nodeDOM(inside - 1) !== element) return;
  return measureRow($pos.parent, inside - 1, list ? $pos.before(1) : -1, element, root.getBoundingClientRect().top);
}

function measure(editor: Editor, origin: number) {
  const rows: Row[] = [];
  const { view } = editor;
  function add(node: Node, pos: number, group: number) {
    const element = view.nodeDOM(pos);
    if (element instanceof HTMLElement) rows.push(measureRow(node, pos, group, element, origin));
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
  let landing: number | undefined;
  if (next) {
    const move = moveRow(doc, row.pos, next.pos);
    if (!move || !doc.type.validContent(move.fragment)) return;
    landing = move.landing;
    tr.replaceWith(0, doc.content.size, move.fragment);
    tr.setSelection(Selection.near(tr.doc.resolve(landing + (row.group < 0 ? 1 : 2))));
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
  const moved = landing !== undefined && editor.view.nodeDOM(landing);
  if (moved instanceof HTMLElement && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    moved.animate([{ backgroundColor: '#35cfaa38' }, { backgroundColor: 'transparent' }], 280);
  }
}

export default function LineControls({ editor }: { editor: Editor }) {
  const layer = useRef<HTMLDivElement>(null);
  const [plan, setPlan] = useState<PlanTarget>();
  const [sort, setSort] = useState<{ row: PlanTarget; top: number }>();
  const [notice, setNotice] = useState<string>();
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    const root = layer.current!;
    const surface = root.parentElement!;
    const scroller = surface.parentElement!;
    const area = editor.view.dom;
    const marker = root.querySelector<HTMLElement>('.line-drop')!;
    const ghost = root.querySelector<HTMLElement>('.line-drag')!;
    let frame = 0, auto = 0, holdTimer = 0, noticeTimer = 0;
    let held = false;
    let released: Row | undefined;
    let alive = true;
    const light = root.querySelector<HTMLElement>('.line-highlight')!;
    function highlight(row: Row) {
      light.style.top = row.top + 'px';
      light.style.height = row.height + 'px';
      light.hidden = false;
    }
    function hold(row: Row) {
      holdTimer = window.setTimeout(() => {
        if (editor.isDestroyed || editor.view.composing || !row.element.isConnected) return;
        held = true;
        highlight(row);
        root.dataset.hold = 'ready';
      }, 250);
    }
    let request = 0;
    function report(message: string, durationMs: number) {
      if (!alive) return;
      clearTimeout(noticeTimer);
      setNotice(message);
      noticeTimer = window.setTimeout(() => setNotice(undefined), durationMs);
    }
    async function copyLine(row: Row) {
      const id = ++request;
      if (editor.isDestroyed || editor.state.doc.nodeAt(row.pos) !== row.node) return;
      const copied = await copyLineText(row.node);
      if (!alive || id !== request || editor.isDestroyed) return;
      if (copied) return report('Line copied', 800);
      // Both clipboard mechanisms were unavailable. Leave only this line
      // selected for the phone's own Copy command.
      const start = row.pos + (row.node.isTextblock ? 1 : 2);
      const end = row.pos + row.node.nodeSize - (row.node.isTextblock ? 1 : 2);
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.between(
        editor.state.doc.resolve(start), editor.state.doc.resolve(end))));
      editor.view.focus();
      report('Use Copy on the selection', 1900);
    }
    function showPlan(row: Row) {
      if (editor.isDestroyed || editor.view.composing || !row.element.isConnected) return;
      area.blur();
      setPlan({ doc: editor.state.doc, pos: row.pos, node: row.node });
    }
    // Offer sorting on a heading tap without replacing its normal caret.
    // Keep the button clear of the text, even on long or centered titles.
    function headingTap(e: Event) {
      setSort(undefined);
      if (!(e.target instanceof Element) || !editor.state.selection.empty || editor.view.composing) return;
      const el = e.target.closest('p,h1,h2,h3,h4,h5,h6');
      if (!(el instanceof HTMLElement) || el.parentElement !== area) return;
      const row = touchedRow(editor, el, root);
      const doc = editor.state.doc;
      if (!row || !sortLabel(doc, row.pos, true)) return;
      const range = document.createRange();
      range.selectNodeContents(el);
      const fits = range.getBoundingClientRect().right < root.getBoundingClientRect().right - 140;
      const below = el.getBoundingClientRect().top < scroller.getBoundingClientRect().top + 38;
      const top = row.top + (fits ? 0 : below ? row.height : -36);
      setSort({ row: { doc, pos: row.pos, node: row.node }, top });
    }
    function clearSort() { setSort(undefined); }
    let drag: {
      id: number; doc: Node; row: Row; peers: Row[]; target: Row;
      start: number; y: number; moved: boolean; estimate?: number;
    } | undefined;
    let swipe: { doc: Node; row: Row; x: number; y: number; id: number; active: boolean } | undefined;
    // Never change class/style attributes on ProseMirror nodes. A DOM
    // mutation can redraw the paragraph and lose the rest of a touch.
    let preview: Animation | undefined;
    const clear = () => {
      cancelAnimationFrame(auto);
      clearTimeout(holdTimer);
      held = false;
      light.hidden = true;
      root.removeAttribute('data-hold');
      preview?.cancel();
      preview = undefined;
      root.removeAttribute('data-done');
      marker.hidden = true;
      ghost.hidden = true;
      ghost.textContent = '';
      root.removeAttribute('data-drag');
      drag = swipe = undefined;
    };
    function layout() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!editor.isDestroyed && !drag && !swipe) setRows(measure(editor, root.getBoundingClientRect().top));
      });
    }
    function changed({ transaction }: { transaction: Transaction }) {
      if (!transaction.docChanged) {
        // WebKit can deliver the caret transaction after the heading click.
        // Keep its button for a collapsed caret in that same heading.
        if (transaction.selectionSet) {
          const { empty, $from } = transaction.selection;
          setSort(prev => prev && empty && $from.depth === 1 && $from.before() === prev.row.pos ? prev : undefined);
        }
        return;
      }
      clearSort();
      request++;
      released = undefined;
      if (drag || swipe) clear();
      setPlan(undefined);
      setNotice(undefined);
      if (!justTyping(transaction)) layout();
    }
    function track() {
      if (!drag?.moved) return;
      const bounds = scroller.getBoundingClientRect();
      const dy = drag.estimate !== undefined ? 0 :
        drag.y - bounds.top < 34 ? -7 : bounds.bottom - drag.y < 34 ? 7 : 0;
      const scroll = scroller.scrollTop;
      if (dy) scroller.scrollTop += dy;
      const y = drag.y - root.getBoundingClientRect().top;
      const { row, peers } = drag;
      // Keep the preview clear of the drop point and inside the scroller.
      const above = bounds.bottom - drag.y < 52 ||
        (drag.y - bounds.top > 52 && (drag.estimate !== undefined || drag.y >= drag.start));
      ghost.style.transform = 'translateY(' + (y + (above ? -46 : 14)) + 'px)';
      if (drag.estimate !== undefined) {
        const start = estimates.indexOf(details(row.node).minutes);
        const next = Math.max(5, timeAfterDrag(start, drag.start - drag.y));
        if (next !== drag.estimate) ghost.textContent = duration(next);
        drag.estimate = next;
        return;
      }
      let target = row;
      for (const peer of peers) {
        const center = peer.top + peer.height / 2;
        if (peer.pos < row.pos && y <= center) { target = peer; break; }
        if (peer.pos > row.pos && y >= center) target = peer;
      }
      drag.target = target;
      marker.hidden = target === row;
      marker.style.top = (target.top + (target.pos > row.pos ? target.height : 0)) + 'px';
      if (dy && scroller.scrollTop !== scroll) auto = requestAnimationFrame(track);
    }
    function handle(e: Event) {
      return e.target instanceof Element ? e.target.closest<HTMLButtonElement>('[data-line-index]') : null;
    }
    function down(e: PointerEvent) {
      const button = handle(e);
      if (!e.isPrimary || e.button !== 0 || !button || editor.view.composing) return;
      e.preventDefault();
      released = undefined;
      clear();
      request++;
      setNotice(undefined);
      const latest = measure(editor, root.getBoundingClientRect().top);
      const row = latest[Number(button.dataset.lineIndex)];
      if (!row) return;
      button.setPointerCapture(e.pointerId);
      highlight(row);
      const estimate = e.target instanceof Element && e.target.closest('.time-badge')
        ? details(row.node).minutes : undefined;
      if (e.pointerType === 'touch' && estimate === undefined) hold(row);
      drag = { id: e.pointerId, doc: editor.state.doc, row, target: row, estimate,
        peers: latest, start: e.clientY, y: e.clientY, moved: false };
    }
    function move(e: PointerEvent) {
      if (!drag || drag.id !== e.pointerId) return;
      drag.y = e.clientY;
      const up = drag.start - drag.y;
      if (!drag.moved) {
        if (Math.abs(up) < 7) return;
        drag.moved = true;
        clearTimeout(holdTimer);
        root.removeAttribute('data-hold');
        root.dataset.drag = drag.estimate === undefined ? 'line' : 'time';
        ghost.textContent = drag.estimate === undefined ? drag.row.node.textContent : duration(drag.estimate);
        ghost.hidden = false;
      }
      cancelAnimationFrame(auto);
      track();
    }
    function finish(e: PointerEvent) {
      if (!drag || drag.id !== e.pointerId) return;
      const { doc, row, target, moved, estimate } = drag;
      const copy = held;
      clear();
      if (moved && estimate !== undefined) {
        applyPlan(editor, { ...row, doc }, details(row.node).priority, estimate);
      } else if (moved) change(editor, doc, row, target);
      else if (copy) released = row;
      else showPlan(row);
    }
    // A touch generates a second click after pointerup. It can hit the
    // newly mounted sheet or the text underneath a completed drag.
    function finishTouch(e: TouchEvent) {
      if (!handle(e)) return;
      if (e.cancelable) e.preventDefault();
      // Touch and pointer release order differs across browsers. A hold
      // writes exactly once, from touchend, even if capture has just ended.
      const row = released ?? (held && !drag?.moved ? drag?.row : undefined);
      released = undefined;
      if (row && !e.touches.length) {
        clear();
        void copyLine(row);
      }
    }
    function keyboard(e: KeyboardEvent) {
      const button = handle(e);
      if (!button || !['ArrowDown','ArrowUp','Delete','Enter',' '].includes(e.key)) return;
      e.preventDefault();
      const latest = measure(editor, root.getBoundingClientRect().top);
      const row = latest[Number(button.dataset.lineIndex)];
      if (!row) return;
      if (e.key === 'Enter' || e.key === ' ') return showPlan(row);
      const peers = latest;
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
      if (touch.clientX < 16 || touch.clientX > window.innerWidth - 16) return;
      const element = e.target.closest('li') ?? e.target.closest('p,h1,h2,h3,h4,h5,h6');
      if (!(element instanceof HTMLElement)) return;
      const row = touchedRow(editor, element, root);
      if (!row?.removable || !row.node.textContent.trim()) return;
      request++;
      setNotice(undefined);
      hold(row);
      swipe = { doc: editor.state.doc, row, x: touch.clientX, y: touch.clientY, id: touch.identifier, active: false };
    }
    function slide(e: TouchEvent) {
      if (!swipe) return;
      if (e.touches.length !== 1 || e.touches[0].identifier !== swipe.id ||
          !editor.state.selection.empty || editor.view.composing) { clear(); return; }
      const dx = swipe.x - e.touches[0].clientX;
      const dy = Math.abs(swipe.y - e.touches[0].clientY);
      if (!swipe.active && Math.max(Math.abs(dx), dy) < 7) return;
      clearTimeout(holdTimer);
      if (dx < 0 || dy > Math.max(12, dx)) {
        clear(); return;
      }
      if (!swipe.active && dx < Math.max(7, dy * 1.25)) return;
      held = false;
      light.hidden = true;
      root.removeAttribute('data-hold');
      swipe.active = true;
      if (e.cancelable) e.preventDefault();
      if (!preview) {
        preview = swipe.row.element.animate([{ transform: 'translateX(0)', opacity: 1 },
          { transform: 'translateX(-100px)', opacity: .55 }], { duration: 100, fill: 'both' });
        preview.pause();
      }
      preview.currentTime = Math.min(dx, 100);
      root.style.setProperty('--done-y', swipe.row.top + 'px');
      root.dataset.done = leftSwipe(dx, dy) ? 'ready' : 'pull';
    }
    function end(e: TouchEvent) {
      if (!swipe) return;
      const { row, doc, x, y, active, id } = swipe;
      const touch = e.changedTouches[0];
      if (!touch || touch.identifier !== id) { clear(); return; }
      const copy = held && !e.touches.length && Math.hypot(x - touch.clientX, y - touch.clientY) < 10;
      clear();
      if (copy) {
        if (e.cancelable) e.preventDefault();
        void copyLine(row);
        return;
      }
      if (!active) return;
      if (e.cancelable) e.preventDefault();
      if (!e.touches.length && editor.state.selection.empty &&
          leftSwipe(x - touch.clientX, Math.abs(y - touch.clientY))) change(editor, doc, row);
    }
    function blockMenu(event: Event) {
      if (held) event.preventDefault();
    }
    const resizer = new ResizeObserver(layout);
    resizer.observe(area);
    editor.on('transaction', changed);
    root.addEventListener('touchend', finishTouch, { passive: false });
    root.addEventListener('pointerdown', down);
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', finish);
    root.addEventListener('pointercancel', clear);
    root.addEventListener('lostpointercapture', clear);
    root.addEventListener('keydown', keyboard);
    area.addEventListener('click', headingTap);
    area.addEventListener('noter-text-tap', headingTap);
    area.addEventListener('blur', clearSort);
    root.addEventListener('pointerdown', clearSort);
    area.addEventListener('touchstart', start, {passive:true});
    area.addEventListener('touchmove', slide, {passive:false});
    area.addEventListener('touchend', end, {passive:false});
    area.addEventListener('touchcancel', clear);
    surface.addEventListener('contextmenu', blockMenu);
    surface.addEventListener('selectstart', blockMenu);
    window.addEventListener('blur', clear);
    layout();
    return () => {
      clear();
      cancelAnimationFrame(frame);
      resizer.disconnect();
      editor.off('transaction', changed);
      root.removeEventListener('touchend', finishTouch);
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', finish);
      root.removeEventListener('pointercancel', clear);
      root.removeEventListener('lostpointercapture', clear);
      root.removeEventListener('keydown', keyboard);
      area.removeEventListener('click', headingTap);
      area.removeEventListener('noter-text-tap', headingTap);
      area.removeEventListener('blur', clearSort);
      root.removeEventListener('pointerdown', clearSort);
      area.removeEventListener('touchstart', start);
      area.removeEventListener('touchmove', slide);
      area.removeEventListener('touchend', end);
      area.removeEventListener('touchcancel', clear);
      alive = false;
      clearTimeout(noticeTimer);
      surface.removeEventListener('contextmenu', blockMenu);
      surface.removeEventListener('selectstart', blockMenu);
      window.removeEventListener('blur', clear);
    };
  }, [editor]);

  return <>
    <style>{estimateStyles}</style>
    <div ref={layer} className="line-controls">
      <div className="line-highlight" hidden />
      <div className="line-drag" aria-hidden="true" hidden />
      <div className="line-drop" hidden />
      {rows.map((row, i) => {
        if (!row.node.textContent.trim()) return null;
        const { priority, minutes } = details(row.node);
        const label = (priority ? ', priority ' + priority : '') + (minutes ? ', ' + duration(minutes) : '');
        return (
          <button key={i} type="button" data-line-index={i} data-minutes={minutes || undefined}
            style={{top: row.top, height: Math.min(36, row.height)}}
            aria-label={'Reorder line ' + (i + 1) + label} title="Tap for priority and time, drag to reorder"
            aria-haspopup="dialog" aria-keyshortcuts="ArrowUp ArrowDown Enter">
            {(priority > 0 || minutes > 0) && (
              <span className="line-badges">
                {!!priority && <span className="rank-badge" data-rank={priority}>{priority}</span>}
                {!!minutes && <span className="time-badge" title="Drag up or down to adjust time">{duration(minutes)}</span>}
              </span>
            )}
            <svg width="13" height="16" aria-hidden="true" viewBox="0 0 16 16" fill="currentColor">
              {[3,8,13].map(y => <g key={y}><circle cx="5.5" cy={y} r="1.35"/><circle cx="10.5" cy={y} r="1.35"/></g>)}
            </svg>
          </button>
        );
      })}
    </div>
    {sort && <button type="button" className="sort-section" style={{ top: sort.top }}
      onMouseDown={e => e.preventDefault()}
      onClick={() => { setSort(undefined); reorder(editor, sort.row); }}>Sort section</button>}
    {plan && <LinePlan editor={editor} row={plan} close={() => setPlan(undefined)} />}
    {notice && <div className="line-notice" aria-live="polite">{notice}</div>}
  </>;
}
