import { useRef, type PointerEvent } from 'react';
import { duration, estimates, timeAfterDrag, timeAt } from './taskFields';

type Slide = {
  id: number;
  x: number;
  y: number;
  start: number;
  stepWidth: number;
  trackIndex: number;
  axis?: 'x' | 'y';
};

// Keep the native range for keyboard and assistive technology. Let the whole
// track and readout capture a thumb, even when it slides outside the panel.
export default function TimeEstimate({ minutes, onChange }: {
  minutes: number;
  onChange: (minutes: number) => void;
}) {
  const track = useRef<HTMLInputElement>(null);
  const slide = useRef<Slide | null>(null);
  const index = estimates.indexOf(minutes);
  const label = minutes ? duration(minutes) : 'None';

  function start(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0) return;
    const input = track.current!;
    const box = input.getBoundingClientRect();
    const radius = parseFloat(getComputedStyle(input).getPropertyValue('--thumb')) / 2;
    const stepWidth = (box.width - 2 * radius) / (estimates.length - 1);
    const hit = (e.clientX - box.left - radius) / stepWidth;
    const onThumb = Math.abs(hit - index) * stepWidth <= radius + 4;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    input.focus({ preventScroll: true });
    slide.current = {
      id: e.pointerId, x: e.clientX, y: e.clientY, start: index, stepWidth,
      trackIndex: onThumb || e.clientY < box.top ? index : hit,
    };
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const s = slide.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x, up = s.y - e.clientY;
    if (!s.axis && Math.max(Math.abs(dx), Math.abs(up)) < 4) return;
    s.axis ??= Math.abs(dx) >= Math.abs(up) ? 'x' : 'y';
    onChange(s.axis === 'x' ? timeAt(s.trackIndex + dx / s.stepWidth) : timeAfterDrag(s.start, up));
  }

  function finish(e: PointerEvent<HTMLDivElement>) {
    const s = slide.current;
    if (!s || s.id !== e.pointerId) return;
    if (e.type === 'pointerup') {
      move(e);
      if (!s.axis) onChange(timeAt(s.trackIndex));
    } else {
      onChange(estimates[s.start]);
    }
    slide.current = null;
  }

  return <>
    <div className="estimate-slide" onPointerDown={start} onPointerMove={move}
      onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
      <div className="plan-field">
        <label htmlFor="task-time">Estimate</label>
        <output htmlFor="task-time">{label}</output>
      </div>
      <input ref={track} id="task-time" type="range" min={0} max={estimates.length - 1}
        value={index} aria-valuetext={label} onChange={e => onChange(timeAt(e.currentTarget.valueAsNumber))}
        style={{ backgroundSize: (100 * index / (estimates.length - 1)) + '% 5px, 100% 5px' }} />
    </div>
    <div className="time-stops">
      {[15, 30, 60, 120, 240, 480].map(value => <button type="button" key={value}
        onClick={() => onChange(value)} aria-pressed={minutes === value}>{duration(value)}</button>)}
    </div>
  </>;
}
