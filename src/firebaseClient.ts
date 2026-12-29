/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  increment,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  getCountFromServer,
  onSnapshot,
  type DocumentReference,
  type Query,
  type QuerySnapshot,
  type QueryDocumentSnapshot,
  type DocumentSnapshot,
  type DocumentData,
  type SetOptions
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { getBrimpDb } from './brimp/brimpFirebaseConfig';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const brimpDb = getBrimpDb();
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write'
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export async function ensureAuth() {
  return auth.currentUser || null;
}

// ============================================================================
// Firestore Exact Storage-Size Formula & Cross-Device Daily Quota Telemetry
// ============================================================================
export const FIRESTORE_FREE_STORAGE_BYTES = 1024 * 1024 * 1024; // 1 GiB
export const FIRESTORE_FREE_READ_UNITS_DAY = 50000;
export const FIRESTORE_FREE_WRITE_UNITS_DAY = 40000; // Enterprise Spark 40k/day (Standard: 20k/day)
export const FIRESTORE_FREE_EGRESS_BYTES_MONTH = 10 * 1024 * 1024 * 1024; // 10 GiB/month free egress
export const FIRESTORE_CONSOLE_USAGE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/usage`;

const QUOTA_STORAGE_KEY = 'g4s_fs_quota_v1';
const STORAGE_CACHE_TTL_MS = 120000;
const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function utf8ByteLength(str: string): number {
  const s = String(str ?? '');
  if (utf8Encoder) return utf8Encoder.encode(s).length;
  return unescape(encodeURIComponent(s)).length;
}

export function getPacificDateKey(nowMs = Date.now()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date(nowMs));
    const year = parts.find((p) => p.type === 'year')?.value || '';
    const month = parts.find((p) => p.type === 'month')?.value || '';
    const day = parts.find((p) => p.type === 'day')?.value || '';
    const key = `${year}-${month}-${day}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(key)) {
      return key;
    }
  } catch (_) {
    // Fall through to UTC-8 fallback if Intl timeZone is unavailable
  }
  return new Date(nowMs - 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function measureDocNameBytes(path: string): number {
  const segments = String(path || '')
    .split('/')
    .filter(Boolean);
  let bytes = 16;
  for (const seg of segments) {
    bytes += utf8ByteLength(seg) + 1;
  }
  return bytes;
}

function measureFirestoreValueBytes(val: unknown, depth = 0): number {
  if (depth > 8 || val === null || val === undefined) return 1;
  if (typeof val === 'boolean') return 1;
  if (typeof val === 'number') return 8;
  if (typeof val === 'string') return utf8ByteLength(val) + 1;
  if (val instanceof Date) return 8;
  if (Array.isArray(val)) {
    let total = 0;
    for (const item of val) {
      total += measureFirestoreValueBytes(item, depth + 1);
    }
    return total;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.toMillis === 'function') return 8;
    let total = 0;
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      total += utf8ByteLength(k) + 1 + measureFirestoreValueBytes(v, depth + 1);
    }
    return total;
  }
  return 1;
}

function measureFirestoreIndexBytes(docNameBytes: number, val: unknown, fieldPath = '', depth = 0): number {
  if (depth > 5 || val === null || val === undefined) return 0;
  if (Array.isArray(val)) {
    if (!fieldPath) return 0;
    const pathLen = utf8ByteLength(fieldPath) + 1;
    let total = 0;
    const limitLen = Math.min(val.length, 40);
    for (let i = 0; i < limitLen; i += 1) {
      total += 32 + docNameBytes + pathLen + measureFirestoreValueBytes(val[i], depth + 1);
    }
    return total;
  }
  if (typeof val === 'object' && !(val instanceof Date) && typeof (val as Record<string, unknown>).toMillis !== 'function') {
    let total = 0;
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v === undefined) continue;
      const nextPath = fieldPath ? `${fieldPath}.${k}` : k;
      total += measureFirestoreIndexBytes(docNameBytes, v, nextPath, depth + 1);
    }
    return total;
  }
  if (!fieldPath) return 0;
  const entrySize = 32 + docNameBytes + utf8ByteLength(fieldPath) + 1 + measureFirestoreValueBytes(val, depth + 1);
  // Firestore creates 2 automatic single-field index entries (ASC + DESC) per primitive field
  return entrySize * 2;
}

export function estimateFirestoreDocStorageBytes(path: string, data: Record<string, unknown> | undefined | null): {
  docBytes: number;
  indexBytes: number;
  totalBytes: number;
} {
  const docNameBytes = measureDocNameBytes(path);
  const fieldsBytes = data ? measureFirestoreValueBytes(data) : 0;
  const docBytes = docNameBytes + 32 + fieldsBytes;
  const indexBytes = data ? measureFirestoreIndexBytes(docNameBytes, data) : 0;
  return { docBytes, indexBytes, totalBytes: docBytes + indexBytes };
}

interface QuotaDeltaState {
  dateKey: string;
  pending: {
    readUnits: number;
    writeUnits: number;
    deleteUnits: number;
    readOps: number;
    writeOps: number;
    deleteOps: number;
    egressBytes: number;
  };
  localTotal: {
    readUnits: number;
    writeUnits: number;
    deleteUnits: number;
    readOps: number;
    writeOps: number;
    deleteOps: number;
    egressBytes: number;
  };
}

function emptyQuotaCounters() {
  return {
    readUnits: 0,
    writeUnits: 0,
    deleteUnits: 0,
    readOps: 0,
    writeOps: 0,
    deleteOps: 0,
    egressBytes: 0
  };
}

function loadQuotaState(): QuotaDeltaState {
  const today = getPacificDateKey();
  const fallback: QuotaDeltaState = {
    dateKey: today,
    pending: emptyQuotaCounters(),
    localTotal: emptyQuotaCounters()
  };
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const raw = window.localStorage.getItem(QUOTA_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.dateKey !== today) return fallback;
    return {
      dateKey: today,
      pending: { ...emptyQuotaCounters(), ...(parsed.pending || {}) },
      localTotal: { ...emptyQuotaCounters(), ...(parsed.localTotal || {}) }
    };
  } catch (_) {
    return fallback;
  }
}

let quotaState: QuotaDeltaState = loadQuotaState();
let quotaFlushTimer: ReturnType<typeof setTimeout> | null = null;
let quotaFlushInFlight: Promise<boolean> | null = null;
let lastQuotaSyncError: string | null = null;
let quotaLifecycleWired = false;

function saveQuotaState() {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(quotaState));
  } catch (_) {
    // Ignore storage quota errors
  }
}

function ensureQuotaDayCurrent() {
  const today = getPacificDateKey();
  if (quotaState.dateKey !== today) {
    quotaState = {
      dateKey: today,
      pending: emptyQuotaCounters(),
      localTotal: emptyQuotaCounters()
    };
    saveQuotaState();
  }
}

function wireQuotaLifecycleFlush() {
  if (quotaLifecycleWired || typeof window === 'undefined') return;
  quotaLifecycleWired = true;
  const onLeave = () => {
    void flushFirestoreQuotaMetrics();
  };
  window.addEventListener('pagehide', onLeave);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        void flushFirestoreQuotaMetrics();
      }
    });
  }
}

function recordQuotaUsage(delta: Partial<ReturnType<typeof emptyQuotaCounters>>) {
  ensureQuotaDayCurrent();
  wireQuotaLifecycleFlush();
  const keys = ['readUnits', 'writeUnits', 'deleteUnits', 'readOps', 'writeOps', 'deleteOps', 'egressBytes'] as const;
  for (const k of keys) {
    const addVal = Math.max(0, Math.floor(Number(delta[k]) || 0));
    if (addVal > 0) {
      quotaState.pending[k] += addVal;
      quotaState.localTotal[k] += addVal;
    }
  }
  saveQuotaState();

  const pendingOps = quotaState.pending.readOps + quotaState.pending.writeOps + quotaState.pending.deleteOps;
  if (pendingOps >= 25) {
    if (quotaFlushTimer) {
      clearTimeout(quotaFlushTimer);
      quotaFlushTimer = null;
    }
    void flushFirestoreQuotaMetrics();
  } else if (!quotaFlushTimer && pendingOps > 0 && typeof setTimeout === 'function') {
    quotaFlushTimer = setTimeout(() => {
      quotaFlushTimer = null;
      void flushFirestoreQuotaMetrics();
    }, 20000);
  }
}

function hasPendingQuotaDeltas(): boolean {
  const p = quotaState.pending;
  return p.readOps + p.writeOps + p.deleteOps > 0 || p.readUnits + p.writeUnits + p.deleteUnits > 0;
}

export async function flushFirestoreQuotaMetrics(options: { drainAll?: boolean } = {}): Promise<boolean> {
  if (quotaFlushTimer) {
    clearTimeout(quotaFlushTimer);
    quotaFlushTimer = null;
  }

  if (quotaFlushInFlight) {
    const firstOk = await quotaFlushInFlight;
    if (!options.drainAll || !firstOk) return firstOk;
    ensureQuotaDayCurrent();
    if (!hasPendingQuotaDeltas()) return firstOk;
  }

  ensureQuotaDayCurrent();
  if (!hasPendingQuotaDeltas()) {
    return true;
  }

  const snapshot = { ...quotaState.pending };
  const dateKey = quotaState.dateKey;
  quotaState.pending = emptyQuotaCounters();
  saveQuotaState();

  const run = async (): Promise<boolean> => {
    const ref = doc(db, 'quota_metrics', dateKey);
    const nowMs = Date.now();
    // Account for this 1 write unit + 1 write op itself
    const wUnits = snapshot.writeUnits + 1;
    const wOps = snapshot.writeOps + 1;
    try {
      await updateDoc(ref, {
        readUnits: increment(snapshot.readUnits),
        writeUnits: increment(wUnits),
        deleteUnits: increment(snapshot.deleteUnits),
        readOps: increment(snapshot.readOps),
        writeOps: increment(wOps),
        deleteOps: increment(snapshot.deleteOps),
        egressBytes: increment(snapshot.egressBytes),
        updatedAtMs: nowMs
      });
      quotaState.localTotal.writeUnits += 1;
      quotaState.localTotal.writeOps += 1;
      lastQuotaSyncError = null;
      saveQuotaState();
      return true;
    } catch (err) {
      const code = String((err as { code?: string })?.code || '');
      if (code === 'not-found' || String(err).includes('No document to update')) {
        try {
          await setDoc(ref, {
            id: dateKey,
            dateKey,
            readUnits: snapshot.readUnits,
            writeUnits: wUnits,
            deleteUnits: snapshot.deleteUnits,
            readOps: snapshot.readOps,
            writeOps: wOps,
            deleteOps: snapshot.deleteOps,
            egressBytes: snapshot.egressBytes,
            updatedAtMs: nowMs
          });
          quotaState.localTotal.writeUnits += 1;
          quotaState.localTotal.writeOps += 1;
          lastQuotaSyncError = null;
          saveQuotaState();
          return true;
        } catch (createErr) {
          // Concurrent device may have just created today's doc — retry update once
          try {
            await updateDoc(ref, {
              readUnits: increment(snapshot.readUnits),
              writeUnits: increment(wUnits),
              deleteUnits: increment(snapshot.deleteUnits),
              readOps: increment(snapshot.readOps),
              writeOps: increment(wOps),
              deleteOps: increment(snapshot.deleteOps),
              egressBytes: increment(snapshot.egressBytes),
              updatedAtMs: Date.now()
            });
            quotaState.localTotal.writeUnits += 1;
            quotaState.localTotal.writeOps += 1;
            lastQuotaSyncError = null;
            saveQuotaState();
            return true;
          } catch (retryErr) {
            lastQuotaSyncError = String((retryErr as { code?: string })?.code || (createErr as { code?: string })?.code || 'sync-failed');
          }
        }
      } else {
        lastQuotaSyncError = code || 'sync-failed';
      }
      // Restore pending deltas on transient network/permission error
      const keys = ['readUnits', 'writeUnits', 'deleteUnits', 'readOps', 'writeOps', 'deleteOps', 'egressBytes'] as const;
      for (const k of keys) {
        quotaState.pending[k] += snapshot[k];
      }
      saveQuotaState();
      return false;
    } finally {
      quotaFlushInFlight = null;
    }
  };

  quotaFlushInFlight = run();
  const ok = await quotaFlushInFlight;
  if (ok && options.drainAll) {
    ensureQuotaDayCurrent();
    if (hasPendingQuotaDeltas()) {
      return flushFirestoreQuotaMetrics({ drainAll: false });
    }
  }
  return ok;
}

async function trackedGetDoc<T = DocumentData>(ref: DocumentReference<T>): Promise<DocumentSnapshot<T>> {
  const snap = await getDoc(ref);
  if (snap.exists()) {
    const { docBytes } = estimateFirestoreDocStorageBytes(ref.path, snap.data() as Record<string, unknown>);
    recordQuotaUsage({
      readOps: 1,
      readUnits: Math.max(1, Math.ceil(docBytes / 4096)),
      egressBytes: docBytes
    });
  } else {
    recordQuotaUsage({ readOps: 1, readUnits: 1 });
  }
  return snap;
}

