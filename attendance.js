/**
 * G4S Cumilla Branch — Patrol Officers User Attendance Dashboard
 * User-end workflow: Start Duty, Stop Duty, Month-to-Date Attendance Report (1st to Today),
 * automatic Missing In / Missing Out detection, and Official A4 PDF Print/Share with G4S logo.
 * Runs locally without Firebase and preserves Google Sheets Apps Script hooks for later linking.
 */
import { t, getCurrentLang } from './i18n.js';
import {
  saveUserProfileToFirestore,
  getUserProfileFromFirestore,
  subscribeToUserProfileInFirestore
} from './src/firebaseClient.ts';
import {
  savePersistentSession,
  loadPersistentSessionSync,
  restorePersistentSessionAsync,
  registerPersistentSessionKeepAlive
} from './src/persistentSession.ts';
import {
  authenticateAdminUser,
  setAttendanceAdminSession,
  isAttendanceAdminLoggedIn,
  getActiveAdminUser,
  signOutAttendanceAdmin
} from './attendanceAdmin.js';

const STORAGE_ATT_DATA_KEY = 'g4s_cumilla_patrol_user_v2';
const STORAGE_ATT_URL_KEY = 'g4s_att_apps_script_url';
const STORAGE_ATT_ACTIVE_USER_KEY = 'g4s_att_active_user_v1';
const STORAGE_ATA_USERS_KEY = 'g4s_ata_admin_users_v1';

// Optional: paste your deployed AttendanceCode.gs Web App /exec URL later
const ATTENDANCE_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwBMnDoMwWe6hfbB-pCsxMgfk-TZDI1yXfxovpT9VSoF4gteW5HxNx0j_T30m7pxtisKA/exec';

const DEFAULT_USER_PROFILE = {
  id: '',
  personnelCode: '',
  fullName: '',
  designation: 'Patrol Officer',
  dutyPost: '',
  branchUnit: 'Cumilla',
  phone: ''
};

const SHIFT_MAX_DURATION_MS = 24 * 60 * 60 * 1000;

const attState = {
  initialized: false,
  editProfileOpen: false,
  profileMenuOpen: false,
  activeUser: null,
  isBusy: false,
  profile: { ...DEFAULT_USER_PROFILE },
  attendance: [],
  portalRef: null,
  clockTimerId: null,
  pendingConfirmation: null,
  reportVisibleLimit: 4
};

const OFFICER_REPORT_INITIAL_ROWS = 4;
const OFFICER_REPORT_LOAD_STEP = 5;

const attEls = {};
let officerSessionRestorePromise = Promise.resolve();

function pad2(n) {
  return String(n).padStart(2, '0');
}

function dateKeyFromDate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function todayKey() {
  return dateKeyFromDate(new Date());
}

function firstOfMonthKey(refDateStr = todayKey()) {
  return `${String(refDateStr).slice(0, 7)}-01`;
}

function monthKeyFromDate(dateStr) {
  return String(dateStr || todayKey()).slice(0, 7);
}

function formatTimeFromDate(dateObj) {
  return dateObj.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
}

function formatClockWithSeconds(dateObj) {
  return dateObj.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  });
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

function formatCompactDate(dateStr) {
  const parts = String(dateStr || '').split('-').map((v) => parseInt(v, 10));
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr || '--';
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short'
  });
}

