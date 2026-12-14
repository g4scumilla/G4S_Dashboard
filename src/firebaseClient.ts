/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer, setDoc } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (e) {
    console.log('Firestore connection test:', e);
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
      createdAt: new Date().toISOString()
    }, { merge: true });
    console.log('Admin user seeded in Firestore successfully.');
  } catch (err) {
    console.log('Firestore admin seed note:', err);
  }
}