async function trackedGetDocs<T = DocumentData>(q: Query<T>, pathHint: string): Promise<QuerySnapshot<T>> {
  const snap = await getDocs(q);
  if (!snap.metadata?.fromCache) {
    if (snap.empty) {
      recordQuotaUsage({ readOps: 1, readUnits: 1 });
    } else {
      let units = 0;
      let egress = 0;
      snap.forEach((docSnap) => {
        const { docBytes } = estimateFirestoreDocStorageBytes(
          `${pathHint}/${docSnap.id}`,
          docSnap.data() as Record<string, unknown>
        );
        units += Math.max(1, Math.ceil(docBytes / 4096));
        egress += docBytes;
      });
      recordQuotaUsage({
        readOps: snap.size,
        readUnits: units,
        egressBytes: egress
      });
    }
  }
  return snap;
}

async function trackedGetCountFromServer(q: Query<DocumentData>) {
  const snap = await getCountFromServer(q);
  const count = snap.data().count || 0;
  recordQuotaUsage({
    readOps: 1,
    readUnits: Math.max(1, Math.ceil(count / 1000)),
    egressBytes: 64
  });
  return snap;
}

async function trackedSetDoc<T extends DocumentData>(
  ref: DocumentReference<T>,
  data: T,
  options?: SetOptions
): Promise<void> {
  if (options) {
    await setDoc(ref, data, options);
  } else {
    await setDoc(ref, data);
  }
  const { docBytes } = estimateFirestoreDocStorageBytes(ref.path, data as Record<string, unknown>);
  recordQuotaUsage({
    writeOps: 1,
    writeUnits: Math.max(1, Math.ceil(docBytes / 1024))
  });
}

async function trackedUpdateDoc<T extends DocumentData>(
  ref: DocumentReference<T>,
  data: Partial<T>
): Promise<void> {
  await updateDoc(ref, data as DocumentData);
  const { docBytes } = estimateFirestoreDocStorageBytes(ref.path, data as Record<string, unknown>);
  recordQuotaUsage({
    writeOps: 1,
    writeUnits: Math.max(1, Math.ceil(docBytes / 1024))
  });
}

async function trackedDeleteDoc(ref: DocumentReference<DocumentData>): Promise<void> {
  await deleteDoc(ref);
  const nameBytes = measureDocNameBytes(ref.path);
  recordQuotaUsage({
    deleteOps: 1,
    deleteUnits: Math.max(1, Math.ceil((nameBytes + 32) / 1024))
  });
}

function trackedOnSnapshotQuery<T = DocumentData>(
  q: Query<T>,
  pathHint: string,
  onNext: (snap: QuerySnapshot<T>) => void,
  onError?: (err: unknown) => void
): () => void {
  let initial = true;
  return onSnapshot(
    q,
    (snap) => {
      if (snap.metadata?.fromCache) {
        onNext(snap);
        return;
      }
      let units = 0;
      let ops = 0;
      let egress = 0;
      if (initial) {
        initial = false;
        if (snap.empty) {
          units = 1;
          ops = 1;
        } else {
          snap.forEach((docSnap) => {
            const { docBytes } = estimateFirestoreDocStorageBytes(
              `${pathHint}/${docSnap.id}`,
              docSnap.data() as Record<string, unknown>
            );
            units += Math.max(1, Math.ceil(docBytes / 4096));
            egress += docBytes;
            ops += 1;
          });
        }
      } else {
        for (const change of snap.docChanges()) {
          if (change.type === 'added' || change.type === 'modified') {
            const { docBytes } = estimateFirestoreDocStorageBytes(
              `${pathHint}/${change.doc.id}`,
              change.doc.data() as Record<string, unknown>
            );
            units += Math.max(1, Math.ceil(docBytes / 4096));
            egress += docBytes;
            ops += 1;
          }
        }
      }
      if (units > 0 || ops > 0) {
        recordQuotaUsage({ readOps: ops, readUnits: units, egressBytes: egress });
      }
      onNext(snap);
    },
    onError
  );
}

function trackedOnSnapshotDoc<T = DocumentData>(
  ref: DocumentReference<T>,
  onNext: (snap: DocumentSnapshot<T>) => void,
  onError?: (err: unknown) => void
): () => void {
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        const { docBytes } = estimateFirestoreDocStorageBytes(ref.path, snap.data() as Record<string, unknown>);
        recordQuotaUsage({
          readOps: 1,
          readUnits: Math.max(1, Math.ceil(docBytes / 4096)),
          egressBytes: docBytes
        });
      } else {
        recordQuotaUsage({ readOps: 1, readUnits: 1 });
      }
      onNext(snap);
    },
    onError
  );
}

export type UserRole = 'developer' | 'admin' | 'officer' | 'security';

export function normalizeUserRole(rawRole: unknown): UserRole {
  const r = String(rawRole || '').trim().toLowerCase();
  if (r === 'developer') return 'developer';
  if (r === 'admin') return 'admin';
  if (r === 'security' || r === 'security personnel' || r === 'security_personnel') return 'security';
  return 'officer';
}

export type UserHomepage = 'attendance' | 'transactions';

export interface UserProfileData {
  id: string;
  personnelCode: string;
  fullName: string;
  designation?: string;
  dutyPost?: string;
  branchUnit?: string;
  phone?: string;
  loginCode?: string;
  pinHash?: string;
  role: UserRole;
  homepage?: UserHomepage;
  emailSettings?: {
    to: string[];
    cc: string[];
    bcc: string[];
    updatedAt: string;
  };
  createdAt?: string;
  updatedAt?: string;
}

export interface UserEmailSettings {
  to: string[];
  cc: string[];
  bcc: string[];
  updatedAt?: string;
}

function sanitizeFirebaseUserDocId(raw: string): string {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
}

function normalizeUserMatchKey(raw: string): string {
  return String(raw || '').trim().toLowerCase().replace(/[^a-z0-9._@-]/g, '');
}

function dedupeUserProfilesList(items: UserProfileData[]): UserProfileData[] {
  const byKey = new Map<string, UserProfileData>();
  for (const item of items) {
    if (!item || (!item.id && !item.personnelCode)) continue;
    const matchKey = normalizeUserMatchKey(item.personnelCode || item.id) || sanitizeFirebaseUserDocId(item.id);
    if (!matchKey) continue;
    const prev = byKey.get(matchKey);
    if (!prev) {
      byKey.set(matchKey, item);
      continue;
    }
    const prevUpdated = Date.parse(prev.updatedAt || prev.createdAt || '') || 0;
    const nextUpdated = Date.parse(item.updatedAt || item.createdAt || '') || 0;
    const isReservedNext = item.id === 'developer' || item.id === 'admin';
    const isReservedPrev = prev.id === 'developer' || prev.id === 'admin';
    const preferNext =
      (isReservedNext && !isReservedPrev) ||
      (!isReservedPrev && nextUpdated >= prevUpdated);
    if (preferNext) {
      byKey.set(matchKey, item);
    }
  }
  return Array.from(byKey.values());
}

/**
 * Persists a user profile (officer or admin) directly to Firebase Firestore.
 * Uses canonical ID resolution so the same user is never double-entered.
 */
export async function saveUserProfileToFirestore(
  profile: Partial<UserProfileData> & { personnelCode: string; fullName: string },
  options: { allowRoleOverride?: boolean; onError?: (error: unknown) => void } = {}
) {
  try {
    let cleanId = sanitizeFirebaseUserDocId(profile.id || profile.personnelCode || '');
    if (!cleanId) return null;

    const nowIso = new Date().toISOString();
    let userDocRef = doc(db, 'users', cleanId);

    let existingRole: UserRole | null = null;
    let existingCreatedAt = '';
    let existingHasEmail = false;
    try {
      let existingSnap = await trackedGetDoc(userDocRef);
      if (!existingSnap.exists() && cleanId.toLowerCase() !== cleanId) {
        const lowerId = cleanId.toLowerCase();
        const lowerRef = doc(db, 'users', lowerId);
        const lowerSnap = await trackedGetDoc(lowerRef);
        if (lowerSnap.exists()) {
          cleanId = lowerId;
          userDocRef = lowerRef;
          existingSnap = lowerSnap;
        }
      }
      if (existingSnap.exists()) {
        const existingData = existingSnap.data();
        existingRole = normalizeUserRole(existingData?.role);
        existingCreatedAt = existingData?.createdAt || '';
        existingHasEmail = existingData !== undefined && Object.prototype.hasOwnProperty.call(existingData, 'email');
      }
    } catch (_) {
      // Proceed with create payload
    }

    const requestedRole = normalizeUserRole(profile.role);
    const finalRole = options.allowRoleOverride ? requestedRole : (existingRole || requestedRole);

    const payload: UserProfileData = {
      id: cleanId,
      personnelCode: String(profile.personnelCode || cleanId).trim(),
      fullName: String(profile.fullName || '').trim().toUpperCase(),
      role: finalRole,
      createdAt: existingCreatedAt || profile.createdAt || nowIso,
      updatedAt: nowIso
    };

    if (profile.designation !== undefined) payload.designation = String(profile.designation || '').trim().slice(0, 100);
    if (profile.dutyPost !== undefined) payload.dutyPost = String(profile.dutyPost || '').trim().slice(0, 100);
    if (profile.branchUnit !== undefined) payload.branchUnit = String(profile.branchUnit || '').trim().slice(0, 100);
    if (profile.phone !== undefined) payload.phone = String(profile.phone || '').trim().slice(0, 50);
    if (profile.loginCode !== undefined && String(profile.loginCode).trim() !== '') {
      payload.loginCode = String(profile.loginCode).trim().slice(0, 50);
    }
    if (profile.pinHash !== undefined && String(profile.pinHash).trim() !== '') {
      payload.pinHash = String(profile.pinHash).trim().slice(0, 128);
    }
    if (profile.homepage !== undefined) {
      payload.homepage = profile.homepage === 'transactions' ? 'transactions' : 'attendance';
    }
    if (profile.emailSettings) payload.emailSettings = profile.emailSettings;

    if (existingHasEmail) {
      await setDoc(userDocRef, { ...payload, email: deleteField() }, { merge: true });
      const { docBytes } = estimateFirestoreDocStorageBytes(userDocRef.path, payload as unknown as Record<string, unknown>);
      recordQuotaUsage({
        writeOps: 1,
        writeUnits: Math.max(1, Math.ceil(docBytes / 1024))
      });
    } else {
      await trackedSetDoc(userDocRef, payload, { merge: true });
    }
    return payload;
  } catch (err) {
    console.warn('Failed to save user profile to Firestore:', err);
    options.onError?.(err);
    return null;
  }
}

/**
 * Fetches a single user profile from Firebase Firestore by Clock Number / user ID.
 */
export async function getUserProfileFromFirestore(userId: string): Promise<UserProfileData | null> {
  try {
    const cleanId = sanitizeFirebaseUserDocId(userId);
    if (!cleanId) return null;

    const snap = await trackedGetDoc(doc(db, 'users', cleanId));
    if (snap.exists()) {
      return snap.data() as UserProfileData;
    }
    const lowerId = cleanId.toLowerCase();
    if (lowerId !== cleanId) {
      const lowerSnap = await trackedGetDoc(doc(db, 'users', lowerId));
      if (lowerSnap.exists()) {
        return lowerSnap.data() as UserProfileData;
      }
    }
    return null;
  } catch (err) {
    console.warn('Failed to fetch user profile from Firestore:', err);
    return null;
  }
}

/**
 * Subscribes in real time to a single canonical user profile document in Firestore.
 * Returns an unsubscribe function.
 */
export function subscribeToUserProfileInFirestore(
  userId: string,
  onProfile: (profile: UserProfileData | null) => void,
  onError?: (error: unknown) => void
): () => void {
  const cleanId = sanitizeFirebaseUserDocId(userId);
  if (!cleanId) return () => {};
  try {
    const userDocRef = doc(db, 'users', cleanId);
    return trackedOnSnapshotDoc(
      userDocRef,
      (snap) => {
        if (snap.exists()) {
          onProfile(snap.data() as UserProfileData);
        } else {
          onProfile(null);
        }
      },
      (err) => {
        console.warn('User profile real-time listener error:', err);
        onError?.(err);
      }
    );
  } catch (err) {
    console.warn('Failed to subscribe to user profile:', err);
    return () => {};
  }
}

/**
 * Lists all users (officers and admins) from Firebase Firestore for Admin User Management.
 */