function formatDurationMinutes(totalMins) {
  const safe = Math.max(0, Math.round(totalMins || 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${pad2(m)}m`;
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

function sanitizeKey(raw) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || `REC_${Date.now()}`;
}

function normalizeUserKey(raw) {
  return String(raw || '').trim().toLowerCase().replace(/[^a-z0-9._@-]/g, '');
}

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

export function isOfficerLoggedIn() {
  return Boolean(attState.activeUser && attState.activeUser.personnelCode);
}

export function getActiveOfficerUser() {
  return isOfficerLoggedIn() ? attState.activeUser : null;
}

export function waitForOfficerSessionRestore() {
  return officerSessionRestorePromise;
}

function hydrateProfileFromOfficerSession(sessionUser) {
  if (!sessionUser || !sessionUser.personnelCode) return;
  const code = String(sessionUser.personnelCode).trim();
  const prev = attState.profile || {};
  const isSameUser = prev.personnelCode && normalizeUserKey(prev.personnelCode) === normalizeUserKey(code);
  const localDirMatch = loadLocalUsersDirectory().find(
    (u) => u && normalizeUserKey(u.usernameKey || u.username) === normalizeUserKey(code)
  );

  attState.profile = {
    id: String(sessionUser.userId || (isSameUser ? prev.id : '') || sanitizeKey(code)),
    personnelCode: code,
    fullName: String(
      (isSameUser ? prev.fullName : '') ||
        sessionUser.fullName ||
        localDirMatch?.displayName ||
        code
    )
      .trim()
      .toUpperCase(),
    designation: String(
      (isSameUser && prev.designation) ||
        sessionUser.designation ||
        localDirMatch?.designation ||
        'Patrol Officer'
    ).trim(),
    dutyPost: String(
      (isSameUser ? prev.dutyPost : undefined) ??
        sessionUser.dutyPost ??
        localDirMatch?.dutyPost ??
        ''
    ).trim(),
    branchUnit: String(
      (isSameUser && prev.branchUnit) ||
        sessionUser.branchUnit ||
        localDirMatch?.branchUnit ||
        'Cumilla'
    ).trim(),
    phone: String(
      (isSameUser ? prev.phone : '') ||
        sessionUser.phone ||
        localDirMatch?.phone ||
        ''
    ).trim()
  };
}

function normalizeAttRole(role) {
  const clean = String(role || '').trim().toLowerCase();
  if (clean === 'developer') return 'developer';
  if (clean === 'admin') return 'admin';
  if (clean === 'security' || clean === 'security personnel' || clean === 'security_personnel') return 'security';
  return 'officer';
}

function saveActiveOfficerSession(user, { silent = false } = {}) {
  attState.activeUser = user
    ? {
        userId: String(user.userId || user.id || sanitizeKey(user.personnelCode)),
        personnelCode: String(user.personnelCode || '').trim(),
        fullName: String(user.fullName || user.displayName || user.personnelCode || '').trim(),
        designation: String(user.designation || '').trim(),
        dutyPost: String(user.dutyPost || '').trim(),
        branchUnit: String(user.branchUnit || '').trim(),
        phone: String(user.phone || '').trim(),
        role: normalizeAttRole(user.role),
        loggedInAt: user.loggedInAt || attState.activeUser?.loggedInAt || new Date().toISOString()
      }
    : null;
  savePersistentSession(STORAGE_ATT_ACTIVE_USER_KEY, attState.activeUser);
  if (!silent) {
    try {
      window.dispatchEvent(new CustomEvent('g4s:officer-auth-changed'));
    } catch (_) {
      // Ignore event dispatch errors
    }
  }
}

function loadActiveOfficerSession() {
  const parsed = loadPersistentSessionSync(STORAGE_ATT_ACTIVE_USER_KEY);
  if (parsed && parsed.personnelCode) {
    attState.activeUser = {
      userId: String(parsed.userId || sanitizeKey(parsed.personnelCode)),
      personnelCode: String(parsed.personnelCode).trim(),
      fullName: String(parsed.fullName || parsed.personnelCode).trim(),
      designation: String(parsed.designation || '').trim(),
      dutyPost: String(parsed.dutyPost || '').trim(),
      branchUnit: String(parsed.branchUnit || '').trim(),
      phone: String(parsed.phone || '').trim(),
      role: normalizeAttRole(parsed.role),
      loggedInAt: parsed.loggedInAt || new Date().toISOString()
    };
    hydrateProfileFromOfficerSession(attState.activeUser);
    return;
  }
  attState.activeUser = null;
}

function loadLocalUsersDirectory() {
  try {
    const raw = localStorage.getItem(STORAGE_ATA_USERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function upsertLocalUserDirectoryEntry(profile, extra = {}) {
  try {
    const users = loadLocalUsersDirectory();
    const uKey = normalizeUserKey(profile.personnelCode);
    if (!uKey) return;
    const canonicalId = String(profile.id || sanitizeKey(profile.personnelCode)).trim();
    const matchingIndexes = [];
    users.forEach((u, i) => {
      if (u && (normalizeUserKey(u.usernameKey || u.username) === uKey || (canonicalId && sanitizeKey(u.id || u.username) === canonicalId))) {
        matchingIndexes.push(i);
      }
    });
    const prev = matchingIndexes.length > 0 ? users[matchingIndexes[0]] : {};
    const next = {
      ...prev,
      id: canonicalId,
      usernameKey: uKey,
      username: profile.personnelCode,
      displayName: profile.fullName || prev.displayName || profile.personnelCode,
      designation: profile.designation || prev.designation || 'Patrol Officer',
      dutyPost: profile.dutyPost !== undefined ? profile.dutyPost : (prev.dutyPost || ''),
      branchUnit: profile.branchUnit || prev.branchUnit || 'Cumilla',
      phone: profile.phone ?? prev.phone ?? '',
      role: profile.role || prev.role || 'officer',
      ...extra
    };
    const filtered = users.filter((_, i) => !matchingIndexes.includes(i));
    filtered.push(next);
    localStorage.setItem(STORAGE_ATA_USERS_KEY, JSON.stringify(filtered));
  } catch (_) {
    // Ignore storage errors
  }
}

async function authenticateOfficerUser(rawClock, rawPin) {
  const cleanClock = String(rawClock || '').trim();
  const userKey = normalizeUserKey(cleanClock);
  const cleanPin = String(rawPin || '').trim();

  if (!userKey || !cleanPin) {
    return { ok: false, message: 'Please enter both Clock Number and numeric PIN.' };
  }

  const adminBlockedMsg = 'Admin and Developer accounts cannot sign in through Officer/User Login. Please use Admin / Developer Login instead.';
  if (userKey === 'admin' || userKey === 'developer') {
    return { ok: false, message: adminBlockedMsg };
  }

  let matchedUser = null;
  try {
    matchedUser = await getUserProfileFromFirestore(cleanClock);
    if (!matchedUser && userKey !== cleanClock) {
      matchedUser = await getUserProfileFromFirestore(userKey);
    }
  } catch (_) {
    matchedUser = null;
  }

  if (matchedUser && matchedUser.personnelCode) {
    const matchedRole = normalizeAttRole(matchedUser.role);
    const isAdminAccount =
      matchedRole === 'admin' ||
      matchedRole === 'developer' ||
      normalizeUserKey(matchedUser.id) === 'admin' ||
      normalizeUserKey(matchedUser.id) === 'developer' ||
      normalizeUserKey(matchedUser.personnelCode) === 'admin' ||
      normalizeUserKey(matchedUser.personnelCode) === 'developer';
    if (isAdminAccount) {
      return { ok: false, message: adminBlockedMsg };
    }

    const expectedHash = await hashPasscode(normalizeUserKey(matchedUser.personnelCode), cleanPin);
    const isMatch =
      (matchedUser.pinHash && matchedUser.pinHash === expectedHash) ||
      (matchedUser.loginCode && String(matchedUser.loginCode).trim() === cleanPin);

    if (!isMatch) {
      return { ok: false, message: 'Invalid Clock Number or PIN.' };
    }
    return { ok: true, user: matchedUser };
  }

  // Fallback to local directory if offline or user was created locally
  const localUsers = loadLocalUsersDirectory();
  const localMatch = localUsers.find(
    (u) => u && (normalizeUserKey(u.usernameKey) === userKey || normalizeUserKey(u.username) === userKey)
  );
  if (localMatch) {
    const localRole = normalizeAttRole(localMatch.role);
    const isAdminLocal =
      localRole === 'admin' ||
      localRole === 'developer' ||
      normalizeUserKey(localMatch.username) === 'admin' ||
      normalizeUserKey(localMatch.username) === 'developer' ||
      normalizeUserKey(localMatch.usernameKey) === 'admin' ||
      normalizeUserKey(localMatch.usernameKey) === 'developer';
    if (isAdminLocal) {
      return { ok: false, message: adminBlockedMsg };
    }

    const expectedHash = await hashPasscode(userKey, cleanPin);
    const isMatch =
      (localMatch.pinHash && localMatch.pinHash === expectedHash) ||
      (localMatch.loginCode && String(localMatch.loginCode).trim() === cleanPin) ||
      (localMatch.pin && String(localMatch.pin).trim() === cleanPin);

    if (!isMatch) {
      return { ok: false, message: 'Invalid Clock Number or PIN.' };
    }
    return {
      ok: true,
      user: {
        id: sanitizeKey(localMatch.username || cleanClock),
        personnelCode: localMatch.username || cleanClock,
        fullName: localMatch.displayName || localMatch.username || cleanClock,
        designation: localMatch.designation || 'Patrol Officer',
        dutyPost: resolveOfficerZoneOption(localMatch.dutyPost || ''),
        branchUnit: localMatch.branchUnit || 'Cumilla',
        phone: localMatch.phone || '',
        role: 'officer'
      }
    };
  }

  return {
    ok: false,
    message: 'User not found. Please ask Attendance Admin to add your Clock Number and PIN.'
  };
}

function applyAuthenticatedUserToState(userObj, { silent = false } = {}) {
  if (!userObj) return;
  const code = String(userObj.personnelCode || '').trim();
  const prev = attState.profile || {};
  const isSameUser = prev.personnelCode && normalizeUserKey(prev.personnelCode) === normalizeUserKey(code);
  const rawZone = userObj.dutyPost !== undefined
    ? userObj.dutyPost
    : (isSameUser ? prev.dutyPost : '');

  attState.profile = {
    id: String(userObj.id || (isSameUser ? prev.id : '') || sanitizeKey(code)),
    personnelCode: code,
    fullName: String(userObj.fullName || (isSameUser ? prev.fullName : '') || code).trim().toUpperCase(),
    designation: String(userObj.designation || (isSameUser ? prev.designation : '') || (userObj.role === 'developer' ? 'System Developer' : userObj.role === 'admin' ? 'Attendance Admin' : 'Patrol Officer')).trim(),
    dutyPost: resolveOfficerZoneOption(rawZone || ''),
    branchUnit: String(userObj.branchUnit || (isSameUser ? prev.branchUnit : '') || 'Cumilla').trim(),
    phone: String(userObj.phone ?? (isSameUser ? prev.phone : '') ?? '').trim()
  };

  saveActiveOfficerSession({
    userId: attState.profile.id,
    personnelCode: attState.profile.personnelCode,
    fullName: attState.profile.fullName,
    designation: attState.profile.designation,
    dutyPost: attState.profile.dutyPost,
    branchUnit: attState.profile.branchUnit,
    phone: attState.profile.phone,
    role: normalizeAttRole(userObj.role)
  }, { silent });
  saveLocalStore();
}

function renderUserAuthGate() {
  const loggedIn = isOfficerLoggedIn();
  if (attEls.welcomeHeader) {
    attEls.welcomeHeader.classList.toggle('hidden', !loggedIn);
  }
  if (attEls.userGate) {
    attEls.userGate.classList.toggle('hidden', loggedIn);
  }
  if (attEls.authContent) {
    attEls.authContent.classList.toggle('hidden', !loggedIn);
  }
  if (attEls.headerActions) {
    attEls.headerActions.classList.toggle('hidden', !loggedIn);
  }
  const adminCard = document.getElementById('att-admin-session-card');
  const adminLabel = document.getElementById('att-admin-session-label');
  if (adminCard) {
    const adminLoggedIn = !loggedIn && isAttendanceAdminLoggedIn();
    adminCard.classList.toggle('hidden', !adminLoggedIn);
    if (adminLoggedIn && adminLabel) {
      const adminUser = getActiveAdminUser();
      const name = adminUser?.displayName || adminUser?.username || 'Admin';
      const roleLabel = normalizeAttRole(adminUser?.role) === 'developer' ? 'Developer' : 'Admin';
      adminLabel.textContent = `Signed in as ${roleLabel}: ${name}`;
    }
  }
  if (!loggedIn) {
    attState.profileMenuOpen = false;
    attState.editProfileOpen = false;
  }
}

export function signOutOfficer() {
  stopOfficerProfileRealtimeSync();
  const prevOfficer = attState.profile?.fullName
    ? `${attState.profile.fullName} (#${attState.profile.personnelCode || ''})`
    : attState.profile?.personnelCode || 'Officer';
  window.g4sRecordMasterlog?.({
    category: 'auth_users',
    module: 'Officer Auth',
    action: 'Officer Sign-Out',
    status: 'info',
    actor: prevOfficer,
    actorRole: 'officer',
    target: attState.profile?.personnelCode || 'Officer Attendance',
    details: `Officer ${prevOfficer} signed out of Officer Attendance.`
  });
  saveActiveOfficerSession(null);
  attState.profileMenuOpen = false;
  attState.editProfileOpen = false;
  attState.reportVisibleLimit = OFFICER_REPORT_INITIAL_ROWS;
  attState.profile = { ...DEFAULT_USER_PROFILE };
  if (attEls.gateClock) attEls.gateClock.value = '';
  if (attEls.gatePin) attEls.gatePin.value = '';
  if (attEls.profPin) attEls.profPin.value = '';
  renderAllViews();
  showAttBanner('Signed out of Officer Attendance.', false, null, {
    toast: true,
    autoDismissMs: 2800
  });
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
    // Ignore storage read errors
  }
  return '';
}

function loadLocalStore() {
  let hasStoredData = false;
  let hadLegacyDemo = false;
  try {
    const raw = localStorage.getItem(STORAGE_ATT_DATA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        hasStoredData = true;
        hadLegacyDemo = Boolean(parsed.isDemoSeed);
        attState.profile = {
          ...DEFAULT_USER_PROFILE,
          ...(parsed.profile && typeof parsed.profile === 'object' ? parsed.profile : {})
        };
        const rawAtt = Array.isArray(parsed.attendance) ? parsed.attendance : [];
        attState.attendance = hadLegacyDemo
          ? []
          : rawAtt.filter((r) => r && r.id && !/^DEMO_/i.test(String(r.id)));
        if (attState.attendance.length !== rawAtt.length) {
          hadLegacyDemo = true;
        }
      }
    }
  } catch (_) {
    // Ignore parse errors
  }

  if (!hasStoredData) {
    attState.profile = { ...DEFAULT_USER_PROFILE };
    attState.attendance = [];
  } else if (hadLegacyDemo) {
    saveLocalStore();
  }

  autoCloseExpiredShifts({ silent: true });
}

function saveLocalStore() {
  try {
    localStorage.setItem(
      STORAGE_ATT_DATA_KEY,
      JSON.stringify({
        profile: attState.profile,
        attendance: attState.attendance
      })
    );
  } catch (_) {
    // Ignore quota errors
  }
}

let attBannerTimer = null;

function showAttBanner(message, isError = false, action = null, options = {}) {
  const profileView = document.getElementById('tools-profile-view');
  const isProfileViewOpen = Boolean(profileView && !profileView.classList.contains('hidden'));
  const profileBanner = document.getElementById('tools-profile-banner');
  const profileBannerText = document.getElementById('tools-profile-banner-text');

  if (attBannerTimer) {
    clearTimeout(attBannerTimer);
    attBannerTimer = null;
  }

  const isToast = Boolean(options.toast);
  if (attEls.banner && attEls.bannerText) {
    attEls.bannerText.textContent = message;
    if (attEls.bannerActionBtn) {
      if (action && action.label && typeof action.onClick === 'function') {
        attEls.bannerActionBtn.textContent = action.label;
        attEls.bannerActionBtn.onclick = action.onClick;
        attEls.bannerActionBtn.classList.remove('hidden');
      } else {
        attEls.bannerActionBtn.textContent = '';
        attEls.bannerActionBtn.onclick = null;
        attEls.bannerActionBtn.classList.add('hidden');
      }
    }
    attEls.banner.classList.remove('hidden', 'is-error', 'is-ok', 'is-toast', 'is-leaving');
    attEls.banner.classList.add(isError ? 'is-error' : 'is-ok');
    if (isToast) {
      attEls.banner.classList.add('is-toast');
      attEls.banner.title = 'Tap to dismiss';
      attEls.banner.onclick = () => hideAttBanner();
    } else {
      attEls.banner.removeAttribute('title');
      attEls.banner.onclick = null;
    }
  }

  if (isProfileViewOpen && profileBanner && profileBannerText) {
    profileBannerText.textContent = message;
    profileBanner.classList.remove('hidden', 'is-error', 'is-ok', 'is-toast', 'is-leaving');
    profileBanner.classList.add(isError ? 'is-error' : 'is-ok');
    if (isToast) {
      profileBanner.classList.add('is-toast');
      profileBanner.title = 'Tap to dismiss';
      profileBanner.onclick = () => hideAttBanner();
    } else {
      profileBanner.removeAttribute('title');
      profileBanner.onclick = null;
    }
  }

  const dismissMs = Number(options.autoDismissMs) > 0
    ? Number(options.autoDismissMs)
    : (!isError && !action ? 4000 : 0);

  if (dismissMs > 0) {
    attBannerTimer = setTimeout(() => {
      if (attEls.banner) attEls.banner.classList.add('is-leaving');
      if (profileBanner) profileBanner.classList.add('is-leaving');
      attBannerTimer = setTimeout(() => {
        hideAttBanner();
      }, 220);
    }, dismissMs);
  }
}

function hideAttBanner() {
  if (attBannerTimer) {
    clearTimeout(attBannerTimer);
    attBannerTimer = null;
  }
  if (attEls.bannerActionBtn) {
    attEls.bannerActionBtn.textContent = '';
    attEls.bannerActionBtn.onclick = null;
    attEls.bannerActionBtn.classList.add('hidden');
  }
  if (attEls.banner) {
    attEls.banner.classList.add('hidden');
    attEls.banner.classList.remove('is-toast', 'is-leaving');
  }
  const profileBanner = document.getElementById('tools-profile-banner');
  if (profileBanner) {
    profileBanner.classList.add('hidden');
    profileBanner.classList.remove('is-toast', 'is-leaving');
  }
}

function setBusy(busy) {
  attState.isBusy = Boolean(busy);
  if (attEls.root) {
    attEls.root.querySelectorAll('button[data-att-busy-disable]').forEach((btn) => {
      btn.disabled = attState.isBusy;
    });
  }
}

function getUserRecords() {
  const code = String(attState.profile.personnelCode || '').trim().toLowerCase();
  const id = String(attState.profile.id || '').trim().toLowerCase();
  return attState.attendance.filter((r) => {
    const rCode = String(r.personnelCode || '').trim().toLowerCase();
    const rId = String(r.personnelId || '').trim().toLowerCase();
    return (code && rCode === code) || (id && rId === id);
  });
}

let isSyncingOfficerSheet = false;

function mergeAttendanceRecords(sheetRows, prevRows) {
  const map = new Map();

  const parseUpdatedMs = (r) => {
    const tMs = r?.updatedAt ? Date.parse(r.updatedAt) : NaN;
    if (!Number.isNaN(tMs)) return tMs;
    if (typeof r?.checkOutMs === 'number' && !Number.isNaN(r.checkOutMs)) return r.checkOutMs;
    if (typeof r?.checkInMs === 'number' && !Number.isNaN(r.checkInMs)) return r.checkInMs;
    return 0;
  };

  const upsert = (row, isPrev = false) => {
    if (!row || !row.id) return;
    const id = String(row.id);
    const existing = map.get(id);
    const parsedInMs =
      typeof row.checkInMs === 'number' && !Number.isNaN(row.checkInMs)
        ? row.checkInMs
        : row.createdAt
          ? Date.parse(row.createdAt)
          : existing?.checkInMs ?? null;
    const parsedOutMs =
      typeof row.checkOutMs === 'number' && !Number.isNaN(row.checkOutMs)
        ? row.checkOutMs
        : row.checkOutTime && row.updatedAt
          ? Date.parse(row.updatedAt)
          : existing?.checkOutMs ?? null;

    const cleanRow = {
      ...(existing || {}),
      ...row,
      id,
      personnelId: String(row.personnelId ?? existing?.personnelId ?? '').trim(),
      personnelCode: String(row.personnelCode ?? existing?.personnelCode ?? '').trim(),
      personnelName: String(row.personnelName ?? existing?.personnelName ?? '').trim().toUpperCase(),
      dutyPost: String(row.dutyPost ?? existing?.dutyPost ?? '').trim(),
      status: String(row.status || existing?.status || (row.checkOutTime ? 'CHECKED_OUT' : 'CHECKED_IN')),
      checkInTime: String(row.checkInTime ?? existing?.checkInTime ?? '').trim(),
      checkOutTime: String(row.checkOutTime ?? existing?.checkOutTime ?? '').trim(),
      checkInMs: parsedInMs && !Number.isNaN(parsedInMs) ? parsedInMs : null,
      checkOutMs: parsedOutMs && !Number.isNaN(parsedOutMs) ? parsedOutMs : null,
      checkInNote: String(row.checkInNote ?? existing?.checkInNote ?? '').trim(),
      checkOutNote: String(row.checkOutNote ?? existing?.checkOutNote ?? '').trim(),
      checkInPhotoUrl: String(row.checkInPhotoUrl || existing?.checkInPhotoUrl || '').trim(),
      checkOutPhotoUrl: String(row.checkOutPhotoUrl || existing?.checkOutPhotoUrl || '').trim()
    };

    if (!existing) {
      map.set(id, cleanRow);
      return;
    }

    if (isPrev) return;

    // Prefer whichever cloud record has a terminal/newer state
    const existingMs = parseUpdatedMs(existing);
    const incomingMs = parseUpdatedMs(cleanRow);
    const incomingClosed = cleanRow.status !== 'CHECKED_IN';
    const existingClosed = existing.status !== 'CHECKED_IN';

    if ((incomingClosed && !existingClosed) || incomingMs >= existingMs) {
      map.set(id, {
        ...existing,
        ...cleanRow,
        checkInPhotoUrl: cleanRow.checkInPhotoUrl || existing.checkInPhotoUrl || '',
        checkOutPhotoUrl: cleanRow.checkOutPhotoUrl || existing.checkOutPhotoUrl || ''
      });
    }
  };

  (prevRows || []).forEach((r) => upsert(r, true));
  (sheetRows || []).forEach((r) => upsert(r, false));

  return Array.from(map.values());
}

async function syncAttendanceFromSheet({ silent = true } = {}) {
  const url = getAttScriptUrl();
  if (!url || !attState.portalRef?.callAppsScript) return false;
  if (isSyncingOfficerSheet) return false;
  isSyncingOfficerSheet = true;
  try {
    const resp = await attState.portalRef.callAppsScript(url, { action: 'sync' });
    if (!resp || resp.ok === false) return false;

    const rawList = resp.attendance || resp.records || resp.rows || resp.data;
    if (!Array.isArray(rawList)) return false;

    const sheetIds = new Set(rawList.map((r) => String(r?.id || '')).filter(Boolean));
    const localUnsynced = (attState.attendance || [])
      .filter((r) => r && r.id && !r.id.startsWith('DEMO_') && !sheetIds.has(String(r.id)))
      .slice(0, 10);

    const merged = mergeAttendanceRecords(rawList, attState.attendance);
    attState.attendance = merged;
    saveLocalStore();
    autoCloseExpiredShifts({ silent: true });
    renderAllViews();

    if (localUnsynced.length) {
      localUnsynced.forEach((rec) => {
        attState.portalRef.callAppsScript(url, { action: 'upsertRecord', record: rec }).catch(() => {});
      });
    }

    return true;
  } catch (_) {
    if (!silent) {
      showAttBanner('Could not refresh attendance history from server right now.', true);
    }
    return false;
  } finally {
    isSyncingOfficerSheet = false;
  }
}

function getRecordStartMs(rec) {
  if (!rec) return null;
  if (typeof rec.checkInMs === 'number' && !Number.isNaN(rec.checkInMs)) {
    return rec.checkInMs;
  }
  const mins = parseTimeToMinutesOfDay(rec.checkInTime);
  if (mins === null) return null;
  const parts = String(rec.dateKey || '').split('-').map((v) => parseInt(v, 10));
  if (parts.length === 3 && !parts.some(Number.isNaN)) {
    return new Date(
      parts[0],
      parts[1] - 1,
      parts[2],
      Math.floor(mins / 60),
      mins % 60,
      0,
      0
    ).getTime();
  }
  return null;
}

function isOpenShiftRecord(rec) {
  if (!rec) return false;
  const hasIn = Boolean(String(rec.checkInTime || '').trim());
  const hasOut = Boolean(String(rec.checkOutTime || '').trim());
  if (!hasIn || hasOut) return false;
  if (rec.autoStopped || rec.status === 'AUTO_STOPPED') return false;
  return true;
}

function autoCloseExpiredShifts({ silent = false } = {}) {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const closedRecords = [];
  const url = getAttScriptUrl();

  attState.attendance = attState.attendance.map((rec) => {
    if (!isOpenShiftRecord(rec)) return rec;
    const startMs = getRecordStartMs(rec);
    if (startMs === null || nowMs - startMs < SHIFT_MAX_DURATION_MS) return rec;

    const updated = {
      ...rec,
      status: 'AUTO_STOPPED',
      autoStopped: true,
      autoStoppedAt: new Date(startMs + SHIFT_MAX_DURATION_MS).toISOString(),
      checkOutTime: '',
      checkOutMs: null,
      checkOutNote: rec.checkOutNote || 'Missing Out',
      updatedAt: nowIso
    };
    closedRecords.push(updated);
    return updated;
  });

  if (!closedRecords.length) return false;
  saveLocalStore();

  if (url && attState.portalRef?.callAppsScript) {
    closedRecords.forEach((rec) => {
      attState.portalRef
        .callAppsScript(url, { action: 'autostop', attendanceId: rec.id })
        .catch(() => {});
    });
  }

  if (!silent && attState.initialized) {
    const latest = closedRecords[closedRecords.length - 1];
    showAttBanner(t('att.msg.autoStopped24h', { time: latest.checkInTime || '--' }), true);
    renderAllViews();
  }
  return true;
}

function getOpenActiveShift() {
  const nowMs = Date.now();
  const openShifts = getUserRecords()
    .filter((rec) => {
      if (!isOpenShiftRecord(rec)) return false;
      const startMs = getRecordStartMs(rec);
      return startMs === null || nowMs - startMs < SHIFT_MAX_DURATION_MS;
    })
    .sort((a, b) => (getRecordStartMs(b) || 0) - (getRecordStartMs(a) || 0));
  return openShifts[0] || null;
}

function getMonthToDateRows() {
  const now = new Date();
  const year = now.getFullYear();
  const monthIdx = now.getMonth();
  const todayDay = now.getDate();
  const todayStr = todayKey();
  const startStr = firstOfMonthKey(todayStr);

  const recordsByDate = new Map();
  getUserRecords()
    .filter((r) => r.dateKey >= startStr && r.dateKey <= todayStr)
    .sort(
      (a, b) =>
        String(b.dateKey).localeCompare(String(a.dateKey)) ||
        (getRecordStartMs(b) || 0) - (getRecordStartMs(a) || 0)
    )
    .forEach((rec) => {
      const key = String(rec.dateKey || '');
      if (!recordsByDate.has(key)) recordsByDate.set(key, []);
      recordsByDate.get(key).push(rec);
    });

  const rows = [];
  let slCounter = 1;

  for (let day = todayDay; day >= 1; day--) {
    const dKey = `${year}-${pad2(monthIdx + 1)}-${pad2(day)}`;
    const dayRecords = recordsByDate.get(dKey) || [];

    if (!dayRecords.length) {
      rows.push({
        sl: slCounter++,
        isEmpty: true,
        raw: null,
        dateKey: dKey,
        dateText: formatDisplayDate(dKey),
        shortDateText: formatCompactDate(dKey),
        inTimeText: '',
        outTimeText: '',
        totalDutyMinutes: 0,
        totalDutyText: '',
        hasInLocation: false,
        inLat: null,
        inLng: null,
        inMapUrl: '',
        hasOutLocation: false,
        outLat: null,
        outLng: null,
        outMapUrl: '',
        remarkText: '',
        remarkKind: 'empty',
        isCompleted: false,
        isMissing: false
      });
      continue;
    }

    dayRecords.forEach((rec) => {
      const hasIn = Boolean(String(rec.checkInTime || '').trim());
      const hasOut = Boolean(String(rec.checkOutTime || '').trim());
      const isAutoStopped = Boolean(rec.autoStopped || rec.status === 'AUTO_STOPPED');
      const startMs = getRecordStartMs(rec);
      const isExpired24h = startMs !== null && Date.now() - startMs >= SHIFT_MAX_DURATION_MS;
      const isStillRunning = isOpenShiftRecord(rec) && !isExpired24h;
      const mins = computeDutyMinutes(rec);
      const rawNote = String(rec.checkOutNote || rec.checkInNote || '').trim();
      const note = rawNote.toLowerCase() === 'missing out' ? '' : rawNote;

      let remarkText = '';
      let remarkKind = 'ok';
      let isMissing = false;

      if (!hasIn && !hasOut) {
        remarkText = t('att.rem.missingBoth');
        remarkKind = 'warn';
        isMissing = true;
      } else if (!hasIn && hasOut) {
        remarkText = note ? `${t('att.rem.missingIn')} · ${note}` : t('att.rem.missingIn');
        remarkKind = 'warn';
        isMissing = true;
      } else if (hasIn && !hasOut) {
        if (isStillRunning && !isAutoStopped) {
          remarkText = note ? `${t('att.rem.onDuty')} · ${note}` : t('att.rem.onDuty');
          remarkKind = 'active';
        } else {
          remarkText = note ? `${t('att.rem.missingOut')} · ${note}` : t('att.rem.missingOut');
          remarkKind = 'warn';
          isMissing = true;
        }
      } else {
        remarkText = note || t('att.rem.completed');
        remarkKind = 'ok';
      }

      const inLat = typeof rec.checkInLat === 'number' && !Number.isNaN(rec.checkInLat) ? rec.checkInLat : null;
      const inLng = typeof rec.checkInLng === 'number' && !Number.isNaN(rec.checkInLng) ? rec.checkInLng : null;
      const outLat = typeof rec.checkOutLat === 'number' && !Number.isNaN(rec.checkOutLat) ? rec.checkOutLat : null;
      const outLng = typeof rec.checkOutLng === 'number' && !Number.isNaN(rec.checkOutLng) ? rec.checkOutLng : null;
      const hasInLocation = inLat !== null && inLng !== null;
      const hasOutLocation = outLat !== null && outLng !== null;
      const inMapUrl = hasInLocation
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${inLat},${inLng}`)}`
        : '';
      const outMapUrl = hasOutLocation
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${outLat},${outLng}`)}`
        : '';

      rows.push({
        sl: slCounter++,
        isEmpty: false,
        raw: rec,
        dateKey: dKey,
        dateText: formatDisplayDate(rec.dateKey),
        shortDateText: formatCompactDate(rec.dateKey),
        inTimeText: hasIn ? rec.checkInTime : '--',
        outTimeText: hasOut ? rec.checkOutTime : '--',
        totalDutyMinutes: mins || 0,
        totalDutyText: mins !== null ? formatDurationMinutes(mins) : '--',
        hasInLocation,
        inLat,
        inLng,
        inMapUrl,
        hasOutLocation,
        outLat,
        outLng,
        outMapUrl,
        remarkText,
        remarkKind,
        isCompleted: hasIn && hasOut,
        isMissing
      });
    });
  }

  return rows;
}

function getPreviousMonthFirstKey(refDate = new Date()) {
  const dt = new Date(refDate.getFullYear(), refDate.getMonth() - 1, 1);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-01`;
}

function buildReportEntryFromRecord(rec, sl) {
  const hasIn = Boolean(String(rec.checkInTime || '').trim());
  const hasOut = Boolean(String(rec.checkOutTime || '').trim());
  const isAutoStopped = Boolean(rec.autoStopped || rec.status === 'AUTO_STOPPED');
  const startMs = getRecordStartMs(rec);
  const isExpired24h = startMs !== null && Date.now() - startMs >= SHIFT_MAX_DURATION_MS;
  const isStillRunning = isOpenShiftRecord(rec) && !isExpired24h;
  const mins = computeDutyMinutes(rec);
  const rawNote = String(rec.checkOutNote || rec.checkInNote || '').trim();
  const note = rawNote.toLowerCase() === 'missing out' ? '' : rawNote;

  let remarkText = '';
  let remarkKind = 'ok';
  let isMissing = false;

  if (!hasIn && !hasOut) {
    remarkText = t('att.rem.missingBoth');
    remarkKind = 'warn';
    isMissing = true;
  } else if (!hasIn && hasOut) {
    remarkText = note ? `${t('att.rem.missingIn')} · ${note}` : t('att.rem.missingIn');
    remarkKind = 'warn';
    isMissing = true;
  } else if (hasIn && !hasOut) {
    if (isStillRunning && !isAutoStopped) {
      remarkText = note ? `${t('att.rem.onDuty')} · ${note}` : t('att.rem.onDuty');
      remarkKind = 'active';
    } else {
      remarkText = note ? `${t('att.rem.missingOut')} · ${note}` : t('att.rem.missingOut');
      remarkKind = 'warn';
      isMissing = true;
    }
  } else {
    remarkText = note || t('att.rem.completed');
    remarkKind = 'ok';
  }

  const inLat = typeof rec.checkInLat === 'number' && !Number.isNaN(rec.checkInLat) ? rec.checkInLat : null;
  const inLng = typeof rec.checkInLng === 'number' && !Number.isNaN(rec.checkInLng) ? rec.checkInLng : null;
  const outLat = typeof rec.checkOutLat === 'number' && !Number.isNaN(rec.checkOutLat) ? rec.checkOutLat : null;
  const outLng = typeof rec.checkOutLng === 'number' && !Number.isNaN(rec.checkOutLng) ? rec.checkOutLng : null;
  const hasInLocation = inLat !== null && inLng !== null;
  const hasOutLocation = outLat !== null && outLng !== null;
  const inMapUrl = hasInLocation
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${inLat},${inLng}`)}`
    : '';
  const outMapUrl = hasOutLocation
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${outLat},${outLng}`)}`
    : '';

  return {
    sl,
    isEmpty: false,
    raw: rec,
    dateKey: String(rec.dateKey || ''),
    dateText: formatDisplayDate(rec.dateKey),
    shortDateText: formatCompactDate(rec.dateKey),
    inTimeText: hasIn ? rec.checkInTime : '--',
    outTimeText: hasOut ? rec.checkOutTime : '--',
    totalDutyMinutes: mins || 0,
    totalDutyText: mins !== null ? formatDurationMinutes(mins) : '--',
    hasInLocation,
    inLat,
    inLng,
    inMapUrl,
    hasOutLocation,
    outLat,
    outLng,
    outMapUrl,
    remarkText,
    remarkKind,
    isCompleted: hasIn && hasOut,
    isMissing,
    isOnDuty: isStillRunning && !isAutoStopped
  };
}

function getOfficerAccessibleDutyRows() {
  const now = new Date();
  const todayStr = todayKey();
  const canIncludePrevMonth = now.getDate() <= 7;
  const currentMonthStart = firstOfMonthKey(todayStr);
  const startStr = canIncludePrevMonth ? getPreviousMonthFirstKey(now) : currentMonthStart;

  const sortedRecords = getUserRecords()
    .filter((r) => r && r.dateKey && r.dateKey >= startStr && r.dateKey <= todayStr)
    .sort((a, b) => {
      const aActive = isOpenShiftRecord(a) ? 1 : 0;
      const bActive = isOpenShiftRecord(b) ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      const dateCmp = String(b.dateKey).localeCompare(String(a.dateKey));
      if (dateCmp !== 0) return dateCmp;
      return (getRecordStartMs(b) || 0) - (getRecordStartMs(a) || 0);
    });

  return {
    rows: sortedRecords.map((rec, idx) => buildReportEntryFromRecord(rec, idx + 1)),
    canIncludePrevMonth,
    currentMonthStart,
    startStr
  };
}

function getElapsedString(shiftRec) {
  if (!shiftRec || !shiftRec.checkInTime) return '--:--';
  const nowMs = Date.now();
  const startMs = getRecordStartMs(shiftRec);
  if (!startMs) return '--:--';
  const diffMins = Math.max(0, Math.floor((nowMs - startMs) / 60000));
  return formatDurationMinutes(diffMins);
}

function updateLiveClocks() {
  const expiredClosed = autoCloseExpiredShifts({ silent: false });
  const now = new Date();
  const clockStr = formatClockWithSeconds(now);
  if (attEls.liveClock) attEls.liveClock.textContent = clockStr;
  if (attState.pendingConfirmation && attEls.confirmTime) {
    attEls.confirmTime.textContent = clockStr;
  }

  if (!expiredClosed && getOpenActiveShift()) {
    renderDutyActionPanel();
  }
}

function renderProfileHeader() {
  const p = attState.profile;
  if (attEls.headerMeta) {
    attEls.headerMeta.textContent = t('att.user.headerSub');
  }
  if (attEls.userNameDisplay) {
    attEls.userNameDisplay.textContent = p.fullName || '--';
  }
  if (attEls.userClDisplay) {
    attEls.userClDisplay.textContent = p.personnelCode || '--';
  }
  const zoneVal = String(p.dutyPost || '').trim();
  if (attEls.userZoneRow) {
    attEls.userZoneRow.classList.toggle('hidden', !zoneVal);
  }
  if (attEls.userZoneDisplay) {
    attEls.userZoneDisplay.textContent = zoneVal || '--';
  }
  if (attEls.userRankDisplay) {
    attEls.userRankDisplay.textContent = p.designation || '--';
  }
  if (attEls.userBranchDisplay) {
    attEls.userBranchDisplay.textContent = p.branchUnit || DEFAULT_USER_PROFILE.branchUnit;
  }
  if (attEls.userMetaDisplay) {
    attEls.userMetaDisplay.textContent = [
      p.personnelCode ? `CL# ${p.personnelCode}` : '',
      p.dutyPost,
      p.designation,
      p.branchUnit
    ]
      .filter(Boolean)
      .join(' · ');
  }

  if (attEls.profileMenuPanel) {
    attEls.profileMenuPanel.classList.remove('hidden');
  }
}

