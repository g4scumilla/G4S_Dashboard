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
  limit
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

/**
 * Persists a user profile (officer or admin) directly to Firebase Firestore.
 */
export async function saveUserProfileToFirestore(
  profile: Partial<UserProfileData> & { personnelCode: string; fullName: string },
  options: { allowRoleOverride?: boolean } = {}
) {
  try {
    const cleanId = String(profile.id || profile.personnelCode || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) return null;

    const nowIso = new Date().toISOString();
    const userDocRef = doc(db, 'users', cleanId);

    let existingRole: 'admin' | 'officer' | null = null;
    let existingCreatedAt = '';
    try {
      const existingSnap = await getDoc(userDocRef);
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

    if (profile.designation !== undefined) payload.designation = String(profile.designation || '').trim();
    if (profile.dutyPost !== undefined) payload.dutyPost = String(profile.dutyPost || '').trim();
    if (profile.branchUnit !== undefined) payload.branchUnit = String(profile.branchUnit || '').trim();
    if (profile.phone !== undefined) payload.phone = String(profile.phone || '').trim();
    if (profile.loginCode !== undefined && String(profile.loginCode).trim() !== '') {
      payload.loginCode = String(profile.loginCode).trim();
    }
    if (profile.pinHash !== undefined && String(profile.pinHash).trim() !== '') {
      payload.pinHash = String(profile.pinHash).trim();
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
    const cleanId = String(userId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) return null;

    const snap = await getDoc(doc(db, 'users', cleanId));
    if (snap.exists()) {
      return snap.data() as UserProfileData;
    }
    return null;
  } catch (err) {
    console.warn('Failed to fetch user profile from Firestore:', err);
    return null;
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
      if (data && data.id) {
        results.push(data);
      }
    });
    return results;
  } catch (err) {
    console.warn('Failed to list users from Firestore:', err);
    return [];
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
      designation: 'Attendance Admin',
      dutyPost: 'Cumilla Branch HQ',
      branchUnit: 'Cumilla Branch',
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
