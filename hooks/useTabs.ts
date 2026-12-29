import { useMemo } from 'react';
import type { Tab } from '@/lib/types';
import { stapleNames } from '@/lib/utils/noteHelpers';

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
      [...stapleNames, 'All Notes', 'More'].map((name, order) => ({
        notebookId,
        name,
        id: 'route:' + name,
        isLocked: true,
        isStaple: true,
        order,
        createdAt: new Date(0),
        icon: ['✏️', '⏰', '📅', '📆', '📋', '⋯'][order],
      })),
    [notebookId],
  );
  return {
    tabs,
    getTabById: (id: string) => tabs.find((t) => t.id === id),
    activeTabId: tabs.find((t) => t.name === defaultTabName)?.id || '',
  };
}
