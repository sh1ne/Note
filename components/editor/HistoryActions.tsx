'use client';

import { useEditorState, type Editor } from '@tiptap/react';
import { undo, redo, undoDepth, redoDepth } from '@tiptap/pm/history';
import { useEffect, useRef, useState } from 'react';

export default function HistoryActions({ editor }: { editor: Editor }) {
  const available = useEditorState({
    editor,
    selector: ({ editor }) => ({
      Undo: undoDepth(editor.state) > 0,
      Redo: redoDepth(editor.state) > 0,
    }),
  });
  const [result, announce] = useState('');
  const controls = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    // Mobile browsers sometimes suppress the synthetic click directly after
    // a drag. Handle only stationary taps and prevent a second activation.
    let start: Touch | undefined;
    const down = (e: TouchEvent) => { start = e.touches.length === 1 ? e.touches[0] : undefined; };
    const end = (e: TouchEvent) => {
      const point = start;
      start = undefined;
      const finish = e.changedTouches[0];
      if (!point || !e.cancelable || e.defaultPrevented || e.touches.length ||
          finish.identifier !== point.identifier) return;
      e.preventDefault();
      if (Math.hypot(finish.clientX - point.clientX, finish.clientY - point.clientY) < 12)
        (e.currentTarget as HTMLButtonElement).click();
    };
    const buttons = controls.current.slice();
    for (const button of buttons) {
      button?.addEventListener('touchstart', down, { passive: true });
      button?.addEventListener('touchend', end, { passive: false });
    }
    return () => {
      for (const button of buttons) {
        button?.removeEventListener('touchstart', down);
        button?.removeEventListener('touchend', end);
      }
    };
  }, []);
  return (
    <>
      {(['Undo', 'Redo'] as const).map((action, i) => (
        <button
          ref={el => { controls.current[i] = el; }}
          key={action}
          type="button"
          title={action}
          aria-label={action}
          className="history-action"
          disabled={!available[action]}
          onMouseDown={e => e.preventDefault()}
          onClick={e => {
            if (editor.isDestroyed) return;
            const view = editor.view;
            const change = action === 'Undo' ? undo : redo;
            if (!change(view.state, view.dispatch)) return;
            view.focus();
            announce(action === 'Undo' ? 'Edit undone' : 'Edit redone');
            const button = e.currentTarget;
            button.getAnimations().forEach(animation => animation.cancel());
            button.animate(
              [{ background: '#78e1c4', color: '#062821' }, { background: '#78e1c4', color: '#062821', offset: 0.62 }, {}],
              {duration: 360},
            );
          }}
        >
          <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round"
            style={action === 'Redo' ? {transform: 'scaleX(-1)'} : undefined} aria-hidden="true">
            <path d="M8 4 3 9l5 5M3 9h12a5.5 5.5 0 0 1 0 11H9"/>
          </svg>
        </button>
      ))}
      <span className="sr-only" aria-live="polite">{result}</span>
    </>
  );
}