export async function listUsersFromFirestore(): Promise<UserProfileData[]> {
  try {
    const q = query(
      collection(db, 'users'),
      where('role', 'in', ['developer', 'admin', 'officer']),
      limit(100)
    );
    const snap = await trackedGetDocs(q, 'users');
    const results: UserProfileData[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data() as UserProfileData;
      if (data && (data.id || data.personnelCode)) {
        results.push({ ...data, id: data.id || docSnap.id });
      }
    });
    return dedupeUserProfilesList(results);
  } catch (err) {
    console.warn('Failed to list users from Firestore:', err);
    return [];
  }
}

/**
 * Subscribes in real time to the Firestore users directory (officers & admins, bounded to 100).
 * Returns an unsubscribe function.
 */
export function subscribeToUsersDirectoryInFirestore(
  onUsers: (users: UserProfileData[]) => void,
  onError?: (error: unknown) => void
): () => void {
  try {
    const q = query(
      collection(db, 'users'),
      where('role', 'in', ['developer', 'admin', 'officer']),
      limit(100)
    );
    return trackedOnSnapshotQuery(
      q,
      'users',
      (snap) => {
        const results: UserProfileData[] = [];
        snap.forEach((docSnap) => {
          const data = docSnap.data() as UserProfileData;
          if (data && (data.id || data.personnelCode)) {
            results.push({ ...data, id: data.id || docSnap.id });
          }
        });
        onUsers(dedupeUserProfilesList(results));
      },
      (err) => {
        console.warn('Users directory real-time listener error:', err);
        onError?.(err);
      }
    );
  } catch (err) {
    console.warn('Failed to subscribe to users directory:', err);
    return () => {};
  }
}

/**
 * Removes a user profile (and its settings doc) from Firebase Firestore.
 */
export async function deleteUserFromFirestore(userId: string): Promise<boolean> {
  try {
    const cleanId = String(userId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId || cleanId === 'admin' || cleanId === 'developer') return false;

    try {
      await trackedDeleteDoc(doc(db, 'users', cleanId, 'settings', 'email'));
    } catch (_) {
      // Settings doc may not exist
    }
    await trackedDeleteDoc(doc(db, 'users', cleanId));
    return true;
  } catch (err) {
    console.warn('Failed to delete user from Firestore:', err);
    return false;
  }
}

/**
 * Persists user mail settings (To, CC, BCC) directly to Firebase Firestore.
 */
export async function saveUserEmailSettingsToFirestore(userId: string, emailSettings: UserEmailSettings) {
  try {
    const cleanId = String(userId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) return false;

    const nowIso = new Date().toISOString();
    const cleanTo = (emailSettings.to || []).map(s => String(s).trim()).filter(Boolean).slice(0, 30);
    const cleanCc = (emailSettings.cc || []).map(s => String(s).trim()).filter(Boolean).slice(0, 30);
    const cleanBcc = (emailSettings.bcc || []).map(s => String(s).trim()).filter(Boolean).slice(0, 30);

    const userDocRef = doc(db, 'users', cleanId);
    const existingSnap = await trackedGetDoc(userDocRef);
    const existingData = existingSnap.exists() ? existingSnap.data() : null;

    await trackedSetDoc(userDocRef, {
      id: cleanId,
      personnelCode: existingData?.personnelCode || cleanId,
      fullName: existingData?.fullName || (cleanId === 'developer' ? 'Lead Developer' : cleanId === 'admin' ? 'System Administrator' : cleanId),
      role: existingData?.role || (cleanId === 'developer' ? 'developer' : cleanId === 'admin' ? 'admin' : 'officer'),
      emailSettings: {
        to: cleanTo,
        cc: cleanCc,
        bcc: cleanBcc,
        updatedAt: nowIso
      },
      createdAt: existingData?.createdAt || nowIso,
      updatedAt: nowIso
    }, { merge: true });

    const settingsDocRef = doc(db, 'users', cleanId, 'settings', 'email');
    await trackedSetDoc(settingsDocRef, {
      id: 'email',
      userId: cleanId,
      to: cleanTo,
      cc: cleanCc,
      bcc: cleanBcc,
      updatedAt: nowIso
    }, { merge: true });

    return true;
  } catch (err) {
    console.warn('Failed to save email settings to Firestore:', err);
    return false;
  }
}

/**
 * Fetches user mail settings from Firebase Firestore.
 */
export async function getUserEmailSettingsFromFirestore(userId: string): Promise<UserEmailSettings | null> {
  try {
    const cleanId = String(userId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) return null;

    const userSnap = await trackedGetDoc(doc(db, 'users', cleanId));
    if (userSnap.exists()) {
      const data = userSnap.data();
      if (data && data.emailSettings && Array.isArray(data.emailSettings.to)) {
        return {
          to: data.emailSettings.to || [],
          cc: data.emailSettings.cc || [],
          bcc: data.emailSettings.bcc || [],
          updatedAt: data.emailSettings.updatedAt || ''
        };
      }
    }

    const settingSnap = await trackedGetDoc(doc(db, 'users', cleanId, 'settings', 'email'));
    if (settingSnap.exists()) {
      const data = settingSnap.data();
      return {
        to: data.to || [],
        cc: data.cc || [],
        bcc: data.bcc || [],
        updatedAt: data.updatedAt || ''
      };
    }
    return null;
  } catch (err) {
    console.warn('Failed to get email settings from Firestore:', err);
    return null;
  }
}

export async function seedAdminUserInFirestore() {
  try {
    const adminRef = doc(db, 'users', 'admin');
    const existingSnap = await trackedGetDoc(adminRef);
    if (existingSnap.exists()) {
      return;
    }
    await trackedSetDoc(adminRef, {
      id: 'admin',
      personnelCode: 'admin',
      fullName: 'System Administrator',
      designation: 'Admin',
      dutyPost: '',
      branchUnit: 'Cumilla',
      phone: '',
      loginCode: 'admin',
      role: 'admin',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: new Date().toISOString()
    });
    console.log('Admin user seeded in Firestore successfully.');
  } catch (err) {
    console.log('Firestore admin seed note:', err);
  }
}

export async function seedDeveloperUserInFirestore() {
  try {
    const devRef = doc(db, 'users', 'developer');
    const existingSnap = await trackedGetDoc(devRef);
    if (existingSnap.exists()) {
      return;
    }
    await trackedSetDoc(devRef, {
      id: 'developer',
      personnelCode: 'developer',
      fullName: 'Lead Developer',
      designation: 'Developer',
      dutyPost: '',
      branchUnit: 'Cumilla',
      phone: '',
      loginCode: 'developer',
      pinHash: 'c28ad65ed785df0c264fc41c010d29579677305559d698e533c99732c42cd4cd',
      role: 'developer',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: new Date().toISOString()
    });
    console.log('Developer user seeded in Firestore successfully.');
  } catch (err) {
    console.log('Firestore developer seed note:', err);
  }
}

export type MasterlogCategory =
  | 'pf_portal'
  | 'id_card'
  | 'attendance'
  | 'attendance_admin'
  | 'training'
  | 'auth_users'
  | 'mail_reports'
  | 'masterlogs'
  | 'system';

export type MasterlogStatus = 'success' | 'info' | 'warning' | 'error';
export type MasterlogActorRole = 'developer' | 'admin' | 'officer' | 'user' | 'system';

export interface MasterlogMeta {
  clockNumber?: string;
  zone?: string;
  client?: string;
  count?: string;
  method?: string;
  note?: string;
  device?: string;
}

export interface MasterlogEntry {
  id: string;
  timestamp: string;
  createdAtMs: number;
  dateKey: string;
  category: MasterlogCategory;
  module: string;
  action: string;
  status: MasterlogStatus;
  actor: string;
  actorRole: MasterlogActorRole;
  target?: string;
  details?: string;
  source?: string;
  meta?: MasterlogMeta;
}

const VALID_MASTERLOG_CATEGORIES = new Set<string>([
  'pf_portal',
  'id_card',
  'attendance',
  'attendance_admin',
  'training',
  'auth_users',
  'mail_reports',
  'masterlogs',
  'system'
]);

const VALID_MASTERLOG_STATUSES = new Set<string>(['success', 'info', 'warning', 'error']);
const VALID_MASTERLOG_ROLES = new Set<string>(['developer', 'admin', 'officer', 'user', 'system']);

