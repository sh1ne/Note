// Emergency, read-only access to a Cloudflare archive if Firebase is unavailable.
// Run with your own authenticated Wrangler installation, outside the website.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const [namespace, localPath] = process.argv.slice(2);
if (!/^[a-f0-9]{32}$/.test(namespace ?? '') && !(namespace === 'NOTER_BACKUPS' && localPath)) {
  throw Error('Pass the 32-character Cloudflare KV namespace ID for NOTER_BACKUPS.');
}
const target = localPath ? ['--local', '--persist-to', localPath] : ['--remote'];
function read(...args) {
  return execFileSync('wrangler', ['kv', 'key', ...args, '--namespace-id', namespace, ...target], {
    maxBuffer: 26 * 1024 * 1024, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  });
}
const keys = JSON.parse(read('list', '--prefix', 'v1/'))
  .filter(k => /^v1\/[A-Za-z0-9_-]{1,128}\/[a-f0-9-]{36}$/.test(k.name) &&
    /^[a-f0-9]{64}$/.test(k.metadata?.sha) && Number.isFinite(Date.parse(k.metadata?.at)))
  .sort((a,b) => Date.parse(b.metadata.at) - Date.parse(a.metadata.at));
if (!keys.length) throw Error('No dated Noter archives found. Check the Cloudflare namespace.');
if (new Set(keys.map(k => k.name.split('/')[1])).size !== 1) throw Error('Multiple owners found. Stop and check the namespace.');
const version = keys[0];
let raw = read('get', version.name).trim();
for (const part of version.metadata.parts ?? []) {
  if (!/^[a-f0-9-]{36}$/.test(part)) throw Error('Invalid backup segment.');
  raw += read('get', version.name.slice(0, -36) + 'part-' + part).trim();
}
if (createHash('sha256').update(raw).digest('hex') !== version.metadata.sha)
  throw Error('The archive failed its integrity check. Nothing saved.');
const file = JSON.parse(raw);
if (file.format !== 'noter-1' || file.uid !== version.name.split('/')[1] || !file.box)
  throw Error('Unrecognized backup.');
const filename = 'Noter-' + new Date(version.metadata.at).toISOString().replace(/:/g, '-') + '.json';
writeFileSync(filename, raw, { flag: 'wx', mode: 0o600 });
console.log('Saved ' + filename + '. Open public/recover.html offline and select this file.');
