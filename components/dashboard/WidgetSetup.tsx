import { useEffect, useState } from 'react';
import { installedPhone, scratchFirst, setScratchFirst } from '@/lib/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { useBook } from './Book';

const launch = 'webapp://noter.ryankrajniak.com/base/now';
const shortcut = 'shortcuts://run-shortcut?name=Open%20Noter';

export default function WidgetSetup() {
  const { widget, sync } = useBook();
  const { user } = useAuth();
  const [startOnScratch, setStartOnScratch] = useState(() => !!user && installedPhone() && scratchFirst(user.uid));
  const [script, setScript] = useState('');
  const [message, setMessage] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/noter-widget.js', { signal: controller.signal, redirect: 'error', cache: 'no-store' })
      .then(r => r.ok ? r.text() : '')
      .then(text => {
        if (!text.startsWith('// Noter Scratch for Scriptable')) throw Error();
        setScript(text);
      }).catch(() => { if (!controller.signal.aborted) setMessage('Script unavailable.'); });
    return () => controller.abort();
  }, [retry]);

  if (!widget) return null;
  async function copy(value: string, what: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(what + ' copied');
    } catch {
      setMessage('Allow clipboard access, then tap again.');
    }
  }
  const button = 'min-h-11 rounded-xl bg-bg-primary px-4 font-semibold disabled:opacity-50';
  return <>
    <p>Anyone who sees your Home Screen can read this Scratch preview.</p>
    {widget.code && user && installedPhone() && <label className="flex min-h-11 items-center gap-2">
      <input type="checkbox" checked={startOnScratch} onChange={e => {
        try {
          setScratchFirst(user.uid, e.target.checked);
          setStartOnScratch(e.target.checked);
        } catch { setMessage('Could not save the setting on this phone.'); }
      }} />
      Open Scratch whenever Noter opens on this iPhone
    </label>}
    {widget.code && <>
      <button className={button} disabled={widget.busy || !widget.available || sync.status !== 'Synced: Firebase'}
        onClick={async () => {
          setMessage('Updating…');
          setMessage(await widget.updateNow() ? 'Preview ready. Tap ↻ on the widget.' : 'Could not update. Try again.');
        }}>Update preview</button>
      {!widget.available && <p>Open the notebook paired with the widget to update it.</p>}
    </>}
    {message && <p aria-live="polite">{message}</p>}
    {widget.code
      ? <p>To update the widget, replace the script in Scriptable → Scratch. Your pairing stays active.</p>
      : <p>In <a className="underline" target="_blank" rel="noopener noreferrer"
          href="https://apps.apple.com/us/app/scriptable/id1405459188">Scriptable</a>, tap + and paste the script. Name it Scratch.</p>}
    <button className={button} disabled={!script} onClick={() => copy(script, 'Script')}>Copy script</button>
    {widget.code && <details>
      <summary className="cursor-pointer py-3">Widget opens Scriptable?</summary>
      <ol className="list-decimal pl-5 space-y-3">
        <li>In Apple Shortcuts, create <strong>Open Noter</strong>. Add <strong>Open URLs</strong> and paste the app link.
          <div><button className="min-h-11 underline" onClick={() => copy(launch, 'App link')}>Copy app link</button></div>
        </li>
        <li>Run it in Shortcuts. Once the installed Noter opens, return here and try the same link the widget uses.
          <div><a className="inline-flex items-center min-h-11 underline" href={shortcut}>Test shortcut</a></div>
        </li>
        <li>Hold the widget → Edit “Scriptable”. Replace the entire Parameter with <strong>shortcut</strong>. Tap outside, then tap ↻ and try the note text.</li>
      </ol>
    </details>}
    {!widget.code && <p>Enable the preview. Copy the private code, run Scratch in Scriptable and paste the code. Tap Pair.</p>}
    <div className="flex items-center flex-wrap gap-3">
      {widget.code && <button className={button} disabled={widget.busy}
        onClick={() => copy(widget.code!, 'Pairing code')}>Copy pairing code</button>}
      <button className={widget.code ? 'min-h-11 underline' : button}
        disabled={widget.busy || !widget.loaded || (!widget.code && !widget.available)}
        onClick={() => { setMessage(''); void widget.toggle(); }}>
        {widget.busy ? 'Please wait…' : widget.code ? 'Turn off' : 'Enable preview'}
      </button>
    </div>
    {widget.code && <p>New phone? Run Scratch and paste the pairing code. Add the medium Scriptable widget and select Scratch.</p>}
    {(widget.failed || (!script && message)) && <button className="min-h-11 underline"
      onClick={() => { setMessage(''); setRetry(retry + 1); widget.refresh(); }}>Check connection and retry</button>}
  </>;
}
