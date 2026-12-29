'use client';

import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';

// Display the same local, decrypted picture. No requests or document changes.
export default function PhotoViewer({ editor }: {editor: Editor}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [src, show] = useState('');
  const [zoomed, zoom] = useState(false);
  useEffect(() => {
    const area = editor.view.dom;
    let timer = 0;
    let origin: { x: number; y: number; id: number } | undefined;
    let held = false;
    const cancel = () => {
      clearTimeout(timer);
      origin = undefined;
    };
    const image = (e: Event) =>
      e.target instanceof HTMLImageElement && e.target.src.startsWith('blob:') ? e.target : null;
    function open(img: HTMLImageElement) {
      if (!img.isConnected || !img.complete || !img.naturalWidth || dialog.current?.open) return;
      const size = img.getBoundingClientRect();
      zoom(size.width >= innerWidth * .85 || size.height >= innerHeight * .85);
      show(img.src);
    }
    function start(event: PointerEvent) {
      cancel();
      held = false;
      const img = image(event);
      if (!img || !event.isPrimary || event.button !== 0) return;
      origin = {x: event.clientX, y: event.clientY, id: event.pointerId};
      timer = window.setTimeout(() => {
        held = true;
        open(img);
      }, 410);
    }
    function move(event: PointerEvent) {
      if (origin && (event.pointerId !== origin.id ||
        Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10)) cancel();
    }
    function release(event: TouchEvent) {
      if (held && event.cancelable) event.preventDefault();
      held = false;
    }
    function menu(event: MouseEvent) {
      if (image(event) && (origin || held)) event.preventDefault();
    }
    function doubleClick(event: MouseEvent) {
      const img = image(event);
      if (img) {
        event.preventDefault();
        event.stopPropagation();
        open(img);
      }
    }
    area.addEventListener('pointerdown', start, true);
    area.addEventListener('dblclick', doubleClick, true);
    area.addEventListener('contextmenu', menu);
    area.addEventListener('touchend', release, {passive:false});
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', cancel, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('blur', cancel);
    return () => {
      cancel();
      area.removeEventListener('pointerdown', start, true);
      area.removeEventListener('dblclick', doubleClick, true);
      area.removeEventListener('contextmenu', menu);
      area.removeEventListener('touchend', release);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', cancel, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('blur', cancel);
    };
  }, [editor]);

  useEffect(() => {
    if (!src) return;
    const modal = dialog.current;
    if (modal && !modal.open) modal.showModal();
    const pane = panel.current;
    if (pane) {
      pane.scrollLeft = (pane.scrollWidth - pane.clientWidth) / 2;
      pane.scrollTop = (pane.scrollHeight - pane.clientHeight) / 2;
    }
  }, [src, zoomed]);

  if (!src) return null;
  return (
    <dialog ref={dialog} aria-label="Photo preview" className="photo-preview" onClose={() => show('')}>
      <div className="flex items-center justify-end gap-2 px-3">
        <button type="button" onClick={() => zoom(!zoomed)} className="h-12 px-3 font-medium">
          {zoomed ? 'Fit' : 'Zoom in'}
        </button>
        <button type="button" onClick={() => dialog.current?.close()} aria-label="Close photo"
          className="h-12 w-12 grid place-items-center">
          <svg width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m5 5 14 14M19 5 5 19"/></svg>
        </button>
      </div>
      <div ref={panel} className="min-h-0 flex-1 overflow-auto overscroll-contain">
        <button type="button" onClick={() => zoom(!zoomed)} aria-label={zoomed ? 'Fit photo' : 'Enlarge photo'}
          className={zoomed ? 'block w-[200%] h-[200%] cursor-zoom-out' : 'block w-full h-full cursor-zoom-in'}>
          <img src={src} draggable="false" className="object-contain w-full h-full" alt="Note picture"/>
        </button>
      </div>
    </dialog>
  );
}
