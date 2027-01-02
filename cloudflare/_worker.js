// Only backups and the optional Scratch widget run on Pages Functions. No admin credentials or decryption keys.
const project = 'note-3cc91';
const documents =
  'https://firestore.googleapis.com/v1/projects/' + project + '/databases/(default)/documents/';
const headers = {
  'Cache-Control': 'private, no-store',
  'Content-Type': 'application/json',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
const reply = (status, data = {}) => new Response(JSON.stringify(data), { status, headers });
// Twenty dated copies plus space to write a new one before retiring old copies.
// Keep one-value uploads compatible with older installed clients.
const MiB = 1024 * 1024;
const partSize = 20 * MiB;
const maxBytes = 2 * partSize;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const attachment = { ...headers, 'Content-Disposition': 'attachment; filename="noter-backup.json"' };

async function owner(request) {
  const authorization = request.headers.get('Authorization') || '';
  if (!authorization.startsWith('Bearer ') || authorization.length > 8192) return;
  // The untrusted subject only selects the path. Firestore verifies the token
  // signature and owner-only rules before any KV operation is permitted.
  let uid;
  try {
    const payload = authorization.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(payload));
    uid = claims.sub;
    if (
      typeof uid !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(uid) ||
      claims.aud !== project ||
      claims.iss !== 'https://securetoken.google.com/' + project ||
      !(claims.exp > Date.now() / 1000)
    )
      return;
  } catch {
    return;
  }
  const get = (path) =>
    fetch(documents + path, {
      headers: { Authorization: authorization },
      redirect: 'manual',
      cache: 'no-store',
    });
  const key = await get('noterKeys/' + uid);
  if (!key.ok) return;
  const { fields } = await key.json();
  if (fields?.version?.integerValue !== '1' || !fields.salt?.stringValue || !fields.check?.stringValue)
    return;
  const blocked = await get('noterSafety/blocked');
  if (blocked.status !== 403 || (await blocked.json()).error?.status !== 'PERMISSION_DENIED') return;
  return { uid, header: { version: 1, salt: fields.salt.stringValue, check: fields.check.stringValue } };
}

