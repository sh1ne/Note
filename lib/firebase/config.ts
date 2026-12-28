import { connectAuthEmulator } from 'firebase/auth';
import { connectFirestoreEmulator } from 'firebase/firestore';
import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import {
  initializeAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  Auth,
} from 'firebase/auth';
import { initializeFirestore, Firestore, enableNetwork, disableNetwork } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

let app: FirebaseApp;
let auth: Auth;
let db: Firestore;

if (typeof window !== 'undefined') {
  if (!getApps().length) {
    app = initializeApp(firebaseConfig);
  } else {
    app = getApps()[0];
  }

  // Email/password only. The popup resolver waits for an external iframe on Safari.
  // Keep the SDK storage order so existing local sign-ins can be restored.
  auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
  });
  // WebKit can buffer an open Listen response until the SDK times out.
  // End each response after a change, keeping the same live Firestore listener.
  const webkit =
    /AppleWebKit/.test(navigator.userAgent) && !/(Chrome|Chromium|Edg)\//.test(navigator.userAgent);
  db = initializeFirestore(app, webkit ? { experimentalForceLongPolling: true } : {});
  if (firebaseConfig.projectId === 'demo-note' && window.location.hostname === '127.0.0.1') {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }

  const refreshNetwork = () => {
    const change = navigator.onLine ? enableNetwork : disableNetwork;
    void change(db).catch(() => console.warn('Network state could not be refreshed.'));
  };
  window.addEventListener('online', refreshNetwork);
  window.addEventListener('offline', refreshNetwork);
  if (!navigator.onLine) refreshNetwork();
}

export { app, auth, db };
