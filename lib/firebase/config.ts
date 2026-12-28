import { connectAuthEmulator } from 'firebase/auth';
import { connectFirestoreEmulator } from 'firebase/firestore';
import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getAuth, Auth, setPersistence, browserLocalPersistence } from 'firebase/auth';
import { getFirestore, Firestore, enableNetwork, disableNetwork } from 'firebase/firestore';
import { getStorage, FirebaseStorage } from 'firebase/storage';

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
let storage: FirebaseStorage;

if (typeof window !== 'undefined') {
  if (!getApps().length) {
    app = initializeApp(firebaseConfig);
  } else {
    app = getApps()[0];
  }
  
  auth = getAuth(app);
  if (firebaseConfig.projectId === 'demo-note' && window.location.hostname === '127.0.0.1') {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(getFirestore(app), '127.0.0.1', 8080);
  }
  db = getFirestore(app);
  storage = getStorage(app);
  
  // Set auth persistence to keep users logged in (only once)
  if (!(auth as any)._persistenceSet) {
    setPersistence(auth, browserLocalPersistence).catch((error) => {
      console.warn('Auth persistence warning:', error);
    });
    (auth as any)._persistenceSet = true;
  }
  
  const refreshNetwork = () => {
    const change = navigator.onLine ? enableNetwork : disableNetwork;
    void change(db).catch(() => console.warn('Network state could not be refreshed.'));
  };
  window.addEventListener('online', refreshNetwork);
  window.addEventListener('offline', refreshNetwork);
  if (!navigator.onLine) refreshNetwork();
}

export { app, auth, db, storage };
