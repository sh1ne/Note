import { AllSelection, Selection, TextSelection } from '@tiptap/pm/state';
import { tapNumber } from './numberedBackspace';
import { useEffect } from 'react';
import type { Editor } from '@tiptap/react';
import type { EditorView } from '@tiptap/pm/view';

// Selecting the whole document can leave the user looking at blank lines
// below the actual selection. Reveal the first visible content, preserving
// every blank paragraph, text mark and image in the range.
function revealSelected(view: EditorView, page: HTMLElement) {
  if (!(view.state.selection instanceof AllSelection)) return false;
  let first: number | undefined;
  view.state.doc.descendants((node, pos) => {
    if (first !== undefined) return false;
    if (node.type.name === 'image') first = pos;
    if (node.isText) {
      const index = node.text!.search(/[^\s\u200b\ufeff]/u);
      if (index >= 0) first = pos + index;
    }
  });
  if (first === undefined) { page.scrollTop = 0; return true; }
  const box = page.getBoundingClientRect();
  const at = view.coordsAtPos(first);
  const inset = parseFloat(getComputedStyle(page).scrollPaddingBottom) || 8;
  if (at.top < box.top || at.bottom > box.bottom - inset) page.scrollTop += at.top - box.top - 10;
  return true;
}

export function selectNote(editor: Editor) {
  const { view } = editor;
  view.dom.focus({ preventScroll: true });
  editor.commands.selectAll();
  view.focus();
  const reveal = () => {
    if (view.isDestroyed) return;
    const page = view.dom.closest<HTMLElement>('.editor-scroll');
    if (page) revealSelected(view, page);
  };
  reveal();
  requestAnimationFrame(reveal);
}

// Keep the action bar outside the scrollable document. Move the note only if
// the actual caret would be hidden by the keyboard or formatting controls.
export function revealCaret(view: EditorView) {
  const page = view.dom.closest<HTMLElement>('.editor-scroll');
  if (!page || !view.hasFocus()) return false;
  if (!view.state.selection.empty) return revealSelected(view, page);
  const bounds = page.getBoundingClientRect();
  const pos = view.coordsAtPos(view.state.selection.head);
  const inset = Math.min(parseFloat(getComputedStyle(page).scrollPaddingBottom) || 8,
    Math.max(0, bounds.height - (pos.bottom - pos.top) - 12));
  const bottom = bounds.bottom - inset;
  if (pos.bottom > bottom + 1) page.scrollTop += pos.bottom - bottom;
  else if (pos.top < bounds.top) page.scrollTop -= bounds.top - pos.top + 8;
  return true;
}

export function useEditorViewport(editor: Editor | null) {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !editor || editor.isDestroyed) return;
    const frame = editor.view.dom.closest<HTMLElement>('.book-frame');
    if (!frame) return;
    // WebKit can pan the layout viewport *after* the keyboard resize. Anchor
    // the frame to the visible viewport and leave the note's scrollTop alone.
    let tick = 0;
    let settling: number[] = [];
    const update = () => {
      if (tick) return;
      tick = requestAnimationFrame(() => {
        tick = 0;
        if (editor.isDestroyed || Math.abs(viewport.scale - 1) > 0.01) return;
        if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
        frame.style.setProperty('--visible-height', viewport.height + 'px');
        frame.style.setProperty('--visible-top', Math.max(0, viewport.offsetTop) + 'px');
        frame.classList.toggle('keyboard-up', window.innerHeight - viewport.height > 100);
        revealCaret(editor.view);
      });
    };
    const focusChanged = () => {
      update();
      settling.forEach(clearTimeout);
      settling = [80, 240, 450, 750].map((delay) => window.setTimeout(update, delay));
    };
    update();
    for (const target of [window, viewport]) {
      target.addEventListener('resize', update);
      target.addEventListener('scroll', update);
    }
    frame.addEventListener('focusin', focusChanged);
    viewport.addEventListener('scrollend', update);
    frame.addEventListener('focusout', focusChanged);
    frame.addEventListener('input', update);
    return () => {
      cancelAnimationFrame(tick);
      settling.forEach(clearTimeout);
      for (const target of [window, viewport]) {
        target.removeEventListener('resize', update);
        target.removeEventListener('scroll', update);
      }
      frame.removeEventListener('focusin', focusChanged);
      viewport.removeEventListener('scrollend', update);
      frame.removeEventListener('focusout', focusChanged);
      frame.removeEventListener('input', update);
      frame.style.removeProperty('--visible-height');
      frame.style.removeProperty('--visible-top');
      frame.classList.remove('keyboard-up');
    };
  }, [editor]);
}

