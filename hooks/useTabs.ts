import { useEffect, useState } from 'react';
import type { Tab } from '@/lib/types';
import { getTabs } from '@/lib/firebase/firestore';
import { stapleNames } from '@/lib/utils/noteHelpers';

function defaults(notebookId: string): Tab[] {
  return [...stapleNames, 'All Notes', 'More'].map((name, order) => ({
    notebookId, name, id: 'default-' + order, isLocked: true, isStaple: true,
    order, createdAt: new Date(), icon: ['✏️', '⏰', '📅', '📆', '📋', '⋯'][order],
  }));
}

// Navigation stays available while disconnected or waiting for server tabs.
export function useTabs({notebookId, defaultTabName = 'Scratch'}:
    {notebookId: string; defaultTabName?: string}) {
  const [tabs, setTabs] = useState<Tab[]>(() => defaults(notebookId));
  const [activeTabId, setActiveTabId] = useState('');
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      if (!notebookId || !navigator.onLine) return;
      try {
        const fetched = await getTabs(notebookId);
        const complete = defaults(notebookId).map(tab =>
          fetched.find(t => t.isStaple && t.name === tab.name) || tab);
        if (alive) setTabs(complete);
      } catch { /* Keep local navigation while reconnecting. */ }
    };
    void refresh();
    window.addEventListener('online', refresh);
    return () => {
      alive = false;
      window.removeEventListener('online', refresh);
    };
  }, [notebookId]);
  const getTabById = (id: string) => tabs.find(t => t.id === id);
  return { tabs, getTabById, setActiveTabId,
    activeTabId: activeTabId || tabs.find(t => t.name === defaultTabName)?.id || '' };
}
