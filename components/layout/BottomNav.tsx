'use client';

import { useEffect, useRef } from 'react';
import type { Tab } from '@/lib/types';

interface BottomNavProps {
  tabs: Tab[];
  activeTabId: string;
  onTabClick: (tabId: string) => void;
  onCreateNote: () => void | Promise<void>;
}

const short: Record<string, string> = { 'Long-term': 'Long', 'Short-Term': 'Short' };

export default function BottomNav({ tabs, activeTabId, onTabClick, onCreateNote }: BottomNavProps) {
  const creating = useRef(false);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const gap = strip.current;
    const nav = gap?.parentElement;
    if (!gap || !nav) return;
    const container = nav.closest<HTMLElement>('.editor-shell') ?? nav;
    // Browsers can retarget a near miss to a button or the editor above it.
    // Check the touch coordinate before the browser generates a click.
    const guard = (event: TouchEvent) => {
      if (event.touches.length !== 1 || !(event.target instanceof Element)) return;
      if (!nav.contains(event.target) && !event.target.closest('.writing-surface')) return;
      const y = event.touches[0].clientY;
      const { top, bottom } = gap.getBoundingClientRect();
      if (y >= top && y < bottom) {
        if (event.cancelable) event.preventDefault();
        event.stopPropagation();
      }
    };
    container.addEventListener('touchstart', guard, { capture: true, passive: false });
    return () => container.removeEventListener('touchstart', guard, true);
  }, []);
  const active = tabs.find((t) => t.id === activeTabId);
  const destinations = tabs.filter((t) => t.isStaple);
  if (active && !active.isStaple) destinations.unshift(active);
  const current = active ? destinations.indexOf(active) : -1;

  async function create() {
    if (creating.current) return;
    creating.current = true;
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
          style={{
            gridTemplateColumns:
              'calc(100% / 7) repeat(' + (destinations.length - 1) + ', minmax(0, 1fr)) calc(100% / 7)',
          }}
        >
          <button
            type="button"
            onClick={create}
            aria-label="Create new note"
            title="Create note"
            className="flex h-11 items-center justify-center"
          >
            <span className="nav-add grid place-items-center bg-green-600 text-white rounded-xl w-8 h-8 text-[26px] leading-none">
              +
            </span>
          </button>
          {destinations.map((tab, index) => {
            const label = tab.isStaple ? (short[tab.name] ?? tab.name) : tab.name;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  if (index !== current) onTabClick(tab.id);
                }}
                aria-current={index === current ? 'page' : undefined}
                title={tab.isStaple ? undefined : tab.name}
                className="nav-destination min-w-0 h-11 flex flex-col justify-center items-center rounded-lg gap-0.5 text-text-secondary"
              >
                <span aria-hidden className={tab.isStaple && tab.name === 'More' ? 'nav-more' : ''}>
                  {tab.icon}
                </span>
                <span className="max-w-full truncate text-[10px] leading-3">{label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