function clipMasterlogStr(val: unknown, maxLen: number): string {
  return String(val ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeMasterlogPayload(input: Partial<MasterlogEntry>): MasterlogEntry {
  const now = new Date();
  const rawMs = Number(input.createdAtMs);
  const createdAtMs =
    Number.isFinite(rawMs) && rawMs >= 1700000000000 && rawMs <= 4102444800000
      ? Math.floor(rawMs)
      : now.getTime();
  const tsDate = new Date(createdAtMs);
  const isoTs = clipMasterlogStr(input.timestamp || tsDate.toISOString(), 40) || now.toISOString();
  const rawDateKey = clipMasterlogStr(input.dateKey || isoTs.slice(0, 10), 16);
  const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDateKey)
    ? rawDateKey
    : tsDate.toISOString().slice(0, 10);

  const rawId = String(input.id || `mlog_${createdAtMs}_${Math.random().toString(36).slice(2, 8)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  const id = rawId.length >= 3 ? rawId : `ml_${rawId}_${createdAtMs}`.slice(0, 128);

  const category = (VALID_MASTERLOG_CATEGORIES.has(String(input.category || ''))
    ? input.category
    : 'system') as MasterlogCategory;
  const status = (VALID_MASTERLOG_STATUSES.has(String(input.status || ''))
    ? input.status
    : 'info') as MasterlogStatus;
  const actorRole = (VALID_MASTERLOG_ROLES.has(String(input.actorRole || ''))
    ? input.actorRole
    : 'user') as MasterlogActorRole;

  const payload: MasterlogEntry = {
    id,
    timestamp: isoTs.length >= 10 ? isoTs : now.toISOString(),
    createdAtMs,
    dateKey,
    category,
    module: clipMasterlogStr(input.module, 80) || 'Dashboard',
    action: clipMasterlogStr(input.action, 120) || 'Event',
    status,
    actor: clipMasterlogStr(input.actor, 140) || 'Guest / Dashboard User',
    actorRole
  };

  const target = clipMasterlogStr(input.target, 160);
  if (target) payload.target = target;

  const details = clipMasterlogStr(input.details, 600);
  if (details) payload.details = details;

  const source = clipMasterlogStr(input.source, 80);
  if (source) payload.source = source;

  if (input.meta && typeof input.meta === 'object') {
    const meta: MasterlogMeta = {};
    const clockNumber = clipMasterlogStr(input.meta.clockNumber, 60);
    const zone = clipMasterlogStr(input.meta.zone, 120);
    const client = clipMasterlogStr(input.meta.client, 140);
    const count = clipMasterlogStr(input.meta.count, 40);
    const method = clipMasterlogStr(input.meta.method, 80);
    const note = clipMasterlogStr(input.meta.note, 240);
    const device = clipMasterlogStr(input.meta.device, 80);
    if (clockNumber) meta.clockNumber = clockNumber;
    if (zone) meta.zone = zone;
    if (client) meta.client = client;
    if (count) meta.count = count;
    if (method) meta.method = method;
    if (note) meta.note = note;
    if (device) meta.device = device;
    if (Object.keys(meta).length > 0) {
      payload.meta = meta;
    }
  }

  return payload;
}

export async function recordMasterlogToFirestore(entry: Partial<MasterlogEntry>): Promise<MasterlogEntry | null> {
  try {
    const payload = sanitizeMasterlogPayload(entry);
    await trackedSetDoc(doc(db, 'masterlogs', payload.id), payload);
    return payload;
  } catch (err) {
    console.warn('Failed to write masterlog to Firestore:', err);
    return null;
  }
}

export async function listMasterlogsResultFromFirestore(
  options: { maxResults?: number; minCreatedAtMs?: number } = {}
): Promise<{ items: MasterlogEntry[]; ok: boolean }> {
  try {
    const maxResults = Math.min(Math.max(Number(options.maxResults) || 250, 1), 500);
    const minMs =
      Number.isFinite(Number(options.minCreatedAtMs)) && Number(options.minCreatedAtMs) >= 1700000000000
        ? Math.floor(Number(options.minCreatedAtMs))
        : 1700000000000;
    const q = query(
      collection(db, 'masterlogs'),
      where('createdAtMs', '>=', minMs),
      orderBy('createdAtMs', 'desc'),
      limit(maxResults)
    );
    const snap = await trackedGetDocs(q, 'masterlogs');
    const items: MasterlogEntry[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data() as MasterlogEntry;
      if (data && (data.id || docSnap.id)) {
        items.push({ ...data, id: data.id || docSnap.id });
      }
    });
    return { items, ok: true };
  } catch (err) {
    console.warn('Failed to list masterlogs from Firestore:', err);
    return { items: [], ok: false };
  }
}

export async function listMasterlogsFromFirestore(options: { maxResults?: number; minCreatedAtMs?: number } = {}): Promise<MasterlogEntry[]> {
  const res = await listMasterlogsResultFromFirestore(options);
  return res.items;
}

export function subscribeToMasterlogsInFirestore(
  options: { maxResults?: number; minCreatedAtMs?: number } = {},
  onLogs: (items: MasterlogEntry[]) => void,
  onError?: (error: unknown) => void
): () => void {
  try {
    const maxResults = Math.min(Math.max(Number(options.maxResults) || 250, 1), 400);
    const minMs =
      Number.isFinite(Number(options.minCreatedAtMs)) && Number(options.minCreatedAtMs) >= 1700000000000
        ? Math.floor(Number(options.minCreatedAtMs))
        : 1700000000000;
    const q = query(
      collection(db, 'masterlogs'),
      where('createdAtMs', '>=', minMs),
      orderBy('createdAtMs', 'desc'),
      limit(maxResults)
    );
    return trackedOnSnapshotQuery(
      q,
      'masterlogs',
      (snap) => {
        const items: MasterlogEntry[] = [];
        snap.forEach((docSnap) => {
          const data = docSnap.data() as MasterlogEntry;
          if (data && (data.id || docSnap.id)) {
            items.push({ ...data, id: data.id || docSnap.id });
          }
        });
        onLogs(items);
      },
      (err) => {
        console.warn('Masterlogs real-time listener error:', err);
        onError?.(err);
      }
    );
  } catch (err) {
    console.warn('Failed to subscribe to masterlogs:', err);
    return () => {};
  }
}

export async function deleteMasterlogFromFirestore(logId: string): Promise<boolean> {
  try {
    const cleanId = String(logId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) return false;
    await trackedDeleteDoc(doc(db, 'masterlogs', cleanId));
    return true;
  } catch (err) {
    console.warn('Failed to delete masterlog from Firestore:', err);
    return false;
  }
}

export type AppNotificationCategory = 'apk_update' | 'important' | 'general';
export type AppNotificationActionType = 'none' | 'apk_update' | 'route';

export interface AppNotificationData {
  id: string;
  title: string;
  message: string;
  category: AppNotificationCategory;
  actionType: AppNotificationActionType;
  actionTarget?: string;
  createdBy: string;
  createdAt: string;
  createdAtMs: number;
}

const VALID_NOTIF_CATEGORIES = new Set<string>(['apk_update', 'important', 'general']);
const VALID_NOTIF_ACTION_TYPES = new Set<string>(['none', 'apk_update', 'route']);
const VALID_NOTIF_ROUTE_TARGETS = new Set<string>([
  '#tools-attendance',
  '#tools-pf',
  '#tools-id-card',
  '#tools-training',
  '#tools-download',
  '#tools-masterlogs'
]);
const NOTIF_ROUTE_PATTERN = /^#[a-zA-Z0-9_-]{1,79}$/;
const NOTIF_ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

function clipNotifStr(val: unknown, maxLen: number): string {
  return String(val ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeAppNotificationPayload(input: Partial<AppNotificationData>): AppNotificationData {
  const nowMs = Date.now();
  const rawMs = Number(input.createdAtMs);
  const createdAtMs =
    Number.isFinite(rawMs) &&
    rawMs >= nowMs - 3600000 &&
    rawMs <= nowMs + 600000 &&
    rawMs >= 1700000000000 &&
    rawMs <= 4102444800000
      ? Math.floor(rawMs)
      : nowMs;
  const isoCandidate = clipNotifStr(input.createdAt, 40);
  const createdAt = NOTIF_ISO_PATTERN.test(isoCandidate)
    ? isoCandidate
    : new Date(createdAtMs).toISOString();

  const rawId = String(input.id || `notif_${createdAtMs}_${Math.random().toString(36).slice(2, 8)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  const id = rawId.length >= 3 ? rawId : `nt_${rawId}_${createdAtMs}`.slice(0, 128);

  const category = (VALID_NOTIF_CATEGORIES.has(String(input.category || ''))
    ? input.category
    : 'general') as AppNotificationCategory;
  const actionType = (VALID_NOTIF_ACTION_TYPES.has(String(input.actionType || ''))
    ? input.actionType
    : 'none') as AppNotificationActionType;

  const rawTitle = clipNotifStr(input.title, 120);
  const rawMessage = clipNotifStr(input.message, 600);
  const title = rawTitle.length >= 2 ? rawTitle : 'G4S Cumilla Update';
  const message = rawMessage.length >= 3 ? rawMessage : 'New update notification.';

  const payload: AppNotificationData = {
    id,
    title,
    message,
    category,
    actionType,
    createdBy: clipNotifStr(input.createdBy, 140) || 'System Administrator',
    createdAt,
    createdAtMs
  };

  if (actionType === 'route') {
    const rawTarget = clipNotifStr(input.actionTarget, 80);
    payload.actionTarget = VALID_NOTIF_ROUTE_TARGETS.has(rawTarget)
      ? rawTarget
      : '#tools-attendance';
  } else if (actionType === 'apk_update') {
    const rawTarget = clipNotifStr(input.actionTarget, 80);
    if (NOTIF_ROUTE_PATTERN.test(rawTarget) && VALID_NOTIF_ROUTE_TARGETS.has(rawTarget)) {
      payload.actionTarget = rawTarget;
    }
  }

  return payload;
}

export async function publishAppNotificationToFirestore(
  input: Partial<AppNotificationData>
): Promise<AppNotificationData> {
  const payload = sanitizeAppNotificationPayload(input);
  try {
    await trackedSetDoc(doc(db, 'app_notifications', payload.id), payload);
    return payload;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `app_notifications/${payload.id}`);
  }
}

export async function listAppNotificationsFromFirestore(maxResults = 20): Promise<AppNotificationData[]> {
  try {
    const safeLimit = Math.min(Math.max(Number(maxResults) || 20, 1), 50);
    const q = query(
      collection(db, 'app_notifications'),
      where('createdAtMs', '>=', 1700000000000),
      orderBy('createdAtMs', 'desc'),
      limit(safeLimit)
    );
    const snap = await trackedGetDocs(q, 'app_notifications');
    const items: AppNotificationData[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data() as AppNotificationData;
      if (data && data.id) items.push(data);
    });
    return items;
  } catch (err) {
    console.warn('Failed to list app notifications from Firestore:', err);
    return [];
  }
}

export async function deleteAppNotificationFromFirestore(notifId: string): Promise<boolean> {
  const cleanId = String(notifId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!cleanId) return false;
  try {
    await trackedDeleteDoc(doc(db, 'app_notifications', cleanId));
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `app_notifications/${cleanId}`);
  }
}

export function subscribeToLatestAppNotifications(
  onItems: (items: AppNotificationData[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(db, 'app_notifications'),
    where('createdAtMs', '>=', 1700000000000),
    orderBy('createdAtMs', 'desc'),
    limit(5)
  );
  return trackedOnSnapshotQuery(
    q,
    'app_notifications',
    (snap) => {
      const items: AppNotificationData[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data() as AppNotificationData;
        if (data && data.id) items.push(data);
      });
      onItems(items);
    },
    (err) => {
      console.warn('App notification listener error:', err);
      if (onError) onError(err);
    }
  );
}

export interface FirestoreBackupUserSetting {
  id: string;
  userId: string;
  to: string[];
  cc: string[];
  bcc: string[];
  updatedAt?: string;
}

export interface FirestoreBackupPayload {
  schemaVersion: number;
  app: string;
  exportedAt: string;
  source: {
    projectId: string;
    databaseId: string;
  };
  counts: {
    users: number;
    userSettings: number;
    masterlogs: number;
    appNotifications: number;
  };
  collections: {
    users: UserProfileData[];
    userSettings: FirestoreBackupUserSetting[];
    masterlogs: MasterlogEntry[];
    appNotifications: AppNotificationData[];
  };
}

export interface FirestoreBackupImportSummary {
  users: { created: number; updated: number; skipped: number; failed: number };
  userSettings: { written: number; skipped: number; failed: number };
  masterlogs: { created: number; skipped: number; failed: number };
  appNotifications: {
    created: number;
    skippedExisting: number;
    skippedExpiredWindow: number;
    failed: number;
  };
}

export async function getFirestoreBackupCounts(): Promise<{
  users: number;
  masterlogs: number;
  appNotifications: number;
}> {
  try {
    const [usersSnap, mlogsSnap, notifSnap] = await Promise.all([
      trackedGetCountFromServer(query(collection(db, 'users'), where('role', 'in', ['developer', 'admin', 'officer']))),
      trackedGetCountFromServer(query(collection(db, 'masterlogs'), where('createdAtMs', '>=', 1700000000000))),
      trackedGetCountFromServer(query(collection(db, 'app_notifications'), where('createdAtMs', '>=', 1700000000000)))
    ]);
    return {
      users: usersSnap.data().count || 0,
      masterlogs: mlogsSnap.data().count || 0,
      appNotifications: notifSnap.data().count || 0
    };
  } catch (err) {
    console.warn('Failed to fetch Firestore backup counts:', err);
    return { users: 0, masterlogs: 0, appNotifications: 0 };
  }
}

export async function exportAllFirestoreBackup(
  onProgress?: (info: { stage: string; detail?: string }) => void
): Promise<FirestoreBackupPayload> {
  onProgress?.({ stage: 'users' });
  const users: UserProfileData[] = [];
  let userCursor: QueryDocumentSnapshot<DocumentData> | null = null;
  for (let page = 0; page < 10; page += 1) {
    const uq: Query<DocumentData> = userCursor
      ? query(
          collection(db, 'users'),
          where('role', 'in', ['developer', 'admin', 'officer']),
          startAfter(userCursor),
          limit(200)
        )
      : query(
          collection(db, 'users'),
          where('role', 'in', ['developer', 'admin', 'officer']),
          limit(200)
        );
    const snap: QuerySnapshot<DocumentData> = await trackedGetDocs(uq, 'users');
    if (snap.empty) break;
    snap.forEach((docSnap) => {
      const raw = docSnap.data() as UserProfileData;
      if (raw && (raw.id || docSnap.id)) {
        users.push({ ...raw, id: raw.id || docSnap.id });
      }
    });
    userCursor = snap.docs[snap.docs.length - 1] || null;
    if (snap.size < 200) break;
  }

  onProgress?.({ stage: 'settings' });
  const userSettings: FirestoreBackupUserSetting[] = [];
  const batchSize = 15;
  for (let i = 0; i < users.length; i += batchSize) {
    const slice = users.slice(i, i + batchSize);
    const settled = await Promise.all(
      slice.map(async (u) => {
        const cleanId = sanitizeFirebaseUserDocId(u.id || u.personnelCode);
        if (!cleanId) return null;
        try {
          const sSnap = await trackedGetDoc(doc(db, 'users', cleanId, 'settings', 'email'));
          if (!sSnap.exists()) return null;
          const data = sSnap.data();
          return {
            id: String(data?.id || 'email'),
            userId: String(data?.userId || cleanId),
            to: Array.isArray(data?.to) ? data.to.map((v: unknown) => String(v)) : [],
            cc: Array.isArray(data?.cc) ? data.cc.map((v: unknown) => String(v)) : [],
            bcc: Array.isArray(data?.bcc) ? data.bcc.map((v: unknown) => String(v)) : [],
            updatedAt: data?.updatedAt ? String(data.updatedAt) : undefined
          } as FirestoreBackupUserSetting;
        } catch (_) {
          return null;
        }
      })
    );
    settled.forEach((item) => {
      if (item) userSettings.push(item);
    });
  }

  onProgress?.({ stage: 'masterlogs' });
  const masterlogs: MasterlogEntry[] = [];
  let mlogCursor: QueryDocumentSnapshot<DocumentData> | null = null;
  for (let page = 0; page < 10; page += 1) {
    const mq: Query<DocumentData> = mlogCursor
      ? query(
          collection(db, 'masterlogs'),
          where('createdAtMs', '>=', 1700000000000),
          orderBy('createdAtMs', 'desc'),
          startAfter(mlogCursor),
          limit(500)
        )
      : query(
          collection(db, 'masterlogs'),
          where('createdAtMs', '>=', 1700000000000),
          orderBy('createdAtMs', 'desc'),
          limit(500)
        );
    const snap: QuerySnapshot<DocumentData> = await trackedGetDocs(mq, 'masterlogs');
    if (snap.empty) break;
    snap.forEach((docSnap) => {
      const raw = docSnap.data() as MasterlogEntry;
      if (raw && (raw.id || docSnap.id)) {
        masterlogs.push({ ...raw, id: raw.id || docSnap.id });
      }
    });
    mlogCursor = snap.docs[snap.docs.length - 1] || null;
    if (snap.size < 500) break;
  }

  onProgress?.({ stage: 'notifications' });
  const appNotifications: AppNotificationData[] = [];
  try {
    const nq = query(
      collection(db, 'app_notifications'),
      where('createdAtMs', '>=', 1700000000000),
      orderBy('createdAtMs', 'desc'),
      limit(200)
    );
    const nSnap = await trackedGetDocs(nq, 'app_notifications');
    nSnap.forEach((docSnap) => {
      const raw = docSnap.data() as AppNotificationData;
      if (raw && (raw.id || docSnap.id)) {
        appNotifications.push({ ...raw, id: raw.id || docSnap.id });
      }
    });
  } catch (err) {
    console.warn('Backup notifications read skipped:', err);
  }

  return {
    schemaVersion: 1,
    app: 'G4S Cumilla Branch Dashboard',
    exportedAt: new Date().toISOString(),
    source: {
      projectId: String(firebaseConfig.projectId || ''),
      databaseId: String(firebaseConfig.firestoreDatabaseId || '')
    },
    counts: {
      users: users.length,
      userSettings: userSettings.length,
      masterlogs: masterlogs.length,
      appNotifications: appNotifications.length
    },
    collections: {
      users,
      userSettings,
      masterlogs,
      appNotifications
    }
  };
}

