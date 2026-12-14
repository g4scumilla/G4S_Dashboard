/**
 * G4S Cumilla Branch — Attendance Admin Dashboard & Settings
 * Automatically pulls attendance records from the configured Google Sheet Web App URL,
 * stays synced with Officer's Attendance local store (g4s_cumilla_patrol_user_v2),
 * and provides per-user login, Set Email (To/CC/BCC), and PDF/DOC/CSV reporting.
 */
import { t, getCurrentLang } from './i18n.js';
import {
  db,
  ensureAuth,
  saveUserProfileToFirestore,
  getUserProfileFromFirestore,
  saveUserEmailSettingsToFirestore,
  getUserEmailSettingsFromFirestore
} from './src/firebaseClient.ts';
import { doc, setDoc } from 'firebase/firestore';

const STORAGE_ATT_DATA_KEY = 'g4s_cumilla_patrol_user_v2';
const STORAGE_ATT_URL_KEY = 'g4s_att_apps_script_url';

// Optional: paste your deployed AttendanceCode.gs Web App /exec URL here
const ATTENDANCE_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxebExuIxwfkvyPvApRu_7En77fxXieSHxuz63aX-Um8bT_e67jLYPeXxQho5BZadI0Sg/exec';

const STORAGE_ATA_USERS_KEY = 'g4s_ata_admin_users_v1';
const STORAGE_ATA_ACTIVE_USER_KEY = 'g4s_ata_active_user_v1';
const STORAGE_ATA_EMAIL_PREFS_KEY = 'g4s_ata_email_prefs_by_user_v1';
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
  settingsTab: 'reports', // 'reports' | 'email'
  reportFormat: 'pdf', // 'pdf' | 'doc' | 'csv'
  authMode: 'signin', // 'signin' | 'register'
  activeUser: null, // { usernameKey, username, displayName }
  emailDraft: {
    to: [],
    cc: [],
    bcc: []
  },
  store: {
    profile: null,
    attendance: []
  },
  sheetRecords: [],
  filters: {
    officer: '',
    zone: '',
    month: '',
    search: ''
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
    ataState.store = {
      profile: parsed.profile && typeof parsed.profile === 'object' ? parsed.profile : null,
      attendance: Array.isArray(parsed.attendance) ? parsed.attendance.map(normalizeRecord).filter(Boolean) : []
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

  (ataState.store.attendance || []).forEach(addRec);
  (ataState.sheetRecords || []).forEach(addRec);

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

function isDashboardViewVisible() {
  return Boolean(ataEls.root && !ataEls.root.classList.contains('hidden'));
}

function isAnyAtaViewVisible() {
  return isDashboardViewVisible() || isSettingsViewVisible();
}

function isAuthModalOpen() {
  return Boolean(ataEls.authModal && !ataEls.authModal.classList.contains('hidden'));
}

function showAtaBanner(message, isError = false) {
  const targetBanner = isSettingsViewVisible() && ataEls.settingsBanner ? ataEls.settingsBanner : ataEls.banner;
  const targetText = isSettingsViewVisible() && ataEls.settingsBannerText ? ataEls.settingsBannerText : ataEls.bannerText;
  if (!targetBanner || !targetText) return;
  targetText.textContent = message;
  targetBanner.classList.remove('hidden', 'is-error', 'is-ok');
  targetBanner.classList.add(isError ? 'is-error' : 'is-ok');
}

function hideAtaBanner() {
  if (ataEls.banner) ataEls.banner.classList.add('hidden');
  if (ataEls.settingsBanner) ataEls.settingsBanner.classList.add('hidden');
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

export const DEFAULT_FIRST_ADMIN = {
  usernameKey: 'admin',
  username: 'admin',
  displayName: 'System Administrator',
  pinHash: '535be5c0a15aead6d9cabec4318bbce9f6671f9efc34aa4333a96863a239b071',
  role: 'admin',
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

  // Ensure initial admin user always exists in directory
  if (!users.some((u) => u.usernameKey === 'admin')) {
    users.unshift(DEFAULT_FIRST_ADMIN);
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

export function isAttendanceAdminLoggedIn() {
  return Boolean(ataState.activeUser && ataState.activeUser.usernameKey);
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

  // 1. Direct First Admin authentication (admin / admin)
  if (usernameKey === 'admin' && cleanPin === 'admin') {
    const adminUser = {
      usernameKey: 'admin',
      username: 'admin',
      displayName: 'System Administrator',
      role: 'admin',
      createdAt: '2026-01-01T00:00:00.000Z'
    };
    const users = loadUsersDirectory();
    if (!users.some((u) => u.usernameKey === 'admin')) {
      users.unshift(adminUser);
      saveUsersDirectory(users);
    }
    return { ok: true, user: adminUser };
  }

  // 2. Lookup existing user in directory
  const users = loadUsersDirectory();
  const found = users.find((u) => u.usernameKey === usernameKey);
  if (!found) {
    return {
      ok: false,
      message: t('ata.auth.errInvalidCreds') || 'Invalid username or password.'
    };
  }

  const pinHash = await hashPasscode(usernameKey, cleanPin);
  const isMatch =
    found.pinHash === pinHash ||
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

  // Admin Dashboard Gate vs Authenticated content
  if (ataEls.adminGate) {
    ataEls.adminGate.classList.toggle('hidden', isLoggedIn);
  }
  if (ataEls.adminAuthContent) {
    ataEls.adminAuthContent.classList.toggle('hidden', !isLoggedIn);
  }

  // Header auth badge and user display
  if (ataEls.headerAuthBadge) {
    ataEls.headerAuthBadge.classList.toggle('hidden', !isLoggedIn);
    if (isLoggedIn && ataEls.headerUserName) {
      ataEls.headerUserName.textContent =
        ataState.activeUser.displayName || ataState.activeUser.username || 'admin';
    }
  }

  // Settings button in header
  if (ataEls.reportMenuBtn) {
    ataEls.reportMenuBtn.classList.toggle('hidden', !isLoggedIn);
  }

  // Settings subview gate
  if (ataEls.settingsGate) {
    ataEls.settingsGate.classList.toggle('hidden', isLoggedIn);
  }
  if (ataEls.settingsAuthContent) {
    ataEls.settingsAuthContent.classList.toggle('hidden', !isLoggedIn);
  }
}

export function signOutAttendanceAdmin() {
  saveActiveUserSession(null);
  syncEmailDraftFromActiveUser();
  renderAdminAuthGate();
  renderAllViews();
  showAtaBanner(t('ata.auth.msgSignedOut') || 'Signed out of Attendance Admin.');
}

function loadActiveUserSession() {
  try {
    const raw = localStorage.getItem(STORAGE_ATA_ACTIVE_USER_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && parsed.usernameKey) {
      const users = loadUsersDirectory();
      const match = users.find((u) => u.usernameKey === parsed.usernameKey);
      if (match) {
        ataState.activeUser = {
          usernameKey: match.usernameKey,
          username: match.username,
          displayName: match.displayName || match.username
        };
        return;
      }
    }
  } catch (_) {
    // Ignore
  }
  ataState.activeUser = null;
}

function saveActiveUserSession(user) {
  ataState.activeUser = user
    ? {
        usernameKey: user.usernameKey,
        username: user.username,
        displayName: user.displayName || user.username
      }
    : null;
  try {
    if (ataState.activeUser) {
      localStorage.setItem(STORAGE_ATA_ACTIVE_USER_KEY, JSON.stringify(ataState.activeUser));
    } else {
      localStorage.removeItem(STORAGE_ATA_ACTIVE_USER_KEY);
    }
  } catch (_) {
    // Ignore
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

function saveEmailsForUser(usernameKey, prefs) {
  if (!usernameKey) return;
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
  saveUserEmailSettingsToFirestore(usernameKey, {
    to: cleanTo,
    cc: cleanCc,
    bcc: cleanBcc,
    updatedAt
  }).catch((err) => {
    console.warn('Firebase email save notice:', err);
  });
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

function renderEmailTokenList(fieldKey, containerEl) {
  if (!containerEl) return;
  const list = ataState.emailDraft[fieldKey] || [];
  containerEl.replaceChildren();

  if (list.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'ata-email-empty';
    empty.textContent = t('ata.email.emptyList');
    containerEl.appendChild(empty);
    return;
  }

  list.forEach((email, idx) => {
    const token = document.createElement('span');
    token.className = 'ata-email-token';

    const txt = document.createElement('span');
    txt.className = 'ata-email-token-text ata-mono';
    txt.textContent = email;

    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'ata-email-token-remove';
    rm.setAttribute('aria-label', `Remove ${email}`);
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      ataState.emailDraft[fieldKey].splice(idx, 1);
      renderEmailTokenList(fieldKey, containerEl);
    });

    token.append(txt, rm);
    containerEl.appendChild(token);
  });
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
  }
}

function switchAuthMode(mode) {
  ataState.authMode = mode === 'register' ? 'register' : 'signin';
  const isReg = ataState.authMode === 'register';
  if (ataEls.authTabSignIn) {
    ataEls.authTabSignIn.classList.toggle('is-active', !isReg);
    ataEls.authTabSignIn.setAttribute('aria-selected', !isReg ? 'true' : 'false');
  }
  if (ataEls.authTabRegister) {
    ataEls.authTabRegister.classList.toggle('is-active', isReg);
    ataEls.authTabRegister.setAttribute('aria-selected', isReg ? 'true' : 'false');
  }
  if (ataEls.authSignInForm) ataEls.authSignInForm.classList.toggle('hidden', isReg);
  if (ataEls.authRegisterForm) ataEls.authRegisterForm.classList.toggle('hidden', !isReg);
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
    if (defaultMode === 'register' && ataEls.regDisplayName) {
      ataEls.regDisplayName.focus();
    } else if (ataEls.signInUsername) {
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

function switchSettingsTab(tabName) {
  ataState.settingsTab = tabName === 'email' ? 'email' : 'reports';
  const isEmail = ataState.settingsTab === 'email';

  if (ataEls.tabReports) {
    ataEls.tabReports.classList.toggle('is-active', !isEmail);
    ataEls.tabReports.setAttribute('aria-selected', !isEmail ? 'true' : 'false');
  }
  if (ataEls.tabEmail) {
    ataEls.tabEmail.classList.toggle('is-active', isEmail);
    ataEls.tabEmail.setAttribute('aria-selected', isEmail ? 'true' : 'false');
  }
  if (ataEls.panelReports) ataEls.panelReports.classList.toggle('hidden', isEmail);
  if (ataEls.panelEmail) ataEls.panelEmail.classList.toggle('hidden', !isEmail);

  hideAtaBanner();
  if (isEmail) {
    renderSetEmailSection();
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
  const url = getAttScriptUrl();
  if (!url || !ataState.portalRef?.callAppsScript || ataState.isPulling) {
    ataState.lastPullSource = 'local';
    return;
  }

  ataState.isPulling = true;
  try {
    let resp = null;
    try {
      resp = await ataState.portalRef.callAppsScript(url, { action: 'adminList' });
    } catch (_) {
      resp = null;
    }
    if (!resp || resp.ok === false || (!Array.isArray(resp.records) && !Array.isArray(resp.attendance) && !Array.isArray(resp.rows))) {
      resp = await ataState.portalRef.callAppsScript(url, { action: 'list' });
    }
    const rawList = (resp && (resp.records || resp.attendance || resp.rows || resp.data)) || [];
    if (Array.isArray(rawList)) {
      ataState.sheetRecords = rawList.map(normalizeRecord).filter(Boolean);
      ataState.lastPullSource = 'sheet';
      ataState.lastPullAt = new Date();
    }
  } catch (_) {
    // Keep local data silently if Sheet pull fails temporarily
  } finally {
    ataState.isPulling = false;
  }
}

function getFilteredClassifiedRecords({ ignoreOfficerAndSearch = false } = {}) {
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
    if (!ignoreOfficerAndSearch && zone && String(rec.dutyPost || '').trim().toLowerCase() !== zone) {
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

function renderOnDutyList() {
  if (!ataEls.onDutyList) return;

  const activeItems = getAllRecords()
    .map(classifyAttendanceRecord)
    .filter((item) => item.stateKind === 'active')
    .sort((a, b) => (b.startMs || 0) - (a.startMs || 0));

  if (ataEls.onDutyMeta) {
    const sourceLabel = ataState.lastPullSource === 'sheet'
      ? t('ata.onduty.sourceSheet')
      : t('ata.onduty.sourceLocal');
    ataEls.onDutyMeta.textContent = t('ata.onduty.metaLine', {
      count: activeItems.length,
      source: sourceLabel
    });
  }

  ataEls.onDutyList.replaceChildren();

  if (activeItems.length === 0) {
    const emptyDiv = document.createElement('div');
    emptyDiv.className = 'ata-empty';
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
    row.className = 'ata-onduty-row';

    const left = document.createElement('div');
    left.className = 'ata-onduty-person';

    const nameEl = document.createElement('strong');
    nameEl.className = 'ata-onduty-name';
    nameEl.textContent = rec.personnelName || 'Officer';

    const metaEl = document.createElement('span');
    metaEl.className = 'ata-onduty-sub ata-mono';
    const parts = [];
    if (rec.personnelCode) parts.push(`CL# ${rec.personnelCode}`);
    if (rec.checkInTime) parts.push(`${t('ata.onduty.since')} ${rec.checkInTime}`);
    if (rec.dateKey) parts.push(formatDisplayDate(rec.dateKey));
    metaEl.textContent = parts.join(' · ');

    left.append(nameEl, metaEl);

    const zoneCol = document.createElement('div');
    zoneCol.className = 'ata-onduty-zone-col';
    const zoneLbl = document.createElement('span');
    zoneLbl.className = 'ata-onduty-col-lbl';
    zoneLbl.textContent = t('ata.col.zone');
    const zoneVal = document.createElement('strong');
    zoneVal.className = 'ata-onduty-zone';
    zoneVal.textContent = rec.dutyPost || '--';
    zoneCol.append(zoneLbl, zoneVal);

    const elapsedCol = document.createElement('div');
    elapsedCol.className = 'ata-onduty-elapsed-col';
    const elapsedLbl = document.createElement('span');
    elapsedLbl.className = 'ata-onduty-col-lbl';
    elapsedLbl.textContent = t('ata.onduty.elapsed');
    const elapsedVal = document.createElement('strong');
    elapsedVal.className = 'ata-onduty-elapsed ata-mono';
    const elapsedMins = item.startMs ? Math.max(1, Math.round((nowMs - item.startMs) / 60000)) : 0;
    elapsedVal.textContent = formatDurationMinutes(elapsedMins);
    elapsedCol.append(elapsedLbl, elapsedVal);

    row.append(left, zoneCol, elapsedCol);
    ataEls.onDutyList.appendChild(row);
  });
}

function populateFilterOptions() {
  const all = getAllRecords();
  const officerMap = new Map();
  const zoneMap = new Map();

  if (ataState.store.profile && (ataState.store.profile.personnelCode || ataState.store.profile.fullName)) {
    const p = ataState.store.profile;
    const pRec = {
      personnelCode: p.personnelCode || '',
      personnelName: p.fullName || '',
      dutyPost: p.dutyPost || ''
    };
    officerMap.set(getOfficerIdentityKey(pRec), {
      key: getOfficerIdentityKey(pRec),
      name: p.fullName || `CL# ${p.personnelCode}`,
      code: p.personnelCode || '',
      zone: p.dutyPost || ''
    });
    if (p.dutyPost) {
      zoneMap.set(p.dutyPost.trim().toLowerCase(), p.dutyPost.trim());
    }
  }

  all.forEach((rec) => {
    const oKey = getOfficerIdentityKey(rec);
    if (!officerMap.has(oKey)) {
      officerMap.set(oKey, {
        key: oKey,
        name: rec.personnelName || `CL# ${rec.personnelCode}`,
        code: rec.personnelCode || '',
        zone: rec.dutyPost || ''
      });
    }
    const zClean = String(rec.dutyPost || '').trim();
    if (zClean && zClean !== '--' && !zoneMap.has(zClean.toLowerCase())) {
      zoneMap.set(zClean.toLowerCase(), zClean);
    }
  });

  if (ataEls.filterOfficer) {
    const prev = ataState.filters.officer;
    const sortedOfficers = Array.from(officerMap.values()).sort((a, b) => a.name.localeCompare(b.name));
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
    ataEls.filterOfficer.value = officerMap.has(prev) ? prev : '';
    ataState.filters.officer = ataEls.filterOfficer.value;
  }

  if (ataEls.filterZone) {
    const prevZ = ataState.filters.zone;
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
    ataEls.filterZone.value = zoneMap.has(prevZ) ? prevZ : '';
    ataState.filters.zone = ataEls.filterZone.value;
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
  tdDate.textContent = formatDisplayDate(rec.dateKey);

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
  tdZone.textContent = rec.dutyPost || '--';

  const tdIn = document.createElement('td');
  tdIn.className = 'ata-mono';
  tdIn.dataset.col = 'in';
  tdIn.dataset.label = t('att.col.inTime');
  tdIn.textContent = rec.checkInTime || '--';

  const tdOut = document.createElement('td');
  tdOut.className = 'ata-mono';
  tdOut.dataset.col = 'out';
  tdOut.dataset.label = t('att.col.outTime');
  tdOut.textContent = rec.checkOutTime || '--';

  const tdDur = document.createElement('td');
  tdDur.className = 'ata-mono';
  tdDur.dataset.col = 'dur';
  tdDur.dataset.label = t('att.col.totalDuty');
  tdDur.textContent = item.dutyMinutes > 0 ? formatDurationMinutes(item.dutyMinutes) : '--';

  const tdRem = document.createElement('td');
  tdRem.dataset.col = 'rem';
  tdRem.dataset.label = t('att.col.remarks');
  tdRem.className =
    item.remarkKind === 'active'
      ? 'ata-status-active'
      : item.remarkKind === 'warn'
      ? 'ata-status-warn'
      : 'ata-status-ok';
  tdRem.textContent = item.remarkText;

  tr.append(tdSl, tdDate, tdOfficer, tdZone, tdIn, tdOut, tdDur, tdRem);
  tbody.appendChild(tr);
}

function renderRecentLogs() {
  const all = getAllRecords().map(classifyAttendanceRecord);
  const recent = all.slice(0, 25);

  if (ataEls.recentMeta) {
    const sourceLabel = ataState.lastPullSource === 'sheet'
      ? t('ata.onduty.sourceSheet')
      : t('ata.onduty.sourceLocal');
    ataEls.recentMeta.textContent = t('ata.recent.metaLine', {
      shown: recent.length,
      total: all.length,
      source: sourceLabel
    });
  }

  if (!ataEls.recentTbody) return;
  ataEls.recentTbody.replaceChildren();

  if (recent.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 8;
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

function renderReportScopeMeta() {
  if (!ataEls.reportScopeMeta) return;
  const officerLabel = getSelectedOfficerLabel();
  const zoneLabel = getSelectedZoneLabel();
  const periodLabel = formatMonthLabel(ataState.filters.month);
  ataEls.reportScopeMeta.textContent = `${officerLabel} · ${zoneLabel} · ${periodLabel}`;
}

/* ---------- Report Generation (PDF, DOC, CSV, Print, Mail) ---------- */

function buildReportData({ everyone = false } = {}) {
  const records = getFilteredClassifiedRecords({ ignoreOfficerAndSearch: everyone });
  const sum = summarizeClassified(records);
  const periodLabel = formatMonthLabel(ataState.filters.month);
  const isSingleOfficer = !everyone && Boolean(ataState.filters.officer);

  let scopeName = t('ata.pdf.allPersonnel');
  let scopeCode = t('ata.pdf.branchWide');
  let scopeZone = everyone ? t('ata.filter.allZones') : getSelectedZoneLabel();
  let titleText = t('ata.pdf.branchDocTitle');

  if (isSingleOfficer) {
    const firstRec = records[0]?.record;
    const selectedLabel = getSelectedOfficerLabel();
    scopeName = firstRec?.personnelName || selectedLabel;
    scopeCode = firstRec?.personnelCode ? `CL# ${firstRec.personnelCode}` : '--';
    if (!ataState.filters.zone && firstRec?.dutyPost) {
      scopeZone = firstRec.dutyPost;
    }
    titleText = t('ata.pdf.userDocTitle');
  }

  return {
    records,
    summary: sum,
    periodLabel,
    isSingleOfficer,
    scopeName,
    scopeCode,
    scopeZone,
    titleText
  };
}

function populatePdfSheet({ everyone = false } = {}) {
  const data = buildReportData({ everyone });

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
      td.colSpan = 8;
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

        const tdRem = document.createElement('td');
        tdRem.className = `att-pdf-${item.remarkKind}`;
        tdRem.textContent = item.remarkText;

        tr.append(tdSl, tdDate, tdOff, tdZone, tdIn, tdOut, tdDur, tdRem);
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
  const candidates = [
    './public/assets/aistudio/G4S_One-Company_Logo_180x136_e4cbde37.png',
    './public/assets/aistudio/images__1__44af763e.png'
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
}

async function generateAdminPdfFile({ everyone = false } = {}) {
  if (typeof window.html2canvas !== 'function' || !window.jspdf || !window.jspdf.jsPDF) {
    throw new Error(t('att.err.pdfUnavailable'));
  }
  if (!ataEls.pdfSheet) {
    throw new Error(t('att.err.pdfFailed'));
  }

  const data = populatePdfSheet({ everyone });

  if (document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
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
    const imgs = Array.from(stage.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) => {
        if (img.complete && img.naturalWidth > 0) return Promise.resolve();
        return new Promise((resolve) => {
          img.addEventListener('load', resolve, { once: true });
          img.addEventListener(
            'error',
            () => {
              if (!img.dataset.fallbackTried) {
                img.dataset.fallbackTried = '1';
                img.src = './public/assets/aistudio/images__1__44af763e.png';
              } else {
                resolve();
              }
            },
            { once: true }
          );
          setTimeout(resolve, 1500);
        });
      })
    );

    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    const canvas = await window.html2canvas(stage, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      width: stage.offsetWidth,
      height: stage.offsetHeight,
      windowWidth: stage.offsetWidth
    });

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true
    });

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
    const imgData = canvas.toDataURL('image/jpeg', 0.96);
    doc.addImage(imgData, 'JPEG', x, y, renderW, renderH);

    const scopeSlug = data.isSingleOfficer ? sanitizeKey(data.scopeCode) : 'All_Users';
    const monthSlug = ataState.filters.month || 'All_Months';
    const fileName = `G4S_Admin_Attendance_${scopeSlug}_${monthSlug}.pdf`;
    const pdfBlob = doc.output('blob');
    const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });
    return { pdfBlob, pdfFile, fileName, data };
  } finally {
    stage.remove();
  }
}

async function handleSaveOrSharePdf({ everyone = false } = {}) {
  if (ataState.isBusyPdf) return;
  hideAtaBanner();
  ataState.isBusyPdf = true;
  const triggerBtn = ataEls.actionDownloadBtn;
  const labelEl = triggerBtn?.querySelector('[data-i18n="ata.actions.download"]');
  const origLabel = labelEl ? labelEl.textContent : '';
  if (triggerBtn) triggerBtn.disabled = true;
  if (labelEl) labelEl.textContent = t('att.rep.preparingPdf');

  try {
    const { pdfBlob, pdfFile, fileName, data } = await generateAdminPdfFile({ everyone });

    if (typeof navigator.share === 'function') {
      const canShareFiles =
        typeof navigator.canShare === 'function' ? navigator.canShare({ files: [pdfFile] }) : true;
      if (canShareFiles) {
        try {
          await navigator.share({
            files: [pdfFile],
            title: data.titleText,
            text: `${data.scopeName} · ${data.periodLabel}`
          });
          return;
        } catch (shareErr) {
          if (shareErr && shareErr.name === 'AbortError') return;
        }
      }
    }

    if (window.AndroidBlobBridge && typeof window.AndroidBlobBridge.saveBase64File === 'function') {
      const dataUrl = await blobToDataUrl(pdfBlob);
      window.AndroidBlobBridge.saveBase64File(dataUrl, fileName, 'application/pdf');
      return;
    }

    downloadBlobInBrowser(pdfBlob, fileName);
    showAtaBanner(t('att.rep.pdfSavedFallback', { file: fileName }));
  } catch (err) {
    showAtaBanner((err && err.message) || t('att.err.pdfFailed'), true);
  } finally {
    ataState.isBusyPdf = false;
    if (triggerBtn) triggerBtn.disabled = false;
    if (labelEl) labelEl.textContent = origLabel;
  }
}

async function handleExportDoc({ everyone = false } = {}) {
  if (ataState.isBusyDoc) return;
  hideAtaBanner();
  const data = buildReportData({ everyone });
  if (data.records.length === 0) {
    showAtaBanner(t('ata.report.empty'), true);
    return;
  }

  ataState.isBusyDoc = true;
  const triggerBtn = ataEls.actionDownloadBtn;
  if (triggerBtn) triggerBtn.disabled = true;

  try {
    const logoDataUrl = await loadLogoDataUrl();
    const rowsHtml = data.records
      .map((item, idx) => {
        const rec = item.record;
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
            <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(item.remarkText || '--')}</td>
          </tr>
        `;
      })
      .join('');

    const nowStr = new Date().toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    const html = `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${escapeHtml(data.titleText)}</title></head><body style="font-family:Calibri,Arial,sans-serif;color:#0f172a;margin:28px;">
      <table style="width:100%;border-collapse:collapse;border-bottom:2px solid #065f46;margin-bottom:14px;">
        <tr>
          <td style="vertical-align:top;padding-bottom:10px;">
            <div style="font-size:10pt;font-weight:bold;color:#065f46;">G4S Secure Solutions · Cumilla Branch</div>
            <div style="font-size:17pt;font-weight:bold;color:#0f172a;margin-top:2px;">${escapeHtml(data.titleText)}</div>
            <div style="font-size:10pt;color:#475569;margin-top:3px;">${escapeHtml(t('ata.pdf.lblPeriod'))}: ${escapeHtml(data.periodLabel)}</div>
          </td>
          <td style="text-align:right;vertical-align:top;padding-bottom:10px;width:120px;">
            ${logoDataUrl ? `<img src="${logoDataUrl}" width="96" height="72" alt="G4S Logo" />` : '<strong style="font-size:14pt;">G4S</strong>'}
          </td>
        </tr>
      </table>

      <table style="width:100%;border-collapse:collapse;font-size:10pt;margin-bottom:12px;">
        <tr>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>${escapeHtml(t('ata.pdf.lblScope'))}:</strong> ${escapeHtml(data.scopeName)}</td>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>${escapeHtml(t('ata.pdf.lblCode'))}:</strong> ${escapeHtml(data.scopeCode)}</td>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>${escapeHtml(t('ata.pdf.lblZone'))}:</strong> ${escapeHtml(data.scopeZone)}</td>
        </tr>
        <tr>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>${escapeHtml(t('ata.sum.officers'))}:</strong> ${data.summary.officerCount}</td>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>${escapeHtml(t('ata.sum.shifts'))}:</strong> ${data.summary.shiftCount} (${escapeHtml(t('ata.sum.completed'))}: ${data.summary.completedCount})</td>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>${escapeHtml(t('ata.sum.hours'))}:</strong> ${escapeHtml(data.summary.totalHoursFormatted)} · <strong>${escapeHtml(t('ata.sum.exceptions'))}:</strong> ${data.summary.exceptionCount}</td>
        </tr>
      </table>

      <table style="width:100%;border-collapse:collapse;font-size:9.5pt;">
        <thead>
          <tr style="background:#f1f5f9;">
            <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('att.col.sl'))}</th>
            <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('att.col.date'))}</th>
            <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('ata.col.officer'))}</th>
            <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('ata.col.zone'))}</th>
            <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('att.col.inTime'))}</th>
            <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('att.col.outTime'))}</th>
            <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('att.col.totalDuty'))}</th>
            <th style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(t('att.col.remarks'))}</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>

      <p style="margin-top:18px;font-size:9pt;color:#64748b;">${escapeHtml(t('att.pdf.generatedPrefix', { date: nowStr }))}</p>
    </body></html>`;

    const scopeSlug = data.isSingleOfficer ? sanitizeKey(data.scopeCode) : 'All_Users';
    const monthSlug = ataState.filters.month || 'All_Months';
    const fileName = `G4S_Admin_Attendance_${scopeSlug}_${monthSlug}.doc`;
    const blob = new Blob(['\ufeff', html], { type: 'application/msword' });

    if (window.AndroidBlobBridge && typeof window.AndroidBlobBridge.saveBase64File === 'function') {
      const dataUrl = await blobToDataUrl(blob);
      window.AndroidBlobBridge.saveBase64File(dataUrl, fileName, 'application/msword');
      return;
    }

    downloadBlobInBrowser(blob, fileName);
    showAtaBanner(t('ata.msg.docExported', { file: fileName }));
  } finally {
    ataState.isBusyDoc = false;
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

async function handlePrintAdminReport({ everyone = false } = {}) {
  hideAtaBanner();
  const data = populatePdfSheet({ everyone });

  const scopeSlug = data.isSingleOfficer ? sanitizeKey(data.scopeCode) : 'All_Users';
  const monthSlug = ataState.filters.month || 'All_Months';
  const jobName = `G4S_Admin_Attendance_${scopeSlug}_${monthSlug}`;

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

function handleExportCsv({ everyone = false } = {}) {
  hideAtaBanner();
  const data = buildReportData({ everyone });
  if (data.records.length === 0) {
    showAtaBanner(t('ata.report.empty'), true);
    return;
  }

  const header = ['SL', 'Date', 'CL#', 'Officer Name', 'Zone', 'In Time', 'Out Time', 'Total Duty', 'Remarks'];
  const lines = [header.map(escapeCsvCell).join(',')];

  data.records.forEach((item, idx) => {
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

  const csvBlob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const scopeSlug = data.isSingleOfficer ? sanitizeKey(data.scopeCode) : 'All_Users';
  const monthSlug = ataState.filters.month || 'All_Months';
  const fileName = `G4S_Admin_Attendance_${scopeSlug}_${monthSlug}.csv`;

  if (window.AndroidBlobBridge && typeof window.AndroidBlobBridge.saveBase64File === 'function') {
    blobToDataUrl(csvBlob)
      .then((dataUrl) => window.AndroidBlobBridge.saveBase64File(dataUrl, fileName, 'text/csv'))
      .catch(() => downloadBlobInBrowser(csvBlob, fileName));
    return;
  }

  downloadBlobInBrowser(csvBlob, fileName);
  showAtaBanner(t('ata.msg.csvExported', { file: fileName }));
}

function buildEmailTextBody(data) {
  const lines = [
    'G4S Secure Solutions · Cumilla Branch',
    data.titleText,
    `Scope: ${data.scopeName} (${data.scopeCode})`,
    `Zone: ${data.scopeZone}`,
    `Period: ${data.periodLabel}`,
    `Format Selected: ${ataState.reportFormat.toUpperCase()}`,
    `Summary: Users ${data.summary.officerCount} | Shifts ${data.summary.shiftCount} | Completed ${data.summary.completedCount} | Total Duty ${data.summary.totalHoursFormatted} | Exceptions ${data.summary.exceptionCount}`,
    '',
    'SL | Date | Officer | Zone | In | Out | Duty | Remarks'
  ];

  data.records.slice(0, 120).forEach((item, idx) => {
    const r = item.record;
    lines.push(
      `${idx + 1} | ${formatDisplayDate(r.dateKey)} | ${r.personnelName} (${r.personnelCode || '--'}) | ${r.dutyPost || '--'} | ${r.checkInTime || '--'} | ${r.checkOutTime || '--'} | ${item.dutyMinutes > 0 ? formatDurationMinutes(item.dutyMinutes) : '--'} | ${item.remarkText}`
    );
  });

  if (data.records.length > 120) {
    lines.push(`... (${data.records.length - 120} more rows)`);
  }

  return lines.join('\n');
}

async function handleDownloadSelectedFormat() {
  const everyone = !ataState.filters.officer;
  if (ataState.reportFormat === 'doc') {
    await handleExportDoc({ everyone });
  } else if (ataState.reportFormat === 'csv') {
    handleExportCsv({ everyone });
  } else {
    await handleSaveOrSharePdf({ everyone });
  }
}

async function handleMailReport({ everyone = false } = {}) {
  if (ataState.isBusyMail) return;
  hideAtaBanner();

  if (!ataState.activeUser) {
    showAtaBanner(t('ata.email.errNeedLogin'), true);
    openAuthModal('signin');
    return;
  }

  const saved = getSavedEmailsForUser(ataState.activeUser.usernameKey);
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

    try {
      const resp = await ataState.portalRef.callAppsScript(url, {
        action: 'sendAttendanceReportEmail',
        to: toJoined,
        cc: ccJoined,
        bcc: bccJoined,
        toList: saved.to,
        ccList: saved.cc,
        bccList: saved.bcc,
        format: ataState.reportFormat,
        senderUser: ataState.activeUser.username,
        subject,
        reportTitle: data.titleText,
        scopeName: data.scopeName,
        scopeCode: data.scopeCode,
        scopeZone: data.scopeZone,
        periodLabel: data.periodLabel,
        summary: data.summary,
        textBody,
        records: data.records.map((item) => ({
          dateKey: item.record.dateKey,
          personnelCode: item.record.personnelCode,
          personnelName: item.record.personnelName,
          dutyPost: item.record.dutyPost,
          checkInTime: item.record.checkInTime,
          checkOutTime: item.record.checkOutTime,
          dutyHours: item.dutyMinutes > 0 ? formatDurationMinutes(item.dutyMinutes) : '--',
          remarks: item.remarkText
        }))
      });
      if (!resp || resp.ok !== true) {
        throw new Error((resp && resp.message) || t('ata.err.mailFailed'));
      }
      const totalCount = saved.to.length + saved.cc.length + saved.bcc.length;
      showAtaBanner(t('ata.msg.mailSentMulti', {
        format: ataState.reportFormat.toUpperCase(),
        count: totalCount
      }));
      return;
    } catch (err) {
      showAtaBanner((err && err.message) || t('ata.err.mailFailed'), true);
      return;
    } finally {
      ataState.isBusyMail = false;
      if (activeBtn) activeBtn.disabled = false;
      if (labelEl) labelEl.textContent = origText;
    }
  }

  // Local fallback until Apps Script backend is linked
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(textBody).catch(() => {});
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

  if (ataEls.filterOfficer) ataEls.filterOfficer.value = '';
  if (ataEls.filterZone) ataEls.filterZone.value = '';
  if (ataEls.filterMonth) ataEls.filterMonth.value = ataState.filters.month;
  if (ataEls.filterSearch) ataEls.filterSearch.value = '';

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
  renderReportViews();
  renderSetEmailSection();
}

export async function refreshAttendanceAdminData() {
  if (!ataState.initialized) return;
  loadSharedAttendanceStore();
  renderAllViews();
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
  ataEls.onDutyMeta = $('ata-onduty-meta');
  ataEls.onDutyList = $('ata-onduty-list');
  ataEls.recentMeta = $('ata-recent-meta');
  ataEls.recentTbody = $('ata-recent-tbody');

  // Mandatory Admin Gate & Header Auth Elements
  ataEls.adminGate = $('ata-admin-gate');
  ataEls.adminAuthContent = $('ata-admin-authenticated-content');
  ataEls.gateLoginForm = $('ata-gate-login-form');
  ataEls.gateUsername = $('ata-gate-username');
  ataEls.gatePin = $('ata-gate-pin');
  ataEls.gateSubmitBtn = $('ata-gate-submit-btn');
  ataEls.headerAuthBadge = $('ata-header-auth-badge');
  ataEls.headerUserName = $('ata-header-user-name');
  ataEls.headerSignoutBtn = $('ata-header-signout-btn');
  ataEls.reportMenuBtn = $('ata-report-menu-btn');
  ataEls.settingsGate = $('ata-settings-gate');
  ataEls.settingsAuthContent = $('ata-settings-authenticated-content');

  // Independent Settings Page elements
  ataEls.settingsBanner = $('ata-settings-banner');
  ataEls.settingsBannerText = $('ata-settings-banner-text');
  ataEls.userAccountBtn = $('ata-user-account-btn');
  ataEls.userAccountLabel = $('ata-user-account-label');
  ataEls.tabReports = $('ata-tab-reports');
  ataEls.tabEmail = $('ata-tab-email');
  ataEls.panelReports = $('ata-panel-reports');
  ataEls.panelEmail = $('ata-panel-email');

  // Reports panel elements
  ataEls.reportSection = $('ata-report-section');
  ataEls.reportScopeMeta = $('ata-report-scope-meta');
  ataEls.filterOfficer = $('ata-filter-officer');
  ataEls.filterZone = $('ata-filter-zone');
  ataEls.filterMonth = $('ata-filter-month');
  ataEls.filterSearch = $('ata-filter-search');
  ataEls.filterResetBtn = $('ata-filter-reset-btn');
  ataEls.formatGroup = $('ata-format-group');
  ataEls.actionDownloadBtn = $('ata-action-download-btn');
  ataEls.actionPrintBtn = $('ata-action-print-btn');
  ataEls.actionMailBtn = $('ata-action-mail-btn');

  // Set Email panel elements
  ataEls.emailLoginGate = $('ata-email-login-gate');
  ataEls.emailGateLoginBtn = $('ata-email-gate-login-btn');
  ataEls.emailConfigCard = $('ata-email-config-card');
  ataEls.emailActiveUserNote = $('ata-email-active-user-note');
  ataEls.emailSwitchUserBtn = $('ata-email-switch-user-btn');
  ataEls.emailToInput = $('ata-email-to-input');
  ataEls.emailToAddBtn = $('ata-email-to-add-btn');
  ataEls.emailToList = $('ata-email-to-list');
  ataEls.emailCcInput = $('ata-email-cc-input');
  ataEls.emailCcAddBtn = $('ata-email-cc-add-btn');
  ataEls.emailCcList = $('ata-email-cc-list');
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
  ataEls.authTabSignIn = $('ata-auth-tab-signin');
  ataEls.authTabRegister = $('ata-auth-tab-register');
  ataEls.authSignInForm = $('ata-auth-signin-form');
  ataEls.signInUsername = $('ata-signin-username');
  ataEls.signInPin = $('ata-signin-pin');
  ataEls.authSignOutBtn = $('ata-auth-signout-btn');
  ataEls.authRegisterForm = $('ata-auth-register-form');
  ataEls.regDisplayName = $('ata-reg-displayname');
  ataEls.regUsername = $('ata-reg-username');
  ataEls.regPin = $('ata-reg-pin');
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
        ataEls.pdfLogo.src = './public/assets/aistudio/images__1__44af763e.png';
      }
    });
  }

  // Settings tab navigation
  if (ataEls.tabReports) {
    ataEls.tabReports.addEventListener('click', () => switchSettingsTab('reports'));
  }
  if (ataEls.tabEmail) {
    ataEls.tabEmail.addEventListener('click', () => switchSettingsTab('email'));
  }

  // Account & Auth Modal events
  if (ataEls.userAccountBtn) {
    ataEls.userAccountBtn.addEventListener('click', () => openAuthModal('signin'));
  }
  if (ataEls.emailGateLoginBtn) {
    ataEls.emailGateLoginBtn.addEventListener('click', () => openAuthModal('signin'));
  }
  if (ataEls.emailSwitchUserBtn) {
    ataEls.emailSwitchUserBtn.addEventListener('click', () => openAuthModal('signin'));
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
  if (ataEls.authTabRegister) {
    ataEls.authTabRegister.addEventListener('click', () => switchAuthMode('register'));
  }

  // Admin Gate Form Submit
  if (ataEls.gateLoginForm) {
    ataEls.gateLoginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAtaBanner();
      const rawUser = String(ataEls.gateUsername?.value || '').trim();
      const pin = String(ataEls.gatePin?.value || '');

      const res = await authenticateAdminUser(rawUser, pin);
      if (!res.ok) {
        showAtaBanner(res.message, true);
        return;
      }

      saveActiveUserSession(res.user);
      syncEmailDraftFromActiveUser();
      renderAdminAuthGate();
      renderAllViews();
      showAtaBanner(t('ata.auth.msgSignedIn', { user: res.user.displayName || res.user.username }));
    });
  }

  // Header Sign Out button
  if (ataEls.headerSignoutBtn) {
    ataEls.headerSignoutBtn.addEventListener('click', () => {
      signOutAttendanceAdmin();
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
        showAuthBanner(res.message, true);
        return;
      }

      saveActiveUserSession(res.user);
      syncEmailDraftFromActiveUser();
      renderAdminAuthGate();
      renderSetEmailSection();
      renderAllViews();
      if (ataEls.signInPin) ataEls.signInPin.value = '';
      closeAuthModal();
      showAtaBanner(t('ata.auth.msgSignedIn', { user: res.user.displayName || res.user.username }));
    });
  }

  if (ataEls.authRegisterForm) {
    ataEls.authRegisterForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAuthBanner();
      const displayName = String(ataEls.regDisplayName?.value || '').trim();
      const rawUser = String(ataEls.regUsername?.value || '').trim();
      const usernameKey = normalizeUsernameKey(rawUser);
      const pin = String(ataEls.regPin?.value || '');
      if (!displayName || !usernameKey || pin.length < 4) {
        showAuthBanner(t('ata.auth.errNameRequired'), true);
        return;
      }

      const users = loadUsersDirectory();
      if (users.some((u) => u.usernameKey === usernameKey)) {
        showAuthBanner(t('ata.auth.errExists'), true);
        return;
      }

      const pinHash = await hashPasscode(usernameKey, pin);
      const newUser = {
        usernameKey,
        username: rawUser,
        displayName,
        pinHash,
        createdAt: new Date().toISOString()
      };
      users.push(newUser);
      saveUsersDirectory(users);
      saveActiveUserSession(newUser);
      syncEmailDraftFromActiveUser();
      renderAdminAuthGate();
      renderSetEmailSection();
      renderAllViews();

      // Sync user profile to Firestore
      try {
        await ensureAuth();
        await setDoc(doc(db, 'users', usernameKey), {
          id: usernameKey,
          personnelCode: usernameKey,
          fullName: displayName,
          designation: 'Attendance Admin',
          dutyPost: 'Cumilla Branch HQ',
          branchUnit: 'Cumilla Branch',
          phone: '',
          role: 'admin',
          createdAt: newUser.createdAt
        }, { merge: true });
      } catch (fsErr) {
        console.log('Firestore user sync note:', fsErr);
      }

      if (ataEls.regDisplayName) ataEls.regDisplayName.value = '';
      if (ataEls.regUsername) ataEls.regUsername.value = '';
      if (ataEls.regPin) ataEls.regPin.value = '';
      closeAuthModal();
      showAtaBanner(t('ata.auth.msgRegistered', { user: newUser.displayName }));
    });
  }

  if (ataEls.authSignOutBtn) {
    ataEls.authSignOutBtn.addEventListener('click', () => {
      signOutAttendanceAdmin();
      closeAuthModal();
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
        }
      });
    }
  };
  bindEmailField('to', ataEls.emailToInput, ataEls.emailToAddBtn, ataEls.emailToList);
  bindEmailField('cc', ataEls.emailCcInput, ataEls.emailCcAddBtn, ataEls.emailCcList);
  bindEmailField('bcc', ataEls.emailBccInput, ataEls.emailBccAddBtn, ataEls.emailBccList);

  if (ataEls.emailSaveBtn) {
    ataEls.emailSaveBtn.addEventListener('click', () => {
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

      saveEmailsForUser(ataState.activeUser.usernameKey, ataState.emailDraft);
      renderSetEmailSection();
      showAtaBanner(t('ata.email.msgSaved', {
        to: ataState.emailDraft.to.length,
        cc: ataState.emailDraft.cc.length,
        bcc: ataState.emailDraft.bcc.length,
        user: ataState.activeUser.displayName
      }));
    });
  }

  if (ataEls.emailClearBtn) {
    ataEls.emailClearBtn.addEventListener('click', () => {
      hideAtaBanner();
      if (!ataState.activeUser) return;
      ataState.emailDraft = { to: [], cc: [], bcc: [] };
      if (ataEls.emailToInput) ataEls.emailToInput.value = '';
      if (ataEls.emailCcInput) ataEls.emailCcInput.value = '';
      if (ataEls.emailBccInput) ataEls.emailBccInput.value = '';
      saveEmailsForUser(ataState.activeUser.usernameKey, ataState.emailDraft);
      renderSetEmailSection();
      showAtaBanner(t('ata.email.msgCleared', { user: ataState.activeUser.displayName }));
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
  if (ataEls.filterSearch) {
    ataEls.filterSearch.addEventListener('input', () => {
      ataState.filters.search = ataEls.filterSearch.value;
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

  // Unified Report Actions: Download, Print, Send Mail
  if (ataEls.actionDownloadBtn) {
    ataEls.actionDownloadBtn.addEventListener('click', () => {
      handleDownloadSelectedFormat();
    });
  }
  if (ataEls.actionPrintBtn) {
    ataEls.actionPrintBtn.addEventListener('click', () => {
      handlePrintAdminReport({ everyone: !ataState.filters.officer });
    });
  }
  if (ataEls.actionMailBtn) {
    ataEls.actionMailBtn.addEventListener('click', () => {
      handleMailReport({ everyone: !ataState.filters.officer });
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
  syncEmailDraftFromActiveUser();
  setReportFormat('pdf');
  switchSettingsTab('reports');
  ataState.initialized = true;
  renderAdminAuthGate();
  renderAllViews();

  pullSheetAttendanceData().then(() => {
    renderAllViews();
  });
}
