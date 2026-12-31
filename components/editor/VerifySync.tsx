import { useEffect, useRef, useState } from 'react';
import SyncStatus from '@/components/common/SyncStatus';
import { verifyNote } from '@/lib/firebase/verifyNote';
import type { Note } from '@/lib/types';

// Mounted only for the exact synced version. Edits and disconnects remove
// both a previous result and the ability to report a late success.
export default function VerifySync({ note }: { note: Note }) {
  const [result, setResult] = useState<'checking' | 'failed' | number>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (typeof result !== 'number') return;
    const timer = setTimeout(() => setResult(undefined), 5000);
    return () => clearTimeout(timer);
  }, [result]);

  async function verify() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setResult('checking');
    const timer = setTimeout(() => {
      controller.abort();
      request.current = null;
      setResult('failed');
    }, 30000);
    try {
      const count = await verifyNote(note, controller.signal);
      if (!controller.signal.aborted) setResult(count);
    } catch {
      if (!controller.signal.aborted) setResult('failed');
    } finally {
      clearTimeout(timer);
      if (request.current === controller) request.current = null;
    }
  }
  return <button type="button" className="min-h-9 px-1" title="Verify note and photos on Firebase"
    disabled={result === 'checking'} onMouseDown={e => e.preventDefault()} onClick={verify}>
    {result === undefined ? <SyncStatus status="Synced: Firebase" /> :
      <span role="status" className={`text-xs ${result === 'failed' ? 'text-orange-500' :
        result === 'checking' ? 'text-text-secondary' : 'text-green-500'}`}>
        {result === 'checking' ? 'Checking Firebase…' : result === 'failed' ? 'Unverified · Retry' :
          result === 0 ? '✓ Note verified' : `✓ Verified · ${result} photo${result === 1 ? '' : 's'}`}
      </span>}
  </button>;
}