export function parseFirestoreBackupPayload(
  rawJson: unknown
): { ok: true; payload: FirestoreBackupPayload } | { ok: false; error: string } {
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
    return { ok: false, error: 'Backup file must be a JSON object.' };
  }
  const obj = rawJson as Record<string, unknown>;
  const root =
    obj.collections && typeof obj.collections === 'object' && !Array.isArray(obj.collections)
      ? (obj.collections as Record<string, unknown>)
      : obj;

  const users = Array.isArray(root.users) ? (root.users as UserProfileData[]) : [];
  const userSettings = Array.isArray(root.userSettings)
    ? (root.userSettings as FirestoreBackupUserSetting[])
    : [];
  const masterlogs = Array.isArray(root.masterlogs) ? (root.masterlogs as MasterlogEntry[]) : [];
  const appNotifications = Array.isArray(root.appNotifications)
    ? (root.appNotifications as AppNotificationData[])
    : [];

  if (
    !Array.isArray(root.users) &&
    !Array.isArray(root.userSettings) &&
    !Array.isArray(root.masterlogs) &&
    !Array.isArray(root.appNotifications)
  ) {
    return {
      ok: false,
      error: 'No valid backup collections (users, userSettings, masterlogs, appNotifications) found.'
    };
  }

  const src =
    obj.source && typeof obj.source === 'object' && !Array.isArray(obj.source)
      ? (obj.source as Record<string, unknown>)
      : {};

  return {
    ok: true,
    payload: {
      schemaVersion: Number(obj.schemaVersion) || 1,
      app: String(obj.app || 'G4S Cumilla Branch Dashboard'),
      exportedAt: String(obj.exportedAt || ''),
      source: {
        projectId: String(src.projectId || ''),
        databaseId: String(src.databaseId || '')
      },
      counts: {
        users: users.length,
        userSettings: userSettings.length,
        masterlogs: masterlogs.length,
        appNotifications: appNotifications.length
      },
      collections: {
        users,
        userSettings,
        masterlogs,
        appNotifications
      }
    }
  };
}

function sanitizeBackupUserRecord(raw: Partial<UserProfileData>): UserProfileData | null {
  const cleanId = sanitizeFirebaseUserDocId(raw?.id || raw?.personnelCode || '');
  if (!cleanId || cleanId.length > 100) return null;
  const nowIso = new Date().toISOString();
  const payload: UserProfileData = {
    id: cleanId,
    personnelCode: String(raw?.personnelCode || cleanId).trim().slice(0, 50) || cleanId,
    fullName: String(raw?.fullName || cleanId).trim().slice(0, 150) || cleanId,
    role: normalizeUserRole(raw?.role),
    createdAt: String(raw?.createdAt || nowIso).slice(0, 50),
    updatedAt: String(raw?.updatedAt || nowIso).slice(0, 50)
  };
  if (raw?.designation !== undefined) payload.designation = String(raw.designation || '').trim().slice(0, 100);
  if (raw?.dutyPost !== undefined) payload.dutyPost = String(raw.dutyPost || '').trim().slice(0, 100);
  if (raw?.branchUnit !== undefined) payload.branchUnit = String(raw.branchUnit || '').trim().slice(0, 100);
  if (raw?.phone !== undefined) payload.phone = String(raw.phone || '').trim().slice(0, 50);
  if (raw?.loginCode !== undefined && String(raw.loginCode).trim() !== '') {
    payload.loginCode = String(raw.loginCode).trim().slice(0, 50);
  }
  if (raw?.pinHash !== undefined && String(raw.pinHash).trim() !== '') {
    payload.pinHash = String(raw.pinHash).trim().slice(0, 128);
  }
  if (raw?.homepage !== undefined) {
    payload.homepage =
      String(raw.homepage).trim().toLowerCase() === 'transactions' ? 'transactions' : 'attendance';
  }
  if (raw?.emailSettings && typeof raw.emailSettings === 'object') {
    payload.emailSettings = {
      to: Array.isArray(raw.emailSettings.to)
        ? raw.emailSettings.to.map((v) => String(v || '').trim().slice(0, 150)).filter(Boolean).slice(0, 30)
        : [],
      cc: Array.isArray(raw.emailSettings.cc)
        ? raw.emailSettings.cc.map((v) => String(v || '').trim().slice(0, 150)).filter(Boolean).slice(0, 30)
        : [],
      bcc: Array.isArray(raw.emailSettings.bcc)
        ? raw.emailSettings.bcc.map((v) => String(v || '').trim().slice(0, 150)).filter(Boolean).slice(0, 30)
        : [],
      updatedAt: String(raw.emailSettings.updatedAt || nowIso).slice(0, 50)
    };
  }
  return payload;
}

export async function importAllFirestoreBackup(
  payload: FirestoreBackupPayload,
  options: {
    mode?: 'skip_existing' | 'merge';
    onProgress?: (info: { stage: string; done: number; total: number }) => void;
  } = {}
): Promise<FirestoreBackupImportSummary> {
  const mode = options.mode === 'merge' ? 'merge' : 'skip_existing';
  const summary: FirestoreBackupImportSummary = {
    users: { created: 0, updated: 0, skipped: 0, failed: 0 },
    userSettings: { written: 0, skipped: 0, failed: 0 },
    masterlogs: { created: 0, skipped: 0, failed: 0 },
    appNotifications: {
      created: 0,
      skippedExisting: 0,
      skippedExpiredWindow: 0,
      failed: 0
    }
  };

  const users = payload.collections.users || [];
  const settings = payload.collections.userSettings || [];
  const masterlogs = payload.collections.masterlogs || [];
  const notifs = payload.collections.appNotifications || [];
  const total = users.length + settings.length + masterlogs.length + notifs.length;
  let done = 0;

  for (const rawUser of users) {
    done += 1;
    options.onProgress?.({ stage: 'users', done, total });
    const cleanUser = sanitizeBackupUserRecord(rawUser);
    if (!cleanUser) {
      summary.users.failed += 1;
      continue;
    }
    try {
      const ref = doc(db, 'users', cleanUser.id);
      const existingSnap = await trackedGetDoc(ref);
      if (existingSnap.exists()) {
        if (mode === 'skip_existing') {
          summary.users.skipped += 1;
          continue;
        }
        const existingData = existingSnap.data();
        const canonicalId = String(existingData?.id || cleanUser.id);
        await trackedSetDoc(ref, { ...cleanUser, id: canonicalId }, { merge: true });
        summary.users.updated += 1;
      } else {
        await trackedSetDoc(ref, cleanUser);
        summary.users.created += 1;
      }
    } catch (_) {
      summary.users.failed += 1;
    }
  }

  for (const rawSetting of settings) {
    done += 1;
    options.onProgress?.({ stage: 'settings', done, total });
    const cleanUserId = sanitizeFirebaseUserDocId(rawSetting?.userId || '');
    const cleanSettingId = sanitizeFirebaseUserDocId(rawSetting?.id || 'email') || 'email';
    if (!cleanUserId) {
      summary.userSettings.failed += 1;
      continue;
    }
    try {
      const ref = doc(db, 'users', cleanUserId, 'settings', cleanSettingId);
      if (mode === 'skip_existing') {
        const snap = await trackedGetDoc(ref);
        if (snap.exists()) {
          summary.userSettings.skipped += 1;
          continue;
        }
      }
      await trackedSetDoc(
        ref,
        {
          id: cleanSettingId.slice(0, 50),
          userId: cleanUserId.slice(0, 100),
          to: Array.isArray(rawSetting.to)
            ? rawSetting.to.map((v) => String(v || '').trim().slice(0, 150)).filter(Boolean).slice(0, 30)
            : [],
          cc: Array.isArray(rawSetting.cc)
            ? rawSetting.cc.map((v) => String(v || '').trim().slice(0, 150)).filter(Boolean).slice(0, 30)
            : [],
          bcc: Array.isArray(rawSetting.bcc)
            ? rawSetting.bcc.map((v) => String(v || '').trim().slice(0, 150)).filter(Boolean).slice(0, 30)
            : [],
          updatedAt: String(rawSetting.updatedAt || new Date().toISOString()).slice(0, 50)
        },
        { merge: true }
      );
      summary.userSettings.written += 1;
    } catch (_) {
      summary.userSettings.failed += 1;
    }
  }

  const mlogChunkSize = 10;
  for (let i = 0; i < masterlogs.length; i += mlogChunkSize) {
    const slice = masterlogs.slice(i, i + mlogChunkSize);
    await Promise.all(
      slice.map(async (rawLog) => {
        const sanitized = sanitizeMasterlogPayload(rawLog || {});
        try {
          const ref = doc(db, 'masterlogs', sanitized.id);
          const snap = await trackedGetDoc(ref);
          if (snap.exists()) {
            summary.masterlogs.skipped += 1;
            return;
          }
          await trackedSetDoc(ref, sanitized);
          summary.masterlogs.created += 1;
        } catch (_) {
          summary.masterlogs.failed += 1;
        }
      })
    );
    done += slice.length;
    options.onProgress?.({ stage: 'masterlogs', done, total });
  }

  const nowMs = Date.now();
  for (const rawNotif of notifs) {
    done += 1;
    options.onProgress?.({ stage: 'notifications', done, total });
    const cleanId = sanitizeFirebaseUserDocId(rawNotif?.id || '');
    if (!cleanId || cleanId.length < 3) {
      summary.appNotifications.failed += 1;
      continue;
    }
    try {
      const ref = doc(db, 'app_notifications', cleanId);
      const snap = await trackedGetDoc(ref);
      if (snap.exists()) {
        summary.appNotifications.skippedExisting += 1;
        continue;
      }
      const rawMs = Number(rawNotif?.createdAtMs);
      if (!Number.isFinite(rawMs) || rawMs < nowMs - 3600000 || rawMs > nowMs + 600000) {
        summary.appNotifications.skippedExpiredWindow += 1;
        continue;
      }
      const payloadNotif = sanitizeAppNotificationPayload({ ...rawNotif, id: cleanId });
      await trackedSetDoc(ref, payloadNotif);
      summary.appNotifications.created += 1;
    } catch (_) {
      summary.appNotifications.failed += 1;
    }
  }

  invalidateFirestoreStorageCache();
  return summary;
}

export async function previewOldFirestoreData(cutoffMs: number): Promise<{
  masterlogs: number;
  appNotifications: number;
}> {
  const safeCutoff = Math.floor(Number(cutoffMs) || 0);
  if (safeCutoff <= 1700000000000) {
    return { masterlogs: 0, appNotifications: 0 };
  }
  try {
    const [mlogsSnap, notifSnap] = await Promise.all([
      trackedGetCountFromServer(
        query(
          collection(db, 'masterlogs'),
          where('createdAtMs', '>=', 1700000000000),
          where('createdAtMs', '<', safeCutoff)
        )
      ),
      trackedGetCountFromServer(
        query(
          collection(db, 'app_notifications'),
          where('createdAtMs', '>=', 1700000000000),
          where('createdAtMs', '<', safeCutoff)
        )
      )
    ]);
    return {
      masterlogs: mlogsSnap.data().count || 0,
      appNotifications: notifSnap.data().count || 0
    };
  } catch (err) {
    console.warn('Failed to preview old Firestore records:', err);
    return { masterlogs: 0, appNotifications: 0 };
  }
}

