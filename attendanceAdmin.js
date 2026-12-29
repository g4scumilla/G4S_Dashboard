/**
 * G4S Cumilla Branch — Attendance Admin Dashboard & Settings
 * Automatically pulls attendance records from the configured Google Sheet Web App URL,
 * stays synced with Officer's Attendance local store (g4s_cumilla_patrol_user_v2),
 * and provides per-user login, Set Email (To/CC/BCC), and PDF/DOC/CSV reporting.
 */
import { t, getCurrentLang } from './i18n.js';
import {
  saveUserProfileToFirestore,
  getUserProfileFromFirestore,
  listUsersFromFirestore,
  subscribeToUserProfileInFirestore,
  subscribeToUsersDirectoryInFirestore,
  deleteUserFromFirestore,
  saveUserEmailSettingsToFirestore,
  getUserEmailSettingsFromFirestore,
  publishAppNotificationToFirestore,
  listAppNotificationsFromFirestore,
  deleteAppNotificationFromFirestore,
  getFirestoreBackupCounts,
  exportAllFirestoreBackup,
  parseFirestoreBackupPayload,
  importAllFirestoreBackup,
  previewOldFirestoreData,
  deleteOldFirestoreData,
  getFirestoreQuotaSummary
} from './src/firebaseClient.ts';
import {
  savePersistentSession,
  loadPersistentSessionSync,
  restorePersistentSessionAsync,
  registerPersistentSessionKeepAlive
} from './src/persistentSession.ts';

const STORAGE_ATT_DATA_KEY = 'g4s_cumilla_patrol_user_v2';
const STORAGE_ATT_URL_KEY = 'g4s_att_apps_script_url';

// Optional: paste your deployed AppsScript.gs Web App /exec URL here
const ATTENDANCE_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwBMnDoMwWe6hfbB-pCsxMgfk-TZDI1yXfxovpT9VSoF4gteW5HxNx0j_T30m7pxtisKA/exec';

const STORAGE_ATA_USERS_KEY = 'g4s_ata_admin_users_v1';
const STORAGE_ATA_ACTIVE_USER_KEY = 'g4s_ata_active_user_v1';
const STORAGE_ATA_EMAIL_PREFS_KEY = 'g4s_ata_email_prefs_by_user_v1';
const STORAGE_ATA_GEO_CACHE_KEY = 'g4s_ata_geo_cache_v1';
const SHIFT_MAX_DURATION_MS = 24 * 60 * 60 * 1000;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const ataState = {
  initialized: false,
  portalRef: null,
  isPulling: false,
  isBusyPdf: false,
  isBusyDoc: false,
  isBusyMail: false,
  lastPullSource: 'local', // 'sheet' | 'local'
  lastPullAt: null,
  liveTickerId: null,
  settingsTab: null, // null (menu list) | 'reports' | 'users' | 'email' | 'notifications'
  reportFormat: 'pdf', // 'pdf' | 'doc' | 'csv'
  authMode: 'signin', // 'signin' | 'register'
  activeUser: null, // { usernameKey, username, displayName }
  usersDirectory: [],
  usersLoading: false,
  userSearch: '',
  userRoleFilter: 'all', // 'all' | 'officer' | 'admin' | 'developer'
  editingUserId: '',
  editingCurrentPin: '',
  editingCurrentPinVisible: false,
  revealedPinUserIds: new Set(),
  confirmDeleteUserId: '',
  notificationsHistory: [],
  notificationsLoading: false,
  confirmDeleteNotifId: '',
  backupPendingPayload: null,
  backupBusy: false,
  pendingMailPayload: null,
  emailDraft: {
    to: [],
    cc: [],
    bcc: []
  },
  editingEmail: {
    fieldKey: null,
    index: -1
  },
  store: {
    profile: null,
    attendance: []
  },
  sheetRecords: [],
  recentExpanded: true,
  recentVisibleLimit: 4,
  auditExpanded: false,
  auditVisibleLimit: 25,
  auditFilters: {
    search: '',
    source: 'all',
    category: 'all'
  },
  filters: {
    officer: '',
    zone: '',
    month: '',
    search: '',
    reportMode: 'individual' // 'combined' | 'individual'
  }
};

const ataEls = {};

function $(id) {
  return document.getElementById(id);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function currentMonthKey() {
  return todayKey().slice(0, 7);
}

function sanitizeKey(raw) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || `REC_${Date.now()}`;
}

function normalizeUsernameKey(raw) {
  return String(raw || '').trim().toLowerCase().replace(/[^a-z0-9._@-]/g, '');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isValidScriptUrl(url) {
  return /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec(?:\?.*)?$/i.test(String(url || '').trim());
}

function getAttScriptUrl() {
  const hardcoded = String(ATTENDANCE_APPS_SCRIPT_URL || '').trim();
  if (hardcoded && isValidScriptUrl(hardcoded)) return hardcoded;
  try {
    const saved = String(localStorage.getItem(STORAGE_ATT_URL_KEY) || '').trim();
    if (saved && isValidScriptUrl(saved)) return saved;
  } catch (_) {
    // Ignore storage errors
  }
  return '';
}

function formatDurationMinutes(totalMins) {
  const safe = Math.max(0, Math.round(totalMins || 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${pad2(m)}m`;
}

function formatDisplayDate(dateStr) {
  const parts = String(dateStr || '').split('-').map((v) => parseInt(v, 10));
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr || '--';
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

function formatMonthLabel(monthKey) {
  if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) {
    return t('ata.period.allMonths');
  }
  const [y, m] = monthKey.split('-').map((v) => parseInt(v, 10));
  const dt = new Date(y, m - 1, 1);
  const locale = getCurrentLang() === 'bn' ? 'bn-BD' : 'en-GB';
  return dt.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
}

function parseTimeToMinutesOfDay(timeStr) {
  const clean = String(timeStr || '').trim().toUpperCase();
  if (!clean || clean === '--') return null;
  const match = clean.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/);
  if (!match) return null;
  let hh = parseInt(match[1], 10);
  const mm = parseInt(match[2], 10);
  const meridiem = match[3] || '';
  if (Number.isNaN(hh) || Number.isNaN(mm) || mm > 59) return null;
  if (meridiem === 'AM') {
    if (hh === 12) hh = 0;
  } else if (meridiem === 'PM') {
    if (hh < 12) hh += 12;
  }
  if (hh > 23) return null;
  return hh * 60 + mm;
}

function computeMsFromDateAndTime(dateKey, timeStr) {
  const mins = parseTimeToMinutesOfDay(timeStr);
  const parts = String(dateKey || '').split('-').map((v) => parseInt(v, 10));
  if (mins === null || parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], Math.floor(mins / 60), mins % 60, 0, 0).getTime();
}

function getRecordStartMs(rec) {
  if (!rec) return null;
  if (typeof rec.checkInMs === 'number' && !Number.isNaN(rec.checkInMs)) return rec.checkInMs;
  return computeMsFromDateAndTime(rec.dateKey, rec.checkInTime);
}

function computeDutyMinutes(rec) {
  if (!rec || !rec.checkInTime || !rec.checkOutTime) return null;
  if (
    typeof rec.checkInMs === 'number' &&
    typeof rec.checkOutMs === 'number' &&
    rec.checkOutMs >= rec.checkInMs
  ) {
    return Math.max(1, Math.round((rec.checkOutMs - rec.checkInMs) / 60000));
  }
  const inMin = parseTimeToMinutesOfDay(rec.checkInTime);
  const outMin = parseTimeToMinutesOfDay(rec.checkOutTime);
  if (inMin === null || outMin === null) return null;
  let diff = outMin - inMin;
  if (diff < 0) diff += 24 * 60;
  return diff;
}

function normalizeRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const dateKey = String(raw.dateKey || raw.date || '').trim().slice(0, 10);
  const personnelCode = String(raw.personnelCode || raw.cl || raw.clock || raw.personnelId || '').trim();
  const personnelName = String(raw.personnelName || raw.officerName || raw.name || '').trim() || (personnelCode ? `CL# ${personnelCode}` : 'Officer');
  const dutyPost = String(raw.dutyPost || raw.zone || raw.post || '').trim() || '--';
  const monthKey = String(raw.monthKey || (dateKey ? dateKey.slice(0, 7) : '')).trim();
  const id = String(
    raw.id ||
      raw.attendanceId ||
      `ATT_${sanitizeKey(personnelCode || personnelName)}_${(dateKey || todayKey()).replace(/-/g, '')}`
  ).trim();

  return {
    ...raw,
    id,
    personnelId: String(raw.personnelId || sanitizeKey(personnelCode || personnelName)).trim(),
    personnelCode,
    personnelName,
    dutyPost,
    dateKey,
    monthKey,
    checkInTime: String(raw.checkInTime || '').trim(),
    checkOutTime: String(raw.checkOutTime || '').trim(),
    checkInMs: typeof raw.checkInMs === 'number' ? raw.checkInMs : computeMsFromDateAndTime(dateKey, raw.checkInTime),
    checkOutMs: typeof raw.checkOutMs === 'number' ? raw.checkOutMs : computeMsFromDateAndTime(dateKey, raw.checkOutTime),
    updatedAt: String(raw.updatedAt || raw.createdAt || '').trim()
  };
}

function loadSharedAttendanceStore() {
  let parsed = null;
  try {
    const raw = localStorage.getItem(STORAGE_ATT_DATA_KEY);
    if (raw) parsed = JSON.parse(raw);
  } catch (_) {
    parsed = null;
  }

  if (parsed && typeof parsed === 'object') {
    const rawList = parsed.isDemoSeed
      ? []
      : (Array.isArray(parsed.attendance)
          ? parsed.attendance.filter((r) => r && r.id && !/^DEMO_/i.test(String(r.id)))
          : []);
    ataState.store = {
      profile: parsed.profile && typeof parsed.profile === 'object' ? parsed.profile : null,
      attendance: rawList.map(normalizeRecord).filter(Boolean)
    };
  } else {
    ataState.store = {
      profile: null,
      attendance: []
    };
  }
}

function getAllRecords() {
  const byId = new Map();
  const addRec = (rec) => {
    const norm = normalizeRecord(rec);
    if (!norm) return;
    const prev = byId.get(norm.id);
    if (!prev) {
      byId.set(norm.id, norm);
      return;
    }
    const prevTime = Date.parse(prev.updatedAt || '') || 0;
    const nextTime = Date.parse(norm.updatedAt || '') || 0;
    if (nextTime >= prevTime) {
      byId.set(norm.id, { ...prev, ...norm });
    }
  };

  if (ataState.lastPullSource === 'sheet') {
    (ataState.sheetRecords || []).forEach(addRec);
  } else {
    (ataState.store.attendance || []).forEach(addRec);
    (ataState.sheetRecords || []).forEach(addRec);
  }

  return Array.from(byId.values()).sort((a, b) => {
    const dCmp = String(b.dateKey || '').localeCompare(String(a.dateKey || ''));
    if (dCmp !== 0) return dCmp;
    return (getRecordStartMs(b) || 0) - (getRecordStartMs(a) || 0);
  });
}

function classifyAttendanceRecord(rec) {
  const hasIn = Boolean(String(rec.checkInTime || '').trim());
  const hasOut = Boolean(String(rec.checkOutTime || '').trim());
  const isAutoStopped = Boolean(rec.autoStopped || rec.status === 'AUTO_STOPPED');
  const startMs = getRecordStartMs(rec);
  const isExpired24h = hasIn && !hasOut && startMs !== null && Date.now() - startMs >= SHIFT_MAX_DURATION_MS;

  let stateKind = 'completed';
  let remarkKind = 'ok';
  let remarkText = t('att.rem.completed');
  let isException = false;

  if (!hasIn && !hasOut) {
    stateKind = 'exception';
    remarkKind = 'warn';
    remarkText = t('att.rem.missingBoth');
    isException = true;
  } else if (!hasIn && hasOut) {
    stateKind = 'exception';
    remarkKind = 'warn';
    remarkText = t('att.rem.missingIn');
    isException = true;
  } else if (hasIn && !hasOut) {
    if (!isAutoStopped && !isExpired24h) {
      stateKind = 'active';
      remarkKind = 'active';
      remarkText = t('att.rem.onDuty');
    } else {
      stateKind = 'exception';
      remarkKind = 'warn';
      remarkText = t('att.rem.missingOut');
      isException = true;
    }
  }

  return {
    record: rec,
    stateKind,
    remarkKind,
    remarkText,
    isException,
    startMs,
    dutyMinutes: computeDutyMinutes(rec) || 0
  };
}

function getOfficerIdentityKey(rec) {
  const code = String(rec.personnelCode || '').trim().toLowerCase();
  const name = String(rec.personnelName || '').trim().toLowerCase();
  return code || name || 'unknown';
}

/* ---------- Banners & View State ---------- */

function isSettingsViewVisible() {
  return Boolean(ataEls.settingsView && !ataEls.settingsView.classList.contains('hidden'));
}

function isToolsProfileViewVisible() {
  const pv = $('tools-profile-view');
  return Boolean(pv && !pv.classList.contains('hidden'));
}

function isDashboardViewVisible() {
  return Boolean(ataEls.root && !ataEls.root.classList.contains('hidden'));
}

function isUserManagementViewVisible() {
  return Boolean(ataEls.umView && !ataEls.umView.classList.contains('hidden'));
}

function isPushNotifViewVisible() {
  return Boolean(ataEls.notifView && !ataEls.notifView.classList.contains('hidden'));
}

function isBackupViewVisible() {
  return Boolean(ataEls.backupView && !ataEls.backupView.classList.contains('hidden'));
}

function isAnyAtaViewVisible() {
  return (
    isDashboardViewVisible() ||
    isSettingsViewVisible() ||
    isUserManagementViewVisible() ||
    isPushNotifViewVisible() ||
    isBackupViewVisible() ||
    isToolsProfileViewVisible()
  );
}

function isAuthModalOpen() {
  return Boolean(ataEls.authModal && !ataEls.authModal.classList.contains('hidden'));
}

let ataBannerTimer = null;

function showAtaBanner(message, isError = false, options = {}) {
  let targetBanner = ataEls.banner;
  let targetText = ataEls.bannerText;
  if (isToolsProfileViewVisible() && ataEls.profileBanner && ataEls.profileBannerText) {
    targetBanner = ataEls.profileBanner;
    targetText = ataEls.profileBannerText;
  } else if (isPushNotifViewVisible() && ataEls.notifBanner && ataEls.notifBannerText) {
    targetBanner = ataEls.notifBanner;
    targetText = ataEls.notifBannerText;
  } else if (isBackupViewVisible() && ataEls.backupBanner && ataEls.backupBannerText) {
    targetBanner = ataEls.backupBanner;
    targetText = ataEls.backupBannerText;
  } else if (isUserManagementViewVisible() && ataEls.umBanner && ataEls.umBannerText) {
    targetBanner = ataEls.umBanner;
    targetText = ataEls.umBannerText;
  } else if (isSettingsViewVisible() && ataEls.settingsBanner && ataEls.settingsBannerText) {
    targetBanner = ataEls.settingsBanner;
    targetText = ataEls.settingsBannerText;
  }
  if (!targetBanner || !targetText) return;

  if (ataBannerTimer) {
    clearTimeout(ataBannerTimer);
    ataBannerTimer = null;
  }

  const isToast = Boolean(options.toast);
  targetText.textContent = message;
  targetBanner.classList.remove('hidden', 'is-error', 'is-ok', 'is-toast', 'is-leaving');
  targetBanner.classList.add(isError ? 'is-error' : 'is-ok');
  if (isToast) {
    targetBanner.classList.add('is-toast');
    targetBanner.title = 'Tap to dismiss';
    targetBanner.onclick = () => hideAtaBanner();
  } else {
    targetBanner.removeAttribute('title');
    targetBanner.onclick = null;
  }

  const dismissMs = Number(options.autoDismissMs) > 0
    ? Number(options.autoDismissMs)
    : (!isError ? 4000 : 0);

  if (dismissMs > 0) {
    ataBannerTimer = setTimeout(() => {
      targetBanner.classList.add('is-leaving');
      ataBannerTimer = setTimeout(() => {
        hideAtaBanner();
      }, 220);
    }, dismissMs);
  }
}

function hideAtaBanner() {
  if (ataBannerTimer) {
    clearTimeout(ataBannerTimer);
    ataBannerTimer = null;
  }
  if (ataEls.banner) ataEls.banner.classList.add('hidden');
  if (ataEls.banner) ataEls.banner.classList.remove('is-toast', 'is-leaving');
  if (ataEls.settingsBanner) ataEls.settingsBanner.classList.add('hidden');
  if (ataEls.settingsBanner) ataEls.settingsBanner.classList.remove('is-toast', 'is-leaving');
  if (ataEls.umBanner) ataEls.umBanner.classList.add('hidden');
  if (ataEls.umBanner) ataEls.umBanner.classList.remove('is-toast', 'is-leaving');
  if (ataEls.notifBanner) ataEls.notifBanner.classList.add('hidden');
  if (ataEls.notifBanner) ataEls.notifBanner.classList.remove('is-toast', 'is-leaving');
  if (ataEls.backupBanner) ataEls.backupBanner.classList.add('hidden');
  if (ataEls.backupBanner) ataEls.backupBanner.classList.remove('is-toast', 'is-leaving');
  if (ataEls.profileBanner) ataEls.profileBanner.classList.add('hidden');
  if (ataEls.profileBanner) ataEls.profileBanner.classList.remove('is-toast', 'is-leaving');
}

function showAuthBanner(message, isError = false) {
  if (!ataEls.authBanner || !ataEls.authBannerText) return;
  ataEls.authBannerText.textContent = message;
  ataEls.authBanner.classList.remove('hidden', 'is-error', 'is-ok');
  ataEls.authBanner.classList.add(isError ? 'is-error' : 'is-ok');
}

function hideAuthBanner() {
  if (ataEls.authBanner) ataEls.authBanner.classList.add('hidden');
}

/* ---------- Per-User Login & Email Persistence ---------- */

async function hashPasscode(usernameKey, passcode) {
  const payload = `g4s_ata:${usernameKey}:${String(passcode || '')}`;
  if (window.crypto && window.crypto.subtle && typeof TextEncoder === 'function') {
    try {
      const buf = new TextEncoder().encode(payload);
      const digest = await window.crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch (_) {
      // Fallback below
    }
  }
  let h = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv_${(h >>> 0).toString(16)}`;
}

function normalizeStaffRole(rawRole) {
  const r = String(rawRole || '').trim().toLowerCase();
  if (r === 'developer') return 'developer';
  if (r === 'admin') return 'admin';
  if (r === 'security' || r === 'security personnel' || r === 'security_personnel') return 'security';
  return 'officer';
}

function isPrivilegedStaffRole(role) {
  const r = normalizeStaffRole(role);
  return r === 'admin' || r === 'developer';
}

function getStaffRoleLabel(role) {
  const r = normalizeStaffRole(role);
  if (r === 'developer') return 'Developer';
  if (r === 'admin') return 'Admin';
  if (r === 'security') return 'Security Personnel';
  return 'Officer';
}

function getActiveActorRole() {
  return ataState.activeUser ? normalizeStaffRole(ataState.activeUser.role) : 'admin';
}

function normalizeAdminHomepage(rawHomepage) {
  return String(rawHomepage || '').trim().toLowerCase() === 'transactions' ? 'transactions' : 'attendance';
}

function getAdminHomepageLabel(rawHomepage) {
  return normalizeAdminHomepage(rawHomepage) === 'transactions' ? 'Transactions' : 'Attendance';
}

export const DEFAULT_FIRST_ADMIN = {
  id: 'admin',
  usernameKey: 'admin',
  username: 'admin',
  displayName: 'System Administrator',
  designation: 'Admin',
  dutyPost: '',
  branchUnit: 'Cumilla',
  phone: '',
  pinHash: '535be5c0a15aead6d9cabec4318bbce9f6671f9efc34aa4333a96863a239b071',
  role: 'admin',
  homepage: 'attendance',
  createdAt: '2026-01-01T00:00:00.000Z'
};

export const DEFAULT_FIRST_DEVELOPER = {
  id: 'developer',
  usernameKey: 'developer',
  username: 'developer',
  displayName: 'Lead Developer',
  designation: 'Developer',
  dutyPost: '',
  branchUnit: 'Cumilla',
  phone: '',
  pinHash: 'c28ad65ed785df0c264fc41c010d29579677305559d698e533c99732c42cd4cd',
  role: 'developer',
  createdAt: '2026-01-01T00:00:00.000Z'
};

function loadUsersDirectory() {
  let users = [];
  try {
    const raw = localStorage.getItem(STORAGE_ATA_USERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    users = Array.isArray(parsed) ? parsed.filter((u) => u && u.usernameKey) : [];
  } catch (_) {
    users = [];
  }

  let updated = false;
  // Ensure initial admin and developer users always exist in directory
  if (!users.some((u) => u.usernameKey === 'admin')) {
    users.unshift(DEFAULT_FIRST_ADMIN);
    updated = true;
  }
  if (!users.some((u) => u.usernameKey === 'developer')) {
    users.unshift(DEFAULT_FIRST_DEVELOPER);
    updated = true;
  }
  if (updated) {
    try {
      localStorage.setItem(STORAGE_ATA_USERS_KEY, JSON.stringify(users));
    } catch (_) {
      // Ignore storage errors
    }
  }
  return users;
}

function saveUsersDirectory(users) {
  try {
    localStorage.setItem(STORAGE_ATA_USERS_KEY, JSON.stringify(users));
  } catch (_) {
    // Ignore storage errors
  }
}

let adminSessionRestorePromise = Promise.resolve();

export function isAttendanceAdminLoggedIn() {
  return Boolean(ataState.activeUser && ataState.activeUser.usernameKey);
}

export function getActiveStaffRole() {
  if (!ataState.activeUser || !ataState.activeUser.usernameKey) return 'guest';
  return normalizeStaffRole(ataState.activeUser.role);
}

export function isDeveloperLoggedIn() {
  return Boolean(
    ataState.activeUser &&
      ataState.activeUser.usernameKey &&
      normalizeStaffRole(ataState.activeUser.role) === 'developer'
  );
}

export function waitForAdminSessionRestore() {
  return adminSessionRestorePromise;
}

export function getActiveAdminUser() {
  return ataState.activeUser ? { ...ataState.activeUser } : null;
}

export function getGuardLocalSnapshot(rawClock) {
  const clean = String(rawClock || '').trim();
  if (!clean) return { portalUser: null, attendance: null };
  const stripped = /^\d+$/.test(clean) ? clean.replace(/^0+/, '') || '0' : '';
  const matchClock = (candidate) => {
    const c = String(candidate || '').trim();
    if (!c) return false;
    if (c.toLowerCase() === clean.toLowerCase()) return true;
    if (stripped && /^\d+$/.test(c)) {
      return (c.replace(/^0+/, '') || '0') === stripped;
    }
    return false;
  };

  let portalUser = null;
  if (Array.isArray(ataState.usersDirectory)) {
    const u = ataState.usersDirectory.find((item) => matchClock(item.personnelCode));
    if (u) {
      portalUser = {
        personnelCode: u.personnelCode || '',
        fullName: u.fullName || '',
        role: normalizeStaffRole(u.role),
        designation: u.designation || '',
        dutyPost: u.dutyPost || '',
        branchUnit: String(u.branchUnit || 'Cumilla').trim().replace(/\s+Branch$/i, '') || 'Cumilla',
        phone: u.phone || ''
      };
    }
  }

  let attendance = null;
  try {
    const matched = getAllRecords()
      .filter((r) => matchClock(r.personnelCode))
      .sort((a, b) => Number(b.checkInMs || 0) - Number(a.checkInMs || 0));
    if (matched.length > 0) {
      const formatTime = (ms) => {
        if (!ms) return '';
        try {
          return new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true });
        } catch (_) {
          return '';
        }
      };
      const recentLogs = matched.slice(0, 5).map((r) => {
        const cls = classifyAttendanceRecord(r);
        return {
          dateKey: r.dateKey || '',
          dutyPost: r.dutyPost || '',
          checkInLabel: r.checkInMs ? `In ${formatTime(r.checkInMs)}` : '',
          checkOutLabel: r.checkOutMs ? `Out ${formatTime(r.checkOutMs)}` : (r.status === 'active' ? 'On Duty' : ''),
          remark: cls.remarkText || ''
        };
      });
      attendance = {
        totalLogs: matched.length,
        activeNow: matched.some((r) => r.status === 'active'),
        latestDuty: recentLogs[0] || null,
        recentLogs
      };
    }
  } catch (_) {}

  return { portalUser, attendance };
}

export async function authenticateAdminUser(rawUser, pin) {
  const usernameKey = normalizeUsernameKey(rawUser);
  const cleanPin = String(pin || '').trim();

  if (!usernameKey || !cleanPin) {
    return {
      ok: false,
      message: t('ata.auth.errRequired') || 'Username and Password are required.'
    };
  }

  // Lookup existing user in Firebase Firestore first, then local directory
  const users = loadUsersDirectory();
  let found = users.find((u) => u.usernameKey === usernameKey);
  try {
    const cloudUser = await getUserProfileFromFirestore(rawUser);
    const resolvedCloud = cloudUser || (usernameKey !== rawUser ? await getUserProfileFromFirestore(usernameKey) : null);
    if (resolvedCloud && resolvedCloud.personnelCode) {
      const resolvedRole = normalizeStaffRole(resolvedCloud.role);
      const isDevRole = resolvedRole === 'developer';
      found = {
        id: resolvedCloud.id || sanitizeKey(resolvedCloud.personnelCode),
        usernameKey: normalizeUsernameKey(resolvedCloud.personnelCode),
        username: resolvedCloud.personnelCode,
        displayName: resolvedCloud.fullName || resolvedCloud.personnelCode,
        designation: resolvedCloud.designation || found?.designation || getStaffRoleLabel(resolvedRole),
        dutyPost: isDevRole ? '' : resolveAtaOfficerZone(resolvedCloud.dutyPost ?? found?.dutyPost ?? ''),
        branchUnit: 'Cumilla',
        phone: resolvedCloud.phone ?? found?.phone ?? '',
        pinHash: resolvedCloud.pinHash || found?.pinHash || '',
        loginCode: resolvedCloud.loginCode || found?.loginCode || '',
        role: resolvedRole,
        homepage: normalizeAdminHomepage(resolvedCloud.homepage ?? found?.homepage),
        createdAt: resolvedCloud.createdAt || found?.createdAt || new Date().toISOString()
      };
      const idx = users.findIndex((u) => u.usernameKey === found.usernameKey);
      if (idx >= 0) users[idx] = { ...users[idx], ...found };
      else users.push(found);
      saveUsersDirectory(users);
    }
  } catch (_) {
    // Ignore Firestore lookup fallback error
  }

  // Fallback for initial First Admin (admin / admin) and initial First Developer (developer / developer)
  if (!found && usernameKey === 'admin' && cleanPin === 'admin') {
    const adminUser = { ...DEFAULT_FIRST_ADMIN };
    if (!users.some((u) => u.usernameKey === 'admin')) {
      users.unshift(adminUser);
      saveUsersDirectory(users);
    }
    return { ok: true, user: adminUser };
  }
  if (!found && usernameKey === 'developer' && cleanPin === 'developer') {
    const devUser = { ...DEFAULT_FIRST_DEVELOPER };
    if (!users.some((u) => u.usernameKey === 'developer')) {
      users.unshift(devUser);
      saveUsersDirectory(users);
    }
    return { ok: true, user: devUser };
  }

  if (!found) {
    return {
      ok: false,
      message: t('ata.auth.errInvalidCreds') || 'Invalid username or password.'
    };
  }

  if (found.role && !isPrivilegedStaffRole(found.role) && usernameKey !== 'admin' && usernameKey !== 'developer') {
    return {
      ok: false,
      message: 'Admin or Developer access required. Patrol Officers must sign in from Officer Attendance.'
    };
  }

  const pinHash = await hashPasscode(usernameKey, cleanPin);
  const isDefaultAdminUnchanged =
    usernameKey === 'admin' &&
    cleanPin === 'admin' &&
    (!found.loginCode || found.loginCode === 'admin') &&
    (!found.pinHash || found.pinHash === DEFAULT_FIRST_ADMIN.pinHash || found.pinHash === pinHash);
  const isDefaultDevUnchanged =
    usernameKey === 'developer' &&
    cleanPin === 'developer' &&
    (!found.loginCode || found.loginCode === 'developer') &&
    (!found.pinHash || found.pinHash === DEFAULT_FIRST_DEVELOPER.pinHash || found.pinHash === pinHash);
  const isMatch =
    isDefaultAdminUnchanged ||
    isDefaultDevUnchanged ||
    (found.pinHash && found.pinHash === pinHash) ||
    (found.loginCode && String(found.loginCode).trim() === cleanPin) ||
    (found.pin && String(found.pin).trim() === cleanPin);

  if (!isMatch) {
    return {
      ok: false,
      message: t('ata.auth.errInvalidCreds') || 'Invalid username or password.'
    };
  }

  return { ok: true, user: found };
}

export function renderAdminAuthGate() {
  const isLoggedIn = isAttendanceAdminLoggedIn();
  const isDev = isDeveloperLoggedIn();

  // Admin Dashboard Gate vs Authenticated content
  if (ataEls.adminGate) {
    ataEls.adminGate.classList.toggle('hidden', isLoggedIn);
  }
  if (ataEls.adminAuthContent) {
    ataEls.adminAuthContent.classList.toggle('hidden', !isLoggedIn);
  }

  // Header direct sign-out buttons
  if (ataEls.headerSignoutBtn) {
    ataEls.headerSignoutBtn.classList.toggle('hidden', !isLoggedIn);
  }
  if (ataEls.settingsSignoutBtn) {
    ataEls.settingsSignoutBtn.classList.toggle('hidden', !isLoggedIn);
  }
  if (ataEls.userAccountBtn) {
    ataEls.userAccountBtn.classList.toggle('hidden', isLoggedIn);
  }

  // Settings subview gate
  if (ataEls.settingsGate) {
    ataEls.settingsGate.classList.toggle('hidden', isLoggedIn);
  }
  if (ataEls.settingsAuthContent) {
    ataEls.settingsAuthContent.classList.toggle('hidden', !isLoggedIn);
  }
  // Dashboard embedded Masterlogs tile & panel (Developer only)
  if (!isDev && ataState.auditExpanded) {
    ataState.auditExpanded = false;
  }
  if (ataEls.auditToggleBtn) {
    ataEls.auditToggleBtn.classList.toggle('hidden', !isDev);
  }
  if (ataEls.auditLogsSection) {
    ataEls.auditLogsSection.classList.toggle('hidden', !isDev);
  }

  // Standalone User Management subview gate (Developer only)
  if (ataEls.umGate) {
    ataEls.umGate.classList.toggle('hidden', isDev);
  }
  if (ataEls.umAuthContent) {
    ataEls.umAuthContent.classList.toggle('hidden', !isDev);
  }
  // Standalone Push Notification subview gate (Developer only)
  if (ataEls.notifGate) {
    ataEls.notifGate.classList.toggle('hidden', isDev);
  }
  if (ataEls.notifAuthContent) {
    ataEls.notifAuthContent.classList.toggle('hidden', !isDev);
  }
  // Standalone Admin Backup subview gate (Developer only)
  if (ataEls.backupGate) {
    ataEls.backupGate.classList.toggle('hidden', isDev);
  }
  if (ataEls.backupAuthContent) {
    ataEls.backupAuthContent.classList.toggle('hidden', !isDev);
  }

  const gateBackLink = $('ata-gate-back-link');
  if (gateBackLink) {
    const hasOfficerSession = Boolean(loadPersistentSessionSync('g4s_att_active_user_v1')?.personnelCode);
    gateBackLink.setAttribute('href', hasOfficerSession ? '#tools' : '#tools-attendance');
    const lbl = gateBackLink.querySelector('span');
    if (lbl) {
      lbl.textContent = hasOfficerSession ? (t('tools.att.backBtn') || 'Back to Tools') : 'Back to Officer Login';
    }
  }
}

export function signOutAttendanceAdmin() {
  stopAdminRealtimeSync();
  const prevRole = getActiveActorRole();
  const prevAdmin = ataState.activeUser
    ? `${ataState.activeUser.displayName || ataState.activeUser.username} (${ataState.activeUser.username || ataState.activeUser.usernameKey})`
    : 'Admin';
  window.g4sRecordMasterlog?.({
    category: 'auth_users',
    module: 'Attendance Admin Auth',
    action: prevRole === 'developer' ? 'Developer Sign-Out' : 'Admin Sign-Out',
    status: 'info',
    actor: prevAdmin,
    actorRole: prevRole,
    target: prevRole === 'developer' ? 'Developer Session' : 'Admin Session',
    details: `${prevAdmin} signed out of ${getStaffRoleLabel(prevRole)} session.`
  });
  saveActiveUserSession(null);
  syncEmailDraftFromActiveUser();
  renderAdminAuthGate();
  renderAllViews();
  showAtaBanner(t('ata.auth.msgSignedOut') || 'Signed out of Attendance Admin.', false, {
    toast: true,
    autoDismissMs: 2800
  });
}

function loadActiveUserSession() {
  const parsed = loadPersistentSessionSync(STORAGE_ATA_ACTIVE_USER_KEY);
  if (parsed && parsed.usernameKey) {
    const users = loadUsersDirectory();
    const match = users.find((u) => u.usernameKey === parsed.usernameKey);
    const source = match || parsed;
    ataState.activeUser = {
      id: sanitizeKey(source.id || parsed.id || source.username || source.usernameKey),
      usernameKey: source.usernameKey,
      username: source.username || source.usernameKey,
      displayName: source.displayName || source.username || source.usernameKey,
      role: normalizeStaffRole(source.role),
      homepage: normalizeAdminHomepage(source.homepage ?? parsed.homepage),
      loggedInAt: parsed.loggedInAt || new Date().toISOString()
    };
    return;
  }
  ataState.activeUser = null;
}

export async function setAttendanceAdminSession(user) {
  saveActiveUserSession(user);
  startAdminRealtimeSync();
  await syncEmailDraftFromActiveUser();
  renderAdminAuthGate();
  renderSetEmailSection();
  renderAllViews();
}

function saveActiveUserSession(user) {
  ataState.activeUser = user
    ? {
        id: sanitizeKey(user.id || ataState.activeUser?.id || user.username || user.usernameKey),
        usernameKey: user.usernameKey,
        username: user.username,
        displayName: user.displayName || user.username,
        role: normalizeStaffRole(user.role || ataState.activeUser?.role),
        homepage: normalizeAdminHomepage(user.homepage ?? ataState.activeUser?.homepage),
        loggedInAt: user.loggedInAt || ataState.activeUser?.loggedInAt || new Date().toISOString()
      }
    : null;
  savePersistentSession(STORAGE_ATA_ACTIVE_USER_KEY, ataState.activeUser);
  try {
    window.dispatchEvent(new CustomEvent('g4s:admin-auth-changed'));
  } catch (_) {
    // Ignore event dispatch errors
  }
}

function loadAllEmailPrefsMap() {
  try {
    const raw = localStorage.getItem(STORAGE_ATA_EMAIL_PREFS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function getSavedEmailsForUser(usernameKey) {
  if (!usernameKey) return { to: [], cc: [], bcc: [] };
  const map = loadAllEmailPrefsMap();
  const entry = map[usernameKey];
  if (!entry || typeof entry !== 'object') return { to: [], cc: [], bcc: [] };
  const cleanList = (arr) =>
    Array.isArray(arr) ? arr.map((e) => String(e || '').trim()).filter((e) => EMAIL_PATTERN.test(e)) : [];
  return {
    to: cleanList(entry.to),
    cc: cleanList(entry.cc),
    bcc: cleanList(entry.bcc)
  };
}

async function saveEmailsForUser(usernameKey, prefs) {
  if (!usernameKey) return false;
  const cleanTo = Array.isArray(prefs.to) ? prefs.to : [];
  const cleanCc = Array.isArray(prefs.cc) ? prefs.cc : [];
  const cleanBcc = Array.isArray(prefs.bcc) ? prefs.bcc : [];
  const updatedAt = new Date().toISOString();

  const map = loadAllEmailPrefsMap();
  map[usernameKey] = {
    to: cleanTo,
    cc: cleanCc,
    bcc: cleanBcc,
    updatedAt
  };
  try {
    localStorage.setItem(STORAGE_ATA_EMAIL_PREFS_KEY, JSON.stringify(map));
  } catch (_) {
    // Ignore storage errors
  }

  // Persist directly to Firebase Firestore for this user
  try {
    const cloudOk = await saveUserEmailSettingsToFirestore(usernameKey, {
      to: cleanTo,
      cc: cleanCc,
      bcc: cleanBcc,
      updatedAt
    });
    window.g4sRecordMasterlog?.({
      category: 'mail_reports',
      module: 'Email Settings',
      action: 'Save Report Email Recipients',
      status: cloudOk ? 'success' : 'warning',
      actorRole: getActiveActorRole(),
      target: usernameKey,
      details: `Saved recipients for ${usernameKey}: To(${cleanTo.length}), CC(${cleanCc.length}), BCC(${cleanBcc.length}).`,
      meta: { count: String(cleanTo.length + cleanCc.length + cleanBcc.length) }
    });
    return cloudOk;
  } catch (err) {
    console.warn('Firebase email save notice:', err);
    return false;
  }
}

async function syncEmailDraftFromActiveUser() {
  if (!ataState.activeUser) {
    ataState.emailDraft = { to: [], cc: [], bcc: [] };
    return;
  }
  const usernameKey = ataState.activeUser.usernameKey;
  const saved = getSavedEmailsForUser(usernameKey);
  ataState.emailDraft = {
    to: [...saved.to],
    cc: [...saved.cc],
    bcc: [...saved.bcc]
  };

  // Sync cloud settings from Firebase Firestore
  try {
    const cloud = await getUserEmailSettingsFromFirestore(usernameKey);
    if (cloud && Array.isArray(cloud.to)) {
      ataState.emailDraft = {
        to: [...cloud.to],
        cc: [...(cloud.cc || [])],
        bcc: [...(cloud.bcc || [])]
      };
      // Keep local store cached
      const map = loadAllEmailPrefsMap();
      map[usernameKey] = {
        to: ataState.emailDraft.to,
        cc: ataState.emailDraft.cc,
        bcc: ataState.emailDraft.bcc,
        updatedAt: cloud.updatedAt || new Date().toISOString()
      };
      try {
        localStorage.setItem(STORAGE_ATA_EMAIL_PREFS_KEY, JSON.stringify(map));
      } catch (_) {
        // Ignore
      }
      if (ataState.settingsTab === 'email') {
        renderSetEmailSection();
      }
    }
  } catch (err) {
    console.warn('Firebase email fetch notice:', err);
  }
}

function getEmailFieldElements(fieldKey) {
  if (fieldKey === 'to') {
    return {
      inputEl: ataEls.emailToInput,
      addBtn: ataEls.emailToAddBtn,
      listEl: ataEls.emailToList,
      countEl: ataEls.emailToCount
    };
  }
  if (fieldKey === 'cc') {
    return {
      inputEl: ataEls.emailCcInput,
      addBtn: ataEls.emailCcAddBtn,
      listEl: ataEls.emailCcList,
      countEl: ataEls.emailCcCount
    };
  }
  return {
    inputEl: ataEls.emailBccInput,
    addBtn: ataEls.emailBccAddBtn,
    listEl: ataEls.emailBccList,
    countEl: ataEls.emailBccCount
  };
}

function setEmailAddBtnLabel(addBtn, isEditing) {
  if (!addBtn) return;
  const label = addBtn.querySelector('span');
  if (label) {
    label.textContent = isEditing ? 'Update' : (t('ata.email.addBtn') || 'Add');
  }
}

function clearEmailEditState() {
  const prevKey = ataState.editingEmail?.fieldKey;
  ataState.editingEmail = { fieldKey: null, index: -1 };
  if (prevKey) {
    const { addBtn, listEl } = getEmailFieldElements(prevKey);
    setEmailAddBtnLabel(addBtn, false);
    renderEmailTokenList(prevKey, listEl);
  }
}

function startEditingEmailToken(fieldKey, idx) {
  const list = ataState.emailDraft[fieldKey] || [];
  const email = list[idx];
  if (!email) return;

  if (ataState.editingEmail?.fieldKey && ataState.editingEmail.fieldKey !== fieldKey) {
    const prevKey = ataState.editingEmail.fieldKey;
    const prev = getEmailFieldElements(prevKey);
    setEmailAddBtnLabel(prev.addBtn, false);
    ataState.editingEmail = { fieldKey: null, index: -1 };
    renderEmailTokenList(prevKey, prev.listEl);
  }

  ataState.editingEmail = { fieldKey, index: idx };
  const { inputEl, addBtn, listEl } = getEmailFieldElements(fieldKey);
  if (inputEl) {
    inputEl.value = email;
    inputEl.focus();
    inputEl.select?.();
  }
  setEmailAddBtnLabel(addBtn, true);
  renderEmailTokenList(fieldKey, listEl);
}

function isEmailDraftDirty() {
  if (!ataState.activeUser) return false;
  const saved = getSavedEmailsForUser(ataState.activeUser.usernameKey);
  const norm = (arr) => (arr || []).map((e) => String(e || '').trim().toLowerCase()).join('|');
  return (
    norm(ataState.emailDraft.to) !== norm(saved.to) ||
    norm(ataState.emailDraft.cc) !== norm(saved.cc) ||
    norm(ataState.emailDraft.bcc) !== norm(saved.bcc)
  );
}

function updateEmailStatusBadge() {
  if (!ataEls.emailStatusBadge) return;
  const dirty = isEmailDraftDirty();
  ataEls.emailStatusBadge.textContent = dirty ? 'Unsaved changes' : 'Saved';
  ataEls.emailStatusBadge.classList.toggle('is-dirty', dirty);
  ataEls.emailStatusBadge.classList.toggle('is-saved', !dirty);
}

function renderEmailTokenList(fieldKey, containerEl) {
  if (!containerEl) return;
  const list = ataState.emailDraft[fieldKey] || [];
  const { countEl } = getEmailFieldElements(fieldKey);
  if (countEl) {
    countEl.textContent = String(list.length);
  }
  containerEl.replaceChildren();

  if (list.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'ata-email-empty';
    empty.textContent = t('ata.email.emptyList');
    containerEl.appendChild(empty);
    updateEmailStatusBadge();
    return;
  }

  const editingThisField = ataState.editingEmail?.fieldKey === fieldKey;

  list.forEach((email, idx) => {
    const isEditingThis = editingThisField && ataState.editingEmail.index === idx;
    const token = document.createElement('span');
    token.className = `ata-email-token${isEditingThis ? ' is-editing' : ''}`;

    const txt = document.createElement('button');
    txt.type = 'button';
    txt.className = 'ata-email-token-text ata-mono';
    txt.title = 'Tap to edit email';
    txt.textContent = email;
    txt.addEventListener('click', () => startEditingEmailToken(fieldKey, idx));

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'ata-email-token-edit';
    editBtn.setAttribute('aria-label', `Edit ${email}`);
    editBtn.title = 'Edit email';
    editBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>';
    editBtn.addEventListener('click', () => startEditingEmailToken(fieldKey, idx));

    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'ata-email-token-remove';
    rm.setAttribute('aria-label', `Remove ${email}`);
    rm.title = 'Remove email';
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      if (isEditingThis) {
        ataState.editingEmail = { fieldKey: null, index: -1 };
        const { inputEl, addBtn } = getEmailFieldElements(fieldKey);
        if (inputEl) inputEl.value = '';
        setEmailAddBtnLabel(addBtn, false);
      } else if (editingThisField && ataState.editingEmail.index > idx) {
        ataState.editingEmail.index -= 1;
      }
      ataState.emailDraft[fieldKey].splice(idx, 1);
      renderEmailTokenList(fieldKey, containerEl);
    });

    token.append(txt, editBtn, rm);
    containerEl.appendChild(token);
  });

  updateEmailStatusBadge();
}

function appendEmailsToDraft(fieldKey, rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return { added: 0, invalid: null };
  const parts = raw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const list = ataState.emailDraft[fieldKey] || [];
  const existingLower = new Set(list.map((e) => e.toLowerCase()));
  let added = 0;

  for (const part of parts) {
    if (!EMAIL_PATTERN.test(part)) {
      return { added, invalid: part };
    }
    if (!existingLower.has(part.toLowerCase())) {
      list.push(part);
      existingLower.add(part.toLowerCase());
      added += 1;
    }
  }

  ataState.emailDraft[fieldKey] = list;
  return { added, invalid: null };
}

function handleAddEmailField(fieldKey, inputEl, listEl) {
  hideAtaBanner();
  if (!inputEl) return true;

  const isEditing =
    ataState.editingEmail?.fieldKey === fieldKey &&
    ataState.editingEmail.index >= 0 &&
    ataState.editingEmail.index < (ataState.emailDraft[fieldKey] || []).length;

  if (isEditing) {
    const updated = String(inputEl.value || '').trim();
    if (!updated) {
      clearEmailEditState();
      return true;
    }
    if (!EMAIL_PATTERN.test(updated)) {
      showAtaBanner(`${t('ata.err.invalidEmail')} (${updated})`, true);
      inputEl.focus();
      return false;
    }
    const list = ataState.emailDraft[fieldKey];
    const editIdx = ataState.editingEmail.index;
    const duplicateIdx = list.findIndex(
      (e, i) => i !== editIdx && e.toLowerCase() === updated.toLowerCase()
    );
    if (duplicateIdx >= 0) {
      list.splice(editIdx, 1);
    } else {
      list[editIdx] = updated;
    }
    ataState.editingEmail = { fieldKey: null, index: -1 };
    const { addBtn } = getEmailFieldElements(fieldKey);
    setEmailAddBtnLabel(addBtn, false);
    inputEl.value = '';
    renderEmailTokenList(fieldKey, listEl);
    return true;
  }

  const res = appendEmailsToDraft(fieldKey, inputEl.value);
  if (res.invalid) {
    showAtaBanner(`${t('ata.err.invalidEmail')} (${res.invalid})`, true);
    inputEl.focus();
    return false;
  }
  inputEl.value = '';
  renderEmailTokenList(fieldKey, listEl);
  return true;
}

function renderSetEmailSection() {
  const user = ataState.activeUser;

  if (ataEls.userAccountLabel) {
    ataEls.userAccountLabel.textContent = user
      ? `${t('ata.auth.signedInPrefix')} ${user.displayName}`
      : t('ata.auth.loginBtn');
  }

  if (ataEls.authSignOutBtn) {
    ataEls.authSignOutBtn.classList.toggle('hidden', !user);
  }

  if (!user) {
    if (ataEls.emailLoginGate) ataEls.emailLoginGate.classList.remove('hidden');
    if (ataEls.emailConfigCard) ataEls.emailConfigCard.classList.add('hidden');
  } else {
    if (ataEls.emailLoginGate) ataEls.emailLoginGate.classList.add('hidden');
    if (ataEls.emailConfigCard) ataEls.emailConfigCard.classList.remove('hidden');
    if (ataEls.emailActiveUserNote) {
      ataEls.emailActiveUserNote.textContent = t('ata.email.activeUserNote', {
        user: `${user.displayName} (${user.username})`
      });
    }
    renderEmailTokenList('to', ataEls.emailToList);
    renderEmailTokenList('cc', ataEls.emailCcList);
    renderEmailTokenList('bcc', ataEls.emailBccList);
    updateEmailStatusBadge();
  }
}

function switchAuthMode() {
  ataState.authMode = 'signin';
  if (ataEls.authSignInForm) ataEls.authSignInForm.classList.remove('hidden');
  hideAuthBanner();
}

function renderSavedUsersQuickList() {
  if (!ataEls.savedUsersWrap || !ataEls.savedUsersList) return;
  const users = loadUsersDirectory();
  if (users.length === 0) {
    ataEls.savedUsersWrap.classList.add('hidden');
    ataEls.savedUsersList.replaceChildren();
    return;
  }

  ataEls.savedUsersWrap.classList.remove('hidden');
  ataEls.savedUsersList.replaceChildren();

  users.forEach((u) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ata-saved-user-btn';
    if (ataState.activeUser && ataState.activeUser.usernameKey === u.usernameKey) {
      btn.classList.add('is-current');
    }
    btn.textContent = `${u.displayName || u.username} (${u.username})`;
    btn.addEventListener('click', () => {
      switchAuthMode('signin');
      if (ataEls.signInUsername) ataEls.signInUsername.value = u.username;
      if (ataEls.signInPin) {
        ataEls.signInPin.value = '';
        ataEls.signInPin.focus();
      }
    });
    ataEls.savedUsersList.appendChild(btn);
  });
}

function openAuthModal(defaultMode = 'signin') {
  if (!ataEls.authModal) return;
  hideAuthBanner();
  switchAuthMode(defaultMode);
  renderSavedUsersQuickList();
  if (ataEls.authSignOutBtn) {
    ataEls.authSignOutBtn.classList.toggle('hidden', !ataState.activeUser);
  }
  if (ataState.activeUser && ataEls.signInUsername && !ataEls.signInUsername.value) {
    ataEls.signInUsername.value = ataState.activeUser.username;
  }
  ataEls.authModal.classList.remove('hidden');
  requestAnimationFrame(() => {
    if (ataEls.signInUsername) {
      ataEls.signInUsername.focus();
    }
  });
}

function closeAuthModal({ restoreFocus = false } = {}) {
  if (ataEls.authModal) ataEls.authModal.classList.add('hidden');
  if (restoreFocus && ataEls.userAccountBtn) {
    ataEls.userAccountBtn.focus();
  }
}

function getMailQuotaBoxes() {
  return Array.from(document.querySelectorAll('[data-mail-quota-box]'));
}

function applyMailQuotaSummary(health) {
  if (!health || typeof health !== 'object') return false;
  const rawRem = health.remainingMailQuota;
  const remaining = Number(rawRem);
  if (rawRem === null || rawRem === undefined || !Number.isFinite(remaining) || remaining < 0) {
    return false;
  }
  const dailyLimit = remaining > 100 ? 1500 : 100;
  const usedCount = Math.max(0, dailyLimit - remaining);
  const usedPct = Math.max(0, Math.min(100, (usedCount / dailyLimit) * 100));
  const usedLbl = String(t('backup.drive.used') || 'used').toLowerCase();
  const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const planLabel = dailyLimit === 1500 ? 'Workspace: 1,500/day' : 'Free Gmail: 100/day';
  const statusText = `Live from MailApp (${usedCount} sent, ${remaining} left · ${planLabel}) • ${timeLabel}`;

  getMailQuotaBoxes().forEach((box) => {
    const usedEl = box.querySelector('[data-mail-used]');
    const freeEl = box.querySelector('[data-mail-free]');
    const limitEl = box.querySelector('[data-mail-limit]');
    const pctEl = box.querySelector('[data-mail-pct]');
    const fillEl = box.querySelector('[data-mail-bar-fill]');
    const barEl = box.querySelector('[data-mail-progressbar]');
    const statusEl = box.querySelector('[data-mail-status]');

    if (usedEl) usedEl.textContent = String(usedCount);
    if (freeEl) freeEl.textContent = String(remaining);
    if (limitEl) limitEl.textContent = String(dailyLimit);
    if (pctEl) {
      pctEl.textContent = `${usedPct.toFixed(0)}% ${usedLbl}`;
      pctEl.classList.toggle('is-warn', usedPct >= 75 && usedPct < 90);
      pctEl.classList.toggle('is-danger', usedPct >= 90);
    }
    if (fillEl) {
      fillEl.style.setProperty('--drive-pct', `${usedPct}%`);
      fillEl.classList.toggle('is-warn', usedPct >= 75 && usedPct < 90);
      fillEl.classList.toggle('is-danger', usedPct >= 90);
    }
    if (barEl) {
      barEl.setAttribute('aria-valuenow', String(Math.round(usedPct)));
    }
    if (statusEl) {
      statusEl.textContent = statusText;
      statusEl.dataset.loadedOnce = '1';
    }
  });
  return true;
}

async function refreshMailQuota() {
  if (!isAttendanceAdminLoggedIn()) return;
  const boxes = getMailQuotaBoxes();
  if (!boxes.length) return;
  const scriptUrl = getAttScriptUrl();
  if (!scriptUrl) {
    boxes.forEach((box) => {
      const statusEl = box.querySelector('[data-mail-status]');
      if (statusEl) statusEl.textContent = 'Apps Script URL is not configured.';
    });
    return;
  }
  const btns = Array.from(document.querySelectorAll('[data-mail-refresh-btn]'));
  btns.forEach((btn) => {
    btn.disabled = true;
    btn.classList.add('is-spinning');
  });
  boxes.forEach((box) => {
    const statusEl = box.querySelector('[data-mail-status]');
    if (statusEl && !statusEl.dataset.loadedOnce) {
      statusEl.textContent = 'Checking live daily mail quota...';
    }
  });
  try {
    const sep = scriptUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${scriptUrl}${sep}action=health`, { method: 'GET', cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && data.sheetQuota) {
      applySheetQuotaSummary(data.sheetQuota);
    }
    if (data && data.runtimeQuota) {
      applyRuntimeQuotaSummary(data.runtimeQuota);
    }
    if (!applyMailQuotaSummary(data)) {
      boxes.forEach((box) => {
        const statusEl = box.querySelector('[data-mail-status]');
        if (statusEl) statusEl.textContent = 'Mail quota unavailable from Apps Script.';
      });
    }
  } catch (err) {
    const msg = `Mail quota check failed (${err?.message || 'network error'}).`;
    boxes.forEach((box) => {
      const statusEl = box.querySelector('[data-mail-status]');
      if (statusEl) statusEl.textContent = msg;
    });
  } finally {
    btns.forEach((btn) => {
      btn.disabled = false;
      btn.classList.remove('is-spinning');
    });
  }
}

function getSheetQuotaBoxes() {
  return Array.from(document.querySelectorAll('[data-sheet-quota-box]'));
}

function formatSheetCellsShort(num) {
  const n = Math.max(0, Number(num) || 0);
  if (n >= 1000000) {
    const m = n / 1000000;
    return m >= 10 ? `${m.toFixed(0)}M` : `${m.toFixed(2).replace(/\.00$/, '')}M`;
  }
  return n.toLocaleString('en-US');
}

function applySheetQuotaSummary(sq) {
  if (!sq || typeof sq !== 'object') return false;
  const rawTotal = sq.totalCells !== undefined ? sq.totalCells : sq.totalGridCells;
  const totalCells = Number(rawTotal);
  const limitCells = Math.max(1, Number(sq.limitCells) || 10000000);
  if (rawTotal === null || rawTotal === undefined || !Number.isFinite(totalCells) || totalCells < 0) {
    return false;
  }
  const freeCells = sq.freeCells !== undefined && Number.isFinite(Number(sq.freeCells))
    ? Math.max(0, Number(sq.freeCells))
    : Math.max(0, limitCells - totalCells);
  const usedPct = Math.max(0, Math.min(100, (totalCells / limitCells) * 100));
  const usedPctText = usedPct > 0 && usedPct < 0.1
    ? '<0.1%'
    : (usedPct < 10 ? `${usedPct.toFixed(2)}%` : `${usedPct.toFixed(0)}%`);
  const usedLbl = String(t('backup.drive.used') || 'used').toLowerCase();
  const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const tabCount = Number(sq.tabCount || 0);
  const visCount = Number(sq.visibleCount || 0);
  const hidCount = Number(sq.hiddenCount || 0);
  const tabsSummary = tabCount > 0
    ? `${tabCount} tabs (${visCount} visible, ${hidCount} hidden)`
    : 'Workbook';
  const topNote = sq.topTabName && Number(sq.topTabCells) > 0
    ? ` · Largest: ${sq.topTabName} (${formatSheetCellsShort(sq.topTabCells)})`
    : '';
  const statusText = `${tabsSummary} · ${totalCells.toLocaleString('en-US')} / 10,000,000 cells${topNote} • ${timeLabel}`;

  getSheetQuotaBoxes().forEach((box) => {
    const usedEl = box.querySelector('[data-sheet-used]');
    const freeEl = box.querySelector('[data-sheet-free]');
    const limitEl = box.querySelector('[data-sheet-limit]');
    const pctEl = box.querySelector('[data-sheet-pct]');
    const fillEl = box.querySelector('[data-sheet-bar-fill]');
    const barEl = box.querySelector('[data-sheet-progressbar]');
    const statusEl = box.querySelector('[data-sheet-status]');

    if (usedEl) usedEl.textContent = formatSheetCellsShort(totalCells);
    if (freeEl) freeEl.textContent = formatSheetCellsShort(freeCells);
    if (limitEl) limitEl.textContent = formatSheetCellsShort(limitCells);
    if (pctEl) {
      pctEl.textContent = `${usedPctText} ${usedLbl}`;
      pctEl.classList.toggle('is-warn', usedPct >= 75 && usedPct < 90);
      pctEl.classList.toggle('is-danger', usedPct >= 90);
    }
    if (fillEl) {
      const visualPct = usedPct > 0 ? Math.max(1.5, usedPct) : 0;
      fillEl.style.setProperty('--drive-pct', `${visualPct}%`);
      fillEl.classList.toggle('is-warn', usedPct >= 75 && usedPct < 90);
      fillEl.classList.toggle('is-danger', usedPct >= 90);
    }
    if (barEl) {
      barEl.setAttribute('aria-valuenow', String(Math.round(usedPct)));
    }
    if (statusEl) {
      statusEl.textContent = statusText;
      statusEl.dataset.loadedOnce = '1';
    }
  });
  return true;
}

async function refreshSheetQuota() {
  if (!isAttendanceAdminLoggedIn()) return;
  const boxes = getSheetQuotaBoxes();
  if (!boxes.length) return;
  const scriptUrl = getAttScriptUrl();
  if (!scriptUrl) {
    boxes.forEach((box) => {
      const statusEl = box.querySelector('[data-sheet-status]');
      if (statusEl) statusEl.textContent = 'Apps Script URL is not configured.';
    });
    return;
  }
  const btns = Array.from(document.querySelectorAll('[data-sheet-refresh-btn]'));
  btns.forEach((btn) => {
    btn.disabled = true;
    btn.classList.add('is-spinning');
  });
  boxes.forEach((box) => {
    const statusEl = box.querySelector('[data-sheet-status]');
    if (statusEl && !statusEl.dataset.loadedOnce) {
      statusEl.textContent = 'Checking live Google Sheets cell usage...';
    }
  });

  try {
    const sep = scriptUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${scriptUrl}${sep}action=sheetquota`, { method: 'GET', cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && data.ok !== false && applySheetQuotaSummary(data)) {
      return;
    }

    // Fallback before GitHub auto-sync adds action=sheetquota: use saved Script Runner key if present
    let savedKey = '';
    try { savedKey = localStorage.getItem('g4s_script_runner_key_v1') || ''; } catch (_) {}
    if (data && data.code === 'UNKNOWN_ACTION' && savedKey) {
      const fbResp = await fetch(scriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'runadmintask',
          taskId: 'sheet_tabs_inspect',
          runnerKey: savedKey
        })
      });
      if (fbResp.ok) {
        const fbJson = await fbResp.json();
        const inner = fbJson && fbJson.result;
        if (fbJson && fbJson.ok && inner && applySheetQuotaSummary(inner)) {
          return;
        }
      }
    }

    boxes.forEach((box) => {
      const statusEl = box.querySelector('[data-sheet-status]');
      if (statusEl) {
        statusEl.textContent = data?.code === 'UNKNOWN_ACTION'
          ? 'Push latest AppsScript.gs to GitHub (auto-sync) to enable live Sheet quota.'
          : (data?.message || 'Sheet quota unavailable from Apps Script.');
      }
    });
  } catch (err) {
    const msg = `Sheet quota check failed (${err?.message || 'network error'}).`;
    boxes.forEach((box) => {
      const statusEl = box.querySelector('[data-sheet-status]');
      if (statusEl) statusEl.textContent = msg;
    });
  } finally {
    btns.forEach((btn) => {
      btn.disabled = false;
      btn.classList.remove('is-spinning');
    });
  }
}

function getRuntimeQuotaBoxes() {
  return Array.from(document.querySelectorAll('[data-runtime-quota-box]'));
}

function formatRuntimeDuration(rawMs) {
  const ms = Math.max(0, Number(rawMs) || 0);
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs === 0 ? `${mins}m` : `${mins}m ${secs}s`;
}

function applyRuntimeQuotaSummary(rq) {
  if (!rq || typeof rq !== 'object') return false;
  const usedMs = Math.max(0, Number(rq.usedMs) || 0);
  const limitMs = Math.max(1, Number(rq.limitMs) || 90 * 60 * 1000);
  const freeMs = rq.freeMs !== undefined && Number.isFinite(Number(rq.freeMs))
    ? Math.max(0, Number(rq.freeMs))
    : Math.max(0, limitMs - usedMs);
  const usedPct = Math.max(0, Math.min(100, (usedMs / limitMs) * 100));
  const usedLbl = String(t('backup.drive.used') || 'used').toLowerCase();
  const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const trigRuns = Number(rq.triggerRuns || 0);
  const taskRuns = Number(rq.taskRuns || 0);
  const totalRuns = Number(rq.totalRuns !== undefined ? rq.totalRuns : trigRuns + taskRuns);
  const maxRunMs = Math.max(0, Number(rq.maxRunMs) || 0);
  const installedTriggers = Number(rq.installedTriggers || 0);

  const parts = [`${totalRuns} run${totalRuns === 1 ? '' : 's'} today (${trigRuns} auto, ${taskRuns} manual)`];
  if (maxRunMs > 0) parts.push(`Peak: ${formatRuntimeDuration(maxRunMs)} / 6m`);
  parts.push(`${installedTriggers} active trigger${installedTriggers === 1 ? '' : 's'}`);
  if (rq.lastRunAt) parts.push(`Last: ${rq.lastRunAt}`);
  const statusText = `${parts.join(' · ')} • ${timeLabel}`;

  getRuntimeQuotaBoxes().forEach((box) => {
    const usedEl = box.querySelector('[data-runtime-used]');
    const freeEl = box.querySelector('[data-runtime-free]');
    const limitEl = box.querySelector('[data-runtime-limit]');
    const pctEl = box.querySelector('[data-runtime-pct]');
    const fillEl = box.querySelector('[data-runtime-bar-fill]');
    const barEl = box.querySelector('[data-runtime-progressbar]');
    const statusEl = box.querySelector('[data-runtime-status]');

    if (usedEl) usedEl.textContent = formatRuntimeDuration(usedMs);
    if (freeEl) freeEl.textContent = formatRuntimeDuration(freeMs);
    if (limitEl) limitEl.textContent = formatRuntimeDuration(limitMs);
    if (pctEl) {
      pctEl.textContent = `${usedPct.toFixed(2)}% ${usedLbl}`;
      pctEl.classList.toggle('is-warn', usedPct >= 75 && usedPct < 90);
      pctEl.classList.toggle('is-danger', usedPct >= 90);
    }
    if (fillEl) {
      const visualPct = usedPct > 0 ? Math.max(1.5, usedPct) : 0;
      fillEl.style.setProperty('--drive-pct', `${visualPct}%`);
      fillEl.classList.toggle('is-warn', usedPct >= 75 && usedPct < 90);
      fillEl.classList.toggle('is-danger', usedPct >= 90);
    }
    if (barEl) {
      barEl.setAttribute('aria-valuenow', String(Math.round(usedPct)));
    }
    if (statusEl) {
      statusEl.textContent = statusText;
      statusEl.dataset.loadedOnce = '1';
    }
  });
  return true;
}

async function refreshRuntimeQuota() {
  if (!isAttendanceAdminLoggedIn()) return;
  const boxes = getRuntimeQuotaBoxes();
  if (!boxes.length) return;
  const scriptUrl = getAttScriptUrl();
  if (!scriptUrl) {
    boxes.forEach((box) => {
      const statusEl = box.querySelector('[data-runtime-status]');
      if (statusEl) statusEl.textContent = 'Apps Script URL is not configured.';
    });
    return;
  }
  const btns = Array.from(document.querySelectorAll('[data-runtime-refresh-btn]'));
  btns.forEach((btn) => {
    btn.disabled = true;
    btn.classList.add('is-spinning');
  });
  boxes.forEach((box) => {
    const statusEl = box.querySelector('[data-runtime-status]');
    if (statusEl && !statusEl.dataset.loadedOnce) {
      statusEl.textContent = 'Checking today\'s Apps Script runtime...';
    }
  });
  try {
    const sep = scriptUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${scriptUrl}${sep}action=runtimequota`, { method: 'GET', cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && data.ok !== false && applyRuntimeQuotaSummary(data)) {
      return;
    }
    boxes.forEach((box) => {
      const statusEl = box.querySelector('[data-runtime-status]');
      if (statusEl) {
        statusEl.textContent = data?.code === 'UNKNOWN_ACTION'
          ? 'Push latest AppsScript.gs to GitHub (auto-sync) to enable live Runtime quota.'
          : (data?.message || 'Runtime quota unavailable from Apps Script.');
      }
    });
  } catch (err) {
    const msg = `Runtime quota check failed (${err?.message || 'network error'}).`;
    boxes.forEach((box) => {
      const statusEl = box.querySelector('[data-runtime-status]');
      if (statusEl) statusEl.textContent = msg;
    });
  } finally {
    btns.forEach((btn) => {
      btn.disabled = false;
      btn.classList.remove('is-spinning');
    });
  }
}

function switchSettingsTab(tabName) {
  const validTab =
    tabName === 'reports' ||
    tabName === 'email'
      ? tabName
      : null;
  ataState.settingsTab = validTab;

  const titleByTab = {
    reports: t('ata.settings.tabReports') || 'Reports',
    email: t('ata.settings.tabEmail') || 'Set Email'
  };

  if (ataEls.settingsMenuList) {
    const showMenu = !validTab;
    ataEls.settingsMenuList.classList.toggle('hidden', !showMenu);
    if (showMenu) {
      ataEls.settingsMenuList.classList.remove('ata-view-enter');
      void ataEls.settingsMenuList.offsetWidth;
      ataEls.settingsMenuList.classList.add('ata-view-enter');
    }
  }
  if (ataEls.menuBackBar) {
    ataEls.menuBackBar.classList.toggle('hidden', !validTab);
    if (validTab) {
      ataEls.menuBackBar.classList.remove('ata-view-enter');
      void ataEls.menuBackBar.offsetWidth;
      ataEls.menuBackBar.classList.add('ata-view-enter');
    }
  }
  if (ataEls.menuActiveTitle) {
    ataEls.menuActiveTitle.textContent = validTab ? titleByTab[validTab] || '' : '';
  }

  const tabMap = [
    ['reports', ataEls.tabReports, ataEls.panelReports],
    ['email', ataEls.tabEmail, ataEls.panelEmail]
  ];

  tabMap.forEach(([key, tabEl, panelEl]) => {
    const active = key === validTab;
    if (tabEl) {
      tabEl.classList.toggle('is-active', active);
    }
    if (panelEl) {
      panelEl.classList.toggle('hidden', !active);
      if (active) {
        panelEl.classList.remove('ata-view-enter');
        void panelEl.offsetWidth;
        panelEl.classList.add('ata-view-enter');
      }
    }
  });

  hideAtaBanner();
  if (validTab === 'email') {
    renderSetEmailSection();
    refreshMailQuota();
  }
}

/* ---------- Admin User Management & Admin Profile ---------- */

const ALLOWED_ATA_OFFICER_ZONES = ['Lima -3', 'Lima -4', 'Lima -5', 'Lima -6'];

function resolveAtaOfficerZone(rawZone) {
  const cleaned = String(rawZone || '').trim();
  if (!cleaned) return '';
  const norm = cleaned.toLowerCase().replace(/\s+/g, '');
  const matched = ALLOWED_ATA_OFFICER_ZONES.find(
    (z) => z.toLowerCase().replace(/\s+/g, '') === norm
  );
  return matched || '';
}

function normalizeAtaZoneKey(rawZone) {
  const zClean = String(rawZone || '').trim();
  if (!zClean || zClean === '--') return '';
  return zClean.toLowerCase().replace(/\s+/g, '');
}

function syncUserManageRoleFields(rawRole) {
  const normRole = normalizeStaffRole(rawRole);
  const isStaffAdmin = isPrivilegedStaffRole(normRole);
  if (ataEls.umCodeLabel) {
    ataEls.umCodeLabel.textContent = 'UID';
  }
  if (ataEls.umCode) {
    ataEls.umCode.inputMode = isStaffAdmin ? 'text' : 'numeric';
    ataEls.umCode.placeholder = normRole === 'developer' ? 'e.g. dev2 or Clock No.' : isStaffAdmin ? 'e.g. admin or Clock No.' : 'e.g. 98450';
    ataEls.umCode.classList.toggle('tools-input-locked', Boolean(ataEls.umCode.readOnly));
  }
  if (ataEls.umZoneField) {
    ataEls.umZoneField.classList.toggle('hidden', normRole === 'developer');
  }
  if (ataEls.umHomepageField) {
    ataEls.umHomepageField.classList.toggle('hidden', normRole !== 'admin');
  }
  if (ataEls.umPin) {
    ataEls.umPin.inputMode = isStaffAdmin ? 'text' : 'numeric';
    ataEls.umPin.maxLength = isStaffAdmin ? 50 : 12;
    if (!ataState.editingUserId) {
      ataEls.umPin.placeholder = isStaffAdmin ? 'Enter password (4–50 chars)' : 'Enter numeric PIN (4+ digits)';
    }
  }
  if (ataEls.umPinHint && !ataState.editingUserId) {
    ataEls.umPinHint.textContent = isStaffAdmin ? '(4–50 chars)' : '(4+ digits)';
  }
  if (ataEls.umRank && !ataState.editingUserId) {
    const curRank = String(ataEls.umRank.value || '').trim();
    const defaultRanks = new Set(['', 'Officer', 'Patrol Officer', 'Admin', 'HR Admin', 'Attendance Admin', 'Developer', 'Security Personnel']);
    if (defaultRanks.has(curRank)) {
      ataEls.umRank.value = getStaffRoleLabel(normRole);
    }
    ataEls.umRank.placeholder = `e.g. ${getStaffRoleLabel(normRole)}`;
  }
}

function mapLocalEntryToDirectoryItem(u) {
  const code = String(u.username || u.personnelCode || u.usernameKey || '').trim();
  const id = sanitizeKey(u.id || code);
  const role = normalizeStaffRole(u.role);
  const isDevRole = role === 'developer';
  return {
    id,
    personnelCode: code,
    fullName: String(u.displayName || u.fullName || code).trim(),
    designation: String(u.designation || getStaffRoleLabel(role)).trim(),
    dutyPost: isDevRole ? '' : resolveAtaOfficerZone(u.dutyPost),
    branchUnit: 'Cumilla',
    phone: String(u.phone || '').trim(),
    pinHash: u.pinHash || '',
    loginCode: u.loginCode || '',
    role,
    homepage: normalizeAdminHomepage(u.homepage),
    createdAt: u.createdAt || '',
    updatedAt: u.updatedAt || ''
  };
}

function syncDirectoryItemToLocal(item) {
  const users = loadUsersDirectory();
  const usernameKey = normalizeUsernameKey(item.personnelCode || item.id);
  if (!usernameKey) return;
  const canonicalId = sanitizeKey(item.id || item.personnelCode);
  const matchingIndexes = [];
  users.forEach((u, i) => {
    if (
      u &&
      (normalizeUsernameKey(u.usernameKey || u.username) === usernameKey ||
        (canonicalId && sanitizeKey(u.id || u.username) === canonicalId))
    ) {
      matchingIndexes.push(i);
    }
  });
  const prev = matchingIndexes.length > 0 ? users[matchingIndexes[0]] : {};
  const role = normalizeStaffRole(item.role);
  const isDevRole = role === 'developer';
  const next = {
    ...prev,
    id: canonicalId,
    usernameKey,
    username: item.personnelCode,
    displayName: item.fullName,
    designation: item.designation || prev.designation || getStaffRoleLabel(role),
    dutyPost: isDevRole ? '' : resolveAtaOfficerZone(item.dutyPost !== undefined ? item.dutyPost : prev.dutyPost),
    branchUnit: 'Cumilla',
    phone: item.phone ?? prev.phone ?? '',
    role,
    homepage: item.homepage !== undefined ? normalizeAdminHomepage(item.homepage) : normalizeAdminHomepage(prev.homepage),
    pinHash: item.pinHash || prev.pinHash || '',
    loginCode: item.loginCode || prev.loginCode || '',
    createdAt: item.createdAt || prev.createdAt || new Date().toISOString(),
    updatedAt: item.updatedAt || new Date().toISOString()
  };
  const deduped = users.filter((_, i) => !matchingIndexes.includes(i));
  deduped.push(next);
  saveUsersDirectory(deduped);
}

function applySyncedAdminSelfProfile(cloud) {
  if (!cloud || !cloud.personnelCode || !ataState.activeUser) return;
  const cloudKey = normalizeUsernameKey(cloud.personnelCode || cloud.id);
  if (cloudKey !== ataState.activeUser.usernameKey) return;

  const syncedRole = normalizeStaffRole(cloud.role || ataState.activeUser.role);
  const syncedHomepage = normalizeAdminHomepage(cloud.homepage ?? ataState.activeUser.homepage);
  const syncedZone = syncedRole === 'developer' ? '' : resolveAtaOfficerZone(cloud.dutyPost);
  const syncedData = {
    code: cloud.personnelCode,
    name: cloud.fullName || ataState.activeUser.displayName || cloud.personnelCode,
    role: syncedRole,
    roleLabel: getStaffRoleLabel(syncedRole),
    rank: cloud.designation || getStaffRoleLabel(syncedRole),
    post: syncedZone,
    unit: 'Cumilla',
    phone: cloud.phone || '',
    homepage: syncedHomepage
  };

  const syncedId = sanitizeKey(cloud.id || ataState.activeUser.id || cloud.personnelCode);
  if (
    ataState.activeUser.id !== syncedId ||
    ataState.activeUser.displayName !== syncedData.name ||
    ataState.activeUser.username !== syncedData.code ||
    ataState.activeUser.role !== syncedRole ||
    ataState.activeUser.homepage !== syncedHomepage
  ) {
    ataState.activeUser = {
      ...ataState.activeUser,
      id: syncedId,
      username: syncedData.code,
      displayName: syncedData.name,
      role: syncedRole,
      homepage: syncedHomepage
    };
    savePersistentSession(STORAGE_ATA_ACTIVE_USER_KEY, ataState.activeUser);
  }

  syncDirectoryItemToLocal({
    id: cloud.id || sanitizeKey(cloud.personnelCode),
    personnelCode: cloud.personnelCode,
    fullName: syncedData.name,
    designation: syncedData.rank,
    dutyPost: syncedZone,
    branchUnit: 'Cumilla',
    phone: syncedData.phone,
    pinHash: cloud.pinHash || '',
    loginCode: cloud.loginCode || '',
    role: syncedRole,
    homepage: syncedHomepage,
    createdAt: cloud.createdAt || '',
    updatedAt: cloud.updatedAt || ''
  });

  const modalEl = document.getElementById('tools-profile-modal');
  const isEditingModal = Boolean(modalEl && !modalEl.classList.contains('hidden'));
  if (!isEditingModal) {
    applyAdminFieldsToTarget(getToolsAdminProfileFields(), syncedData);
  }
  renderAdminAuthGate();
  try {
    window.dispatchEvent(new CustomEvent('g4s:admin-profile-synced', { detail: { admin: syncedData } }));
  } catch (_) {
    // Ignore dispatch error
  }
}

function reconcileCloudUsersDirectory(cloudUsers) {
  const prevLocal = loadUsersDirectory();
  const prevByKey = new Map();
  prevLocal.forEach((u) => {
    const mapped = mapLocalEntryToDirectoryItem(u);
    const key = normalizeUsernameKey(mapped.personnelCode || mapped.id);
    if (key) prevByKey.set(key, mapped);
  });

  const canonicalByKey = new Map();
  if (Array.isArray(cloudUsers)) {
    cloudUsers.forEach((cu) => {
      const id = sanitizeKey(cu.id || cu.personnelCode);
      const code = String(cu.personnelCode || id).trim();
      const key = normalizeUsernameKey(code || id);
      if (!key) return;
      const prev = prevByKey.get(key) || {};
      const role = normalizeStaffRole(cu.role);
      const isDevRole = role === 'developer';
      canonicalByKey.set(key, {
        ...prev,
        ...cu,
        id,
        personnelCode: code,
        fullName: String(cu.fullName || prev.fullName || code).trim(),
        designation: String(cu.designation || prev.designation || getStaffRoleLabel(role)).trim(),
        dutyPost: isDevRole ? '' : resolveAtaOfficerZone(cu.dutyPost !== undefined ? cu.dutyPost : prev.dutyPost),
        branchUnit: 'Cumilla',
        phone: String(cu.phone ?? prev.phone ?? '').trim(),
        role,
        homepage: normalizeAdminHomepage(cu.homepage !== undefined ? cu.homepage : prev.homepage),
        pinHash: cu.pinHash || prev.pinHash || '',
        loginCode: cu.loginCode || prev.loginCode || '',
        createdAt: cu.createdAt || prev.createdAt || '',
        updatedAt: cu.updatedAt || prev.updatedAt || ''
      });
    });

    // Preserve primary developer, primary admin & currently signed-in account if not yet present in cloud results
    if (!canonicalByKey.has('developer')) {
      const localDev = prevByKey.get('developer') || mapLocalEntryToDirectoryItem(DEFAULT_FIRST_DEVELOPER);
      canonicalByKey.set('developer', localDev);
    }
    if (!canonicalByKey.has('admin')) {
      const localAdmin = prevByKey.get('admin') || mapLocalEntryToDirectoryItem(DEFAULT_FIRST_ADMIN);
      canonicalByKey.set('admin', localAdmin);
    }
    const activeKey = ataState.activeUser?.usernameKey || '';
    if (activeKey && !canonicalByKey.has(activeKey)) {
      const localSelf = prevByKey.get(activeKey);
      if (localSelf) {
        canonicalByKey.set(activeKey, localSelf);
      }
    }

    // Replace local directory strictly with canonical Firestore entries
    const nextLocal = Array.from(canonicalByKey.values()).map((item) => ({
      id: item.id,
      usernameKey: normalizeUsernameKey(item.personnelCode || item.id),
      username: item.personnelCode,
      displayName: item.fullName,
      designation: item.designation,
      dutyPost: item.dutyPost,
      branchUnit: 'Cumilla',
      phone: item.phone,
      role: item.role,
      homepage: normalizeAdminHomepage(item.homepage),
      pinHash: item.pinHash,
      loginCode: item.loginCode,
      createdAt: item.createdAt || new Date().toISOString(),
      updatedAt: item.updatedAt || ''
    }));
    saveUsersDirectory(nextLocal);
  } else {
    prevByKey.forEach((v, k) => canonicalByKey.set(k, v));
  }

  const roleWeight = { developer: 0, admin: 1, officer: 2, security: 3 };
  ataState.usersDirectory = Array.from(canonicalByKey.values()).sort((a, b) => {
    if (a.id === 'developer') return -1;
    if (b.id === 'developer') return 1;
    if (a.id === 'admin' && b.role !== 'developer') return -1;
    if (b.id === 'admin' && a.role !== 'developer') return 1;
    const rwA = roleWeight[normalizeStaffRole(a.role)] ?? 2;
    const rwB = roleWeight[normalizeStaffRole(b.role)] ?? 2;
    if (rwA !== rwB) return rwA - rwB;
    return String(a.fullName || a.personnelCode).localeCompare(String(b.fullName || b.personnelCode));
  });
  ataState.usersLoading = false;
  renderUsersDirectoryList();
  renderOnDutyList();
  populateFilterOptions();

  if (ataState.activeUser?.usernameKey) {
    const selfItem = canonicalByKey.get(ataState.activeUser.usernameKey);
    if (selfItem) {
      applySyncedAdminSelfProfile(selfItem);
    }
  }

  try {
    window.dispatchEvent(
      new CustomEvent('g4s:users-directory-updated', { detail: { users: ataState.usersDirectory } })
    );
  } catch (_) {
    // Ignore dispatch error
  }
}

let adminUsersDirUnsubscribe = null;
let adminSelfProfileUnsubscribe = null;
let adminSelfProfileUnsubId = '';

function stopAdminRealtimeSync() {
  if (typeof adminUsersDirUnsubscribe === 'function') {
    try {
      adminUsersDirUnsubscribe();
    } catch (_) {
      // Ignore cleanup error
    }
  }
  adminUsersDirUnsubscribe = null;
  if (typeof adminSelfProfileUnsubscribe === 'function') {
    try {
      adminSelfProfileUnsubscribe();
    } catch (_) {
      // Ignore cleanup error
    }
  }
  adminSelfProfileUnsubscribe = null;
  adminSelfProfileUnsubId = '';
}

function startAdminRealtimeSync() {
  if (!isAttendanceAdminLoggedIn()) {
    stopAdminRealtimeSync();
    return;
  }
  if (!adminUsersDirUnsubscribe) {
    adminUsersDirUnsubscribe = subscribeToUsersDirectoryInFirestore((cloudUsers) => {
      if (!isAttendanceAdminLoggedIn()) {
        stopAdminRealtimeSync();
        return;
      }
      reconcileCloudUsersDirectory(cloudUsers);
    });
  }
  const activeId = sanitizeKey(ataState.activeUser?.id || ataState.activeUser?.username || ataState.activeUser?.usernameKey || '');
  if (activeId && (!adminSelfProfileUnsubscribe || adminSelfProfileUnsubId !== activeId)) {
    if (typeof adminSelfProfileUnsubscribe === 'function') {
      try {
        adminSelfProfileUnsubscribe();
      } catch (_) {
        // Ignore cleanup error
      }
    }
    adminSelfProfileUnsubId = activeId;
    adminSelfProfileUnsubscribe = subscribeToUserProfileInFirestore(activeId, (cloud) => {
      if (!isAttendanceAdminLoggedIn()) {
        stopAdminRealtimeSync();
        return;
      }
      if (cloud && cloud.personnelCode) {
        applySyncedAdminSelfProfile(cloud);
      }
    });
  }
}

async function loadAndRenderUsersDirectory() {
  ataState.usersLoading = true;
  if (ataEls.umRefreshBtn) {
    ataEls.umRefreshBtn.classList.add('is-spinning');
    ataEls.umRefreshBtn.disabled = true;
  }
  renderUsersDirectoryList();

  try {
    const cloudUsers = await listUsersFromFirestore();
    if (Array.isArray(cloudUsers) && cloudUsers.length > 0) {
      reconcileCloudUsersDirectory(cloudUsers);
      return;
    }
  } catch (_) {
    // Keep local merged users if offline
  } finally {
    if (ataEls.umRefreshBtn) {
      ataEls.umRefreshBtn.classList.remove('is-spinning');
      ataEls.umRefreshBtn.disabled = false;
    }
  }

  reconcileCloudUsersDirectory(null);
}

function getUserInitials(name, code) {
  const clean = String(name || code || 'U').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] || ''}${words[words.length - 1][0] || ''}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function syncUserRoleTabsUi() {
  const allCount = ataState.usersDirectory.length;
  const devCount = ataState.usersDirectory.filter((u) => normalizeStaffRole(u.role) === 'developer').length;
  const adminCount = ataState.usersDirectory.filter((u) => normalizeStaffRole(u.role) === 'admin').length;
  const securityCount = ataState.usersDirectory.filter((u) => normalizeStaffRole(u.role) === 'security').length;
  const officerCount = ataState.usersDirectory.filter((u) => normalizeStaffRole(u.role) === 'officer').length;

  if (ataEls.umCountAll) ataEls.umCountAll.textContent = String(allCount);
  if (ataEls.umCountDevelopers) ataEls.umCountDevelopers.textContent = String(devCount);
  if (ataEls.umCountOfficers) ataEls.umCountOfficers.textContent = String(officerCount);
  if (ataEls.umCountAdmins) ataEls.umCountAdmins.textContent = String(adminCount);
  if (ataEls.umCountSecurity) ataEls.umCountSecurity.textContent = String(securityCount);

  if (ataEls.umRoleTabs) {
    ataEls.umRoleTabs.querySelectorAll('[data-um-role-filter]').forEach((tab) => {
      const active = tab.dataset.umRoleFilter === (ataState.userRoleFilter || 'all');
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }
}

function renderUsersDirectoryList() {
  if (!ataEls.umList) return;
  ataEls.umList.replaceChildren();
  syncUserRoleTabsUi();

  if (ataState.usersLoading && ataState.usersDirectory.length === 0) {
    const loading = document.createElement('div');
    loading.className = 'ata-um-empty';
    loading.textContent = 'Loading users from server...';
    ataEls.umList.appendChild(loading);
    return;
  }

  const roleFilter = ataState.userRoleFilter || 'all';
  const q = String(ataState.userSearch || '').trim().toLowerCase();
  if (ataEls.umSearchClear) {
    ataEls.umSearchClear.classList.toggle('hidden', !q);
  }

  const filtered = ataState.usersDirectory.filter((u) => {
    const role = normalizeStaffRole(u.role);
    if (roleFilter === 'developer' && role !== 'developer') return false;
    if (roleFilter === 'admin' && role !== 'admin') return false;
    if (roleFilter === 'officer' && role !== 'officer') return false;
    if (roleFilter === 'security' && role !== 'security') return false;
    if (!q) return true;
    const hay = `${u.personnelCode} ${u.fullName} ${u.dutyPost || ''} ${u.designation || ''} ${u.branchUnit || ''} ${u.phone || ''} ${u.role}`.toLowerCase();
    return hay.includes(q);
  });

  if (ataEls.umCountBadge) {
    const total = ataState.usersDirectory.length;
    ataEls.umCountBadge.textContent = `${filtered.length} / ${total} Users`;
  }

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'ata-um-empty';
    const emptyIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    emptyIcon.setAttribute('viewBox', '0 0 24 24');
    emptyIcon.setAttribute('fill', 'none');
    emptyIcon.setAttribute('stroke', 'currentColor');
    emptyIcon.setAttribute('stroke-width', '1.8');
    emptyIcon.setAttribute('aria-hidden', 'true');
    emptyIcon.innerHTML =
      '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path>';
    const emptyText = document.createElement('p');
    if (q) {
      emptyText.textContent = `No users matching "${ataState.userSearch}".`;
    } else if (roleFilter === 'developer') {
      emptyText.textContent = 'No developers found. Tap "Add User" to add a Developer.';
    } else if (roleFilter === 'admin') {
      emptyText.textContent = 'No admins found. Tap "Add User" to add an Admin.';
    } else if (roleFilter === 'officer') {
      emptyText.textContent = 'No officers yet. Tap "Add User" to create one.';
    } else if (roleFilter === 'security') {
      emptyText.textContent = 'No security personnel yet. Tap "Add User" to add one.';
    } else {
      emptyText.textContent = 'No users added yet. Tap "Add User" to create an account.';
    }
    empty.append(emptyIcon, emptyText);
    ataEls.umList.appendChild(empty);
    return;
  }

  const activeKey = ataState.activeUser?.usernameKey || '';

  const buildFieldRow = (label, valueNode, opts = {}) => {
    const row = document.createElement('div');
    row.className = 'ata-um-nexus-row';
    const keyEl = document.createElement('span');
    keyEl.className = `ata-um-nexus-key${opts.accentKey ? ' is-accent' : ''}`;
    keyEl.textContent = label;
    const valEl = document.createElement('span');
    valEl.className = `ata-um-nexus-val${opts.accentVal ? ' is-accent' : ''}`;
    valEl.append(': ', valueNode);
    row.append(keyEl, valEl);
    return row;
  };

  filtered.forEach((user) => {
    const role = normalizeStaffRole(user.role);
    const isDev = role === 'developer';
    const isAdmin = role === 'admin';
    const isStaffAdmin = isPrivilegedStaffRole(role);
    const roleClass = isDev ? 'is-developer' : isAdmin ? 'is-admin' : role === 'security' ? 'is-security' : 'is-officer';
    const baseRoleLabel = getStaffRoleLabel(role);
    const isSelf = normalizeUsernameKey(user.personnelCode) === activeKey;
    const isProtected = user.id === 'admin' || user.id === 'developer' || isSelf;

    const card = document.createElement('div');
    card.className = `ata-um-item ${roleClass}${isSelf ? ' is-self-row' : ''}`;
    card.setAttribute('role', 'listitem');

    // Header strip matching BRIMP Staff Management nexus-header
    const header = document.createElement('div');
    header.className = 'ata-um-nexus-header';

    const headerLabel = document.createElement('span');
    headerLabel.className = `ata-um-nexus-header-label ${roleClass}`;
    headerLabel.textContent = user.designation || baseRoleLabel;
    header.appendChild(headerLabel);

    const headerRole = document.createElement('span');
    headerRole.className = 'ata-um-nexus-header-val';
    headerRole.textContent = isSelf ? `${baseRoleLabel} · You` : baseRoleLabel;
    header.appendChild(headerRole);

    card.appendChild(header);

    // Body rows matching BRIMP Staff Management field: value
    const body = document.createElement('div');
    body.className = 'ata-um-nexus-body';

    body.appendChild(buildFieldRow('Name', document.createTextNode(user.fullName || user.personnelCode)));

    const uidSpan = document.createElement('span');
    uidSpan.className = `ata-um-uid-val ${roleClass}`;
    uidSpan.textContent = user.personnelCode || user.id;
    body.appendChild(buildFieldRow('UID', uidSpan));

    body.appendChild(buildFieldRow('Designation', document.createTextNode(user.designation || baseRoleLabel)));

    const rawPhone = String(user.phone || '').trim();
    const cleanPhone = rawPhone.replace(/[^\d+]/g, '');
    if (cleanPhone.length >= 6) {
      const telLink = document.createElement('a');
      telLink.href = `tel:${cleanPhone}`;
      telLink.className = 'ata-um-nexus-link';
      telLink.textContent = rawPhone;
      body.appendChild(buildFieldRow('Phone', telLink));
    } else {
      body.appendChild(buildFieldRow('Phone', document.createTextNode(rawPhone || 'N/A')));
    }

    if (!isDev) {
      const zoneText = resolveAtaOfficerZone(user.dutyPost);
      if (zoneText) {
        body.appendChild(buildFieldRow('Zone', document.createTextNode(zoneText)));
      }
    }

    if (isAdmin) {
      body.appendChild(buildFieldRow('Default Homepage', document.createTextNode(getAdminHomepageLabel(user.homepage))));
    }

    body.appendChild(buildFieldRow('Branch', document.createTextNode('Cumilla')));

    if (isDeveloperLoggedIn()) {
      const savedCode = String(user.loginCode || '').trim();
      const pinLabel = isStaffAdmin ? 'Password' : 'PIN';
      const isRevealed = ataState.revealedPinUserIds.has(user.id);
      const pinWrap = document.createElement('span');
      pinWrap.className = 'ata-um-pin-wrap';

      const pinVal = document.createElement('span');
      pinVal.className = `ata-um-pin-val${savedCode ? '' : ' is-missing'}${isRevealed && savedCode ? ' is-revealed' : ''}`;
      if (!savedCode) {
        pinVal.textContent = 'Not saved';
      } else if (isRevealed) {
        pinVal.textContent = savedCode;
      } else {
        pinVal.textContent = '•'.repeat(Math.min(Math.max(savedCode.length, 4), 10));
      }
      pinWrap.appendChild(pinVal);

      if (savedCode) {
        const eyeBtn = document.createElement('button');
        eyeBtn.type = 'button';
        eyeBtn.className = `ata-um-pin-eye-btn${isRevealed ? ' is-revealed' : ''}`;
        eyeBtn.setAttribute('aria-pressed', isRevealed ? 'true' : 'false');
        eyeBtn.setAttribute('aria-label', isRevealed ? `Hide ${pinLabel}` : `Show ${pinLabel}`);
        eyeBtn.setAttribute('title', isRevealed ? `Hide ${pinLabel}` : `Show ${pinLabel}`);
        eyeBtn.innerHTML = isRevealed
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"></path><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
        eyeBtn.addEventListener('click', () => {
          if (ataState.revealedPinUserIds.has(user.id)) {
            ataState.revealedPinUserIds.delete(user.id);
          } else {
            ataState.revealedPinUserIds.add(user.id);
          }
          renderUsersDirectoryList();
        });
        pinWrap.appendChild(eyeBtn);
      }

      body.appendChild(buildFieldRow(pinLabel, pinWrap));
    }

    card.appendChild(body);

    // Footer bar matching BRIMP Staff Management nexus-footer
    const footer = document.createElement('div');
    const isConfirming = !isProtected && ataState.confirmDeleteUserId === user.id;
    footer.className = 'ata-um-nexus-footer';

    if (isConfirming) {
      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'ata-um-footer-btn is-confirm-delete';
      confirmBtn.textContent = 'Confirm Delete';
      confirmBtn.addEventListener('click', () => handleDeleteUser(user));

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ata-um-footer-btn is-cancel';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => {
        ataState.confirmDeleteUserId = '';
        renderUsersDirectoryList();
      });
      footer.append(confirmBtn, cancelBtn);
    } else {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'ata-um-footer-btn is-edit';
      editBtn.setAttribute('aria-label', `Edit ${user.fullName || user.personnelCode}`);
      editBtn.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5Z"></path></svg><span>Edit</span>';
      editBtn.addEventListener('click', () => startEditingUser(user));
      footer.appendChild(editBtn);

      if (!isProtected) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'ata-um-footer-btn is-delete';
        delBtn.setAttribute('aria-label', `Delete ${user.fullName || user.personnelCode}`);
        delBtn.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg><span>Delete</span>';
        delBtn.addEventListener('click', () => {
          ataState.confirmDeleteUserId = user.id;
          renderUsersDirectoryList();
        });
        footer.appendChild(delBtn);
      }
    }

    card.appendChild(footer);
    ataEls.umList.appendChild(card);
  });
}

function showUmFormAlert(message) {
  if (!ataEls.umFormAlert) {
    if (message) showAtaBanner(message, true);
    return;
  }
  if (!message) {
    ataEls.umFormAlert.textContent = '';
    ataEls.umFormAlert.classList.add('hidden');
    return;
  }
  ataEls.umFormAlert.textContent = message;
  ataEls.umFormAlert.classList.remove('hidden');
}

function setUmPinVisible(visible) {
  if (!ataEls.umPin) return;
  ataEls.umPin.type = visible ? 'text' : 'password';
  if (ataEls.umPinToggle) {
    ataEls.umPinToggle.classList.toggle('is-revealed', visible);
    ataEls.umPinToggle.setAttribute('aria-pressed', visible ? 'true' : 'false');
    ataEls.umPinToggle.setAttribute('aria-label', visible ? 'Hide PIN' : 'Show PIN');
    ataEls.umPinToggle.setAttribute('title', visible ? 'Hide PIN' : 'Show PIN');
  }
}

function syncUmCurrentPinRow(user = null) {
  const row = ataEls.umCurrentPinRow;
  if (!row) return;
  if (!user || !isDeveloperLoggedIn()) {
    ataState.editingCurrentPin = '';
    ataState.editingCurrentPinVisible = false;
    row.classList.add('hidden');
    if (ataEls.umCurrentPinVal) ataEls.umCurrentPinVal.textContent = '--';
    return;
  }
  const savedCode = String(user.loginCode || '').trim();
  const isStaffAdmin = isPrivilegedStaffRole(user.role);
  const label = isStaffAdmin ? 'Current Password' : 'Current PIN';
  ataState.editingCurrentPin = savedCode;
  if (ataEls.umCurrentPinLbl) ataEls.umCurrentPinLbl.textContent = `${label}:`;
  if (ataEls.umCurrentPinVal) {
    if (!savedCode) {
      ataEls.umCurrentPinVal.textContent = 'Not saved (enter new above to save)';
      ataEls.umCurrentPinVal.classList.add('is-missing');
    } else {
      ataEls.umCurrentPinVal.classList.remove('is-missing');
      ataEls.umCurrentPinVal.textContent = ataState.editingCurrentPinVisible
        ? savedCode
        : '•'.repeat(Math.min(Math.max(savedCode.length, 4), 10));
    }
  }
  if (ataEls.umCurrentPinToggle) {
    ataEls.umCurrentPinToggle.classList.toggle('hidden', !savedCode);
    ataEls.umCurrentPinToggle.textContent = ataState.editingCurrentPinVisible ? 'Hide' : 'Show';
    ataEls.umCurrentPinToggle.setAttribute('aria-pressed', ataState.editingCurrentPinVisible ? 'true' : 'false');
  }
  row.classList.remove('hidden');
}

function syncUmModalViewport() {
  const modalEl = ataEls.umModal;
  if (!modalEl) return;
  if (modalEl.classList.contains('hidden')) {
    modalEl.style.top = '';
    modalEl.style.bottom = '';
    modalEl.style.height = '';
    modalEl.style.maxHeight = '';
    modalEl.classList.remove('is-keyboard-open');
    return;
  }
  const vv = window.visualViewport;
  if (vv) {
    const kbOpen = window.innerHeight - vv.height > 120;
    modalEl.classList.toggle('is-keyboard-open', kbOpen);
    modalEl.style.top = `${Math.max(0, Math.round(vv.offsetTop))}px`;
    modalEl.style.bottom = 'auto';
    modalEl.style.height = `${Math.round(vv.height)}px`;
    modalEl.style.maxHeight = `${Math.round(vv.height)}px`;
  } else {
    modalEl.classList.remove('is-keyboard-open');
    modalEl.style.top = '';
    modalEl.style.bottom = '';
    modalEl.style.height = '';
    modalEl.style.maxHeight = '';
  }
}

function closeUserManageModal() {
  if (ataEls.umModal) {
    if (ataEls.umModal.contains(document.activeElement) && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    ataEls.umModal.classList.add('hidden');
  }
  document.body.classList.remove('ata-um-modal-open');
  syncUmModalViewport();
  showUmFormAlert('');
  setUmPinVisible(false);
}

function resetUserManageForm() {
  ataState.editingUserId = '';
  ataState.confirmDeleteUserId = '';
  showUmFormAlert('');
  setUmPinVisible(false);
  if (ataEls.umEditId) ataEls.umEditId.value = '';
  if (ataEls.umCode) {
    ataEls.umCode.value = '';
    ataEls.umCode.readOnly = false;
    ataEls.umCode.classList.remove('tools-input-locked');
  }
  if (ataEls.umName) ataEls.umName.value = '';
  if (ataEls.umRole) {
    const defaultRole = ataState.userRoleFilter === 'developer'
      ? 'developer'
      : ataState.userRoleFilter === 'admin'
        ? 'admin'
        : ataState.userRoleFilter === 'security'
          ? 'security'
          : 'officer';
    ataEls.umRole.value = defaultRole;
    ataEls.umRole.disabled = false;
  }
  const activeFormRole = normalizeStaffRole(ataEls.umRole?.value);
  if (ataEls.umPin) ataEls.umPin.value = '';
  syncUmCurrentPinRow(null);
  if (ataEls.umRank) ataEls.umRank.value = getStaffRoleLabel(activeFormRole);
  if (ataEls.umPost) ataEls.umPost.value = '';
  if (ataEls.umHomepage) ataEls.umHomepage.value = 'attendance';
  if (ataEls.umUnit) ataEls.umUnit.value = 'Cumilla';
  if (ataEls.umPhone) ataEls.umPhone.value = '';
  if (ataEls.umFormTitle) ataEls.umFormTitle.textContent = 'Add User';
  if (ataEls.umFormSub) ataEls.umFormSub.textContent = 'Create an Officer, Admin, Developer, or Security Personnel synced with Firebase.';
  if (ataEls.umSubmitLbl) ataEls.umSubmitLbl.textContent = 'Add User';
  setUmUidNote('', 'Enter Clock No. and tap Lookup to auto-fill from GuardsMaster, or type a username manually.');
  syncUserManageRoleFields(activeFormRole);
  closeUserManageModal();
}

const UM_DEFAULT_UID_HINT = 'Enter Clock No. and tap Lookup to auto-fill from GuardsMaster, or type a username manually.';

function setUmUidNote(type, text) {
  if (!ataEls.umUidNote) return;
  ataEls.umUidNote.textContent = text || UM_DEFAULT_UID_HINT;
  ataEls.umUidNote.classList.remove('is-ok', 'is-error', 'is-loading');
  if (type === 'ok') ataEls.umUidNote.classList.add('is-ok');
  else if (type === 'error') ataEls.umUidNote.classList.add('is-error');
  else if (type === 'loading') ataEls.umUidNote.classList.add('is-loading');
}

async function lookupUmGuardsMasterByUid() {
  const rawUid = String(ataEls.umCode?.value || '').trim();
  if (!rawUid) {
    setUmUidNote('error', 'Enter a UID (Clock No.) first.');
    if (ataEls.umCode && !ataEls.umCode.readOnly) ataEls.umCode.focus();
    return;
  }
  const getUrlFn = ataState.portalRef?.getConfiguredUrl;
  const apiUrl = typeof getUrlFn === 'function' ? String(getUrlFn() || '').trim() : '';
  if (!apiUrl) {
    setUmUidNote('error', 'GuardsMaster connection URL is not configured.');
    return;
  }

  if (ataEls.umUidLookupBtn) ataEls.umUidLookupBtn.disabled = true;
  if (ataEls.umUidLookupLbl) ataEls.umUidLookupLbl.textContent = 'Checking...';
  setUmUidNote('loading', 'Checking GuardsMaster...');

  try {
    const sep = apiUrl.includes('?') ? '&' : '?';
    const res = await fetch(
      `${apiUrl}${sep}action=guardinfo&clock=${encodeURIComponent(rawUid)}&_ts=${Date.now()}`,
      { method: 'GET', cache: 'no-store' }
    );
    const data = await res.json();
    if (!data || !data.ok || !data.found) {
      setUmUidNote(
        'error',
        data?.message || 'No GuardsMaster record found for this UID — enter details manually.'
      );
      return;
    }

    const rawMap = data.rawMap && typeof data.rawMap === 'object' ? data.rawMap : {};
    const fields = Array.isArray(data.fields) ? data.fields : [];
    const pick = (keys) => {
      for (const k of keys) {
        for (const [rk, rv] of Object.entries(rawMap)) {
          if (rk.trim().toLowerCase() === k && String(rv ?? '').trim()) {
            return String(rv).trim();
          }
        }
        const hit = fields.find(
          (f) => String(f?.key || '').trim().toLowerCase() === k && String(f?.value ?? '').trim()
        );
        if (hit) return String(hit.value).trim();
      }
      return '';
    };
    const pickByTest = (tester) => {
      for (const [k, v] of Object.entries(rawMap)) {
        const s = String(v ?? '').trim();
        if (s && tester(k.toLowerCase())) return s;
      }
      for (const f of fields) {
        const k = String(f?.key || '').toLowerCase();
        const s = String(f?.value ?? '').trim();
        if (s && tester(k)) return s;
      }
      return '';
    };

    const pfRec = data.pfLookup?.record;
    const foundClock = String(data.clock || pick(['clock number', 'clock no', 'clock']) || rawUid).trim();
    const foundName =
      pick(['employee name', 'guard name', 'name', '[user input] name']) ||
      String(pfRec?.name ?? '').trim() ||
      pickByTest(
        (k) =>
          k.includes('name') &&
          !k.includes('father') &&
          !k.includes('mother') &&
          !k.includes('bank') &&
          !k.includes('site') &&
          !k.includes('branch') &&
          !k.includes('client')
      );
    const foundDesig =
      pick(['designation / rank', 'designation', 'rank', 'post', '[user input] rank']) ||
      String(pfRec?.rank ?? '').trim() ||
      pickByTest((k) => k.includes('designation') || k.includes('rank'));
    const foundPhone =
      pick(['mobile no', 'mobile', 'phone', 'phone no', 'contact no', 'contact', '[user input] mobile']) ||
      pickByTest((k) => k.includes('mobile') || k.includes('phone') || k.includes('contact'));
    const foundZoneRaw =
      pick(['zone', 'patrol zone', 'duty post', 'sector']) ||
      pickByTest((k) => k.includes('zone'));

    let filledCount = 0;
    if (ataEls.umCode && !ataEls.umCode.readOnly && foundClock) {
      ataEls.umCode.value = foundClock;
    }
    if (ataEls.umName && foundName) {
      ataEls.umName.value = foundName.toUpperCase();
      filledCount += 1;
    }
    if (ataEls.umRank && foundDesig) {
      ataEls.umRank.value = foundDesig;
      filledCount += 1;
    }
    if (ataEls.umPhone && foundPhone) {
      ataEls.umPhone.value = foundPhone;
      filledCount += 1;
    }
    if (ataEls.umUnit) {
      ataEls.umUnit.value = 'Cumilla';
    }
    const activeRole = normalizeStaffRole(ataEls.umRole?.value);
    if (activeRole !== 'developer' && ataEls.umPost && foundZoneRaw) {
      const zKey = normalizeAtaZoneKey(foundZoneRaw);
      const matchOpt = Array.from(ataEls.umPost.options || []).find(
        (opt) => normalizeAtaZoneKey(opt.value) === zKey
      );
      if (matchOpt) {
        ataEls.umPost.value = matchOpt.value;
        filledCount += 1;
      }
    }

    const srcLabel = data.source ? String(data.source) : 'GuardsMaster';
    setUmUidNote(
      'ok',
      filledCount > 0
        ? `Loaded ${filledCount} field${filledCount > 1 ? 's' : ''} from ${srcLabel}.`
        : `Matched UID in ${srcLabel}.`
    );
  } catch (_) {
    setUmUidNote('error', 'Network error while checking GuardsMaster.');
  } finally {
    if (ataEls.umUidLookupBtn) ataEls.umUidLookupBtn.disabled = false;
    if (ataEls.umUidLookupLbl) ataEls.umUidLookupLbl.textContent = 'Lookup';
  }
}

function revealUserManageForm({ focusTarget } = {}) {
  if (!ataEls.umModal) return;
  showUmFormAlert('');
  ataEls.umModal.classList.remove('hidden');
  document.body.classList.add('ata-um-modal-open');
  const bodyEl = ataEls.umModal.querySelector('.tools-modal-body');
  if (bodyEl) bodyEl.scrollTop = 0;
  syncUmModalViewport();
  const isMobileTouch =
    window.innerWidth <= 600 &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  if (focusTarget && !isMobileTouch) {
    setTimeout(() => {
      try {
        focusTarget.focus({ preventScroll: true });
      } catch (_) {
        focusTarget.focus();
      }
    }, 90);
  }
}

function openAddUserForm() {
  if (!isDeveloperLoggedIn()) return;
  hideAtaBanner();
  resetUserManageForm();
  revealUserManageForm({ focusTarget: ataEls.umCode });
}

function startEditingUser(user) {
  if (!user || !isDeveloperLoggedIn()) return;
  hideAtaBanner();
  showUmFormAlert('');
  setUmPinVisible(false);
  const editRole = normalizeStaffRole(user.role);
  const isStaffAdmin = isPrivilegedStaffRole(editRole);
  ataState.editingUserId = user.id;
  ataState.confirmDeleteUserId = '';
  if (ataEls.umEditId) ataEls.umEditId.value = user.id;
  if (ataEls.umCode) {
    ataEls.umCode.value = user.personnelCode || '';
    ataEls.umCode.readOnly = true;
    ataEls.umCode.classList.add('tools-input-locked');
  }
  if (ataEls.umName) ataEls.umName.value = user.fullName || '';
  if (ataEls.umRole) {
    ataEls.umRole.value = editRole;
    ataEls.umRole.disabled = user.id === 'admin' || user.id === 'developer';
  }
  syncUserManageRoleFields(editRole);
  if (ataEls.umPin) {
    ataEls.umPin.value = '';
    ataEls.umPin.placeholder = isStaffAdmin ? 'Leave blank to keep current password' : 'Leave blank to keep current PIN';
  }
  if (ataEls.umPinHint) ataEls.umPinHint.textContent = '(leave blank to keep current)';
  ataState.editingCurrentPinVisible = false;
  syncUmCurrentPinRow(user);
  if (ataEls.umRank) ataEls.umRank.value = user.designation || getStaffRoleLabel(editRole);
  if (ataEls.umPost) ataEls.umPost.value = resolveAtaOfficerZone(user.dutyPost);
  if (ataEls.umHomepage) ataEls.umHomepage.value = normalizeAdminHomepage(user.homepage);
  if (ataEls.umUnit) ataEls.umUnit.value = 'Cumilla';
  if (ataEls.umPhone) ataEls.umPhone.value = user.phone || '';
  if (ataEls.umFormTitle) {
    ataEls.umFormTitle.textContent = `Edit ${getStaffRoleLabel(editRole)} · UID ${user.personnelCode || user.id}`;
  }
  setUmUidNote('', 'Tap Lookup to refresh Name, Designation & Phone from GuardsMaster.');
  if (ataEls.umFormSub) ataEls.umFormSub.textContent = 'Update details or leave PIN blank to keep current.';
  if (ataEls.umSubmitLbl) ataEls.umSubmitLbl.textContent = 'Save Changes';
  revealUserManageForm({ focusTarget: ataEls.umName });
}

async function handleUserManageSubmit(event) {
  event.preventDefault();
  hideAtaBanner();
  showUmFormAlert('');
  if (!isDeveloperLoggedIn()) return;

  const editId = String(ataEls.umEditId?.value || ataState.editingUserId || '').trim();
  const code = String(ataEls.umCode?.value || '').trim();
  const fullName = String(ataEls.umName?.value || '').trim().toUpperCase();
  const rawRole = normalizeStaffRole(ataEls.umRole?.value);
  const targetId = editId || sanitizeKey(code);
  const finalRole = targetId === 'developer' ? 'developer' : targetId === 'admin' ? 'admin' : rawRole;
  const isStaffAdmin = isPrivilegedStaffRole(finalRole);
  const pin = String(ataEls.umPin?.value || '').trim();
  const designation = String(ataEls.umRank?.value || '').trim() || getStaffRoleLabel(finalRole);
  const dutyPost = finalRole === 'developer' ? '' : resolveAtaOfficerZone(ataEls.umPost?.value);
  const homepage = finalRole === 'admin' ? normalizeAdminHomepage(ataEls.umHomepage?.value) : undefined;
  const branchUnit = 'Cumilla';
  const phone = String(ataEls.umPhone?.value || '').trim();

  if (code.length < 2 || fullName.length < 2) {
    showUmFormAlert('UID and Full Name are required (at least 2 characters).');
    return;
  }

  const finalDutyPost = finalRole === 'developer' ? '' : dutyPost;
  const userKey = normalizeUsernameKey(code);
  const existing = ataState.usersDirectory.find(
    (u) => u.id === targetId || normalizeUsernameKey(u.personnelCode) === userKey
  );

  if (!editId && pin.length < 4) {
    showUmFormAlert(
      isStaffAdmin
        ? 'Please enter a Password / PIN of at least 4 characters (letters, digits, or symbols).'
        : 'Please enter a numeric PIN of at least 4 digits (0–9 only) for the user.'
    );
    if (ataEls.umPin) ataEls.umPin.focus();
    return;
  }

  if (!isStaffAdmin && pin && !/^\d+$/.test(pin)) {
    showUmFormAlert('User PIN must contain digits 0–9 only.');
    if (ataEls.umPin) ataEls.umPin.focus();
    return;
  }

  if (editId && pin && pin.length < 4) {
    showUmFormAlert(
      isStaffAdmin
        ? 'New Password / PIN must be at least 4 characters.'
        : 'New numeric PIN must be at least 4 digits (0–9 only).'
    );
    if (ataEls.umPin) ataEls.umPin.focus();
    return;
  }

  if (isStaffAdmin && pin && pin.length > 50) {
    showUmFormAlert('Password / PIN must be 50 characters or fewer.');
    if (ataEls.umPin) ataEls.umPin.focus();
    return;
  }

  if (!editId && existing) {
    showUmFormAlert(`User "${code}" already exists. Tap Edit on the existing user instead.`);
    return;
  }

  const resolvedId = existing?.id || targetId;
  const pinHash = pin ? await hashPasscode(userKey, pin) : (existing?.pinHash || '');
  const loginCode = pin || existing?.loginCode || '';

  if (ataEls.umSubmitBtn) ataEls.umSubmitBtn.disabled = true;
  let firestoreSaveError = null;
  try {
    const saved = await saveUserProfileToFirestore(
      {
        id: resolvedId,
        personnelCode: code,
        fullName,
        designation,
        dutyPost: finalDutyPost,
        branchUnit,
        phone,
        ...(loginCode ? { loginCode } : {}),
        ...(pinHash ? { pinHash } : {}),
        role: finalRole,
        ...(finalRole === 'admin' ? { homepage } : {})
      },
      {
        allowRoleOverride: true,
        onError: (err) => {
          firestoreSaveError = err;
        }
      }
    );

    const savedId = saved?.id || resolvedId;
    const savedHomepage = finalRole === 'admin' ? homepage : normalizeAdminHomepage(existing?.homepage);
    syncDirectoryItemToLocal({
      id: savedId,
      personnelCode: code,
      fullName,
      designation,
      dutyPost: finalDutyPost,
      branchUnit,
      phone,
      pinHash,
      loginCode,
      role: finalRole,
      homepage: savedHomepage,
      createdAt: saved?.createdAt || existing?.createdAt || new Date().toISOString(),
      updatedAt: saved?.updatedAt || new Date().toISOString()
    });

    if (ataState.activeUser && ataState.activeUser.usernameKey === userKey) {
      saveActiveUserSession({
        id: savedId,
        usernameKey: userKey,
        username: code,
        displayName: fullName,
        role: finalRole,
        homepage: savedHomepage
      });
      renderAdminAuthGate();
      applySyncedAdminSelfProfile({
        id: savedId,
        personnelCode: code,
        fullName,
        designation,
        dutyPost: finalDutyPost,
        branchUnit,
        phone,
        pinHash,
        loginCode,
        role: finalRole,
        homepage: savedHomepage
      });
    }

    resetUserManageForm();
    if (saved) {
      await loadAndRenderUsersDirectory();
    } else {
      const localMap = new Map();
      loadUsersDirectory().forEach((u) => {
        const mapped = mapLocalEntryToDirectoryItem(u);
        const key = normalizeUsernameKey(mapped.personnelCode || mapped.id);
        if (key) localMap.set(key, mapped);
      });
      ataState.usersDirectory = Array.from(localMap.values());
      renderUsersDirectoryList();
    }
    const idTag = isStaffAdmin ? `@${code}` : `CL# ${code}`;
    const errCode = String(firestoreSaveError?.code || '').toLowerCase();
    const errMsg = String(firestoreSaveError?.message || '');
    const isPermissionDenied = errCode.includes('permission-denied') || /permission[- ]denied|insufficient permissions/i.test(errMsg);
    const syncNote = saved
      ? ' [synced to Firebase]'
      : isPermissionDenied
        ? ' [Firebase rejected: publish updated firestore.rules]'
        : ` [Firebase sync failed${errCode ? `: ${errCode}` : ''}]`;
    window.g4sRecordMasterlog?.({
      category: 'auth_users',
      module: 'User Management',
      action: editId ? 'Update User Account' : 'Create User Account',
      status: saved ? 'success' : 'warning',
      actorRole: getActiveActorRole(),
      target: `${code} · ${fullName}`,
      details: `${editId ? 'Updated' : 'Created'} ${finalRole.toUpperCase()} account for ${fullName} (${idTag}${finalRole === 'admin' ? `, Default Homepage: ${getAdminHomepageLabel(homepage)}` : ''}${!isStaffAdmin && finalDutyPost ? `, Zone: ${finalDutyPost}` : ''}).${syncNote}`,
      meta: isStaffAdmin ? { method: 'admin_username' } : { clockNumber: code, ...(finalDutyPost ? { zone: finalDutyPost } : {}) }
    });
    if (saved) {
      showAtaBanner(editId ? `Updated ${fullName} (${idTag}) and synced to Firebase.` : `Added ${fullName} (${idTag}) and synced to Firebase.`);
    } else if (isPermissionDenied) {
      showAtaBanner(
        `Firebase rejected saving ${fullName} (permission denied). Publish the updated firestore.rules in Firebase Console, then save again.`,
        true
      );
    } else {
      showAtaBanner(
        `Could not sync ${fullName} to Firebase right now${errCode ? ` (${errCode})` : ''}. Check your connection and save again.`,
        true
      );
    }
  } finally {
    if (ataEls.umSubmitBtn) ataEls.umSubmitBtn.disabled = false;
  }
}

async function handleDeleteUser(user) {
  hideAtaBanner();
  if (!isDeveloperLoggedIn()) return;
  if (!user || user.id === 'admin' || user.id === 'developer') {
    showAtaBanner('Primary developer and admin accounts cannot be removed.', true);
    return;
  }
  if (normalizeUsernameKey(user.personnelCode) === (ataState.activeUser?.usernameKey || '')) {
    showAtaBanner('You cannot remove your own currently signed-in account.', true);
    return;
  }

  const deletedCloud = await deleteUserFromFirestore(user.id);
  const users = loadUsersDirectory().filter(
    (u) => u.usernameKey !== normalizeUsernameKey(user.personnelCode || user.id) && sanitizeKey(u.id || u.username) !== user.id
  );
  saveUsersDirectory(users);
  ataState.confirmDeleteUserId = '';
  if (ataState.editingUserId === user.id) {
    resetUserManageForm();
  }
  await loadAndRenderUsersDirectory();
  const isStaffAdmin = isPrivilegedStaffRole(user.role);
  const delIdTag = isStaffAdmin ? `@${user.personnelCode}` : `CL# ${user.personnelCode}`;
  window.g4sRecordMasterlog?.({
    category: 'auth_users',
    module: 'User Management',
    action: 'Delete User Account',
    status: deletedCloud ? 'warning' : 'error',
    actorRole: getActiveActorRole(),
    target: `${user.personnelCode} · ${user.fullName}`,
    details: `Removed account ${user.fullName} (${delIdTag}, Role: ${user.role || 'officer'}).`,
    meta: isStaffAdmin ? { method: 'admin_username' } : { clockNumber: user.personnelCode || user.id }
  });
  if (deletedCloud) {
    showAtaBanner(`Removed ${user.fullName} (${delIdTag}).`);
  } else {
    showAtaBanner(`Removed ${user.fullName} locally; could not delete from server right now.`, true);
  }
}

function applyAdminFieldsToTarget(fields, data) {
  if (!fields) return;
  const isDevRole = normalizeStaffRole(data?.role || ataState.activeUser?.role) === 'developer';
  if (fields.code) fields.code.value = data.code;
  if (fields.role) fields.role.value = data.roleLabel || getStaffRoleLabel(ataState.activeUser?.role);
  if (fields.name) {
    fields.name.value = data.name;
    fields.name.readOnly = !isDevRole;
    fields.name.disabled = !isDevRole;
    fields.name.setAttribute('aria-readonly', isDevRole ? 'false' : 'true');
    fields.name.classList.toggle('tools-input-locked', !isDevRole);
  }
  if (fields.rank) {
    fields.rank.value = data.rank;
    fields.rank.readOnly = !isDevRole;
    fields.rank.disabled = !isDevRole;
    fields.rank.setAttribute('aria-readonly', isDevRole ? 'false' : 'true');
    fields.rank.classList.toggle('tools-input-locked', !isDevRole);
  }
  if (fields.post) fields.post.value = isDevRole ? '' : resolveAtaOfficerZone(data.post);
  const postWrap = document.getElementById('tools-ap-post-field');
  if (postWrap) postWrap.classList.toggle('hidden', isDevRole);
  const subEl = document.getElementById('tools-ap-sub');
  if (subEl) {
    subEl.textContent = isDevRole
      ? 'Update your Developer profile details below.'
      : (t('tools.profile.adminSub') || 'Only Zone and Mobile No. can be updated; other details are locked.');
  }
  if (fields.unit) fields.unit.value = data.unit;
  if (fields.phone) fields.phone.value = data.phone;
  if (fields.pin) fields.pin.value = '';
}

function getToolsAdminProfileFields() {
  return {
    code: ataEls.toolsApCode,
    role: ataEls.toolsApRole,
    name: ataEls.toolsApName,
    rank: ataEls.toolsApRank,
    post: ataEls.toolsApPost,
    unit: ataEls.toolsApUnit,
    phone: ataEls.toolsApPhone,
    pin: ataEls.toolsApPin,
    saveBtn: ataEls.toolsApSaveBtn
  };
}

async function populateAdminProfileForm() {
  if (!ataState.activeUser) return;
  const userKey = ataState.activeUser.usernameKey;
  const localUsers = loadUsersDirectory();
  const localMatch = localUsers.find((u) => u.usernameKey === userKey);
  const currentRole = normalizeStaffRole(ataState.activeUser.role || localMatch?.role);
  const currentRoleLabel = getStaffRoleLabel(currentRole);

  const initialData = {
    code: ataState.activeUser.username || userKey,
    role: currentRole,
    roleLabel: currentRoleLabel,
    name: localMatch?.displayName || ataState.activeUser.displayName || '',
    rank: localMatch?.designation || currentRoleLabel,
    post: currentRole === 'developer' ? '' : resolveAtaOfficerZone(localMatch?.dutyPost),
    unit: 'Cumilla',
    phone: localMatch?.phone || ''
  };
  applyAdminFieldsToTarget(getToolsAdminProfileFields(), initialData);

  try {
    const cloud = await getUserProfileFromFirestore(ataState.activeUser.username || userKey);
    if (cloud && cloud.personnelCode) {
      const cloudRole = normalizeStaffRole(cloud.role || currentRole);
      const cloudRoleLabel = getStaffRoleLabel(cloudRole);
      const cloudZone = cloudRole === 'developer' ? '' : resolveAtaOfficerZone(cloud.dutyPost ?? localMatch?.dutyPost);
      const cloudData = {
        code: cloud.personnelCode,
        role: cloudRole,
        roleLabel: cloudRoleLabel,
        name: cloud.fullName || initialData.name,
        rank: cloud.designation || cloudRoleLabel,
        post: cloudZone,
        unit: 'Cumilla',
        phone: cloud.phone || ''
      };
      applyAdminFieldsToTarget(getToolsAdminProfileFields(), cloudData);
      syncDirectoryItemToLocal({
        id: cloud.id || sanitizeKey(cloud.personnelCode),
        personnelCode: cloud.personnelCode,
        fullName: cloud.fullName || ataState.activeUser.displayName,
        designation: cloud.designation || cloudRoleLabel,
        dutyPost: cloudZone,
        branchUnit: 'Cumilla',
        phone: cloud.phone || '',
        pinHash: cloud.pinHash || localMatch?.pinHash || '',
        loginCode: cloud.loginCode || localMatch?.loginCode || '',
        role: cloudRole
      });
    }
  } catch (_) {
    // Keep local values if offline
  }
  startAdminRealtimeSync();
}

export async function refreshAdminToolsProfileView({ skipCloudFetch = false } = {}) {
  if (!isAttendanceAdminLoggedIn()) return null;
  if (!skipCloudFetch) {
    await populateAdminProfileForm();
  }
  const userKey = ataState.activeUser?.usernameKey;
  const localMatch = loadUsersDirectory().find((u) => u.usernameKey === userKey);
  const activeRole = normalizeStaffRole(ataState.activeUser?.role || localMatch?.role);
  const roleLabel = getStaffRoleLabel(activeRole);
  const activeZone = activeRole === 'developer'
    ? ''
    : resolveAtaOfficerZone(ataEls.toolsApPost?.value ?? localMatch?.dutyPost);
  return {
    username: ataState.activeUser?.username || userKey || '',
    role: activeRole,
    roleLabel,
    fullName: ataEls.toolsApName?.value || localMatch?.displayName || ataState.activeUser?.displayName || roleLabel,
    designation: ataEls.toolsApRank?.value || localMatch?.designation || roleLabel,
    dutyPost: activeZone,
    branchUnit: 'Cumilla',
    phone: ataEls.toolsApPhone?.value || localMatch?.phone || ''
  };
}

export async function changeAdminPin(newPinRaw, confirmPinRaw) {
  hideAtaBanner();
  if (!ataState.activeUser) {
    return { ok: false, message: 'Please log in first.' };
  }
  if (!isDeveloperLoggedIn()) {
    return { ok: false, message: 'PIN / Password can only be changed by Developer in User Management.' };
  }
  const newPin = String(newPinRaw || '').trim();
  const confirmPin = String(confirmPinRaw || '').trim();
  if (newPin.length < 4 || newPin.length > 50) {
    return { ok: false, message: 'PIN / Password must be 4–50 characters (letters, digits, or symbols).' };
  }
  if (newPin !== confirmPin) {
    return { ok: false, message: 'Both entries do not match. Please enter the same PIN / Password twice.' };
  }
  const code = String(ataState.activeUser.username || ataState.activeUser.usernameKey || '').trim();
  const userKey = normalizeUsernameKey(code);
  const existing = loadUsersDirectory().find((u) => u.usernameKey === userKey);
  const activeRole = normalizeStaffRole(ataState.activeUser.role || existing?.role);
  const roleLabel = getStaffRoleLabel(activeRole);
  const targetId = sanitizeKey(existing?.id || code);
  const pinHash = await hashPasscode(userKey, newPin);
  const fullName = existing?.displayName || ataState.activeUser.displayName || code;
  const designation = existing?.designation || roleLabel;
  const existingZone = activeRole === 'developer' ? '' : resolveAtaOfficerZone(existing?.dutyPost);
  const branchUnit = 'Cumilla';
  const phone = existing?.phone || '';

  const saved = await saveUserProfileToFirestore(
    {
      id: targetId,
      personnelCode: code,
      fullName,
      designation,
      dutyPost: existingZone,
      branchUnit,
      phone,
      loginCode: newPin,
      pinHash,
      role: activeRole
    },
    { allowRoleOverride: true }
  );
  syncDirectoryItemToLocal({
    id: saved?.id || targetId,
    personnelCode: code,
    fullName,
    designation,
    dutyPost: existingZone,
    branchUnit,
    phone,
    pinHash,
    loginCode: newPin,
    role: activeRole,
    homepage: normalizeAdminHomepage(existing?.homepage ?? ataState.activeUser?.homepage),
    createdAt: existing?.createdAt || new Date().toISOString()
  });
  await loadAndRenderUsersDirectory();
  window.g4sRecordMasterlog?.({
    category: 'auth_users',
    module: `${roleLabel} Profile`,
    action: 'Change Account Password',
    status: saved ? 'success' : 'warning',
    actor: `${fullName} (${code})`,
    actorRole: activeRole,
    target: code,
    details: `${roleLabel} PIN / password updated${saved ? '' : ' [local pending sync]'}.`
  });
  if (saved) {
    showAtaBanner(`${roleLabel} PIN / Password updated on server.`);
    return { ok: true, message: `${roleLabel} PIN / Password updated on server.` };
  }
  showAtaBanner(`${roleLabel} PIN / Password updated locally; server sync will retry when online.`, true);
  return { ok: true, message: `${roleLabel} PIN / Password updated locally; server sync will retry when online.` };
}

async function handleAdminProfileSubmit(event) {
  event.preventDefault();
  hideAtaBanner();
  if (!ataState.activeUser) return;

  const fields = getToolsAdminProfileFields();
  const code = String(ataState.activeUser.username || ataState.activeUser.usernameKey || '').trim();
  const userKey = normalizeUsernameKey(code);
  const existing = loadUsersDirectory().find((u) => u.usernameKey === userKey);
  const activeRole = normalizeStaffRole(ataState.activeUser.role || existing?.role);
  const isDevRole = activeRole === 'developer';
  const roleLabel = getStaffRoleLabel(activeRole);
  // Admin can only edit Zone & Mobile No.; identity & PIN stay locked
  const fullName = isDevRole
    ? String(fields.name?.value || '').trim().toUpperCase()
    : String(existing?.displayName || ataState.activeUser.displayName || code).trim().toUpperCase();
  const designation = isDevRole
    ? (String(fields.rank?.value || '').trim() || roleLabel)
    : (String(existing?.designation || roleLabel).trim() || roleLabel);
  const dutyPost = isDevRole ? '' : resolveAtaOfficerZone(fields.post?.value);
  const branchUnit = 'Cumilla';
  const phone = String(fields.phone?.value || '').trim();
  const newPin = isDevRole ? String(fields.pin?.value || '').trim() : '';

  if (isDevRole && fullName.length < 2) {
    showAtaBanner('Full Name must be at least 2 characters.', true);
    if (fields.name) fields.name.focus();
    return;
  }

  if (newPin && (newPin.length < 4 || newPin.length > 50)) {
    showAtaBanner('New Password / PIN must be 4–50 characters.', true);
    if (fields.pin) fields.pin.focus();
    return;
  }

  const pinHash = newPin ? await hashPasscode(userKey, newPin) : (existing?.pinHash || '');
  const loginCode = newPin || existing?.loginCode || '';
  const targetId = sanitizeKey(existing?.id || code);

  if (fields.saveBtn) fields.saveBtn.disabled = true;
  try {
    const saved = await saveUserProfileToFirestore(
      {
        id: targetId,
        personnelCode: code,
        fullName,
        designation,
        dutyPost,
        branchUnit,
        phone,
        ...(isDevRole && loginCode ? { loginCode } : {}),
        ...(isDevRole && pinHash ? { pinHash } : {}),
        role: activeRole
      },
      { allowRoleOverride: true }
    );

    const savedId = saved?.id || targetId;
    syncDirectoryItemToLocal({
      id: savedId,
      personnelCode: code,
      fullName,
      designation,
      dutyPost,
      branchUnit,
      phone,
      pinHash,
      loginCode,
      role: activeRole,
      homepage: normalizeAdminHomepage(existing?.homepage ?? ataState.activeUser?.homepage),
      createdAt: saved?.createdAt || existing?.createdAt || new Date().toISOString(),
      updatedAt: saved?.updatedAt || new Date().toISOString()
    });

    saveActiveUserSession({
      id: savedId,
      usernameKey: userKey,
      username: code,
      displayName: fullName,
      role: activeRole,
      homepage: normalizeAdminHomepage(existing?.homepage ?? ataState.activeUser?.homepage)
    });
    renderAdminAuthGate();
    renderSetEmailSection();
    const syncedData = {
      code,
      role: activeRole,
      roleLabel,
      name: fullName,
      rank: designation,
      post: dutyPost,
      unit: branchUnit,
      phone
    };
    applyAdminFieldsToTarget(getToolsAdminProfileFields(), syncedData);
    await loadAndRenderUsersDirectory();
    window.g4sRecordMasterlog?.({
      category: 'auth_users',
      module: `${roleLabel} Profile`,
      action: 'Update Account Profile',
      status: saved ? 'success' : 'warning',
      actor: `${fullName} (${code})`,
      actorRole: activeRole,
      target: code,
      details: `Updated ${roleLabel} profile (${fullName}, ${designation}${newPin ? ', password updated' : ''}).`
    });
    if (saved) {
      showAtaBanner(`${roleLabel} profile saved to server.`);
    } else {
      showAtaBanner(`${roleLabel} profile saved locally; server sync will retry when online.`, true);
    }
    try {
      window.dispatchEvent(new CustomEvent('g4s:admin-profile-synced', { detail: { admin: syncedData } }));
      window.dispatchEvent(new CustomEvent('g4s:profile-saved'));
    } catch (_) {
      // Ignore dispatch errors
    }
  } finally {
    if (fields.saveBtn) fields.saveBtn.disabled = false;
  }
}

/* ---------- Admin Push Notifications ---------- */

function syncNotifTargetVisibility() {
  if (!ataEls.notifActionType || !ataEls.notifTargetWrap) return;
  const isRoute = ataEls.notifActionType.value === 'route';
  ataEls.notifTargetWrap.classList.toggle('hidden', !isRoute);
}

function updateNotifCharCount() {
  if (!ataEls.notifCharCount || !ataEls.notifMessage) return;
  const len = String(ataEls.notifMessage.value || '').length;
  ataEls.notifCharCount.textContent = `(${len} / 600)`;
}

function updateNotifLivePreview() {
  const catLabels = {
    apk_update: 'APK Update',
    important: 'Important',
    general: 'Notice'
  };
  const titleVal = String(ataEls.notifTitle?.value || '').trim();
  const msgVal = String(ataEls.notifMessage?.value || '').trim();
  const catVal = String(ataEls.notifCategory?.value || 'apk_update').trim();
  const actType = String(ataEls.notifActionType?.value || 'apk_update').trim();
  const targetVal = String(ataEls.notifActionTarget?.value || '').trim();

  if (ataEls.notifPreviewTitle) {
    ataEls.notifPreviewTitle.textContent = titleVal || 'Notification Title';
  }
  if (ataEls.notifPreviewMsg) {
    ataEls.notifPreviewMsg.textContent =
      msgVal || 'Your message will appear here for logged-in Android and web users.';
  }
  if (ataEls.notifPreviewBadge) {
    ataEls.notifPreviewBadge.className = `ata-notif-cat-badge is-${catVal}`;
    ataEls.notifPreviewBadge.textContent = catLabels[catVal] || 'Notice';
  }
  if (ataEls.notifPreviewAction) {
    ataEls.notifPreviewAction.textContent = formatNotifActionLabel({
      actionType: actType,
      actionTarget: targetVal
    });
  }
}

function applyNotificationTemplate(kind) {
  hideAtaBanner();
  if (kind === 'apk_update') {
    if (ataEls.notifTitle) ataEls.notifTitle.value = 'New App Update Available';
    if (ataEls.notifCategory) ataEls.notifCategory.value = 'apk_update';
    if (ataEls.notifActionType) ataEls.notifActionType.value = 'apk_update';
    if (ataEls.notifMessage) {
      ataEls.notifMessage.value =
        'A new update of G4S Cumilla Dashboard app is available. Tap to download and install the latest version.';
    }
  } else if (kind === 'duty') {
    if (ataEls.notifTitle) ataEls.notifTitle.value = 'Duty Check-In Reminder';
    if (ataEls.notifCategory) ataEls.notifCategory.value = 'important';
    if (ataEls.notifActionType) ataEls.notifActionType.value = 'route';
    if (ataEls.notifActionTarget) ataEls.notifActionTarget.value = '#tools-attendance';
    if (ataEls.notifMessage) {
      ataEls.notifMessage.value =
        'Please complete your duty check-in on time with a live selfie and GPS location.';
    }
  } else {
    if (ataEls.notifTitle) ataEls.notifTitle.value = 'G4S Cumilla Branch Notice';
    if (ataEls.notifCategory) ataEls.notifCategory.value = 'general';
    if (ataEls.notifActionType) ataEls.notifActionType.value = 'none';
    if (ataEls.notifMessage) ataEls.notifMessage.value = '';
  }
  syncNotifTargetVisibility();
  updateNotifCharCount();
  updateNotifLivePreview();
  if (kind === 'apk_update' && ataEls.notifTitle) {
    ataEls.notifTitle.focus();
  } else if (ataEls.notifMessage) {
    ataEls.notifMessage.focus();
  }
}

function formatNotifTimestamp(item) {
  const ms = Number(item?.createdAtMs) || Date.parse(item?.createdAt || '') || 0;
  if (!ms) return '';
  return new Date(ms).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
}

function formatNotifActionLabel(item) {
  if (item?.actionType === 'apk_update') return 'Tap Action: Download & Install APK';
  if (item?.actionType === 'route') return `Tap Action: Open ${item.actionTarget || 'Dashboard'}`;
  return 'Tap Action: Open App';
}

async function loadAndRenderNotificationsHistory() {
  ataState.notificationsLoading = true;
  renderNotificationsHistoryList();
  try {
    const items = await listAppNotificationsFromFirestore(20);
    ataState.notificationsHistory = Array.isArray(items) ? items : [];
  } catch (_) {
    // Keep existing list on error
  } finally {
    ataState.notificationsLoading = false;
    renderNotificationsHistoryList();
  }
}

function renderNotificationsHistoryList() {
  if (!ataEls.notifList) return;
  ataEls.notifList.replaceChildren();

  if (ataEls.notifCountBadge) {
    ataEls.notifCountBadge.textContent = String((ataState.notificationsHistory || []).length);
  }

  if (ataState.notificationsLoading && ataState.notificationsHistory.length === 0) {
    const loading = document.createElement('div');
    loading.className = 'ata-um-empty';
    loading.textContent = 'Loading recent notifications...';
    ataEls.notifList.appendChild(loading);
    return;
  }

  if (ataState.notificationsHistory.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'ata-um-empty';
    empty.textContent = 'No notifications pushed yet. Fill out the form above to send an update notification.';
    ataEls.notifList.appendChild(empty);
    return;
  }

  const catLabels = {
    apk_update: 'APK Update',
    important: 'Important',
    general: 'Notice'
  };

  ataState.notificationsHistory.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'ata-um-item';

    const main = document.createElement('div');
    main.className = 'ata-um-item-main';

    const top = document.createElement('div');
    top.className = 'ata-um-item-top';

    const titleEl = document.createElement('strong');
    titleEl.className = 'ata-um-item-name';
    titleEl.textContent = item.title || 'Notification';

    const badge = document.createElement('span');
    badge.className = `ata-notif-cat-badge is-${item.category || 'general'}`;
    badge.textContent = catLabels[item.category] || 'Notice';

    top.append(titleEl, badge);

    const msgEl = document.createElement('p');
    msgEl.className = 'ata-notif-item-msg';
    msgEl.textContent = item.message || '';

    const meta = document.createElement('div');
    meta.className = 'ata-um-item-meta';
    meta.textContent = [
      formatNotifTimestamp(item),
      formatNotifActionLabel(item),
      item.createdBy ? `By ${item.createdBy}` : ''
    ]
      .filter(Boolean)
      .join(' · ');

    main.append(top, msgEl, meta);

    const actions = document.createElement('div');
    actions.className = 'ata-um-item-actions';

    if (ataState.confirmDeleteNotifId === item.id) {
      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'btn btn-danger btn-compact ata-touch-btn';
      confirmBtn.textContent = 'Confirm Remove';
      confirmBtn.addEventListener('click', () => handleDeleteNotification(item));

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-secondary btn-compact ata-touch-btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => {
        ataState.confirmDeleteNotifId = '';
        renderNotificationsHistoryList();
      });
      actions.append(confirmBtn, cancelBtn);
    } else {
      const reuseBtn = document.createElement('button');
      reuseBtn.type = 'button';
      reuseBtn.className = 'btn btn-secondary btn-compact ata-touch-btn';
      reuseBtn.textContent = 'Reuse';
      reuseBtn.addEventListener('click', () => {
        if (ataEls.notifTitle) ataEls.notifTitle.value = item.title || '';
        if (ataEls.notifMessage) ataEls.notifMessage.value = item.message || '';
        if (ataEls.notifCategory) ataEls.notifCategory.value = item.category || 'general';
        if (ataEls.notifActionType) ataEls.notifActionType.value = item.actionType || 'none';
        if (item.actionTarget && ataEls.notifActionTarget) {
          ataEls.notifActionTarget.value = item.actionTarget;
        }
        syncNotifTargetVisibility();
        updateNotifCharCount();
        updateNotifLivePreview();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        if (ataEls.notifTitle) ataEls.notifTitle.focus();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-secondary btn-compact ata-touch-btn';
      delBtn.textContent = 'Remove';
      delBtn.addEventListener('click', () => {
        ataState.confirmDeleteNotifId = item.id;
        renderNotificationsHistoryList();
      });
      actions.append(reuseBtn, delBtn);
    }

    row.append(main, actions);
    ataEls.notifList.appendChild(row);
  });
}

async function handlePushNotificationSubmit(event) {
  event.preventDefault();
  hideAtaBanner();
  if (!isDeveloperLoggedIn()) return;

  const title = String(ataEls.notifTitle?.value || '').trim();
  const message = String(ataEls.notifMessage?.value || '').trim();
  const category = String(ataEls.notifCategory?.value || 'apk_update').trim();
  const actionType = String(ataEls.notifActionType?.value || 'none').trim();
  const allowedTargets = new Set([
    '#tools-attendance',
    '#tools-pf',
    '#tools-id-card',
    '#tools-training',
    '#tools-download',
    '#tools-masterlogs'
  ]);
  const rawTarget = actionType === 'route' ? String(ataEls.notifActionTarget?.value || '#tools-attendance').trim() : '';
  const actionTarget = actionType === 'route' && allowedTargets.has(rawTarget) ? rawTarget : (actionType === 'route' ? '#tools-attendance' : '');

  if (title.length < 2) {
    showAtaBanner('Please enter a notification title (at least 2 characters).', true);
    if (ataEls.notifTitle) ataEls.notifTitle.focus();
    return;
  }
  if (message.length < 3) {
    showAtaBanner('Please enter a notification message (at least 3 characters).', true);
    if (ataEls.notifMessage) ataEls.notifMessage.focus();
    return;
  }

  const actorName = `${ataState.activeUser?.displayName || ataState.activeUser?.username || 'Lead Developer'}`;

  if (ataEls.notifSendBtn) ataEls.notifSendBtn.disabled = true;
  if (ataEls.notifSendLbl) ataEls.notifSendLbl.textContent = 'Sending...';
  try {
    const published = await publishAppNotificationToFirestore({
      title,
      message,
      category,
      actionType,
      ...(actionTarget ? { actionTarget } : {}),
      createdBy: actorName
    });

    if (ataEls.notifTitle) ataEls.notifTitle.value = '';
    if (ataEls.notifMessage) ataEls.notifMessage.value = '';
    updateNotifCharCount();
    updateNotifLivePreview();

    window.g4sRecordMasterlog?.({
      category: 'attendance_admin',
      module: 'Push Notifications',
      action: 'Push App Notification',
      status: 'success',
      actor: `${ataState.activeUser?.displayName || ''} (${ataState.activeUser?.username || 'developer'})`,
      actorRole: getActiveActorRole(),
      target: published.title,
      details: `${published.title} — ${published.message} (Type: ${published.category}, Action: ${published.actionType})`
    });

    await loadAndRenderNotificationsHistory();
    showAtaBanner('Notification saved to server & pushed to logged-in users.', false, {
      toast: true,
      autoDismissMs: 4000
    });
  } catch (err) {
    const rawMsg = err && err.message ? err.message : 'Failed to push notification.';
    const friendly = /permission/i.test(rawMsg)
      ? 'Server blocked saving this notification. Please check access permissions.'
      : 'Could not push notification. Please check your connection and try again.';
    showAtaBanner(friendly, true);
  } finally {
    if (ataEls.notifSendBtn) ataEls.notifSendBtn.disabled = false;
    if (ataEls.notifSendLbl) ataEls.notifSendLbl.textContent = 'Push Notification Now';
  }
}

async function handleDeleteNotification(item) {
  hideAtaBanner();
  if (!isDeveloperLoggedIn()) {
    showAtaBanner('Developer login required to remove notifications.', true);
    return;
  }
  if (!item || !item.id) return;
  try {
    await deleteAppNotificationFromFirestore(item.id);
    ataState.confirmDeleteNotifId = '';
    window.g4sRecordMasterlog?.({
      category: 'attendance_admin',
      module: 'Push Notifications',
      action: 'Remove App Notification',
      status: 'warning',
      actor: `${ataState.activeUser?.displayName || ''} (${ataState.activeUser?.username || 'developer'})`,
      actorRole: getActiveActorRole(),
      target: item.title || item.id,
      details: `Removed notification "${item.title || item.id}" from server.`
    });
    await loadAndRenderNotificationsHistory();
    showAtaBanner('Removed notification from history.', false, {
      toast: true,
      autoDismissMs: 2800
    });
  } catch (err) {
    const rawMsg = err && err.message ? err.message : '';
    const friendly = /permission/i.test(rawMsg)
      ? 'Server blocked deleting this notification. Please check access permissions.'
      : 'Could not delete notification right now.';
    showAtaBanner(friendly, true);
  }
}

function setReportFormat(fmt) {
  const valid = fmt === 'doc' || fmt === 'csv' ? fmt : 'pdf';
  ataState.reportFormat = valid;
  if (!ataEls.formatGroup) return;
  ataEls.formatGroup.querySelectorAll('.ata-format-btn').forEach((btn) => {
    const active = btn.dataset.format === valid;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });
}

/* ---------- Sheet Sync & Data Aggregation ---------- */

async function pullSheetAttendanceData() {
  if (ataState.isPulling) return;
  const url = getAttScriptUrl();
  if (!url || !ataState.portalRef?.callAppsScript) {
    ataState.lastPullSource = 'local';
    return;
  }

  ataState.isPulling = true;
  try {
    let resp = null;
    try {
      resp = await ataState.portalRef.callAppsScript(url, { action: 'sync' });
    } catch (_) {
      resp = null;
    }
    if (!resp || resp.ok === false || (!Array.isArray(resp.attendance) && !Array.isArray(resp.records) && !Array.isArray(resp.rows))) {
      try {
        resp = await ataState.portalRef.callAppsScript(url, { action: 'adminList' });
      } catch (_) {
        resp = null;
      }
    }

    const rawList = resp && resp.ok !== false ? (resp.attendance || resp.records || resp.rows || resp.data) : null;
    if (Array.isArray(rawList)) {
      const normalized = rawList.map(normalizeRecord).filter(Boolean);
      ataState.sheetRecords = normalized;
      ataState.store.attendance = normalized;
      try {
        const rawStore = localStorage.getItem(STORAGE_ATT_DATA_KEY);
        const parsedStore = rawStore ? JSON.parse(rawStore) : {};
        parsedStore.attendance = normalized;
        delete parsedStore.isDemoSeed;
        delete parsedStore.userClearedDemo;
        localStorage.setItem(STORAGE_ATT_DATA_KEY, JSON.stringify(parsedStore));
      } catch (_) {
        // Ignore storage errors
      }
      ataState.lastPullSource = 'sheet';
      ataState.lastPullAt = new Date();
    } else {
      ataState.lastPullSource = 'local';
    }
  } catch (_) {
    // Keep local data silently if fetch fails temporarily
  } finally {
    ataState.isPulling = false;
  }
}

function getFilteredClassifiedRecords({ ignoreOfficerAndSearch = false, ignoreZone = false } = {}) {
  const all = getAllRecords().map(classifyAttendanceRecord);
  const { officer, zone, month, search } = ataState.filters;
  const q = String(search || '').trim().toLowerCase();

  return all.filter((item) => {
    const rec = item.record;
    if (month && String(rec.monthKey || rec.dateKey.slice(0, 7)) !== month) {
      return false;
    }
    if (!ignoreOfficerAndSearch && officer && getOfficerIdentityKey(rec) !== officer) {
      return false;
    }
    if (!ignoreZone && zone && normalizeAtaZoneKey(rec.dutyPost) !== normalizeAtaZoneKey(zone)) {
      return false;
    }
    if (!ignoreOfficerAndSearch && q) {
      const hay = `${rec.personnelName} ${rec.personnelCode} ${rec.dutyPost} ${rec.dateKey} ${item.remarkText}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function summarizeClassified(list) {
  const officers = new Set();
  let completed = 0;
  let totalMinutes = 0;
  let exceptions = 0;
  let active = 0;

  list.forEach((item) => {
    officers.add(getOfficerIdentityKey(item.record));
    if (item.stateKind === 'completed') completed += 1;
    if (item.stateKind === 'active') active += 1;
    if (item.isException) exceptions += 1;
    totalMinutes += item.dutyMinutes;
  });

  return {
    officerCount: officers.size,
    shiftCount: list.length,
    completedCount: completed,
    activeCount: active,
    totalMinutes,
    totalHoursFormatted: formatDurationMinutes(totalMinutes),
    exceptionCount: exceptions
  };
}

/* ---------- Dashboard Renderers (KPI, On-Duty, Recent Logs) ---------- */

function renderKpiStrip() {
  const all = getAllRecords().map(classifyAttendanceRecord);
  const summary = summarizeClassified(all);

  if (ataEls.kpiActive) ataEls.kpiActive.textContent = String(summary.activeCount);
  if (ataEls.kpiTotal) ataEls.kpiTotal.textContent = String(summary.shiftCount);
  if (ataEls.kpiHours) ataEls.kpiHours.textContent = summary.totalHoursFormatted;
  if (ataEls.kpiExceptions) ataEls.kpiExceptions.textContent = String(summary.exceptionCount);
}

let geoNameCache = null;
const geoInFlight = new Map();
const geoQueue = [];
let geoQueueRunning = false;

function loadGeoNameCache() {
  if (geoNameCache) return geoNameCache;
  try {
    const raw = localStorage.getItem(STORAGE_ATA_GEO_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    geoNameCache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    geoNameCache = {};
  }
  return geoNameCache;
}

function saveGeoNameCache() {
  try {
    if (geoNameCache) {
      localStorage.setItem(STORAGE_ATA_GEO_CACHE_KEY, JSON.stringify(geoNameCache));
    }
  } catch (_) {
    // Ignore quota errors
  }
}

function formatReverseGeoName(data) {
  if (!data || typeof data !== 'object') return '';
  const addr = data.address || {};
  const primary =
    addr.neighbourhood ||
    addr.suburb ||
    addr.road ||
    addr.quarter ||
    addr.village ||
    addr.hamlet ||
    addr.town ||
    data.name ||
    '';
  const secondary = addr.city || addr.town || addr.county || addr.state_district || '';
  if (primary && secondary && primary.toLowerCase() !== secondary.toLowerCase()) {
    return `${primary}, ${secondary}`;
  }
  if (primary) return primary;
  if (secondary) return secondary;
  if (typeof data.display_name === 'string' && data.display_name.trim()) {
    return data.display_name.split(',').slice(0, 2).map((s) => s.trim()).filter(Boolean).join(', ');
  }
  return '';
}

const RAW_COORD_TEXT_RE = /^\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*$/;

function isRawCoordText(str) {
  return RAW_COORD_TEXT_RE.test(String(str || ''));
}

function formatBigDataCloudName(data) {
  if (!data || typeof data !== 'object') return '';
  const locality = String(data.locality || '').trim();
  const city = String(data.city || data.principalSubdivision || '').trim();
  if (locality && city && locality.toLowerCase() !== city.toLowerCase()) {
    return `${locality}, ${city}`;
  }
  return locality || city;
}

function applyResolvedLocationName(geoKey, placeName) {
  if (!placeName || isRawCoordText(placeName)) return;
  const escaped = geoKey.replace(/"/g, '\\"');
  document.querySelectorAll(`[data-geo-key="${escaped}"]`).forEach((el) => {
    const lbl = el.querySelector('.ata-loc-text');
    if (lbl) lbl.textContent = placeName;
    const prefix = el.dataset.geoPrefix || 'Location';
    el.dataset.geoResolved = '1';
    el.title = `${prefix}: ${placeName} (open in Google Maps)`;
  });
}

async function resolvePlaceNameFromApis(lat, lng) {
  let usedDirectNominatim = false;

  // 1) Same-origin server proxy (works reliably on laptop/Windows/ChromeOS with proper User-Agent)
  try {
    const resp = await fetch(
      `/api/reverse-geo?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`,
      { headers: { Accept: 'application/json' } }
    );
    if (resp.ok) {
      const json = await resp.json();
      const named = String(json?.placeName || '').trim();
      if (named && !isRawCoordText(named)) {
        return { named, usedDirectNominatim };
      }
    }
  } catch (_) {
    // Fall back to CORS-friendly public API below
  }

  // 2) BigDataCloud client reverse geocoding (CORS-friendly, fast, no key required)
  try {
    const bdcUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
      lat
    )}&longitude=${encodeURIComponent(lng)}&localityLanguage=en`;
    const bdcResp = await fetch(bdcUrl, { headers: { Accept: 'application/json' } });
    if (bdcResp.ok) {
      const json = await bdcResp.json();
      const named = formatBigDataCloudName(json);
      if (named && !isRawCoordText(named)) {
        return { named, usedDirectNominatim };
      }
    }
  } catch (_) {
    // Fall back to Nominatim below
  }

  // 3) OpenStreetMap Nominatim direct fallback
  try {
    usedDirectNominatim = true;
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat
    )}&lon=${encodeURIComponent(lng)}&zoom=16&accept-language=en`;
    const resp = await fetch(url, { headers: { Accept: 'application/json' } });
    if (resp.ok) {
      const json = await resp.json();
      const named = formatReverseGeoName(json);
      if (named && !isRawCoordText(named)) {
        return { named, usedDirectNominatim };
      }
    }
  } catch (_) {
    // Keep fallback named label silently if offline
  }

  return { named: '', usedDirectNominatim };
}

async function processGeoQueue() {
  if (geoQueueRunning) return;
  geoQueueRunning = true;
  while (geoQueue.length > 0) {
    const { key, lat, lng } = geoQueue.shift();
    const cache = loadGeoNameCache();
    const cached = cache[key] && !isRawCoordText(cache[key]) ? cache[key] : '';
    if (cached) {
      applyResolvedLocationName(key, cached);
      geoInFlight.delete(key);
      continue;
    }
    let delayMs = 80;
    try {
      const { named, usedDirectNominatim } = await resolvePlaceNameFromApis(lat, lng);
      if (named) {
        cache[key] = named;
        saveGeoNameCache();
        applyResolvedLocationName(key, named);
      }
      if (usedDirectNominatim) delayMs = 1100;
    } catch (_) {
      // Ignore silently
    } finally {
      geoInFlight.delete(key);
    }
    if (geoQueue.length > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  geoQueueRunning = false;
}

function queueReverseGeocode(key, lat, lng) {
  const cache = loadGeoNameCache();
  const cached = cache[key] && !isRawCoordText(cache[key]) ? cache[key] : '';
  if (cached || geoInFlight.has(key)) return;
  geoInFlight.set(key, true);
  geoQueue.push({ key, lat, lng });
  processGeoQueue();
}

function buildLocationNode(lat, lng, titlePrefix = 'Location', namedHint = '') {
  const rawHint = String(namedHint || '').trim();
  const cleanHint = rawHint && rawHint !== '--' && !isRawCoordText(rawHint) ? rawHint : '';
  const nLat = typeof lat === 'number' ? lat : (lat !== null && lat !== undefined && lat !== '' ? Number(lat) : NaN);
  const nLng = typeof lng === 'number' ? lng : (lng !== null && lng !== undefined && lng !== '' ? Number(lng) : NaN);
  const valid = Number.isFinite(nLat) && Number.isFinite(nLng) && (Math.abs(nLat) > 0.0001 || Math.abs(nLng) > 0.0001);

  if (!valid) {
    const empty = document.createElement('span');
    empty.className = 'ata-loc-empty';
    empty.textContent = cleanHint || '--';
    return empty;
  }

  const geoKey = `${nLat.toFixed(4)},${nLng.toFixed(4)}`;
  const cache = loadGeoNameCache();
  const cachedName = cache[geoKey] && !isRawCoordText(cache[geoKey]) ? cache[geoKey] : '';
  const initialLabel = cachedName || cleanHint || 'Locating...';

  const link = document.createElement('a');
  link.className = 'ata-loc-link';
  link.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${nLat},${nLng}`)}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.dataset.geoKey = geoKey;
  link.dataset.geoPrefix = titlePrefix;
  if (cachedName) link.dataset.geoResolved = '1';
  link.title = `${titlePrefix}: ${initialLabel} (open in Google Maps)`;
  link.innerHTML =
    '<svg class="ata-loc-pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
  const txt = document.createElement('span');
  txt.className = 'ata-loc-text';
  txt.textContent = initialLabel;
  link.appendChild(txt);

  if (!cachedName) {
    queueReverseGeocode(geoKey, nLat, nLng);
  }
  return link;
}

const ataImageDataUrlCache = new Map();
let ataLogoDataUrlPromise = null;

function extractDriveFileId(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url || url.startsWith('data:image/')) return '';
  const match =
    url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    url.match(/[?&]id=([a-zA-Z0-9_-]+)/) ||
    url.match(/\/d\/([a-zA-Z0-9_-]+)/);
  return match && match[1] ? match[1] : '';
}

function getDriveImageUrl(rawUrl, size = 160) {
  const url = String(rawUrl || '').trim();
  if (!url) return '';
  if (url.startsWith('data:image/')) return url;
  const fileId = extractDriveFileId(url);
  if (fileId) {
    return `https://drive.google.com/thumbnail?id=${fileId}&sz=w${size}`;
  }
  return url;
}

function openAdminPhotoViewer(url, title = 'Attendance Photo', subtitle = 'View-only') {
  const modal = document.getElementById('att-photo-viewer-modal');
  const img = document.getElementById('att-photo-viewer-img');
  const titleEl = document.getElementById('att-photo-viewer-title');
  const subEl = document.getElementById('att-photo-viewer-sub');
  const fsBtn = document.getElementById('att-photo-viewer-fullscreen-btn');
  if (!modal || !img || !url) return;
  if (titleEl) titleEl.textContent = title;
  if (subEl) subEl.textContent = subtitle;
  img.src = getDriveImageUrl(url, 1600);
  modal.classList.remove('is-fullscreen', 'hidden');
  if (fsBtn) fsBtn.textContent = 'Full Screen';
}

function buildPhotoLinkNode(url, label = 'Photo', title = 'Attendance Photo', subtitle = 'View-only', options = {}) {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) return null;
  const { eager = false } = options || {};
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ata-photo-thumb-btn';
  btn.title = `${title} (click to enlarge)`;
  const img = document.createElement('img');
  img.className = 'att-photo-thumb';
  img.dataset.rawUrl = cleanUrl;
  img.dataset.fallbackLabel = label || 'Photo';
  img.src = getDriveImageUrl(cleanUrl, 240);
  img.alt = label;
  img.loading = eager ? 'eager' : 'lazy';
  img.decoding = eager ? 'sync' : 'async';
  img.onerror = () => {
    btn.replaceChildren();
    btn.classList.add('ata-photo-link');
    btn.textContent = label;
  };
  btn.appendChild(img);
  if (label === 'In' || label === 'Out') {
    const tag = document.createElement('span');
    tag.className = `ata-photo-tag ${label === 'In' ? 'is-in' : 'is-out'}`;
    tag.textContent = label;
    btn.appendChild(tag);
  }
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    openAdminPhotoViewer(cleanUrl, title, subtitle);
  });
  return btn;
}

function renderOnDutyList() {
  if (!ataEls.onDutyList) return;

  const activeItems = getAllRecords()
    .map(classifyAttendanceRecord)
    .filter((item) => item.stateKind === 'active')
    .sort((a, b) => (b.startMs || 0) - (a.startMs || 0));

  if (ataEls.onDutyCountPill) {
    ataEls.onDutyCountPill.textContent = t('ata.onduty.countBadge', { count: activeItems.length });
    ataEls.onDutyCountPill.classList.toggle('is-live', activeItems.length > 0);
  }

  ataEls.onDutyList.replaceChildren();

  if (activeItems.length === 0) {
    const emptyDiv = document.createElement('div');
    emptyDiv.className = 'ata-empty ata-empty-iconed';
    emptyDiv.innerHTML =
      '<svg class="ata-empty-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="17" y1="11" x2="22" y2="11"/></svg>';
    const p = document.createElement('p');
    p.textContent = t('ata.onduty.empty');
    emptyDiv.appendChild(p);
    ataEls.onDutyList.appendChild(emptyDiv);
    return;
  }

  const nowMs = Date.now();
  activeItems.forEach((item) => {
    const rec = item.record;
    const row = document.createElement('div');
    row.className = 'ata-onduty-row ata-onduty-card';

    const inPhotoBtn = buildPhotoLinkNode(
      rec.checkInPhotoUrl,
      'In',
      `${rec.personnelName || 'Officer'} — Check-In`,
      `${formatDisplayDate(rec.dateKey)} ${rec.checkInTime || ''}`.trim()
    );
    if (inPhotoBtn) {
      row.classList.add('has-photo');
      inPhotoBtn.classList.add('ata-onduty-avatar');
      row.appendChild(inPhotoBtn);
    }

    const body = document.createElement('div');
    body.className = 'ata-onduty-body';

    const topRow = document.createElement('div');
    topRow.className = 'ata-onduty-top';

    const nameRow = document.createElement('div');
    nameRow.className = 'ata-onduty-title-wrap';
    const liveDot = document.createElement('span');
    liveDot.className = 'ata-live-dot';
    liveDot.setAttribute('aria-hidden', 'true');
    const nameEl = document.createElement('strong');
    nameEl.className = 'ata-onduty-name';
    nameEl.textContent = rec.personnelName || 'Officer';
    nameRow.append(liveDot, nameEl);

    const elapsedVal = document.createElement('span');
    elapsedVal.className = 'ata-onduty-elapsed ata-mono ata-inline-icon-row';
    elapsedVal.innerHTML =
      '<svg class="ata-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>';
    const elapsedMins = item.startMs ? Math.max(1, Math.round((nowMs - item.startMs) / 60000)) : 0;
    const elapsedText = document.createElement('strong');
    elapsedText.textContent = formatDurationMinutes(elapsedMins);
    elapsedVal.appendChild(elapsedText);

    topRow.append(nameRow, elapsedVal);

    const codeNorm = String(rec.personnelCode || '').trim().toLowerCase();
    const idNorm = String(rec.personnelId || '').trim().toLowerCase();
    const knownUsers =
      Array.isArray(ataState.usersDirectory) && ataState.usersDirectory.length > 0
        ? ataState.usersDirectory
        : loadUsersDirectory();
    const dirUser = knownUsers.find((u) => {
      const uCode = String(u.personnelCode || '').trim().toLowerCase();
      const uId = String(u.id || '').trim().toLowerCase();
      return (codeNorm && uCode === codeNorm) || (idNorm && uId === idNorm);
    }) || null;
    const rankValue = String(rec.designation || dirUser?.designation || '').trim();
    const rawCode = String(rec.personnelCode || '').trim();
    const clValue = rawCode ? (rawCode.toUpperCase().startsWith('CL') ? rawCode.toUpperCase() : `CL${rawCode}`) : '';
    const zoneValue = String(rec.dutyPost || dirUser?.dutyPost || '--').trim();

    const metaRow = document.createElement('div');
    metaRow.className = 'ata-onduty-sub ata-onduty-meta-row ata-mono';
    const makeChip = (svgPath, text) => {
      const chip = document.createElement('span');
      chip.className = 'ata-onduty-meta-item';
      chip.innerHTML = svgPath;
      const span = document.createElement('span');
      span.className = 'ata-trunc';
      span.textContent = text;
      chip.appendChild(span);
      return chip;
    };
    if (rankValue) {
      metaRow.appendChild(
        makeChip(
          '<svg class="ata-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
          rankValue
        )
      );
    }
    if (clValue) {
      metaRow.appendChild(
        makeChip(
          '<svg class="ata-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/></svg>',
          clValue
        )
      );
    }
    if (zoneValue) {
      metaRow.appendChild(
        makeChip(
          '<svg class="ata-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>',
          zoneValue
        )
      );
    }

    const detailsRow = document.createElement('div');
    detailsRow.className = 'ata-onduty-details ata-onduty-details-inline';

    const inTimeWrap = document.createElement('div');
    inTimeWrap.className = 'ata-onduty-in-meta ata-mono';
    inTimeWrap.innerHTML =
      '<svg class="ata-mini-icon ata-icon-in" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>';
    const inVal = document.createElement('span');
    const inParts = [];
    if (rec.checkInTime) inParts.push(rec.checkInTime);
    if (rec.dateKey) inParts.push(formatDisplayDate(rec.dateKey));
    inVal.textContent = inParts.join(' · ') || '--';
    inTimeWrap.append(inVal);

    const inLocWrap = document.createElement('div');
    inLocWrap.className = 'ata-onduty-loc';
    inLocWrap.appendChild(
      buildLocationNode(
        rec.checkInLat,
        rec.checkInLng,
        'In Location',
        rec.checkInLocationName || rec.checkInAddress || rec.dutyPost
      )
    );

    detailsRow.append(inTimeWrap, inLocWrap);
    body.append(topRow, metaRow, detailsRow);
    row.appendChild(body);
    ataEls.onDutyList.appendChild(row);
  });
}

function populateFilterOptions() {
  const all = getAllRecords();
  const officerMap = new Map();
  const zoneMap = new Map();
  const adminKeys = new Set();

  const registerZone = (rawZone) => {
    const zClean = String(rawZone || '').trim();
    if (!zClean || zClean === '--') return '';
    const zKey = normalizeAtaZoneKey(zClean);
    if (!zKey) return '';
    if (!zoneMap.has(zKey)) {
      const matched = ALLOWED_ATA_OFFICER_ZONES.find(
        (z) => normalizeAtaZoneKey(z) === zKey
      );
      zoneMap.set(zKey, matched || zClean);
    }
    return zKey;
  };

  // Seed canonical officer zones first so dropdown labels stay consistent
  ALLOWED_ATA_OFFICER_ZONES.forEach((z) => registerZone(z));

  const directorySource =
    Array.isArray(ataState.usersDirectory) && ataState.usersDirectory.length > 0
      ? ataState.usersDirectory
      : loadUsersDirectory();

  // 1) Users Directory is the canonical single source of truth for each officer's assigned zone
  (directorySource || []).forEach((usr) => {
    if (!usr) return;
    const code = String(usr.personnelCode || usr.username || usr.usernameKey || '').trim();
    const name = String(usr.fullName || usr.displayName || code).trim();
    if (!code && !name) return;
    const uRec = {
      personnelCode: code,
      personnelName: name,
      dutyPost: String(usr.dutyPost || '').trim()
    };
    const oKey = getOfficerIdentityKey(uRec);
    if (isPrivilegedStaffRole(usr.role)) {
      adminKeys.add(oKey);
      return;
    }
    const resolvedZone = resolveAtaOfficerZone(usr.dutyPost);
    const zKey = resolvedZone ? registerZone(resolvedZone) : '';
    officerMap.set(oKey, {
      key: oKey,
      name: name || `CL# ${code}`,
      code,
      zoneKey: zKey,
      fromDirectory: true,
      latestSortKey: ''
    });
  });

  // 2) Attendance records: register any extra zones, and for unlisted non-admin officers keep only their latest zone
  all.forEach((rec) => {
    const zKey = registerZone(rec.dutyPost || '');
    const oKey = getOfficerIdentityKey(rec);
    if (adminKeys.has(oKey)) return;
    const recSortKey = `${String(rec.dateKey || '')} ${String(rec.updatedAt || rec.createdAt || rec.checkInTime || '')}`;
    const existing = officerMap.get(oKey);
    if (!existing) {
      officerMap.set(oKey, {
        key: oKey,
        name: rec.personnelName || `CL# ${rec.personnelCode}`,
        code: rec.personnelCode || '',
        zoneKey: zKey,
        fromDirectory: false,
        latestSortKey: recSortKey
      });
      return;
    }
    if (!existing.name && rec.personnelName) existing.name = rec.personnelName;
    if (!existing.code && rec.personnelCode) existing.code = rec.personnelCode;
    // Never override a directory officer's assigned zone with historical attendance records
    if (!existing.fromDirectory && zKey && recSortKey >= existing.latestSortKey) {
      existing.zoneKey = zKey;
      existing.latestSortKey = recSortKey;
    }
  });

  // 3) Include local profile only if missing from both directory and admin list
  if (ataState.store.profile && (ataState.store.profile.personnelCode || ataState.store.profile.fullName)) {
    const p = ataState.store.profile;
    const pRec = {
      personnelCode: p.personnelCode || '',
      personnelName: p.fullName || '',
      dutyPost: p.dutyPost || ''
    };
    const oKey = getOfficerIdentityKey(pRec);
    if (!adminKeys.has(oKey) && !officerMap.has(oKey)) {
      const zKey = registerZone(p.dutyPost || '');
      officerMap.set(oKey, {
        key: oKey,
        name: p.fullName || `CL# ${p.personnelCode}`,
        code: p.personnelCode || '',
        zoneKey: zKey,
        fromDirectory: false,
        latestSortKey: ''
      });
    }
  }

  if (ataEls.filterZone) {
    const prevZ = normalizeAtaZoneKey(ataState.filters.zone);
    const sortedZones = Array.from(zoneMap.entries()).sort((a, b) => a[1].localeCompare(b[1]));
    ataEls.filterZone.replaceChildren();
    const allZOpt = document.createElement('option');
    allZOpt.value = '';
    allZOpt.textContent = t('ata.filter.allZones');
    ataEls.filterZone.appendChild(allZOpt);
    sortedZones.forEach(([zKey, zLabel]) => {
      const opt = document.createElement('option');
      opt.value = zKey;
      opt.textContent = zLabel;
      ataEls.filterZone.appendChild(opt);
    });
    ataEls.filterZone.value = prevZ && zoneMap.has(prevZ) ? prevZ : '';
    ataState.filters.zone = ataEls.filterZone.value;
  }

  if (ataEls.filterOfficer) {
    const prev = ataState.filters.officer;
    const selectedZone = normalizeAtaZoneKey(ataState.filters.zone);
    const sortedOfficers = Array.from(officerMap.values())
      .filter((off) => !selectedZone || off.zoneKey === selectedZone)
      .sort((a, b) => a.name.localeCompare(b.name));
    ataEls.filterOfficer.replaceChildren();
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = t('ata.filter.allOfficers');
    ataEls.filterOfficer.appendChild(allOpt);
    sortedOfficers.forEach((off) => {
      const opt = document.createElement('option');
      opt.value = off.key;
      opt.textContent = off.code ? `${off.name} (CL# ${off.code})` : off.name;
      ataEls.filterOfficer.appendChild(opt);
    });
    const isPrevValid = sortedOfficers.some((off) => off.key === prev);
    ataEls.filterOfficer.value = isPrevValid ? prev : '';
    ataState.filters.officer = ataEls.filterOfficer.value;
  }

  if (ataEls.filterMonth && ataEls.filterMonth.value !== ataState.filters.month) {
    ataEls.filterMonth.value = ataState.filters.month;
  }
}

function getSelectedOfficerLabel() {
  if (!ataState.filters.officer) return t('ata.filter.allOfficers');
  const opt = ataEls.filterOfficer?.selectedOptions?.[0];
  return (opt && opt.textContent) || ataState.filters.officer;
}

function getSelectedZoneLabel() {
  if (!ataState.filters.zone) return t('ata.filter.allZones');
  const opt = ataEls.filterZone?.selectedOptions?.[0];
  return (opt && opt.textContent) || ataState.filters.zone;
}

function appendAttendanceTableRow(tbody, item, idx) {
  const rec = item.record;
  const tr = document.createElement('tr');

  const tdSl = document.createElement('td');
  tdSl.className = 'ata-mono';
  tdSl.dataset.col = 'sl';
  tdSl.dataset.label = t('att.col.sl');
  tdSl.textContent = String(idx + 1);

  const tdDate = document.createElement('td');
  tdDate.className = 'ata-mono';
  tdDate.dataset.col = 'date';
  tdDate.dataset.label = t('att.col.date');
  const dateWrap = document.createElement('span');
  dateWrap.className = 'ata-inline-icon-row';
  dateWrap.innerHTML =
    '<svg class="ata-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>';
  const dateText = document.createElement('span');
  dateText.textContent = formatDisplayDate(rec.dateKey);
  dateWrap.appendChild(dateText);
  tdDate.appendChild(dateWrap);

  const tdOfficer = document.createElement('td');
  tdOfficer.dataset.col = 'officer';
  tdOfficer.dataset.label = t('ata.col.officer');
  const offName = document.createElement('div');
  offName.className = 'ata-cell-strong';
  offName.textContent = rec.personnelName || 'Officer';
  const offSub = document.createElement('div');
  offSub.className = 'ata-cell-sub ata-mono';
  offSub.textContent = rec.personnelCode ? `CL# ${rec.personnelCode}` : '--';
  tdOfficer.append(offName, offSub);

  const tdZone = document.createElement('td');
  tdZone.dataset.col = 'zone';
  tdZone.dataset.label = t('ata.col.zone');
  const zoneWrap = document.createElement('span');
  zoneWrap.className = 'ata-inline-icon-row ata-inline-icon-end-sm';
  zoneWrap.innerHTML =
    '<svg class="ata-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
  const zoneText = document.createElement('span');
  zoneText.className = 'ata-trunc';
  zoneText.textContent = rec.dutyPost || '--';
  zoneWrap.appendChild(zoneText);
  tdZone.appendChild(zoneWrap);

  const tdIn = document.createElement('td');
  tdIn.className = 'ata-mono';
  tdIn.dataset.col = 'in';
  tdIn.dataset.label = t('att.col.inTime');
  const inCell = document.createElement('div');
  inCell.className = 'ata-time-loc-cell';
  const inWrap = document.createElement('span');
  inWrap.className = 'ata-inline-icon-row';
  inWrap.innerHTML =
    '<svg class="ata-mini-icon ata-icon-in" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>';
  const inText = document.createElement('span');
  inText.textContent = rec.checkInTime || '--';
  inWrap.appendChild(inText);
  const inLocWrap = document.createElement('div');
  inLocWrap.className = 'ata-cell-loc';
  inLocWrap.appendChild(
    buildLocationNode(
      rec.checkInLat,
      rec.checkInLng,
      'In Location',
      rec.checkInLocationName || rec.checkInAddress || rec.dutyPost
    )
  );
  inCell.append(inWrap, inLocWrap);
  tdIn.appendChild(inCell);

  const tdOut = document.createElement('td');
  tdOut.className = 'ata-mono';
  tdOut.dataset.col = 'out';
  tdOut.dataset.label = t('att.col.outTime');
  const outCell = document.createElement('div');
  outCell.className = 'ata-time-loc-cell ata-time-loc-end-sm';
  const outWrap = document.createElement('span');
  outWrap.className = 'ata-inline-icon-row ata-inline-icon-end-sm';
  outWrap.innerHTML =
    '<svg class="ata-mini-icon ata-icon-out" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>';
  const outText = document.createElement('span');
  outText.textContent = rec.checkOutTime || '--';
  outWrap.appendChild(outText);
  const outLocWrap = document.createElement('div');
  outLocWrap.className = 'ata-cell-loc';
  outLocWrap.appendChild(
    buildLocationNode(
      rec.checkOutLat,
      rec.checkOutLng,
      'Out Location',
      rec.checkOutLocationName || rec.checkOutAddress || rec.dutyPost
    )
  );
  outCell.append(outWrap, outLocWrap);
  tdOut.appendChild(outCell);

  const tdDur = document.createElement('td');
  tdDur.className = 'ata-mono';
  tdDur.dataset.col = 'dur';
  tdDur.dataset.label = t('att.col.totalDuty');
  const durWrap = document.createElement('span');
  durWrap.className = 'ata-inline-icon-row';
  durWrap.innerHTML =
    '<svg class="ata-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>';
  const durText = document.createElement('span');
  durText.textContent = item.dutyMinutes > 0 ? formatDurationMinutes(item.dutyMinutes) : '--';
  durWrap.appendChild(durText);
  tdDur.appendChild(durWrap);

  const tdRem = document.createElement('td');
  tdRem.dataset.col = 'rem';
  tdRem.dataset.label = t('att.col.remarks');
  tdRem.className =
    item.remarkKind === 'active'
      ? 'ata-status-active'
      : item.remarkKind === 'warn'
      ? 'ata-status-warn'
      : 'ata-status-ok';
  const remBadge = document.createElement('span');
  remBadge.className = `ata-rem-pill ata-rem-${item.remarkKind || 'ok'}`;
  remBadge.innerHTML =
    item.remarkKind === 'active'
      ? '<span class="ata-live-dot" aria-hidden="true"></span>'
      : item.remarkKind === 'warn'
      ? '<svg class="ata-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" aria-hidden="true"><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/></svg>'
      : '<svg class="ata-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
  const remText = document.createElement('span');
  remText.textContent = item.remarkText;
  remBadge.appendChild(remText);
  tdRem.appendChild(remBadge);

  const tdPic = document.createElement('td');
  tdPic.className = 'att-pic-col';
  tdPic.dataset.col = 'pic';
  tdPic.dataset.label = 'Picture';
  const picPair = document.createElement('div');
  picPair.className = 'att-pic-pair';
  const inPhotoBtn = buildPhotoLinkNode(
    rec.checkInPhotoUrl,
    'In',
    `${rec.personnelName || 'Officer'} — Check-In`,
    `${formatDisplayDate(rec.dateKey)} ${rec.checkInTime || ''}`.trim()
  );
  const outPhotoBtn = buildPhotoLinkNode(
    rec.checkOutPhotoUrl,
    'Out',
    `${rec.personnelName || 'Officer'} — Check-Out`,
    `${formatDisplayDate(rec.dateKey)} ${rec.checkOutTime || ''}`.trim()
  );
  if (inPhotoBtn) picPair.appendChild(inPhotoBtn);
  if (outPhotoBtn) picPair.appendChild(outPhotoBtn);
  if (picPair.childNodes.length > 0) {
    tdPic.appendChild(picPair);
  } else {
    tdPic.textContent = '--';
  }

  tr.append(tdSl, tdDate, tdOfficer, tdZone, tdIn, tdOut, tdDur, tdPic, tdRem);
  tbody.appendChild(tr);
}

function syncRecentLogsExpandUi() {
  if (ataEls.recentLogsBody) {
    ataEls.recentLogsBody.classList.remove('hidden');
  }
}

function renderRecentLogs() {
  const all = getAllRecords().map(classifyAttendanceRecord);
  const limit = Math.max(4, Number(ataState.recentVisibleLimit) || 4);
  const recent = all.slice(0, limit);

  if (ataEls.recentCountPill) {
    ataEls.recentCountPill.textContent = String(all.length);
  }

  if (ataEls.recentMeta) {
    ataEls.recentMeta.textContent = t('ata.recent.metaLine', {
      total: all.length
    });
  }

  syncRecentLogsExpandUi();

  if (ataEls.recentLoadMoreBtn) {
    const remaining = all.length - recent.length;
    ataEls.recentLoadMoreBtn.classList.toggle('hidden', remaining <= 0);
    if (remaining > 0) {
      const nextBatch = Math.min(4, remaining);
      const baseLabel = t('ata.recent.showMore') || 'Show More';
      const lblEl = ataEls.recentLoadMoreLabel || ataEls.recentLoadMoreBtn;
      lblEl.textContent = `${baseLabel} (+${nextBatch})`;
    }
  }

  if (!ataEls.recentTbody) return;
  ataEls.recentTbody.replaceChildren();

  if (recent.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 9;
    td.className = 'ata-table-empty-cell';
    td.textContent = t('ata.recent.empty');
    tr.appendChild(td);
    ataEls.recentTbody.appendChild(tr);
    return;
  }

  recent.forEach((item, idx) => {
    appendAttendanceTableRow(ataEls.recentTbody, item, idx);
  });
}

function getAuditLogsFromSource() {
  const api = typeof window !== 'undefined' ? window.g4sMasterlogsApi : null;
  if (api && typeof api.getLogs === 'function') {
    return api.getLogs();
  }
  try {
    const raw = localStorage.getItem('g4s_cumilla_masterlogs_v1');
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item) => item && typeof item === 'object' && item.id)
        .sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0));
    }
  } catch (_) {
    // Ignore storage read errors
  }
  return [];
}

function formatAuditDateTime(ms, isoStr) {
  const api = typeof window !== 'undefined' ? window.g4sMasterlogsApi : null;
  if (api && typeof api.formatDisplayDateTime === 'function') {
    return api.formatDisplayDateTime(ms, isoStr);
  }
  const d = new Date(ms || isoStr || Date.now());
  if (Number.isNaN(d.getTime())) {
    return { datePart: '--', timePart: '--' };
  }
  return {
    datePart: d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    timePart: d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })
  };
}

function syncAuditLogsExpandUi() {
  const expanded = Boolean(ataState.auditExpanded);
  if (ataEls.auditToggleBtn) {
    ataEls.auditToggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    ataEls.auditToggleBtn.classList.toggle('is-expanded', expanded);
  }
  if (ataEls.auditLogsBody) {
    ataEls.auditLogsBody.classList.toggle('hidden', !expanded);
  }
  if (ataEls.auditToggleLabel) {
    ataEls.auditToggleLabel.textContent = expanded
      ? (t('ata.audit.collapse') || 'Collapse')
      : (t('ata.audit.expand') || 'Expand');
  }
}

function renderAuditLogs() {
  syncAuditLogsExpandUi();
  if (!ataEls.auditList) return;

  const allLogs = getAuditLogsFromSource();
  const q = String(ataState.auditFilters.search || '').trim().toLowerCase();
  const sourceFilter = ataState.auditFilters.source || 'all';
  const categoryFilter = ataState.auditFilters.category || 'all';

  const filtered = allLogs.filter((item) => {
    const itemSource = String(item.source || 'web').toLowerCase() === 'android-app' ? 'android-app' : 'web';
    if (sourceFilter !== 'all' && itemSource !== sourceFilter) return false;
    if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
    if (q) {
      const metaText = item.meta ? Object.values(item.meta).join(' ') : '';
      const haystack = `${item.module || ''} ${item.action || ''} ${item.actor || ''} ${item.actorRole || ''} ${item.target || ''} ${item.details || ''} ${item.dateKey || ''} ${itemSource} ${metaText}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  if (ataEls.auditCountPill) {
    ataEls.auditCountPill.textContent = String(filtered.length);
  }

  const api = typeof window !== 'undefined' ? window.g4sMasterlogsApi : null;
  if (ataEls.auditMeta) {
    ataEls.auditMeta.textContent = t('ata.recent.metaLine', {
      total: filtered.length
    });
  }

  if (ataEls.auditRefreshBtn) {
    ataEls.auditRefreshBtn.disabled = Boolean(api?.isSyncing?.());
  }

  const slice = filtered.slice(0, ataState.auditVisibleLimit);
  ataEls.auditList.replaceChildren();

  if (slice.length === 0) {
    if (ataEls.auditEmpty) ataEls.auditEmpty.classList.remove('hidden');
    if (ataEls.auditLoadMoreBtn) ataEls.auditLoadMoreBtn.classList.add('hidden');
    return;
  }

  if (ataEls.auditEmpty) ataEls.auditEmpty.classList.add('hidden');

  slice.forEach((item) => {
    const dt = formatAuditDateTime(item.createdAtMs, item.timestamp);
    const itemSource = String(item.source || 'web').toLowerCase() === 'android-app' ? 'android-app' : 'web';
    const catMeta = api?.getCategoryMeta?.(item.category) || { tone: 'slate' };
    const catLabel = api?.getCategoryLabel?.(item.category) || item.module || item.category || 'System';
    const statusLabel = api?.getStatusLabel?.(item.status) || item.status || 'Info';
    const roleLabel = String(item.actorRole || 'user').toUpperCase();

    const row = document.createElement('div');
    row.className = 'ata-audit-row';
    row.dataset.logId = item.id;
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-label', `Inspect ${item.action || 'Masterlog'}`);

    const top = document.createElement('div');
    top.className = 'ata-audit-row-top';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'ata-audit-title-group';

    const actionEl = document.createElement('strong');
    actionEl.className = 'ata-audit-action';
    actionEl.textContent = item.action || 'Event';

    const statusBadge = document.createElement('span');
    statusBadge.className = `mlog-status-badge is-${item.status || 'info'}`;
    statusBadge.textContent = statusLabel;

    const sourceBadge = document.createElement('span');
    sourceBadge.className = `ata-audit-source-badge ${itemSource === 'android-app' ? 'is-app' : 'is-web'}`;
    sourceBadge.innerHTML =
      itemSource === 'android-app'
        ? '<svg class="ata-audit-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg><span>App</span>'
        : '<svg class="ata-audit-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="3" y1="12" x2="21" y2="12"/><path d="M12 3a14 14 0 0 1 0 18"/><path d="M12 3a14 14 0 0 0 0 18"/></svg><span>Web</span>';

    titleGroup.append(actionEl, statusBadge, sourceBadge);

    const timeEl = document.createElement('span');
    timeEl.className = 'ata-audit-time ata-mono';
    timeEl.innerHTML =
      '<svg class="ata-audit-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>';
    const timeText = document.createElement('span');
    timeText.textContent = `${dt.timePart} · ${dt.datePart}`;
    timeEl.appendChild(timeText);

    top.append(titleGroup, timeEl);

    const sub = document.createElement('div');
    sub.className = 'ata-audit-row-meta';

    const catBadge = document.createElement('span');
    catBadge.className = `mlog-cat-badge is-${catMeta.tone || 'slate'}`;
    catBadge.textContent = catLabel;

    const actorSpan = document.createElement('span');
    actorSpan.className = 'ata-audit-actor';
    actorSpan.innerHTML =
      '<svg class="ata-audit-mini-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
    const actorText = document.createElement('span');
    actorText.textContent = `${item.actor || 'User'} (${roleLabel})`;
    actorSpan.appendChild(actorText);

    sub.append(catBadge, actorSpan);

    if (item.target) {
      const targetSpan = document.createElement('span');
      targetSpan.className = 'ata-audit-target';
      targetSpan.textContent = `→ ${item.target}`;
      sub.appendChild(targetSpan);
    }

    row.append(top, sub);

    if (item.details) {
      const detailsEl = document.createElement('p');
      detailsEl.className = 'ata-audit-details';
      detailsEl.textContent = item.details;
      row.appendChild(detailsEl);
    }

    ataEls.auditList.appendChild(row);
  });

  if (ataEls.auditLoadMoreBtn) {
    const remaining = filtered.length - slice.length;
    ataEls.auditLoadMoreBtn.classList.toggle('hidden', remaining <= 0);
    if (remaining > 0) {
      const baseLabel = t('ata.audit.showMore') || 'Show More';
      const lblEl = ataEls.auditLoadMoreLabel || ataEls.auditLoadMoreBtn;
      lblEl.textContent = `${baseLabel} (${remaining})`;
    }
  }
}

function renderReportScopeMeta() {
  if (!ataEls.reportScopeMeta) return;
  const officerLabel = getSelectedOfficerLabel();
  const zoneLabel = getSelectedZoneLabel();
  const periodLabel = formatMonthLabel(ataState.filters.month);
  const modeLabel = ataState.filters.reportMode === 'individual'
    ? 'Individual Files'
    : 'Combined File';
  ataEls.reportScopeMeta.textContent = `${periodLabel} · ${zoneLabel} · ${officerLabel} · ${modeLabel}`;
}

/* ---------- Report Generation (PDF, DOC, CSV, Print, Mail) ---------- */

function groupRecordsByOfficer(records) {
  const map = new Map();
  (records || []).forEach((item) => {
    const rec = item.record;
    const key = getOfficerIdentityKey(rec);
    if (!map.has(key)) {
      map.set(key, {
        key,
        name: rec.personnelName || (rec.personnelCode ? `CL# ${rec.personnelCode}` : 'Officer'),
        code: rec.personnelCode || '',
        zone: rec.dutyPost || '--',
        records: []
      });
    }
    map.get(key).records.push(item);
  });

  return Array.from(map.values())
    .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code))
    .map((group) => ({
      ...group,
      summary: summarizeClassified(group.records)
    }));
}

function buildReportData({ everyone = false } = {}) {
  const rawRecords = getFilteredClassifiedRecords({
    ignoreOfficerAndSearch: everyone,
    ignoreZone: false
  });
  const officerGroups = groupRecordsByOfficer(rawRecords);
  const reportMode = ataState.filters.reportMode === 'individual' ? 'individual' : 'combined';
  // Order records sequentially user-by-user in combined mode
  const records = reportMode === 'combined' && officerGroups.length > 0
    ? officerGroups.flatMap((g) => g.records)
    : rawRecords;
  const sum = summarizeClassified(records);
  const periodLabel = formatMonthLabel(ataState.filters.month);
  const isSingleOfficer = !everyone && Boolean(ataState.filters.officer);
  const hasZoneFilter = Boolean(ataState.filters.zone);
  const selectedZoneLabel = getSelectedZoneLabel();

  let scopeName = hasZoneFilter
    ? `${t('ata.pdf.allPersonnel')} (${selectedZoneLabel})`
    : t('ata.pdf.allPersonnel');
  let scopeCode = hasZoneFilter ? selectedZoneLabel : t('ata.pdf.branchWide');
  let scopeZone = selectedZoneLabel;
  let titleText = t('ata.pdf.branchDocTitle');

  if (isSingleOfficer) {
    const firstRec = records[0]?.record;
    const selectedLabel = getSelectedOfficerLabel();
    scopeName = firstRec?.personnelName || selectedLabel;
    scopeCode = firstRec?.personnelCode ? `CL# ${firstRec.personnelCode}` : '--';
    if (!hasZoneFilter && firstRec?.dutyPost) {
      scopeZone = firstRec.dutyPost;
    }
    titleText = t('ata.pdf.userDocTitle');
  }

  return {
    records,
    officerGroups,
    reportMode,
    summary: sum,
    periodLabel,
    isSingleOfficer,
    scopeName,
    scopeCode,
    scopeZone,
    titleText
  };
}

function populatePdfSheet({ everyone = false, overrideData = null } = {}) {
  const data = overrideData || buildReportData({ everyone });

  if (ataEls.pdfTitle) ataEls.pdfTitle.textContent = data.titleText;
  if (ataEls.pdfPeriod) ataEls.pdfPeriod.textContent = `${t('ata.pdf.lblPeriod')}: ${data.periodLabel}`;
  if (ataEls.pdfScopeName) ataEls.pdfScopeName.textContent = data.scopeName;
  if (ataEls.pdfScopeCode) ataEls.pdfScopeCode.textContent = data.scopeCode;
  if (ataEls.pdfScopeZone) ataEls.pdfScopeZone.textContent = data.scopeZone;
  if (ataEls.pdfScopeOfficers) ataEls.pdfScopeOfficers.textContent = String(data.summary.officerCount);
  if (ataEls.pdfScopePeriod) ataEls.pdfScopePeriod.textContent = data.periodLabel;

  if (ataEls.pdfSumShifts) ataEls.pdfSumShifts.textContent = String(data.summary.shiftCount);
  if (ataEls.pdfSumCompleted) ataEls.pdfSumCompleted.textContent = String(data.summary.completedCount);
  if (ataEls.pdfSumHours) ataEls.pdfSumHours.textContent = data.summary.totalHoursFormatted;
  if (ataEls.pdfSumExceptions) ataEls.pdfSumExceptions.textContent = String(data.summary.exceptionCount);

  if (ataEls.pdfGeneratedAt) {
    const nowStr = new Date().toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
    ataEls.pdfGeneratedAt.textContent = t('att.pdf.generatedPrefix', { date: nowStr });
  }

  if (ataEls.pdfTableBody) {
    ataEls.pdfTableBody.replaceChildren();
    if (data.records.length === 0) {
      const tr = document.createElement('tr');
      tr.className = 'att-row-empty';
      const td = document.createElement('td');
      td.colSpan = 9;
      td.textContent = t('ata.report.empty');
      tr.appendChild(td);
      ataEls.pdfTableBody.appendChild(tr);
    } else {
      data.records.forEach((item, idx) => {
        const rec = item.record;
        const tr = document.createElement('tr');

        const tdSl = document.createElement('td');
        tdSl.className = 'att-pdf-mono';
        tdSl.textContent = String(idx + 1);

        const tdDate = document.createElement('td');
        tdDate.textContent = formatDisplayDate(rec.dateKey);

        const tdOff = document.createElement('td');
        tdOff.textContent = rec.personnelCode ? `${rec.personnelName} (${rec.personnelCode})` : rec.personnelName;

        const tdZone = document.createElement('td');
        tdZone.textContent = rec.dutyPost || '--';

        const tdIn = document.createElement('td');
        tdIn.className = 'att-pdf-mono';
        tdIn.textContent = rec.checkInTime || '--';

        const tdOut = document.createElement('td');
        tdOut.className = 'att-pdf-mono';
        tdOut.textContent = rec.checkOutTime || '--';

        const tdDur = document.createElement('td');
        tdDur.className = 'att-pdf-mono';
        tdDur.textContent = item.dutyMinutes > 0 ? formatDurationMinutes(item.dutyMinutes) : '--';

        const tdPic = document.createElement('td');
        tdPic.className = 'att-pic-col';
        const picPair = document.createElement('div');
        picPair.className = 'att-pic-pair';
        const inBtn = buildPhotoLinkNode(
          rec.checkInPhotoUrl,
          'In',
          `${rec.personnelName || 'Officer'} — Check-In`,
          `${formatDisplayDate(rec.dateKey)} ${rec.checkInTime || ''}`.trim(),
          { eager: true }
        );
        const outBtn = buildPhotoLinkNode(
          rec.checkOutPhotoUrl,
          'Out',
          `${rec.personnelName || 'Officer'} — Check-Out`,
          `${formatDisplayDate(rec.dateKey)} ${rec.checkOutTime || ''}`.trim(),
          { eager: true }
        );
        if (inBtn) picPair.appendChild(inBtn);
        if (outBtn) picPair.appendChild(outBtn);
        if (picPair.childNodes.length > 0) {
          tdPic.appendChild(picPair);
        } else {
          tdPic.textContent = '--';
        }

        const tdRem = document.createElement('td');
        tdRem.className = `att-pdf-${item.remarkKind}`;
        tdRem.textContent = item.remarkText;

        tr.append(tdSl, tdDate, tdOff, tdZone, tdIn, tdOut, tdDur, tdPic, tdRem);
        ataEls.pdfTableBody.appendChild(tr);
      });
    }
  }

  return data;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function downloadBlobInBrowser(blob, fileName) {
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 8000);
}

async function loadLogoDataUrl() {
  if (!ataLogoDataUrlPromise) {
    ataLogoDataUrlPromise = (async () => {
      const candidates = [
        './assets/aistudio/images__1__44af763e.png'
      ];
      for (const src of candidates) {
        try {
          const resp = await fetch(src);
          if (!resp.ok) continue;
          const blob = await resp.blob();
          return await blobToDataUrl(blob);
        } catch (_) {
          // Try next
        }
      }
      return '';
    })();
  }
  const res = await ataLogoDataUrlPromise;
  if (!res) ataLogoDataUrlPromise = null;
  return res;
}

async function resolveAdminPhotoDataUrl(rawUrl, size = 240) {
  const url = String(rawUrl || '').trim();
  if (!url) return '';
  if (url.startsWith('data:image/')) return url;

  const fileId = extractDriveFileId(url);
  const cacheKey = fileId ? `drive:${fileId}:w${size}` : `url:${url}`;
  if (ataImageDataUrlCache.has(cacheKey)) {
    return ataImageDataUrlCache.get(cacheKey);
  }

  const fetchSrc = fileId
    ? `/api/drive-image?id=${encodeURIComponent(fileId)}&sz=${size}`
    : url;

  try {
    const resp = await fetch(fetchSrc);
    if (resp.ok) {
      const ct = String(resp.headers.get('content-type') || '').toLowerCase();
      if (!ct || ct.startsWith('image/')) {
        const blob = await resp.blob();
        const dataUrl = await blobToDataUrl(blob);
        if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
          ataImageDataUrlCache.set(cacheKey, dataUrl);
          return dataUrl;
        }
      }
    }
  } catch (_) {
    // Fall back to direct URL loading in browser
  }
  return '';
}

function waitForAdminImgReady(img, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (img.complete && img.naturalWidth > 0) {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {}).finally(resolve);
      } else {
        resolve();
      }
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (img.naturalWidth > 0 && typeof img.decode === 'function') {
        img.decode().catch(() => {}).finally(resolve);
      } else {
        resolve();
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    img.addEventListener('load', finish, { once: true });
    img.addEventListener('error', finish, { once: true });
  });
}

async function prepareAdminSheetImages(rootEl) {
  if (!rootEl) return;
  const logoDataUrl = await loadLogoDataUrl();
  const imgs = Array.from(rootEl.querySelectorAll('img'));
  await Promise.all(
    imgs.map(async (img) => {
      img.loading = 'eager';
      img.decoding = 'sync';
      if (img.classList.contains('att-pdf-logo-img')) {
        if (logoDataUrl && img.src !== logoDataUrl) {
          img.src = logoDataUrl;
        } else if (!img.getAttribute('src')) {
          img.src = './assets/aistudio/images__1__44af763e.png';
        }
        await waitForAdminImgReady(img, 2500);
        return;
      }

      const rawUrl = img.dataset.rawUrl || img.getAttribute('src') || '';
      const resolvedDataUrl = await resolveAdminPhotoDataUrl(rawUrl, 240);
      if (resolvedDataUrl) {
        img.src = resolvedDataUrl;
      }
      await waitForAdminImgReady(img, 3500);
      if (!img.complete || img.naturalWidth === 0) {
        const btn = img.closest('.ata-photo-thumb-btn');
        if (btn) {
          btn.replaceChildren();
          btn.classList.add('ata-photo-link');
          btn.textContent = img.dataset.fallbackLabel || 'Photo';
        }
      }
    })
  );
}

function buildOfficerReportData(group, baseData) {
  return {
    records: group.records,
    officerGroups: [group],
    reportMode: 'individual',
    summary: group.summary,
    periodLabel: baseData.periodLabel,
    isSingleOfficer: true,
    scopeName: group.name,
    scopeCode: group.code ? `CL# ${group.code}` : '--',
    scopeZone: group.zone || baseData.scopeZone || '--',
    titleText: t('ata.pdf.userDocTitle')
  };
}

async function capturePdfSheetCanvas(sheetData) {
  populatePdfSheet({ overrideData: sheetData });

  if (document.fonts && document.fonts.ready) {
    try {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 150))]);
    } catch (_) {
      // Proceed even if fonts readiness rejects
    }
  }

  const stage = document.createElement('div');
  stage.className = 'att-a4-pdf-stage';
  const clone = ataEls.pdfSheet.cloneNode(true);
  clone.removeAttribute('id');
  clone.classList.remove('ata-print-only');
  clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  stage.appendChild(clone);
  document.body.appendChild(stage);

  try {
    await prepareAdminSheetImages(stage);

    await new Promise((resolve) => requestAnimationFrame(resolve));

    return await window.html2canvas(stage, {
      scale: 1.65,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      width: stage.offsetWidth,
      height: stage.offsetHeight,
      windowWidth: stage.offsetWidth,
      removeContainer: true,
      imageTimeout: 3500
    });
  } finally {
    stage.remove();
  }
}

function addCanvasToPdfPage(doc, canvas) {
  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 10;
  const maxW = pageWidth - margin * 2;
  const maxH = pageHeight - margin * 2;
  const ratio = canvas.width / canvas.height;

  let renderW = maxW;
  let renderH = renderW / ratio;
  if (renderH > maxH) {
    renderH = maxH;
    renderW = renderH * ratio;
  }

  const x = (pageWidth - renderW) / 2;
  const y = margin;
  const imgData = canvas.toDataURL('image/jpeg', 0.92);
  doc.addImage(imgData, 'JPEG', x, y, renderW, renderH, undefined, 'FAST');
}

async function generateAdminPdfFile({ everyone = false, pdfTask = null } = {}) {
  if (typeof window.html2canvas !== 'function' || !window.jspdf || !window.jspdf.jsPDF) {
    throw new Error(t('att.err.pdfUnavailable'));
  }
  if (!ataEls.pdfSheet) {
    throw new Error(t('att.err.pdfFailed'));
  }

  const pdfProg = window.G4SPdfProgress;
  if (pdfTask) pdfTask.throwIfCancelled();

  const data = buildReportData({ everyone });
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true
  });

  if (data.reportMode === 'combined' && !data.isSingleOfficer && data.officerGroups.length > 1) {
    const total = data.officerGroups.length;
    for (let i = 0; i < total; i += 1) {
      if (pdfTask) {
        pdfTask.throwIfCancelled();
        pdfTask.update(14 + Math.round((i / total) * 74), `Rendering officer ${i + 1} of ${total}...`);
      }
      if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
      if (pdfTask) pdfTask.throwIfCancelled();
      if (i > 0) doc.addPage();
      const userData = buildOfficerReportData(data.officerGroups[i], data);
      const canvas = await capturePdfSheetCanvas(userData);
      if (pdfTask) pdfTask.throwIfCancelled();
      addCanvasToPdfPage(doc, canvas);
    }
  } else {
    if (pdfTask) pdfTask.update(34, 'Rendering A4 attendance sheet...');
    if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
    if (pdfTask) pdfTask.throwIfCancelled();
    const canvas = await capturePdfSheetCanvas(data);
    if (pdfTask) pdfTask.throwIfCancelled();
    addCanvasToPdfPage(doc, canvas);
  }

  if (pdfTask) {
    pdfTask.throwIfCancelled();
    pdfTask.update(90, 'Creating A4 PDF...');
  }

  const scopeSlug = data.isSingleOfficer
    ? sanitizeKey(data.scopeCode || data.scopeName)
    : (ataState.filters.zone ? sanitizeKey(getSelectedZoneLabel()) : 'All_Users_Combined');
  const monthSlug = ataState.filters.month || 'All_Months';
  const fileName = `G4S_Admin_Attendance_${scopeSlug}_${monthSlug}.pdf`;
  const pdfBlob = doc.output('blob');
  const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });
  return { pdfBlob, pdfFile, fileName, data };
}

async function generateIndividualPdfFiles({ everyone = false, pdfTask = null } = {}) {
  if (typeof window.html2canvas !== 'function' || !window.jspdf || !window.jspdf.jsPDF) {
    throw new Error(t('att.err.pdfUnavailable'));
  }
  if (!ataEls.pdfSheet) {
    throw new Error(t('att.err.pdfFailed'));
  }

  const pdfProg = window.G4SPdfProgress;
  if (pdfTask) pdfTask.throwIfCancelled();

  const data = buildReportData({ everyone });
  const { jsPDF } = window.jspdf;
  const monthSlug = ataState.filters.month || 'All_Months';
  const files = [];
  const total = data.officerGroups.length;

  for (let i = 0; i < total; i += 1) {
    if (pdfTask) {
      pdfTask.throwIfCancelled();
      pdfTask.update(14 + Math.round((i / Math.max(1, total)) * 72), `Creating PDF ${i + 1} of ${total}...`);
    }
    if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
    if (pdfTask) pdfTask.throwIfCancelled();

    const group = data.officerGroups[i];
    const userData = buildOfficerReportData(group, data);
    const canvas = await capturePdfSheetCanvas(userData);
    if (pdfTask) pdfTask.throwIfCancelled();

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true
    });
    addCanvasToPdfPage(doc, canvas);
    const userSlug = sanitizeKey(group.code || group.name || group.key);
    const fileName = `G4S_Attendance_${userSlug}_${monthSlug}.pdf`;
    const pdfBlob = doc.output('blob');
    const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });
    files.push({ pdfBlob, pdfFile, fileName, data: userData });
  }

  return { files, data };
}

async function handleSaveOrSharePdf({ everyone = false, mode = 'download' } = {}) {
  if (ataState.isBusyPdf) return;
  hideAtaBanner();
  ataState.isBusyPdf = true;
  const triggerBtn = mode === 'share' ? ataEls.actionShareBtn : ataEls.actionDownloadBtn;
  const labelEl = triggerBtn?.querySelector('span');
  const origLabel = labelEl ? labelEl.textContent : '';
  if (ataEls.actionShareBtn) ataEls.actionShareBtn.disabled = true;
  if (ataEls.actionDownloadBtn) ataEls.actionDownloadBtn.disabled = true;
  if (labelEl) labelEl.textContent = t('att.rep.preparingPdf');

  let pdfTask = null;
  try {
    const previewData = buildReportData({ everyone });
    if (previewData.records.length === 0) {
      showAtaBanner(t('ata.report.empty'), true);
      return;
    }

    const pdfProg = window.G4SPdfProgress;
    pdfTask = pdfProg && typeof pdfProg.start === 'function'
      ? pdfProg.start({
          title: 'Admin Attendance A4 PDF',
          detail: mode === 'share' ? 'Preparing Attendance report to share...' : 'Preparing Attendance report...',
          initialPct: 14
        })
      : null;

    if (previewData.reportMode === 'individual' && !previewData.isSingleOfficer && previewData.officerGroups.length > 1) {
      const { files } = await generateIndividualPdfFiles({ everyone, pdfTask });
      if (pdfTask) pdfTask.throwIfCancelled();
      if (pdfTask) pdfTask.finish('All PDFs Ready!');
      for (let i = 0; i < files.length; i += 1) {
        const f = files[i];
        if (pdfProg && typeof pdfProg.deliverFile === 'function') {
          await pdfProg.deliverFile({
            mode,
            blob: f.pdfBlob,
            fileName: f.fileName,
            mimeType: 'application/pdf',
            title: f.data?.titleText || 'Attendance Report',
            text: f.data?.periodLabel || ''
          });
        } else {
          downloadBlobInBrowser(f.pdfBlob, f.fileName);
        }
        if (i < files.length - 1) {
          await new Promise((r) => setTimeout(r, 80));
        }
      }
      showAtaBanner(`${mode === 'share' ? 'Prepared' : 'Downloaded'} ${files.length} individual PDF reports (1 per user).`);
      window.g4sRecordMasterlog?.({
        category: 'mail_reports',
        module: 'Attendance Admin Report',
        action: mode === 'share' ? 'Share Individual Attendance PDFs' : 'Export Individual Attendance PDFs',
        status: 'success',
        actorRole: getActiveActorRole(),
        target: `${files.length} PDF files`,
        details: `Exported ${files.length} individual Attendance PDF reports (${previewData.periodLabel}).`,
        meta: { count: String(files.length), method: 'pdf' }
      });
      return;
    }

    const { pdfBlob, fileName, data } = await generateAdminPdfFile({ everyone, pdfTask });
    if (pdfTask) pdfTask.throwIfCancelled();
    if (pdfTask) pdfTask.finish(mode === 'share' ? 'Ready to Share!' : 'PDF Ready!');

    let outcome = 'downloaded';
    if (pdfProg && typeof pdfProg.deliverFile === 'function') {
      outcome = await pdfProg.deliverFile({
        mode,
        blob: pdfBlob,
        fileName,
        mimeType: 'application/pdf',
        title: data.titleText,
        text: `${data.scopeName} · ${data.periodLabel}`
      });
    } else {
      downloadBlobInBrowser(pdfBlob, fileName);
    }

    if (outcome === 'downloaded') {
      showAtaBanner(t('att.rep.pdfSavedFallback', { file: fileName }));
    }
    window.g4sRecordMasterlog?.({
      category: 'mail_reports',
      module: 'Attendance Admin Report',
      action: mode === 'share' ? 'Share Attendance Admin PDF' : 'Export Attendance Admin PDF',
      status: 'success',
      actorRole: getActiveActorRole(),
      target: fileName,
      details: `${mode === 'share' ? 'Shared' : 'Exported'} ${data.titleText} (${data.scopeName} · ${data.periodLabel}, ${data.records.length} shifts).`,
      meta: { count: String(data.records.length), method: 'pdf' }
    });
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    showAtaBanner((err && err.message) || t('att.err.pdfFailed'), true);
  } finally {
    if (pdfTask && !pdfTask.isCancelled()) pdfTask.finish();
    ataState.isBusyPdf = false;
    if (ataEls.actionShareBtn) ataEls.actionShareBtn.disabled = false;
    if (ataEls.actionDownloadBtn) ataEls.actionDownloadBtn.disabled = false;
    if (labelEl) labelEl.textContent = origLabel;
  }
}

function buildWordDocHtml(docData, logoDataUrl, resolvedPicMap) {
  const buildWordPicTag = (rawUrl, dataUrl, label) => {
    if (!rawUrl) return '';
    if (dataUrl) {
      return `<img src="${dataUrl}" width="36" height="36" alt="${escapeHtml(label)}" style="width:36px;height:36px;object-fit:cover;border:1px solid #cbd5e1;vertical-align:middle;" />`;
    }
    return `<a href="${escapeHtml(rawUrl)}" style="font-size:8pt;color:#0369a1;text-decoration:underline;">${escapeHtml(label)}</a>`;
  };

  const buildRows = (records) =>
    records
      .map((item, idx) => {
        const rec = item.record;
        const pics = resolvedPicMap.get(rec) || {};
        const picHtml = [
          buildWordPicTag(pics.inUrl, pics.inDataUrl, 'In'),
          buildWordPicTag(pics.outUrl, pics.outDataUrl, 'Out')
        ]
          .filter(Boolean)
          .join(' ');
        const officerStr = rec.personnelCode ? `${rec.personnelName} (${rec.personnelCode})` : rec.personnelName;
        const dutyStr = item.dutyMinutes > 0 ? formatDurationMinutes(item.dutyMinutes) : '--';
        return `
          <tr>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;">${idx + 1}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(formatDisplayDate(rec.dateKey))}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(officerStr)}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(rec.dutyPost || '--')}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(rec.checkInTime || '--')}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(rec.checkOutTime || '--')}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(dutyStr)}</td>
            <td style="border:1px solid #cbd5e1;padding:4px 6px;text-align:center;white-space:nowrap;">${picHtml || '--'}</td>
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(item.remarkText || '--')}</td>
          </tr>
        `;
      })
      .join('');

  const tableHeaderHtml = `
    <thead>
      <tr style="background:#f1f5f9;">
        <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('att.col.sl'))}</th>
        <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('att.col.date'))}</th>
        <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('ata.col.officer'))}</th>
        <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('ata.col.zone'))}</th>
        <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('att.col.inTime'))}</th>
        <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('att.col.outTime'))}</th>
        <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('att.col.totalDuty'))}</th>
        <th style="border:1px solid #cbd5e1;padding:6px 8px;">Picture</th>
        <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('att.col.remarks'))}</th>
      </tr>
    </thead>`;

  const bodySectionsHtml =
    docData.reportMode === 'combined' && !docData.isSingleOfficer && Array.isArray(docData.officerGroups) && docData.officerGroups.length > 1
      ? docData.officerGroups
          .map((group) => `
            <div style="margin-top:14px;padding:6px 8px;background:#ecfdf5;border:1px solid #a7f3d0;font-size:10pt;">
              <strong>${escapeHtml(group.name)}</strong>${group.code ? ` (CL# ${escapeHtml(group.code)})` : ''}
              &nbsp;·&nbsp; ${escapeHtml(t('ata.pdf.lblZone'))}: ${escapeHtml(group.zone || '--')}
              &nbsp;·&nbsp; ${escapeHtml(t('ata.sum.shifts'))}: ${group.summary.shiftCount}
              &nbsp;·&nbsp; ${escapeHtml(t('ata.sum.hours'))}: ${escapeHtml(group.summary.totalHoursFormatted)}
            </div>
            <table style="width:100%;border-collapse:collapse;font-size:9.5pt;margin-bottom:10px;">
              ${tableHeaderHtml}
              <tbody>${buildRows(group.records)}</tbody>
            </table>
          `)
          .join('')
      : `<table style="width:100%;border-collapse:collapse;font-size:9.5pt;">${tableHeaderHtml}<tbody>${buildRows(docData.records)}</tbody></table>`;

  const nowStr = new Date().toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

  return `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${escapeHtml(docData.titleText)}</title></head><body style="font-family:Calibri,Arial,sans-serif;color:#0f172a;margin:28px;">
    <table style="width:100%;border-collapse:collapse;border-bottom:2px solid #065f46;margin-bottom:14px;">
      <tr>
        <td style="vertical-align:top;padding-bottom:10px;">
          <div style="font-size:10pt;font-weight:bold;color:#065f46;">G4S Secure Solutions · Cumilla Branch</div>
          <div style="font-size:17pt;font-weight:bold;color:#0f172a;margin-top:2px;">${escapeHtml(docData.titleText)}</div>
          <div style="font-size:10pt;color:#475569;margin-top:3px;">${escapeHtml(t('ata.pdf.lblPeriod'))}: ${escapeHtml(docData.periodLabel)}</div>
        </td>
        <td style="text-align:right;vertical-align:top;padding-bottom:10px;width:120px;">
          ${logoDataUrl ? `<img src="${logoDataUrl}" width="96" height="72" alt="G4S Logo" />` : '<strong style="font-size:14pt;">G4S</strong>'}
        </td>
      </tr>
    </table>

    <table style="width:100%;border-collapse:collapse;font-size:10pt;margin-bottom:12px;">
      <tr>
        <td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>${escapeHtml(t('ata.pdf.lblScope'))}:</strong> ${escapeHtml(docData.scopeName)}</td>
        <td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>${escapeHtml(t('ata.pdf.lblCode'))}:</strong> ${escapeHtml(docData.scopeCode)}</td>
        <td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>${escapeHtml(t('ata.pdf.lblZone'))}:</strong> ${escapeHtml(docData.scopeZone)}</td>
      </tr>
      <tr>
        <td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>${escapeHtml(t('ata.sum.officers'))}:</strong> ${docData.summary.officerCount}</td>
        <td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>${escapeHtml(t('ata.sum.shifts'))}:</strong> ${docData.summary.shiftCount} (${escapeHtml(t('ata.sum.completed'))}: ${docData.summary.completedCount})</td>
        <td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>${escapeHtml(t('ata.sum.hours'))}:</strong> ${escapeHtml(docData.summary.totalHoursFormatted)} · <strong>${escapeHtml(t('ata.sum.exceptions'))}:</strong> ${docData.summary.exceptionCount}</td>
      </tr>
    </table>

    ${bodySectionsHtml}

    <p style="margin-top:18px;font-size:9pt;color:#64748b;">${escapeHtml(t('att.pdf.generatedPrefix', { date: nowStr }))}</p>
  </body></html>`;
}

async function handleExportDoc({ everyone = false, mode = 'download' } = {}) {
  if (ataState.isBusyDoc) return;
  hideAtaBanner();
  const data = buildReportData({ everyone });
  if (data.records.length === 0) {
    showAtaBanner(t('ata.report.empty'), true);
    return;
  }

  ataState.isBusyDoc = true;
  if (ataEls.actionShareBtn) ataEls.actionShareBtn.disabled = true;
  if (ataEls.actionDownloadBtn) ataEls.actionDownloadBtn.disabled = true;

  try {
    const logoDataUrl = await loadLogoDataUrl();
    const resolvedPicMap = new Map();
    await Promise.all(
      data.records.map(async (item) => {
        const rec = item.record;
        const [inDataUrl, outDataUrl] = await Promise.all([
          rec.checkInPhotoUrl ? resolveAdminPhotoDataUrl(rec.checkInPhotoUrl, 160) : Promise.resolve(''),
          rec.checkOutPhotoUrl ? resolveAdminPhotoDataUrl(rec.checkOutPhotoUrl, 160) : Promise.resolve('')
        ]);
        resolvedPicMap.set(rec, {
          inUrl: rec.checkInPhotoUrl || '',
          outUrl: rec.checkOutPhotoUrl || '',
          inDataUrl,
          outDataUrl
        });
      })
    );

    const pdfProg = window.G4SPdfProgress;
    const monthSlug = ataState.filters.month || 'All_Months';

    if (data.reportMode === 'individual' && !data.isSingleOfficer && data.officerGroups.length > 1) {
      for (let i = 0; i < data.officerGroups.length; i += 1) {
        const group = data.officerGroups[i];
        const userData = buildOfficerReportData(group, data);
        const html = buildWordDocHtml(userData, logoDataUrl, resolvedPicMap);
        const userSlug = sanitizeKey(group.code || group.name || group.key);
        const fileName = `G4S_Attendance_${userSlug}_${monthSlug}.doc`;
        const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
        if (pdfProg && typeof pdfProg.deliverFile === 'function') {
          await pdfProg.deliverFile({
            mode,
            blob,
            fileName,
            mimeType: 'application/msword',
            title: userData.titleText,
            text: data.periodLabel
          });
        } else {
          downloadBlobInBrowser(blob, fileName);
        }
        if (i < data.officerGroups.length - 1) {
          await new Promise((r) => setTimeout(r, 80));
        }
      }
      showAtaBanner(`${mode === 'share' ? 'Prepared' : 'Downloaded'} ${data.officerGroups.length} individual DOC reports (1 per user).`);
      window.g4sRecordMasterlog?.({
        category: 'mail_reports',
        module: 'Attendance Admin Report',
        action: mode === 'share' ? 'Share Individual Attendance Word (.doc)' : 'Export Individual Attendance Word (.doc)',
        status: 'success',
        actorRole: getActiveActorRole(),
        target: `${data.officerGroups.length} DOC files`,
        details: `Exported ${data.officerGroups.length} individual DOC reports (${data.scopeName} · ${data.periodLabel}).`,
        meta: { count: String(data.officerGroups.length), method: 'doc' }
      });
      return;
    }

    const html = buildWordDocHtml(data, logoDataUrl, resolvedPicMap);
    const scopeSlug = data.isSingleOfficer
      ? sanitizeKey(data.scopeCode || data.scopeName)
      : (ataState.filters.zone ? sanitizeKey(getSelectedZoneLabel()) : 'All_Users');
    const fileName = `G4S_Admin_Attendance_${scopeSlug}_${monthSlug}.doc`;
    const blob = new Blob(['\ufeff', html], { type: 'application/msword' });

    if (pdfProg && typeof pdfProg.deliverFile === 'function') {
      await pdfProg.deliverFile({
        mode,
        blob,
        fileName,
        mimeType: 'application/msword',
        title: data.titleText,
        text: `${data.scopeName} · ${data.periodLabel}`
      });
    } else {
      downloadBlobInBrowser(blob, fileName);
    }

    showAtaBanner(t('ata.msg.docExported', { file: fileName }));
    window.g4sRecordMasterlog?.({
      category: 'mail_reports',
      module: 'Attendance Admin Report',
      action: mode === 'share' ? 'Share Attendance Admin Word (.doc)' : 'Export Attendance Admin Word (.doc)',
      status: 'success',
      actorRole: getActiveActorRole(),
      target: fileName,
      details: `Exported Word report (${fileName}, ${data.records.length} shifts).`,
      meta: { count: String(data.records.length), method: 'doc' }
    });
  } finally {
    ataState.isBusyDoc = false;
    if (ataEls.actionShareBtn) ataEls.actionShareBtn.disabled = false;
    if (ataEls.actionDownloadBtn) ataEls.actionDownloadBtn.disabled = false;
  }
}

async function handlePrintAdminReport({ everyone = false } = {}) {
  hideAtaBanner();
  const data = buildReportData({ everyone });
  if (data.records.length === 0) {
    showAtaBanner(t('ata.report.empty'), true);
    return;
  }
  populatePdfSheet({ overrideData: data });
  if (ataEls.actionPrintBtn) ataEls.actionPrintBtn.disabled = true;
  try {
    await prepareAdminSheetImages(ataEls.pdfSheet);
  } finally {
    if (ataEls.actionPrintBtn) ataEls.actionPrintBtn.disabled = false;
  }

  const scopeSlug = data.isSingleOfficer
    ? sanitizeKey(data.scopeCode || data.scopeName)
    : (ataState.filters.zone ? sanitizeKey(getSelectedZoneLabel()) : 'All_Users');
  const monthSlug = ataState.filters.month || 'All_Months';
  const jobName = `G4S_Admin_Attendance_${scopeSlug}_${monthSlug}`;
  window.g4sRecordMasterlog?.({
    category: 'mail_reports',
    module: 'Attendance Admin Report',
    action: 'Print Attendance Admin Report',
    status: 'info',
    actorRole: getActiveActorRole(),
    target: jobName,
    details: `Printed ${data.titleText} (${data.scopeName} · ${data.periodLabel}, ${data.records.length} shifts).`,
    meta: { count: String(data.records.length), method: 'print' }
  });

  if (window.AndroidAppBridge && typeof window.AndroidAppBridge.printPage === 'function') {
    document.body.classList.add('print-attendance-admin-report');
    try {
      window.AndroidAppBridge.printPage(jobName);
      return;
    } catch (_) {
      // Fall through below
    } finally {
      setTimeout(() => document.body.classList.remove('print-attendance-admin-report'), 1500);
    }
  }

  const isOlderAndroidWebView = Boolean(ataState.portalRef && ataState.portalRef.isAndroidApp);
  if (!isOlderAndroidWebView && typeof window.print === 'function') {
    document.body.classList.add('print-attendance-admin-report');
    const cleanup = () => document.body.classList.remove('print-attendance-admin-report');
    window.addEventListener('afterprint', cleanup, { once: true });
    try {
      window.print();
      setTimeout(cleanup, 1500);
      return;
    } catch (_) {
      cleanup();
    }
  }

  await handleSaveOrSharePdf({ everyone });
}

function escapeCsvCell(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function buildCsvString(records) {
  const header = ['SL', 'Date', 'CL#', 'Officer Name', 'Zone', 'In Time', 'Out Time', 'Total Duty', 'Remarks'];
  const lines = [header.map(escapeCsvCell).join(',')];

  (records || []).forEach((item, idx) => {
    const rec = item.record;
    lines.push(
      [
        idx + 1,
        rec.dateKey || '',
        rec.personnelCode || '',
        rec.personnelName || '',
        rec.dutyPost || '',
        rec.checkInTime || '',
        rec.checkOutTime || '',
        item.dutyMinutes > 0 ? formatDurationMinutes(item.dutyMinutes) : '',
        item.remarkText || ''
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  });

  return '\uFEFF' + lines.join('\r\n');
}

async function handleExportCsv({ everyone = false, mode = 'download' } = {}) {
  hideAtaBanner();
  const data = buildReportData({ everyone });
  if (data.records.length === 0) {
    showAtaBanner(t('ata.report.empty'), true);
    return;
  }

  const pdfProg = window.G4SPdfProgress;
  const monthSlug = ataState.filters.month || 'All_Months';

  if (data.reportMode === 'individual' && !data.isSingleOfficer && data.officerGroups.length > 1) {
    for (let i = 0; i < data.officerGroups.length; i += 1) {
      const group = data.officerGroups[i];
      const csvBlob = new Blob([buildCsvString(group.records)], { type: 'text/csv;charset=utf-8;' });
      const userSlug = sanitizeKey(group.code || group.name || group.key);
      const fileName = `G4S_Attendance_${userSlug}_${monthSlug}.csv`;
      if (pdfProg && typeof pdfProg.deliverFile === 'function') {
        await pdfProg.deliverFile({
          mode,
          blob: csvBlob,
          fileName,
          mimeType: 'text/csv',
          title: group.name || 'Attendance CSV',
          text: data.periodLabel
        });
      } else {
        downloadBlobInBrowser(csvBlob, fileName);
      }
      if (i < data.officerGroups.length - 1) {
        await new Promise((r) => setTimeout(r, 80));
      }
    }
    showAtaBanner(`${mode === 'share' ? 'Prepared' : 'Downloaded'} ${data.officerGroups.length} individual CSV reports (1 per user).`);
    window.g4sRecordMasterlog?.({
      category: 'mail_reports',
      module: 'Attendance Admin Report',
      action: mode === 'share' ? 'Share Individual Attendance CSVs' : 'Export Individual Attendance CSVs',
      status: 'success',
      actorRole: getActiveActorRole(),
      target: `${data.officerGroups.length} CSV files`,
      details: `Exported ${data.officerGroups.length} individual Attendance CSVs (${data.scopeName} · ${data.periodLabel}).`,
      meta: { count: String(data.officerGroups.length), method: 'csv' }
    });
    return;
  }

  const csvBlob = new Blob([buildCsvString(data.records)], { type: 'text/csv;charset=utf-8;' });
  const scopeSlug = data.isSingleOfficer
    ? sanitizeKey(data.scopeCode || data.scopeName)
    : (ataState.filters.zone ? sanitizeKey(getSelectedZoneLabel()) : 'All_Users');
  const fileName = `G4S_Admin_Attendance_${scopeSlug}_${monthSlug}.csv`;

  if (pdfProg && typeof pdfProg.deliverFile === 'function') {
    await pdfProg.deliverFile({
      mode,
      blob: csvBlob,
      fileName,
      mimeType: 'text/csv',
      title: data.titleText,
      text: `${data.scopeName} · ${data.periodLabel}`
    });
  } else {
    downloadBlobInBrowser(csvBlob, fileName);
  }

  showAtaBanner(t('ata.msg.csvExported', { file: fileName }));
  window.g4sRecordMasterlog?.({
    category: 'mail_reports',
    module: 'Attendance Admin Report',
    action: mode === 'share' ? 'Share Attendance Admin CSV' : 'Export Attendance Admin CSV',
    status: 'success',
    actorRole: getActiveActorRole(),
    target: fileName,
    details: `Exported Attendance CSV (${fileName}, ${data.records.length} shifts).`,
    meta: { count: String(data.records.length), method: 'csv' }
  });
}

function buildEmailTextBody(data) {
  const doNotReplyNote = 'NOTE: This is an automated email from G4S Cumilla Branch. Please do not reply to this email.';
  const lines = [
    doNotReplyNote,
    '',
    'G4S Secure Solutions · Cumilla Branch',
    data.titleText,
    `Report Type: ${
      data.reportMode === 'individual'
        ? (Array.isArray(data.officerGroups) && data.officerGroups.length > 1
          ? `Individual Files (1 email · ${data.officerGroups.length} ${String(ataState.reportFormat || 'pdf').toUpperCase()} attachments)`
          : 'Individual Files')
        : 'Combined File'
    }`,
    `Scope: ${data.scopeName} (${data.scopeCode})`,
    `Zone: ${data.scopeZone}`,
    `Period: ${data.periodLabel}`,
    `Format Selected: ${ataState.reportFormat.toUpperCase()}`,
    `Summary: Users ${data.summary.officerCount} | Shifts ${data.summary.shiftCount} | Completed ${data.summary.completedCount} | Total Duty ${data.summary.totalHoursFormatted} | Exceptions ${data.summary.exceptionCount}`,
    ''
  ];

  if (Array.isArray(data.officerGroups) && data.officerGroups.length > 1) {
    let rowCount = 0;
    data.officerGroups.forEach((group, gIdx) => {
      if (rowCount >= 120) return;
      lines.push(`--- User ${gIdx + 1}: ${group.name}${group.code ? ` (CL# ${group.code})` : ''} · Zone: ${group.zone || '--'} · Shifts: ${group.summary.shiftCount} · Duty: ${group.summary.totalHoursFormatted} ---`);
      lines.push('SL | Date | Zone | In | Out | Duty | Remarks');
      group.records.forEach((item, idx) => {
        if (rowCount >= 120) return;
        const r = item.record;
        lines.push(
          `${idx + 1} | ${formatDisplayDate(r.dateKey)} | ${r.dutyPost || '--'} | ${r.checkInTime || '--'} | ${r.checkOutTime || '--'} | ${item.dutyMinutes > 0 ? formatDurationMinutes(item.dutyMinutes) : '--'} | ${item.remarkText}`
        );
        rowCount += 1;
      });
      lines.push('');
    });
    if (data.records.length > 120) {
      lines.push(`... (${data.records.length - 120} more rows)`);
    }
    lines.push('', doNotReplyNote);
    return lines.join('\n');
  }

  lines.push('SL | Date | Officer | Zone | In | Out | Duty | Remarks');
  data.records.slice(0, 120).forEach((item, idx) => {
    const r = item.record;
    lines.push(
      `${idx + 1} | ${formatDisplayDate(r.dateKey)} | ${r.personnelName} (${r.personnelCode || '--'}) | ${r.dutyPost || '--'} | ${r.checkInTime || '--'} | ${r.checkOutTime || '--'} | ${item.dutyMinutes > 0 ? formatDurationMinutes(item.dutyMinutes) : '--'} | ${item.remarkText}`
    );
  });

  if (data.records.length > 120) {
    lines.push(`... (${data.records.length - 120} more rows)`);
  }

  lines.push('', doNotReplyNote);
  return lines.join('\n');
}

async function handleDownloadSelectedFormat(mode = 'download') {
  if (ataState.reportFormat === 'doc') {
    await handleExportDoc({ everyone: false, mode });
  } else if (ataState.reportFormat === 'csv') {
    await handleExportCsv({ everyone: false, mode });
  } else {
    await handleSaveOrSharePdf({ everyone: false, mode });
  }
}

function renderEmailChipList(container, emails) {
  if (!container) return;
  container.replaceChildren();
  (emails || []).forEach((email) => {
    const chip = document.createElement('span');
    chip.className = 'ata-mail-confirm-chip';
    chip.textContent = email;
    container.appendChild(chip);
  });
}

function closeMailConfirmModal() {
  ataState.pendingMailPayload = null;
  if (ataEls.mailConfirmModal) {
    ataEls.mailConfirmModal.classList.add('hidden');
  }
  if (ataEls.mailConfirmSendBtn) ataEls.mailConfirmSendBtn.disabled = false;
  if (ataEls.mailConfirmSendLbl) ataEls.mailConfirmSendLbl.textContent = 'Confirm & Send';
}

function openMailConfirmModal(payload) {
  if (!ataEls.mailConfirmModal || !payload) return;
  ataState.pendingMailPayload = payload;
  const { saved, data, format } = payload;

  if (ataEls.mailConfirmSummary) {
    ataEls.mailConfirmSummary.replaceChildren();
    const userCount = Array.isArray(data.officerGroups) ? data.officerGroups.length : 1;
    const fmtUpper = String(format || 'pdf').toUpperCase();
    const modeDesc =
      data.reportMode === 'individual' && !data.isSingleOfficer && userCount > 1
        ? `Individual Files (1 mail · ${userCount} ${fmtUpper} attachments)`
        : data.reportMode === 'combined'
        ? `Combined File (1 mail · ${userCount} user${userCount === 1 ? '' : 's'})`
        : `Individual Files (1 mail · 1 ${fmtUpper})`;
    const rows = [
      ['Report', data.titleText || 'Attendance Report'],
      ['Period', `${data.periodLabel || '--'} · ${fmtUpper}`],
      ['Zone', data.scopeZone || t('ata.filter.allZones')],
      ['Scope', data.scopeName || 'All Users'],
      ['Report Type', modeDesc]
    ];
    rows.forEach(([label, val]) => {
      const row = document.createElement('div');
      row.className = 'ata-mail-confirm-sum-row';
      const k = document.createElement('span');
      k.className = 'ata-mail-confirm-sum-k';
      k.textContent = label;
      const v = document.createElement('strong');
      v.className = 'ata-mail-confirm-sum-v';
      v.textContent = val;
      row.append(k, v);
      ataEls.mailConfirmSummary.appendChild(row);
    });
  }

  renderEmailChipList(ataEls.mailConfirmToList, saved.to);
  if (ataEls.mailConfirmToCount) ataEls.mailConfirmToCount.textContent = String(saved.to.length);

  const hasCc = saved.cc.length > 0;
  if (ataEls.mailConfirmCcGroup) ataEls.mailConfirmCcGroup.classList.toggle('hidden', !hasCc);
  if (hasCc) {
    renderEmailChipList(ataEls.mailConfirmCcList, saved.cc);
    if (ataEls.mailConfirmCcCount) ataEls.mailConfirmCcCount.textContent = String(saved.cc.length);
  }

  const hasBcc = saved.bcc.length > 0;
  if (ataEls.mailConfirmBccGroup) ataEls.mailConfirmBccGroup.classList.toggle('hidden', !hasBcc);
  if (hasBcc) {
    renderEmailChipList(ataEls.mailConfirmBccList, saved.bcc);
    if (ataEls.mailConfirmBccCount) ataEls.mailConfirmBccCount.textContent = String(saved.bcc.length);
  }

  ataEls.mailConfirmModal.classList.remove('hidden');
  if (ataEls.mailConfirmSendBtn) ataEls.mailConfirmSendBtn.focus();
}

async function handleMailReport({ everyone = false } = {}) {
  if (ataState.isBusyMail) return;
  hideAtaBanner();

  if (!ataState.activeUser) {
    showAtaBanner(t('ata.email.errNeedLogin'), true);
    openAuthModal('signin');
    return;
  }

  // Always check Firebase Firestore first so cloud email settings are used for Apps Script mailing
  let saved = getSavedEmailsForUser(ataState.activeUser.usernameKey);
  try {
    const cloudEmails = await getUserEmailSettingsFromFirestore(ataState.activeUser.usernameKey);
    if (cloudEmails && Array.isArray(cloudEmails.to) && cloudEmails.to.length > 0) {
      saved = {
        to: cloudEmails.to.map((e) => String(e || '').trim()).filter((e) => EMAIL_PATTERN.test(e)),
        cc: (cloudEmails.cc || []).map((e) => String(e || '').trim()).filter((e) => EMAIL_PATTERN.test(e)),
        bcc: (cloudEmails.bcc || []).map((e) => String(e || '').trim()).filter((e) => EMAIL_PATTERN.test(e))
      };
      ataState.emailDraft = {
        to: [...saved.to],
        cc: [...saved.cc],
        bcc: [...saved.bcc]
      };
    }
  } catch (err) {
    console.warn('Firebase email fetch before mail send notice:', err);
  }

  if (saved.to.length === 0) {
    showAtaBanner(t('ata.email.errNoTo'), true);
    switchSettingsTab('email');
    if (ataEls.emailToInput) ataEls.emailToInput.focus();
    return;
  }

  const data = buildReportData({ everyone });
  if (data.records.length === 0) {
    showAtaBanner(t('ata.report.empty'), true);
    return;
  }

  const payload = { saved, data, format: ataState.reportFormat };
  if (ataEls.mailConfirmModal) {
    openMailConfirmModal(payload);
    return;
  }
  await executePendingMailReport(payload);
}

async function executePendingMailReport(overridePayload = null) {
  if (ataState.isBusyMail) return;
  const payload = overridePayload || ataState.pendingMailPayload;
  if (!payload) return;

  const { saved, data, format } = payload;
  const toJoined = saved.to.join(', ');
  const ccJoined = saved.cc.join(', ');
  const bccJoined = saved.bcc.join(', ');
  const subject = `${data.titleText} — ${data.scopeName} (${data.periodLabel})`;
  const textBody = buildEmailTextBody(data);
  const url = getAttScriptUrl();

  if (url && ataState.portalRef?.callAppsScript) {
    ataState.isBusyMail = true;
    const activeBtn = ataEls.actionMailBtn;
    const labelEl = activeBtn?.querySelector('[data-i18n="ata.actions.sendMail"]');
    const origText = labelEl ? labelEl.textContent : '';
    if (activeBtn) activeBtn.disabled = true;
    if (labelEl) labelEl.textContent = t('ata.mail.sending');
    if (ataEls.mailConfirmSendBtn) ataEls.mailConfirmSendBtn.disabled = true;
    if (ataEls.mailConfirmSendLbl) ataEls.mailConfirmSendLbl.textContent = t('ata.mail.sending') || 'Sending...';

    try {
      const logoDataUrl = await loadLogoDataUrl();
      const mapEmailRecord = (item) => ({
        dateKey: item.record.dateKey,
        personnelCode: item.record.personnelCode,
        personnelName: item.record.personnelName,
        dutyPost: item.record.dutyPost,
        checkInTime: item.record.checkInTime,
        checkOutTime: item.record.checkOutTime,
        dutyHours: item.dutyMinutes > 0 ? formatDurationMinutes(item.dutyMinutes) : '--',
        checkInPhotoUrl: item.record.checkInPhotoUrl || '',
        checkOutPhotoUrl: item.record.checkOutPhotoUrl || '',
        remarks: item.remarkText
      });

      const selectedFormat = format || ataState.reportFormat || 'pdf';
      const isMultiIndividual =
        data.reportMode === 'individual' &&
        !data.isSingleOfficer &&
        Array.isArray(data.officerGroups) &&
        data.officerGroups.length > 1;

      if (ataEls.mailConfirmSendLbl) {
        ataEls.mailConfirmSendLbl.textContent = isMultiIndividual
          ? `Sending (${data.officerGroups.length} files in 1 mail)...`
          : (t('ata.mail.sending') || 'Sending...');
      }

      const resp = await ataState.portalRef.callAppsScript(url, {
        action: 'sendAttendanceReportEmail',
        to: toJoined,
        cc: ccJoined,
        bcc: bccJoined,
        toList: saved.to,
        ccList: saved.cc,
        bccList: saved.bcc,
        format: selectedFormat,
        reportMode: data.reportMode || 'combined',
        individualDocTitle: t('ata.pdf.userDocTitle'),
        senderUser: ataState.activeUser.username || ataState.activeUser.usernameKey || 'admin',
        senderName: ataState.activeUser.displayName || '',
        subject,
        reportTitle: data.titleText,
        scopeName: data.scopeName,
        scopeCode: data.scopeCode,
        scopeZone: data.scopeZone,
        periodLabel: data.periodLabel,
        logoDataUrl,
        summary: data.summary,
        textBody,
        officerGroups: (data.officerGroups || []).map((g) => ({
          name: g.name,
          code: g.code,
          zone: g.zone,
          summary: g.summary,
          records: g.records.map(mapEmailRecord)
        })),
        records: data.records.map(mapEmailRecord)
      });
      if (!resp || resp.ok !== true) {
        throw new Error((resp && resp.message) || t('ata.err.mailFailed'));
      }
      closeMailConfirmModal();
      const totalCount = saved.to.length + saved.cc.length + saved.bcc.length;
      const attachedCount = isMultiIndividual ? (Number(resp.attachmentCount) || data.officerGroups.length) : 1;
      window.g4sRecordMasterlog?.({
        category: 'mail_reports',
        module: 'Attendance Email',
        action: 'Send Attendance Report Email',
        status: 'success',
        actorRole: getActiveActorRole(),
        target: `${toJoined || 'Recipients'} (${selectedFormat.toUpperCase()})`,
        details: `Sent 1 email (${selectedFormat.toUpperCase()}, ${attachedCount} attachment(s), mode: ${data.reportMode || 'combined'}) to ${totalCount} recipient(s): ${subject}`,
        meta: { count: String(attachedCount), method: selectedFormat }
      });
      if (isMultiIndividual) {
        showAtaBanner(
          `Sent 1 email with ${attachedCount} individual ${selectedFormat.toUpperCase()} attachments (1 per user) to ${totalCount} recipient(s).`
        );
      } else {
        showAtaBanner(t('ata.msg.mailSentMulti', {
          format: selectedFormat.toUpperCase(),
          count: totalCount
        }));
      }
      return;
    } catch (err) {
      closeMailConfirmModal();
      window.g4sRecordMasterlog?.({
        category: 'mail_reports',
        module: 'Attendance Email',
        action: 'Send Attendance Email Failed',
        status: 'error',
        actorRole: getActiveActorRole(),
        target: toJoined || 'Recipients',
        details: (err && err.message) || 'Email sending failed.'
      });
      showAtaBanner((err && err.message) || t('ata.err.mailFailed'), true);
      return;
    } finally {
      ataState.isBusyMail = false;
      if (activeBtn) activeBtn.disabled = false;
      if (labelEl) labelEl.textContent = origText;
    }
  }

  // Local fallback until Apps Script backend is linked
  closeMailConfirmModal();
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(textBody).catch(() => {});
  }

  if (url && ataState.portalRef?.callAppsScript) {
    ataState.portalRef.callAppsScript(url, {
      action: 'logMail',
      senderUser: ataState.activeUser?.username || ataState.activeUser?.usernameKey || 'admin',
      senderName: ataState.activeUser?.displayName || '',
      format: 'MAILTO',
      toList: saved.to,
      ccList: saved.cc,
      bccList: saved.bcc,
      subject,
      rowCount: data.records.length,
      status: 'DRAFT_OPENED'
    }).catch(() => {});
  }

  const shortBody = textBody.length > 1500 ? `${textBody.slice(0, 1500)}\n\n...` : textBody;
  const queryParams = [
    saved.cc.length ? `cc=${encodeURIComponent(saved.cc.join(','))}` : '',
    saved.bcc.length ? `bcc=${encodeURIComponent(saved.bcc.join(','))}` : '',
    `subject=${encodeURIComponent(subject)}`,
    `body=${encodeURIComponent(shortBody)}`
  ]
    .filter(Boolean)
    .join('&');

  const mailtoUrl = `mailto:${saved.to.map(encodeURIComponent).join(',')}?${queryParams}`;
  const a = document.createElement('a');
  a.href = mailtoUrl;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();

  showAtaBanner(t('ata.msg.mailDraftMulti', {
    to: saved.to.length,
    cc: saved.cc.length,
    bcc: saved.bcc.length
  }));
}

function resetFilters({ clearMonth = false } = {}) {
  ataState.filters.officer = '';
  ataState.filters.zone = '';
  ataState.filters.month = clearMonth ? '' : currentMonthKey();
  ataState.filters.search = '';
  ataState.filters.reportMode = 'individual';

  if (ataEls.filterOfficer) ataEls.filterOfficer.value = '';
  if (ataEls.filterZone) ataEls.filterZone.value = '';
  if (ataEls.filterMonth) ataEls.filterMonth.value = ataState.filters.month;
  if (ataEls.filterReportMode) ataEls.filterReportMode.value = 'individual';

  renderReportViews();
}

function renderReportViews() {
  populateFilterOptions();
  renderReportScopeMeta();
}

function renderAllViews() {
  if (!ataState.initialized) return;
  renderAdminAuthGate();
  renderKpiStrip();
  renderOnDutyList();
  renderRecentLogs();
  renderAuditLogs();
  renderReportViews();
  renderSetEmailSection();
}

export async function refreshAttendanceAdminData() {
  if (!ataState.initialized) return;
  loadSharedAttendanceStore();
  renderAllViews();
  if (isDashboardViewVisible() && isAttendanceAdminLoggedIn()) {
    window.g4sMasterlogsApi?.syncLogs?.({ forceCloud: true }).catch(() => {});
  }
  loadAndRenderUsersDirectory()
    .then(() => renderOnDutyList())
    .catch(() => {});
  await pullSheetAttendanceData();
  renderAllViews();
}

export function refreshAttendanceAdminLanguage() {
  if (!ataState.initialized) return;
  renderAllViews();
}

export function initAttendanceAdminModule(portalRef) {
  ataState.portalRef = portalRef;
  ataEls.root = $('tools-attendance-admin-view');
  ataEls.settingsView = $('tools-attendance-admin-settings-view');
  if (!ataEls.root) return;

  ataState.filters.month = currentMonthKey();

  // Dashboard elements
  ataEls.banner = $('ata-banner');
  ataEls.bannerText = $('ata-banner-text');
  ataEls.kpiActive = $('ata-kpi-active');
  ataEls.kpiTotal = $('ata-kpi-total');
  ataEls.kpiHours = $('ata-kpi-hours');
  ataEls.kpiExceptions = $('ata-kpi-exceptions');
  ataEls.onDutyCountPill = $('ata-onduty-count-pill');
  ataEls.onDutyList = $('ata-onduty-list');
  ataEls.onDutyRefreshBtn = $('ata-onduty-refresh-btn');
  ataEls.recentToggleBtn = $('ata-recent-toggle-btn');
  ataEls.recentToggleLabel = $('ata-recent-toggle-label');
  ataEls.recentCountPill = $('ata-recent-count-pill');
  ataEls.recentLogsBody = $('ata-recent-logs-body');
  ataEls.recentMeta = $('ata-recent-meta');
  ataEls.recentTbody = $('ata-recent-tbody');
  ataEls.recentLoadMoreBtn = $('ata-recent-load-more-btn');
  ataEls.recentLoadMoreLabel = $('ata-recent-load-more-label');
  ataEls.auditToggleBtn = $('ata-audit-toggle-btn');
  ataEls.auditToggleLabel = $('ata-audit-toggle-label');
  ataEls.auditLogsSection = $('ata-audit-logs-section');
  ataEls.auditLogsBody = $('ata-audit-logs-body');
  ataEls.auditCountPill = $('ata-audit-count-pill');
  ataEls.auditMeta = $('ata-audit-meta');
  ataEls.auditRefreshBtn = $('ata-audit-refresh-btn');
  ataEls.auditSearch = $('ata-audit-search');
  ataEls.auditSource = $('ata-audit-source');
  ataEls.auditCategory = $('ata-audit-category');
  ataEls.auditList = $('ata-audit-list');
  ataEls.auditEmpty = $('ata-audit-empty');
  ataEls.auditLoadMoreBtn = $('ata-audit-load-more-btn');
  ataEls.auditLoadMoreLabel = $('ata-audit-load-more-label');

  // Mandatory Admin Gate & Header Auth Elements
  ataEls.adminGate = $('ata-admin-gate');
  ataEls.adminAuthContent = $('ata-admin-authenticated-content');
  ataEls.gateLoginForm = $('ata-gate-login-form');
  ataEls.gateUsername = $('ata-gate-username');
  ataEls.gatePin = $('ata-gate-pin');
  ataEls.gateSubmitBtn = $('ata-gate-submit-btn');
  ataEls.headerSignoutBtn = $('ata-header-signout-btn');
  ataEls.settingsSignoutBtn = $('ata-settings-signout-btn');
  ataEls.settingsGate = $('ata-settings-gate');
  ataEls.settingsGateForm = $('ata-settings-gate-form');
  ataEls.settingsGateUser = $('ata-settings-gate-user');
  ataEls.settingsGatePin = $('ata-settings-gate-pin');
  ataEls.settingsAuthContent = $('ata-settings-authenticated-content');
  ataEls.profileBanner = $('tools-profile-banner');
  ataEls.profileBannerText = $('tools-profile-banner-text');

  // Independent Settings Page elements
  ataEls.settingsBanner = $('ata-settings-banner');
  ataEls.settingsBannerText = $('ata-settings-banner-text');
  ataEls.umView = $('tools-user-management-view');
  ataEls.umBanner = $('ata-um-banner');
  ataEls.umBannerText = $('ata-um-banner-text');
  ataEls.umGate = $('ata-um-gate');
  ataEls.umAuthContent = $('ata-um-authenticated-content');
  ataEls.userAccountBtn = $('ata-user-account-btn');
  ataEls.userAccountLabel = $('ata-user-account-label');
  ataEls.settingsMenuList = $('ata-settings-menu-list');
  ataEls.menuBackBar = $('ata-menu-back-bar');
  ataEls.menuBackBtn = $('ata-menu-back-btn');
  ataEls.menuActiveTitle = $('ata-menu-active-title');
  ataEls.tabReports = $('ata-tab-reports');
  ataEls.tabUsers = null;
  ataEls.tabEmail = $('ata-tab-email');
  ataEls.tabNotifications = null;
  ataEls.panelReports = $('ata-panel-reports');
  ataEls.panelUsers = $('ata-panel-users');
  ataEls.panelEmail = $('ata-panel-email');
  ataEls.panelNotifications = $('ata-panel-notifications');

  // Admin Push Notification elements
  ataEls.notifView = $('tools-push-notifications-view');
  ataEls.notifBanner = $('ata-notif-banner');
  ataEls.notifBannerText = $('ata-notif-banner-text');
  ataEls.notifGate = $('ata-notif-gate');
  ataEls.notifAuthContent = $('ata-notif-authenticated-content');
  ataEls.notifCountBadge = $('ata-notif-count-badge');
  ataEls.notifTplUpdateBtn = $('ata-notif-tpl-update-btn');
  ataEls.notifTplGeneralBtn = $('ata-notif-tpl-general-btn');
  ataEls.notifTplDutyBtn = $('ata-notif-tpl-duty-btn');
  ataEls.notifForm = $('ata-notif-form');
  ataEls.notifTitle = $('ata-notif-title');
  ataEls.notifCategory = $('ata-notif-category');
  ataEls.notifActionType = $('ata-notif-action-type');
  ataEls.notifTargetWrap = $('ata-notif-target-wrap');
  ataEls.notifActionTarget = $('ata-notif-action-target');
  ataEls.notifMessage = $('ata-notif-message');
  ataEls.notifCharCount = $('ata-notif-char-count');
  ataEls.notifPreviewTitle = $('ata-notif-preview-title');
  ataEls.notifPreviewMsg = $('ata-notif-preview-msg');
  ataEls.notifPreviewBadge = $('ata-notif-preview-badge');
  ataEls.notifPreviewAction = $('ata-notif-preview-action');
  ataEls.notifSendBtn = $('ata-notif-send-btn');
  ataEls.notifSendLbl = $('ata-notif-send-lbl');
  ataEls.notifResetBtn = $('ata-notif-reset-btn');
  ataEls.notifRefreshBtn = $('ata-notif-refresh-btn');
  ataEls.notifList = $('ata-notif-list');

  // Admin Backup & Restore elements
  ataEls.backupView = $('tools-backup-view');
  ataEls.backupBanner = $('ata-backup-banner');
  ataEls.backupBannerText = $('ata-backup-banner-text');
  ataEls.backupGate = $('ata-backup-gate');
  ataEls.backupAuthContent = $('ata-backup-authenticated-content');
  ataEls.backupRefreshBtn = $('ata-backup-refresh-btn');
  ataEls.backupCountUsers = $('ata-backup-count-users');
  ataEls.backupCountMasterlogs = $('ata-backup-count-masterlogs');
  ataEls.backupCountNotifs = $('ata-backup-count-notifs');
  ataEls.fbPtDay = $('ata-fb-pt-day');
  ataEls.fbReadsVal = $('ata-fb-reads-val');
  ataEls.fbReadsFree = $('ata-fb-reads-free');
  ataEls.fbReadsPct = $('ata-fb-reads-pct');
  ataEls.fbReadsTrack = $('ata-fb-reads-track');
  ataEls.fbReadsBar = $('ata-fb-reads-bar');
  ataEls.fbWritesVal = $('ata-fb-writes-val');
  ataEls.fbWritesFree = $('ata-fb-writes-free');
  ataEls.fbWritesPct = $('ata-fb-writes-pct');
  ataEls.fbWritesTrack = $('ata-fb-writes-track');
  ataEls.fbWritesBar = $('ata-fb-writes-bar');
  ataEls.fbStorageVal = $('ata-fb-storage-val');
  ataEls.fbStorageFree = $('ata-fb-storage-free');
  ataEls.fbStoragePct = $('ata-fb-storage-pct');
  ataEls.fbStorageTrack = $('ata-fb-storage-track');
  ataEls.fbStorageBar = $('ata-fb-storage-bar');
  ataEls.fbEgressVal = $('ata-fb-egress-val');
  ataEls.fbEgressFree = $('ata-fb-egress-free');
  ataEls.fbEgressPct = $('ata-fb-egress-pct');
  ataEls.fbEgressTrack = $('ata-fb-egress-track');
  ataEls.fbEgressBar = $('ata-fb-egress-bar');
  ataEls.fbQuotaStatus = $('ata-fb-quota-status');
  ataEls.fbConsoleBtn = $('ata-fb-console-btn');
  ataEls.inAppConsoleModal = $('ata-inapp-console-modal');
  ataEls.inAppAuthStatus = $('ata-inapp-auth-status');
  ataEls.inAppQDetails = $('ata-inapp-q-details');
  ataEls.inAppLoginBtn = $('ata-inapp-login-btn');
  ataEls.inAppConsoleCloseX = $('ata-inapp-console-close-x');
  ataEls.inAppConsoleCloseBtn = $('ata-inapp-console-close-btn');
  ataEls.backupExportBtn = $('ata-backup-export-btn');
  ataEls.backupExportLbl = $('ata-backup-export-lbl');
  ataEls.backupFileInput = $('ata-backup-file-input');
  ataEls.backupClearBtn = $('ata-backup-clear-btn');
  ataEls.backupPreview = $('ata-backup-preview');
  ataEls.backupFileName = $('ata-backup-file-name');
  ataEls.backupFileMeta = $('ata-backup-file-meta');
  ataEls.backupPrevUsers = $('ata-backup-prev-users');
  ataEls.backupPrevSettings = $('ata-backup-prev-settings');
  ataEls.backupPrevMasterlogs = $('ata-backup-prev-masterlogs');
  ataEls.backupPrevNotifs = $('ata-backup-prev-notifs');
  ataEls.backupMode = $('ata-backup-mode');
  ataEls.backupImportBtn = $('ata-backup-import-btn');
  ataEls.backupImportLbl = $('ata-backup-import-lbl');
  ataEls.backupResult = $('ata-backup-result');

  // Old Data Cleanup elements (same timeline across Firebase, Sheet & Drive)
  ataEls.cleanupMonths = $('ata-cleanup-months');
  ataEls.cleanupCutoffBadge = $('ata-cleanup-cutoff-badge');
  ataEls.cleanupScanBtn = $('ata-cleanup-scan-btn');
  ataEls.cleanupScanLbl = $('ata-cleanup-scan-lbl');
  ataEls.cleanupPreview = $('ata-cleanup-preview');
  ataEls.cleanupPrevFb = $('ata-cleanup-prev-fb');
  ataEls.cleanupPrevSheet = $('ata-cleanup-prev-sheet');
  ataEls.cleanupPrevDrive = $('ata-cleanup-prev-drive');
  ataEls.cleanupSheetNote = $('ata-cleanup-sheet-note');
  ataEls.cleanupRunBtn = $('ata-cleanup-run-btn');
  ataEls.cleanupConfirmWrap = $('ata-cleanup-confirm-wrap');
  ataEls.cleanupConfirmText = $('ata-cleanup-confirm-text');
  ataEls.cleanupConfirmBtn = $('ata-cleanup-confirm-btn');
  ataEls.cleanupConfirmLbl = $('ata-cleanup-confirm-lbl');
  ataEls.cleanupCancelBtn = $('ata-cleanup-cancel-btn');
  ataEls.cleanupResult = $('ata-cleanup-result');
  ataEls.driveQuotaBox = $('ata-drive-quota-box');
  ataEls.driveRefreshBtn = $('ata-drive-refresh-btn');
  ataEls.driveProgressbar = $('ata-drive-progressbar');
  ataEls.driveBarFill = $('ata-drive-bar-fill');
  ataEls.drivePct = $('ata-drive-pct');
  ataEls.driveUsed = $('ata-drive-used');
  ataEls.driveFree = $('ata-drive-free');
  ataEls.driveLimit = $('ata-drive-limit');
  ataEls.driveStatus = $('ata-drive-status');
  ataEls.mailQuotaBox = $('ata-mail-quota-box');
  ataEls.mailRefreshBtn = $('ata-mail-refresh-btn');
  ataEls.mailProgressbar = $('ata-mail-progressbar');
  ataEls.mailBarFill = $('ata-mail-bar-fill');
  ataEls.mailPct = $('ata-mail-pct');
  ataEls.mailUsed = $('ata-mail-used');
  ataEls.mailFree = $('ata-mail-free');
  ataEls.mailLimit = $('ata-mail-limit');
  ataEls.mailStatus = $('ata-mail-status');
  ataEls.sheetQuotaBox = $('ata-sheet-quota-box');
  ataEls.sheetRefreshBtn = $('ata-sheet-refresh-btn');
  ataEls.sheetProgressbar = $('ata-sheet-progressbar');
  ataEls.sheetBarFill = $('ata-sheet-bar-fill');
  ataEls.sheetPct = $('ata-sheet-pct');
  ataEls.sheetUsed = $('ata-sheet-used');
  ataEls.sheetFree = $('ata-sheet-free');
  ataEls.sheetLimit = $('ata-sheet-limit');
  ataEls.sheetStatus = $('ata-sheet-status');
  ataEls.runtimeQuotaBox = $('ata-runtime-quota-box');
  ataEls.runtimeRefreshBtn = $('ata-runtime-refresh-btn');
  ataEls.runtimeProgressbar = $('ata-runtime-progressbar');
  ataEls.runtimeBarFill = $('ata-runtime-bar-fill');
  ataEls.runtimePct = $('ata-runtime-pct');
  ataEls.runtimeUsed = $('ata-runtime-used');
  ataEls.runtimeFree = $('ata-runtime-free');
  ataEls.runtimeLimit = $('ata-runtime-limit');
  ataEls.runtimeStatus = $('ata-runtime-status');

  // Admin User Management elements
  ataEls.umRoleTabs = $('ata-um-role-tabs');
  ataEls.umCountAll = $('ata-um-count-all');
  ataEls.umCountDevelopers = $('ata-um-count-developers');
  ataEls.umCountOfficers = $('ata-um-count-officers');
  ataEls.umCountAdmins = $('ata-um-count-admins');
  ataEls.umCountSecurity = $('ata-um-count-security');
  ataEls.umSearch = $('ata-um-search');
  ataEls.umSearchClear = $('ata-um-search-clear');
  ataEls.umCountBadge = $('ata-um-count-badge');
  ataEls.umOpenAddBtn = $('ata-um-open-add-btn');
  ataEls.umModal = $('ata-um-modal');
  ataEls.umFormAlert = $('ata-um-form-alert');
  ataEls.umForm = $('ata-user-manage-form');
  ataEls.umFormTitle = $('ata-um-form-title');
  ataEls.umFormSub = $('ata-um-form-sub');
  ataEls.umCloseXBtn = $('ata-um-close-x-btn');
  ataEls.umEditId = $('ata-um-edit-id');
  ataEls.umCodeLabel = $('ata-um-code-label');
  ataEls.umCode = $('ata-um-code');
  ataEls.umUidLookupBtn = $('ata-um-uid-lookup-btn');
  ataEls.umUidLookupLbl = $('ata-um-uid-lookup-lbl');
  ataEls.umUidNote = $('ata-um-uid-note');
  ataEls.umName = $('ata-um-name');
  ataEls.umRole = $('ata-um-role');
  ataEls.umPin = $('ata-um-pin');
  ataEls.umPinToggle = $('ata-um-pin-toggle');
  ataEls.umPinHint = $('ata-um-pin-hint');
  ataEls.umCurrentPinRow = $('ata-um-current-pin-row');
  ataEls.umCurrentPinLbl = $('ata-um-current-pin-lbl');
  ataEls.umCurrentPinVal = $('ata-um-current-pin-val');
  ataEls.umCurrentPinToggle = $('ata-um-current-pin-toggle');
  ataEls.umRank = $('ata-um-rank');
  ataEls.umZoneField = $('ata-um-zone-field');
  ataEls.umPost = $('ata-um-post');
  ataEls.umHomepageField = $('ata-um-homepage-field');
  ataEls.umHomepage = $('ata-um-homepage');
  ataEls.umUnit = $('ata-um-unit');
  ataEls.umPhone = $('ata-um-phone');
  ataEls.umSubmitBtn = $('ata-um-submit-btn');
  ataEls.umSubmitLbl = $('ata-um-submit-lbl');
  ataEls.umCancelBtn = $('ata-um-cancel-btn');
  ataEls.umRefreshBtn = $('ata-um-refresh-btn');
  ataEls.umList = $('ata-um-list');

  // Report Send Mail Confirmation Modal elements
  ataEls.mailConfirmModal = $('ata-mail-confirm-modal');
  ataEls.mailConfirmCloseX = $('ata-mail-confirm-close-x');
  ataEls.mailConfirmSummary = $('ata-mail-confirm-summary');
  ataEls.mailConfirmToGroup = $('ata-mail-confirm-to-group');
  ataEls.mailConfirmToCount = $('ata-mail-confirm-to-count');
  ataEls.mailConfirmToList = $('ata-mail-confirm-to-list');
  ataEls.mailConfirmCcGroup = $('ata-mail-confirm-cc-group');
  ataEls.mailConfirmCcCount = $('ata-mail-confirm-cc-count');
  ataEls.mailConfirmCcList = $('ata-mail-confirm-cc-list');
  ataEls.mailConfirmBccGroup = $('ata-mail-confirm-bcc-group');
  ataEls.mailConfirmBccCount = $('ata-mail-confirm-bcc-count');
  ataEls.mailConfirmBccList = $('ata-mail-confirm-bcc-list');
  ataEls.mailConfirmEditBtn = $('ata-mail-confirm-edit-btn');
  ataEls.mailConfirmCancelBtn = $('ata-mail-confirm-cancel-btn');
  ataEls.mailConfirmSendBtn = $('ata-mail-confirm-send-btn');
  ataEls.mailConfirmSendLbl = $('ata-mail-confirm-send-lbl');

  // My Profile (Tools) Admin Profile elements
  ataEls.toolsApForm = $('tools-admin-profile-form');
  ataEls.toolsApCode = $('tools-ap-code');
  ataEls.toolsApRole = $('tools-ap-role');
  ataEls.toolsApName = $('tools-ap-name');
  ataEls.toolsApRank = $('tools-ap-rank');
  ataEls.toolsApPost = $('tools-ap-post');
  ataEls.toolsApUnit = $('tools-ap-unit');
  ataEls.toolsApPhone = $('tools-ap-phone');
  ataEls.toolsApPin = $('tools-ap-pin');
  ataEls.toolsApSaveBtn = $('tools-ap-save-btn');

  // Reports panel elements
  ataEls.reportSection = $('ata-report-section');
  ataEls.reportScopeMeta = $('ata-report-scope-meta');
  ataEls.filterOfficer = $('ata-filter-officer');
  ataEls.filterZone = $('ata-filter-zone');
  ataEls.filterMonth = $('ata-filter-month');
  ataEls.filterReportMode = $('ata-filter-report-mode');
  ataEls.filterResetBtn = $('ata-filter-reset-btn');
  ataEls.formatGroup = $('ata-format-group');
  ataEls.actionShareBtn = $('ata-action-share-btn');
  ataEls.actionDownloadBtn = $('ata-action-download-btn');
  ataEls.actionPrintBtn = $('ata-action-print-btn');
  ataEls.actionMailBtn = $('ata-action-mail-btn');

  // Set Email panel elements
  ataEls.emailLoginGate = $('ata-email-login-gate');
  ataEls.emailGateLoginBtn = $('ata-email-gate-login-btn');
  ataEls.emailConfigCard = $('ata-email-config-card');
  ataEls.emailActiveUserNote = $('ata-email-active-user-note');
  ataEls.emailStatusBadge = $('ata-email-status-badge');
  ataEls.emailToCount = $('ata-email-to-count');
  ataEls.emailToInput = $('ata-email-to-input');
  ataEls.emailToAddBtn = $('ata-email-to-add-btn');
  ataEls.emailToList = $('ata-email-to-list');
  ataEls.emailCcCount = $('ata-email-cc-count');
  ataEls.emailCcInput = $('ata-email-cc-input');
  ataEls.emailCcAddBtn = $('ata-email-cc-add-btn');
  ataEls.emailCcList = $('ata-email-cc-list');
  ataEls.emailBccCount = $('ata-email-bcc-count');
  ataEls.emailBccInput = $('ata-email-bcc-input');
  ataEls.emailBccAddBtn = $('ata-email-bcc-add-btn');
  ataEls.emailBccList = $('ata-email-bcc-list');
  ataEls.emailClearBtn = $('ata-email-clear-btn');
  ataEls.emailSaveBtn = $('ata-email-save-btn');

  // Auth modal elements
  ataEls.authModal = $('ata-auth-modal');
  ataEls.authModalCloseX = $('ata-auth-modal-close-x');
  ataEls.authBanner = $('ata-auth-banner');
  ataEls.authBannerText = $('ata-auth-banner-text');
  ataEls.authSignInForm = $('ata-auth-signin-form');
  ataEls.signInUsername = $('ata-signin-username');
  ataEls.signInPin = $('ata-signin-pin');
  ataEls.authSignOutBtn = $('ata-auth-signout-btn');
  ataEls.savedUsersWrap = $('ata-saved-users-wrap');
  ataEls.savedUsersList = $('ata-saved-users-list');

  // PDF sheet elements
  ataEls.pdfSheet = $('ata-pdf-sheet');
  ataEls.pdfLogo = $('ata-pdf-g4s-logo');
  ataEls.pdfTitle = $('ata-pdf-title');
  ataEls.pdfPeriod = $('ata-pdf-period');
  ataEls.pdfScopeName = $('ata-pdf-scope-name');
  ataEls.pdfScopeCode = $('ata-pdf-scope-code');
  ataEls.pdfScopeZone = $('ata-pdf-scope-zone');
  ataEls.pdfScopeOfficers = $('ata-pdf-scope-officers');
  ataEls.pdfScopePeriod = $('ata-pdf-scope-period');
  ataEls.pdfSumShifts = $('ata-pdf-sum-shifts');
  ataEls.pdfSumCompleted = $('ata-pdf-sum-completed');
  ataEls.pdfSumHours = $('ata-pdf-sum-hours');
  ataEls.pdfSumExceptions = $('ata-pdf-sum-exceptions');
  ataEls.pdfTableBody = $('ata-pdf-table-body');
  ataEls.pdfGeneratedAt = $('ata-pdf-generated-at');

  if (ataEls.pdfLogo) {
    ataEls.pdfLogo.addEventListener('error', () => {
      if (!ataEls.pdfLogo.dataset.fallbackTried) {
        ataEls.pdfLogo.dataset.fallbackTried = '1';
        ataEls.pdfLogo.src = './assets/aistudio/images__1__44af763e.png';
      }
    });
  }

  // Settings listed menu navigation & header quick links
  if (ataEls.tabReports) {
    ataEls.tabReports.addEventListener('click', () => switchSettingsTab('reports'));
  }
  if (ataEls.tabEmail) {
    ataEls.tabEmail.addEventListener('click', () => switchSettingsTab('email'));
  }
  window.addEventListener('g4s:open-user-management', () => {
    ataState.confirmDeleteUserId = '';
    resetUserManageForm();
    hideAtaBanner();
    renderAdminAuthGate();
    if (isDeveloperLoggedIn()) {
      startAdminRealtimeSync();
      loadAndRenderUsersDirectory();
    }
  });
  window.addEventListener('g4s:open-push-notifications', () => {
    ataState.confirmDeleteNotifId = '';
    hideAtaBanner();
    renderAdminAuthGate();
    syncNotifTargetVisibility();
    updateNotifCharCount();
    updateNotifLivePreview();
    if (isDeveloperLoggedIn()) {
      loadAndRenderNotificationsHistory();
    }
  });

  const refreshBackupCloudCounts = async () => {
    if (!isDeveloperLoggedIn()) return;
    if (ataEls.backupRefreshBtn) {
      ataEls.backupRefreshBtn.disabled = true;
      ataEls.backupRefreshBtn.classList.add('is-spinning');
    }
    try {
      const counts = await getFirestoreBackupCounts();
      if (ataEls.backupCountUsers) ataEls.backupCountUsers.textContent = String(counts.users);
      if (ataEls.backupCountMasterlogs) ataEls.backupCountMasterlogs.textContent = String(counts.masterlogs);
      if (ataEls.backupCountNotifs) ataEls.backupCountNotifs.textContent = String(counts.appNotifications);
    } catch (_) {
      // Keep prior display values on transient failure
    } finally {
      if (ataEls.backupRefreshBtn) {
        ataEls.backupRefreshBtn.disabled = false;
        ataEls.backupRefreshBtn.classList.remove('is-spinning');
      }
    }
  };

  const clearBackupImportPreview = () => {
    ataState.backupPendingPayload = null;
    if (ataEls.backupFileInput) ataEls.backupFileInput.value = '';
    if (ataEls.backupPreview) ataEls.backupPreview.classList.add('hidden');
    if (ataEls.backupClearBtn) ataEls.backupClearBtn.classList.add('hidden');
    if (ataEls.backupResult) {
      ataEls.backupResult.classList.add('hidden');
      ataEls.backupResult.textContent = '';
    }
  };

  const formatGiBBytes = (rawBytes) => {
    const bytes = Math.max(0, Number(rawBytes) || 0);
    const GiB = 1024 * 1024 * 1024;
    const MiB = 1024 * 1024;
    const KiB = 1024;
    if (bytes >= GiB) return `${(bytes / GiB).toFixed(2)} GiB`;
    if (bytes >= MiB) return `${(bytes / MiB).toFixed(2)} MiB`;
    if (bytes >= KiB) return `${(bytes / KiB).toFixed(1)} KiB`;
    return `${Math.round(bytes)} B`;
  };

  const setQuotaMeterRow = (valEl, freeEl, pctEl, trackEl, barEl, valText, freeText, pctNum) => {
    const safePct = Math.max(0, Math.min(100, Number(pctNum) || 0));
    if (valEl) valEl.textContent = valText;
    if (freeEl) freeEl.textContent = `Free: ${freeText}`;
    if (pctEl) {
      const usedLbl = String(t('backup.drive.used') || 'used').toLowerCase();
      pctEl.textContent = `${safePct.toFixed(2)}% ${usedLbl}`;
      pctEl.classList.toggle('is-warn', safePct >= 75 && safePct < 90);
      pctEl.classList.toggle('is-danger', safePct >= 90);
    }
    if (barEl) {
      barEl.style.setProperty('--drive-pct', `${safePct}%`);
      barEl.classList.toggle('is-warn', safePct >= 75 && safePct < 90);
      barEl.classList.toggle('is-danger', safePct >= 90);
    }
    if (trackEl) {
      trackEl.setAttribute('aria-valuenow', String(Math.round(safePct)));
    }
  };

  const refreshFirestoreQuotaUi = async (forceRefresh = false) => {
    if (!isAttendanceAdminLoggedIn() || !ataEls.fbQuotaStatus) return;
    try {
      const q = await getFirestoreQuotaSummary({ forceRefresh });
      if (!q || !q.ok) return;
      if (ataEls.fbPtDay) ataEls.fbPtDay.textContent = `${q.dateKeyPT} PT`;

      setQuotaMeterRow(
        ataEls.fbReadsVal,
        ataEls.fbReadsFree,
        ataEls.fbReadsPct,
        ataEls.fbReadsTrack,
        ataEls.fbReadsBar,
        `${q.readUnitsToday.toLocaleString()} / ${q.readLimitDay.toLocaleString()}`,
        q.readFreeDay.toLocaleString(),
        q.readPct
      );

      setQuotaMeterRow(
        ataEls.fbWritesVal,
        ataEls.fbWritesFree,
        ataEls.fbWritesPct,
        ataEls.fbWritesTrack,
        ataEls.fbWritesBar,
        `${q.writeTotalToday.toLocaleString()} / ${q.writeLimitDay.toLocaleString()}`,
        q.writeFreeDay.toLocaleString(),
        q.writePct
      );

      const st = q.storage;
      setQuotaMeterRow(
        ataEls.fbStorageVal,
        ataEls.fbStorageFree,
        ataEls.fbStoragePct,
        ataEls.fbStorageTrack,
        ataEls.fbStorageBar,
        `${formatGiBBytes(st.totalBytes)} / 1.00 GiB`,
        formatGiBBytes(st.freeBytes),
        st.usedPct
      );

      if (ataEls.fbEgressVal && Number.isFinite(Number(q.egressBytesMonth))) {
        const limitGiB = formatGiBBytes(q.egressLimitMonth || 10 * 1024 * 1024 * 1024);
        setQuotaMeterRow(
          ataEls.fbEgressVal,
          ataEls.fbEgressFree,
          ataEls.fbEgressPct,
          ataEls.fbEgressTrack,
          ataEls.fbEgressBar,
          `${formatGiBBytes(q.egressBytesMonth)} / ${limitGiB}`,
          formatGiBBytes(q.egressFreeMonth),
          q.egressPctMonth
        );
      }

      const scopeLbl =
        q.sourceMode === 'shared_all_devices'
          ? 'All-device synced'
          : q.syncError === 'permission-denied'
            ? 'This browser only (publish Firestore rules)'
            : 'This browser only';
      ataEls.fbQuotaStatus.textContent =
        `${scopeLbl} (this browser: ${q.browserReadUnitsToday.toLocaleString()}R / ${q.browserWriteUnitsToday.toLocaleString()}W) • Storage: ${formatGiBBytes(st.docBytes)} docs + ${formatGiBBytes(st.indexBytes)} indexes • Egress today: ${formatGiBBytes(q.egressBytesToday)}`;
    } catch (_) {
      // Keep prior UI values on transient failure
    }
  };

  if (ataEls.fbConsoleBtn) {
    ataEls.fbConsoleBtn.addEventListener('click', () => {
      if (ataEls.inAppConsoleModal) {
        ataEls.inAppConsoleModal.classList.remove('hidden');
        const loggedIn = isAttendanceAdminLoggedIn();
        if (ataEls.inAppAuthStatus) {
          ataEls.inAppAuthStatus.textContent = loggedIn ? 'Signed In (Admin Active)' : 'Not Signed In — Guest Mode';
          ataEls.inAppAuthStatus.className = loggedIn ? 'ata-inapp-badge is-ok' : 'ata-inapp-badge is-warn';
        }
        if (ataEls.inAppQDetails) {
          const reads = ataEls.fbReadsVal?.textContent || '--';
          const writes = ataEls.fbWritesVal?.textContent || '--';
          const storage = ataEls.fbStorageVal?.textContent || '--';
          const ptDay = ataEls.fbPtDay?.textContent || '--';
          ataEls.inAppQDetails.innerHTML = `
            <div><strong>Read Units Today:</strong> ${reads}</div>
            <div><strong>Write Units Today:</strong> ${writes}</div>
            <div><strong>Firestore Storage:</strong> ${storage}</div>
            <div><strong>Billing Window:</strong> ${ptDay} (Pacific Time)</div>
            <div style="margin-top:6px; color:var(--text-muted); font-size:11px;">Tracks all-device shared counters + exact document/index byte formulas. Stays 100% inside APK app without leaving view.</div>
          `;
        }
      } else {
        showAtaBanner(
          'To view official Firebase Console charts, ensure you are logged into your Google account in this browser. Database: ai-studio-g4sprovidentfund-c78fda62-b32a-414a-9a7f-f4e839f3ee2f (Project: second-karma-rc43l).',
          false,
          { toast: true, autoDismissMs: 6500 }
        );
      }
    });
  }

  if (ataEls.inAppConsoleCloseX) {
    ataEls.inAppConsoleCloseX.addEventListener('click', () => {
      if (ataEls.inAppConsoleModal) ataEls.inAppConsoleModal.classList.add('hidden');
    });
  }
  if (ataEls.inAppConsoleCloseBtn) {
    ataEls.inAppConsoleCloseBtn.addEventListener('click', () => {
      if (ataEls.inAppConsoleModal) ataEls.inAppConsoleModal.classList.add('hidden');
    });
  }
  if (ataEls.inAppLoginBtn) {
    ataEls.inAppLoginBtn.addEventListener('click', () => {
      if (ataEls.inAppConsoleModal) ataEls.inAppConsoleModal.classList.add('hidden');
      openAuthModal('signin');
    });
  }
  if (ataEls.inAppConsoleModal) {
    ataEls.inAppConsoleModal.addEventListener('click', (e) => {
      if (e.target === ataEls.inAppConsoleModal) {
        ataEls.inAppConsoleModal.classList.add('hidden');
      }
    });
  }

  const BACKUP_PANEL_META = {
    menu: {
      titleKey: 'tools.backup.title',
      subKey: 'tools.backup.viewSub',
      iconClass: 'tools-icon-backup',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"></ellipse><path d="M3 5v14a9 3 0 0 0 18 0V5"></path><path d="M3 12a9 3 0 0 0 18 0"></path></svg>'
    },
    quota: {
      titleKey: 'backup.quota.title',
      subKey: 'backup.quota.sub',
      iconClass: 'is-quota',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V10"/><path d="M18 20V4"/><path d="M6 20v-4"/></svg>'
    },
    export: {
      titleKey: 'backup.export.title',
      subKey: 'backup.export.sub',
      iconClass: 'is-export',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>'
    },
    import: {
      titleKey: 'backup.import.title',
      subKey: 'backup.import.sub',
      iconClass: 'is-import',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>'
    },
    cleanup: {
      titleKey: 'backup.cleanup.title',
      subKey: 'backup.cleanup.sub',
      iconClass: 'is-cleanup',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>'
    }
  };

  const applyBackupPanelView = (rawPanel) => {
    const panel = BACKUP_PANEL_META[rawPanel] ? rawPanel : 'menu';
    const meta = BACKUP_PANEL_META[panel];
    const menuEl = $('ata-backup-menu');
    const backBtn = $('ata-backup-back-btn');
    const headerTitle = $('ata-backup-header-title');
    const headerSub = $('ata-backup-header-sub');
    const headerIcon = $('ata-backup-header-icon');

    if (menuEl) {
      menuEl.classList.toggle('hidden', panel !== 'menu');
    }
    if (ataEls.backupView) {
      ataEls.backupView.querySelectorAll('[data-backup-panel]').forEach((el) => {
        el.classList.toggle('hidden', el.getAttribute('data-backup-panel') !== panel);
      });
    }
    if (backBtn) {
      backBtn.setAttribute('href', panel === 'menu' ? '#tools' : '#tools-backup');
    }
    if (headerTitle) {
      headerTitle.setAttribute('data-i18n', meta.titleKey);
      headerTitle.textContent = t(meta.titleKey);
    }
    if (headerSub) {
      headerSub.setAttribute('data-i18n', meta.subKey);
      headerSub.textContent = t(meta.subKey);
    }
    if (headerIcon) {
      headerIcon.className = `menu-mod-icon ${meta.iconClass}`;
      headerIcon.innerHTML = meta.svg;
    }
    return panel;
  };

  window.addEventListener('g4s:open-backup', (ev) => {
    hideAtaBanner();
    renderAdminAuthGate();
    const requestedPanel = ev && ev.detail && ev.detail.panel ? ev.detail.panel : 'menu';
    const panel = applyBackupPanelView(requestedPanel);
    if (!isDeveloperLoggedIn()) return;
    if (panel === 'quota') {
      refreshFirestoreQuotaUi(false);
      refreshDriveStorageQuota();
      refreshMailQuota();
      refreshSheetQuota();
      refreshRuntimeQuota();
    } else if (panel === 'export') {
      refreshBackupCloudCounts();
      refreshFirestoreQuotaUi(false);
    } else if (panel === 'cleanup') {
      syncCleanupCutoffUi();
    }
  });

  if (ataEls.backupRefreshBtn) {
    ataEls.backupRefreshBtn.addEventListener('click', () => {
      refreshBackupCloudCounts();
      refreshFirestoreQuotaUi(true);
    });
  }

  if (ataEls.backupExportBtn) {
    ataEls.backupExportBtn.addEventListener('click', async () => {
      if (!isDeveloperLoggedIn() || ataState.backupBusy) return;
      ataState.backupBusy = true;
      ataEls.backupExportBtn.disabled = true;
      const defaultLbl = t('backup.export.btn') || 'Download JSON Backup';
      try {
        const backup = await exportAllFirestoreBackup(({ stage }) => {
          if (ataEls.backupExportLbl) {
            const stageMap = {
              users: 'Reading users...',
              settings: 'Reading email configs...',
              masterlogs: 'Reading masterlogs...',
              notifications: 'Reading notices...'
            };
            ataEls.backupExportLbl.textContent = stageMap[stage] || 'Exporting...';
          }
        });

        const now = new Date();
        const pad2 = (n) => String(n).padStart(2, '0');
        const stamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}`;
        const fileName = `g4s-cumilla-backup-${stamp}.json`;
        const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);

        const adminActor = ataState.activeUser
          ? `${ataState.activeUser.displayName || ataState.activeUser.username} (${ataState.activeUser.username})`
          : 'Admin';
        window.g4sRecordMasterlog?.({
          category: 'system',
          module: 'Admin Backup',
          action: 'Export Cloud JSON Backup',
          status: 'success',
          actor: adminActor,
          actorRole: getActiveActorRole(),
          target: fileName,
          details: `Exported ${backup.counts.users} users, ${backup.counts.userSettings} settings, ${backup.counts.masterlogs} masterlogs, ${backup.counts.appNotifications} push notices.`
        });
        showAtaBanner(`Backup downloaded (${fileName}).`, false, { toast: true, autoDismissMs: 3600 });
        refreshBackupCloudCounts();
        refreshFirestoreQuotaUi(false);
      } catch (err) {
        showAtaBanner(`Export failed: ${err?.message || 'Unable to read Firestore backup.'}`, true);
      } finally {
        ataState.backupBusy = false;
        ataEls.backupExportBtn.disabled = false;
        if (ataEls.backupExportLbl) ataEls.backupExportLbl.textContent = defaultLbl;
      }
    });
  }

  if (ataEls.backupClearBtn) {
    ataEls.backupClearBtn.addEventListener('click', () => {
      clearBackupImportPreview();
      hideAtaBanner();
    });
  }

  if (ataEls.backupFileInput) {
    ataEls.backupFileInput.addEventListener('change', async (event) => {
      hideAtaBanner();
      if (ataEls.backupResult) {
        ataEls.backupResult.classList.add('hidden');
        ataEls.backupResult.textContent = '';
      }
      const file = event.target.files?.[0];
      if (!file) {
        clearBackupImportPreview();
        return;
      }
      try {
        const text = await file.text();
        const rawJson = JSON.parse(text);
        const parsed = parseFirestoreBackupPayload(rawJson);
        if (!parsed.ok) {
          clearBackupImportPreview();
          showAtaBanner(parsed.error || 'Invalid backup file format.', true);
          return;
        }
        ataState.backupPendingPayload = parsed.payload;
        if (ataEls.backupFileName) ataEls.backupFileName.textContent = file.name;
        if (ataEls.backupFileMeta) {
          const exportedLabel = parsed.payload.exportedAt
            ? `Exported ${new Date(parsed.payload.exportedAt).toLocaleString()}`
            : 'External JSON';
          const projLabel = parsed.payload.source.projectId ? ` · ${parsed.payload.source.projectId}` : '';
          ataEls.backupFileMeta.textContent = `${exportedLabel}${projLabel}`;
        }
        if (ataEls.backupPrevUsers) ataEls.backupPrevUsers.textContent = String(parsed.payload.counts.users);
        if (ataEls.backupPrevSettings) ataEls.backupPrevSettings.textContent = String(parsed.payload.counts.userSettings);
        if (ataEls.backupPrevMasterlogs) ataEls.backupPrevMasterlogs.textContent = String(parsed.payload.counts.masterlogs);
        if (ataEls.backupPrevNotifs) ataEls.backupPrevNotifs.textContent = String(parsed.payload.counts.appNotifications);
        if (ataEls.backupPreview) ataEls.backupPreview.classList.remove('hidden');
        if (ataEls.backupClearBtn) ataEls.backupClearBtn.classList.remove('hidden');
      } catch (err) {
        clearBackupImportPreview();
        showAtaBanner(`Could not read JSON file: ${err?.message || 'Invalid JSON syntax.'}`, true);
      }
    });
  }

  if (ataEls.backupImportBtn) {
    ataEls.backupImportBtn.addEventListener('click', async () => {
      if (!isDeveloperLoggedIn() || ataState.backupBusy) return;
      const pending = ataState.backupPendingPayload;
      if (!pending) {
        showAtaBanner('Choose a valid backup .json file first.', true);
        return;
      }
      ataState.backupBusy = true;
      ataEls.backupImportBtn.disabled = true;
      const defaultLbl = t('backup.import.btn') || 'Restore to Firestore';
      const mode = ataEls.backupMode?.value === 'merge' ? 'merge' : 'skip_existing';
      try {
        const res = await importAllFirestoreBackup(pending, {
          mode,
          onProgress: ({ stage, done, total }) => {
            if (ataEls.backupImportLbl) {
              ataEls.backupImportLbl.textContent = `Restoring ${stage} (${done}/${total})...`;
            }
          }
        });

        const summaryLines = [
          `Users: +${res.users.created} created, ${res.users.updated} updated, ${res.users.skipped} skipped${res.users.failed ? `, ${res.users.failed} failed` : ''}`,
          `Email Configs: ${res.userSettings.written} written, ${res.userSettings.skipped} skipped${res.userSettings.failed ? `, ${res.userSettings.failed} failed` : ''}`,
          `Masterlogs: +${res.masterlogs.created} created, ${res.masterlogs.skipped} skipped${res.masterlogs.failed ? `, ${res.masterlogs.failed} failed` : ''}`,
          `Push Notices: +${res.appNotifications.created} created, ${res.appNotifications.skippedExisting + res.appNotifications.skippedExpiredWindow} skipped`
        ];
        if (ataEls.backupResult) {
          ataEls.backupResult.innerHTML = summaryLines.map((line) => `<div>${escapeHtml(line)}</div>`).join('');
          ataEls.backupResult.classList.remove('hidden');
        }

        const adminActor = ataState.activeUser
          ? `${ataState.activeUser.displayName || ataState.activeUser.username} (${ataState.activeUser.username})`
          : 'Developer';
        window.g4sRecordMasterlog?.({
          category: 'system',
          module: 'Admin Backup',
          action: 'Restore Cloud JSON Backup',
          status: 'success',
          actor: adminActor,
          actorRole: getActiveActorRole(),
          target: ataEls.backupFileName?.textContent || 'JSON Backup',
          details: summaryLines.join(' | ')
        });

        await Promise.all([
          loadAndRenderUsersDirectory(),
          syncEmailDraftFromActiveUser(),
          refreshBackupCloudCounts(),
          refreshFirestoreQuotaUi(true)
        ]);
        window.g4sMasterlogsApi?.syncLogs?.({ forceCloud: true }).catch(() => {});
        showAtaBanner('Backup restore completed.', false, { toast: true, autoDismissMs: 3600 });
      } catch (err) {
        showAtaBanner(`Restore failed: ${err?.message || 'Unable to restore backup.'}`, true);
      } finally {
        ataState.backupBusy = false;
        ataEls.backupImportBtn.disabled = false;
        if (ataEls.backupImportLbl) ataEls.backupImportLbl.textContent = defaultLbl;
      }
    });
  }

  // Unified Old Data Cleanup (Same cutoff across Firebase, Google Sheet & Google Drive; preserves Users)
  const computeUnifiedCleanupCutoff = () => {
    const months = Math.max(1, parseInt(ataEls.cleanupMonths?.value || '12', 10) || 12);
    const dt = new Date();
    dt.setMonth(dt.getMonth() - months);
    let cutoffDateKey = '';
    try {
      cutoffDateKey = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Dhaka',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(dt);
    } catch (_) {
      cutoffDateKey = `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
    }
    const parsedMs = Date.parse(`${cutoffDateKey}T00:00:00+06:00`);
    const cutoffMs = Number.isFinite(parsedMs) ? parsedMs : dt.getTime();
    return { months, cutoffDateKey, cutoffMs };
  };

  const syncCleanupCutoffUi = () => {
    const { cutoffDateKey } = computeUnifiedCleanupCutoff();
    if (ataEls.cleanupCutoffBadge) {
      ataEls.cleanupCutoffBadge.textContent = `Before ${cutoffDateKey}`;
    }
    if (ataEls.cleanupConfirmWrap) {
      ataEls.cleanupConfirmWrap.classList.add('hidden');
    }
    if (ataEls.cleanupPreview) {
      ataEls.cleanupPreview.classList.add('hidden');
    }
  };

  const formatDriveBytes = (rawBytes) => {
    const bytes = Math.max(0, Number(rawBytes) || 0);
    const GB = 1024 * 1024 * 1024;
    const MB = 1024 * 1024;
    if (bytes >= GB) {
      return `${(bytes / GB).toFixed(2)} GB`;
    }
    if (bytes >= MB) {
      return `${(bytes / MB).toFixed(1)} MB`;
    }
    if (bytes >= 1024) {
      return `${(bytes / 1024).toFixed(0)} KB`;
    }
    return `${Math.round(bytes)} B`;
  };

  const applyDriveStorageSummary = (storage) => {
    if (!storage || !storage.ok) return false;
    const rawLimit = Number(storage.limitBytes);
    const isUnlimited = Boolean(storage.unlimited) || !Number.isFinite(rawLimit) || rawLimit <= 0;
    const limitBytes = isUnlimited ? 0 : rawLimit;
    const usedBytes = Math.max(0, Number(storage.usedBytes) || 0);
    const freeBytes = isUnlimited
      ? 0
      : Number.isFinite(Number(storage.freeBytes))
        ? Math.max(0, Number(storage.freeBytes))
        : Math.max(0, limitBytes - usedBytes);
    const usedPct = isUnlimited
      ? 0
      : Math.max(
          0,
          Math.min(100, Number.isFinite(Number(storage.usedPct)) ? Number(storage.usedPct) : (usedBytes / limitBytes) * 100)
        );

    if (ataEls.driveUsed) ataEls.driveUsed.textContent = formatDriveBytes(usedBytes);
    if (ataEls.driveFree) ataEls.driveFree.textContent = isUnlimited ? 'Unlimited' : formatDriveBytes(freeBytes);
    if (ataEls.driveLimit) ataEls.driveLimit.textContent = isUnlimited ? 'Unlimited' : formatDriveBytes(limitBytes);
    if (ataEls.drivePct) {
      const usedLbl = String(t('backup.drive.used') || 'used').toLowerCase();
      ataEls.drivePct.textContent = isUnlimited ? 'Unlimited' : `${usedPct.toFixed(1)}% ${usedLbl}`;
      ataEls.drivePct.classList.toggle('is-warn', !isUnlimited && usedPct >= 75 && usedPct < 90);
      ataEls.drivePct.classList.toggle('is-danger', !isUnlimited && usedPct >= 90);
    }
    if (ataEls.driveBarFill) {
      ataEls.driveBarFill.style.setProperty('--drive-pct', `${usedPct}%`);
      ataEls.driveBarFill.classList.toggle('is-warn', !isUnlimited && usedPct >= 75 && usedPct < 90);
      ataEls.driveBarFill.classList.toggle('is-danger', !isUnlimited && usedPct >= 90);
    }
    if (ataEls.driveProgressbar) {
      ataEls.driveProgressbar.setAttribute('aria-valuenow', String(Math.round(usedPct)));
    }
    if (ataEls.driveStatus) {
      const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const isTotal = storage.scope === 'account_total';
      if (isTotal) {
        const drivePart = formatDriveBytes(storage.usageInDriveBytes || 0);
        const otherPart = formatDriveBytes(storage.gmailPhotosBytes || 0);
        const trashBytes = Number(storage.usageInTrashBytes) || 0;
        const trashPart = trashBytes > 0 ? `, Trash ${formatDriveBytes(trashBytes)}` : '';
        ataEls.driveStatus.textContent = isUnlimited
          ? `Total account: ${formatDriveBytes(usedBytes)} (Drive ${drivePart}, Gmail/Photos ${otherPart}${trashPart}) • Unlimited • ${timeLabel}`
          : `Total account (Drive ${drivePart}, Gmail/Photos ${otherPart}${trashPart}) • Checked ${timeLabel}`;
      } else {
        ataEls.driveStatus.textContent = isUnlimited
          ? `Drive files only (excludes Gmail & Photos) • Enable Drive API in Apps Script for full total • ${timeLabel}`
          : `Drive files only (excludes Gmail & Photos) • Enable Drive API in Apps Script for full account total • ${timeLabel}`;
      }
      ataEls.driveStatus.dataset.loadedOnce = '1';
    }
    return true;
  };

  const callSheetCleanupEndpoint = async (action, cutoff = {}, extra = {}) => {
    const scriptUrl = getAttScriptUrl();
    if (!scriptUrl) {
      return { ok: false, missingScript: true, message: 'Google Sheet Web App URL is not configured.' };
    }
    const res = await fetch(scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action,
        cutoffMs: cutoff.cutoffMs,
        cutoffDateKey: cutoff.cutoffDateKey,
        months: cutoff.months,
        ...extra
      })
    });
    if (!res.ok) {
      return { ok: false, message: `HTTP ${res.status}` };
    }
    const data = await res.json();
    return data && typeof data === 'object' ? data : { ok: false, message: 'Invalid Apps Script response.' };
  };

  const refreshDriveStorageQuota = async () => {
    if (!isDeveloperLoggedIn() || !ataEls.driveQuotaBox) return;
    if (ataEls.driveRefreshBtn) {
      ataEls.driveRefreshBtn.disabled = true;
      ataEls.driveRefreshBtn.classList.add('is-spinning');
    }
    if (ataEls.driveStatus && !ataEls.driveStatus.dataset.loadedOnce) {
      ataEls.driveStatus.textContent = 'Checking live Google Drive storage...';
    }
    try {
      const res = await callSheetCleanupEndpoint('drivestorage', {});
      if (applyDriveStorageSummary(res)) {
        if (ataEls.driveStatus) ataEls.driveStatus.dataset.loadedOnce = '1';
      } else if (ataEls.driveStatus) {
        ataEls.driveStatus.textContent =
          res?.code === 'UNKNOWN_ACTION'
            ? 'Redeploy AppsScript.gs once as a new Web App version to view live Drive usage.'
            : `Drive storage unavailable (${res?.message || 'check Apps Script URL'}).`;
      }
    } catch (err) {
      if (ataEls.driveStatus) {
        ataEls.driveStatus.textContent = `Drive storage check failed (${err?.message || 'network error'}).`;
      }
    } finally {
      if (ataEls.driveRefreshBtn) {
        ataEls.driveRefreshBtn.disabled = false;
        ataEls.driveRefreshBtn.classList.remove('is-spinning');
      }
    }
  };

  if (ataEls.driveRefreshBtn) {
    ataEls.driveRefreshBtn.addEventListener('click', () => {
      refreshDriveStorageQuota();
    });
  }

  document.querySelectorAll('[data-mail-refresh-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      refreshMailQuota();
    });
  });

  document.querySelectorAll('[data-sheet-refresh-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      refreshSheetQuota();
    });
  });

  document.querySelectorAll('[data-runtime-refresh-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      refreshRuntimeQuota();
    });
  });

  syncCleanupCutoffUi();

  if (ataEls.cleanupMonths) {
    ataEls.cleanupMonths.addEventListener('change', () => {
      syncCleanupCutoffUi();
      if (ataEls.cleanupResult) {
        ataEls.cleanupResult.classList.add('hidden');
        ataEls.cleanupResult.textContent = '';
      }
    });
  }

  if (ataEls.cleanupScanBtn) {
    ataEls.cleanupScanBtn.addEventListener('click', async () => {
      if (!isDeveloperLoggedIn() || ataState.backupBusy) return;
      hideAtaBanner();
      if (ataEls.cleanupResult) {
        ataEls.cleanupResult.classList.add('hidden');
        ataEls.cleanupResult.textContent = '';
      }
      if (ataEls.cleanupConfirmWrap) {
        ataEls.cleanupConfirmWrap.classList.add('hidden');
      }
      ataState.backupBusy = true;
      ataEls.cleanupScanBtn.disabled = true;
      const defaultLbl = t('backup.cleanup.scanBtn') || 'Scan Old Data';
      if (ataEls.cleanupScanLbl) ataEls.cleanupScanLbl.textContent = 'Scanning...';

      const cutoff = computeUnifiedCleanupCutoff();
      if (ataEls.cleanupCutoffBadge) {
        ataEls.cleanupCutoffBadge.textContent = `Before ${cutoff.cutoffDateKey}`;
      }

      try {
        const [fbPreview, sheetPreview] = await Promise.all([
          previewOldFirestoreData(cutoff.cutoffMs),
          callSheetCleanupEndpoint('previewolddata', cutoff).catch((err) => ({
            ok: false,
            message: err?.message || 'Apps Script unreachable.'
          }))
        ]);

        const notifsCount = Number(fbPreview.appNotifications) || 0;
        const mlogsCount = Number(fbPreview.masterlogs) || 0;
        const fbTotal = mlogsCount + notifsCount;
        if (ataEls.cleanupPrevFb) ataEls.cleanupPrevFb.textContent = String(fbTotal);
        const setTxt = (id, v) => {
          const el = $(id);
          if (el) el.textContent = String(v);
        };
        setTxt('ata-cleanup-count-notifs', notifsCount);
        setTxt('ata-cleanup-count-mlogs', mlogsCount);

        if (sheetPreview && sheetPreview.ok) {
          const attRowsCount = Number(sheetPreview.attendanceRows) || 0;
          const mailRowsCount = Number(sheetPreview.mailLogRows) || 0;
          const driveCount = Number(sheetPreview.driveFiles) || 0;
          if (ataEls.cleanupPrevSheet) ataEls.cleanupPrevSheet.textContent = String(attRowsCount + mailRowsCount);
          if (ataEls.cleanupPrevDrive) ataEls.cleanupPrevDrive.textContent = String(driveCount);
          setTxt('ata-cleanup-count-maillogs', mailRowsCount);
          setTxt('ata-cleanup-count-drive', driveCount);
          setTxt('ata-cleanup-count-attrows', attRowsCount);
          if (sheetPreview.driveStorage) {
            applyDriveStorageSummary(sheetPreview.driveStorage);
          }
          if (ataEls.cleanupSheetNote) {
            ataEls.cleanupSheetNote.classList.add('hidden');
            ataEls.cleanupSheetNote.textContent = '';
          }
        } else {
          if (ataEls.cleanupPrevSheet) ataEls.cleanupPrevSheet.textContent = '--';
          if (ataEls.cleanupPrevDrive) ataEls.cleanupPrevDrive.textContent = '--';
          setTxt('ata-cleanup-count-maillogs', '--');
          setTxt('ata-cleanup-count-drive', '--');
          setTxt('ata-cleanup-count-attrows', '--');
          if (ataEls.cleanupSheetNote) {
            const noteMsg =
              sheetPreview?.code === 'UNKNOWN_ACTION'
                ? 'Update your Google Apps Script (AppsScript.gs) deployment once to include Sheet & Drive cleanup on this same date.'
                : `Sheet/Drive scan unavailable (${sheetPreview?.message || 'check Apps Script URL'}). Firebase layers can still be cleaned.`;
            ataEls.cleanupSheetNote.textContent = noteMsg;
            ataEls.cleanupSheetNote.classList.remove('hidden');
          }
        }

        syncCleanupLayerState();
        if (ataEls.cleanupPreview) ataEls.cleanupPreview.classList.remove('hidden');
      } catch (err) {
        showAtaBanner(`Scan failed: ${err?.message || 'Unable to scan old records.'}`, true);
      } finally {
        ataState.backupBusy = false;
        ataEls.cleanupScanBtn.disabled = false;
        if (ataEls.cleanupScanLbl) ataEls.cleanupScanLbl.textContent = defaultLbl;
      }
    });
  }

  const getSelectedCleanupLayers = () => ({
    notifs: Boolean($('ata-cleanup-layer-notifs')?.checked),
    mlogs: Boolean($('ata-cleanup-layer-mlogs')?.checked),
    maillogs: Boolean($('ata-cleanup-layer-maillogs')?.checked),
    drive: Boolean($('ata-cleanup-layer-drive')?.checked),
    attrows: Boolean($('ata-cleanup-layer-attrows')?.checked)
  });

  const getSelectedLayerLabels = (layers) => {
    const out = [];
    if (layers.notifs) out.push('L1 Push Notices');
    if (layers.mlogs) out.push('L2 Masterlogs');
    if (layers.maillogs) out.push('L3 Mail Logs');
    if (layers.drive) out.push('L4 Selfies');
    if (layers.attrows) out.push('L5 Attendance Rows');
    return out;
  };

  const syncCleanupLayerState = () => {
    const layers = getSelectedCleanupLayers();
    const count = Object.values(layers).filter(Boolean).length;
    const pill = $('ata-cleanup-selected-count');
    if (pill) pill.textContent = `${count}/5`;
    if (ataEls.cleanupRunBtn) ataEls.cleanupRunBtn.disabled = count === 0;
    const runLbl = $('ata-cleanup-run-lbl');
    if (runLbl) {
      const base = t('backup.cleanup.deleteSelected') || 'Delete Selected Layers';
      runLbl.textContent = count > 0 ? `${base} (${count})` : base;
    }
    document.querySelectorAll('.ata-cleanup-layer-cb').forEach((cb) => {
      const row = cb.closest('.ata-cleanup-layer-row');
      if (row) row.classList.toggle('is-checked', cb.checked);
    });
  };

  document.querySelectorAll('.ata-cleanup-layer-cb').forEach((cb) => {
    cb.addEventListener('change', () => {
      if (ataEls.cleanupConfirmWrap) ataEls.cleanupConfirmWrap.classList.add('hidden');
      syncCleanupLayerState();
    });
  });

  const presetSafeBtn = $('ata-cleanup-preset-safe');
  if (presetSafeBtn) {
    presetSafeBtn.addEventListener('click', () => {
      const setChk = (id, v) => {
        const el = $(id);
        if (el) el.checked = v;
      };
      setChk('ata-cleanup-layer-notifs', true);
      setChk('ata-cleanup-layer-mlogs', true);
      setChk('ata-cleanup-layer-maillogs', true);
      setChk('ata-cleanup-layer-drive', true);
      setChk('ata-cleanup-layer-attrows', false);
      if (ataEls.cleanupConfirmWrap) ataEls.cleanupConfirmWrap.classList.add('hidden');
      syncCleanupLayerState();
    });
  }

  const presetAllBtn = $('ata-cleanup-preset-all');
  if (presetAllBtn) {
    presetAllBtn.addEventListener('click', () => {
      document.querySelectorAll('.ata-cleanup-layer-cb').forEach((cb) => {
        cb.checked = true;
      });
      if (ataEls.cleanupConfirmWrap) ataEls.cleanupConfirmWrap.classList.add('hidden');
      syncCleanupLayerState();
    });
  }

  syncCleanupLayerState();

  if (ataEls.cleanupRunBtn) {
    ataEls.cleanupRunBtn.addEventListener('click', () => {
      if (!isDeveloperLoggedIn() || ataState.backupBusy) return;
      const layers = getSelectedCleanupLayers();
      const labels = getSelectedLayerLabels(layers);
      if (!labels.length) {
        showAtaBanner('Select at least one deletion layer first.', true);
        return;
      }
      const cutoff = computeUnifiedCleanupCutoff();
      const warning = layers.attrows
        ? ' Note: L5 will permanently remove official Attendance Sheet rows.'
        : ' Official Attendance Sheet rows (L5), Users & PF records stay protected.';
      if (ataEls.cleanupConfirmText) {
        ataEls.cleanupConfirmText.textContent = `Permanently delete [${labels.join(', ')}] older than ${cutoff.cutoffDateKey} (${cutoff.months} months)?${warning}`;
      }
      if (ataEls.cleanupConfirmWrap) {
        ataEls.cleanupConfirmWrap.classList.remove('hidden');
      }
    });
  }

  if (ataEls.cleanupCancelBtn) {
    ataEls.cleanupCancelBtn.addEventListener('click', () => {
      if (ataEls.cleanupConfirmWrap) ataEls.cleanupConfirmWrap.classList.add('hidden');
    });
  }

  if (ataEls.cleanupConfirmBtn) {
    ataEls.cleanupConfirmBtn.addEventListener('click', async () => {
      if (!isDeveloperLoggedIn() || ataState.backupBusy) return;
      const layers = getSelectedCleanupLayers();
      const labels = getSelectedLayerLabels(layers);
      if (!labels.length) return;

      const wantFb = layers.notifs || layers.mlogs;
      const wantSheet = layers.maillogs || layers.drive || layers.attrows;

      ataState.backupBusy = true;
      ataEls.cleanupConfirmBtn.disabled = true;
      if (ataEls.cleanupCancelBtn) ataEls.cleanupCancelBtn.disabled = true;
      const defaultLbl = t('backup.cleanup.confirmBtn') || 'Yes, Delete Permanently';
      if (ataEls.cleanupConfirmLbl) ataEls.cleanupConfirmLbl.textContent = 'Deleting...';

      const cutoff = computeUnifiedCleanupCutoff();
      try {
        const [fbRes, sheetRes] = await Promise.all([
          wantFb
            ? deleteOldFirestoreData(cutoff.cutoffMs, {
                deleteMasterlogs: layers.mlogs,
                deleteNotifications: layers.notifs,
                onProgress: ({ stage, deleted }) => {
                  if (ataEls.cleanupConfirmLbl) {
                    ataEls.cleanupConfirmLbl.textContent = `Deleting ${stage} (${deleted})...`;
                  }
                }
              })
            : Promise.resolve({ masterlogsDeleted: 0, appNotificationsDeleted: 0, failed: 0 }),
          wantSheet
            ? callSheetCleanupEndpoint('cleanupolddata', cutoff, {
                deleteMailLogRows: layers.maillogs,
                deleteDriveFiles: layers.drive,
                deleteAttendanceRows: layers.attrows
              }).catch((err) => ({
                ok: false,
                message: err?.message || 'Apps Script unreachable.'
              }))
            : Promise.resolve({ skipped: true })
        ]);

        const lines = [
          `Cutoff Date: Before ${cutoff.cutoffDateKey} (${cutoff.months} months) • Layers: ${labels.join(', ')}`
        ];
        if (wantFb) {
          lines.push(
            `Firebase: ${layers.notifs ? `${fbRes.appNotificationsDeleted} notices` : 'L1 skipped'} · ${layers.mlogs ? `${fbRes.masterlogsDeleted} masterlogs` : 'L2 skipped'} deleted`
          );
        }

        if (!wantSheet) {
          lines.push('Google Sheet & Drive: skipped (no L3–L5 layer selected)');
        } else if (sheetRes && sheetRes.ok) {
          lines.push(
            `Google Sheet: ${layers.maillogs ? `${sheetRes.deletedMailLogRows || 0} mail logs` : 'L3 skipped'} · ${layers.attrows ? `${sheetRes.deletedAttendanceRows || 0} attendance rows` : 'L5 skipped'} deleted`
          );
          if (layers.drive) {
            lines.push(
              `Google Drive: ${sheetRes.trashedDriveFiles || 0} selfies moved to Trash (${sheetRes.removedEmptyFolders || 0} empty folders removed)`
            );
          }
          if (sheetRes.supportsLayers !== true) {
            lines.push('Tip: Redeploy AppsScript.gs once so per-layer filtering (L3–L5) runs selectively on the server.');
          }
          if (sheetRes.driveStorage) {
            applyDriveStorageSummary(sheetRes.driveStorage);
          } else {
            refreshDriveStorageQuota();
          }
        } else {
          lines.push(
            `Google Sheet & Drive: skipped (${sheetRes?.code === 'UNKNOWN_ACTION' ? 'update & redeploy AppsScript.gs first' : (sheetRes?.message || 'unavailable')})`
          );
        }

        if (ataEls.cleanupResult) {
          ataEls.cleanupResult.innerHTML = lines.map((line) => `<div>${escapeHtml(line)}</div>`).join('');
          ataEls.cleanupResult.classList.remove('hidden');
        }
        if (ataEls.cleanupConfirmWrap) ataEls.cleanupConfirmWrap.classList.add('hidden');

        const adminActor = ataState.activeUser
          ? `${ataState.activeUser.displayName || ataState.activeUser.username} (${ataState.activeUser.username})`
          : 'Admin';
        window.g4sRecordMasterlog?.({
          category: 'system',
          module: 'Old Data Cleanup',
          action: 'Unified Retention Cleanup',
          status: 'success',
          actor: adminActor,
          actorRole: getActiveActorRole(),
          target: `Before ${cutoff.cutoffDateKey}`,
          details: lines.join(' | ')
        });

        await Promise.all([refreshBackupCloudCounts(), pullSheetAttendanceData(), refreshFirestoreQuotaUi(true)]);
        renderAllViews();
        window.g4sMasterlogsApi?.syncLogs?.({ forceCloud: true }).catch(() => {});
        showAtaBanner(`Old data before ${cutoff.cutoffDateKey} cleaned up.`, false, { toast: true, autoDismissMs: 3800 });
      } catch (err) {
        showAtaBanner(`Cleanup failed: ${err?.message || 'Unable to delete old data.'}`, true);
      } finally {
        ataState.backupBusy = false;
        ataEls.cleanupConfirmBtn.disabled = false;
        if (ataEls.cleanupCancelBtn) ataEls.cleanupCancelBtn.disabled = false;
        if (ataEls.cleanupConfirmLbl) ataEls.cleanupConfirmLbl.textContent = defaultLbl;
      }
    });
  }
  if (ataEls.menuBackBtn) {
    ataEls.menuBackBtn.addEventListener('click', () => {
      switchSettingsTab(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  // Admin User Management & Admin Profile bindings
  if (ataEls.umModal && ataEls.umModal.parentNode !== document.body) {
    document.body.appendChild(ataEls.umModal);
  }
  if (ataEls.umModal) {
    const scrollUmFieldIntoView = (fieldEl) => {
      if (!fieldEl || ataEls.umModal.classList.contains('hidden')) return;
      const bodyEl = fieldEl.closest('.tools-modal-body');
      if (!bodyEl) return;
      const fieldWrap = fieldEl.closest('.ata-field') || fieldEl;
      const bodyRect = bodyEl.getBoundingClientRect();
      const fieldRect = fieldWrap.getBoundingClientRect();
      const pad = 16;
      if (fieldRect.top < bodyRect.top + pad) {
        bodyEl.scrollTo({
          top: Math.max(0, bodyEl.scrollTop + (fieldRect.top - bodyRect.top) - pad),
          behavior: 'smooth'
        });
      } else if (fieldRect.bottom > bodyRect.bottom - pad) {
        bodyEl.scrollTo({
          top: bodyEl.scrollTop + (fieldRect.bottom - bodyRect.bottom) + pad,
          behavior: 'smooth'
        });
      }
    };

    ataEls.umModal.addEventListener('click', (e) => {
      if (e.target === ataEls.umModal) {
        hideAtaBanner();
        resetUserManageForm();
      }
    });
    ataEls.umModal.addEventListener('focusin', (e) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (!target.matches('input, select, textarea')) return;
      syncUmModalViewport();
      setTimeout(() => {
        syncUmModalViewport();
        scrollUmFieldIntoView(target);
      }, 240);
      setTimeout(() => scrollUmFieldIntoView(target), 420);
    });
    ataEls.umModal.addEventListener('focusout', () => {
      setTimeout(() => {
        if (ataEls.umModal && !ataEls.umModal.contains(document.activeElement)) {
          syncUmModalViewport();
        }
      }, 120);
    });
    ataEls.umModal.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const target = e.target;
      if (!(target instanceof HTMLInputElement)) return;
      if (target.getAttribute('enterkeyhint') !== 'next') return;
      const form = target.closest('form');
      if (!form) return;
      const fields = Array.from(form.querySelectorAll('input:not([disabled]):not([readonly]), select:not([disabled])'))
        .filter((el) => el.offsetParent !== null);
      const idx = fields.indexOf(target);
      const next = idx >= 0 ? fields[idx + 1] : null;
      if (next) {
        e.preventDefault();
        next.focus();
      }
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncUmModalViewport);
      window.visualViewport.addEventListener('scroll', syncUmModalViewport);
    }
    window.addEventListener('resize', syncUmModalViewport);
  }
  if (ataEls.umPinToggle && ataEls.umPin) {
    ataEls.umPinToggle.addEventListener('click', () => {
      setUmPinVisible(ataEls.umPin.type === 'password');
    });
  }
  if (ataEls.umCurrentPinToggle) {
    ataEls.umCurrentPinToggle.addEventListener('click', () => {
      ataState.editingCurrentPinVisible = !ataState.editingCurrentPinVisible;
      const editingUser = ataState.usersDirectory.find((u) => u.id === ataState.editingUserId);
      syncUmCurrentPinRow(editingUser || { role: ataEls.umRole?.value, loginCode: ataState.editingCurrentPin });
    });
  }
  if (ataEls.umRoleTabs) {
    ataEls.umRoleTabs.querySelectorAll('[data-um-role-filter]').forEach((tab) => {
      tab.addEventListener('click', () => {
        ataState.userRoleFilter = tab.dataset.umRoleFilter || 'all';
        ataState.confirmDeleteUserId = '';
        renderUsersDirectoryList();
      });
    });
  }
  if (ataEls.umSearch) {
    ataEls.umSearch.addEventListener('input', () => {
      ataState.userSearch = String(ataEls.umSearch.value || '');
      ataState.confirmDeleteUserId = '';
      renderUsersDirectoryList();
    });
  }
  if (ataEls.umSearchClear && ataEls.umSearch) {
    ataEls.umSearchClear.addEventListener('click', () => {
      ataEls.umSearch.value = '';
      ataState.userSearch = '';
      renderUsersDirectoryList();
      ataEls.umSearch.focus();
    });
  }
  if (ataEls.umOpenAddBtn) {
    ataEls.umOpenAddBtn.addEventListener('click', openAddUserForm);
  }
  if (ataEls.umForm) {
    ataEls.umForm.addEventListener('submit', handleUserManageSubmit);
  }
  if (ataEls.umUidLookupBtn) {
    ataEls.umUidLookupBtn.addEventListener('click', lookupUmGuardsMasterByUid);
  }
  if (ataEls.umCode) {
    ataEls.umCode.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !ataEls.umCode.readOnly) {
        e.preventDefault();
        lookupUmGuardsMasterByUid();
      }
    });
  }
  if (ataEls.umRole) {
    ataEls.umRole.addEventListener('change', () => {
      syncUserManageRoleFields(ataEls.umRole.value);
    });
  }
  if (ataEls.umCancelBtn) {
    ataEls.umCancelBtn.addEventListener('click', () => {
      hideAtaBanner();
      resetUserManageForm();
    });
  }
  if (ataEls.umCloseXBtn) {
    ataEls.umCloseXBtn.addEventListener('click', () => {
      hideAtaBanner();
      resetUserManageForm();
    });
  }
  if (ataEls.mailConfirmCloseX) {
    ataEls.mailConfirmCloseX.addEventListener('click', closeMailConfirmModal);
  }
  if (ataEls.mailConfirmCancelBtn) {
    ataEls.mailConfirmCancelBtn.addEventListener('click', closeMailConfirmModal);
  }
  if (ataEls.mailConfirmEditBtn) {
    ataEls.mailConfirmEditBtn.addEventListener('click', () => {
      closeMailConfirmModal();
      switchSettingsTab('email');
      if (ataEls.emailToInput) ataEls.emailToInput.focus();
    });
  }
  if (ataEls.mailConfirmSendBtn) {
    ataEls.mailConfirmSendBtn.addEventListener('click', () => {
      executePendingMailReport();
    });
  }
  if (ataEls.mailConfirmModal) {
    ataEls.mailConfirmModal.addEventListener('click', (e) => {
      if (e.target === ataEls.mailConfirmModal) {
        closeMailConfirmModal();
      }
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ataEls.umModal && !ataEls.umModal.classList.contains('hidden')) {
      e.preventDefault();
      hideAtaBanner();
      resetUserManageForm();
      return;
    }
    if (e.key === 'Escape' && ataEls.mailConfirmModal && !ataEls.mailConfirmModal.classList.contains('hidden')) {
      closeMailConfirmModal();
    }
  });
  if (ataEls.umRefreshBtn) {
    ataEls.umRefreshBtn.addEventListener('click', () => {
      loadAndRenderUsersDirectory();
    });
  }
  if (ataEls.umName) {
    ataEls.umName.addEventListener('input', () => {
      const pos = ataEls.umName.selectionStart;
      ataEls.umName.value = ataEls.umName.value.toUpperCase();
      if (pos !== null) ataEls.umName.setSelectionRange(pos, pos);
    });
  }
  if (ataEls.toolsApName) {
    ataEls.toolsApName.addEventListener('input', () => {
      const pos = ataEls.toolsApName.selectionStart;
      ataEls.toolsApName.value = ataEls.toolsApName.value.toUpperCase();
      if (pos !== null) ataEls.toolsApName.setSelectionRange(pos, pos);
    });
  }
  if (ataEls.toolsApForm) {
    ataEls.toolsApForm.addEventListener('submit', handleAdminProfileSubmit);
  }

  // Admin Push Notification panel events
  if (ataEls.notifTplUpdateBtn) {
    ataEls.notifTplUpdateBtn.addEventListener('click', () => applyNotificationTemplate('apk_update'));
  }
  if (ataEls.notifTplGeneralBtn) {
    ataEls.notifTplGeneralBtn.addEventListener('click', () => applyNotificationTemplate('general'));
  }
  if (ataEls.notifTplDutyBtn) {
    ataEls.notifTplDutyBtn.addEventListener('click', () => applyNotificationTemplate('duty'));
  }
  if (ataEls.notifTitle) {
    ataEls.notifTitle.addEventListener('input', updateNotifLivePreview);
  }
  if (ataEls.notifCategory) {
    ataEls.notifCategory.addEventListener('change', updateNotifLivePreview);
  }
  if (ataEls.notifActionType) {
    ataEls.notifActionType.addEventListener('change', () => {
      syncNotifTargetVisibility();
      updateNotifLivePreview();
    });
  }
  if (ataEls.notifActionTarget) {
    ataEls.notifActionTarget.addEventListener('change', updateNotifLivePreview);
  }
  if (ataEls.notifMessage) {
    ataEls.notifMessage.addEventListener('input', () => {
      updateNotifCharCount();
      updateNotifLivePreview();
    });
  }
  if (ataEls.notifForm) {
    ataEls.notifForm.addEventListener('submit', handlePushNotificationSubmit);
  }
  if (ataEls.notifResetBtn) {
    ataEls.notifResetBtn.addEventListener('click', () => {
      hideAtaBanner();
      if (ataEls.notifTitle) ataEls.notifTitle.value = '';
      if (ataEls.notifMessage) ataEls.notifMessage.value = '';
      if (ataEls.notifCategory) ataEls.notifCategory.value = 'apk_update';
      if (ataEls.notifActionType) ataEls.notifActionType.value = 'apk_update';
      syncNotifTargetVisibility();
      updateNotifCharCount();
      updateNotifLivePreview();
    });
  }
  if (ataEls.notifRefreshBtn) {
    ataEls.notifRefreshBtn.addEventListener('click', () => loadAndRenderNotificationsHistory());
  }

  // Account & Auth Modal events
  if (ataEls.userAccountBtn) {
    ataEls.userAccountBtn.addEventListener('click', () => openAuthModal('signin'));
  }
  if (ataEls.emailGateLoginBtn) {
    ataEls.emailGateLoginBtn.addEventListener('click', () => openAuthModal('signin'));
  }
  if (ataEls.authModalCloseX) {
    ataEls.authModalCloseX.addEventListener('click', () => closeAuthModal({ restoreFocus: true }));
  }
  if (ataEls.authModal) {
    ataEls.authModal.addEventListener('click', (e) => {
      if (e.target === ataEls.authModal) closeAuthModal();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isAuthModalOpen()) {
      closeAuthModal({ restoreFocus: true });
    }
  });
  if (ataEls.authTabSignIn) {
    ataEls.authTabSignIn.addEventListener('click', () => switchAuthMode('signin'));
  }

  // Admin Gate Password Toggle & Form Submit
  const ataGatePinToggle = $('ata-gate-pin-toggle');
  const setAtaGatePinVisible = (visible) => {
    if (!ataEls.gatePin) return;
    ataEls.gatePin.type = visible ? 'text' : 'password';
    if (!ataGatePinToggle) return;
    ataGatePinToggle.setAttribute('aria-pressed', visible ? 'true' : 'false');
    ataGatePinToggle.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
    const openIcon = ataGatePinToggle.querySelector('.ata-eye-open');
    const closedIcon = ataGatePinToggle.querySelector('.ata-eye-closed');
    if (openIcon) openIcon.classList.toggle('hidden', visible);
    if (closedIcon) closedIcon.classList.toggle('hidden', !visible);
  };
  if (ataGatePinToggle && ataEls.gatePin) {
    ataGatePinToggle.addEventListener('click', () => {
      setAtaGatePinVisible(ataEls.gatePin.type === 'password');
    });
  }

  if (ataEls.gateLoginForm) {
    ataEls.gateLoginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAtaBanner();
      const rawUser = String(ataEls.gateUsername?.value || '').trim();
      const pin = String(ataEls.gatePin?.value || '');

      const res = await authenticateAdminUser(rawUser, pin);
      if (!res.ok) {
        window.g4sRecordMasterlog?.({
          category: 'auth_users',
          module: 'Attendance Admin Auth',
          action: 'Failed Admin Login',
          status: 'error',
          actor: rawUser || 'Unknown Admin',
          actorRole: 'admin',
          target: 'Attendance Admin',
          details: res.message || 'Invalid username or password.'
        });
        showAtaBanner(res.message, true);
        return;
      }

      const loggedRole = normalizeStaffRole(res.user.role);
      setAtaGatePinVisible(false);
      saveActiveUserSession(res.user);
      startAdminRealtimeSync();
      await syncEmailDraftFromActiveUser();
      renderAdminAuthGate();
      renderAllViews();
      if (isDeveloperLoggedIn()) {
        window.g4sMasterlogsApi?.syncLogs?.({ forceCloud: true }).catch(() => {});
      }
      window.g4sRecordMasterlog?.({
        category: 'auth_users',
        module: 'Attendance Admin Auth',
        action: loggedRole === 'developer' ? 'Developer Login (Attendance)' : 'Admin Login (Attendance)',
        status: 'success',
        actor: `${res.user.displayName || res.user.username} (${res.user.username})`,
        actorRole: loggedRole,
        target: 'Attendance Admin',
        details: `${getStaffRoleLabel(loggedRole)} logged in to Admin Dashboard.`
      });
      showAtaBanner(t('ata.auth.msgSignedIn', { user: res.user.displayName || res.user.username }), false, {
        toast: true,
        autoDismissMs: 2800
      });
    });
  }

  // Settings Gate Password Toggle & Form Submit
  const settingsGatePinToggle = $('ata-settings-gate-pin-toggle');
  const setSettingsGatePinVisible = (visible) => {
    if (!ataEls.settingsGatePin) return;
    ataEls.settingsGatePin.type = visible ? 'text' : 'password';
    if (!settingsGatePinToggle) return;
    settingsGatePinToggle.setAttribute('aria-pressed', visible ? 'true' : 'false');
    settingsGatePinToggle.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
    const openIcon = settingsGatePinToggle.querySelector('.ata-eye-open');
    const closedIcon = settingsGatePinToggle.querySelector('.ata-eye-closed');
    if (openIcon) openIcon.classList.toggle('hidden', visible);
    if (closedIcon) closedIcon.classList.toggle('hidden', !visible);
  };
  if (settingsGatePinToggle && ataEls.settingsGatePin) {
    settingsGatePinToggle.addEventListener('click', () => {
      setSettingsGatePinVisible(ataEls.settingsGatePin.type === 'password');
    });
  }

  if (ataEls.settingsGateForm) {
    ataEls.settingsGateForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAtaBanner();
      const rawUser = String(ataEls.settingsGateUser?.value || '').trim();
      const pin = String(ataEls.settingsGatePin?.value || '');

      const res = await authenticateAdminUser(rawUser, pin);
      if (!res.ok) {
        window.g4sRecordMasterlog?.({
          category: 'auth_users',
          module: 'Attendance Admin Auth',
          action: 'Failed Admin Login (Settings)',
          status: 'error',
          actor: rawUser || 'Unknown Admin',
          actorRole: 'admin',
          target: 'Attendance Settings',
          details: res.message || 'Invalid username or password.'
        });
        showAtaBanner(res.message, true);
        return;
      }

      const loggedRole = normalizeStaffRole(res.user.role);
      setSettingsGatePinVisible(false);
      if (ataEls.settingsGatePin) ataEls.settingsGatePin.value = '';
      saveActiveUserSession(res.user);
      startAdminRealtimeSync();
      await syncEmailDraftFromActiveUser();
      renderAdminAuthGate();
      renderAllViews();
      window.g4sRecordMasterlog?.({
        category: 'auth_users',
        module: 'Attendance Admin Auth',
        action: loggedRole === 'developer' ? 'Developer Login (Settings)' : 'Admin Login (Settings)',
        status: 'success',
        actor: `${res.user.displayName || res.user.username} (${res.user.username})`,
        actorRole: loggedRole,
        target: 'Attendance Settings',
        details: `${getStaffRoleLabel(loggedRole)} logged in to Attendance Settings.`
      });
      showAtaBanner(t('ata.auth.msgSignedIn', { user: res.user.displayName || res.user.username }), false, {
        toast: true,
        autoDismissMs: 2800
      });
    });
  }

  // Header Sign Out buttons (if present)
  if (ataEls.headerSignoutBtn) {
    ataEls.headerSignoutBtn.addEventListener('click', () => {
      if (typeof window.g4sRequestSignOut === 'function') {
        window.g4sRequestSignOut();
      } else {
        signOutAttendanceAdmin();
      }
    });
  }
  if (ataEls.settingsSignoutBtn) {
    ataEls.settingsSignoutBtn.addEventListener('click', () => {
      if (typeof window.g4sRequestSignOut === 'function') {
        window.g4sRequestSignOut();
      } else {
        signOutAttendanceAdmin();
      }
    });
  }

  if (ataEls.authSignInForm) {
    ataEls.authSignInForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAuthBanner();
      const rawUser = String(ataEls.signInUsername?.value || '').trim();
      const pin = String(ataEls.signInPin?.value || '');

      const res = await authenticateAdminUser(rawUser, pin);
      if (!res.ok) {
        window.g4sRecordMasterlog?.({
          category: 'auth_users',
          module: 'Attendance Admin Auth',
          action: 'Failed Admin Login (Modal)',
          status: 'error',
          actor: rawUser || 'Unknown Admin',
          actorRole: 'admin',
          target: 'Attendance Admin',
          details: res.message || 'Invalid username or password.'
        });
        showAuthBanner(res.message, true);
        return;
      }

      const loggedRole = normalizeStaffRole(res.user.role);
      saveActiveUserSession(res.user);
      startAdminRealtimeSync();
      await syncEmailDraftFromActiveUser();
      renderAdminAuthGate();
      renderSetEmailSection();
      renderAllViews();
      if (ataEls.signInPin) ataEls.signInPin.value = '';
      closeAuthModal();
      window.g4sRecordMasterlog?.({
        category: 'auth_users',
        module: 'Attendance Admin Auth',
        action: loggedRole === 'developer' ? 'Developer Login (Modal)' : 'Admin Login (Modal)',
        status: 'success',
        actor: `${res.user.displayName || res.user.username} (${res.user.username})`,
        actorRole: loggedRole,
        target: 'Attendance Admin',
        details: `${getStaffRoleLabel(loggedRole)} logged in via account modal.`
      });
      showAtaBanner(t('ata.auth.msgSignedIn', { user: res.user.displayName || res.user.username }), false, {
        toast: true,
        autoDismissMs: 2800
      });
    });
  }

  if (ataEls.authSignOutBtn) {
    ataEls.authSignOutBtn.addEventListener('click', () => {
      closeAuthModal();
      if (typeof window.g4sRequestSignOut === 'function') {
        window.g4sRequestSignOut();
      } else {
        signOutAttendanceAdmin();
      }
    });
  }

  // Set Email multi-address input wiring
  const bindEmailField = (fieldKey, inputEl, addBtnEl, listEl) => {
    if (addBtnEl) {
      addBtnEl.addEventListener('click', () => handleAddEmailField(fieldKey, inputEl, listEl));
    }
    if (inputEl) {
      inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ',') {
          e.preventDefault();
          handleAddEmailField(fieldKey, inputEl, listEl);
        } else if (e.key === 'Escape' && ataState.editingEmail?.fieldKey === fieldKey) {
          e.preventDefault();
          inputEl.value = '';
          clearEmailEditState();
        }
      });
    }
  };
  bindEmailField('to', ataEls.emailToInput, ataEls.emailToAddBtn, ataEls.emailToList);
  bindEmailField('cc', ataEls.emailCcInput, ataEls.emailCcAddBtn, ataEls.emailCcList);
  bindEmailField('bcc', ataEls.emailBccInput, ataEls.emailBccAddBtn, ataEls.emailBccList);

  if (ataEls.emailSaveBtn) {
    ataEls.emailSaveBtn.addEventListener('click', async () => {
      hideAtaBanner();
      if (!ataState.activeUser) {
        showAtaBanner(t('ata.email.errNeedLogin'), true);
        openAuthModal('signin');
        return;
      }

      if (!handleAddEmailField('to', ataEls.emailToInput, ataEls.emailToList)) return;
      if (!handleAddEmailField('cc', ataEls.emailCcInput, ataEls.emailCcList)) return;
      if (!handleAddEmailField('bcc', ataEls.emailBccInput, ataEls.emailBccList)) return;

      if ((ataState.emailDraft.to || []).length === 0) {
        showAtaBanner(t('ata.email.errNoTo'), true);
        if (ataEls.emailToInput) ataEls.emailToInput.focus();
        return;
      }

      ataEls.emailSaveBtn.disabled = true;
      try {
        const cloudSaved = await saveEmailsForUser(ataState.activeUser.usernameKey, ataState.emailDraft);
        renderSetEmailSection();
        if (cloudSaved) {
          showAtaBanner(t('ata.email.msgSaved', {
            to: ataState.emailDraft.to.length,
            cc: ataState.emailDraft.cc.length,
            bcc: ataState.emailDraft.bcc.length,
            user: ataState.activeUser.displayName
          }));
        } else {
          showAtaBanner('Email settings saved locally; server sync will retry when online.', true);
        }
      } finally {
        ataEls.emailSaveBtn.disabled = false;
      }
    });
  }

  if (ataEls.emailClearBtn) {
    ataEls.emailClearBtn.addEventListener('click', async () => {
      hideAtaBanner();
      if (!ataState.activeUser) return;
      ataState.emailDraft = { to: [], cc: [], bcc: [] };
      if (ataEls.emailToInput) ataEls.emailToInput.value = '';
      if (ataEls.emailCcInput) ataEls.emailCcInput.value = '';
      if (ataEls.emailBccInput) ataEls.emailBccInput.value = '';
      ataEls.emailClearBtn.disabled = true;
      try {
        const cloudSaved = await saveEmailsForUser(ataState.activeUser.usernameKey, ataState.emailDraft);
        renderSetEmailSection();
        if (cloudSaved) {
          showAtaBanner(t('ata.email.msgCleared', { user: ataState.activeUser.displayName }));
        } else {
          showAtaBanner('Cleared emails locally; server sync will retry when online.', true);
        }
      } finally {
        ataEls.emailClearBtn.disabled = false;
      }
    });
  }

  // Filters & Format selection
  if (ataEls.filterOfficer) {
    ataEls.filterOfficer.addEventListener('change', () => {
      ataState.filters.officer = ataEls.filterOfficer.value;
      renderReportScopeMeta();
    });
  }
  if (ataEls.filterZone) {
    ataEls.filterZone.addEventListener('change', () => {
      ataState.filters.zone = ataEls.filterZone.value;
      populateFilterOptions();
      renderReportScopeMeta();
    });
  }
  if (ataEls.filterMonth) {
    ataEls.filterMonth.value = ataState.filters.month;
    ataEls.filterMonth.addEventListener('change', () => {
      ataState.filters.month = ataEls.filterMonth.value;
      renderReportScopeMeta();
    });
  }
  if (ataEls.filterReportMode) {
    ataEls.filterReportMode.value = ataState.filters.reportMode || 'individual';
    ataEls.filterReportMode.addEventListener('change', () => {
      ataState.filters.reportMode = ataEls.filterReportMode.value === 'individual' ? 'individual' : 'combined';
      renderReportScopeMeta();
    });
  }
  if (ataEls.filterResetBtn) {
    ataEls.filterResetBtn.addEventListener('click', () => {
      resetFilters({ clearMonth: false });
    });
  }

  if (ataEls.formatGroup) {
    ataEls.formatGroup.querySelectorAll('.ata-format-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setReportFormat(btn.dataset.format);
      });
    });
  }

  // Unified Report Actions: Share (auto-selected), Print, Download, Send Mail
  if (ataEls.actionShareBtn) {
    ataEls.actionShareBtn.addEventListener('click', () => {
      handleDownloadSelectedFormat('share');
    });
  }
  if (ataEls.actionDownloadBtn) {
    ataEls.actionDownloadBtn.addEventListener('click', () => {
      handleDownloadSelectedFormat('download');
    });
  }
  if (ataEls.actionPrintBtn) {
    ataEls.actionPrintBtn.addEventListener('click', () => {
      handlePrintAdminReport({ everyone: false });
    });
  }
  if (ataEls.actionMailBtn) {
    ataEls.actionMailBtn.addEventListener('click', () => {
      handleMailReport({ everyone: false });
    });
  }

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_ATT_DATA_KEY || e.key === STORAGE_ATT_URL_KEY) {
      refreshAttendanceAdminData();
    }
    if (
      e.key === STORAGE_ATA_ACTIVE_USER_KEY ||
      e.key === STORAGE_ATA_EMAIL_PREFS_KEY ||
      e.key === STORAGE_ATA_USERS_KEY
    ) {
      loadActiveUserSession();
      syncEmailDraftFromActiveUser();
      renderAdminAuthGate();
      renderSetEmailSection();
      renderAllViews();
    }
  });

  window.addEventListener('focus', () => {
    if (isAnyAtaViewVisible()) {
      refreshAttendanceAdminData();
    }
  });

  if (ataState.liveTickerId) clearInterval(ataState.liveTickerId);
  ataState.liveTickerId = setInterval(() => {
    if (isDashboardViewVisible()) {
      renderOnDutyList();
    }
  }, 15000);

  loadSharedAttendanceStore();
  loadActiveUserSession();
  setReportFormat('pdf');
  switchSettingsTab(null);
  ataState.initialized = true;
  renderAdminAuthGate();
  renderAllViews();
  syncEmailDraftFromActiveUser().then(() => {
    renderSetEmailSection();
  });

  if (isAttendanceAdminLoggedIn()) {
    startAdminRealtimeSync();
    adminSessionRestorePromise = Promise.resolve(ataState.activeUser);
  } else {
    adminSessionRestorePromise = restorePersistentSessionAsync(STORAGE_ATA_ACTIVE_USER_KEY)
      .then(async (restored) => {
        if (restored && restored.usernameKey && !isAttendanceAdminLoggedIn()) {
          await setAttendanceAdminSession(restored);
          window.dispatchEvent(new CustomEvent('g4s:admin-session-restored'));
        }
        return restored || null;
      })
      .catch(() => null);
  }

  registerPersistentSessionKeepAlive(
    STORAGE_ATA_ACTIVE_USER_KEY,
    () => ataState.activeUser,
    async (restored) => {
      if (restored && restored.usernameKey && !isAttendanceAdminLoggedIn()) {
        await setAttendanceAdminSession(restored);
        window.dispatchEvent(new CustomEvent('g4s:admin-session-restored'));
      }
    }
  );

  if (ataEls.onDutyRefreshBtn) {
    ataEls.onDutyRefreshBtn.addEventListener('click', async () => {
      if (ataEls.onDutyRefreshBtn.disabled) return;
      ataEls.onDutyRefreshBtn.disabled = true;
      ataEls.onDutyRefreshBtn.classList.add('is-spinning');
      try {
        await refreshAttendanceAdminData();
      } finally {
        ataEls.onDutyRefreshBtn.disabled = false;
        ataEls.onDutyRefreshBtn.classList.remove('is-spinning');
      }
    });
  }

  if (ataEls.recentToggleBtn) {
    ataEls.recentToggleBtn.addEventListener('click', () => {
      ataState.recentExpanded = !ataState.recentExpanded;
      if (ataState.recentExpanded) {
        ataState.auditExpanded = false;
        syncAuditLogsExpandUi();
        ataState.recentVisibleLimit = 4;
        renderRecentLogs();
      } else {
        syncRecentLogsExpandUi();
      }
    });
  }

  if (ataEls.recentLoadMoreBtn) {
    ataEls.recentLoadMoreBtn.addEventListener('click', () => {
      ataState.recentVisibleLimit = (Number(ataState.recentVisibleLimit) || 4) + 4;
      renderRecentLogs();
    });
  }

  if (ataEls.auditToggleBtn) {
    ataEls.auditToggleBtn.addEventListener('click', () => {
      ataState.auditExpanded = !ataState.auditExpanded;
      syncAuditLogsExpandUi();
      if (ataState.auditExpanded) {
        renderAuditLogs();
        window.g4sMasterlogsApi?.syncLogs?.({ forceCloud: false }).catch(() => {});
      }
    });
  }

  const onAuditFilterChange = () => {
    ataState.auditVisibleLimit = 25;
    ataState.auditFilters.search = String(ataEls.auditSearch?.value || '');
    ataState.auditFilters.source = String(ataEls.auditSource?.value || 'all');
    ataState.auditFilters.category = String(ataEls.auditCategory?.value || 'all');
    renderAuditLogs();
  };

  if (ataEls.auditSearch) ataEls.auditSearch.addEventListener('input', onAuditFilterChange);
  if (ataEls.auditSource) ataEls.auditSource.addEventListener('change', onAuditFilterChange);
  if (ataEls.auditCategory) ataEls.auditCategory.addEventListener('change', onAuditFilterChange);

  if (ataEls.auditRefreshBtn) {
    ataEls.auditRefreshBtn.addEventListener('click', () => {
      window.g4sMasterlogsApi?.syncLogs?.({ forceCloud: true }).catch(() => {});
    });
  }

  if (ataEls.auditLoadMoreBtn) {
    ataEls.auditLoadMoreBtn.addEventListener('click', () => {
      ataState.auditVisibleLimit += 25;
      renderAuditLogs();
    });
  }

  if (ataEls.auditList) {
    ataEls.auditList.addEventListener('click', (e) => {
      const row = e.target.closest('.ata-audit-row[data-log-id]');
      if (row && row.dataset.logId) {
        window.g4sMasterlogsApi?.openDetail?.(row.dataset.logId);
      }
    });
    ataEls.auditList.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        const row = e.target.closest('.ata-audit-row[data-log-id]');
        if (row && row.dataset.logId) {
          e.preventDefault();
          window.g4sMasterlogsApi?.openDetail?.(row.dataset.logId);
        }
      }
    });
  }

  window.addEventListener('g4s:masterlogs-updated', () => {
    if (ataState.initialized) {
      renderAuditLogs();
    }
  });

  window.addEventListener('g4s:officer-auth-changed', () => {
    renderAdminAuthGate();
  });

  pullSheetAttendanceData().then(() => {
    renderAllViews();
  });
}
