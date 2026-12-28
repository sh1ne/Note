import { useSyncExternalStore } from 'react';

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