// The whole writing surface is a tap target, including the space below the
// contenteditable. Focus during the gesture itself so iOS can open the keyboard.
function belowText(view: EditorView, y: number) {
  const last = view.dom.lastElementChild || view.dom;
  return y >= last.getBoundingClientRect().bottom;
}

function place(view: EditorView, selection: Selection) {
  view.dispatch(view.state.tr.setSelection(selection));
  view.dom.focus({ preventScroll: true });
  view.focus();
  revealCaret(view);
}

// iOS can snap a tap to the end of a word. Resolve only a stationary, short
// single tap inside text. Leave selection gestures and embedded controls alone.
export function useTextTap(editor: Editor | null) {
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const view = editor.view;
    const area = view.dom;
    const surface = area.closest<HTMLElement>('.writing-surface');
    if (!surface) return;
    const control = (target: EventTarget | null) =>
      !(target instanceof Element) ||
      !!target.closest('button, a, img, input, label, [contenteditable=false]');
    const mouse = (event: MouseEvent) => {
      if (
        event.button !== 0 ||
        event.defaultPrevented ||
        control(event.target) ||
        view.composing
      )
        return;
      if (!event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey &&
          tapNumber(view, event.target, event.clientX, event.clientY)) {
        event.preventDefault();
        return;
      }
      if (!belowText(view, event.clientY)) return;
      event.preventDefault();
      place(view, Selection.atEnd(view.state.doc));
    };
    let start: { x: number; y: number; time: number } | undefined;
    let lastTap = 0;
    const down = (event: TouchEvent) => {
      const touch = event.touches[0];
      start =
        event.touches.length === 1
          ? { x: touch.clientX, y: touch.clientY, time: event.timeStamp }
          : undefined;
    };
    const end = (event: TouchEvent) => {
      const point = start;
      start = undefined;
      if (
        !point ||
        event.defaultPrevented ||
        event.touches.length ||
        event.timeStamp - point.time > 350 ||
        view.composing
      )
        return;
      if (control(event.target)) return;
      const touch = event.changedTouches[0];
      const x = touch.clientX,
        y = touch.clientY;
      if (Math.hypot(x - point.x, y - point.y) > 8) return;
      if (belowText(view, y)) {
        if (event.cancelable) event.preventDefault();
        place(view, Selection.atEnd(view.state.doc));
        return;
      }
      if (!event.cancelable || !view.state.selection.empty) return;
      const previous = lastTap;
      lastTap = event.timeStamp;
      if (previous && lastTap - previous < 300) return;
      if (tapNumber(view, event.target, x, y)) {
        event.preventDefault();
        return;
      }
      const range = document.caretRangeFromPoint?.(x, y);
      const text = range?.startContainer;
      if (!range || !text || text.nodeType !== Node.TEXT_NODE || !area.contains(text)) return;
      const rect = range.getBoundingClientRect();
      if (Math.abs(rect.left - x) > 14 || y < rect.top - 3 || y > rect.bottom + 3) return;
      const pos = view.posAtDOM(text, range.startOffset);
      if (pos < 0 || !view.state.doc.resolve(pos).parent.inlineContent) return;
      event.preventDefault();
      place(view, TextSelection.create(view.state.doc, pos));
      // preventDefault suppresses the native click on this precise tap.
      text.parentElement?.dispatchEvent(new Event('noter-text-tap', { bubbles: true }));
    };
    const cancel = () => {
      start = undefined;
    };
    surface.addEventListener('mousedown', mouse);
    surface.addEventListener('touchstart', down, { passive: true });
    surface.addEventListener('touchend', end, { passive: false });
    surface.addEventListener('touchcancel', cancel);
    return () => {
      surface.removeEventListener('mousedown', mouse);
      surface.removeEventListener('touchstart', down);
      surface.removeEventListener('touchend', end);
      surface.removeEventListener('touchcancel', cancel);
    };
  }, [editor]);
}
