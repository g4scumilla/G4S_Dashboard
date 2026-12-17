/**
 * Multi-layer persistent session storage for Employee & Admin logins.
 * Combines:
 *  1. Native Android SharedPreferences bridge (when running inside the APK)
 *  2. localStorage (fast synchronous browser persistence)
 *  3. Long-lived rolling HTTP cookie (quota-independent synchronous fallback)
 *  4. IndexedDB (durable async browser fallback)
 * Sessions persist indefinitely across reloads, restarts, and updates until explicit Sign Out.
 */

const IDB_NAME = 'g4s_cumilla_auth_persist_v1';
const IDB_STORE = 'sessions';
const COOKIE_MAX_AGE_SECONDS = 34560000; // 400 days (maximum standard cookie TTL, rolling-refreshed on every activity)

interface AndroidBridgeAuth {
  saveAuthSession?: (key: string, json: string) => void;
  loadAuthSession?: (key: string) => string;
  clearAuthSession?: (key: string) => void;
}

function getAndroidAuthBridge(): AndroidBridgeAuth | null {
  try {
    const w = window as unknown as { AndroidAppBridge?: AndroidBridgeAuth };
    return w.AndroidAppBridge || null;
  } catch {
    return null;
  }
}

function getCookieKey(key: string): string {
  return `g4s_p_${String(key || '').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

function writeRollingCookie(key: string, rawJson: string): void {
  try {
    if (typeof document === 'undefined') return;
    const cName = getCookieKey(key);
    const encoded = encodeURIComponent(rawJson);
    const expires = new Date(Date.now() + COOKIE_MAX_AGE_SECONDS * 1000).toUTCString();
    const secureFlag =
      typeof window !== 'undefined' && window.location?.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${cName}=${encoded}; Max-Age=${COOKIE_MAX_AGE_SECONDS}; Expires=${expires}; Path=/; SameSite=Lax${secureFlag}`;
  } catch {
    // Ignore cookie errors in restricted contexts
  }
}

function readCookie(key: string): string {
  try {
    if (typeof document === 'undefined' || !document.cookie) return '';
    const cName = `${getCookieKey(key)}=`;
    const parts = document.cookie.split(';');
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i].trim();
      if (part.startsWith(cName)) {
        return decodeURIComponent(part.slice(cName.length));
      }
    }
  } catch {
    // Ignore cookie parse errors
  }
  return '';
}