const ALLOWED_OFFICER_ZONES = ['Lima -3', 'Lima -4', 'Lima -5', 'Lima -6'];

function resolveOfficerZoneOption(rawZone) {
  const cleaned = String(rawZone || '').trim();
  if (!cleaned) return '';
  const norm = cleaned.toLowerCase().replace(/\s+/g, '');
  const matched = ALLOWED_OFFICER_ZONES.find(
    (z) => z.toLowerCase().replace(/\s+/g, '') === norm
  );
  return matched || '';
}

function populateProfileForm() {
  const p = attState.profile;
  if (attEls.profCode) attEls.profCode.value = p.personnelCode || '';
  if (attEls.profName) attEls.profName.value = p.fullName || '';
  if (attEls.profRank) attEls.profRank.value = p.designation || '';
  if (attEls.profPost) {
    const targetZone = resolveOfficerZoneOption(p.dutyPost);
    if (attEls.profPost.tagName === 'SELECT') {
      const hasOption = Array.from(attEls.profPost.options).some(
        (opt) => opt.value === targetZone
      );
      attEls.profPost.value = hasOption ? targetZone : '';
    } else {
      attEls.profPost.value = p.dutyPost || targetZone;
    }
  }
  if (attEls.profUnit) attEls.profUnit.value = 'Cumilla';
  if (attEls.profPhone) attEls.profPhone.value = p.phone || '';
  if (attEls.profPin) attEls.profPin.value = '';
}

export async function changeOfficerPin(newPinRaw, confirmPinRaw) {
  hideAttBanner();
  if (!isOfficerLoggedIn()) {
    return { ok: false, message: 'Please log in first.' };
  }
  const newPin = String(newPinRaw || '').trim();
  const confirmPin = String(confirmPinRaw || '').trim();
  if (!/^\d+$/.test(newPin) || newPin.length < 4) {
    return { ok: false, message: 'PIN must be at least 4 numeric digits (0–9 only).' };
  }
  if (newPin !== confirmPin) {
    return { ok: false, message: 'PIN entries do not match. Please enter the same digits twice.' };
  }
  const p = attState.profile || {};
  const code = String(p.personnelCode || attState.activeUser?.personnelCode || '').trim();
  if (!code) {
    return { ok: false, message: 'Clock Number not found for this session.' };
  }
  const userKey = normalizeUserKey(code);
  const pinHash = await hashPasscode(userKey, newPin);
  upsertLocalUserDirectoryEntry(
    { ...p, personnelCode: code, role: attState.activeUser?.role || 'officer' },
    { loginCode: newPin, pinHash }
  );
  const existingId = String(attState.activeUser?.userId || p.id || sanitizeKey(code)).trim();
  const resolvedZone = resolveOfficerZoneOption(p.dutyPost);
  const savedCloud = await saveUserProfileToFirestore({
    id: existingId,
    personnelCode: code,
    fullName: String(p.fullName || attState.activeUser?.fullName || code).trim().slice(0, 150),
    designation: String(p.designation || 'Patrol Officer').trim().slice(0, 100),
    dutyPost: String(resolvedZone || '').trim().slice(0, 100),
    branchUnit: 'Cumilla',
    phone: String(p.phone || '').trim().slice(0, 50),
    loginCode: newPin.slice(0, 50),
    pinHash: String(pinHash || '').slice(0, 128),
    role: attState.activeUser?.role || 'officer'
  });
  window.g4sRecordMasterlog?.({
    category: 'attendance',
    module: 'Officer Profile',
    action: 'Change Officer PIN',
    status: savedCloud ? 'success' : 'warning',
    actor: `${p.fullName || code} (#${code})`,
    actorRole: attState.activeUser?.role || 'officer',
    target: code,
    details: `Officer numeric PIN updated${savedCloud ? '' : ' [local pending sync]'}.`,
    meta: { clockNumber: code }
  });
  if (savedCloud) {
    try {
      window.dispatchEvent(new CustomEvent('g4s:officer-profile-synced', { detail: { profile: { ...attState.profile } } }));
    } catch (_) {
      // Ignore dispatch error
    }
    showAttBanner('PIN updated and synced to server.');
    return { ok: true, message: 'PIN updated and synced to server.' };
  }
  showAttBanner('Could not sync PIN to server right now. Please check your connection and try again.', true);
  return { ok: false, message: 'Could not sync PIN to server right now. Please check your connection and try again.' };
}

let officerProfileUnsubscribe = null;
let officerProfileUnsubId = '';

function stopOfficerProfileRealtimeSync() {
  if (typeof officerProfileUnsubscribe === 'function') {
    try {
      officerProfileUnsubscribe();
    } catch (_) {
      // Ignore cleanup error
    }
  }
  officerProfileUnsubscribe = null;
  officerProfileUnsubId = '';
}

function applySyncedOfficerCloudProfile(cloudProf) {
  if (!cloudProf || (!cloudProf.personnelCode && !cloudProf.id)) return null;
  applyAuthenticatedUserToState(cloudProf, { silent: true });
  upsertLocalUserDirectoryEntry(
    { ...attState.profile, role: normalizeAttRole(cloudProf.role) },
    {
      ...(cloudProf.loginCode ? { loginCode: cloudProf.loginCode } : {}),
      ...(cloudProf.pinHash ? { pinHash: cloudProf.pinHash } : {})
    }
  );
  saveLocalStore();
  const modalEl = document.getElementById('tools-profile-modal');
  const isEditingModal = Boolean(modalEl && !modalEl.classList.contains('hidden'));
  if (!isEditingModal) {
    populateProfileForm();
  }
  renderProfileHeader();
  renderDutyActionPanel();
  try {
    window.dispatchEvent(new CustomEvent('g4s:officer-profile-synced', { detail: { profile: { ...attState.profile } } }));
  } catch (_) {
    // Ignore dispatch error
  }
  return {
    id: attState.profile.id,
    personnelCode: attState.profile.personnelCode,
    fullName: attState.profile.fullName,
    designation: attState.profile.designation,
    dutyPost: attState.profile.dutyPost,
    branchUnit: attState.profile.branchUnit,
    phone: attState.profile.phone
  };
}

function startOfficerProfileRealtimeSync() {
  if (!isOfficerLoggedIn()) {
    stopOfficerProfileRealtimeSync();
    return;
  }
  const code = String(attState.activeUser?.personnelCode || attState.profile?.personnelCode || '').trim();
  const targetDocId = String(attState.activeUser?.userId || attState.profile?.id || sanitizeKey(code)).trim();
  if (!targetDocId) return;
  if (officerProfileUnsubscribe && officerProfileUnsubId === targetDocId) return;

  stopOfficerProfileRealtimeSync();
  officerProfileUnsubId = targetDocId;
  officerProfileUnsubscribe = subscribeToUserProfileInFirestore(targetDocId, (cloudProf) => {
    if (!isOfficerLoggedIn()) {
      stopOfficerProfileRealtimeSync();
      return;
    }
    if (cloudProf && (cloudProf.personnelCode || cloudProf.id)) {
      applySyncedOfficerCloudProfile(cloudProf);
    }
  });
}

export async function syncOfficerProfileFromFirestore() {
  if (!isOfficerLoggedIn()) return null;
  const code = String(attState.activeUser?.personnelCode || attState.profile?.personnelCode || '').trim();
  const preferredId = String(attState.activeUser?.userId || attState.profile?.id || '').trim();
  const normKey = normalizeUserKey(code);
  const candidates = Array.from(new Set([preferredId, code, normKey].filter(Boolean)));
  let cloudProf = null;
  for (const key of candidates) {
    try {
      const found = await getUserProfileFromFirestore(key);
      if (found && (found.personnelCode || found.id)) {
        cloudProf = found;
        break;
      }
    } catch (_) {
      // Try next candidate
    }
  }
  startOfficerProfileRealtimeSync();
  if (cloudProf) {
    const synced = applySyncedOfficerCloudProfile(cloudProf);
    if (synced) return synced;
  }
  return refreshOfficerProfileView();
}

