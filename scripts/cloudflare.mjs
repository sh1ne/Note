import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { access, copyFile, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Only select the public Firebase Web SDK settings. Never forward a JSON
// credential to Next.js or expose a build environment dump in a deployment.
const fields = {
  apiKey: 'API_KEY', authDomain: 'AUTH_DOMAIN', projectId: 'PROJECT_ID',
  storageBucket: 'STORAGE_BUCKET', messagingSenderId: 'MESSAGING_SENDER_ID', appId: 'APP_ID',
};
const env = { ...process.env, NOTER_EXPORT: 'pages' };
const json = env.NOTER_FIREBASE_WEB;
delete env.NOTER_FIREBASE_WEB;
if (json) {
  let config;
  try { config = JSON.parse(json); } catch {
    throw Error('NOTER_FIREBASE_WEB must contain the Firebase web app JSON.');
  }
  if (!config || typeof config !== 'object' || config.type || config.private_key || config.client_email)
    throw Error('Use only the public Firebase web app configuration.');
  for (const [field, name] of Object.entries(fields)) {
    if (typeof config[field] !== 'string' || !config[field].trim())
      throw Error('Missing Firebase web field ' + field);
    env['NEXT_PUBLIC_FIREBASE_' + name] = config[field];
  }
}
for (const name of Object.values(fields)) {
  if (!env['NEXT_PUBLIC_FIREBASE_' + name]) throw Error('Set NOTER_FIREBASE_WEB before building.');
}
if (env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === 'demo-note' &&
    (env.CF_PAGES || env.NOTER_LOCAL_TEST !== '1')) {
  throw Error('The emulator project is for local tests only.');
}
const require = createRequire(import.meta.url);
const build = spawnSync(process.execPath, [require.resolve('next/dist/bin/next'), 'build', '--webpack'],
  { env, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

// Cloudflare Pages uses index.html for deep links only without a root 404.
// Scope the error page to static assets so missing scripts never get the app.
await rename('out/404.html', 'out/_next/404.html');
await rm('out/404', { recursive: true, force: true });
await copyFile('cloudflare/_headers', 'out/_headers');
await writeFile('out/_redirects', '/signup /login 302\n');
for (const file of ['index.html', 'base/now.html', 'login.html', 'notebook.html', 'sw.js',
  'recover.html', 'icon-180.png', 'icon-192.png', 'icon-512.png']) await access('out/' + file);
const manifest = JSON.parse(await readFile('out/manifest.json', 'utf8'));
if (manifest.start_url !== '/base/now') throw Error('Unexpected Noter shortcut.');
console.log('Cloudflare Pages output verified in out/');
// A cached Home Screen launch must discover a new version even when the old
// HTML still registers the previous worker URL. Change the worker itself.
const shell = createHash('sha256').update(await readFile('out/index.html')).digest('hex');
const worker = await readFile('public/sw.js', 'utf8');
await writeFile('out/sw.js', worker.replace("const build = '';", `const build = '${shell}';`));
await copyFile('cloudflare/_worker.js', 'out/_worker.js');
await writeFile('out/_routes.json', JSON.stringify({version: 1, include: ['/api/backup', '/api/widget'], exclude: []}));
await import('./widget.mjs');
