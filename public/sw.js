// Install the HTML and its hashed dependencies together. Never cache private
// Firebase responses or substitute HTML for a React Server Component request.
const build = '';
const version = build || new URL(self.location.href).searchParams.get('v') || 'initial';
const name = 'note-shell-' + version;
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name);
    const page = await fetch('/', { cache: 'reload' });
    if (!page.ok || !page.headers.get('content-type')?.includes('text/html')) throw Error('No shell');
    const html = await page.clone().text();
    const assets = new Set(['/favicon.svg', '/manifest.json', '/icon-180.png', '/icon-192.png', '/icon-512.png', '/recover.html']);
    for (const match of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)) {
      assets.add(match[1].replaceAll('&amp;', '&'));
    }
    if (assets.size <= 6) throw Error('Incomplete shell');
    await cache.addAll([...assets]);
    await cache.put('/', page);
    // Do not reload editors during an upgrade.
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key !== name && /^(note-app-|note-shell-)/.test(key)) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/') || request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname === '/recover.html' || url.pathname === '/recover') {
    // Pages canonicalizes /recover.html to /recover. A cached redirected
    // response cannot be replayed directly to a navigation or download.
    event.respondWith((async () => {
      const saved = await (await caches.open(name)).match('/recover.html', { ignoreVary: true });
      if (!saved) return fetch(request);
      if (!saved.redirected) return saved;
      const headers = new Headers(saved.headers);
      headers.delete('content-encoding');
      headers.delete('content-length');
      return new Response(saved.body, { headers });
    })());
  } else if (request.mode === 'navigate' && !['/login', '/signup'].includes(url.pathname)) {
    event.respondWith((async () => {
      // Installed launch routes already have a complete versioned shell.
      // Only public assets come from this cache. Authentication, key checks
      // and Firebase reads still run in the page. Respect explicit reloads.
      const launch = url.pathname === '/base/now' || /^\/(my-notebook|book-[a-f0-9-]{36})\/scratch$/.test(url.pathname);
      if (build && launch && !url.search && request.cache !== 'reload' && request.cache !== 'no-cache') {
        const shell = await caches.open(name).then(c => c.match('/', { ignoreVary: true })).catch(() => null);
        if (shell) return shell;
      }
      try {
        // A stalled connection should not delay an already installed notebook.
        const network = fetch(request);
        const first = await Promise.race([network, new Promise(resolve => setTimeout(resolve, 1200))]);
        if (first && first.ok) return first;
        return (await (await caches.open(name)).match('/', {ignoreVary: true})) || first || await network;
      } catch {
        return (await (await caches.open(name)).match('/', {ignoreVary: true})) || Response.error();
      }
    })());
  } else if (url.pathname.startsWith('/_next/static/') || ['/manifest.json', '/favicon.svg', '/icon-180.png', '/icon-192.png', '/icon-512.png'].includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(name);
      const hit = await cache.match(request, {ignoreVary: true});
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone()).catch(() => {});
      return response;
    })());
  }
});
