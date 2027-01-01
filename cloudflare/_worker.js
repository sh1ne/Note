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
const maxBytes = 24 * 1024 * 1024;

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

async function handle(request, store) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return reply(403);
  if (!['GET', 'POST'].includes(request.method)) return reply(405);
  if (!store) return reply(503);
  const user = await owner(request);
  if (!user) return reply(401);
  const prefix = 'v1/' + user.uid + '/';
  if (request.method === 'GET' && url.searchParams.has('id')) {
    const id = url.searchParams.get('id');
    if (!/^[a-f0-9-]{36}$/.test(id)) return reply(400);
    const { value, metadata } = await store.getWithMetadata(prefix + id, 'text');
    if (!value) return reply(404);
    if (!metadata || (await digest(value)) !== metadata.sha) return reply(502);
    return new Response(value, {
      headers: { ...headers, 'Content-Disposition': 'attachment; filename="noter-backup.json"' },
    });
  }
  const listed = await store.list({ prefix });
  if (!listed.list_complete) return reply(503);
  const versions = listed.keys
    .map(({ name, metadata }) => ({
      id: name.slice(prefix.length),
      ...metadata,
    }))
    .sort((a, b) => b.at.localeCompare(a.at));
  if (request.method === 'GET') return reply(200, versions);

  const length = Number(request.headers.get('Content-Length'));
  if (length > maxBytes) return reply(413);
  if (
    !length ||
    request.headers.get('Content-Type') !== 'application/json' ||
    request.headers.has('Content-Encoding')
  )
    return reply(400);
  const revision = request.headers.get('X-Noter-Revision') || '';
  if (!/^[a-f0-9]{64}$/.test(revision)) return reply(400);
  let data;
  try {
    data = await request.json();
  } catch {
    return reply(400);
  }
  if (
    data?.format !== 'noter-1' ||
    data.uid !== user.uid ||
    data.header?.version !== 1 ||
    data.header.salt !== user.header.salt ||
    data.header.check !== user.header.check ||
    typeof data.box !== 'string' ||
    data.box.length < 48 ||
    !/^[a-zA-Z0-9+/]{16}\.[A-Za-z0-9+/]+={0,2}$/.test(data.box)
  )
    return reply(400);
  if (versions[0]?.revision === revision) return reply(200, versions[0]);
  const raw = JSON.stringify({ format: 'noter-1', uid: user.uid, header: user.header, box: data.box });
  const payload = new TextEncoder().encode(raw);
  if (payload.length > maxBytes) return reply(413);
  const metadata = { at: new Date().toISOString(), revision, bytes: payload.length, sha: await digest(payload) };
  const id = crypto.randomUUID();
  await store.put(prefix + id, raw, { metadata });
  const saved = { ...metadata, id };
  // Each upload gets a unique key. No delete route and no client-supplied rotation keys.
  for (const old of rotation([saved, ...versions]).slice(0, 4)) {
    await store.delete(prefix + old.id).catch(() => {});
  }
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
