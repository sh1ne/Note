'use client';

import { useEffect, useRef, useState } from 'react';
import { usePhotoZoom } from './photoZoom';
import type { Editor } from '@tiptap/react';

// Display the same local, decrypted picture. No requests or document changes.
export default function PhotoViewer({ editor }: {editor: Editor}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [photo, show] = useState<{ src: string; initial: number; target: HTMLImageElement }>();
  const { panel, adjust } = usePhotoZoom(photo?.src ?? '', photo?.initial ?? 1);
  useEffect(() => {
    const area = editor.view.dom;
    let timer = 0;
    let origin: { x: number; y: number; id: number } | undefined;
    let held = false, moved = false;
    const cancel = () => {
      clearTimeout(timer);
      origin = undefined;
    };
    const image = (e: Event) =>
      e.target instanceof HTMLImageElement && e.target.src.startsWith('blob:') ? e.target : null;
    function open(img: HTMLImageElement) {
      if (!img.isConnected || !img.complete || !img.naturalWidth || dialog.current?.open) return;
      const size = img.getBoundingClientRect();
      const fit = Math.min(innerWidth / img.naturalWidth, (innerHeight - 70) / img.naturalHeight);
      // Fitting a thumbnail usually enlarges it already. A full-width
      // picture needs another step for the tap to have a visible effect.
      const initial = img.naturalWidth * fit > size.width * 1.25 ? 1 : 2;
      show({ src: img.src, target: img, initial });
    }
    function start(event: PointerEvent) {
      cancel();
      held = moved = false;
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
        Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10)) { moved = true; cancel(); }
    }
    function release(event: TouchEvent) {
      if (held && event.cancelable) event.preventDefault();
      held = false;
    }
    function menu(event: MouseEvent) {
      if (image(event) && (origin || held)) event.preventDefault();
    }
    function mouseDown(event: MouseEvent) {
      if (image(event) && event.button === 0) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    function click(event: MouseEvent) {
      const img = image(event);
      if (img) {
        event.preventDefault();
        event.stopPropagation();
        if (!moved && !held) open(img);
      }
    }
    area.addEventListener('pointerdown', start, true);
    area.addEventListener('mousedown', mouseDown, true);
    area.addEventListener('click', click, true);
    area.addEventListener('contextmenu', menu);
    area.addEventListener('touchend', release, {passive:false});
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', cancel, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('blur', cancel);
    return () => {
      cancel();
      area.removeEventListener('pointerdown', start, true);
      area.removeEventListener('mousedown', mouseDown, true);
      area.removeEventListener('click', click, true);
      area.removeEventListener('contextmenu', menu);
      area.removeEventListener('touchend', release);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', cancel, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('blur', cancel);
    };
  }, [editor]);

  useEffect(() => {
    const modal = dialog.current;
    if (!photo || !modal || modal.open) return;
    modal.showModal();
    // A space typed just after opening a picture must not activate Select.
    modal.focus({ preventScroll: true });
  }, [photo]);

  function selectImage() {
    const img = photo?.target;
    if (!img || editor.isDestroyed || !editor.view.dom.contains(img)) return;
    const pos = editor.view.posAtDOM(img, 0);
    if (pos < 0 || editor.state.doc.nodeAt(pos)?.type.name !== 'image') return;
    dialog.current?.close();
    editor.commands.setNodeSelection(pos);
    editor.view.focus();
  }

  if (!photo) return null;
  return (
    <dialog ref={dialog} aria-label="Photo preview" className="photo-preview" onClose={() => show(undefined)}
      onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
      <div className="flex items-center gap-1 px-3" onClick={event => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}>
        <button type="button" onClick={selectImage} className="h-12 px-2 mr-auto">Select</button>
        <button type="button" onClick={() => adjust.current(0)} className="h-12 px-3">Fit</button>
        <button type="button" onClick={() => adjust.current(0.5)} aria-label="Zoom out" className="w-12 h-12 text-2xl">−</button>
        <button type="button" onClick={() => adjust.current(2)} aria-label="Zoom in" className="w-12 h-12 text-2xl">+</button>
        <button type="button" onClick={() => dialog.current?.close()} aria-label="Close photo"
          className="h-12 w-12 grid place-items-center">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m5 5 14 14M19 5 5 19"/></svg>
        </button>
      </div>
      <div ref={panel} className="min-h-0 flex-1 overflow-hidden touch-none cursor-grab active:cursor-grabbing">
        <img src={photo.src} draggable="false" className="object-contain w-full h-full pointer-events-none" alt="Note picture"/>
      </div>
    </dialog>
  );
}