export function refreshOfficerProfileView({ skipPopulateIfModalOpen = true } = {}) {
  if (!isOfficerLoggedIn()) return null;
  const modalEl = document.getElementById('tools-profile-modal');
  const isEditingModal = Boolean(modalEl && !modalEl.classList.contains('hidden'));
  if (!skipPopulateIfModalOpen || !isEditingModal) {
    populateProfileForm();
  }
  renderProfileHeader();
  const p = attState.profile || {};
  return {
    personnelCode: p.personnelCode || attState.activeUser?.personnelCode || '',
    fullName: p.fullName || attState.activeUser?.fullName || '',
    designation: p.designation || attState.activeUser?.designation || 'Patrol Officer',
    dutyPost: p.dutyPost || attState.activeUser?.dutyPost || '',
    branchUnit: p.branchUnit || attState.activeUser?.branchUnit || 'Cumilla Branch',
    phone: p.phone || attState.activeUser?.phone || ''
  };
}

function renderDutyActionPanel() {
  const openShift = getOpenActiveShift();
  const isStopMode = Boolean(openShift);

  if (attEls.dutyActionBtn) {
    attEls.dutyActionBtn.classList.toggle('is-stop', isStopMode);
    attEls.dutyActionBtn.classList.toggle('is-start', !isStopMode);
    attEls.dutyActionBtn.disabled = attState.isBusy;
  }

  if (attEls.dutyActionLabel && !attState.isBusy) {
    attEls.dutyActionLabel.textContent = t(isStopMode ? 'att.menu.stopDuty' : 'att.menu.startDuty');
  }

  if (attEls.dutyNoteLabel) {
    attEls.dutyNoteLabel.textContent = t(
      isStopMode ? 'att.duty.stopNoteLbl' : 'att.duty.startNoteLbl'
    );
  }

  if (attEls.dutyNoteInput) {
    attEls.dutyNoteInput.placeholder = t(isStopMode ? 'att.ph.checkoutNote' : 'att.ph.note');
    attEls.dutyNoteInput.disabled = attState.isBusy;
  }

  if (attEls.dutyShiftSummary) {
    attEls.dutyShiftSummary.classList.remove('is-warning', 'is-active-shift', 'hidden');
    if (openShift) {
      attEls.dutyShiftSummary.classList.add('is-active-shift');
      const startTimeDisplay =
        openShift.dateKey && openShift.dateKey !== todayKey()
          ? `${formatCompactDate(openShift.dateKey)}, ${openShift.checkInTime}`
          : openShift.checkInTime;
      attEls.dutyShiftSummary.textContent = t('att.duty.activeShiftLine', {
        time: startTimeDisplay,
        post: openShift.dutyPost || attState.profile.dutyPost,
        elapsed: getElapsedString(openShift)
      });
    } else {
      attEls.dutyShiftSummary.textContent = '';
      attEls.dutyShiftSummary.classList.add('hidden');
    }
  }
}

function createLocationPinSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0Z');
  const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  circle.setAttribute('cx', '12');
  circle.setAttribute('cy', '10');
  circle.setAttribute('r', '3');

  svg.append(path, circle);
  return svg;
}

function renderReportAndPdfSheet() {
  const todayStr = todayKey();
  const firstStr = firstOfMonthKey(todayStr);
  const fromLabel = formatDisplayDate(firstStr);
  const toLabel = formatDisplayDate(todayStr);
  const rows = getMonthToDateRows();

  const loggedRows = rows.filter((r) => !r.isEmpty);
  const loggedDayCount = new Set(loggedRows.map((r) => r.dateKey)).size;
  const completedCount = loggedRows.filter((r) => r.isCompleted).length;
  const totalDutyMins = loggedRows.reduce((sum, r) => sum + (r.totalDutyMinutes || 0), 0);
  const missingCount = loggedRows.filter((r) => r.isMissing).length;
  const totalDutyStr = formatDurationMinutes(totalDutyMins);

  if (attEls.repPeriodLabel) {
    attEls.repPeriodLabel.textContent = t('att.user.periodRange', { from: fromLabel, to: toLabel });
  }
  if (attEls.sumDays) attEls.sumDays.textContent = String(loggedDayCount);
  if (attEls.sumCompleted) attEls.sumCompleted.textContent = String(completedCount);
  if (attEls.sumHours) attEls.sumHours.textContent = totalDutyStr;
  if (attEls.sumMissing) attEls.sumMissing.textContent = String(missingCount);

  const buildScreenLocCell = (hasLoc, mapUrl, ariaKey, extraClass, isEmptyRow) => {
    const tdLoc = document.createElement('td');
    tdLoc.className = 'att-loc-cell';
    if (isEmptyRow) {
      return tdLoc;
    }
    if (hasLoc) {
      const link = document.createElement('a');
      link.className = `att-loc-link ${extraClass}`;
      link.href = mapUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const mapLabel = t(ariaKey);
      link.setAttribute('aria-label', mapLabel);
      link.title = mapLabel;
      link.appendChild(createLocationPinSvg());
      tdLoc.appendChild(link);
    } else {
      const span = document.createElement('span');
      span.className = 'att-loc-empty';
      span.textContent = '--';
      tdLoc.appendChild(span);
    }
    return tdLoc;
  };

  if (attEls.screenTableBody) {
    const accessible = getOfficerAccessibleDutyRows();
    const allDutyRows = accessible.rows;
    const limit = Math.max(
      OFFICER_REPORT_INITIAL_ROWS,
      Number(attState.reportVisibleLimit) || OFFICER_REPORT_INITIAL_ROWS
    );
    const visibleDutyRows = allDutyRows.slice(0, limit);
    const remainingCount = Math.max(0, allDutyRows.length - visibleDutyRows.length);

    attEls.screenTableBody.replaceChildren();
    if (!visibleDutyRows.length) {
      const emptyTr = document.createElement('tr');
      emptyTr.className = 'att-empty-row';
      const emptyTd = document.createElement('td');
      emptyTd.colSpan = 8;
      emptyTd.textContent = t('att.rep.emptyRows');
      emptyTr.appendChild(emptyTd);
      attEls.screenTableBody.appendChild(emptyTr);
    }

    visibleDutyRows.forEach((row) => {
      const tr = document.createElement('tr');
      if (row.isEmpty) tr.className = 'att-row-empty';

      const tdSl = document.createElement('td');
      tdSl.className = 'att-col-mono';
      tdSl.textContent = String(row.sl);

      const tdDate = document.createElement('td');
      tdDate.textContent = row.shortDateText;

      const tdIn = document.createElement('td');
      tdIn.className = 'att-col-mono';
      tdIn.textContent = row.inTimeText;

      const tdOut = document.createElement('td');
      tdOut.className = 'att-col-mono';
      tdOut.textContent = row.outTimeText;

      const tdDur = document.createElement('td');
      tdDur.className = 'att-col-mono';
      tdDur.textContent = row.totalDutyText;

      const tdInLoc = buildScreenLocCell(
        row.hasInLocation,
        row.inMapUrl,
        'att.rep.viewStartMapAria',
        'att-loc-link-start',
        row.isEmpty
      );
      const tdOutLoc = buildScreenLocCell(
        row.hasOutLocation,
        row.outMapUrl,
        'att.rep.viewStopMapAria',
        'att-loc-link-stop',
        row.isEmpty
      );

      const tdRem = document.createElement('td');
      if (!row.isEmpty) {
        tdRem.className = `att-remark-${row.remarkKind}`;
      }
      tdRem.textContent = row.remarkText;

      tr.append(tdSl, tdDate, tdIn, tdOut, tdDur, tdInLoc, tdOutLoc, tdRem);
      attEls.screenTableBody.appendChild(tr);

      const inPhotoUrl = !row.isEmpty && row.raw && row.raw.checkInPhotoUrl;
      const outPhotoUrl = !row.isEmpty && row.raw && row.raw.checkOutPhotoUrl;
      if (inPhotoUrl || outPhotoUrl) {
        const subTr = document.createElement('tr');
        subTr.className = 'att-photo-subrow';
        const subTd = document.createElement('td');
        subTd.colSpan = 8;
        const wrap = document.createElement('div');
        wrap.className = 'att-photo-subrow-wrap';

        if (inPhotoUrl) {
          const item = document.createElement('div');
          item.className = 'att-photo-subrow-item';
          const btn = buildOfficerPhotoThumbBtn(
            inPhotoUrl,
            'Check-In Photo',
            `${row.dateText || ''} ${row.inTimeText || ''}`.trim()
          );
          if (btn) {
            const tag = document.createElement('span');
            tag.className = 'att-subrow-tag is-in';
            tag.textContent = 'IN';
            item.append(btn, tag);
            wrap.appendChild(item);
          }
        }

        if (outPhotoUrl) {
          const item = document.createElement('div');
          item.className = 'att-photo-subrow-item';
          const btn = buildOfficerPhotoThumbBtn(
            outPhotoUrl,
            'Check-Out Photo',
            `${row.dateText || ''} ${row.outTimeText || ''}`.trim()
          );
          if (btn) {
            const tag = document.createElement('span');
            tag.className = 'att-subrow-tag is-out';
            tag.textContent = 'OUT';
            item.append(btn, tag);
            wrap.appendChild(item);
          }
        }

        subTd.appendChild(wrap);
        subTr.appendChild(subTd);
        attEls.screenTableBody.appendChild(subTr);
      }
    });

    if (attEls.repMoreWrap) {
      const showFooter = allDutyRows.length > OFFICER_REPORT_INITIAL_ROWS || accessible.canIncludePrevMonth;
      attEls.repMoreWrap.classList.toggle('hidden', !showFooter || allDutyRows.length === 0);

      if (attEls.repLoadMoreBtn) {
        attEls.repLoadMoreBtn.classList.toggle('hidden', remainingCount <= 0);
        if (remainingCount > 0) {
          const step = Math.min(OFFICER_REPORT_LOAD_STEP, remainingCount);
          attEls.repLoadMoreBtn.textContent = t('att.rep.loadMoreCount', {
            step,
            left: remainingCount
          });
        }
      }

      if (attEls.repMoreMeta) {
        const parts = [];
        if (allDutyRows.length > 0) {
          parts.push(
            t('att.rep.showingCount', {
              shown: visibleDutyRows.length,
              total: allDutyRows.length
            })
          );
        }
        if (accessible.canIncludePrevMonth) {
          parts.push(t('att.rep.prevMonthHint'));
        }
        attEls.repMoreMeta.textContent = parts.join(' · ');
      }
    }
  }

  // Sync printable A4 PDF Sheet (User details + G4S Logo at top-right corner)
  const p = attState.profile;
  if (attEls.pdfPeriod) {
    attEls.pdfPeriod.textContent = t('att.pdf.periodLine', { from: fromLabel, to: toLabel });
  }
  if (attEls.pdfUserName) attEls.pdfUserName.textContent = p.fullName || '--';
  if (attEls.pdfUserCode) attEls.pdfUserCode.textContent = p.personnelCode || '--';
  if (attEls.pdfUserRank) attEls.pdfUserRank.textContent = p.designation || '--';
  const pdfZoneVal = String(p.dutyPost || '').trim();
  if (attEls.pdfUserPostRow) attEls.pdfUserPostRow.classList.toggle('hidden', !pdfZoneVal);
  if (attEls.pdfUserPost) attEls.pdfUserPost.textContent = pdfZoneVal || '--';
  if (attEls.pdfUserBranch) attEls.pdfUserBranch.textContent = String(p.branchUnit || 'Cumilla').trim().replace(/\s+Branch$/i, '') || 'Cumilla';
  if (attEls.pdfUserPhone) attEls.pdfUserPhone.textContent = p.phone || '--';

  if (attEls.pdfSumDays) attEls.pdfSumDays.textContent = String(loggedDayCount);
  if (attEls.pdfSumCompleted) attEls.pdfSumCompleted.textContent = String(completedCount);
  if (attEls.pdfSumHours) attEls.pdfSumHours.textContent = totalDutyStr;
  if (attEls.pdfSumMissing) attEls.pdfSumMissing.textContent = String(missingCount);

  if (attEls.pdfGeneratedAt) {
    const genStr = `${formatDisplayDate(todayStr)} ${formatTimeFromDate(new Date())}`;
    attEls.pdfGeneratedAt.textContent = t('att.pdf.generatedPrefix', { date: genStr });
  }

  const buildPdfLocCell = (hasLoc, lat, lng, mapUrl, isEmptyRow) => {
    const tdLoc = document.createElement('td');
    tdLoc.className = 'att-pdf-mono';
    if (isEmptyRow) {
      return tdLoc;
    }
    if (hasLoc) {
      const link = document.createElement('a');
      link.className = 'att-pdf-loc-link';
      link.href = mapUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      tdLoc.appendChild(link);
    } else {
      tdLoc.textContent = '--';
    }
    return tdLoc;
  };

  if (attEls.pdfTableBody) {
    attEls.pdfTableBody.replaceChildren();
    rows.forEach((row) => {
      const tr = document.createElement('tr');
      if (row.isEmpty) tr.className = 'att-row-empty';

      const tdSl = document.createElement('td');
      tdSl.className = 'att-pdf-mono';
      tdSl.textContent = String(row.sl);

      const tdDate = document.createElement('td');
      tdDate.textContent = row.dateText;

      const tdIn = document.createElement('td');
      tdIn.className = 'att-pdf-mono';
      tdIn.textContent = row.inTimeText;

      const tdOut = document.createElement('td');
      tdOut.className = 'att-pdf-mono';
      tdOut.textContent = row.outTimeText;

      const tdDur = document.createElement('td');
      tdDur.className = 'att-pdf-mono';
      tdDur.textContent = row.totalDutyText;

      const tdInLoc = buildPdfLocCell(row.hasInLocation, row.inLat, row.inLng, row.inMapUrl, row.isEmpty);
      const tdOutLoc = buildPdfLocCell(row.hasOutLocation, row.outLat, row.outLng, row.outMapUrl, row.isEmpty);

      const tdPic = document.createElement('td');
      tdPic.className = 'att-pic-col';
      if (!row.isEmpty) {
        const pair = document.createElement('div');
        pair.className = 'att-pic-pair';
        const inBtn = buildOfficerPhotoThumbBtn(
          row.raw && row.raw.checkInPhotoUrl,
          'Check-In Photo',
          `${row.dateText || ''} ${row.inTimeText || ''}`.trim(),
          { eager: true, badgeLabel: 'In' }
        );
        const outBtn = buildOfficerPhotoThumbBtn(
          row.raw && row.raw.checkOutPhotoUrl,
          'Check-Out Photo',
          `${row.dateText || ''} ${row.outTimeText || ''}`.trim(),
          { eager: true, badgeLabel: 'Out' }
        );
        if (inBtn) pair.appendChild(inBtn);
        if (outBtn) pair.appendChild(outBtn);
        if (pair.childNodes.length > 0) {
          tdPic.appendChild(pair);
        } else {
          tdPic.textContent = '--';
        }
      }

      const tdRem = document.createElement('td');
      if (!row.isEmpty) {
        tdRem.className = `att-pdf-${row.remarkKind}`;
      }
      tdRem.textContent = row.remarkText;

      tr.append(tdSl, tdDate, tdIn, tdOut, tdDur, tdInLoc, tdOutLoc, tdPic, tdRem);
      attEls.pdfTableBody.appendChild(tr);
    });
  }
}

function renderAllViews() {
  if (!attState.initialized) return;
  renderUserAuthGate();
  renderProfileHeader();
  renderDutyActionPanel();
  renderReportAndPdfSheet();
  updateLiveClocks();
}

function tryDirectoryLookupByClock(clockStr) {
  const clean = String(clockStr || '').trim();
  const portalState = attState.portalRef && attState.portalRef.state;
  if (!clean || !portalState || !(portalState.directoryByClock instanceof Map)) return null;
  return portalState.directoryByClock.get(clean) || null;
}

