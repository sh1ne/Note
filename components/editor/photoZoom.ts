import { useLayoutEffect, useRef } from 'react';

type Point = { x: number; y: number };
type Pose = Point & { scale: number };
const clamp = (n: number, limit: number) => Math.max(-limit, Math.min(limit, n));

function gesture(points: Map<number, Point>) {
  const [a, b = a] = points.values();
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
}

// Only transform the preview. The photo's actual aspect ratio determines
// the pan limits, so even very wide pictures can't be lost offscreen.
export function usePhotoZoom(src: string, initial: number) {
  const panel = useRef<HTMLDivElement>(null);
  const adjust = useRef<(factor: number) => void>(() => {});
  useLayoutEffect(() => {
    const pane = panel.current;
    const image = pane?.querySelector('img');
    if (!src || !pane || !image) return;
    const points = new Map<number, Point>();
    let pose: Pose = { x: 0, y: 0, scale: initial };
    let halfWidth = 0, halfHeight = 0;
    let blankTap: Point | undefined;
    // The <img> fills the panel even where object-fit leaves black bars.
    // Hit-test the painted pixels using the same transform as pan and zoom.
    const outside = (p: Point) => halfWidth > 0 && halfHeight > 0 &&
      (Math.abs(p.x - pose.x) > halfWidth || Math.abs(p.y - pose.y) > halfHeight);
    function paint(next: Pose) {
      if (!pane || !image || !image.naturalWidth || !pane.clientWidth) return;
      const w = pane.clientWidth, h = pane.clientHeight;
      const fit = Math.min(w / image.naturalWidth, h / image.naturalHeight);
      const { scale } = next;
      halfWidth = image.naturalWidth * fit * scale / 2;
      halfHeight = image.naturalHeight * fit * scale / 2;
      const x = clamp(next.x, Math.max(0, halfWidth - w / 2));
      const y = clamp(next.y, Math.max(0, halfHeight - h / 2));
      pose = { scale, x, y };
      image.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + scale + ')';
    }
    function moveBy(factor: number, from: Point, to: Point) {
      const scale = Math.max(1, Math.min(6, pose.scale * factor));
      const ratio = scale / pose.scale;
      paint({ scale, x: to.x + (pose.x - from.x) * ratio, y: to.y + (pose.y - from.y) * ratio });
    }
    const center = { x: 0, y: 0 };
    adjust.current = factor => moveBy(factor, center, center);
    const position = (e: PointerEvent) => {
      const rect = pane.getBoundingClientRect();
      return { x: e.clientX - rect.left - rect.width / 2, y: e.clientY - rect.top - rect.height / 2 };
    };
    function down(e: PointerEvent) {
      blankTap = undefined;
      if (e.button !== 0 || points.size >= 2) return;
      const p = position(e);
      if (!points.size && outside(p)) blankTap = p;
      points.set(e.pointerId, p);
      if (pane?.hasPointerCapture(e.pointerId) === false)
        try { pane.setPointerCapture(e.pointerId); } catch { /* contact ended */ }
    }
    function move(e: PointerEvent) {
      if (!points.has(e.pointerId)) return;
      const p = position(e);
      if (blankTap && Math.hypot(p.x - blankTap.x, p.y - blankTap.y) > 9) blankTap = undefined;
      const from = gesture(points);
      points.set(e.pointerId, p);
      const to = gesture(points);
      moveBy(to.distance / from.distance, from, to);
    }
    const end = (e: PointerEvent) => {
      if (!points.delete(e.pointerId)) return;
      if (blankTap && e.type === 'pointerup') {
        const p = position(e);
        if (outside(p) && Math.hypot(p.x - blankTap.x, p.y - blankTap.y) <= 9)
          pane.closest('dialog')?.close();
      }
      blankTap = undefined;
    };
    const reset = () => paint(pose);
    const observer = new ResizeObserver(reset);
    observer.observe(pane);
    image.addEventListener('load', reset);
    pane.addEventListener('pointerdown', down);
    pane.addEventListener('pointermove', move);
    pane.addEventListener('pointerup', end);
    pane.addEventListener('pointercancel', end);
    pane.addEventListener('lostpointercapture', end);
    reset();
    return () => {
      observer.disconnect();
      image.removeEventListener('load', reset);
      pane.removeEventListener('pointerdown', down);
      pane.removeEventListener('pointermove', move);
      pane.removeEventListener('pointerup', end);
      pane.removeEventListener('pointercancel', end);
      pane.removeEventListener('lostpointercapture', end);
      adjust.current = () => {};
    };
  }, [src, initial]);
  return { panel, adjust };
}
