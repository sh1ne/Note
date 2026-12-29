// Deterministic Worker tests. Test credentials are local, and no request leaves this process.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const script = await readFile(new URL('../cloudflare/_worker.js', import.meta.url));
const { default: worker } = await import('data:text/javascript;base64,' + script.toString('base64'));
const now = new Date('2026-01-01T00:00:00Z');
const DateClass = Date;
globalThis.Date = class extends DateClass {
  constructor(...args) {
    super(...(args.length ? args : [now.getTime()]));
  }
  static now() {
    return now.getTime();
  }
};
const uid = 'fixture';
const project = 'note-3cc91';
const claims = {
  sub: uid,
  aud: project,
  iss: 'https://securetoken.google.com/' + project,
  exp: 2100000000,
};
const token = 'Bearer test.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.test';
const header = { version: 1, check: 'test', salt: 'salt' };
const fixture = { format: 'noter-1', uid, header, box: 'a'.repeat(16) + '.' + 'b'.repeat(64) };
let broad = false;
globalThis.fetch = async (url, options) => {
  assert.equal(options.headers.Authorization, token);
  assert.equal(options.redirect, 'manual');
  if (url.endsWith('/noterSafety/blocked'))
    return broad
      ? Response.json({})
      : Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 });
  assert(url.endsWith('/noterKeys/' + uid));
  return Response.json({
    fields: {
      version: { integerValue: '1' },
      salt: { stringValue: header.salt },
      check: { stringValue: header.check },
    },
  });
};
const values = new Map();
let fail = false;
const env = {
  NOTER_BACKUPS: {
    async put(key, value, { metadata }) {
      if (fail) throw Error('Unavailable');
      assert(!values.has(key));
      values.set(key, { value, metadata });
    },
    async list({ prefix }) {
      assert.equal(prefix, 'v1/fixture/');
      return { list_complete: true, keys: [...values].map(([name, { metadata }]) => ({ name, metadata })) };
    },
    async delete(key) {
      values.delete(key);
    },
    async getWithMetadata(key) {
      return values.get(key) || {};
    },
  },
};
const call = (path = '', record, revision = 0) => {
  const body = record && JSON.stringify(record);
  return worker.fetch(
    new Request('https://example.test/api/backup' + path, {
      method: body ? 'POST' : 'GET',
      body,
      headers: {
        Authorization: token,
        'Content-Type': 'application/json',
        'Content-Length': String(body?.length || 0),
        'X-Noter-Revision': String(revision).padStart(64, '0'),
      },
    }),
    env,
  );
};
broad = true;
assert.equal((await call()).status, 401);
broad = false;
assert.equal((await call('', { ...fixture, box: 'plain text' })).status, 400);
assert.equal((await call('', { ...fixture, uid: 'other' })).status, 400);
assert.equal((await call('', { ...fixture, header: { ...header, salt: 'other' } })).status, 400);
for (let i = 0; i < 100; i++) {
  now.setUTCHours(now.getUTCHours() + 6);
  assert.equal((await call('', fixture, i)).status, 201);
}
const versions = await (await call()).json();
assert(versions.length <= 20);
assert.equal(new Set(versions.map((v) => v.at.slice(0, 10))).size, 14);
assert.deepEqual(
  versions.slice(0, 6).map((v) => Number(v.revision)),
  [99, 98, 97, 96, 95, 94],
);
assert.equal((await call('', fixture, 99)).status, 200);
assert.deepEqual(await (await call('?id=' + versions[0].id)).json(), fixture);
fail = true;
assert.equal((await call('', fixture, 100)).status, 503);
assert.deepEqual(await (await call()).json(), versions);
values.get('v1/fixture/' + versions[0].id).value += 'corrupt';
assert.equal((await call('?id=' + versions[0].id)).status, 502);
console.log(
  'PASS backup rotation, duplicate suppression, failed uploads, corrupt downloads and access checks',
);