export async function deleteOldFirestoreData(
  cutoffMs: number,
  options: {
    deleteMasterlogs?: boolean;
    deleteNotifications?: boolean;
    onProgress?: (info: { stage: string; deleted: number }) => void;
  } = {}
): Promise<{
  masterlogsDeleted: number;
  appNotificationsDeleted: number;
  failed: number;
}> {
  const safeCutoff = Math.floor(Number(cutoffMs) || 0);
  if (safeCutoff <= 1700000000000) {
    return { masterlogsDeleted: 0, appNotificationsDeleted: 0, failed: 0 };
  }

  const shouldDeleteMasterlogs = options.deleteMasterlogs !== false;
  const shouldDeleteNotifications = options.deleteNotifications !== false;
  if (!shouldDeleteMasterlogs && !shouldDeleteNotifications) {
    return { masterlogsDeleted: 0, appNotificationsDeleted: 0, failed: 0 };
  }

  let masterlogsDeleted = 0;
  let appNotificationsDeleted = 0;
  let failed = 0;

  // Layer 2: Delete old /masterlogs strictly older than cutoffMs (keeps /users & /settings untouched)
  if (shouldDeleteMasterlogs) {
    for (let round = 0; round < 16; round += 1) {
      const q: Query<DocumentData> = query(
        collection(db, 'masterlogs'),
        where('createdAtMs', '>=', 1700000000000),
        where('createdAtMs', '<', safeCutoff),
        limit(150)
      );
      const snap: QuerySnapshot<DocumentData> = await trackedGetDocs(q, 'masterlogs');
      if (snap.empty) break;

      let deletedInRound = 0;
      const docsList = snap.docs;
      for (let i = 0; i < docsList.length; i += 10) {
        const slice = docsList.slice(i, i + 10);
        await Promise.all(
          slice.map(async (docSnap) => {
            try {
              await trackedDeleteDoc(doc(db, 'masterlogs', docSnap.id));
              masterlogsDeleted += 1;
              deletedInRound += 1;
            } catch (_) {
              failed += 1;
            }
          })
        );
        options.onProgress?.({ stage: 'masterlogs', deleted: masterlogsDeleted });
      }
      if (deletedInRound === 0 || docsList.length < 150) break;
    }
  }

  // Layer 1: Delete old /app_notifications strictly older than cutoffMs
  if (shouldDeleteNotifications) {
    for (let round = 0; round < 10; round += 1) {
      const q: Query<DocumentData> = query(
        collection(db, 'app_notifications'),
        where('createdAtMs', '>=', 1700000000000),
        where('createdAtMs', '<', safeCutoff),
        limit(100)
      );
      const snap: QuerySnapshot<DocumentData> = await trackedGetDocs(q, 'app_notifications');
      if (snap.empty) break;

      let deletedInRound = 0;
      const docsList = snap.docs;
      for (let i = 0; i < docsList.length; i += 10) {
        const slice = docsList.slice(i, i + 10);
        await Promise.all(
          slice.map(async (docSnap) => {
            try {
              await trackedDeleteDoc(doc(db, 'app_notifications', docSnap.id));
              appNotificationsDeleted += 1;
              deletedInRound += 1;
            } catch (_) {
              failed += 1;
            }
          })
        );
        options.onProgress?.({ stage: 'notifications', deleted: appNotificationsDeleted });
      }
      if (deletedInRound === 0 || docsList.length < 100) break;
    }
  }

  invalidateFirestoreStorageCache();
  return { masterlogsDeleted, appNotificationsDeleted, failed };
}

export interface FirestoreStorageBreakdown {
  totalBytes: number;
  docBytes: number;
  indexBytes: number;
  limitBytes: number;
  freeBytes: number;
  usedPct: number;
  collections: {
    users: { count: number; sampled: number; bytes: number };
    userSettings: { estimatedCount: number; sampled: number; bytes: number };
    masterlogs: { count: number; sampled: number; bytes: number };
    appNotifications: { count: number; sampled: number; bytes: number };
    quotaMetrics: { count: number; sampled: number; bytes: number };
  };
  sampledAtMs: number;
}

export interface FirestoreQuotaSummary {
  ok: boolean;
  dateKeyPT: string;
  sourceMode: 'shared_all_devices' | 'browser_local_fallback';
  readUnitsToday: number;
  readLimitDay: number;
  readFreeDay: number;
  readPct: number;
  writeUnitsToday: number;
  deleteUnitsToday: number;
  writeTotalToday: number;
  writeLimitDay: number;
  writeFreeDay: number;
  writePct: number;
  browserReadUnitsToday: number;
  browserWriteUnitsToday: number;
  egressBytesToday: number;
  egressMonthKeyPT: string;
  egressBytesMonth: number;
  egressLimitMonth: number;
  egressFreeMonth: number;
  egressPctMonth: number;
  storage: FirestoreStorageBreakdown;
  consoleUsageUrl: string;
  syncError?: string | null;
}

const STORAGE_CACHE_KEY = 'g4s_fs_storage_cache_v1';
const STORAGE_PERSIST_TTL_MS = 300000;
let cachedStorageBreakdown: FirestoreStorageBreakdown | null = null;

export function invalidateFirestoreStorageCache() {
  cachedStorageBreakdown = null;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(STORAGE_CACHE_KEY);
    } catch (_) {
      // Ignore storage error
    }
  }
}

export async function measureFirestoreStorageSummary(forceRefresh = false): Promise<FirestoreStorageBreakdown> {
  const now = Date.now();
  if (!forceRefresh && cachedStorageBreakdown && now - cachedStorageBreakdown.sampledAtMs < STORAGE_PERSIST_TTL_MS) {
    return cachedStorageBreakdown;
  }
  if (!forceRefresh && !cachedStorageBreakdown && typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(STORAGE_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as FirestoreStorageBreakdown;
        if (parsed && parsed.sampledAtMs && now - parsed.sampledAtMs < STORAGE_PERSIST_TTL_MS) {
          cachedStorageBreakdown = parsed;
          return parsed;
        }
      }
    } catch (_) {
      // Ignore corrupt cache
    }
  }

  const [usersCountSnap, mlogsCountSnap, notifCountSnap, quotaCountSnap, usersSampleSnap, mlogsSampleSnap, notifSampleSnap, quotaSampleSnap] =
    await Promise.all([
      trackedGetCountFromServer(query(collection(db, 'users'), where('role', 'in', ['developer', 'admin', 'officer']))),
      trackedGetCountFromServer(query(collection(db, 'masterlogs'), where('createdAtMs', '>=', 1700000000000))),
      trackedGetCountFromServer(query(collection(db, 'app_notifications'), where('createdAtMs', '>=', 1700000000000))),
      trackedGetCountFromServer(query(collection(db, 'quota_metrics'), where('updatedAtMs', '>=', 1700000000000))).catch(() => null),
      trackedGetDocs(query(collection(db, 'users'), where('role', 'in', ['developer', 'admin', 'officer']), limit(100)), 'users'),
      trackedGetDocs(
        query(collection(db, 'masterlogs'), where('createdAtMs', '>=', 1700000000000), orderBy('createdAtMs', 'desc'), limit(40)),
        'masterlogs'
      ),
      trackedGetDocs(
        query(collection(db, 'app_notifications'), where('createdAtMs', '>=', 1700000000000), orderBy('createdAtMs', 'desc'), limit(25)),
        'app_notifications'
      ),
      trackedGetDocs(
        query(collection(db, 'quota_metrics'), where('updatedAtMs', '>=', 1700000000000), limit(10)),
        'quota_metrics'
      ).catch(() => null)
    ]);

  const calcSampleAvg = (snap: QuerySnapshot<DocumentData> | null, col: string) => {
    if (!snap || snap.empty) return { sampled: 0, docAvg: 0, idxAvg: 0, sampleTotalDoc: 0, sampleTotalIdx: 0 };
    let docSum = 0;
    let idxSum = 0;
    snap.forEach((d) => {
      const m = estimateFirestoreDocStorageBytes(`${col}/${d.id}`, d.data() as Record<string, unknown>);
      docSum += m.docBytes;
      idxSum += m.indexBytes;
    });
    return {
      sampled: snap.size,
      docAvg: docSum / snap.size,
      idxAvg: idxSum / snap.size,
      sampleTotalDoc: docSum,
      sampleTotalIdx: idxSum
    };
  };

  const usersCount = usersCountSnap.data().count || 0;
  const uStats = calcSampleAvg(usersSampleSnap, 'users');
  const usersDocBytes = usersCount <= uStats.sampled ? uStats.sampleTotalDoc : Math.round(uStats.docAvg * usersCount);
  const usersIdxBytes = usersCount <= uStats.sampled ? uStats.sampleTotalIdx : Math.round(uStats.idxAvg * usersCount);

  // Sample up to 20 user settings subdocs (allow list is false in rules, so direct doc gets are used)
  let settingsSampled = 0;
  let settingsPresent = 0;
  let settingsDocSum = 0;
  let settingsIdxSum = 0;
  const settingsCandidates = usersSampleSnap.docs.slice(0, 20);
  if (settingsCandidates.length > 0) {
    const settled = await Promise.all(
      settingsCandidates.map(async (uDoc) => {
        const cleanId = sanitizeFirebaseUserDocId(uDoc.id);
        if (!cleanId) return null;
        try {
          const sSnap = await trackedGetDoc(doc(db, 'users', cleanId, 'settings', 'email'));
          settingsSampled += 1;
          if (!sSnap.exists()) return null;
          return estimateFirestoreDocStorageBytes(`users/${cleanId}/settings/email`, sSnap.data() as Record<string, unknown>);
        } catch (_) {
          return null;
        }
      })
    );
    for (const item of settled) {
      if (item) {
        settingsPresent += 1;
        settingsDocSum += item.docBytes;
        settingsIdxSum += item.indexBytes;
      }
    }
  }
  const settingsRatio = settingsSampled > 0 ? settingsPresent / settingsSampled : 0;
  const estimatedSettingsCount = Math.round(usersCount * settingsRatio);
  const settingsDocBytes = settingsPresent > 0 ? Math.round((settingsDocSum / settingsPresent) * estimatedSettingsCount) : 0;
  const settingsIdxBytes = settingsPresent > 0 ? Math.round((settingsIdxSum / settingsPresent) * estimatedSettingsCount) : 0;

  const mlogsCount = mlogsCountSnap.data().count || 0;
  const mStats = calcSampleAvg(mlogsSampleSnap, 'masterlogs');
  const mlogsDocBytes = mlogsCount <= mStats.sampled ? mStats.sampleTotalDoc : Math.round(mStats.docAvg * mlogsCount);
  const mlogsIdxBytes = mlogsCount <= mStats.sampled ? mStats.sampleTotalIdx : Math.round(mStats.idxAvg * mlogsCount);

  const notifCount = notifCountSnap.data().count || 0;
  const nStats = calcSampleAvg(notifSampleSnap, 'app_notifications');
  const notifDocBytes = notifCount <= nStats.sampled ? nStats.sampleTotalDoc : Math.round(nStats.docAvg * notifCount);
  const notifIdxBytes = notifCount <= nStats.sampled ? nStats.sampleTotalIdx : Math.round(nStats.idxAvg * notifCount);

  const quotaCount = quotaCountSnap ? quotaCountSnap.data().count || 0 : 0;
  const qStats = calcSampleAvg(quotaSampleSnap, 'quota_metrics');
  const quotaDocBytes = quotaCount <= qStats.sampled ? qStats.sampleTotalDoc : Math.round(qStats.docAvg * quotaCount);
  const quotaIdxBytes = quotaCount <= qStats.sampled ? qStats.sampleTotalIdx : Math.round(qStats.idxAvg * quotaCount);

  const docBytes = usersDocBytes + settingsDocBytes + mlogsDocBytes + notifDocBytes + quotaDocBytes;
  const indexBytes = usersIdxBytes + settingsIdxBytes + mlogsIdxBytes + notifIdxBytes + quotaIdxBytes;
  const totalBytes = docBytes + indexBytes;
  const limitBytes = FIRESTORE_FREE_STORAGE_BYTES;
  const freeBytes = Math.max(0, limitBytes - totalBytes);
  const usedPct = Math.min(100, Math.round((totalBytes / limitBytes) * 10000) / 100);

  cachedStorageBreakdown = {
    totalBytes,
    docBytes,
    indexBytes,
    limitBytes,
    freeBytes,
    usedPct,
    collections: {
      users: { count: usersCount, sampled: uStats.sampled, bytes: usersDocBytes + usersIdxBytes },
      userSettings: { estimatedCount: estimatedSettingsCount, sampled: settingsSampled, bytes: settingsDocBytes + settingsIdxBytes },
      masterlogs: { count: mlogsCount, sampled: mStats.sampled, bytes: mlogsDocBytes + mlogsIdxBytes },
      appNotifications: { count: notifCount, sampled: nStats.sampled, bytes: notifDocBytes + notifIdxBytes },
      quotaMetrics: { count: quotaCount, sampled: qStats.sampled, bytes: quotaDocBytes + quotaIdxBytes }
    },
    sampledAtMs: Date.now()
  };

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(cachedStorageBreakdown));
    } catch (_) {
      // Ignore storage errors
    }
  }

  return cachedStorageBreakdown;
}

