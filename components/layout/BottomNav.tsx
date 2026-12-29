'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Tab } from '@/lib/types';

interface BottomNavProps {
  tabs: Tab[];
  activeTabId: string;
  onTabClick: (tabId: string) => void;
  onCreateNote: () => void | Promise<void>;
}

const short: Record<string, string> = { 'Long-term': 'Long', 'Short-Term': 'Short' };
const icons: Record<string, React.ReactNode> = {
  Scratch: <path d="M12 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-6M18 2.9a2.15 2.15 0 0 1 3.1 3L12 15l-4 1 1-4zM16.5 4.5l3 3"/>,
  Now: <><circle cx="12" cy="12" r="9"/><path d="M12 6.5V12l3.5 2.5"/></>,
  Short: <path d="M5 3h14M5 21h14M7 3v3c0 3 3 4 5 6s5 3 5 6v3M17 3v3c0 3-3 4-5 6s-5 3-5 6v3M8 7.5h8M9.5 18.5l2.5-2 2.5 2"/>,
  Long: <><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7.5 3v4m9-4v4M3 10h18M7.5 14H8m4 0h.5m4 0h.5m-9.5 3.5H8m4 0h.5"/></>,
  'All Notes': <><rect x="6.5" y="3" width="14" height="15" rx="2.5"/><path d="M3 7v11a3 3 0 0 0 3 3h10M10.5 7.5h6m-6 3.5h6m-6 3.5H14"/></>,
  More: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3.3"/>,
  note: <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8m-8 4h5"/>,
};

// The next screen mounts its own bar. Carry the short press feedback across
// that change without delaying navigation or marking + as the current page.
let flashUntil = 0;

export default function BottomNav({ tabs, activeTabId, onTabClick, onCreateNote }: BottomNavProps) {
  const creating = useRef(false);
  const add = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const remaining = flashUntil - performance.now();
    const button = add.current;
    if (!button || remaining <= 0) return;
    button.dataset.pressed = '';
    const timer = setTimeout(() => delete button.dataset.pressed, remaining);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const gap = strip.current;
    const nav = gap?.parentElement;
    if (!gap || !nav) return;
    const container = nav.closest<HTMLElement>('.editor-shell') ?? nav;
    // Browsers can retarget a near miss to a button or the editor above it.
    let tap: { button: HTMLButtonElement; x: number; y: number } | undefined;
    function cancel() {
      if (tap) delete tap.button.dataset.touching;
      tap = undefined;
    }
    const start = (event: TouchEvent) => {
      cancel();
      if (event.touches.length !== 1 || !(event.target instanceof Element)) return;
      if (!nav.contains(event.target) && !event.target.closest('.writing-surface')) return;
      const {clientX: x, clientY: y} = event.touches[0];
      const { top, bottom } = gap.getBoundingClientRect();
      if (y >= top && y < bottom) {
        if (event.cancelable) event.preventDefault();
        event.stopPropagation();
        return;
      }
      const button = event.target.closest('button');
      if (button && nav.contains(button)) {
        tap = { button, x, y };
        button.dataset.touching = '';
      }
    };
    const move = (event: TouchEvent) => {
      if (!tap) return;
      const touch = event.touches[0];
      if (!touch || Math.hypot(touch.clientX - tap.x, touch.clientY - tap.y) > 12) cancel();
    };
    const end = (event: TouchEvent) => {
      const hit = tap;
      cancel();
      if (!hit || event.touches.length || !event.cancelable || event.defaultPrevented) return;
      const point = event.changedTouches[0];
      event.preventDefault(); // handle the tap once, without waiting for a synthetic click
      if (Math.hypot(point.clientX - hit.x, point.clientY - hit.y) > 12) return;
      // A programmatic click has no native focus transfer. Commit a title
      // edit before the navigation handler waits for pending local writes.
      if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      hit.button.click();
    };
    container.addEventListener('touchstart', start, { capture: true, passive: false });
    nav.addEventListener('touchmove', move, {passive: true});
    nav.addEventListener('touchend', end, {passive: false});
    nav.addEventListener('touchcancel', cancel);
    return () => {
      cancel();
      container.removeEventListener('touchstart', start, true);
      nav.removeEventListener('touchmove', move);
      nav.removeEventListener('touchend', end);
      nav.removeEventListener('touchcancel', cancel);
    };
  }, []);
  const active = tabs.find((t) => t.id === activeTabId);
  const destinations = tabs.filter((t) => t.isStaple);
  if (active && !active.isStaple) destinations.unshift(active);

  async function create() {
    if (creating.current) return;
    creating.current = true;
    flashUntil = performance.now() + 280;
    const button = add.current;
    if (button) {
      button.dataset.pressed = '';
      setTimeout(() => delete button.dataset.pressed, 280);
    }
    try {
      await onCreateNote();
    } finally {
      creating.current = false;
    }
  }

  return (
    <nav data-bottom-nav aria-label="Notebook" className="fixed inset-x-0 bottom-0 z-50 bg-bg-primary">
      <div ref={strip} data-nav-buffer aria-hidden="true" onMouseDown={(event) => event.preventDefault()} />
      <div className="border-t border-bg-secondary">
        <div
          className="grid items-center max-w-3xl mx-auto"
          style={{ gridTemplateColumns: `calc(100% / 7) repeat(${destinations.length - 1}, minmax(0, 1fr)) calc(100% / 7)` }}
        >
          <button ref={add} type="button" onClick={create} aria-label="Create new note" title="Create note"
            className="nav-create flex items-center justify-center">
            <span className="nav-add grid place-items-center text-white rounded-xl w-8 h-8">
              <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-7-7v14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/></svg>
            </span>
          </button>
          {destinations.map((tab) => {
            const label = tab.isStaple ? (short[tab.name] ?? tab.name) : tab.name;
            return (
              <button key={tab.id} type="button"
                onClick={() => { if (tab !== active) onTabClick(tab.id); }}
                aria-current={tab === active ? 'page' : undefined}
                title={tab.isStaple ? undefined : tab.name}
                className={'nav-destination min-w-0 flex flex-col items-center justify-center rounded-lg gap-0.5 text-text-secondary' +
                  (tab.isStaple && tab.name === 'More' ? ' nav-more' : '')}
              >
                <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  {icons[tab.isStaple ? label : 'note']}
                </svg>
                <span className="max-w-full truncate text-[10px] leading-3">{label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
