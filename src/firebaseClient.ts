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
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  getCountFromServer,
  onSnapshot,
  type Query,
  type QuerySnapshot,
  type QueryDocumentSnapshot,
  type DocumentData
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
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

export interface UserProfileData {
  id: string;
  personnelCode: string;
  fullName: string;
  designation?: string;
  dutyPost?: string;
  branchUnit?: string;
  phone?: string;
  email?: string;
  loginCode?: string;
  pinHash?: string;
  role: 'admin' | 'officer';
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
    const preferNext =
      (item.id === 'admin' && prev.id !== 'admin') ||
      (prev.id !== 'admin' && nextUpdated >= prevUpdated);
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
  options: { allowRoleOverride?: boolean } = {}
) {
  try {
    let cleanId = sanitizeFirebaseUserDocId(profile.id || profile.personnelCode || '');
    if (!cleanId) return null;

    const nowIso = new Date().toISOString();
    let userDocRef = doc(db, 'users', cleanId);

    let existingRole: 'admin' | 'officer' | null = null;
    let existingCreatedAt = '';
    try {
      let existingSnap = await getDoc(userDocRef);
      if (!existingSnap.exists() && cleanId.toLowerCase() !== cleanId) {
        const lowerId = cleanId.toLowerCase();
        const lowerRef = doc(db, 'users', lowerId);
        const lowerSnap = await getDoc(lowerRef);
        if (lowerSnap.exists()) {
          cleanId = lowerId;
          userDocRef = lowerRef;
          existingSnap = lowerSnap;
        }
      }
      if (existingSnap.exists()) {
        const existingData = existingSnap.data();
        existingRole = existingData?.role === 'admin' ? 'admin' : 'officer';
        existingCreatedAt = existingData?.createdAt || '';
      }
    } catch (_) {
      // Proceed with create payload
    }

    const requestedRole = profile.role === 'admin' ? 'admin' : 'officer';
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
    if (profile.email !== undefined) payload.email = String(profile.email || '').trim().toLowerCase().slice(0, 150);
    if (profile.loginCode !== undefined && String(profile.loginCode).trim() !== '') {
      payload.loginCode = String(profile.loginCode).trim().slice(0, 50);
    }
    if (profile.pinHash !== undefined && String(profile.pinHash).trim() !== '') {
      payload.pinHash = String(profile.pinHash).trim().slice(0, 128);
    }
    if (profile.emailSettings) payload.emailSettings = profile.emailSettings;

    await setDoc(userDocRef, payload, { merge: true });
    return payload;
  } catch (err) {
    console.warn('Failed to save user profile to Firestore:', err);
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

    const snap = await getDoc(doc(db, 'users', cleanId));
    if (snap.exists()) {
      return snap.data() as UserProfileData;
    }
    const lowerId = cleanId.toLowerCase();
    if (lowerId !== cleanId) {
      const lowerSnap = await getDoc(doc(db, 'users', lowerId));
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
    return onSnapshot(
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
      where('role', 'in', ['admin', 'officer']),
      limit(100)
    );
    const snap = await getDocs(q);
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
      where('role', 'in', ['admin', 'officer']),
      limit(100)
    );
    return onSnapshot(
      q,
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
    if (!cleanId || cleanId === 'admin') return false;

    try {
      await deleteDoc(doc(db, 'users', cleanId, 'settings', 'email'));
    } catch (_) {
      // Settings doc may not exist
    }
    await deleteDoc(doc(db, 'users', cleanId));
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
    const existingSnap = await getDoc(userDocRef);
    const existingData = existingSnap.exists() ? existingSnap.data() : null;

    await setDoc(userDocRef, {
      id: cleanId,
      personnelCode: existingData?.personnelCode || cleanId,
      fullName: existingData?.fullName || (cleanId === 'admin' ? 'System Administrator' : cleanId),
      role: existingData?.role || (cleanId === 'admin' ? 'admin' : 'officer'),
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
    await setDoc(settingsDocRef, {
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

    const userSnap = await getDoc(doc(db, 'users', cleanId));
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

    const settingSnap = await getDoc(doc(db, 'users', cleanId, 'settings', 'email'));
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
    const existingSnap = await getDoc(adminRef);
    if (existingSnap.exists()) {
      return;
    }
    await setDoc(adminRef, {
      id: 'admin',
      personnelCode: 'admin',
      fullName: 'System Administrator',
      designation: 'Admin',
      dutyPost: '',
      branchUnit: 'Cumilla Branch',
      phone: '',
      email: '',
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
export type MasterlogActorRole = 'admin' | 'officer' | 'user' | 'system';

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
const VALID_MASTERLOG_ROLES = new Set<string>(['admin', 'officer', 'user', 'system']);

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
    module: clipMasterlogStr(input.module, 80) || 'Portal',
    action: clipMasterlogStr(input.action, 120) || 'Event',
    status,
    actor: clipMasterlogStr(input.actor, 140) || 'Guest / Portal User',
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
    await setDoc(doc(db, 'masterlogs', payload.id), payload);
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
    const snap = await getDocs(q);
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
    return onSnapshot(
      q,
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
    await deleteDoc(doc(db, 'masterlogs', cleanId));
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
    await setDoc(doc(db, 'app_notifications', payload.id), payload);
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
    const snap = await getDocs(q);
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
    await deleteDoc(doc(db, 'app_notifications', cleanId));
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
  return onSnapshot(
    q,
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
      getCountFromServer(query(collection(db, 'users'), where('role', 'in', ['admin', 'officer']))),
      getCountFromServer(query(collection(db, 'masterlogs'), where('createdAtMs', '>=', 1700000000000))),
      getCountFromServer(query(collection(db, 'app_notifications'), where('createdAtMs', '>=', 1700000000000)))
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
          where('role', 'in', ['admin', 'officer']),
          startAfter(userCursor),
          limit(200)
        )
      : query(
          collection(db, 'users'),
          where('role', 'in', ['admin', 'officer']),
          limit(200)
        );
    const snap: QuerySnapshot<DocumentData> = await getDocs(uq);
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
          const sSnap = await getDoc(doc(db, 'users', cleanId, 'settings', 'email'));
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
    const snap: QuerySnapshot<DocumentData> = await getDocs(mq);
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
    const nSnap = await getDocs(nq);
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
    role: raw?.role === 'admin' ? 'admin' : 'officer',
    createdAt: String(raw?.createdAt || nowIso).slice(0, 50),
    updatedAt: String(raw?.updatedAt || nowIso).slice(0, 50)
  };
  if (raw?.designation !== undefined) payload.designation = String(raw.designation || '').trim().slice(0, 100);
  if (raw?.dutyPost !== undefined) payload.dutyPost = String(raw.dutyPost || '').trim().slice(0, 100);
  if (raw?.branchUnit !== undefined) payload.branchUnit = String(raw.branchUnit || '').trim().slice(0, 100);
  if (raw?.phone !== undefined) payload.phone = String(raw.phone || '').trim().slice(0, 50);
  if (raw?.email !== undefined) payload.email = String(raw.email || '').trim().toLowerCase().slice(0, 150);
  if (raw?.loginCode !== undefined && String(raw.loginCode).trim() !== '') {
    payload.loginCode = String(raw.loginCode).trim().slice(0, 50);
  }
  if (raw?.pinHash !== undefined && String(raw.pinHash).trim() !== '') {
    payload.pinHash = String(raw.pinHash).trim().slice(0, 128);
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
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) {
        if (mode === 'skip_existing') {
          summary.users.skipped += 1;
          continue;
        }
        const existingData = existingSnap.data();
        const canonicalId = String(existingData?.id || cleanUser.id);
        await setDoc(ref, { ...cleanUser, id: canonicalId }, { merge: true });
        summary.users.updated += 1;
      } else {
        await setDoc(ref, cleanUser);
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
        const snap = await getDoc(ref);
        if (snap.exists()) {
          summary.userSettings.skipped += 1;
          continue;
        }
      }
      await setDoc(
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
          const snap = await getDoc(ref);
          if (snap.exists()) {
            summary.masterlogs.skipped += 1;
            return;
          }
          await setDoc(ref, sanitized);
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
      const snap = await getDoc(ref);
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
      await setDoc(ref, payloadNotif);
      summary.appNotifications.created += 1;
    } catch (_) {
      summary.appNotifications.failed += 1;
    }
  }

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
      getCountFromServer(
        query(
          collection(db, 'masterlogs'),
          where('createdAtMs', '>=', 1700000000000),
          where('createdAtMs', '<', safeCutoff)
        )
      ),
      getCountFromServer(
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

  let masterlogsDeleted = 0;
  let appNotificationsDeleted = 0;
  let failed = 0;

  // 1. Delete old /masterlogs strictly older than cutoffMs (keeps /users & /settings untouched)
  for (let round = 0; round < 16; round += 1) {
    const q: Query<DocumentData> = query(
      collection(db, 'masterlogs'),
      where('createdAtMs', '>=', 1700000000000),
      where('createdAtMs', '<', safeCutoff),
      limit(150)
    );
    const snap: QuerySnapshot<DocumentData> = await getDocs(q);
    if (snap.empty) break;

    let deletedInRound = 0;
    const docsList = snap.docs;
    for (let i = 0; i < docsList.length; i += 10) {
      const slice = docsList.slice(i, i + 10);
      await Promise.all(
        slice.map(async (docSnap) => {
          try {
            await deleteDoc(doc(db, 'masterlogs', docSnap.id));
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

  // 2. Delete old /app_notifications strictly older than cutoffMs
  for (let round = 0; round < 10; round += 1) {
    const q: Query<DocumentData> = query(
      collection(db, 'app_notifications'),
      where('createdAtMs', '>=', 1700000000000),
      where('createdAtMs', '<', safeCutoff),
      limit(100)
    );
    const snap: QuerySnapshot<DocumentData> = await getDocs(q);
    if (snap.empty) break;

    let deletedInRound = 0;
    const docsList = snap.docs;
    for (let i = 0; i < docsList.length; i += 10) {
      const slice = docsList.slice(i, i + 10);
      await Promise.all(
        slice.map(async (docSnap) => {
          try {
            await deleteDoc(doc(db, 'app_notifications', docSnap.id));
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

  return { masterlogsDeleted, appNotificationsDeleted, failed };
}
