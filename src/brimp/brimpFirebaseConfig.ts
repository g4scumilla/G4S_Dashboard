import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import portalFirebaseConfig from '../../firebase-applet-config.json';

export interface BrimpFirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  firestoreDatabaseId: string;
}

export const BRIMP_FIREBASE_APP_NAME = 'brimp_imprest_app';

/**
 * Dedicated Web App configuration for BRIMP within the same Firebase project.
 * Points to the portal's existing Firestore database until a separate named DB is provided.
 */
export const BRIMP_FIREBASE_CONFIG: BrimpFirebaseConfig = {
  apiKey: 'AIzaSyCId-Pg6qIepuqHFWDT1qQOnL9NE4gSQak',
  authDomain: 'second-karma-rc43l.firebaseapp.com',
  projectId: 'second-karma-rc43l',
  storageBucket: 'second-karma-rc43l.firebasestorage.app',
  messagingSenderId: '184685048368',
  appId: '1:184685048368:web:fdeb1209cac9b4fcf7f3f5',
  firestoreDatabaseId: portalFirebaseConfig.firestoreDatabaseId,
};

export interface BrimpFirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  config: BrimpFirebaseConfig;
}

let cachedBrimpDb: Firestore | null = null;

export function getBrimpFirebaseServices(): BrimpFirebaseServices {
  const existing = getApps().find((a) => a.name === BRIMP_FIREBASE_APP_NAME);
  const app = existing || initializeApp(BRIMP_FIREBASE_CONFIG, BRIMP_FIREBASE_APP_NAME);
  const auth = getAuth(app);
  if (!cachedBrimpDb) {
    try {
      cachedBrimpDb = initializeFirestore(
        app,
        {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        },
        BRIMP_FIREBASE_CONFIG.firestoreDatabaseId
      );
    } catch {
      cachedBrimpDb = getFirestore(app, BRIMP_FIREBASE_CONFIG.firestoreDatabaseId);
    }
  }
  return { app, auth, db: cachedBrimpDb, config: BRIMP_FIREBASE_CONFIG };
}

export function getBrimpDb(): Firestore {
  return getBrimpFirebaseServices().db;
}