function deleteCookie(key: string): void {
  try {
    if (typeof document === 'undefined') return;
    const cName = getCookieKey(key);
    const secureFlag =
      typeof window !== 'undefined' && window.location?.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${cName}=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; SameSite=Lax${secureFlag}`;
  } catch {
    // Ignore cookie delete errors
  }
}

function writeLocalStorageWithRecovery(key: string, rawJson: string): void {
  try {
    localStorage.setItem(key, rawJson);
  } catch {
    // If localStorage is near quota, prune transient caches (never attendance or auth) and retry
    try {
      localStorage.removeItem('g4s_ata_geo_cache_v1');
      localStorage.setItem(key, rawJson);
    } catch {
      // Cookie, IndexedDB, and Android SharedPreferences still retain the session
    }
  }
}

function openSessionDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        } catch {
          // Ignore store upgrade errors
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIndexedDbSession(key: string, rawJson: string | null): Promise<void> {
  const db = await openSessionDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      if (rawJson === null) {
        store.delete(key);
      } else {
        store.put(rawJson, key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // Ignore IDB errors
  } finally {
    try {
      db.close();
    } catch {
      // Ignore close errors
    }
  }
}

async function readIndexedDbSession(key: string): Promise<string> {
  const db = await openSessionDb();
  if (!db) return '';
  try {
    return await new Promise<string>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : '');
      req.onerror = () => resolve('');
      tx.onabort = () => resolve('');
    });
  } catch {
    return '';
  } finally {
    try {
      db.close();
    } catch {
      // Ignore close errors
    }
  }
}

let persistedStorageRequested = false;

export function requestPersistentOriginStorage(): void {
  if (persistedStorageRequested) return;
  persistedStorageRequested = true;
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      navigator.storage.persist().catch(() => {});
    }
  } catch {
    // Ignore unsupported environments
  }
}

function parseJsonSafe<T>(raw: string | null | undefined): T | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (Object.keys(parsed as Record<string, unknown>).length === 0) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

/**
 * Saves (or clears when value is null) a login session across all durable storage layers.
 */
export function savePersistentSession<T extends Record<string, unknown>>(
  key: string,
  value: T | null
): void {
  const bridge = getAndroidAuthBridge();

  if (!value) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore
    }
    deleteCookie(key);
    try {
      bridge?.clearAuthSession?.(key);
    } catch {
      // Ignore
    }
    void writeIndexedDbSession(key, null);
    return;
  }

  requestPersistentOriginStorage();

  const payload = {
    ...value,
    loggedInAt: value.loggedInAt || new Date().toISOString(),
    persistedForever: true
  };
  const rawJson = JSON.stringify(payload);

  writeLocalStorageWithRecovery(key, rawJson);
  writeRollingCookie(key, rawJson);
  try {
    bridge?.saveAuthSession?.(key, rawJson);
  } catch {
    // Ignore bridge errors
  }
  void writeIndexedDbSession(key, rawJson);
}

/**
 * Synchronously loads a session from localStorage, rolling Cookie, or Android SharedPreferences.
 * Automatically heals any missing sync layers and refreshes the rolling cookie TTL.
 */
export function loadPersistentSessionSync<T extends Record<string, unknown>>(key: string): T | null {
  const bridge = getAndroidAuthBridge();
  let rawFromLs = '';
  let rawFromCookie = '';
  let rawFromAndroid = '';

  try {
    rawFromLs = localStorage.getItem(key) || '';
  } catch {
    rawFromLs = '';
  }
  const lsParsed = parseJsonSafe<T>(rawFromLs);

  rawFromCookie = readCookie(key);
  const cookieParsed = parseJsonSafe<T>(rawFromCookie);

  try {
    if (bridge && typeof bridge.loadAuthSession === 'function') {
      rawFromAndroid = bridge.loadAuthSession(key) || '';
    }
  } catch {
    rawFromAndroid = '';
  }
  const androidParsed = parseJsonSafe<T>(rawFromAndroid);

  const resolved = lsParsed || cookieParsed || androidParsed;
  if (!resolved) return null;

  requestPersistentOriginStorage();
  const normalizedJson = JSON.stringify({
    ...resolved,
    loggedInAt: resolved.loggedInAt || new Date().toISOString(),
    persistedForever: true
  });

  if (!lsParsed) {
    writeLocalStorageWithRecovery(key, normalizedJson);
  }
  // Always refresh rolling cookie so browser cookie lifetime never expires
  writeRollingCookie(key, normalizedJson);
  if (!androidParsed && bridge?.saveAuthSession) {
    try {
      bridge.saveAuthSession(key, normalizedJson);
    } catch {
      // Ignore
    }
  }
  void writeIndexedDbSession(key, normalizedJson);

  return resolved;
}

/**
 * Asynchronously restores a session from IndexedDB if synchronous layers were empty.
 */
export async function restorePersistentSessionAsync<T extends Record<string, unknown>>(
  key: string
): Promise<T | null> {
  const syncHit = loadPersistentSessionSync<T>(key);
  if (syncHit) return syncHit;

  const rawIdb = await readIndexedDbSession(key);
  const idbParsed = parseJsonSafe<T>(rawIdb);
  if (!idbParsed) return null;

  savePersistentSession(key, idbParsed);
  return idbParsed;
}

const registeredKeepAliveKeys = new Set<string>();

/**
 * Keeps an active session flushed to native Android SharedPreferences, cookies, localStorage,
 * and IndexedDB across backgrounding/foregrounding/pagehide, and self-heals if memory dropped.
 */
export function registerPersistentSessionKeepAlive<T extends Record<string, unknown>>(
  key: string,
  getActiveValue: () => T | null | undefined,
  onRestored?: (restored: T) => void | Promise<void>
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (registeredKeepAliveKeys.has(key)) return;
  registeredKeepAliveKeys.add(key);

  const flushIfActive = () => {
    try {
      const current = getActiveValue();
      if (current && Object.keys(current).length > 0) {
        savePersistentSession(key, current);
      }
    } catch {
      // Ignore keep-alive flush errors
    }
  };

  const refreshOrRestore = () => {
    try {
      const current = getActiveValue();
      if (current && Object.keys(current).length > 0) {
        savePersistentSession(key, current);
        return;
      }
      const syncHit = loadPersistentSessionSync<T>(key);
      if (syncHit) {
        void onRestored?.(syncHit);
        return;
      }
      void restorePersistentSessionAsync<T>(key).then((idbHit) => {
        if (idbHit && !getActiveValue()) {
          void onRestored?.(idbHit);
        }
      });
    } catch {
      // Ignore keep-alive restore errors
    }
  };

  window.addEventListener('pagehide', flushIfActive);
  window.addEventListener('pageshow', refreshOrRestore);
  window.addEventListener('focus', refreshOrRestore);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushIfActive();
    } else if (document.visibilityState === 'visible') {
      refreshOrRestore();
    }
  });
}
