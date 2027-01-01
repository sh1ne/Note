import { useLayoutEffect, useSyncExternalStore } from 'react';

// Next route transitions can request server components. Notebook navigation
// only needs the local store, so let browser history drive the client shell.
function subscribe(change: () => void) {
  window.addEventListener('popstate', change);
  window.addEventListener('note-route', change);
  return () => {
    window.removeEventListener('popstate', change);
    window.removeEventListener('note-route', change);
  };
}
export function useRoute() {
  const href = useSyncExternalStore(subscribe, () => location.href, () => '');
  return href ? new URL(href) : null;
}
function change(url: string, replace: boolean) {
  if (!url.startsWith('/') || url.startsWith('//')) throw Error('Invalid notebook URL');
  if (url === '/login' || url === '/signup') return location.replace(url);
  if (location.pathname + location.search === url) return;
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  window.dispatchEvent(new Event('note-route'));
  window.scrollTo(0, 0);
}
export const navigate = {
  push: (url: string) => change(url, false),
  replace: (url: string) => change(url, true),
  back: () => history.back(),
};

// iOS may reuse a running Home Screen app without delivering the shortcut URL.
// Remember only the paired book's opaque slug. Never store its code or text.
export const installedPhone = () => (navigator as Navigator & { standalone?: boolean }).standalone === true;
const targetKey = (uid: string) => 'noter:widget-book:' + uid;
const optOutKey = (uid: string) => 'noter:resume-note:' + uid;

export function rememberWidgetBook(uid: string, slug: string | null) {
  if (!installedPhone()) return;
  try {
    if (slug) localStorage.setItem(targetKey(uid), slug);
    else localStorage.removeItem(targetKey(uid));
  } catch { /* the notebook can still open normally */ }
}

export function forgetDeletedWidgetBook(uid: string, slug?: string) {
  if (!slug || !installedPhone()) return;
  try {
    if (localStorage.getItem(targetKey(uid)) === slug) rememberWidgetBook(uid, null);
  } catch { /* storage may be unavailable */ }
}

export function scratchFirst(uid: string) {
  try { return localStorage.getItem(optOutKey(uid)) !== '1'; } catch { return false; }
}

export function setScratchFirst(uid: string, enabled: boolean) {
  if (enabled) localStorage.removeItem(optOutKey(uid));
  else localStorage.setItem(optOutKey(uid), '1');
}

export function useScratchLaunch(uid?: string) {
  useLayoutEffect(() => {
    if (!uid || !installedPhone()) return;
    function open() {
      if (!uid || document.hidden || !scratchFirst(uid)) return;
      // A file picker also backgrounds iOS. Don't leave a pending edit,
      // open confirmation, transfer, export, or restore behind.
      if (document.querySelector('[data-keep-open],dialog[open],[role="dialog"],[role="alertdialog"],input[type="file"]')) return;
      const slug = localStorage.getItem(targetKey(uid));
      if (slug && /^(my-notebook|book-[a-f0-9-]{36})$/.test(slug)) navigate.replace('/' + slug + '/scratch');
    }
    let away = document.hidden;
    function visibility() {
      if (document.hidden) { away = true; return; }
      if (!away) return;
      away = false;
      open();
    }
    function show(e: PageTransitionEvent) {
      if (e.persisted) visibility();
    }
    open();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pageshow', show);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pageshow', show);
    };
  }, [uid]);
}
