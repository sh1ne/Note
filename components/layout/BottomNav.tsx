'use client';

import type { Tab } from '@/lib/types';

interface BottomNavProps {
  tabs: Tab[];
  activeTabId: string;
  onTabClick: (tabId: string) => void;
  onCreateNote: () => void;
}

const short: Record<string, string> = { 'Long-term': 'Long', 'Short-Term': 'Short' };

export default function BottomNav({ tabs, activeTabId, onTabClick, onCreateNote }: BottomNavProps) {
  // The editor already shows the current note. A duplicate tab squeezed out More.
  const destinations = tabs.filter((t) => t.isStaple).sort((a, b) => a.order - b.order);
  return (
    <nav
      data-bottom-nav
      aria-label="Notebook"
      className="fixed inset-x-0 bottom-0 z-50 bg-bg-primary border-t border-bg-secondary"
    >
      <div className="grid grid-cols-7 items-center max-w-3xl mx-auto">
        <button
          type="button"
          onClick={onCreateNote}
          aria-label="Create new note"
          title="Create note"
          className="flex h-11 items-center justify-center"
        >
          <span className="grid place-items-center bg-green-600 text-white rounded-xl w-8 h-8 text-2xl leading-none">
            +
          </span>
        </button>
        {destinations.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => onTabClick(tab.id)}
            aria-current={activeTabId === tab.id ? 'page' : undefined}
            className={
              'min-w-0 h-11 flex flex-col justify-center items-center rounded-lg gap-0.5 hover:bg-bg-secondary ' +
              (activeTabId === tab.id ? 'bg-bg-secondary text-text-primary' : 'text-text-secondary')
            }
          >
            <span aria-hidden className="text-lg leading-5">
              {tab.icon}
            </span>
            <span className="max-w-full truncate text-[10px] leading-3">{short[tab.name] ?? tab.name}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