function getPositionPromise(options) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation || typeof navigator.geolocation.getCurrentPosition !== 'function') {
      reject({ code: 2, message: 'Geolocation not supported' });
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

function isRunningInsideAndroidApk() {
  if (typeof window.AndroidAppBridge !== 'undefined' || typeof window.AndroidBlobBridge !== 'undefined') {
    return true;
  }
  return /G4SCumillaApp\//i.test(String(navigator.userAgent || ''));
}

function hasNativeLocationBridge() {
  return Boolean(
    window.AndroidAppBridge &&
      typeof window.AndroidAppBridge.getCurrentLocation === 'function'
  );
}

function getAndroidNativeLocation() {
  return new Promise((resolve) => {
    if (!hasNativeLocationBridge()) {
      resolve(null);
      return;
    }

    let settled = false;
    const prevCallback = window.__onAndroidLocationResult;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (window.__onAndroidLocationResult === onResult) {
        window.__onAndroidLocationResult = prevCallback;
      }
      resolve({ lat: null, lng: null, accuracy: null, denied: false, providerDisabled: false });
    }, 25000);

    function onResult(payload) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (window.__onAndroidLocationResult === onResult) {
        window.__onAndroidLocationResult = prevCallback;
      }

      if (payload && payload.ok && typeof payload.lat === 'number' && typeof payload.lng === 'number') {
        resolve({
          lat: Number(payload.lat.toFixed(6)),
          lng: Number(payload.lng.toFixed(6)),
          accuracy: typeof payload.accuracy === 'number' ? Math.round(payload.accuracy) : null,
          denied: false,
          canAskAgain: true,
          providerDisabled: false
        });
        return;
      }

      resolve({
        lat: null,
        lng: null,
        accuracy: null,
        denied: Boolean(payload && payload.denied),
        canAskAgain: payload && typeof payload.canAskAgain === 'boolean' ? payload.canAskAgain : true,
        providerDisabled: Boolean(payload && payload.providerDisabled)
      });
    }

    window.__onAndroidLocationResult = onResult;

    try {
      window.AndroidAppBridge.getCurrentLocation();
    } catch (_) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (window.__onAndroidLocationResult === onResult) {
          window.__onAndroidLocationResult = prevCallback;
        }
        resolve(null);
      }
    }
  });
}

function handleLocationCaptureFailure(loc) {
  if (!loc) return false;

  if (loc.providerDisabled) {
    const canOpenLocSettings = Boolean(
      window.AndroidAppBridge && typeof window.AndroidAppBridge.openLocationSettings === 'function'
    );
    showAttBanner(
      t('att.err.locationDisabled'),
      true,
      canOpenLocSettings
        ? {
            label: t('att.err.openLocationBtn'),
            onClick: () => window.AndroidAppBridge.openLocationSettings()
          }
        : null
    );
    return true;
  }

  if (loc.denied) {
    const canOpenAppSettings = Boolean(
      window.AndroidAppBridge && typeof window.AndroidAppBridge.openAppSettings === 'function'
    );
    if (loc.canAskAgain === false && canOpenAppSettings) {
      showAttBanner(t('att.err.locationDeniedSettings'), true, {
        label: t('att.err.openSettingsBtn'),
        onClick: () => window.AndroidAppBridge.openAppSettings()
      });
    } else if (isRunningInsideAndroidApk() && !hasNativeLocationBridge()) {
      showAttBanner(t('att.err.locationDeniedApkUpdate'), true);
    } else {
      showAttBanner(t('att.err.locationDenied'), true);
    }
    return true;
  }

  return false;
}

async function capturePhoneLocation() {
  if (hasNativeLocationBridge()) {
    const nativeLoc = await getAndroidNativeLocation();
    if (nativeLoc) return nativeLoc;
  }

  if (!navigator.geolocation) {
    return { lat: null, lng: null, accuracy: null, denied: false, canAskAgain: true, providerDisabled: false };
  }
  try {
    const pos = await getPositionPromise({
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 15000
    });
    return {
      lat: Number(pos.coords.latitude.toFixed(6)),
      lng: Number(pos.coords.longitude.toFixed(6)),
      accuracy: Math.round(pos.coords.accuracy || 0),
      denied: false,
      canAskAgain: true,
      providerDisabled: false
    };
  } catch (err) {
    if (err && err.code === 1) {
      return { lat: null, lng: null, accuracy: null, denied: true, canAskAgain: true, providerDisabled: false };
    }
    try {
      const pos = await getPositionPromise({
        enableHighAccuracy: false,
        timeout: 6000,
        maximumAge: 60000
      });
      return {
        lat: Number(pos.coords.latitude.toFixed(6)),
        lng: Number(pos.coords.longitude.toFixed(6)),
        accuracy: Math.round(pos.coords.accuracy || 0),
        denied: false,
        canAskAgain: true,
        providerDisabled: false
      };
    } catch (fallbackErr) {
      return {
        lat: null,
        lng: null,
        accuracy: null,
        denied: Boolean(fallbackErr && fallbackErr.code === 1),
        canAskAgain: true,
        providerDisabled: false
      };
    }
  }
}

function renderDutyConfirmModalContent() {
  const pending = attState.pendingConfirmation;
  if (!pending || !attEls.confirmModal) return;

  const isStop = pending.mode === 'stop';
  const p = attState.profile;
  const now = new Date();
  const displayDateKey = isStop && pending.dateKey ? pending.dateKey : dateKeyFromDate(now);

  if (attEls.confirmCard) {
    attEls.confirmCard.classList.toggle('is-stop', isStop);
    attEls.confirmCard.classList.toggle('is-start', !isStop);
  }
  if (attEls.confirmTitle) {
    attEls.confirmTitle.textContent = t(isStop ? 'att.confirm.stopTitle' : 'att.confirm.startTitle');
  }
  if (attEls.confirmSub) {
    attEls.confirmSub.textContent = t(isStop ? 'att.confirm.stopSub' : 'att.confirm.startSub');
  }
  if (attEls.confirmOfficer) {
    attEls.confirmOfficer.textContent = `${p.fullName || DEFAULT_USER_PROFILE.fullName} (CL# ${p.personnelCode || DEFAULT_USER_PROFILE.personnelCode})`;
  }
  const confirmZoneVal = String(pending.post || p.dutyPost || '').trim();
  if (attEls.confirmZoneRow) attEls.confirmZoneRow.classList.toggle('hidden', !confirmZoneVal);
  if (attEls.confirmZone) {
    attEls.confirmZone.textContent = confirmZoneVal || '--';
  }
  if (attEls.confirmDate) {
    attEls.confirmDate.textContent = formatDisplayDate(displayDateKey);
  }
  if (attEls.confirmTimeLbl) {
    attEls.confirmTimeLbl.textContent = t(isStop ? 'att.confirm.lblStopTime' : 'att.confirm.lblTime');
  }
  if (attEls.confirmTime) {
    attEls.confirmTime.textContent = formatClockWithSeconds(now);
  }
  if (attEls.confirmRemarkRow && attEls.confirmRemark) {
    const hasRemark = Boolean(pending.note);
    attEls.confirmRemarkRow.classList.toggle('hidden', !hasRemark);
    attEls.confirmRemark.textContent = pending.note || '';
  }
  if (attEls.confirmSubmitBtn) {
    attEls.confirmSubmitBtn.classList.toggle('is-stop', isStop);
    attEls.confirmSubmitBtn.classList.toggle('is-start', !isStop);
    syncConfirmSubmitEnabled();
  }
  if (attEls.confirmSubmitLabel) {
    attEls.confirmSubmitLabel.textContent = t(isStop ? 'att.confirm.stopBtn' : 'att.confirm.startBtn');
  }
}

let dutyCamStream = null;
let dutyCapturedPhotoBase64 = '';
let dutyAutoCaptureTimer = null;
let preservedRetryPhoto = null;

const attImageDataUrlCache = new Map();
let attLogoDataUrlPromise = null;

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

function buildOfficerPhotoThumbBtn(rawUrl, title, subtitle, options = {}) {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl) return null;
  const { eager = false, badgeLabel = '' } = options || {};
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ata-photo-thumb-btn';
  btn.title = `${title} (click to enlarge)`;
  const img = document.createElement('img');
  img.className = 'att-photo-thumb';
  img.dataset.rawUrl = cleanUrl;
  img.dataset.fallbackLabel = badgeLabel || 'Photo';
  img.src = getDriveImageUrl(cleanUrl, eager ? 240 : 160);
  img.alt = title;
  img.loading = eager ? 'eager' : 'lazy';
  img.decoding = eager ? 'sync' : 'async';
  img.onerror = () => {
    btn.replaceChildren();
    btn.classList.add('ata-photo-link');
    btn.textContent = badgeLabel || 'Photo';
  };
  btn.appendChild(img);
  if (badgeLabel === 'In' || badgeLabel === 'Out') {
    const tag = document.createElement('span');
    tag.className = `ata-photo-tag ${badgeLabel === 'In' ? 'is-in' : 'is-out'}`;
    tag.textContent = badgeLabel;
    btn.appendChild(tag);
  }
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    openAttendancePhotoViewer(cleanUrl, title, subtitle);
  });
  return btn;
}

function syncConfirmSubmitEnabled() {
  if (!attEls.confirmSubmitBtn) return;
  attEls.confirmSubmitBtn.disabled = attState.isBusy || !dutyCapturedPhotoBase64;
}

export function openAttendancePhotoViewer(url, title = 'Attendance Photo', subtitle = 'View-only') {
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

function toggleAttendancePhotoFullscreen() {
  const modal = document.getElementById('att-photo-viewer-modal');
  const fsBtn = document.getElementById('att-photo-viewer-fullscreen-btn');
  if (!modal) return;
  const active = modal.classList.toggle('is-fullscreen');
  if (fsBtn) fsBtn.textContent = active ? 'Exit Full Screen' : 'Full Screen';
}

function closeAttendancePhotoViewer() {
  const modal = document.getElementById('att-photo-viewer-modal');
  const img = document.getElementById('att-photo-viewer-img');
  const fsBtn = document.getElementById('att-photo-viewer-fullscreen-btn');
  if (modal) modal.classList.remove('is-fullscreen', 'hidden');
  if (modal) modal.classList.add('hidden');
  if (fsBtn) fsBtn.textContent = 'Full Screen';
  if (img) img.removeAttribute('src');
}

function stopDutyCamera() {
  if (dutyAutoCaptureTimer) {
    clearTimeout(dutyAutoCaptureTimer);
    dutyAutoCaptureTimer = null;
  }
  if (dutyCamStream) {
    dutyCamStream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch (_) {
        // Ignore stop errors
      }
    });
    dutyCamStream = null;
  }
  if (attEls.camVideo) {
    attEls.camVideo.srcObject = null;
  }
}

function compressVideoOrImageToJpegBase64(sourceEl, maxWidth = 640, quality = 0.68) {
  const srcW = sourceEl.videoWidth || sourceEl.naturalWidth || 0;
  const srcH = sourceEl.videoHeight || sourceEl.naturalHeight || 0;
  if (!srcW || !srcH) return '';
  const scale = srcW > maxWidth ? maxWidth / srcW : 1;
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(sourceEl, 0, 0, targetW, targetH);
  return canvas.toDataURL('image/jpeg', quality);
}

function updateDutyCameraUI(mode, statusText = '') {
  if (attEls.camStatus && statusText) attEls.camStatus.textContent = statusText;
  if (attEls.camPreview) attEls.camPreview.classList.toggle('hidden', mode !== 'captured');
  if (attEls.camPlaceholder) attEls.camPlaceholder.classList.toggle('hidden', mode === 'captured');
  if (attEls.camRetakeBtn) attEls.camRetakeBtn.classList.toggle('hidden', mode !== 'captured');
  if (attEls.camRetryBtn) attEls.camRetryBtn.classList.toggle('hidden', mode !== 'error');
  syncConfirmSubmitEnabled();
}

async function requestSelfieStream() {
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { exact: 'user' },
        width: { ideal: 720 },
        height: { ideal: 960 }
      },
      audio: false
    });
  } catch (err) {
    if (err && (err.name === 'OverconstrainedError' || err.name === 'ConstraintNotSatisfiedError')) {
      return await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'user' },
          width: { ideal: 720 },
          height: { ideal: 960 }
        },
        audio: false
      });
    }
    throw err;
  }
}

async function startDutyCamera() {
  stopDutyCamera();
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    if (attEls.camPlaceholderText) {
      attEls.camPlaceholderText.textContent = 'Selfie camera is unavailable in this browser. Please open in Chrome/Safari with HTTPS.';
    }
    updateDutyCameraUI('error', 'Camera required');
    return;
  }

  updateDutyCameraUI('idle', 'Taking selfie...');
  if (attEls.camPlaceholderText) {
    attEls.camPlaceholderText.textContent = 'Please allow camera permission. Taking selfie automatically...';
  }

  try {
    const stream = await requestSelfieStream();
    if (!attState.pendingConfirmation) {
      stream.getTracks().forEach((tr) => tr.stop());
      return;
    }
    dutyCamStream = stream;
    if (attEls.camVideo) {
      attEls.camVideo.srcObject = stream;
      await attEls.camVideo.play().catch(() => {});
    }

    // Automatically capture immediately once camera exposure settles
    let attempts = 0;
    const trySnap = () => {
      if (!attState.pendingConfirmation || !dutyCamStream) return;
      const vid = attEls.camVideo;
      if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
        const dataUrl = captureDutyCameraFrame();
        if (dataUrl) return;
      }
      attempts += 1;
      if (attempts < 15) {
        dutyAutoCaptureTimer = setTimeout(trySnap, 180);
      } else {
        stopDutyCamera();
        if (attEls.camPlaceholderText) {
          attEls.camPlaceholderText.textContent = 'Could not capture selfie. Please tap Retry.';
        }
        updateDutyCameraUI('error', 'Capture failed');
      }
    };
    dutyAutoCaptureTimer = setTimeout(trySnap, 450);
  } catch (err) {
    const denied = err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
    if (attEls.camPlaceholderText) {
      attEls.camPlaceholderText.textContent = denied
        ? 'Selfie camera permission is required. Allow camera access and tap Retry.'
        : 'Could not open selfie camera. Make sure no other app is using it and tap Retry.';
    }
    updateDutyCameraUI('error', denied ? 'Permission required' : 'Camera unavailable');
  }
}

function captureDutyCameraFrame() {
  if (!attEls.camVideo || !dutyCamStream) return '';
  const dataUrl = compressVideoOrImageToJpegBase64(attEls.camVideo, 640, 0.68);
  if (!dataUrl) return '';
  dutyCapturedPhotoBase64 = dataUrl;
  stopDutyCamera();
  if (attEls.camPreview) attEls.camPreview.src = dataUrl;
  updateDutyCameraUI('captured', 'Selfie ready');
  return dataUrl;
}

function openDutyConfirmModal(pending) {
  if (!attEls.confirmModal) {
    executeDutySubmission(pending);
    return;
  }
  const canRestorePhoto =
    preservedRetryPhoto &&
    preservedRetryPhoto.photoBase64 &&
    preservedRetryPhoto.mode === pending.mode &&
    preservedRetryPhoto.openShiftId === (pending.openShiftId || null) &&
    Date.now() - preservedRetryPhoto.capturedAt < 5 * 60 * 1000;

  if (canRestorePhoto) {
    dutyCapturedPhotoBase64 = preservedRetryPhoto.photoBase64;
    if (attEls.camPreview) attEls.camPreview.src = dutyCapturedPhotoBase64;
    attState.pendingConfirmation = pending;
    renderDutyConfirmModalContent();
    attEls.confirmModal.classList.remove('hidden');
    updateDutyCameraUI('captured', 'Selfie ready');
    return;
  }

  preservedRetryPhoto = null;
  dutyCapturedPhotoBase64 = '';
  if (attEls.camPreview) attEls.camPreview.removeAttribute('src');
  attState.pendingConfirmation = pending;
  renderDutyConfirmModalContent();
  attEls.confirmModal.classList.remove('hidden');
  startDutyCamera();
}

function closeDutyConfirmModal({ restoreFocus = false, clearPreservedPhoto = false } = {}) {
  attState.pendingConfirmation = null;
  stopDutyCamera();
  dutyCapturedPhotoBase64 = '';
  if (clearPreservedPhoto) {
    preservedRetryPhoto = null;
  }
  if (attEls.camPreview) attEls.camPreview.removeAttribute('src');
  if (attEls.confirmModal) {
    attEls.confirmModal.classList.add('hidden');
  }
  if (restoreFocus && attEls.dutyActionBtn) {
    attEls.dutyActionBtn.focus();
  }
}

