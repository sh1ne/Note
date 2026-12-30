import { useEffect, useState } from 'react';
import { useBook } from './Book';

export default function WidgetSetup() {
  const { widget } = useBook();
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
    <p>Anyone who sees your Home Screen can read the first four nonempty Scratch lines. Updates can lag.</p>
    <p>1. In <a className="underline" target="_blank" rel="noopener noreferrer"
        href="https://apps.apple.com/us/app/scriptable/id1405459188">Scriptable</a>, tap + and paste the script. Name it Scratch.</p>
    <button className={button} disabled={!script} onClick={() => copy(script, 'Script')}>Copy script</button>
    <p>2. {!widget.code && 'Enable the preview. '}Copy the private code, run Scratch in Scriptable and paste the code. Tap Pair.</p>
    <div className="flex items-center flex-wrap gap-3">
      {widget.code && <button className={button} disabled={widget.busy}
        onClick={() => copy(widget.code!, 'Pairing code')}>Copy pairing code</button>}
      <button className={widget.code ? 'min-h-11 underline' : button}
        disabled={widget.busy || !widget.loaded || (!widget.code && !widget.available)}
        onClick={() => { setMessage(''); void widget.toggle(); }}>
        {widget.busy ? 'Please wait…' : widget.code ? 'Turn off' : 'Enable preview'}
      </button>
    </div>
    {message && <p aria-live="polite">{message}</p>}
    {(widget.failed || (!script && message)) && <button className="min-h-11 underline"
      onClick={() => { setMessage(''); setRetry(retry + 1); widget.refresh(); }}>Check connection and retry</button>}
    <p>3. Add the medium Scriptable widget. Hold it, tap Edit Widget and select Scratch.</p>
  </>;
}
