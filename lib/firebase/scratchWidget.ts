import { rememberWidgetBook } from '../navigation';
import { useEffect, useRef, useState } from 'react';
import { gcm } from '@noble/ciphers/aes.js';
import type { Note } from '../types';
import { as64, bytes64, seal, unlocked, unseal } from '../vault';
import { widgetPreview } from './widgetPreview';
import { ownerRequest, sha } from './ownerRequest';

type Pair = { code: string; note: string };
type Active = Pair & { revision: number };
const label = 'scratch-widget:v1';
const formatVersion = 3;
const random = () => as64(crypto.getRandomValues(new Uint8Array(32)));

async function request(uid: string, method: string, signal: AbortSignal, data?: object) {
  const res = await ownerRequest(uid, '/api/widget', signal, {
    method, body: data && JSON.stringify(data), keepalive: method === 'PUT',
  });
  if (!res.ok || signal.aborted || !unlocked(uid)) throw Error('Widget unavailable');
  return await res.json() as { wrapped?: string; revision: number; format?: number };
}

// Bind to one specific staple. Only a bounded text preview leaves the app,
// encrypted with a separate key that cannot open any notebook or backup.
async function publish(uid: string, pair: Pair, note: Note, slug: string, signal: AbortSignal, create = false) {
  if (note.userId !== uid || pair.note !== note.id || note.deletedAt || note.isArchived ||
      note.tabId !== 'staple' || note.title !== 'Scratch') throw Error('Scratch unavailable');
  const [token, secret] = pair.code.split('.');
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const cipher = gcm(bytes64(secret), nonce).encrypt(widgetPreview(note.content, slug));
  const body = {
    id: await sha(token), format: formatVersion, revision: note.revision ?? 0,
    box: as64(nonce) + '.' + as64(cipher),
    wrapped: create ? seal(label, pair) : undefined,
  };
  return request(uid, create ? 'POST' : 'PUT', signal, body);
}

export function useScratchWidget(uid: string, slug: string, synced: boolean, server?: ReadonlyMap<string, Note>) {
  const [active, setActive] = useState<Active | null>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const ready = !!server;
  const lastWrite = useRef(-Infinity);
  const action = useRef<AbortController | null>(null);
  const note = server && (active ? server.get(active.note) :
    [...server.values()].find(n => n.tabId === 'staple' && n.title === 'Scratch'));

  useEffect(() => {
    if (active === null) rememberWidgetBook(uid, null);
    else if (active && note?.title === 'Scratch' && note.tabId === 'staple') rememberWidgetBook(uid, slug);
  }, [uid, slug, active, note?.title, note?.tabId]);

  useEffect(() => {
    const refresh = () => retry(n => n + 1);
    window.addEventListener('online', refresh);
    const resume = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', resume);
      action.current?.abort();
    };
  }, []);

  // Read the wrapped pairing on launch, resume or reconnect. Never block
  // opening, saving, Firebase receipts or backup rotation on a widget request.
  useEffect(() => {
    if (!ready || !navigator.onLine) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    request(uid, 'GET', signal).then(({ wrapped, revision, format }) => {
      if (signal.aborted || action.current) return;
      setActive(wrapped ? { ...unseal<Pair>(label, wrapped), revision: format === formatVersion ? revision : -1 } : null);
      setFailed(false);
    }).catch(() => {
      if (signal.aborted) return;
      setFailed(true);
      timer = window.setTimeout(() => retry(n => n + 1), 60000);
    });
    return () => { controller.abort(); clearTimeout(timer); };
  }, [uid, ready, attempt]);

  useEffect(() => {
    // Skip intermediate receipts while the owner is still typing. Otherwise
    // the cooldown can leave an incomplete preview after a rapid series of edits.
    if (!synced || !active || !note || busy || !navigator.onLine || (note.revision ?? 0) <= active.revision) return;
    const controller = new AbortController();
    const { signal } = controller;
    let started = false;
    const send = async () => {
      if (started || signal.aborted || action.current) return;
      started = true;
      try {
        const { revision } = await publish(uid, active, note, slug, signal);
        if (signal.aborted) return;
        lastWrite.current = performance.now();
        setActive({ ...active, revision });
        setFailed(false);
      } catch {
        if (!signal.aborted) {
          setFailed(true);
          lastWrite.current = performance.now();
          retry(n => n + 1);
        }
      }
    };
    // Only publish changed, confirmed versions. Leaving Noter for the
    // Home Screen gets priority over the normal typing debounce.
    const flush = () => {
      if (document.hidden && performance.now() - lastWrite.current > 1100) void send();
    };
    const timer = window.setTimeout(send, Math.max(1200, lastWrite.current + 15000 - performance.now()));
    document.addEventListener('visibilitychange', flush);
    flush();
    return () => {
      document.removeEventListener('visibilitychange', flush);
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, note, slug, uid, busy, synced]);

  // Bypass the normal write cooldown only on an explicit refresh. A matching
  // revision is a no-op at the Worker, including on repeated taps.
  async function updateNow() {
    if (action.current || !active || !note || !synced) return false;
    const controller = new AbortController();
    action.current = controller;
    setBusy(true);
    try {
      const { revision } = await publish(uid, active, note, slug, controller.signal);
      lastWrite.current = performance.now();
      setActive({ ...active, revision });
      setFailed(false);
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      action.current = null;
      setBusy(false);
    }
  }

  async function toggle() {
    if (action.current || active === undefined || (!active && !note)) return;
    const controller = new AbortController();
    action.current = controller;
    setBusy(true);
    try {
      if (active) {
        await request(uid, 'DELETE', controller.signal);
        setActive(null);
      } else if (note) {
        const pair = { note: note.id, code: random() + '.' + random() };
        const { revision } = await publish(uid, pair, note, slug, controller.signal, true);
        setActive({ ...pair, revision });
      }
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      action.current = null;
      setBusy(false);
    }
  }
  return { code: active?.code, busy, failed, toggle, updateNow, refresh: () => retry(n => n + 1),
    loaded: active !== undefined, available: !!note };
}