function handleDutyActionSubmit(event) {
  event.preventDefault();
  if (attState.isBusy) return;
  hideAttBanner();

  if (!isOfficerLoggedIn()) {
    showAttBanner('Please log in with your Clock Number and numeric PIN first.', true);
    renderUserAuthGate();
    if (attEls.gateClock) attEls.gateClock.focus();
    return;
  }

  autoCloseExpiredShifts({ silent: false });

  const openShift = getOpenActiveShift();
  const note = (attEls.dutyNoteInput?.value || '').trim();
  const p = attState.profile;
  const post = String((openShift && openShift.dutyPost) || p.dutyPost || '').trim();

  if (!p.personnelCode || !p.fullName || p.personnelCode.trim().length < 2 || p.fullName.trim().length < 2) {
    populateProfileForm();
    if (window.location.hash !== '#tools-profile') {
      window.location.hash = '#tools-profile';
    }
    setTimeout(() => {
      try {
        window.dispatchEvent(new CustomEvent('g4s:open-profile-edit'));
      } catch (_) {
        // Ignore dispatch errors
      }
    }, 30);
    showAttBanner(t('att.err.profileFields'), true);
    if (attEls.profName) attEls.profName.focus();
    return;
  }

  if (!openShift && post.length < 2) {
    showAttBanner(t('att.err.postRequired'), true);
    return;
  }

  openDutyConfirmModal({
    mode: openShift ? 'stop' : 'start',
    openShiftId: openShift ? openShift.id : null,
    dateKey: openShift ? openShift.dateKey : todayKey(),
    post,
    note
  });
}

async function executeDutySubmission(pending) {
  if (!pending || attState.isBusy) return;
  hideAttBanner();

  autoCloseExpiredShifts({ silent: false });

  const openShift = getOpenActiveShift();
  const note = String(pending.note || '').trim();
  const p = attState.profile;
  const url = getAttScriptUrl();

  if (pending.mode === 'stop') {
    if (!openShift || (pending.openShiftId && openShift.id !== pending.openShiftId)) {
      renderAllViews();
      return;
    }

    setBusy(true);
    if (attEls.dutyActionLabel) {
      attEls.dutyActionLabel.textContent = t('att.rep.capturingLoc');
    }

    try {
      const loc = await capturePhoneLocation();
      if (handleLocationCaptureFailure(loc)) {
        if (pending.photoBase64) {
          preservedRetryPhoto = {
            mode: pending.mode,
            openShiftId: pending.openShiftId || null,
            photoBase64: pending.photoBase64,
            capturedAt: Date.now()
          };
        }
        return;
      }
      preservedRetryPhoto = null;

      const now = new Date();
      const outTime = formatTimeFromDate(now);
      const nowIso = now.toISOString();
      const hasCoords = loc.lat !== null && loc.lng !== null;

      let finalOutTime = outTime;
      let finalOutPhotoUrl = '';
      if (url && attState.portalRef?.callAppsScript) {
        const resp = await attState.portalRef.callAppsScript(url, {
          action: 'checkOut',
          attendanceId: openShift.id,
          note,
          lat: loc.lat,
          lng: loc.lng,
          ...(pending.photoBase64 ? { photoBase64: pending.photoBase64 } : {})
        });
        if (!resp || resp.ok !== true) {
          throw new Error((resp && resp.message) || 'Stop Duty failed.');
        }
        finalOutTime = resp.checkOutTime || finalOutTime;
        finalOutPhotoUrl = resp.checkOutPhotoUrl || '';
      }

      const updatedRec = {
        ...openShift,
        status: 'CHECKED_OUT',
        checkOutTime: finalOutTime,
        checkOutMs: now.getTime(),
        checkOutLat: loc.lat,
        checkOutLng: loc.lng,
        checkOutPhotoUrl: finalOutPhotoUrl || openShift.checkOutPhotoUrl || '',
        checkOutNote: note || openShift.checkOutNote,
        updatedAt: nowIso
      };

      attState.attendance = attState.attendance.map((rec) =>
        rec.id === openShift.id ? updatedRec : rec
      );
      saveLocalStore();

      const mins = computeDutyMinutes(updatedRec);
      window.g4sRecordMasterlog?.({
        category: 'attendance',
        module: 'Officer Attendance',
        action: 'Stop Duty (Check-Out)',
        status: 'success',
        actor: `${p.fullName} (#${p.personnelCode})`,
        actorRole: 'officer',
        target: `${p.personnelCode} · ${openShift.dutyPost || p.dutyPost || ''}`.trim(),
        details: `Stopped duty at ${finalOutTime} (Duration: ${mins !== null ? formatDurationMinutes(mins) : '--'}${hasCoords ? `, GPS ${loc.lat.toFixed(4)},${loc.lng.toFixed(4)}` : ''}).`,
        meta: {
          clockNumber: p.personnelCode,
          zone: openShift.dutyPost || p.dutyPost || '',
          note: note || ''
        }
      });
      if (attEls.dutyNoteInput) attEls.dutyNoteInput.value = '';
      showAttBanner(
        t(hasCoords ? 'att.msg.stopped' : 'att.msg.stoppedNoGps', {
          time: finalOutTime,
          total: mins !== null ? formatDurationMinutes(mins) : '--'
        })
      );
      renderAllViews();
    } catch (err) {
      const msg = String((err && err.message) || 'Could not stop duty.');
      window.g4sRecordMasterlog?.({
        category: 'attendance',
        module: 'Officer Attendance',
        action: 'Stop Duty Failed',
        status: 'error',
        actor: `${p.fullName} (#${p.personnelCode})`,
        actorRole: 'officer',
        target: p.personnelCode,
        details: msg,
        meta: { clockNumber: p.personnelCode }
      });
      const synced = await syncAttendanceFromSheet({ silent: true });
      if (synced && !getOpenActiveShift()) {
        if (attEls.dutyNoteInput) attEls.dutyNoteInput.value = '';
        showAttBanner('Your previous duty is no longer active. You can start a new duty now.', false);
      } else {
        showAttBanner(msg, true);
      }
    } finally {
      setBusy(false);
      renderDutyActionPanel();
    }
    return;
  }

  if (openShift) {
    renderAllViews();
    return;
  }

  const post = String(pending.post || p.dutyPost || '').trim();
  if (post.length < 2) {
    showAttBanner(t('att.err.postRequired'), true);
    return;
  }

  setBusy(true);
  if (attEls.dutyActionLabel) {
    attEls.dutyActionLabel.textContent = t('att.rep.capturingLoc');
  }

  try {
    const loc = await capturePhoneLocation();
    if (handleLocationCaptureFailure(loc)) {
      if (pending.photoBase64) {
        preservedRetryPhoto = {
          mode: pending.mode,
          openShiftId: pending.openShiftId || null,
          photoBase64: pending.photoBase64,
          capturedAt: Date.now()
        };
      }
      return;
    }
    preservedRetryPhoto = null;

    // Duty date is always anchored to the Start Date (dKey), even if stopped the next day
    const now = new Date();
    const dKey = dateKeyFromDate(now);
    const inTime = formatTimeFromDate(now);
    const nowIso = now.toISOString();

    let record = {
      id: `ATT_${sanitizeKey(p.personnelCode)}_${dKey.replace(/-/g, '')}_${now.getTime()}`,
      personnelId: p.id || sanitizeKey(p.personnelCode),
      personnelCode: p.personnelCode,
      personnelName: p.fullName,
      designation: p.designation || 'Patrol Officer',
      dutyPost: post,
      dateKey: dKey,
      monthKey: monthKeyFromDate(dKey),
      status: 'CHECKED_IN',
      checkInTime: inTime,
      checkOutTime: '',
      checkInMs: now.getTime(),
      checkOutMs: null,
      checkInLat: loc.lat,
      checkInLng: loc.lng,
      checkOutLat: null,
      checkOutLng: null,
      checkInNote: note,
      checkOutNote: '',
      checkInPhotoUrl: '',
      checkOutPhotoUrl: '',
      createdAt: nowIso,
      updatedAt: nowIso
    };

    if (url && attState.portalRef?.callAppsScript) {
      const resp = await attState.portalRef.callAppsScript(url, {
        action: 'checkIn',
        attendanceId: record.id,
        personnelId: record.personnelId,
        personnelCode: record.personnelCode,
        personnelName: record.personnelName,
        dutyPost: post,
        note,
        dateKey: dKey,
        lat: loc.lat,
        lng: loc.lng,
        ...(pending.photoBase64 ? { photoBase64: pending.photoBase64 } : {})
      });
      if (!resp || resp.ok !== true || !resp.record) {
        throw new Error((resp && resp.message) || 'Start Duty failed.');
      }
      record = {
        ...record,
        ...resp.record,
        checkInMs: now.getTime(),
        checkInLat: resp.record.checkInLat ?? loc.lat,
        checkInLng: resp.record.checkInLng ?? loc.lng,
        checkInPhotoUrl: resp.record.checkInPhotoUrl || ''
      };
    }

    attState.attendance.push(record);
    saveLocalStore();

    window.g4sRecordMasterlog?.({
      category: 'attendance',
      module: 'Officer Attendance',
      action: 'Start Duty (Check-In)',
      status: 'success',
      actor: `${p.fullName} (#${p.personnelCode})`,
      actorRole: 'officer',
      target: `${p.personnelCode} · ${post}`,
      details: `Started duty at ${record.checkInTime} on ${dKey} at ${post}${loc.lat !== null ? ` (GPS ${loc.lat.toFixed(4)},${loc.lng.toFixed(4)})` : ''}.`,
      meta: {
        clockNumber: p.personnelCode,
        zone: post,
        note: note || ''
      }
    });

    if (attEls.dutyNoteInput) attEls.dutyNoteInput.value = '';
    // Keep Active Duty notice in one single place (#att-duty-shift-summary) instead of duplicating in #att-banner
    hideAttBanner();
    renderAllViews();
  } catch (err) {
    const msg = String((err && err.message) || 'Could not start duty.');
    window.g4sRecordMasterlog?.({
      category: 'attendance',
      module: 'Officer Attendance',
      action: 'Start Duty Failed',
      status: 'error',
      actor: `${p.fullName} (#${p.personnelCode})`,
      actorRole: 'officer',
      target: `${p.personnelCode} · ${post}`,
      details: msg,
      meta: { clockNumber: p.personnelCode, zone: post }
    });
    const synced = await syncAttendanceFromSheet({ silent: true });
    if (synced && getOpenActiveShift()) {
      showAttBanner('An active duty was found and loaded. You can stop it now.', true);
    } else {
      showAttBanner(msg, true);
    }
  } finally {
    setBusy(false);
    renderDutyActionPanel();
  }
}

async function handleProfileSave(event) {
  event.preventDefault();
  hideAttBanner();

  if (!isOfficerLoggedIn()) {
    showAttBanner('Please log in first.', true);
    renderUserAuthGate();
    return;
  }

  const code = String(attState.profile.personnelCode || attState.activeUser?.personnelCode || '').trim();
  const fullName = (attEls.profName?.value || '').trim().toUpperCase();
  const designation = (attEls.profRank?.value || '').trim() || 'Patrol Officer';
  const dutyPost = (attEls.profPost?.value || '').trim();
  const branchUnit = 'Cumilla';
  const phone = (attEls.profPhone?.value || '').trim();
  const newPin = (attEls.profPin?.value || '').trim();

  if (code.length < 2 || fullName.length < 2) {
    showAttBanner(t('att.err.profileFields'), true);
    return;
  }

  if (newPin && (!/^\d+$/.test(newPin) || newPin.length < 4)) {
    showAttBanner('New PIN must be at least 4 numeric digits (0–9 only).', true);
    if (attEls.profPin) attEls.profPin.focus();
    return;
  }

  const prevCode = attState.profile.personnelCode;
  const existingId = String(attState.activeUser?.userId || attState.profile?.id || sanitizeKey(code)).trim();
  const cleanZone = resolveOfficerZoneOption(dutyPost);
  attState.profile = {
    id: existingId,
    personnelCode: code.slice(0, 50),
    fullName: fullName.slice(0, 150),
    designation: designation.slice(0, 100),
    dutyPost: cleanZone.slice(0, 100),
    branchUnit: branchUnit.slice(0, 100),
    phone: phone.slice(0, 50)
  };

  // Re-tag local user's records if they updated their personal display details
  attState.attendance = attState.attendance.map((rec) =>
    String(rec.personnelCode).toLowerCase() === String(prevCode).toLowerCase()
      ? {
          ...rec,
          personnelId: attState.profile.id,
          personnelCode: attState.profile.personnelCode,
          personnelName: attState.profile.fullName
        }
      : rec
  );

  saveActiveOfficerSession({
    userId: attState.profile.id,
    personnelCode: attState.profile.personnelCode,
    fullName: attState.profile.fullName,
    designation: attState.profile.designation,
    dutyPost: attState.profile.dutyPost,
    branchUnit: attState.profile.branchUnit,
    phone: attState.profile.phone,
    role: attState.activeUser?.role || 'officer'
  }, { silent: true });

  attState.profileMenuOpen = false;
  attState.editProfileOpen = false;
  saveLocalStore();

  const pinHash = newPin ? await hashPasscode(normalizeUserKey(code), newPin) : '';
  upsertLocalUserDirectoryEntry(
    { ...attState.profile, role: attState.activeUser?.role || 'officer' },
    newPin ? { loginCode: newPin, pinHash } : {}
  );

  // Save all user profile details directly to Firebase Firestore
  const savedCloud = await saveUserProfileToFirestore({
    id: attState.profile.id,
    personnelCode: attState.profile.personnelCode,
    fullName: attState.profile.fullName,
    designation: attState.profile.designation,
    dutyPost: attState.profile.dutyPost,
    branchUnit: attState.profile.branchUnit,
    phone: attState.profile.phone,
    ...(newPin ? { loginCode: newPin.slice(0, 50), pinHash } : {}),
    role: attState.activeUser?.role || 'officer'
  });

  if (attEls.profPin) attEls.profPin.value = '';
  window.g4sRecordMasterlog?.({
    category: 'attendance',
    module: 'Officer Profile',
    action: 'Update Officer Profile',
    status: savedCloud ? 'success' : 'warning',
    actor: `${attState.profile.fullName} (#${attState.profile.personnelCode})`,
    actorRole: attState.activeUser?.role || 'officer',
    target: attState.profile.dutyPost ? `${attState.profile.personnelCode} · ${attState.profile.dutyPost}` : attState.profile.personnelCode,
    details: `Updated officer profile (${attState.profile.fullName}, ${attState.profile.designation}${attState.profile.dutyPost ? `, Zone: ${attState.profile.dutyPost}` : ''}${newPin ? ', PIN updated' : ''})${savedCloud ? '' : ' [cloud sync failed]'}.`,
    meta: { clockNumber: attState.profile.personnelCode, ...(attState.profile.dutyPost ? { zone: attState.profile.dutyPost } : {}) }
  });
  renderAllViews();
  if (!savedCloud) {
    showAttBanner('Could not sync profile to server right now. Saved locally — please try again when online.', true);
    return;
  }
  showAttBanner(t('att.msg.profileSaved'));
  try {
    window.dispatchEvent(new CustomEvent('g4s:officer-auth-changed'));
    window.dispatchEvent(new CustomEvent('g4s:officer-profile-synced', { detail: { profile: { ...attState.profile } } }));
    window.dispatchEvent(new CustomEvent('g4s:profile-saved'));
  } catch (_) {
    // Ignore dispatch errors
  }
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

async function loadAttLogoDataUrl() {
  if (!attLogoDataUrlPromise) {
    attLogoDataUrlPromise = (async () => {
      try {
        const resp = await fetch('./assets/aistudio/images__1__44af763e.png');
        if (!resp.ok) return '';
        const blob = await resp.blob();
        return await blobToDataUrl(blob);
      } catch (_) {
        return '';
      }
    })();
  }
  const res = await attLogoDataUrlPromise;
  if (!res) attLogoDataUrlPromise = null;
  return res;
}

async function resolvePhotoDataUrl(rawUrl, size = 240) {
  const url = String(rawUrl || '').trim();
  if (!url) return '';
  if (url.startsWith('data:image/')) return url;

  const fileId = extractDriveFileId(url);
  const cacheKey = fileId ? `drive:${fileId}:w${size}` : `url:${url}`;
  if (attImageDataUrlCache.has(cacheKey)) {
    return attImageDataUrlCache.get(cacheKey);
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
          attImageDataUrlCache.set(cacheKey, dataUrl);
          return dataUrl;
        }
      }
    }
  } catch (_) {
    // Fall back to direct URL loading in browser
  }
  return '';
}