export async function getFirestoreQuotaSummary(options: { forceRefresh?: boolean } = {}): Promise<FirestoreQuotaSummary> {
  ensureQuotaDayCurrent();

  const dateKeyPT = quotaState.dateKey;
  const egressMonthKeyPT = dateKeyPT.slice(0, 7);

  // Measure storage and monthly prior-days egress BEFORE flushing and reading today's shared doc
  // so cache-miss reads on this device are flushed to Firestore before fetching the all-device total.
  const storage = await measureFirestoreStorageSummary(Boolean(options.forceRefresh));

  let priorDaysEgressBytes = 0;
  try {
    const cacheKey = 'g4s_fs_egress_month_v1';
    const now = Date.now();
    let cachedPrior: { monthKey: string; priorBytes: number; sampledAtMs: number; todayKey: string } | null = null;
    if (!options.forceRefresh && typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          parsed &&
          parsed.monthKey === egressMonthKeyPT &&
          parsed.todayKey === dateKeyPT &&
          now - Number(parsed.sampledAtMs || 0) < STORAGE_PERSIST_TTL_MS
        ) {
          cachedPrior = parsed;
        }
      }
    }
    if (cachedPrior) {
      priorDaysEgressBytes = Math.max(0, Number(cachedPrior.priorBytes) || 0);
    } else {
      const [yStr, mStr] = egressMonthKeyPT.split('-');
      const monthStartMs = Math.max(1700000000000, Date.UTC(Number(yStr), Number(mStr) - 1, 1) - 86400000);
      const qMonth = query(
        collection(db, 'quota_metrics'),
        where('updatedAtMs', '>=', monthStartMs),
        limit(35)
      );
      const monthSnap = await trackedGetDocs(qMonth, 'quota_metrics');
      monthSnap.forEach((d) => {
        const row = d.data() as Record<string, unknown>;
        const dk = String(row?.dateKey || d.id || '');
        if (dk.startsWith(egressMonthKeyPT) && dk !== dateKeyPT) {
          priorDaysEgressBytes += Math.max(0, Number(row?.egressBytes) || 0);
        }
      });
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          window.localStorage.setItem(
            cacheKey,
            JSON.stringify({ monthKey: egressMonthKeyPT, todayKey: dateKeyPT, priorBytes: priorDaysEgressBytes, sampledAtMs: now })
          );
        } catch (_) {
          // Ignore storage errors
        }
      }
    }
  } catch (_) {
    priorDaysEgressBytes = 0;
  }

  await flushFirestoreQuotaMetrics({ drainAll: true });

  let sourceMode: 'shared_all_devices' | 'browser_local_fallback' = 'browser_local_fallback';
  let sharedReadUnits = 0;
  let sharedWriteUnits = 0;
  let sharedDeleteUnits = 0;
  let sharedEgressBytes = 0;
  let readErr: string | null = null;

  try {
    const snap = await trackedGetDoc(doc(db, 'quota_metrics', dateKeyPT));
    if (snap.exists()) {
      const data = snap.data();
      sharedReadUnits = Math.max(0, Number(data?.readUnits) || 0);
      sharedWriteUnits = Math.max(0, Number(data?.writeUnits) || 0);
      sharedDeleteUnits = Math.max(0, Number(data?.deleteUnits) || 0);
      sharedEgressBytes = Math.max(0, Number(data?.egressBytes) || 0);
      sourceMode = 'shared_all_devices';
    }
  } catch (err) {
    readErr = String((err as { code?: string })?.code || 'read-failed');
    sourceMode = 'browser_local_fallback';
  }

  const readUnitsToday =
    sourceMode === 'shared_all_devices'
      ? Math.max(quotaState.localTotal.readUnits, sharedReadUnits + quotaState.pending.readUnits)
      : quotaState.localTotal.readUnits;
  const writeUnitsToday =
    sourceMode === 'shared_all_devices'
      ? Math.max(quotaState.localTotal.writeUnits, sharedWriteUnits + quotaState.pending.writeUnits)
      : quotaState.localTotal.writeUnits;
  const deleteUnitsToday =
    sourceMode === 'shared_all_devices'
      ? Math.max(quotaState.localTotal.deleteUnits, sharedDeleteUnits + quotaState.pending.deleteUnits)
      : quotaState.localTotal.deleteUnits;
  const writeTotalToday = writeUnitsToday + deleteUnitsToday;

  const readFreeDay = Math.max(0, FIRESTORE_FREE_READ_UNITS_DAY - readUnitsToday);
  const writeFreeDay = Math.max(0, FIRESTORE_FREE_WRITE_UNITS_DAY - writeTotalToday);
  const readPct = Math.min(100, Math.round((readUnitsToday / FIRESTORE_FREE_READ_UNITS_DAY) * 1000) / 10);
  const writePct = Math.min(100, Math.round((writeTotalToday / FIRESTORE_FREE_WRITE_UNITS_DAY) * 1000) / 10);

  const egressBytesToday =
    sourceMode === 'shared_all_devices'
      ? Math.max(quotaState.localTotal.egressBytes, sharedEgressBytes + quotaState.pending.egressBytes)
      : quotaState.localTotal.egressBytes;

  const egressBytesMonth = priorDaysEgressBytes + egressBytesToday;
  const egressLimitMonth = FIRESTORE_FREE_EGRESS_BYTES_MONTH;
  const egressFreeMonth = Math.max(0, egressLimitMonth - egressBytesMonth);
  const egressPctMonth = Math.min(100, Math.round((egressBytesMonth / egressLimitMonth) * 1000) / 10);

  return {
    ok: true,
    dateKeyPT,
    sourceMode,
    readUnitsToday,
    readLimitDay: FIRESTORE_FREE_READ_UNITS_DAY,
    readFreeDay,
    readPct,
    writeUnitsToday,
    deleteUnitsToday,
    writeTotalToday,
    writeLimitDay: FIRESTORE_FREE_WRITE_UNITS_DAY,
    writeFreeDay,
    writePct,
    browserReadUnitsToday: quotaState.localTotal.readUnits,
    browserWriteUnitsToday: quotaState.localTotal.writeUnits + quotaState.localTotal.deleteUnits,
    egressBytesToday,
    egressMonthKeyPT,
    egressBytesMonth,
    egressLimitMonth,
    egressFreeMonth,
    egressPctMonth,
    storage,
    consoleUsageUrl: FIRESTORE_CONSOLE_USAGE_URL,
    syncError: sourceMode === 'browser_local_fallback' ? (readErr || lastQuotaSyncError) : null
  };
}

// ============================================================================
// BRIMP (Branch Imprest Account Vault) — Shared Portal Firestore Sync
// ============================================================================
export interface BrimpStaffDoc {
  id: string;
  name: string;
  desig: string;
  phone: string;
  clockUsername?: string;
  balance: number;
  updatedAtMs: number;
}

export type BrimpPaymentMode = 'cash' | 'bt' | 'voucher';

export interface BrimpExpenseBreakdownItem {
  head: string;
  amount: number;
}

export interface BrimpLogDoc {
  id: string;
  staffId: string;
  staffName: string;
  amount: number;
  type: 'income' | 'expense';
  date: string;
  cat: string;
  mode?: BrimpPaymentMode;
  expenseHead?: string;
  expenseBreakdown?: BrimpExpenseBreakdownItem[];
  note: string;
  ts: number;
}

export interface BrimpNoticeDoc {
  id: string;
  text: string;
  urgent: boolean;
  updatedAtMs: number;
}

export interface BrimpRequestDoc {
  id: string;
  staffId: string;
  staffName: string;
  staffClockUsername?: string;
  requesterCode: string;
  requesterName: string;
  requesterRole: 'officer' | 'admin';
  amount: number;
  type: 'income' | 'expense';
  date: string;
  cat: string;
  mode?: BrimpPaymentMode;
  expenseHead?: string;
  expenseBreakdown?: BrimpExpenseBreakdownItem[];
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAtMs: number;
  updatedAtMs: number;
  reviewedBy?: string;
  reviewedAtMs?: number;
  reviewNote?: string;
  approvedTxnId?: string;
}

function sanitizeBrimpExpenseBreakdown(
  raw: unknown
): BrimpExpenseBreakdownItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned: BrimpExpenseBreakdownItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const head = String(obj.head || '').trim().slice(0, 80);
    const amount = Number(obj.amount);
    if (!head || !Number.isFinite(amount) || amount <= 0 || amount > 1000000000) continue;
    cleaned.push({ head, amount: Math.round(amount * 100) / 100 });
    if (cleaned.length >= 20) break;
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

