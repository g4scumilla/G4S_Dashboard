/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc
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
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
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

// Ensure anonymous or authenticated session so rules pass
export async function ensureAuth() {
  if (auth.currentUser) return auth.currentUser;
  try {
    const cred = await signInAnonymously(auth);
    return cred.user;
  } catch (err) {
    console.error('Auth sign-in error:', err);
    return null;
  }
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
export async function saveUserProfileToFirestore(profile: Partial<UserProfileData> & { personnelCode: string; fullName: string }) {
  try {
    await ensureAuth();
    const cleanId = String(profile.id || profile.personnelCode || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) return null;

    const path = `users/${cleanId}`;
    const nowIso = new Date().toISOString();
    const userDocRef = doc(db, 'users', cleanId);

    const payload: UserProfileData = {
      id: cleanId,
      personnelCode: String(profile.personnelCode || cleanId).trim(),
      fullName: String(profile.fullName || '').trim(),
      role: profile.role === 'admin' ? 'admin' : 'officer',
      createdAt: profile.createdAt || nowIso,
      updatedAt: nowIso
    };

    if (profile.designation) payload.designation = String(profile.designation).trim();
    if (profile.dutyPost) payload.dutyPost = String(profile.dutyPost).trim();
    if (profile.branchUnit) payload.branchUnit = String(profile.branchUnit).trim();
    if (profile.phone) payload.phone = String(profile.phone).trim();
    if (profile.loginCode) payload.loginCode = String(profile.loginCode).trim();
    if (profile.emailSettings) payload.emailSettings = profile.emailSettings;

    await setDoc(userDocRef, payload, { merge: true });
    return payload;
  } catch (err) {
    console.warn('Failed to save user profile to Firestore:', err);
    return null;
  }
}

/**
 * Fetches a user profile from Firebase Firestore.
 */
export async function getUserProfileFromFirestore(userId: string): Promise<UserProfileData | null> {
  try {
    await ensureAuth();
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
 * Persists user mail settings (To, CC, BCC) directly to Firebase Firestore.
 */
export async function saveUserEmailSettingsToFirestore(userId: string, emailSettings: UserEmailSettings) {
  try {
    await ensureAuth();
    const cleanId = String(userId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) return false;

    const nowIso = new Date().toISOString();
    const cleanTo = (emailSettings.to || []).map(s => String(s).trim()).filter(Boolean).slice(0, 30);
    const cleanCc = (emailSettings.cc || []).map(s => String(s).trim()).filter(Boolean).slice(0, 30);
    const cleanBcc = (emailSettings.bcc || []).map(s => String(s).trim()).filter(Boolean).slice(0, 30);

    const userDocRef = doc(db, 'users', cleanId);
    await setDoc(userDocRef, {
      emailSettings: {
        to: cleanTo,
        cc: cleanCc,
        bcc: cleanBcc,
        updatedAt: nowIso
      },
      updatedAt: nowIso
    }, { merge: true });

    // Also persist to settings subcollection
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
    await ensureAuth();
    const cleanId = String(userId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) return null;

    // First check user document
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

    // Fallback to settings subcollection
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
    await ensureAuth();
    const adminRef = doc(db, 'users', 'admin');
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
    }, { merge: true });
    console.log('Admin user seeded in Firestore successfully.');
  } catch (err) {
    console.log('Firestore admin seed note:', err);
  }
}