function waitForImgReady(img, timeoutMs = 8000) {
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

async function prepareAttendanceSheetImages(rootEl) {
  if (!rootEl) return;
  const logoDataUrl = await loadAttLogoDataUrl();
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
        await waitForImgReady(img, 4000);
        return;
      }

      const rawUrl = img.dataset.rawUrl || img.getAttribute('src') || '';
      const resolvedDataUrl = await resolvePhotoDataUrl(rawUrl, 240);
      if (resolvedDataUrl) {
        img.src = resolvedDataUrl;
      }
      await waitForImgReady(img, 8000);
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

async function generateAttendancePdfFile(pdfTask = null) {
  if (typeof window.html2canvas !== 'function' || !window.jspdf || !window.jspdf.jsPDF) {
    throw new Error(t('att.err.pdfUnavailable'));
  }
  if (!attEls.pdfSheet) {
    throw new Error(t('att.err.pdfFailed'));
  }

  const pdfProg = window.G4SPdfProgress;
  if (pdfTask) {
    pdfTask.throwIfCancelled();
    pdfTask.update(18, 'Preparing Attendance sheet...');
  }
  if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
  if (pdfTask) pdfTask.throwIfCancelled();

  renderReportAndPdfSheet();

  if (document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch (_) {
      // Proceed even if fonts readiness rejects
    }
  }

  const stage = document.createElement('div');
  stage.className = 'att-a4-pdf-stage';
  const clone = attEls.pdfSheet.cloneNode(true);
  clone.removeAttribute('id');
  clone.classList.remove('att-print-only');
  clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  stage.appendChild(clone);
  document.body.appendChild(stage);

  try {
    await prepareAttendanceSheetImages(stage);
    if (pdfTask) {
      pdfTask.throwIfCancelled();
      pdfTask.update(42, 'Rendering A4 attendance sheet...');
    }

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
    if (pdfTask) {
      pdfTask.throwIfCancelled();
      pdfTask.update(84, 'Creating A4 PDF...');
    }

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

    const codeSlug = sanitizeKey(attState.profile.personnelCode || 'Officer');
    const monthSlug = monthKeyFromDate(todayKey());
    const fileName = `G4S_Attendance_${codeSlug}_${monthSlug}.pdf`;
    const pdfBlob = doc.output('blob');
    const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });
    return { pdfBlob, pdfFile, fileName };
  } finally {
    stage.remove();
  }
}

async function handleShareOrSavePdf() {
  hideAttBanner();
  if (!attEls.repPdfBtn) return;

  const originalLabel = attEls.repPdfBtn.textContent;
  attEls.repPdfBtn.disabled = true;
  attEls.repPdfBtn.textContent = t('att.rep.preparingPdf');

  const pdfProg = window.G4SPdfProgress;
  const pdfTask = pdfProg && typeof pdfProg.start === 'function'
    ? pdfProg.start({ title: 'Attendance A4 PDF', detail: 'Preparing Attendance report...', initialPct: 10 })
    : null;

  try {
    const { pdfBlob, pdfFile, fileName } = await generateAttendancePdfFile(pdfTask);
    if (pdfTask) pdfTask.throwIfCancelled();

    if (typeof navigator.share === 'function') {
      const canShareFiles =
        typeof navigator.canShare === 'function' ? navigator.canShare({ files: [pdfFile] }) : true;
      if (canShareFiles) {
        if (pdfTask) pdfTask.finish('Ready to Share!');
        try {
          await navigator.share({
            files: [pdfFile],
            title: t('att.pdf.docTitle'),
            text: `${attState.profile.fullName} (${attState.profile.personnelCode})`
          });
          return;
        } catch (shareErr) {
          if (shareErr && shareErr.name === 'AbortError') return;
        }
      }
    }

    if (
      window.AndroidBlobBridge &&
      typeof window.AndroidBlobBridge.saveBase64File === 'function'
    ) {
      const dataUrl = await blobToDataUrl(pdfBlob);
      if (pdfTask) pdfTask.finish('PDF Ready!');
      window.AndroidBlobBridge.saveBase64File(dataUrl, fileName, 'application/pdf');
      return;
    }

    if (pdfTask) pdfTask.finish('PDF Ready!');
    downloadBlobInBrowser(pdfBlob, fileName);
    showAttBanner(t('att.rep.pdfSavedFallback', { file: fileName }));
    window.g4sRecordMasterlog?.({
      category: 'mail_reports',
      module: 'Officer Attendance Report',
      action: 'Export / Share Officer Attendance PDF',
      status: 'success',
      actor: `${attState.profile.fullName} (#${attState.profile.personnelCode})`,
      actorRole: 'officer',
      target: fileName,
      details: `Generated monthly Officer Attendance PDF (${fileName}).`,
      meta: { clockNumber: attState.profile.personnelCode, method: 'pdf' }
    });
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    showAttBanner((err && err.message) || t('att.err.pdfFailed'), true);
  } finally {
    if (pdfTask && !pdfTask.isCancelled()) pdfTask.finish();
    attEls.repPdfBtn.disabled = false;
    attEls.repPdfBtn.textContent = originalLabel;
  }
}

async function handlePrintPdf() {
  hideAttBanner();
  renderReportAndPdfSheet();
  if (attEls.repPrintBtn) attEls.repPrintBtn.disabled = true;
  try {
    await prepareAttendanceSheetImages(attEls.pdfSheet);
  } finally {
    if (attEls.repPrintBtn) attEls.repPrintBtn.disabled = false;
  }

  const codeSlug = sanitizeKey(attState.profile.personnelCode || 'Officer');
  const monthSlug = monthKeyFromDate(todayKey());
  const jobName = `G4S_Attendance_${codeSlug}_${monthSlug}`;
  window.g4sRecordMasterlog?.({
    category: 'mail_reports',
    module: 'Officer Attendance Report',
    action: 'Print Officer Attendance Report',
    status: 'info',
    actor: `${attState.profile.fullName} (#${attState.profile.personnelCode})`,
    actorRole: 'officer',
    target: jobName,
    details: `Printed monthly Officer Attendance report for ${attState.profile.fullName} (#${attState.profile.personnelCode}).`,
    meta: { clockNumber: attState.profile.personnelCode, method: 'print' }
  });

  if (window.AndroidAppBridge && typeof window.AndroidAppBridge.printPage === 'function') {
    document.body.classList.add('print-attendance-report');
    try {
      window.AndroidAppBridge.printPage(jobName);
      return;
    } catch (_) {
      // Fall through below
    } finally {
      setTimeout(() => document.body.classList.remove('print-attendance-report'), 1500);
    }
  }

  const isOlderAndroidWebView = Boolean(attState.portalRef && attState.portalRef.isAndroidApp);
  if (!isOlderAndroidWebView && typeof window.print === 'function') {
    document.body.classList.add('print-attendance-report');
    const cleanup = () => document.body.classList.remove('print-attendance-report');
    window.addEventListener('afterprint', cleanup, { once: true });
    try {
      window.print();
      setTimeout(cleanup, 1500);
      return;
    } catch (_) {
      cleanup();
    }
  }

  // Fallback for browsers/WebViews where print dialog is unavailable -> save A4 PDF
  await handleShareOrSavePdf();
}