const BRIMP_ID_RE = /^[a-zA-Z0-9_-]+$/;
const BRIMP_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeBrimpId(rawId: string, fallbackPrefix: string): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (cleaned && BRIMP_ID_RE.test(cleaned)) return cleaned;
  return `${fallbackPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function clampBrimpTimestamp(rawMs: unknown): number {
  const n = Math.round(Number(rawMs));
  if (Number.isFinite(n) && n >= 1700000000000 && n <= 4102444800000) return n;
  return Date.now();
}

function clampBrimpNumber(rawVal: unknown, min: number, max: number): number {
  const n = Number(rawVal);
  if (!Number.isFinite(n)) return 0;
  return Math.min(max, Math.max(min, n));
}

function sanitizeBrimpDate(rawDate: string): string {
  const s = String(rawDate || '').trim();
  if (BRIMP_DATE_RE.test(s)) return s;
  return new Date().toISOString().slice(0, 10);
}

export async function saveBrimpStaffToFirestore(
  staffId: string,
  input: Omit<BrimpStaffDoc, 'id' | 'updatedAtMs'>
): Promise<BrimpStaffDoc> {
  const id = sanitizeBrimpId(staffId, 'staff');
  const clockUsername = String(input.clockUsername || '').trim().slice(0, 80);
  const payload: BrimpStaffDoc = {
    id,
    name: String(input.name || 'Unnamed Staff').trim().slice(0, 120) || 'Unnamed Staff',
    desig: String(input.desig || '').trim().slice(0, 100),
    phone: String(input.phone || '').trim().slice(0, 50),
    clockUsername,
    balance: clampBrimpNumber(input.balance, -1000000000, 1000000000),
    updatedAtMs: clampBrimpTimestamp(Date.now())
  };
  const path = `brimp_staff/${id}`;
  try {
    await trackedSetDoc(doc(brimpDb, 'brimp_staff', id), payload);
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteBrimpStaffFromFirestore(staffId: string): Promise<void> {
  const id = sanitizeBrimpId(staffId, 'staff');
  const path = `brimp_staff/${id}`;
  try {
    await trackedDeleteDoc(doc(brimpDb, 'brimp_staff', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeToBrimpStaffInFirestore(
  onNext: (staffMap: Record<string, Omit<BrimpStaffDoc, 'id' | 'updatedAtMs'>>) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'brimp_staff';
  const q = query(
    collection(brimpDb, path),
    where('updatedAtMs', '>=', 1700000000000),
    limit(500)
  );
  return trackedOnSnapshotQuery(
    q,
    path,
    (snap) => {
      const map: Record<string, Omit<BrimpStaffDoc, 'id' | 'updatedAtMs'>> = {};
      snap.forEach((docSnap) => {
        const d = docSnap.data() as Partial<BrimpStaffDoc>;
        map[docSnap.id] = {
          name: String(d.name || ''),
          desig: String(d.desig || ''),
          phone: String(d.phone || ''),
          clockUsername: String(d.clockUsername || ''),
          balance: Number(d.balance || 0)
        };
      });
      onNext(map);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('BRIMP staff listener error:', err);
    }
  );
}

export async function saveBrimpLogToFirestore(
  logId: string,
  input: Omit<BrimpLogDoc, 'id'>
): Promise<BrimpLogDoc> {
  const id = sanitizeBrimpId(logId, 'txn');
  const cleanMode =
    input.mode === 'cash' || input.mode === 'bt' || input.mode === 'voucher'
      ? input.mode
      : undefined;
  const cleanHead = String(input.expenseHead || '').trim().slice(0, 200);
  const cleanBreakdown = sanitizeBrimpExpenseBreakdown(input.expenseBreakdown);
  const payload: BrimpLogDoc = {
    id,
    staffId: String(input.staffId || 'unknown').trim().slice(0, 128) || 'unknown',
    staffName: String(input.staffName || 'Unknown').trim().slice(0, 120) || 'Unknown',
    amount: clampBrimpNumber(input.amount, 0, 1000000000),
    type: input.type === 'income' ? 'income' : 'expense',
    date: sanitizeBrimpDate(input.date),
    cat: String(input.cat || '').trim().slice(0, 120),
    ...(cleanMode ? { mode: cleanMode } : {}),
    ...(cleanHead ? { expenseHead: cleanHead } : {}),
    ...(cleanBreakdown ? { expenseBreakdown: cleanBreakdown } : {}),
    note: String(input.note || '').trim().slice(0, 600),
    ts: clampBrimpTimestamp(input.ts)
  };
  const path = `brimp_logs/${id}`;
  try {
    await trackedSetDoc(doc(brimpDb, 'brimp_logs', id), payload);
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteBrimpLogFromFirestore(logId: string): Promise<void> {
  const id = sanitizeBrimpId(logId, 'txn');
  const path = `brimp_logs/${id}`;
  try {
    await trackedDeleteDoc(doc(brimpDb, 'brimp_logs', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function mapBrimpLogSnap(snap: QuerySnapshot<DocumentData>): {
  logs: Record<string, Omit<BrimpLogDoc, 'id'>>;
  docIds: string[];
  minTs: number | null;
  count: number;
} {
  const logs: Record<string, Omit<BrimpLogDoc, 'id'>> = {};
  const docIds: string[] = [];
  let minTs: number | null = null;
  snap.forEach((docSnap) => {
    const d = docSnap.data() as Partial<BrimpLogDoc>;
    const tsVal = Number(d.ts || Date.now());
    docIds.push(docSnap.id);
    if (minTs === null || tsVal < minTs) {
      minTs = tsVal;
    }
    const mappedMode =
      d.mode === 'cash' || d.mode === 'bt' || d.mode === 'voucher'
        ? d.mode
        : undefined;
    const mappedHead = String(d.expenseHead || '').trim().slice(0, 200);
    const mappedBreakdown = sanitizeBrimpExpenseBreakdown(d.expenseBreakdown);
    logs[docSnap.id] = {
      staffId: String(d.staffId || ''),
      staffName: String(d.staffName || ''),
      amount: Number(d.amount || 0),
      type: d.type === 'income' ? 'income' : 'expense',
      date: String(d.date || ''),
      cat: String(d.cat || ''),
      ...(mappedMode ? { mode: mappedMode } : {}),
      ...(mappedHead ? { expenseHead: mappedHead } : {}),
      ...(mappedBreakdown ? { expenseBreakdown: mappedBreakdown } : {}),
      note: String(d.note || ''),
      ts: tsVal
    };
  });
  return { logs, docIds, minTs, count: docIds.length };
}

export function subscribeToBrimpLogsInFirestore(
  onNext: (
    logsMap: Record<string, Omit<BrimpLogDoc, 'id'>>,
    meta: { docIds: string[]; minTs: number | null; count: number }
  ) => void,
  onError?: (err: unknown) => void,
  limitCount = 5
): () => void {
  const path = 'brimp_logs';
  const safeLimit = Math.max(1, Math.min(1000, Math.floor(Number(limitCount) || 5)));
  const q = query(
    collection(brimpDb, path),
    where('ts', '>=', 1700000000000),
    orderBy('ts', 'desc'),
    limit(safeLimit)
  );
  return trackedOnSnapshotQuery(
    q,
    path,
    (snap) => {
      const mapped = mapBrimpLogSnap(snap);
      onNext(mapped.logs, {
        docIds: mapped.docIds,
        minTs: mapped.minTs,
        count: mapped.count
      });
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('BRIMP logs listener error:', err);
    }
  );
}

export async function fetchBrimpLogsPageFromFirestore(options: {
  beforeTs?: number | null;
  pageSize?: number;
} = {}): Promise<{
  logs: Record<string, Omit<BrimpLogDoc, 'id'>>;
  hasMore: boolean;
  oldestTs: number | null;
  count: number;
}> {
  const path = 'brimp_logs';
  const pageSize = Math.max(1, Math.min(1000, Math.floor(Number(options.pageSize) || 5)));
  const hasBefore = typeof options.beforeTs === 'number' && Number.isFinite(options.beforeTs);
  try {
    const q = hasBefore
      ? query(
          collection(brimpDb, path),
          where('ts', '>=', 1700000000000),
          orderBy('ts', 'desc'),
          startAfter(options.beforeTs),
          limit(pageSize)
        )
      : query(
          collection(brimpDb, path),
          where('ts', '>=', 1700000000000),
          orderBy('ts', 'desc'),
          limit(pageSize)
        );
    const snap = await trackedGetDocs(q, path);
    const mapped = mapBrimpLogSnap(snap);
    return {
      logs: mapped.logs,
      hasMore: mapped.count >= pageSize,
      oldestTs: mapped.minTs,
      count: mapped.count
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllRemainingBrimpLogsFromFirestore(options: {
  beforeTs?: number | null;
  maxDocs?: number;
} = {}): Promise<{
  logs: Record<string, Omit<BrimpLogDoc, 'id'>>;
  oldestTs: number | null;
  count: number;
}> {
  const path = 'brimp_logs';
  const maxDocs = Math.max(1, Math.min(1000, Math.floor(Number(options.maxDocs) || 1000)));
  const hasBefore = typeof options.beforeTs === 'number' && Number.isFinite(options.beforeTs);
  try {
    const q = hasBefore
      ? query(
          collection(brimpDb, path),
          where('ts', '>=', 1700000000000),
          orderBy('ts', 'desc'),
          startAfter(options.beforeTs),
          limit(maxDocs)
        )
      : query(
          collection(brimpDb, path),
          where('ts', '>=', 1700000000000),
          orderBy('ts', 'desc'),
          limit(maxDocs)
        );
    const snap = await trackedGetDocs(q, path);
    const mapped = mapBrimpLogSnap(snap);
    return {
      logs: mapped.logs,
      oldestTs: mapped.minTs,
      count: mapped.count
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveBrimpNoticeToFirestore(
  input: { text: string; urgent: boolean }
): Promise<BrimpNoticeDoc> {
  const payload: BrimpNoticeDoc = {
    id: 'notice',
    text: String(input.text || '').trim().slice(0, 600),
    urgent: Boolean(input.urgent),
    updatedAtMs: clampBrimpTimestamp(Date.now())
  };
  const path = 'brimp_settings/notice';
  try {
    await trackedSetDoc(doc(brimpDb, 'brimp_settings', 'notice'), payload);
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteBrimpNoticeFromFirestore(): Promise<void> {
  const path = 'brimp_settings/notice';
  try {
    await trackedDeleteDoc(doc(brimpDb, 'brimp_settings', 'notice'));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeToBrimpNoticeInFirestore(
  onNext: (notice: { text: string; urgent: boolean } | null) => void,
  onError?: (err: unknown) => void
): () => void {
  const ref = doc(brimpDb, 'brimp_settings', 'notice');
  return trackedOnSnapshotDoc(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onNext(null);
        return;
      }
      const d = snap.data() as Partial<BrimpNoticeDoc>;
      const text = String(d.text || '').trim();
      onNext(text ? { text, urgent: Boolean(d.urgent) } : null);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('BRIMP notice listener error:', err);
    }
  );
}

export async function saveBrimpRequestToFirestore(
  requestId: string,
  input: Omit<
    BrimpRequestDoc,
    'id' | 'status' | 'createdAtMs' | 'updatedAtMs' | 'reviewedBy' | 'reviewedAtMs' | 'reviewNote' | 'approvedTxnId'
  > & { createdAtMs?: number }
): Promise<BrimpRequestDoc> {
  const id = sanitizeBrimpId(requestId, 'req');
  const nowMs = clampBrimpTimestamp(input.createdAtMs || Date.now());
  const amt = clampBrimpNumber(input.amount, 0.01, 1000000000);
  const cleanMode =
    input.mode === 'cash' || input.mode === 'bt' || input.mode === 'voucher'
      ? input.mode
      : undefined;
  const cleanHead = String(input.expenseHead || '').trim().slice(0, 200);
  const cleanBreakdown = sanitizeBrimpExpenseBreakdown(input.expenseBreakdown);
  const payload: BrimpRequestDoc = {
    id,
    staffId: String(input.staffId || 'unknown').trim().slice(0, 128) || 'unknown',
    staffName: String(input.staffName || 'Unknown').trim().slice(0, 120) || 'Unknown',
    staffClockUsername: String(input.staffClockUsername || '').trim().slice(0, 80),
    requesterCode: String(input.requesterCode || 'unknown').trim().slice(0, 80) || 'unknown',
    requesterName: String(input.requesterName || 'Unknown').trim().slice(0, 120) || 'Unknown',
    requesterRole: input.requesterRole === 'admin' ? 'admin' : 'officer',
    amount: amt,
    type: input.type === 'income' ? 'income' : 'expense',
    date: sanitizeBrimpDate(input.date),
    cat: String(input.cat || '').trim().slice(0, 120),
    ...(cleanMode ? { mode: cleanMode } : {}),
    ...(cleanHead ? { expenseHead: cleanHead } : {}),
    ...(cleanBreakdown ? { expenseBreakdown: cleanBreakdown } : {}),
    note: String(input.note || '').trim().slice(0, 600),
    status: 'pending',
    createdAtMs: nowMs,
    updatedAtMs: nowMs
  };
  const path = `brimp_requests/${id}`;
  try {
    await trackedSetDoc(doc(brimpDb, 'brimp_requests', id), payload);
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function decideBrimpRequestInFirestore(
  requestId: string,
  decision: {
    status: 'approved' | 'rejected';
    reviewedBy: string;
    reviewNote?: string;
    approvedTxnId?: string;
    expenseHead?: string;
    expenseBreakdown?: BrimpExpenseBreakdownItem[];
    mode?: BrimpPaymentMode;
  }
): Promise<void> {
  const id = sanitizeBrimpId(requestId, 'req');
  const nowMs = clampBrimpTimestamp(Date.now());
  const updates: Partial<BrimpRequestDoc> = {
    status: decision.status === 'approved' ? 'approved' : 'rejected',
    updatedAtMs: nowMs,
    reviewedBy: String(decision.reviewedBy || 'developer').trim().slice(0, 120) || 'developer',
    reviewedAtMs: nowMs
  };
  const cleanedNote = String(decision.reviewNote || '').trim().slice(0, 300);
  if (cleanedNote) {
    updates.reviewNote = cleanedNote;
  }
  const cleanedTxnId = String(decision.approvedTxnId || '').trim().slice(0, 128);
  if (cleanedTxnId) {
    updates.approvedTxnId = cleanedTxnId;
  }
  if (decision.mode === 'cash' || decision.mode === 'bt' || decision.mode === 'voucher') {
    updates.mode = decision.mode;
  }
  if (decision.expenseHead !== undefined) {
    const cleanedHead = String(decision.expenseHead || '').trim().slice(0, 200);
    if (cleanedHead) updates.expenseHead = cleanedHead;
  }
  if (decision.expenseBreakdown !== undefined) {
    const cleanedBreakdown = sanitizeBrimpExpenseBreakdown(decision.expenseBreakdown);
    if (cleanedBreakdown) updates.expenseBreakdown = cleanedBreakdown;
  }
  const path = `brimp_requests/${id}`;
  try {
    await trackedUpdateDoc(doc(brimpDb, 'brimp_requests', id), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBrimpRequestFromFirestore(requestId: string): Promise<void> {
  const id = sanitizeBrimpId(requestId, 'req');
  const path = `brimp_requests/${id}`;
  try {
    await trackedDeleteDoc(doc(brimpDb, 'brimp_requests', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeToBrimpRequestsInFirestore(
  onNext: (requests: BrimpRequestDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = 'brimp_requests';
  const q = query(
    collection(brimpDb, path),
    where('updatedAtMs', '>=', 1700000000000),
    orderBy('updatedAtMs', 'desc'),
    limit(250)
  );
  return trackedOnSnapshotQuery(
    q,
    path,
    (snap) => {
      const list: BrimpRequestDoc[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data() as Partial<BrimpRequestDoc>;
        const status: BrimpRequestDoc['status'] =
          d.status === 'approved' || d.status === 'rejected' ? d.status : 'pending';
        const mappedMode =
          d.mode === 'cash' || d.mode === 'bt' || d.mode === 'voucher'
            ? d.mode
            : undefined;
        const mappedHead = String(d.expenseHead || '').trim().slice(0, 200);
        const mappedBreakdown = sanitizeBrimpExpenseBreakdown(d.expenseBreakdown);
        list.push({
          id: docSnap.id,
          staffId: String(d.staffId || ''),
          staffName: String(d.staffName || ''),
          staffClockUsername: String(d.staffClockUsername || ''),
          requesterCode: String(d.requesterCode || ''),
          requesterName: String(d.requesterName || ''),
          requesterRole: d.requesterRole === 'admin' ? 'admin' : 'officer',
          amount: Number(d.amount || 0),
          type: d.type === 'income' ? 'income' : 'expense',
          date: String(d.date || ''),
          cat: String(d.cat || ''),
          ...(mappedMode ? { mode: mappedMode } : {}),
          ...(mappedHead ? { expenseHead: mappedHead } : {}),
          ...(mappedBreakdown ? { expenseBreakdown: mappedBreakdown } : {}),
          note: String(d.note || ''),
          status,
          createdAtMs: Number(d.createdAtMs || Date.now()),
          updatedAtMs: Number(d.updatedAtMs || d.createdAtMs || Date.now()),
          reviewedBy: d.reviewedBy ? String(d.reviewedBy) : undefined,
          reviewedAtMs: typeof d.reviewedAtMs === 'number' ? d.reviewedAtMs : undefined,
          reviewNote: d.reviewNote ? String(d.reviewNote) : undefined,
          approvedTxnId: d.approvedTxnId ? String(d.approvedTxnId) : undefined
        });
      });
      onNext(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('BRIMP requests listener error:', err);
    }
  );
}


