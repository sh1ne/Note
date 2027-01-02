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
const header = { version: 1, salt: 'salt', check: 'test' };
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
      if (value instanceof ReadableStream) value = await new Response(value).text();
      values.set(key, { value, metadata });
    },
    async get(key, type) {
      assert.equal(type, 'stream');
      return values.has(key) ? new Response(values.get(key).value).body : null;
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
assert.equal(versions[0].bytes, Buffer.byteLength(JSON.stringify(fixture)));
assert.equal((await call('', {...fixture, box: 'a'.repeat(24 * 1024 * 1024)}, 110)).status, 413);
console.log('PASS measured archive size and rejected over-limit upload without rotation');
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

// Split the same encrypted JSON without parsing a huge box in the Worker.
// Each segment must be read back before an index can become visible.
fail = false;
const MiB = 1024 * 1024;
const keyOf = id => 'v1/fixture/part-' + id;
const stage = async (text, revision) => {
  const response = await worker.fetch(new Request('https://example.test/api/backup?part', {
    method: 'POST', body: text, headers: {
      Authorization:token, 'Content-Type':'application/json',
      'Content-Length':String(text.length),'X-Noter-Revision':String(revision).padStart(64,'0'),
    },
  }), env);
  assert.equal(response.status,201);
  assert.equal(await response.text(),text);
  return response.headers.get('X-Noter-Part');
};
const hashText = async raw => Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))).toString('hex');
const start = { ...fixture, box: fixture.box.slice(0,81) };
const first = JSON.stringify(start).slice(0,-2);
const last = 'C'.repeat(20*MiB-first.length-2) + '"}';
const other = 'D'.repeat(20*MiB);
const parts = [await stage(other,101),await stage(last,101)];
const body = first + other + last;
const index = { ...start, parts, bytes:body.length, sha:await hashText(body), headSha:await hashText(first) };
assert.equal(index.bytes,40*MiB);
assert.deepEqual(await (await call()).json(),versions);
assert.equal((await call('',index,102)).status,409);
assert.equal((await call('',{...index,headSha:'wrong'},101)).status,400);
assert.equal((await call('',{...index,parts:[parts[1],parts[1]]},101)).status,400);
assert.equal((await call('',{...index,bytes:body.length-1},101)).status,400);
const extra = await stage(last+'a',101);
assert.equal((await call('',{...index,parts:[parts[0],extra],bytes:body.length+1},101)).status,413);
fail=true;
assert.equal((await call('',index,101)).status,503);
fail=false;
assert.deepEqual(await (await call()).json(),versions);
// The index can reach a location that hasn't seen the last part yet.
// Publishing must be retryable without losing a previous restore point.
const pendingPart=values.get(keyOf(parts[0]));
values.delete(keyOf(parts[0]));
assert.equal((await call('',index,101)).status,409);
assert.deepEqual(await (await call()).json(),versions);
values.set(keyOf(parts[0]),pendingPart);
now.setUTCMinutes(now.getUTCMinutes()+1);
const committed=await call('',index,101);
assert.equal(committed.status,201);
const saved=await committed.json();
const readPath='?id='+saved.id;
assert.equal(await (await call(readPath)).text(),body);
const record=values.get(keyOf(parts[1]));
values.delete(keyOf(parts[1]));
assert.equal((await call(readPath)).status,502);
values.set(keyOf(parts[1]),record);
const repeated='v1/fixture/'+crypto.randomUUID();
values.set(repeated,structuredClone(values.get('v1/fixture/'+saved.id)));
assert.equal((await (await call()).json()).filter(v=>v.revision===saved.revision).length,1);
values.delete(repeated);
for(let i=102;i<121;i++) {
  now.setUTCDate(now.getUTCDate()+1);
  assert.equal((await call('',fixture,i)).status,201);
}
assert(!values.has(keyOf(extra)));
assert(!values.has(keyOf(parts[0])) && !values.has(keyOf(parts[1])));
assert.equal(new Set((await (await call()).json()).map(v=>v.at.slice(0,10))).size,14);
console.log('PASS 40 MiB, over-limit, interrupted and missing parts, duplicate choices, rotation and cleanup');

// The preview shares a KV binding with archives, never keys or read credentials.
const widgetStore = new Map();
const sandbox = { NOTER_BACKUPS: {
  get: key => JSON.parse(widgetStore.get(key) ?? 'null'),
  put: (key, value) => { widgetStore.set(key, value); },
  delete: key => widgetStore.delete(key),
}};
const credential = btoa('f'.repeat(32));
const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(credential));
const payload = { id: Buffer.from(hash).toString('hex'), box: fixture.box, wrapped: fixture.box, revision: 2 };
const viewer = { 'X-Noter-Widget': credential };
const api = (method, data, headers = {Authorization: token}) => {
  const body = data && JSON.stringify(data);
  return worker.fetch(new Request('https://example.test/api/widget', { method, body, headers: {
    ...headers, 'Content-Type': 'application/json', 'Content-Length': String(body?.length || 0),
  } }), sandbox);
};
assert.equal((await api('GET', null, {})).status,401);
assert.equal((await api('POST',payload,{Authorization:token,Origin:'https://other.test'})).status,403);
assert.equal((await api('POST',{...payload,box:'Read my notes'})).status,400);
assert.equal((await api('PUT',payload)).status,409);
broad = true;
assert.equal((await api('POST',payload)).status,401);
broad = false;
assert.equal((await api('POST',payload)).status,200);
assert.equal((await api('POST',payload)).status,409);
assert([...widgetStore.keys()].every(key => key.startsWith('scratch/')));
assert.deepEqual(await (await api('GET')).json(), { wrapped: fixture.box, revision:2, format:1 });
assert.equal((await api('GET',null,{'X-Noter-Widget':btoa('z'.repeat(32))})).status,401);
for (const method of ['POST','PUT','DELETE'])
  assert.equal((await api(method,payload,viewer)).status,401);
assert.equal((await api('PUT',{...payload, revision:1,box:fixture.box+'aaaa'})).status,200);
assert.deepEqual(await (await api('GET',null,viewer)).json(), {box:fixture.box});
const upgraded = { ...payload, format:2, box: fixture.box + 'aaaa' };
assert.equal((await api('PUT',upgraded)).status,200);
assert.equal((await api('GET')).status,200);
assert.deepEqual(await (await api('GET',null,viewer)).json(), {box:upgraded.box});
await api('PUT',payload);
assert.deepEqual(await (await api('GET',null,viewer)).json(), {box:upgraded.box});
const numbered = { ...payload, format:3, box: fixture.box + 'bbbb' };
assert.equal((await api('PUT',numbered)).status,200);
await api('PUT',upgraded);
assert.deepEqual(await (await api('GET',null,viewer)).json(), {box:numbered.box});
assert.equal((await (await api('GET')).json()).format,3);
const changed = fixture.box + 'cccc';
assert.equal((await api('PUT',{...payload,revision:3,box:changed})).status,200);
assert.deepEqual(await (await api('GET',null,viewer)).json(), {box:changed});
assert.equal((await api('DELETE')).status,200);
assert.equal(widgetStore.size,0);
assert.equal((await api('GET',null,viewer)).status,401);
assert.equal((await api('PUT',payload)).status,409);
console.log('PASS widget access, scope, stale updates, revocation and backup separation');