export function initAttendanceModule(portalRef) {
  attState.portalRef = portalRef;
  attEls.root = document.getElementById('tools-attendance-view');
  if (!attEls.root) return;

  attEls.banner = document.getElementById('att-banner');
  attEls.bannerText = document.getElementById('att-banner-text');
  attEls.bannerActionBtn = document.getElementById('att-banner-action-btn');
  attEls.headerMeta = document.getElementById('att-header-meta');

  attEls.welcomeHeader = attEls.root.querySelector('.att-welcome-header');
  attEls.userGate = document.getElementById('att-user-gate');
  attEls.authContent = document.getElementById('att-authenticated-content');
  attEls.headerActions = document.getElementById('att-header-actions');
  attEls.userSignoutBtn = document.getElementById('att-user-signout-btn');
  attEls.gateLoginForm = document.getElementById('att-gate-login-form');
  attEls.gateClock = document.getElementById('att-gate-clock');
  attEls.gatePin = document.getElementById('att-gate-pin');
  attEls.gateSubmitBtn = document.getElementById('att-gate-submit-btn');
  attEls.profileMenuPanel = document.getElementById('att-profile-menu-panel');

  attEls.userNameDisplay = document.getElementById('att-user-name-display');
  attEls.userClDisplay = document.getElementById('att-user-cl-display');
  attEls.userZoneRow = document.getElementById('att-user-zone-row');
  attEls.userZoneDisplay = document.getElementById('att-user-zone-display');
  attEls.userRankDisplay = document.getElementById('att-user-rank-display');
  attEls.userBranchDisplay = document.getElementById('att-user-branch-display');
  attEls.userMetaDisplay = document.getElementById('att-user-meta-display');
  attEls.userEditBtn = document.getElementById('att-user-edit-btn');
  attEls.userEditPanel = document.getElementById('att-user-edit-panel');
  attEls.userProfileForm = document.getElementById('att-user-profile-form');
  attEls.userCancelBtn = document.getElementById('att-user-cancel-btn');
  attEls.profCode = document.getElementById('att-prof-code');
  attEls.profName = document.getElementById('att-prof-name');
  if (attEls.profName) {
    attEls.profName.addEventListener('input', () => {
      const pos = attEls.profName.selectionStart;
      attEls.profName.value = attEls.profName.value.toUpperCase();
      if (pos !== null) attEls.profName.setSelectionRange(pos, pos);
    });
  }
  attEls.profRank = document.getElementById('att-prof-rank');
  attEls.profPost = document.getElementById('att-prof-post');
  attEls.profUnit = document.getElementById('att-prof-unit');
  attEls.profPhone = document.getElementById('att-prof-phone');
  attEls.profPin = document.getElementById('att-prof-pin');
  attEls.clearLocalBtn = document.getElementById('att-clear-local-btn');

  attEls.liveClock = document.getElementById('att-live-clock');
  attEls.dutyShiftSummary = document.getElementById('att-duty-shift-summary');
  attEls.dutyForm = document.getElementById('att-duty-form');
  attEls.dutyNoteLabel = document.getElementById('att-duty-note-label');
  attEls.dutyNoteInput = document.getElementById('att-duty-note-input');
  attEls.dutyActionBtn = document.getElementById('att-duty-action-btn');
  attEls.dutyActionLabel = document.getElementById('att-duty-action-label');

  attEls.repPeriodLabel = document.getElementById('att-rep-period-label');
  attEls.repPrintBtn = document.getElementById('att-rep-print-btn');
  attEls.repPdfBtn = document.getElementById('att-rep-pdf-btn');
  attEls.reportsToggleBtn = document.getElementById('att-reports-toggle-btn');
  attEls.reportSection = document.getElementById('att-report-section');
  attEls.sumDays = document.getElementById('att-sum-days');
  attEls.sumCompleted = document.getElementById('att-sum-completed');
  attEls.sumHours = document.getElementById('att-sum-hours');
  attEls.sumMissing = document.getElementById('att-sum-missing');
  attEls.screenTableBody = document.getElementById('att-screen-table-body');
  attEls.repMoreWrap = document.getElementById('att-rep-more-wrap');
  attEls.repLoadMoreBtn = document.getElementById('att-rep-load-more-btn');
  attEls.repMoreMeta = document.getElementById('att-rep-more-meta');

  attEls.pdfSheet = document.getElementById('att-pdf-sheet');
  attEls.pdfLogo = document.getElementById('att-pdf-g4s-logo');
  attEls.pdfPeriod = document.getElementById('att-pdf-period');
  attEls.pdfUserName = document.getElementById('att-pdf-user-name');
  attEls.pdfUserCode = document.getElementById('att-pdf-user-code');
  attEls.pdfUserRank = document.getElementById('att-pdf-user-rank');
  attEls.pdfUserPostRow = document.getElementById('att-pdf-user-post-row');
  attEls.pdfUserPost = document.getElementById('att-pdf-user-post');
  attEls.pdfUserBranch = document.getElementById('att-pdf-user-branch');
  attEls.pdfUserPhone = document.getElementById('att-pdf-user-phone');
  attEls.pdfSumDays = document.getElementById('att-pdf-sum-days');
  attEls.pdfSumCompleted = document.getElementById('att-pdf-sum-completed');
  attEls.pdfSumHours = document.getElementById('att-pdf-sum-hours');
  attEls.pdfSumMissing = document.getElementById('att-pdf-sum-missing');
  attEls.pdfTableBody = document.getElementById('att-pdf-table-body');
  attEls.pdfGeneratedAt = document.getElementById('att-pdf-generated-at');

  attEls.confirmModal = document.getElementById('att-confirm-modal');
  attEls.confirmCard = document.getElementById('att-confirm-card');
  attEls.confirmTitle = document.getElementById('att-confirm-title');
  attEls.confirmSub = document.getElementById('att-confirm-sub');
  attEls.confirmOfficer = document.getElementById('att-confirm-officer');
  attEls.confirmZoneRow = document.getElementById('att-confirm-zone-row');
  attEls.confirmZone = document.getElementById('att-confirm-zone');
  attEls.confirmDate = document.getElementById('att-confirm-date');
  attEls.confirmTimeLbl = document.getElementById('att-confirm-time-lbl');
  attEls.confirmTime = document.getElementById('att-confirm-time');
  attEls.confirmRemarkRow = document.getElementById('att-confirm-remark-row');
  attEls.confirmRemark = document.getElementById('att-confirm-remark');
  attEls.confirmCancelBtn = document.getElementById('att-confirm-cancel-btn');
  attEls.confirmCloseX = document.getElementById('att-confirm-close-x');
  attEls.confirmSubmitBtn = document.getElementById('att-confirm-submit-btn');
  attEls.confirmSubmitLabel = document.getElementById('att-confirm-submit-label');

  attEls.camStatus = document.getElementById('att-cam-status');
  attEls.camVideo = document.getElementById('att-cam-video');
  attEls.camPreview = document.getElementById('att-cam-preview');
  attEls.camPlaceholder = document.getElementById('att-cam-placeholder');
  attEls.camPlaceholderText = document.getElementById('att-cam-placeholder-text');
  attEls.camCaptureBtn = document.getElementById('att-cam-capture-btn');
  attEls.camRetakeBtn = document.getElementById('att-cam-retake-btn');
  attEls.camRetryBtn = document.getElementById('att-cam-retry-btn');

  if (attEls.camCaptureBtn) {
    attEls.camCaptureBtn.addEventListener('click', captureDutyCameraFrame);
  }
  if (attEls.camRetakeBtn) {
    attEls.camRetakeBtn.addEventListener('click', () => {
      preservedRetryPhoto = null;
      dutyCapturedPhotoBase64 = '';
      if (attEls.camPreview) attEls.camPreview.removeAttribute('src');
      syncConfirmSubmitEnabled();
      startDutyCamera();
    });
  }
  if (attEls.camRetryBtn) {
    attEls.camRetryBtn.addEventListener('click', () => {
      startDutyCamera();
    });
  }

  const pvModal = document.getElementById('att-photo-viewer-modal');
  const pvCloseX = document.getElementById('att-photo-viewer-close-x');
  const pvCloseBtn = document.getElementById('att-photo-viewer-close-btn');
  const pvFsBtn = document.getElementById('att-photo-viewer-fullscreen-btn');
  const pvImg = document.getElementById('att-photo-viewer-img');
  if (pvCloseX) pvCloseX.addEventListener('click', closeAttendancePhotoViewer);
  if (pvCloseBtn) pvCloseBtn.addEventListener('click', closeAttendancePhotoViewer);
  if (pvFsBtn) pvFsBtn.addEventListener('click', toggleAttendancePhotoFullscreen);
  if (pvImg) pvImg.addEventListener('click', toggleAttendancePhotoFullscreen);
  if (pvModal) {
    pvModal.addEventListener('click', (e) => {
      if (e.target === pvModal) closeAttendancePhotoViewer();
    });
  }

  if (attEls.pdfLogo) {
    attEls.pdfLogo.addEventListener('error', () => {
      if (!attEls.pdfLogo.dataset.fallbackTried) {
        attEls.pdfLogo.dataset.fallbackTried = '1';
        attEls.pdfLogo.src = './assets/aistudio/images__1__44af763e.png';
      }
    });
  }

  attEls.switchToAdminBtn = document.getElementById('att-switch-to-admin-btn');
  attEls.switchToOfficerBtn = document.getElementById('att-switch-to-officer-btn');
  attEls.gateAdminForm = document.getElementById('att-gate-admin-form');
  attEls.adminGateUser = document.getElementById('att-admin-gate-user');
  attEls.adminGatePin = document.getElementById('att-admin-gate-pin');
  attEls.adminGateSubmitBtn = document.getElementById('att-admin-gate-submit-btn');
  attEls.gateTitle = document.getElementById('att-gate-title');
  attEls.gateSub = document.getElementById('att-gate-sub');
  attEls.gateBadgeText = document.getElementById('att-gate-badge-text');
  attEls.gatePinToggle = document.getElementById('att-gate-pin-toggle');
  attEls.adminGatePinToggle = document.getElementById('att-admin-gate-pin-toggle');

  const syncEyeToggleState = (toggleBtn, inputEl, showLabel, hideLabel, visible) => {
    if (!inputEl) return;
    inputEl.type = visible ? 'text' : 'password';
    if (!toggleBtn) return;
    toggleBtn.setAttribute('aria-pressed', visible ? 'true' : 'false');
    toggleBtn.setAttribute('aria-label', visible ? hideLabel : showLabel);
    const openIcon = toggleBtn.querySelector('.ata-eye-open');
    const closedIcon = toggleBtn.querySelector('.ata-eye-closed');
    if (openIcon) openIcon.classList.toggle('hidden', visible);
    if (closedIcon) closedIcon.classList.toggle('hidden', !visible);
  };

  if (attEls.gatePinToggle && attEls.gatePin) {
    attEls.gatePinToggle.addEventListener('click', () => {
      const nextVisible = attEls.gatePin.type === 'password';
      syncEyeToggleState(attEls.gatePinToggle, attEls.gatePin, 'Show PIN', 'Hide PIN', nextVisible);
    });
  }
  if (attEls.adminGatePinToggle && attEls.adminGatePin) {
    attEls.adminGatePinToggle.addEventListener('click', () => {
      const nextVisible = attEls.adminGatePin.type === 'password';
      syncEyeToggleState(
        attEls.adminGatePinToggle,
        attEls.adminGatePin,
        'Show password',
        'Hide password',
        nextVisible
      );
    });
  }

  const switchLoginMode = (mode) => {
    const isAdmin = mode === 'admin';
    if (attEls.gateLoginForm) attEls.gateLoginForm.classList.toggle('hidden', isAdmin);
    if (attEls.gateAdminForm) attEls.gateAdminForm.classList.toggle('hidden', !isAdmin);
    if (attEls.gateBadgeText) {
      attEls.gateBadgeText.textContent = isAdmin
        ? 'G4S CUMILLA · ADMIN PORTAL'
        : 'G4S CUMILLA BRANCH';
    }
    if (attEls.gateTitle) {
      attEls.gateTitle.textContent = isAdmin ? 'Branch Admin Login' : 'Branch Login';
    }
    if (attEls.gateSub) {
      attEls.gateSub.textContent = isAdmin
        ? 'Sign in with your Admin credentials to manage G4S Cumilla Branch'
        : 'Sign in with your Clock Number and PIN to continue to G4S Cumilla Branch';
    }
    syncEyeToggleState(attEls.gatePinToggle, attEls.gatePin, 'Show PIN', 'Hide PIN', false);
    syncEyeToggleState(
      attEls.adminGatePinToggle,
      attEls.adminGatePin,
      'Show password',
      'Hide password',
      false
    );
  };

  if (attEls.switchToAdminBtn) {
    attEls.switchToAdminBtn.addEventListener('click', () => switchLoginMode('admin'));
  }
  if (attEls.switchToOfficerBtn) {
    attEls.switchToOfficerBtn.addEventListener('click', () => switchLoginMode('officer'));
  }

  loadLocalStore();
  loadActiveOfficerSession();

  const hydrateLoggedInOfficerFromCloud = () => {
    if (!isOfficerLoggedIn()) return;
    syncAttendanceFromSheet({ silent: true });
    startOfficerProfileRealtimeSync();
    getUserProfileFromFirestore(attState.activeUser.userId || attState.activeUser.personnelCode)
      .then((cloudProf) => {
        if (cloudProf && cloudProf.personnelCode) {
          applySyncedOfficerCloudProfile(cloudProf);
        }
      })
      .catch(() => {});
  };

  const applyRestoredOfficerSession = (restored) => {
    if (!restored || !restored.personnelCode || isOfficerLoggedIn()) return;
    attState.activeUser = {
      userId: String(restored.userId || sanitizeKey(restored.personnelCode)),
      personnelCode: String(restored.personnelCode).trim(),
      fullName: String(restored.fullName || restored.personnelCode).trim(),
      designation: String(restored.designation || '').trim(),
      dutyPost: String(restored.dutyPost || '').trim(),
      branchUnit: String(restored.branchUnit || '').trim(),
      phone: String(restored.phone || '').trim(),
      role: normalizeAttRole(restored.role),
      loggedInAt: restored.loggedInAt || new Date().toISOString()
    };
    hydrateProfileFromOfficerSession(attState.activeUser);
    saveLocalStore();
    renderAllViews();
    hydrateLoggedInOfficerFromCloud();
    try {
      window.dispatchEvent(new CustomEvent('g4s:officer-session-restored'));
    } catch (_) {
      // Ignore event dispatch errors
    }
  };

  if (isOfficerLoggedIn()) {
    hydrateLoggedInOfficerFromCloud();
    officerSessionRestorePromise = Promise.resolve(attState.activeUser);
  } else {
    attState.profile = { ...DEFAULT_USER_PROFILE };
    officerSessionRestorePromise = restorePersistentSessionAsync(STORAGE_ATT_ACTIVE_USER_KEY)
      .then((restored) => {
        applyRestoredOfficerSession(restored);
        return restored || null;
      })
      .catch(() => null);
  }

  registerPersistentSessionKeepAlive(
    STORAGE_ATT_ACTIVE_USER_KEY,
    () => attState.activeUser,
    (restored) => {
      applyRestoredOfficerSession(restored);
    }
  );

  if (attEls.gateLoginForm) {
    attEls.gateLoginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAttBanner();
      const clockVal = String(attEls.gateClock?.value || '').trim();
      const pinVal = String(attEls.gatePin?.value || '').trim();
      if (attEls.gateSubmitBtn) attEls.gateSubmitBtn.disabled = true;
      try {
        const res = await authenticateOfficerUser(clockVal, pinVal);
        if (!res.ok) {
          window.g4sRecordMasterlog?.({
            category: 'auth_users',
            module: 'Officer Auth',
            action: 'Failed Officer Login',
            status: 'error',
            actor: clockVal || 'Unknown Officer',
            actorRole: 'officer',
            target: clockVal,
            details: res.message || 'Invalid Clock Number or PIN.',
            meta: { clockNumber: clockVal }
          });
          showAttBanner(res.message, true);
          return;
        }
        applyAuthenticatedUserToState(res.user);
        startOfficerProfileRealtimeSync();
        window.g4sRecordMasterlog?.({
          category: 'auth_users',
          module: 'Officer Auth',
          action: 'Officer Login',
          status: 'success',
          actor: `${attState.profile.fullName} (#${attState.profile.personnelCode})`,
          actorRole: 'officer',
          target: attState.profile.personnelCode,
          details: `Officer ${attState.profile.fullName} (#${attState.profile.personnelCode}) signed into Officer Attendance.`,
          meta: { clockNumber: attState.profile.personnelCode, zone: attState.profile.dutyPost || '' }
        });
        if (attEls.gatePin) attEls.gatePin.value = '';
        syncEyeToggleState(attEls.gatePinToggle, attEls.gatePin, 'Show PIN', 'Hide PIN', false);
        attState.profileMenuOpen = false;
        attState.editProfileOpen = false;
        attState.reportVisibleLimit = OFFICER_REPORT_INITIAL_ROWS;
        populateProfileForm();
        renderAllViews();
        syncAttendanceFromSheet({ silent: true });
        showAttBanner(`Signed in as ${attState.profile.fullName} (CL# ${attState.profile.personnelCode}).`, false, null, {
          toast: true,
          autoDismissMs: 2800
        });
      } finally {
        if (attEls.gateSubmitBtn) attEls.gateSubmitBtn.disabled = false;
      }
    });
  }

  if (attEls.gateAdminForm) {
    attEls.gateAdminForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideAttBanner();
      const userVal = String(attEls.adminGateUser?.value || '').trim();
      const pinVal = String(attEls.adminGatePin?.value || '').trim();
      if (attEls.adminGateSubmitBtn) attEls.adminGateSubmitBtn.disabled = true;
      try {
        const res = await authenticateAdminUser(userVal, pinVal);
        if (!res.ok) {
          window.g4sRecordMasterlog?.({
            category: 'auth_users',
            module: 'Attendance Admin Auth',
            action: 'Failed Admin Login (Gate)',
            status: 'error',
            actor: userVal || 'Unknown Admin',
            actorRole: 'admin',
            target: 'Attendance Admin',
            details: res.message || 'Invalid Admin credentials.'
          });
          showAttBanner(res.message, true);
          return;
        }
        await setAttendanceAdminSession(res.user);
        const loggedRole = normalizeAttRole(res.user?.role) === 'developer' ? 'developer' : 'admin';
        const loggedLabel = loggedRole === 'developer' ? 'Developer' : 'Admin';
        window.g4sRecordMasterlog?.({
          category: 'auth_users',
          module: 'Attendance Admin Auth',
          action: `${loggedLabel} Login (Gate)`,
          status: 'success',
          actor: `${res.user.displayName || res.user.username} (${res.user.username})`,
          actorRole: loggedRole,
          target: 'Attendance Admin',
          details: `${loggedLabel} authenticated via Officer Attendance Admin switch.`
        });
        window.location.hash = loggedRole === 'developer' ? '#tools-brimp' : '#tools-attendance-admin';
        window.scrollTo({ top: 0, behavior: 'smooth' });
        showAttBanner(`Signed in as ${loggedLabel} (${res.user.displayName || res.user.username}).`, false, null, {
          toast: true,
          autoDismissMs: 2800
        });
      } finally {
        if (attEls.adminGateSubmitBtn) attEls.adminGateSubmitBtn.disabled = false;
      }
    });
  }

  if (attEls.userSignoutBtn) {
    attEls.userSignoutBtn.addEventListener('click', () => {
      if (typeof window.g4sRequestSignOut === 'function') {
        window.g4sRequestSignOut();
      } else {
        signOutOfficer();
      }
    });
  }

  if (attEls.reportsToggleBtn && attEls.reportSection) {
    attEls.reportsToggleBtn.addEventListener('click', () => {
      const isHidden = attEls.reportSection.classList.contains('hidden');
      attEls.reportSection.classList.toggle('hidden', !isHidden);
      attEls.reportsToggleBtn.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
      attEls.reportsToggleBtn.classList.toggle('is-open', isHidden);
    });
  }

  if (attEls.repLoadMoreBtn) {
    attEls.repLoadMoreBtn.addEventListener('click', () => {
      attState.reportVisibleLimit =
        (Number(attState.reportVisibleLimit) || OFFICER_REPORT_INITIAL_ROWS) +
        OFFICER_REPORT_LOAD_STEP;
      renderReportAndPdfSheet();
    });
  }

  if (attEls.userCancelBtn) {
    attEls.userCancelBtn.addEventListener('click', () => {
      hideAttBanner();
      populateProfileForm();
    });
  }
  if (attEls.profCode) {
    attEls.profCode.addEventListener('blur', () => {
      const match = tryDirectoryLookupByClock(attEls.profCode.value);
      if (match) {
        if (attEls.profName && match.name) attEls.profName.value = match.name;
        if (attEls.profRank && match.rank) attEls.profRank.value = match.rank;
      }
    });
  }
  if (attEls.userProfileForm) {
    attEls.userProfileForm.addEventListener('submit', handleProfileSave);
  }

  if (attEls.clearLocalBtn) {
    attEls.clearLocalBtn.addEventListener('click', () => {
      const prevLen = attState.attendance.length;
      attState.attendance = [];
      saveLocalStore();
      window.g4sRecordMasterlog?.({
        category: 'attendance',
        module: 'Officer Attendance',
        action: 'Clear Local Attendance Logs',
        status: 'warning',
        actor: attState.profile?.fullName ? `${attState.profile.fullName} (#${attState.profile.personnelCode})` : 'Officer',
        actorRole: 'officer',
        target: attState.profile?.personnelCode || 'Local Cache',
        details: `Cleared ${prevLen} local device attendance cache records.`,
        meta: { count: String(prevLen), clockNumber: attState.profile?.personnelCode || '' }
      });
      showAttBanner(t('att.msg.localCleared'));
      renderAllViews();
    });
  }

  if (attEls.dutyForm) {
    attEls.dutyForm.addEventListener('submit', handleDutyActionSubmit);
  }

  if (attEls.confirmSubmitBtn) {
    attEls.confirmSubmitBtn.addEventListener('click', () => {
      const pending = attState.pendingConfirmation;
      if (!dutyCapturedPhotoBase64) {
        updateDutyCameraUI(dutyCamStream ? 'live' : 'error', 'Selfie required');
        return;
      }
      const photoBase64 = dutyCapturedPhotoBase64;
      closeDutyConfirmModal();
      if (pending) {
        executeDutySubmission({ ...pending, photoBase64 });
      }
    });
  }
  if (attEls.confirmCancelBtn) {
    attEls.confirmCancelBtn.addEventListener('click', () =>
      closeDutyConfirmModal({ restoreFocus: true, clearPreservedPhoto: true })
    );
  }
  if (attEls.confirmCloseX) {
    attEls.confirmCloseX.addEventListener('click', () =>
      closeDutyConfirmModal({ restoreFocus: true, clearPreservedPhoto: true })
    );
  }
  if (attEls.confirmModal) {
    attEls.confirmModal.addEventListener('click', (e) => {
      if (e.target === attEls.confirmModal) {
        closeDutyConfirmModal({ restoreFocus: true, clearPreservedPhoto: true });
      }
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && attState.pendingConfirmation) {
      closeDutyConfirmModal({ restoreFocus: true, clearPreservedPhoto: true });
    }
  });

  if (attEls.repPrintBtn) {
    attEls.repPrintBtn.addEventListener('click', handlePrintPdf);
  }
  if (attEls.repPdfBtn) {
    attEls.repPdfBtn.addEventListener('click', handleShareOrSavePdf);
  }

  const adminGateSignoutBtn = document.getElementById('att-admin-gate-signout-btn');
  if (adminGateSignoutBtn) {
    adminGateSignoutBtn.addEventListener('click', () => {
      if (typeof window.g4sRequestSignOut === 'function') {
        window.g4sRequestSignOut();
      } else {
        signOutAttendanceAdmin();
        renderUserAuthGate();
      }
    });
  }

  window.addEventListener('g4s:admin-auth-changed', () => {
    renderUserAuthGate();
  });
  window.addEventListener('g4s:admin-session-restored', () => {
    renderUserAuthGate();
  });
  window.addEventListener('g4s:users-directory-updated', (e) => {
    if (!isOfficerLoggedIn()) return;
    const users = Array.isArray(e?.detail?.users) ? e.detail.users : [];
    const curKey = normalizeUserKey(attState.activeUser?.personnelCode || attState.profile?.personnelCode);
    const match = users.find((u) => u && normalizeUserKey(u.personnelCode || u.username || u.id) === curKey);
    if (match) {
      applySyncedOfficerCloudProfile({
        id: match.id || sanitizeKey(match.personnelCode),
        personnelCode: match.personnelCode || match.username,
        fullName: match.fullName || match.displayName,
        designation: match.designation,
        dutyPost: match.dutyPost,
        branchUnit: match.branchUnit,
        phone: match.phone,
        role: match.role || 'officer',
        loginCode: match.loginCode,
        pinHash: match.pinHash
      });
    }
  });

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_ATT_ACTIVE_USER_KEY) {
      loadActiveOfficerSession();
      if (!isOfficerLoggedIn()) {
        stopOfficerProfileRealtimeSync();
        attState.profile = { ...DEFAULT_USER_PROFILE };
      } else {
        startOfficerProfileRealtimeSync();
      }
      renderAllViews();
    }
    if (e.key === STORAGE_ATA_USERS_KEY && isOfficerLoggedIn()) {
      const curKey = normalizeUserKey(attState.activeUser?.personnelCode || attState.profile?.personnelCode);
      const localMatch = loadLocalUsersDirectory().find(
        (u) => u && normalizeUserKey(u.usernameKey || u.username) === curKey
      );
      if (localMatch) {
        applySyncedOfficerCloudProfile({
          id: localMatch.id || sanitizeKey(localMatch.username),
          personnelCode: localMatch.username,
          fullName: localMatch.displayName,
          designation: localMatch.designation,
          dutyPost: localMatch.dutyPost,
          branchUnit: localMatch.branchUnit,
          phone: localMatch.phone,
          role: localMatch.role || 'officer'
        });
      }
    }
  });

  if (attState.clockTimerId) {
    clearInterval(attState.clockTimerId);
  }
  attState.clockTimerId = setInterval(() => {
    if (attState.initialized) updateLiveClocks();
  }, 1000);

  attState.initialized = true;
  renderAllViews();
}

export function showAttendanceLoginNotice(message = 'Please log in to continue.') {
  if (!attState.initialized) return;
  showAttBanner(message, true, null, { toast: true, autoDismissMs: 3600 });
}

export function refreshAttendanceLanguage() {
  if (!attState.initialized) return;
  renderAllViews();
  if (attState.pendingConfirmation) {
    renderDutyConfirmModalContent();
  }
}
