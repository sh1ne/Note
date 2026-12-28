import { useCallback } from 'react';
import { Tab } from '@/lib/types';
import { navigate } from '@/lib/navigation';
import { createSlug } from '@/lib/utils/slug';

export function useTabNavigation({ notebookSlug }: {notebookSlug: string; notebookId: string; userId: string}) {
  const navigateToTab = useCallback((tab: Tab) => {
    if (!tab.isStaple) return; // The only regular tab in the bar is the open note.
    const route = tab.name === 'All Notes' ? '?view=all-notes' : '/' + createSlug(tab.name);
    navigate.push('/' + notebookSlug + route);
  }, [notebookSlug]);
  return { navigateToTab };
}
