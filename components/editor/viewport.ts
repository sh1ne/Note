import { TextSelection } from '@tiptap/pm/state';
import { useEffect } from 'react';
import type { Editor } from '@tiptap/react';
import type { EditorView } from '@tiptap/pm/view';

// Keep the action bar outside the scrollable document. Move the note only if
// the actual caret would be hidden by the keyboard or formatting controls.
export function revealCaret(view: EditorView) {
  const page = view.dom.closest<HTMLElement>('.editor-scroll');
  if (!page || !view.hasFocus() || !view.state.selection.empty) return false;
  const bounds = page.getBoundingClientRect();
  const toolbar = page.querySelector('.editor-toolbar')?.getBoundingClientRect();
  const pos = view.coordsAtPos(view.state.selection.head);
  const top = Math.max(bounds.top, toolbar?.bottom ?? 0);
  if (pos.bottom > bounds.bottom) page.scrollTop += pos.bottom - bounds.bottom + 8;
  else if (pos.top < top) page.scrollTop -= top - pos.top + 8;
  return true;
}

export function useEditorViewport(editor: Editor | null) {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !editor || editor.isDestroyed) return;
    const frame = editor.view.dom.closest<HTMLElement>('.book-frame');
    if (!frame) return;
    let tick = 0;
    const update = () => {
      cancelAnimationFrame(tick);
      tick = requestAnimationFrame(() => {
        if (editor.isDestroyed || Math.abs(viewport.scale - 1) > 0.01) return;
        frame.style.setProperty('--visible-height', viewport.height + 'px');
        frame.style.setProperty('--visible-top', Math.max(0, viewport.offsetTop) + 'px');
        frame.classList.toggle('keyboard-up', window.innerHeight - viewport.height > 120);
        revealCaret(editor.view);
      });
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      cancelAnimationFrame(tick);
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      frame.style.removeProperty('--visible-height');
      frame.style.removeProperty('--visible-top');
      frame.classList.remove('keyboard-up');
    };
  }, [editor]);
}

// iOS can snap a tap to the end of a word. Resolve only a stationary, short
// single tap inside text. Leave selection gestures and embedded controls alone.
export function useTextTap(editor: Editor | null) {
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const view = editor.view;
    const area = view.dom;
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
        !event.cancelable ||
        event.defaultPrevented ||
        event.touches.length ||
        event.timeStamp - point.time > 350 ||
        view.composing ||
        !view.state.selection.empty
      )
        return;
      const target = event.target;
      if (
        !(target instanceof Element) ||
        target.closest('button, a, img, input, label, [contenteditable=false]')
      )
        return;
      const touch = event.changedTouches[0];
      const x = touch.clientX,
        y = touch.clientY;
      if (Math.hypot(x - point.x, y - point.y) > 8) return;
      const previous = lastTap;
      lastTap = event.timeStamp;
      if (previous && lastTap - previous < 300) return;
      const range = document.caretRangeFromPoint?.(x, y);
      const text = range?.startContainer;
      if (!range || !text || text.nodeType !== Node.TEXT_NODE || !area.contains(text)) return;
      const rect = range.getBoundingClientRect();
      if (Math.abs(rect.left - x) > 14 || y < rect.top - 3 || y > rect.bottom + 3) return;
      const pos = view.posAtDOM(text, range.startOffset);
      if (pos < 0 || !view.state.doc.resolve(pos).parent.inlineContent) return;
      event.preventDefault();
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
      area.focus({ preventScroll: true });
      view.focus();
      revealCaret(view);
    };
    area.addEventListener('touchstart', down, { passive: true });
    area.addEventListener('touchend', end, { passive: false });
    return () => {
      area.removeEventListener('touchstart', down);
      area.removeEventListener('touchend', end);
    };
  }, [editor]);
}
