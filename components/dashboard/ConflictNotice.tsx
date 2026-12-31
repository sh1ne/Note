'use client';

import { useEffect, useMemo, useState } from 'react';
import { navigate } from '@/lib/navigation';
import { notePath } from '@/lib/utils/noteHelpers';
import type { Note } from '@/lib/types';

// A sync event is local to the uploading tab and can fire before Book mounts.
// The durable copy also reaches the other device, including after a reload.
// Use its generated ID, tab and suffix together, never a substring of a title.
const key = (note: Note) => 'noter:reviewed:' + note.userId + ':' + note.id;
function pending(note: Note) {
  if (note.deletedAt || note.tabId !== 'tab-' + note.id ||
      !note.title.endsWith(' (conflict copy ' + note.id.slice(0, 8) + ')')) return false;
  try { return !localStorage.getItem(key(note)); } catch { return true; }
}

export default function ConflictNotice({ notes, slug }: { notes: Note[]; slug: string }) {
  const [seen, setSeen] = useState<Set<string>>(() => new Set());
  const copy = useMemo(() => notes.find(n => !seen.has(n.id) && pending(n)), [notes, seen]);
  useEffect(() => {
    if (!copy) return;
    const reviewed = (event: StorageEvent) => {
      if (event.key === key(copy) && event.newValue) setSeen(prev => new Set(prev).add(copy.id));
    };
    window.addEventListener('storage', reviewed);
    return () => window.removeEventListener('storage', reviewed);
  }, [copy]);

  if (!copy) return null;
  function dismiss(note: Note) {
    setSeen(prev => new Set(prev).add(note.id));
    try { localStorage.setItem(key(note), '1'); } catch { /* dismissed for this session */ }
  }
  return <div role="alert" className="shrink-0 flex flex-wrap items-center gap-x-3 px-3 bg-gray-900 text-amber-200 text-sm">
    <span className="flex-1 min-w-32">Edited on two devices. Both versions kept.</span>
    <button className="min-h-11 underline" onClick={() => {
      dismiss(copy);
      navigate.push(notePath(slug, copy));
    }}>Open copy</button>
    <button className="min-h-11 underline" onClick={() => dismiss(copy)}>Dismiss</button>
  </div>;
}
