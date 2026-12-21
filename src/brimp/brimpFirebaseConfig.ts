import { deleteApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getDatabase, type Database } from 'firebase/database';

export interface BrimpFirebaseConfig {
  apiKey: string;
  authDomain: string;
  databaseURL: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  authorizedEmail?: string;
}

export const BRIMP_FIREBASE_APP_NAME = 'brimp_imprest_app';
export const LS_BRIMP_FIREBASE_CONFIG = 'g4s_brimp_firebase_config_v1';

/**
 * Optional code-level default Firebase config for BRIMP.
 * Leave empty to configure via the in-app "Firebase Config" setup UI (saved in browser localStorage),
 * or fill in your own Firebase Web App + Realtime Database config here.
 */
export const CODE_DEFAULT_BRIMP_FIREBASE_CONFIG: BrimpFirebaseConfig = {
  apiKey: '',
  authDomain: '',
  databaseURL: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',
  authorizedEmail: '',
};

export function normalizeBrimpFirebaseConfig(
  raw: Partial<BrimpFirebaseConfig> | null | undefined
): BrimpFirebaseConfig {
  return {
    apiKey: String(raw?.apiKey || '').trim(),
    authDomain: String(raw?.authDomain || '').trim(),
    databaseURL: String(raw?.databaseURL || '').trim().replace(/\/+$/, ''),
    projectId: String(raw?.projectId || '').trim(),
    storageBucket: String(raw?.storageBucket || '').trim(),
    messagingSenderId: String(raw?.messagingSenderId || '').trim(),
    appId: String(raw?.appId || '').trim(),
    authorizedEmail: String(raw?.authorizedEmail || '').trim().toLowerCase(),
  };
}

export function isBrimpFirebaseConfigValid(
  cfg: Partial<BrimpFirebaseConfig> | null | undefined
): cfg is BrimpFirebaseConfig {
  if (!cfg) return false;
  return Boolean(
    String(cfg.apiKey || '').trim() &&
      String(cfg.authDomain || '').trim() &&
      String(cfg.databaseURL || '').trim() &&
      String(cfg.projectId || '').trim() &&
      String(cfg.appId || '').trim()
  );
}

/**
 * Parses either JSON or a copy-pasted JS snippet (`const firebaseConfig = { ... };`)
 * from Firebase Console into a BrimpFirebaseConfig object.
 */
export function parseBrimpFirebaseSnippet(
  rawInput: string
): Partial<BrimpFirebaseConfig> | null {
  const text = String(rawInput || '').trim();
  if (!text) return null;

  try {
    const parsedJson = JSON.parse(text);
    if (parsedJson && typeof parsedJson === 'object') {
      return normalizeBrimpFirebaseConfig(parsedJson);
    }
  } catch {
    // Fall through to JS key-value extraction
  }

  const keys: (keyof BrimpFirebaseConfig)[] = [
    'apiKey',
    'authDomain',
    'databaseURL',
    'projectId',
    'storageBucket',
    'messagingSenderId',
    'appId',
    'authorizedEmail',
  ];

  const extracted: Partial<BrimpFirebaseConfig> = {};
  let foundCount = 0;

  for (const key of keys) {
    const re = new RegExp(`["']?${key}["']?\\s*:\\s*["'\`]([^"'\`]+)["'\`]`, 'i');
    const m = text.match(re);
    if (m && m[1]) {
      extracted[key] = m[1].trim();
      foundCount += 1;
    }
  }

  return foundCount >= 3 ? normalizeBrimpFirebaseConfig(extracted) : null;
}

export function getSavedBrimpFirebaseConfig(): BrimpFirebaseConfig | null {
  try {
    const raw = localStorage.getItem(LS_BRIMP_FIREBASE_CONFIG);
    if (!raw) return null;
    const parsed = normalizeBrimpFirebaseConfig(JSON.parse(raw));
    return isBrimpFirebaseConfigValid(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function getActiveBrimpFirebaseConfig(): BrimpFirebaseConfig {
  const saved = getSavedBrimpFirebaseConfig();
  if (saved) return saved;
  const codeDefault = normalizeBrimpFirebaseConfig(CODE_DEFAULT_BRIMP_FIREBASE_CONFIG);
  return codeDefault;
}

export function saveBrimpFirebaseConfig(config: BrimpFirebaseConfig): BrimpFirebaseConfig {
  const clean = normalizeBrimpFirebaseConfig(config);
  localStorage.setItem(LS_BRIMP_FIREBASE_CONFIG, JSON.stringify(clean));
  return clean;
}

export function clearSavedBrimpFirebaseConfig(): void {
  localStorage.removeItem(LS_BRIMP_FIREBASE_CONFIG);
}

export interface BrimpFirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  db: Database;
  config: BrimpFirebaseConfig;
}

export function getBrimpFirebaseServices(): BrimpFirebaseServices | null {
  const config = getActiveBrimpFirebaseConfig();
  if (!isBrimpFirebaseConfigValid(config)) {
    return null;
  }
  const existing = getApps().find((a) => a.name === BRIMP_FIREBASE_APP_NAME);
  const app = existing || initializeApp(config, BRIMP_FIREBASE_APP_NAME);
  const auth = getAuth(app);
  const db = getDatabase(app);
  return { app, auth, db, config };
}

export async function reinitBrimpFirebaseServices(
  nextConfig: BrimpFirebaseConfig
): Promise<BrimpFirebaseServices> {
  const clean = normalizeBrimpFirebaseConfig(nextConfig);
  if (!isBrimpFirebaseConfigValid(clean)) {
    throw new Error(
      'Please enter apiKey, authDomain, databaseURL, projectId, and appId.'
    );
  }
  const existing = getApps().find((a) => a.name === BRIMP_FIREBASE_APP_NAME);
  if (existing) {
    try {
      await deleteApp(existing);
    } catch {
      // Ignore cleanup warnings before re-init
    }
  }
  saveBrimpFirebaseConfig(clean);
  const app = initializeApp(clean, BRIMP_FIREBASE_APP_NAME);
  const auth = getAuth(app);
  const db = getDatabase(app);
  return { app, auth, db, config: clean };
}

export async function resetBrimpFirebaseServices(): Promise<BrimpFirebaseServices | null> {
  const existing = getApps().find((a) => a.name === BRIMP_FIREBASE_APP_NAME);
  if (existing) {
    try {
      await deleteApp(existing);
    } catch {
      // Ignore cleanup warnings
    }
  }
  clearSavedBrimpFirebaseConfig();
  return getBrimpFirebaseServices();
}
