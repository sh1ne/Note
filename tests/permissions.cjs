const assert = require('node:assert/strict');
const { initializeApp, deleteApp } = require('firebase/app');
const {
  getAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
} = require('firebase/auth');
const {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  collection,
  getDocFromServer,
  getDocsFromServer,
  setDoc,
  deleteDoc,
  updateDoc,
  terminate,
  setLogLevel,
} = require('firebase/firestore');
const uid = 'noter-demo-owner',
  email = 'owner@example.test',
  password = 'local-emulator-only';
assert.equal(process.env.GCLOUD_PROJECT, 'demo-note');
const clients = [];
setLogLevel('silent');
async function client(name) {
  const app = initializeApp({ projectId: 'demo-note', apiKey: 'demo-key' }, name);
  const auth = getAuth(app),
    db = getFirestore(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  clients.push({ app, db });
  if (name === 'owner') await signInWithEmailAndPassword(auth, email, password);
  if (name === 'second') await createUserWithEmailAndPassword(auth, 'second@example.test', password);
  return { ref: (p) => doc(db, p), uid: auth.currentUser?.uid, db };
}
let checks = 0;
async function denied(fn) {
  await assert.rejects(fn, { code: 'permission-denied' });
  checks++;
}
async function run() {
  const result = await fetch(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-note/accounts',
    {
      method: 'POST',
      headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ localId: uid, email, password }),
    },
  );
  if (!result.ok)
    throw Error('Emulator seed failed ' + result.status + ' ' + (await result.text()).slice(0, 180));
  const a = await client('owner'),
    b = await client('second'),
    guest = await client('guest');
  assert.equal(a.uid, uid);
  const box = 'a'.repeat(16) + '.' + 'b'.repeat(32);
  const stamp = new Date();
  const fixtures = {
    'noterBooks/book': {
      userId: uid,
      name: box,
      slug: 'my-notebook',
      id: 'book',
      createdAt: stamp,
      updatedAt: stamp,
      isDefault: true,
    },
    'noterTabs/tab': {
      name: 'Note',
      notebookId: 'book',
      id: 'tab',
      icon: 'x',
      isLocked: false,
      isStaple: false,
      order: 1,
      createdAt: stamp,
    },
    'noterNotes/note': {
      userId: uid,
      notebookId: 'book',
      tabId: 'tab',
      id: 'note',
      createdAt: stamp,
      updatedAt: stamp,
      isArchived: false,
      deletedAt: null,
      box,
    },
    ['noterPrefs/' + uid]: { theme: 'purple' },
    ['noterPictures/' + 'a'.repeat(36)]: { userId: uid, box },
  };
  for (const [path, data] of Object.entries(fixtures)) {
    await setDoc(a.ref(path), data);
    checks++;
    assert((await getDocFromServer(a.ref(path))).exists());
    checks++;
    for (const c of [b, guest]) {
      await denied(() => getDocFromServer(c.ref(path)));
      await denied(() => getDocsFromServer(collection(c.db, path.split('/')[0])));
      await denied(() => updateDoc(c.ref(path), data));
      await denied(() => deleteDoc(c.ref(path)));
      await denied(() => setDoc(c.ref(path.replace(uid, c.uid || 'guest') + '-new'), data));
    }
  }
  // Match the first online unlock. The owner must be able to check for
  // a key that doesn't exist yet, but nobody may read the safety path.
  assert.equal((await getDocFromServer(a.ref('noterKeys/' + uid))).exists(), false);
  checks++;
  await denied(() => getDocFromServer(a.ref('noterKeys/' + b.uid)));
  for (const c of [b, guest]) {
    await denied(() => getDocFromServer(c.ref('noterSafety/blocked')));
    await denied(() => getDocFromServer(c.ref('noterKeys/' + uid)));
    await denied(() => getDocFromServer(c.ref('noterKeys/' + (c.uid || 'guest'))));
    await denied(() => setDoc(c.ref('noterKeys/' + uid), {
      version: 1, salt: 'a'.repeat(43) + '=', check: box,
    }));
    // Use valid IDs and payloads so denial cannot depend on a malformed ID.
    await denied(() => setDoc(c.ref('noterPictures/' + 'b'.repeat(36)), { userId: uid, box }));
    await denied(() => setDoc(c.ref('noterNotes/new'), { ...fixtures['noterNotes/note'], id: 'new' }));
    for (const old of ['notes', 'tabs', 'notebooks', 'userPreferences']) {
      await denied(() => getDocsFromServer(collection(c.db, old)));
    }
    await denied(() =>
      setDoc(c.ref('noterBooks/theirs'), {
        ...fixtures['noterBooks/book'],
        id: 'theirs',
        userId: c.uid || 'guest',
      }),
    );
  }
  await denied(() => setDoc(b.ref('noterPictures/' + 'c'.repeat(36)), { userId: b.uid, box }));
  await denied(() => setDoc(a.ref('noterPictures/' + 'c'.repeat(36)), { userId: b.uid, box }));
  await denied(() => getDocsFromServer(collection(a.db, 'noterPictures')));
  await denied(() => updateDoc(a.ref('noterPictures/' + 'a'.repeat(36)), { userId: b.uid }));
  await denied(() => updateDoc(a.ref('noterPictures/' + 'a'.repeat(36)), { box }));
  await denied(() => setDoc(b.ref('noterPrefs/' + b.uid), { theme: 'purple' }));
  for (const change of [
    { id: 'new' },
    { userId: b.uid },
    { content: 'test' },
    { notebookId: 'moved' },
    { box: 'bad' },
    { revision: -1 },
  ])
    await denied(() => updateDoc(a.ref('noterNotes/note'), change));
  for (const path of ['notes', 'tabs', 'notebooks', 'userPreferences', 'noterSafety'])
    await denied(() => getDocFromServer(a.ref(path + '/blocked')));
  for (const path of Object.keys(fixtures).reverse()) {
    await deleteDoc(a.ref(path));
    checks++;
  }
  console.log('PASS ' + checks + ' owner, second-account, guest and data-validation checks');
}
run()
  .catch((e) => {
    console.error('Stopped after ' + checks, e);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const { db, app } of clients) {
      await terminate(db);
      await deleteApp(app);
    }
  });