async function digest(raw) {
  const bytes = await crypto.subtle.digest('SHA-256', typeof raw === 'string' ? new TextEncoder().encode(raw) : raw);
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Keep six recent versions and the first version on each of fourteen active UTC
// days. No expiration while away, and no rotation until a new write succeeds.
function rotation(versions) {
  const days = new Set(
    versions
      .map((v) => v.at.slice(0, 10))
      .slice()
      .reverse(),
  );
  const anchors = new Set(
    [...days].slice(-14).map((day) => versions.filter((v) => v.at.startsWith(day)).at(-1).id),
  );
  return versions.slice(6).filter((v) => !anchors.has(v.id));
}

// Large archives are already encrypted. Stream each part back from KV so
// the owner can compare every byte BEFORE publishing the dated entry.
// Unsaved parts are invisible to both the version picker and rotation.
async function stage(request, store, prefix, revision, bytes) {
  if (bytes > partSize) return reply(413);
  const id = crypto.randomUUID();
  const name = prefix + 'part-' + id;
  const metadata = { at: new Date().toISOString(), revision, bytes };
  try {
    await store.put(name, request.body, { metadata });
  } catch (error) {
    // A full namespace must be able to recover from interrupted uploads
    // even when there is no room left to publish the next version.
    const list = await store.list({ prefix });
    if (list.list_complete) await sweep(store, prefix, list.keys);
    throw error;
  }
  const value = await store.get(name, 'stream');
  if (!value) return reply(503);
  return new Response(value, { status: 201, headers: {
    ...headers, 'Content-Type': 'application/octet-stream', 'X-Noter-Part': id,
  } });
}

async function sweep(store, prefix, keys) {
  const used = new Set(keys.flatMap(k => k.metadata?.parts ?? []));
  for (const { name, metadata } of keys) {
    if (name.startsWith(prefix + 'part-') && !used.has(name.slice(prefix.length + 5)) &&
        Date.now() - Date.parse(metadata?.at) > 86400000)
      await store.delete(name).catch(() => {});
  }
}

async function download(store, prefix, id) {
  if (!uuid.test(id)) return reply(400);
  const { value, metadata } = await store.getWithMetadata(prefix + id, 'text');
  if (!value) return reply(404);
  if (!metadata?.parts) {
    if (!metadata || (await digest(value)) !== metadata.sha) return reply(502);
    return new Response(value, { headers: attachment });
  }
  if (await digest(value) !== metadata.headSha) return reply(502);
  const streams = [];
  for (const part of metadata.parts) {
    if (!uuid.test(part)) return reply(502);
    const stream = await store.get(prefix + 'part-' + part, 'stream');
    if (!stream) return reply(502);
    streams.push(stream);
  }
  // Return exactly the original JSON. The client checks the combined SHA
  // against the selected version and authenticates it before any restore.
  const { readable, writable } = new TransformStream();
  async function join() {
    const writer = writable.getWriter();
    await writer.write(new TextEncoder().encode(value));
    writer.releaseLock();
    for (const part of streams) await part.pipeTo(writable, { preventClose: true });
    await writable.close();
  }
  join().catch(() => writable.abort().catch(() => {}));
  return new Response(readable, { headers: attachment });
}

async function handle(request, store) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return reply(403);
  if (!['GET', 'POST'].includes(request.method)) return reply(405);
  if (!store) return reply(503);
  const user = await owner(request);
  if (!user) return reply(401);
  const prefix = 'v1/' + user.uid + '/';
  const get = request.method === 'GET';
  if (get && url.searchParams.has('id')) return download(store, prefix, url.searchParams.get('id'));
  const revision = request.headers.get('X-Noter-Revision') || '';
  if (!get) {
    const length = Number(request.headers.get('Content-Length'));
    if (length > 24 * MiB) return reply(413);
    if (!Number.isSafeInteger(length) || length < 1 || !/^[a-f0-9]{64}$/.test(revision) ||
        request.headers.get('Content-Type') !== 'application/json' ||
        request.headers.has('Content-Encoding')) return reply(400);
    if (url.searchParams.has('part')) return stage(request, store, prefix, revision, length);
  }
  const listed = await store.list({ prefix });
  if (!listed.list_complete) return reply(503);
  const versions = [];
  const parts = new Map();
  for (const { name, metadata } of listed.keys) {
    const id = name.slice(prefix.length);
    if (id.startsWith('part-')) parts.set(id.slice(5), metadata);
    else if (uuid.test(id)) versions.push({ id, ...metadata });
  }
  versions.sort((a,b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  // Two regions can accept the same revision before either sees the other's
  // write. Show one restore choice without coalescing different revisions.
  if (get) return reply(200, versions.filter((v,i) => !i || v.revision !== versions[i-1].revision));

  const data = await request.json().catch(() => null);
  if (data?.uid !== user.uid || data.header?.version !== 1 ||
      data.header.salt !== user.header.salt || data.header.check !== user.header.check ||
      data.format !== 'noter-1' || typeof data.box !== 'string' || data.box.length < 48 ||
      !/^[a-zA-Z0-9+/]{16}\.[A-Za-z0-9+/]+={0,2}$/.test(data.box)) return reply(400);
  if (versions[0]?.revision === revision) return reply(200, versions[0]);
  let raw = JSON.stringify({ format: 'noter-1', uid: user.uid, header: user.header, box: data.box });
  const metadata = { at: new Date().toISOString(), revision, bytes: raw.length };
  const inUse = new Set(versions.flatMap(v => v.parts ?? []));
  if (data.parts !== undefined) {
    if (!Array.isArray(data.parts) || !data.parts.length || data.parts.length > 2 ||
        new Set(data.parts).size !== data.parts.length || !/^[a-f0-9]{64}$/.test(data.sha) ||
        data.box.length !== 81) return reply(400);
    // Keep the validated header and the first 64 base64 characters here.
    // The last part contains the closing quote and brace.
    raw = raw.slice(0, -2);
    let bytes = raw.length;
    for (const part of data.parts) {
      if (typeof part !== 'string' || !uuid.test(part) || inUse.has(part)) return reply(400);
      const piece = parts.get(part);
      if (!piece || piece.revision !== revision || Date.now() - Date.parse(piece.at) > 900000)
        return reply(409);
      bytes += piece.bytes;
    }
    if (bytes > maxBytes) return reply(413);
    const headSha = await digest(raw);
    if (bytes !== data.bytes || data.headSha !== headSha) return reply(400);
    Object.assign(metadata, { parts: data.parts, sha: data.sha, bytes, headSha });
  } else {
    if (raw.length > 24 * MiB) return reply(413);
    metadata.sha = await digest(raw);
  }
  const id = crypto.randomUUID();
  await store.put(prefix + id, raw, { metadata });
  const saved = { ...metadata, id };
  // Retire only after publication. Never remove pieces of a listed version
  // if deleting its index failed. Sweep abandoned uploads after a grace day.
  for (const old of rotation([saved, ...versions]).slice(0, 4)) {
    try {
      await store.delete(prefix + old.id);
      for (const part of old.parts ?? []) {
        if (!versions.some(v => v.id !== old.id && v.parts?.includes(part)))
          await store.delete(prefix + 'part-' + part);
      }
    } catch { /* retry cleanup on later uploads */ }
  }
  await sweep(store, prefix, [...listed.keys, { name: prefix + id, metadata }]);
  return reply(201, saved);
}

// Single-owner, opt-in Scratch preview. Only the owner can change the pairing.
// The viewer can fetch one encrypted preview, never the wrapped pairing code,
// note records, Firebase credentials or backup archives.
const pairingKey = 'scratch/pairing/v1';
const previewKey = id => 'scratch/view/' + id;
const isBox = value => typeof value === 'string' &&
  /^[a-zA-Z0-9+/]{16}\.[a-zA-Z0-9+/]{22,4096}={0,2}$/.test(value);

async function widget(request, store) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return reply(403);
  if (!store) return reply(503);
  const { method, headers } = request;
  if (headers.has('X-Noter-Widget')) {
    const token = headers.get('X-Noter-Widget');
    if (method !== 'GET' || !/^[a-zA-Z0-9+/]{43}=$/.test(token)) return reply(401);
    const id = await digest(token);
    const active = await store.get(pairingKey, 'json');
    if (active?.id !== id) return reply(401);
    const view = await store.get(previewKey(id), 'json');
    return view ? reply(200, { box: view.box }) : reply(404);
  }

  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) return reply(405);
  const user = await owner(request);
  if (!user) return reply(401);
  const active = await store.get(pairingKey, 'json');
  if (active && active.uid !== user.uid) return reply(403);
  const previous = active && await store.get(previewKey(active.id), 'json');
  if (method === 'GET') return reply(200, active
    ? { wrapped: active.wrapped, revision: previous?.revision ?? -1, format: previous?.format ?? 1 } : {});
  if (method === 'DELETE') {
    if (active) {
      await store.delete(pairingKey);
      await store.delete(previewKey(active.id));
    }
    return reply(200);
  }

  const length = Number(headers.get('Content-Length'));
  if (!length || length > 6144 || headers.get('Content-Type') !== 'application/json' ||
      headers.has('Content-Encoding')) return reply(400);
  const data = await request.json().catch(() => null);
  if (!data || typeof data.id !== 'string' || !/^[a-f0-9]{64}$/.test(data.id) ||
      !isBox(data.box) || !Number.isSafeInteger(data.revision) || data.revision < 0) return reply(400);
  const { id, revision, box, wrapped } = data;
  const format = data.format === 3 ? 3 : data.format === 2 ? 2 : 1;
  if (method === 'POST') {
    if (active) return reply(409);
    if (!isBox(wrapped)) return reply(400);
  } else {
    // Delayed writes from a previously paired device cannot re-enable the widget.
    if (active?.id !== id) return reply(409);
    // Allow a one-time format upgrade without editing the note or re-pairing.
    if (previous && (previous.revision > revision ||
        (previous.revision === revision && (previous.format ?? 1) >= format)))
      return reply(200, { revision: previous.revision });
  }
  await store.put(previewKey(id), JSON.stringify({ revision, box, format }), { expirationTtl: 30 * 86400 });
  if (method === 'POST') await store.put(pairingKey, JSON.stringify({ uid: user.uid, id, wrapped }));
  return reply(200, { revision });
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path !== '/api/backup' && path !== '/api/widget') return env.ASSETS.fetch(request);
    try {
      if (path === '/api/widget') return await widget(request, env.NOTER_BACKUPS);
      return await handle(request, env.NOTER_BACKUPS);
    } catch {
      return reply(503);
    }
  },
};
