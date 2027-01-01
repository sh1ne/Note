import { useMemo } from 'react';
import { builtInTabs, type Tab } from '@/lib/types';

// These destinations are fixed routes. Their identity must stay the same
// across reconnects, notebook changes and duplicate or missing server tabs.
export function useTabs({
  notebookId,
  defaultTabName = 'Scratch',
}: {
  notebookId: string;
  defaultTabName?: string;
}) {
  const tabs = useMemo<Tab[]>(
    () =>
      builtInTabs.map(({ name, icon }, order) => ({
        notebookId,
        name,
        id: 'route:' + name,
        isLocked: true,
        isStaple: true,
        order,
        createdAt: new Date(0),
        icon,
      })),
    [notebookId],
  );
  return {
    tabs,
    getTabById: (id: string) => tabs.find((t) => t.id === id),
    activeTabId: tabs.find((t) => t.name === defaultTabName)?.id || '',
  };
}
