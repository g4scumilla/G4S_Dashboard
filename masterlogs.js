/**
 * G4S Cumilla Branch — Masterlogs Audit Trail & Admin Viewer
 * Records every meaningful operation across PF Portal, ID Card Form, NID OCR,
 * Officer Attendance, Attendance Admin, Branch Training, Users & Auth, and Mail/Reports.
 * Requires Attendance Admin login to access.
 */
import { t, getCurrentLang } from './i18n.js';
import {
  recordMasterlogToFirestore,
  listMasterlogsResultFromFirestore,
  subscribeToMasterlogsInFirestore
} from './src/firebaseClient.ts';
import {
  isDeveloperLoggedIn,
  authenticateAdminUser,
  setAttendanceAdminSession,
  signOutAttendanceAdmin,
  getActiveAdminUser
} from './attendanceAdmin.js';
import { loadPersistentSessionSync } from './src/persistentSession.ts';

const STORAGE_MASTERLOGS_KEY = 'g4s_cumilla_masterlogs_v1';
const STORAGE_MASTERLOGS_PENDING_KEY = 'g4s_cumilla_masterlogs_pending_v1';
const STORAGE_MASTERLOGS_MIGRATED_KEY = 'g4s_cumilla_masterlogs_backfill_v1';
const STORAGE_OFFICER_SESSION_KEY = 'g4s_att_active_user_v1';
const MAX_LOCAL_MASTERLOGS = 800;
const PAGE_SIZE = 60;
const G4S_LOGO_SRC = './assets/aistudio/images__1__44af763e.png';

const CATEGORY_META = {
  pf_portal: { labelEn: 'PF Dashboard', labelBn: 'পিএফ ড্যাশবোর্ড', tone: 'emerald' },
  id_card: { labelEn: 'ID Card & NID', labelBn: 'আইডি কার্ড ও এনআইডি', tone: 'indigo' },
  attendance: { labelEn: 'Officer Attendance', labelBn: 'অফিসার হাজিরা', tone: 'blue' },
  attendance_admin: { labelEn: 'Attendance Admin', labelBn: 'হাজিরা অ্যাডমিন', tone: 'teal' },
  training: { labelEn: 'Branch Training', labelBn: 'ব্রাঞ্চ প্রশিক্ষণ', tone: 'violet' },
  auth_users: { labelEn: 'Auth & Users', labelBn: 'লগইন ও ইউজার', tone: 'amber' },
  mail_reports: { labelEn: 'Mail & Reports', labelBn: 'মেইল ও রিপোর্ট', tone: 'sky' },
  masterlogs: { labelEn: 'Masterlogs', labelBn: 'মাস্টারলগস', tone: 'slate' },
  system: { labelEn: 'System', labelBn: 'সিস্টেম', tone: 'slate' }
};

const mlogState = {
  initialized: false,
  portalRef: null,
  logs: [],
  filtered: [],
  visibleLimit: PAGE_SIZE,
  loadingCloud: false,
  cloudStatus: 'idle', // 'idle' | 'synced' | 'local_only'
  lastSyncAt: null,
  filters: {
    search: '',
    category: 'all',
    status: 'all',
    dateFrom: '',
    dateTo: ''
  },
  selectedLogId: ''
};

const mlogEls = {};

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getLocalDateKey(ms) {
  const d = new Date(ms || Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDisplayDateTime(ms, isoStr) {
  const d = new Date(ms || isoStr || Date.now());
  if (Number.isNaN(d.getTime())) return String(isoStr || '--');
  const datePart = d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
  const timePart = d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  });
  return { datePart, timePart };
}

function detectActorContext() {
  const admin = typeof getActiveAdminUser === 'function' ? getActiveAdminUser() : null;
  if (admin && admin.usernameKey) {
    return {
      actor: admin.displayName
        ? `${admin.displayName} (${admin.username || admin.usernameKey})`
        : admin.username || admin.usernameKey,
      actorRole: admin.role === 'developer' ? 'developer' : 'admin'
    };
  }
  try {
    const officer = loadPersistentSessionSync(STORAGE_OFFICER_SESSION_KEY);
    if (officer && (officer.personnelCode || officer.fullName)) {
      const label =
        officer.fullName && officer.personnelCode
          ? `${officer.fullName} (#${officer.personnelCode})`
          : officer.fullName || officer.personnelCode;
      return {
        actor: label,
        actorRole: officer.role === 'developer' ? 'developer' : officer.role === 'admin' ? 'admin' : 'officer'
      };
    }
  } catch (_) {
    // Ignore storage read errors
  }
  return {
    actor: 'Dashboard Visitor',
    actorRole: 'user'
  };
}

function detectRuntimeSource() {
  try {
    if (mlogState.portalRef && mlogState.portalRef.isAndroidApp) {
      return 'android-app';
    }
    if (document.body?.dataset?.runtime === 'android-app') {
      return 'android-app';
    }
  } catch (_) {
    // Ignore
  }
  return 'web';
}

function loadLocalLogs() {
  try {
    const raw = localStorage.getItem(STORAGE_MASTERLOGS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item) => item && typeof item === 'object' && item.id)
        .sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0))
        .slice(0, MAX_LOCAL_MASTERLOGS);
    }
  } catch (_) {
    // Ignore storage errors
  }
  return [];
}

function saveLocalLogs(logs) {
  try {
    const trimmed = (logs || [])
      .slice()
      .sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0))
      .slice(0, MAX_LOCAL_MASTERLOGS);
    localStorage.setItem(STORAGE_MASTERLOGS_KEY, JSON.stringify(trimmed));
  } catch (_) {
    // Ignore storage quota errors
  }
}

function mergeLogs(cloudItems, localItems) {
  const byId = new Map();
  (localItems || []).forEach((item) => {
    if (item && item.id) byId.set(item.id, item);
  });
  (cloudItems || []).forEach((item) => {
    if (item && item.id) byId.set(item.id, item);
  });
  return Array.from(byId.values())
    .sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0))
    .slice(0, MAX_LOCAL_MASTERLOGS);
}

function cleanText(val, maxLen) {
  return String(val ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function loadPendingLogIds() {
  try {
    const raw = localStorage.getItem(STORAGE_MASTERLOGS_PENDING_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string' && id.length >= 3) : [];
  } catch (_) {
    return [];
  }
}

function savePendingLogIds(ids) {
  try {
    const unique = Array.from(new Set((ids || []).filter((id) => typeof id === 'string' && id.length >= 3))).slice(
      0,
      MAX_LOCAL_MASTERLOGS
    );
    localStorage.setItem(STORAGE_MASTERLOGS_PENDING_KEY, JSON.stringify(unique));
  } catch (_) {
    // Ignore storage quota errors
  }
}

function enqueuePendingLogId(id) {
  if (!id || id.length < 3) return;
  const list = loadPendingLogIds();
  if (!list.includes(id)) {
    list.push(id);
    savePendingLogIds(list);
  }
}

function dequeuePendingLogIds(idsToRemove) {
  if (!idsToRemove || !idsToRemove.length) return;
  const dropSet = new Set(idsToRemove);
  const next = loadPendingLogIds().filter((id) => !dropSet.has(id));
  savePendingLogIds(next);
}

function updateSyncStatusBadge() {
  if (!mlogEls.syncStatus) return;
  const pendingCount = loadPendingLogIds().length;
  const syncTime = mlogState.lastSyncAt
    ? mlogState.lastSyncAt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
    : '';
  if (mlogState.loadingCloud) {
    mlogEls.syncStatus.textContent = t('mlog.syncing') || 'Syncing cloud logs...';
    return;
  }
  if (pendingCount > 0) {
    mlogEls.syncStatus.textContent = `${pendingCount} log${pendingCount === 1 ? '' : 's'} queued for server sync`;
    return;
  }
  if (mlogState.cloudStatus === 'synced') {
    mlogEls.syncStatus.textContent = syncTime
      ? `Cloud + Device synced · ${syncTime}`
      : 'Cloud + Device synced';
  } else {
    mlogEls.syncStatus.textContent = `Device audit buffer active (${mlogState.logs.length} saved)`;
  }
}

let masterlogsFlushPromise = null;

async function flushPendingMasterlogsToFirestore({ knownCloudIds = null } = {}) {
  if (masterlogsFlushPromise) return masterlogsFlushPromise;
  masterlogsFlushPromise = (async () => {
    const allLocal = mlogState.logs.length ? mlogState.logs : loadLocalLogs();
    const pendingSet = new Set(loadPendingLogIds());

    // One-time migration for pre-existing local logs not yet verified in cloud
    let alreadyMigrated = false;
    try {
      alreadyMigrated = localStorage.getItem(STORAGE_MASTERLOGS_MIGRATED_KEY) === '1';
    } catch (_) {
      alreadyMigrated = false;
    }
    if (!alreadyMigrated && knownCloudIds instanceof Set && allLocal.length > 0) {
      allLocal.slice(0, 60).forEach((item) => {
        if (item && item.id && !knownCloudIds.has(item.id)) {
          pendingSet.add(item.id);
        }
      });
      try {
        localStorage.setItem(STORAGE_MASTERLOGS_MIGRATED_KEY, '1');
      } catch (_) {
        // Ignore storage errors
      }
    }

    if (knownCloudIds instanceof Set && pendingSet.size > 0) {
      const confirmedIds = [];
      pendingSet.forEach((id) => {
        if (knownCloudIds.has(id)) {
          confirmedIds.push(id);
          pendingSet.delete(id);
        }
      });
      if (confirmedIds.length > 0) {
        dequeuePendingLogIds(confirmedIds);
      }
    }

    if (pendingSet.size === 0) {
      return { uploaded: 0, remaining: 0 };
    }

    const byId = new Map(allLocal.map((item) => [item.id, item]));
    const candidates = Array.from(pendingSet)
      .map((id) => byId.get(id))
      .filter(Boolean)
      .slice(0, 30);

    const succeeded = [];
    for (const entry of candidates) {
      const saved = await recordMasterlogToFirestore(entry);
      if (saved && saved.id) {
        succeeded.push(saved.id);
      } else {
        break;
      }
    }

    if (succeeded.length > 0) {
      dequeuePendingLogIds(succeeded);
    }

    const remaining = loadPendingLogIds().length;
    if (remaining === 0 && (succeeded.length > 0 || knownCloudIds instanceof Set)) {
      mlogState.cloudStatus = 'synced';
      mlogState.lastSyncAt = new Date();
    }
    updateSyncStatusBadge();
    return { uploaded: succeeded.length, remaining };
  })();

  try {
    return await masterlogsFlushPromise;
  } finally {
    masterlogsFlushPromise = null;
  }
}

/**
 * Records any event across the portal into local cache + Firebase Firestore /masterlogs.
 */
export function recordMasterlog(input = {}) {
  try {
    const now = new Date();
    const rawMs = Number(input.createdAtMs);
    const createdAtMs =
      Number.isFinite(rawMs) && rawMs >= 1700000000000 && rawMs <= 4102444800000
        ? Math.floor(rawMs)
        : now.getTime();
    const tsDate = new Date(createdAtMs);
    const timestamp = cleanText(input.timestamp || tsDate.toISOString(), 40) || now.toISOString();
    const rawDateKey = cleanText(input.dateKey || getLocalDateKey(createdAtMs), 16);
    const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDateKey)
      ? rawDateKey
      : tsDate.toISOString().slice(0, 10);
    const rawId =
      cleanText(input.id, 128).replace(/[^a-zA-Z0-9_-]/g, '_') ||
      `mlog_${createdAtMs}_${Math.random().toString(36).slice(2, 8)}`;
    const id = rawId.length >= 3 ? rawId : `ml_${rawId}_${createdAtMs}`.slice(0, 128);

    const actorCtx = detectActorContext();
    const category = CATEGORY_META[input.category] ? input.category : 'system';
    const status = ['success', 'info', 'warning', 'error'].includes(input.status)
      ? input.status
      : 'info';
    const actorRole = ['developer', 'admin', 'officer', 'user', 'system'].includes(input.actorRole)
      ? input.actorRole
      : actorCtx.actorRole;

    const entry = {
      id,
      timestamp,
      createdAtMs,
      dateKey,
      category,
      module: cleanText(input.module, 80) || (CATEGORY_META[category]?.labelEn || 'System'),
      action: cleanText(input.action, 120) || 'Action',
      status,
      actor: cleanText(input.actor, 140) || actorCtx.actor,
      actorRole
    };

    const target = cleanText(input.target, 160);
    if (target) entry.target = target;

    const details = cleanText(input.details, 600);
    if (details) entry.details = details;

    const source = cleanText(input.source || detectRuntimeSource(), 80);
    if (source) entry.source = source;

    if (input.meta && typeof input.meta === 'object') {
      const meta = {};
      const mapFields = {
        clockNumber: 60,
        zone: 120,
        client: 140,
        count: 40,
        method: 80,
        note: 240,
        device: 80
      };
      Object.keys(mapFields).forEach((key) => {
        const val = cleanText(input.meta[key], mapFields[key]);
        if (val) meta[key] = val;
      });
      if (Object.keys(meta).length > 0) entry.meta = meta;
    }

    if (!mlogState.logs.length) {
      mlogState.logs = loadLocalLogs();
    }
    mlogState.logs = mergeLogs([entry], mlogState.logs);
    saveLocalLogs(mlogState.logs);
    enqueuePendingLogId(entry.id);

    recordMasterlogToFirestore(entry)
      .then((saved) => {
        if (saved && saved.id) {
          dequeuePendingLogIds([entry.id]);
          if (loadPendingLogIds().length === 0) {
            mlogState.cloudStatus = 'synced';
            mlogState.lastSyncAt = new Date();
          }
          updateSyncStatusBadge();
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('g4s:masterlogs-updated'));
          }
        } else {
          mlogState.cloudStatus = 'local_only';
          updateSyncStatusBadge();
        }
      })
      .catch(() => {
        mlogState.cloudStatus = 'local_only';
        updateSyncStatusBadge();
      });

    window.dispatchEvent(new CustomEvent('g4s:masterlogs-updated'));

    if (isMasterlogsViewVisible() && isDeveloperLoggedIn()) {
      applyFiltersAndRender();
    }
    return entry;
  } catch (err) {
    console.warn('Masterlog record skipped:', err);
    return null;
  }
}

if (typeof window !== 'undefined') {
  window.g4sRecordMasterlog = recordMasterlog;
}

function isMasterlogsViewVisible() {
  return Boolean(mlogEls.root && !mlogEls.root.classList.contains('hidden'));
}

function getCategoryLabel(cat) {
  const meta = CATEGORY_META[cat] || CATEGORY_META.system;
  return getCurrentLang() === 'bn' ? meta.labelBn : meta.labelEn;
}

function getStatusLabel(status) {
  if (status === 'success') return t('mlog.status.success') || 'Success';
  if (status === 'warning') return t('mlog.status.warning') || 'Warning';
  if (status === 'error') return t('mlog.status.error') || 'Error';
  return t('mlog.status.info') || 'Info';
}

function showMlogBanner(message, isError = false, { autoDismissMs = 0 } = {}) {
  if (!mlogEls.banner || !mlogEls.bannerText) return;
  mlogEls.bannerText.textContent = message;
  mlogEls.banner.classList.remove('hidden', 'is-error', 'is-success');
  mlogEls.banner.classList.add(isError ? 'is-error' : 'is-success');
  if (autoDismissMs > 0) {
    setTimeout(() => {
      if (mlogEls.banner && mlogEls.bannerText?.textContent === message) {
        mlogEls.banner.classList.add('hidden');
      }
    }, autoDismissMs);
  }
}

function hideMlogBanner() {
  if (mlogEls.banner) mlogEls.banner.classList.add('hidden');
}

function setMlogGatePinVisible(visible) {
  if (!mlogEls.gatePin || !mlogEls.gatePinToggle) return;
  mlogEls.gatePin.type = visible ? 'text' : 'password';
  mlogEls.gatePinToggle.setAttribute('aria-pressed', visible ? 'true' : 'false');
  mlogEls.gatePinToggle.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
  const openIcon = mlogEls.gatePinToggle.querySelector('.ata-eye-open');
  const closedIcon = mlogEls.gatePinToggle.querySelector('.ata-eye-closed');
  if (openIcon) openIcon.classList.toggle('hidden', visible);
  if (closedIcon) closedIcon.classList.toggle('hidden', !visible);
}

export function renderMasterlogsAuthGate() {
  const isLoggedIn = isDeveloperLoggedIn();
  const activeUser = typeof getActiveAdminUser === 'function' ? getActiveAdminUser() : null;

  if (mlogEls.adminGate) {
    mlogEls.adminGate.classList.toggle('hidden', isLoggedIn);
  }
  if (mlogEls.authContent) {
    mlogEls.authContent.classList.toggle('hidden', !isLoggedIn);
  }
  if (mlogEls.headerActions) {
    mlogEls.headerActions.classList.toggle('hidden', !isLoggedIn);
  }
  if (mlogEls.headerUserBadge && mlogEls.headerUserName) {
    mlogEls.headerUserBadge.classList.toggle('hidden', !isLoggedIn);
    if (isLoggedIn && activeUser) {
      mlogEls.headerUserName.textContent =
        activeUser.displayName || activeUser.username || 'developer';
    }
  }
  const gateBackLink = document.getElementById('mlog-gate-back-link');
  if (gateBackLink) {
    const hasOfficerSession = Boolean(loadPersistentSessionSync(STORAGE_OFFICER_SESSION_KEY)?.personnelCode);
    gateBackLink.setAttribute('href', hasOfficerSession ? '#tools' : '#tools-attendance');
    const lbl = gateBackLink.querySelector('span');
    if (lbl) {
      lbl.textContent = hasOfficerSession ? (t('tools.att.backBtn') || 'Back to Tools') : 'Back to Officer Login';
    }
  }
}

let masterlogsRealtimeUnsubscribe = null;

function stopMasterlogsRealtimeSync() {
  if (typeof masterlogsRealtimeUnsubscribe === 'function') {
    try {
      masterlogsRealtimeUnsubscribe();
    } catch (_) {
      // Ignore cleanup error
    }
  }
  masterlogsRealtimeUnsubscribe = null;
}

function startMasterlogsRealtimeSync() {
  if (!isDeveloperLoggedIn()) {
    stopMasterlogsRealtimeSync();
    return;
  }
  if (masterlogsRealtimeUnsubscribe) return;
  masterlogsRealtimeUnsubscribe = subscribeToMasterlogsInFirestore(
    { maxResults: 250 },
    (cloudItems) => {
      if (!isDeveloperLoggedIn()) {
        stopMasterlogsRealtimeSync();
        return;
      }
      if (!mlogState.logs.length) {
        mlogState.logs = loadLocalLogs();
      }
      const cloudIds = (cloudItems || []).map((item) => item.id).filter(Boolean);
      if (cloudIds.length > 0) {
        dequeuePendingLogIds(cloudIds);
      }
      mlogState.logs = mergeLogs(cloudItems, mlogState.logs);
      saveLocalLogs(mlogState.logs);
      mlogState.cloudStatus = loadPendingLogIds().length > 0 ? 'local_only' : 'synced';
      mlogState.lastSyncAt = new Date();
      if (isMasterlogsViewVisible()) {
        applyFiltersAndRender();
      } else {
        updateSyncStatusBadge();
      }
      window.dispatchEvent(new CustomEvent('g4s:masterlogs-updated'));
    },
    () => {
      mlogState.cloudStatus = 'local_only';
      updateSyncStatusBadge();
    }
  );
}

export async function refreshMasterlogsData({ forceCloud = true } = {}) {
  if (!mlogState.logs.length) {
    mlogState.logs = loadLocalLogs();
  }
  renderMasterlogsAuthGate();
  if (!isDeveloperLoggedIn()) {
    stopMasterlogsRealtimeSync();
    return;
  }

  startMasterlogsRealtimeSync();

  if (forceCloud && !mlogState.loadingCloud) {
    mlogState.loadingCloud = true;
    if (mlogEls.syncBtn) mlogEls.syncBtn.disabled = true;
    updateSyncStatusBadge();

    try {
      const res = await listMasterlogsResultFromFirestore({ maxResults: 300 });
      if (res.ok) {
        const knownCloudIds = new Set(res.items.map((item) => item.id).filter(Boolean));
        if (knownCloudIds.size > 0) {
          dequeuePendingLogIds(Array.from(knownCloudIds));
        }
        await flushPendingMasterlogsToFirestore({ knownCloudIds });
        mlogState.logs = mergeLogs(res.items, mlogState.logs);
        saveLocalLogs(mlogState.logs);
        mlogState.cloudStatus = loadPendingLogIds().length > 0 ? 'local_only' : 'synced';
        mlogState.lastSyncAt = new Date();
      } else {
        mlogState.cloudStatus = 'local_only';
      }
    } catch (_) {
      mlogState.cloudStatus = 'local_only';
    } finally {
      mlogState.loadingCloud = false;
      if (mlogEls.syncBtn) mlogEls.syncBtn.disabled = false;
    }
  }

  applyFiltersAndRender();
  window.dispatchEvent(new CustomEvent('g4s:masterlogs-updated'));
}

function getFilteredLogs() {
  const { search, category, status, dateFrom, dateTo } = mlogState.filters;
  const q = String(search || '').trim().toLowerCase();

  return mlogState.logs.filter((item) => {
    if (category && category !== 'all' && item.category !== category) return false;
    if (status && status !== 'all' && item.status !== status) return false;
    if (dateFrom && item.dateKey && item.dateKey < dateFrom) return false;
    if (dateTo && item.dateKey && item.dateKey > dateTo) return false;

    if (q) {
      const metaText = item.meta ? Object.values(item.meta).join(' ') : '';
      const haystack = `${item.module || ''} ${item.action || ''} ${item.actor || ''} ${item.actorRole || ''} ${item.target || ''} ${item.details || ''} ${item.dateKey || ''} ${metaText}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

function updateKpis(allLogs, filteredLogs) {
  const todayKey = getLocalDateKey(Date.now());
  const todayCount = allLogs.filter((item) => item.dateKey === todayKey).length;
  const modulesSet = new Set(allLogs.map((item) => item.module || item.category).filter(Boolean));
  const alertsCount = allLogs.filter(
    (item) => item.status === 'error' || item.status === 'warning'
  ).length;

  if (mlogEls.kpiTotal) mlogEls.kpiTotal.textContent = String(allLogs.length);
  if (mlogEls.kpiToday) mlogEls.kpiToday.textContent = String(todayCount);
  if (mlogEls.kpiModules) mlogEls.kpiModules.textContent = String(modulesSet.size);
  if (mlogEls.kpiAlerts) mlogEls.kpiAlerts.textContent = String(alertsCount);

  if (mlogEls.countLabel) {
    const showing = Math.min(filteredLogs.length, mlogState.visibleLimit);
    const total = filteredLogs.length;
    mlogEls.countLabel.textContent =
      t('mlog.showingCount', { shown: showing, total }) ||
      `Showing ${showing} of ${total} matching records`;
  }

  updateSyncStatusBadge();
}

function renderLogsTable() {
  if (!mlogEls.tbody || !mlogEls.empty) return;
  const filtered = mlogState.filtered;
  const slice = filtered.slice(0, mlogState.visibleLimit);

  if (slice.length === 0) {
    mlogEls.tbody.replaceChildren();
    mlogEls.empty.classList.remove('hidden');
    if (mlogEls.loadMoreBtn) mlogEls.loadMoreBtn.classList.add('hidden');
    return;
  }

  mlogEls.empty.classList.add('hidden');

  const rowsHtml = slice
    .map((item) => {
      const dt = formatDisplayDateTime(item.createdAtMs, item.timestamp);
      const catMeta = CATEGORY_META[item.category] || CATEGORY_META.system;
      const catLabel = getCategoryLabel(item.category);
      const statusLabel = getStatusLabel(item.status);
      const roleLabel = String(item.actorRole || 'user').toUpperCase();
      const targetStr = item.target || item.meta?.clockNumber || '--';
      const detailsStr = item.details || '--';

      return `
        <tr class="mlog-row" data-log-id="${escapeHtml(item.id)}" tabindex="0" role="button" aria-label="Inspect ${escapeHtml(item.action)}">
          <td data-label="Time & Date">
            <div class="mlog-time-cell">
              <strong class="mlog-mono">${escapeHtml(dt.timePart)}</strong>
              <span>${escapeHtml(dt.datePart)}</span>
            </div>
          </td>
          <td data-label="Module">
            <span class="mlog-cat-badge is-${escapeHtml(catMeta.tone)}">${escapeHtml(catLabel)}</span>
            <div class="mlog-sub-meta">${escapeHtml(item.module || '')}</div>
          </td>
          <td data-label="Action">
            <div class="mlog-action-cell">
              <strong>${escapeHtml(item.action)}</strong>
              <span class="mlog-status-badge is-${escapeHtml(item.status)}">${escapeHtml(statusLabel)}</span>
            </div>
          </td>
          <td data-label="Actor">
            <div class="mlog-actor-cell">
              <strong>${escapeHtml(item.actor || 'Dashboard User')}</strong>
              <span class="mlog-role-tag">${escapeHtml(roleLabel)}</span>
            </div>
          </td>
          <td data-label="Target">
            <span class="mlog-target-pill">${escapeHtml(targetStr)}</span>
          </td>
          <td data-label="Details">
            <p class="mlog-details-preview">${escapeHtml(detailsStr)}</p>
          </td>
        </tr>
      `;
    })
    .join('');

  mlogEls.tbody.innerHTML = rowsHtml;

  if (mlogEls.loadMoreBtn) {
    const hasMore = filtered.length > mlogState.visibleLimit;
    mlogEls.loadMoreBtn.classList.toggle('hidden', !hasMore);
    if (hasMore) {
      mlogEls.loadMoreBtn.textContent = `Show More (${filtered.length - mlogState.visibleLimit} remaining)`;
    }
  }
}

function applyFiltersAndRender() {
  mlogState.filtered = getFilteredLogs();
  updateKpis(mlogState.logs, mlogState.filtered);
  renderLogsTable();
}

function openDetailModal(logId) {
  const item = mlogState.logs.find((entry) => entry.id === logId);
  if (!item || !mlogEls.detailModal || !mlogEls.detailBody) return;
  mlogState.selectedLogId = logId;

  const dt = formatDisplayDateTime(item.createdAtMs, item.timestamp);
  const metaRows = item.meta
    ? Object.entries(item.meta)
        .filter(([, v]) => v)
        .map(
          ([k, v]) =>
            `<div class="mlog-meta-item"><span>${escapeHtml(k)}</span><strong>${escapeHtml(v)}</strong></div>`
        )
        .join('')
    : '';

  mlogEls.detailBody.innerHTML = `
    <div class="mlog-detail-grid">
      <div><span>Record ID</span><strong class="mlog-mono">${escapeHtml(item.id)}</strong></div>
      <div><span>Timestamp</span><strong class="mlog-mono">${escapeHtml(dt.datePart)} · ${escapeHtml(dt.timePart)}</strong></div>
      <div><span>Category</span><strong>${escapeHtml(getCategoryLabel(item.category))}</strong></div>
      <div><span>Module</span><strong>${escapeHtml(item.module || '--')}</strong></div>
      <div><span>Action</span><strong>${escapeHtml(item.action)}</strong></div>
      <div><span>Status</span><strong class="mlog-status-text is-${escapeHtml(item.status)}">${escapeHtml(getStatusLabel(item.status))}</strong></div>
      <div><span>Actor</span><strong>${escapeHtml(item.actor || '--')}</strong></div>
      <div><span>Role</span><strong>${escapeHtml(String(item.actorRole || 'user').toUpperCase())}</strong></div>
      <div><span>Target</span><strong>${escapeHtml(item.target || '--')}</strong></div>
      <div><span>Source</span><strong>${escapeHtml(item.source || 'web')}</strong></div>
    </div>
    <div class="mlog-detail-desc">
      <span>Record Summary</span>
      <p>${escapeHtml(item.details || 'No additional description recorded.')}</p>
    </div>
    ${
      metaRows
        ? `<div class="mlog-detail-meta"><span>Metadata</span><div class="mlog-meta-grid">${metaRows}</div></div>`
        : ''
    }
  `;

  mlogEls.detailModal.classList.remove('hidden');
}

function closeDetailModal() {
  mlogState.selectedLogId = '';
  if (mlogEls.detailModal) mlogEls.detailModal.classList.add('hidden');
}

async function exportMasterlogsCsv(mode = 'download') {
  const rows = mlogState.filtered;
  if (!rows.length) {
    showMlogBanner('No matching Masterlogs records to export.', true, { autoDismissMs: 3000 });
    return;
  }

  const headers = [
    'ID',
    'Timestamp',
    'Date',
    'Category',
    'Module',
    'Action',
    'Status',
    'Actor',
    'Actor Role',
    'Target',
    'Details',
    'Source',
    'Clock Number',
    'Zone / Client',
    'Note'
  ];

  const csvCell = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const lines = [headers.map(csvCell).join(',')];

  rows.forEach((item) => {
    lines.push(
      [
        item.id,
        item.timestamp,
        item.dateKey,
        getCategoryLabel(item.category),
        item.module || '',
        item.action || '',
        item.status || '',
        item.actor || '',
        item.actorRole || '',
        item.target || '',
        item.details || '',
        item.source || '',
        item.meta?.clockNumber || '',
        item.meta?.zone || item.meta?.client || '',
        item.meta?.note || ''
      ]
        .map(csvCell)
        .join(',')
    );
  });

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;'
  });
  const fileName = `G4S_Cumilla_Masterlogs_${getLocalDateKey(Date.now())}.csv`;
  const pdfProg = window.G4SPdfProgress;
  if (pdfProg && typeof pdfProg.deliverFile === 'function') {
    await pdfProg.deliverFile({
      mode,
      blob,
      fileName,
      mimeType: 'text/csv',
      title: 'G4S Cumilla Masterlogs CSV',
      text: `Masterlogs CSV (${rows.length} records)`
    });
  } else {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  recordMasterlog({
    category: 'masterlogs',
    module: 'Masterlogs',
    action: mode === 'share' ? 'Share Masterlogs CSV' : 'Export Masterlogs CSV',
    status: 'success',
    target: fileName,
    details: `${mode === 'share' ? 'Shared' : 'Exported'} ${rows.length} Masterlog records to CSV.`,
    meta: { count: String(rows.length), method: 'csv' }
  });
}

function buildMasterlogsPrintSheet() {
  if (!mlogEls.printSheet) return;
  const rows = mlogState.filtered.slice(0, 350);
  const activeAdmin = typeof getActiveAdminUser === 'function' ? getActiveAdminUser() : null;
  const generatedBy = activeAdmin
    ? `${activeAdmin.displayName || activeAdmin.username} (${activeAdmin.username})`
    : 'Admin';
  const generatedAt = new Date().toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });

  const tableRowsHtml = rows
    .map((item, idx) => {
      const dt = formatDisplayDateTime(item.createdAtMs, item.timestamp);
      return `
        <tr>
          <td>${idx + 1}</td>
          <td>${escapeHtml(dt.datePart)}<br/><small>${escapeHtml(dt.timePart)}</small></td>
          <td>${escapeHtml(getCategoryLabel(item.category))}<br/><small>${escapeHtml(item.module || '')}</small></td>
          <td><strong>${escapeHtml(item.action)}</strong><br/><small>${escapeHtml(getStatusLabel(item.status))}</small></td>
          <td>${escapeHtml(item.actor || '--')}<br/><small>${escapeHtml(String(item.actorRole || '').toUpperCase())}</small></td>
          <td>${escapeHtml(item.target || item.meta?.clockNumber || '--')}</td>
          <td>${escapeHtml(item.details || '--')}</td>
        </tr>
      `;
    })
    .join('');

  mlogEls.printSheet.innerHTML = `
    <div class="mlog-print-doc">
      <div class="mlog-print-header">
        <div class="mlog-print-brand">
          <img src="${G4S_LOGO_SRC}" alt="G4S Logo" class="mlog-print-logo" />
          <div>
            <h2>G4S Secure Solutions · Cumilla Branch</h2>
            <p>Masterlogs Audit Report — Complete System &amp; Operations Activity</p>
          </div>
        </div>
        <div class="mlog-print-meta">
          <div><strong>Generated:</strong> ${escapeHtml(generatedAt)}</div>
          <div><strong>Admin:</strong> ${escapeHtml(generatedBy)}</div>
          <div><strong>Records:</strong> ${rows.length}${mlogState.filtered.length > 350 ? ` (of ${mlogState.filtered.length})` : ''}</div>
        </div>
      </div>
      <table class="mlog-print-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Date / Time</th>
            <th>Module</th>
            <th>Action</th>
            <th>Actor</th>
            <th>Target</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody>${tableRowsHtml || '<tr><td colspan="7">No records matched the active filters.</td></tr>'}</tbody>
      </table>
    </div>
  `;
}

function handlePrintMasterlogs() {
  if (!mlogState.filtered.length) {
    showMlogBanner('No matching Masterlogs records to print.', true, { autoDismissMs: 3000 });
    return;
  }
  buildMasterlogsPrintSheet();
  recordMasterlog({
    category: 'masterlogs',
    module: 'Masterlogs',
    action: 'Print / PDF Masterlogs Report',
    status: 'info',
    target: `${mlogState.filtered.length} records`,
    details: `Prepared printable Masterlogs report with ${mlogState.filtered.length} records.`,
    meta: { count: String(mlogState.filtered.length), method: 'print' }
  });

  document.body.classList.add('print-masterlogs-report');
  const cleanup = () => {
    document.body.classList.remove('print-masterlogs-report');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);

  if (window.AndroidAppBridge && typeof window.AndroidAppBridge.printPage === 'function') {
    try {
      window.AndroidAppBridge.printPage('G4S_Cumilla_Masterlogs_Report');
      setTimeout(cleanup, 1200);
      return;
    } catch (_) {
      // Fall through to window.print
    }
  }

  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1200);
  }, 80);
}

function handleClearLocalCache() {
  if (!mlogEls.clearModal) return;
  mlogEls.clearModal.classList.remove('hidden');
}

function confirmClearLocalCache() {
  if (mlogEls.clearModal) mlogEls.clearModal.classList.add('hidden');
  const prevCount = mlogState.logs.length;
  mlogState.logs = [];
  saveLocalLogs([]);
  recordMasterlog({
    category: 'masterlogs',
    module: 'Masterlogs',
    action: 'Clear Device Masterlogs Cache',
    status: 'warning',
    target: 'Local Audit Cache',
    details: `Cleared ${prevCount} cached local Masterlog records from this device. Cloud Firestore records remain preserved.`,
    meta: { count: String(prevCount) }
  });
  applyFiltersAndRender();
  showMlogBanner('Device Masterlogs cache cleared. Refresh to pull cloud records.', false, {
    autoDismissMs: 3200
  });
}

export function refreshMasterlogsLanguage() {
  if (!mlogState.initialized) return;
  renderMasterlogsAuthGate();
  applyFiltersAndRender();
}

export function initMasterlogsModule(portalRef) {
  if (mlogState.initialized) return;
  mlogState.initialized = true;
  mlogState.portalRef = portalRef || null;
  mlogState.logs = loadLocalLogs();

  mlogEls.root = $('tools-masterlogs-view');
  if (!mlogEls.root) return;

  mlogEls.headerActions = $('mlog-header-actions');
  mlogEls.headerUserBadge = $('mlog-header-auth-badge');
  mlogEls.headerUserName = $('mlog-header-user-name');
  mlogEls.signoutBtn = $('mlog-signout-btn');
  mlogEls.banner = $('mlog-banner');
  mlogEls.bannerText = $('mlog-banner-text');

  mlogEls.adminGate = $('mlog-admin-gate');
  mlogEls.gateForm = $('mlog-gate-login-form');
  mlogEls.gateUsername = $('mlog-gate-username');
  mlogEls.gatePin = $('mlog-gate-pin');
  mlogEls.gatePinToggle = $('mlog-gate-pin-toggle');
  mlogEls.authContent = $('mlog-authenticated-content');

  mlogEls.kpiTotal = $('mlog-kpi-total');
  mlogEls.kpiToday = $('mlog-kpi-today');
  mlogEls.kpiModules = $('mlog-kpi-modules');
  mlogEls.kpiAlerts = $('mlog-kpi-alerts');

  mlogEls.filterSearch = $('mlog-filter-search');
  mlogEls.filterCategory = $('mlog-filter-category');
  mlogEls.filterStatus = $('mlog-filter-status');
  mlogEls.filterFrom = $('mlog-filter-from');
  mlogEls.filterTo = $('mlog-filter-to');
  mlogEls.filterReset = $('mlog-filter-reset');

  mlogEls.syncBtn = $('mlog-sync-btn');
  mlogEls.syncStatus = $('mlog-sync-status');
  mlogEls.shareBtn = $('mlog-share-btn');
  mlogEls.printBtn = $('mlog-print-btn');
  mlogEls.csvBtn = $('mlog-csv-btn');
  mlogEls.clearLocalBtn = $('mlog-clear-local-btn');
  mlogEls.countLabel = $('mlog-count-label');
  mlogEls.tbody = $('mlog-tbody');
  mlogEls.empty = $('mlog-empty');
  mlogEls.loadMoreBtn = $('mlog-load-more-btn');
  mlogEls.printSheet = $('mlog-print-sheet');

  mlogEls.detailModal = $('mlog-detail-modal');
  mlogEls.detailBody = $('mlog-detail-body');
  mlogEls.detailCloseX = $('mlog-detail-close-x');
  mlogEls.detailCloseBtn = $('mlog-detail-close-btn');

  mlogEls.clearModal = $('mlog-clear-modal');
  mlogEls.clearCancelBtn = $('mlog-clear-cancel-btn');
  mlogEls.clearConfirmBtn = $('mlog-clear-confirm-btn');

  if (mlogEls.gatePinToggle && mlogEls.gatePin) {
    mlogEls.gatePinToggle.addEventListener('click', () => {
      setMlogGatePinVisible(mlogEls.gatePin.type === 'password');
    });
  }

  if (mlogEls.gateForm) {
    mlogEls.gateForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideMlogBanner();
      const rawUser = String(mlogEls.gateUsername?.value || '').trim();
      const pin = String(mlogEls.gatePin?.value || '');
      const res = await authenticateAdminUser(rawUser, pin);
      if (!res.ok) {
        recordMasterlog({
          category: 'auth_users',
          module: 'Masterlogs Auth',
          action: 'Failed Masterlogs Developer Login',
          status: 'error',
          actor: rawUser || 'Unknown',
          actorRole: 'developer',
          target: 'Masterlogs',
          details: res.message || 'Invalid credentials.'
        });
        showMlogBanner(res.message || 'Invalid username or password.', true);
        return;
      }

      if (String(res.user?.role || '').toLowerCase() !== 'developer') {
        recordMasterlog({
          category: 'auth_users',
          module: 'Masterlogs Auth',
          action: 'Blocked Masterlogs Access (Non-Developer)',
          status: 'warning',
          actor: `${res.user?.displayName || res.user?.username || rawUser} (${res.user?.username || rawUser})`,
          actorRole: 'admin',
          target: 'Masterlogs',
          details: 'Admin credentials cannot access Developer-only Masterlogs.'
        });
        showMlogBanner('Developer access required. Admin accounts cannot open Masterlogs.', true);
        return;
      }

      setMlogGatePinVisible(false);
      if (mlogEls.gatePin) mlogEls.gatePin.value = '';
      await setAttendanceAdminSession(res.user);
      recordMasterlog({
        category: 'auth_users',
        module: 'Masterlogs Auth',
        action: 'Developer Login (Masterlogs)',
        status: 'success',
        actor: `${res.user.displayName || res.user.username} (${res.user.username})`,
        actorRole: 'developer',
        target: 'Masterlogs',
        details: 'Developer authenticated for Masterlogs access.'
      });
      await refreshMasterlogsData({ forceCloud: true });
      showMlogBanner(
        t('ata.auth.msgSignedIn', { user: res.user.displayName || res.user.username }) ||
          'Signed in to Masterlogs.',
        false,
        { autoDismissMs: 2800 }
      );
    });
  }

  if (mlogEls.signoutBtn) {
    mlogEls.signoutBtn.addEventListener('click', () => {
      if (typeof window.g4sRequestSignOut === 'function') {
        window.g4sRequestSignOut();
        return;
      }
      const prevRole = getActiveAdminUser()?.role === 'developer' ? 'developer' : 'admin';
      recordMasterlog({
        category: 'auth_users',
        module: 'Masterlogs Auth',
        action: 'Developer Sign-Out (Masterlogs)',
        status: 'info',
        actorRole: prevRole,
        target: 'Masterlogs',
        details: 'Developer signed out from Masterlogs session.'
      });
      signOutAttendanceAdmin();
      renderMasterlogsAuthGate();
      showMlogBanner('Signed out of Developer session.', false, { autoDismissMs: 2800 });
    });
  }

  const onFilterChange = () => {
    mlogState.visibleLimit = PAGE_SIZE;
    mlogState.filters.search = String(mlogEls.filterSearch?.value || '');
    mlogState.filters.category = String(mlogEls.filterCategory?.value || 'all');
    mlogState.filters.status = String(mlogEls.filterStatus?.value || 'all');
    mlogState.filters.dateFrom = String(mlogEls.filterFrom?.value || '');
    mlogState.filters.dateTo = String(mlogEls.filterTo?.value || '');
    applyFiltersAndRender();
  };

  if (mlogEls.filterSearch) mlogEls.filterSearch.addEventListener('input', onFilterChange);
  if (mlogEls.filterCategory) mlogEls.filterCategory.addEventListener('change', onFilterChange);
  if (mlogEls.filterStatus) mlogEls.filterStatus.addEventListener('change', onFilterChange);
  if (mlogEls.filterFrom) mlogEls.filterFrom.addEventListener('change', onFilterChange);
  if (mlogEls.filterTo) mlogEls.filterTo.addEventListener('change', onFilterChange);

  if (mlogEls.filterReset) {
    mlogEls.filterReset.addEventListener('click', () => {
      if (mlogEls.filterSearch) mlogEls.filterSearch.value = '';
      if (mlogEls.filterCategory) mlogEls.filterCategory.value = 'all';
      if (mlogEls.filterStatus) mlogEls.filterStatus.value = 'all';
      if (mlogEls.filterFrom) mlogEls.filterFrom.value = '';
      if (mlogEls.filterTo) mlogEls.filterTo.value = '';
      onFilterChange();
    });
  }

  if (mlogEls.syncBtn) {
    mlogEls.syncBtn.addEventListener('click', () => refreshMasterlogsData({ forceCloud: true }));
  }
  if (mlogEls.shareBtn) mlogEls.shareBtn.addEventListener('click', () => void exportMasterlogsCsv('share'));
  if (mlogEls.printBtn) mlogEls.printBtn.addEventListener('click', handlePrintMasterlogs);
  if (mlogEls.csvBtn) mlogEls.csvBtn.addEventListener('click', () => void exportMasterlogsCsv('download'));
  if (mlogEls.clearLocalBtn) mlogEls.clearLocalBtn.addEventListener('click', handleClearLocalCache);

  if (mlogEls.clearCancelBtn) {
    mlogEls.clearCancelBtn.addEventListener('click', () => mlogEls.clearModal?.classList.add('hidden'));
  }
  if (mlogEls.clearConfirmBtn) {
    mlogEls.clearConfirmBtn.addEventListener('click', confirmClearLocalCache);
  }
  if (mlogEls.clearModal) {
    mlogEls.clearModal.addEventListener('click', (e) => {
      if (e.target === mlogEls.clearModal) mlogEls.clearModal.classList.add('hidden');
    });
  }

  if (mlogEls.loadMoreBtn) {
    mlogEls.loadMoreBtn.addEventListener('click', () => {
      mlogState.visibleLimit += PAGE_SIZE;
      renderLogsTable();
    });
  }

  if (mlogEls.tbody) {
    mlogEls.tbody.addEventListener('click', (e) => {
      const row = e.target.closest('tr[data-log-id]');
      if (row && row.dataset.logId) openDetailModal(row.dataset.logId);
    });
    mlogEls.tbody.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        const row = e.target.closest('tr[data-log-id]');
        if (row && row.dataset.logId) {
          e.preventDefault();
          openDetailModal(row.dataset.logId);
        }
      }
    });
  }

  if (mlogEls.detailCloseX) mlogEls.detailCloseX.addEventListener('click', closeDetailModal);
  if (mlogEls.detailCloseBtn) mlogEls.detailCloseBtn.addEventListener('click', closeDetailModal);
  if (mlogEls.detailModal) {
    mlogEls.detailModal.addEventListener('click', (e) => {
      if (e.target === mlogEls.detailModal) closeDetailModal();
    });
  }

  const syncMasterlogsAuthState = () => {
    renderMasterlogsAuthGate();
    if (isDeveloperLoggedIn()) {
      startMasterlogsRealtimeSync();
      if (isMasterlogsViewVisible()) {
        refreshMasterlogsData({ forceCloud: true });
      } else {
        flushPendingMasterlogsToFirestore().catch(() => {});
      }
    } else {
      stopMasterlogsRealtimeSync();
    }
  };

  window.addEventListener('g4s:admin-auth-changed', syncMasterlogsAuthState);
  window.addEventListener('g4s:admin-session-restored', syncMasterlogsAuthState);
  window.addEventListener('g4s:officer-auth-changed', renderMasterlogsAuthGate);
  window.addEventListener('g4s:officer-session-restored', renderMasterlogsAuthGate);
  window.addEventListener('online', () => {
    flushPendingMasterlogsToFirestore()
      .then(() => {
        if (isDeveloperLoggedIn()) {
          startMasterlogsRealtimeSync();
        }
      })
      .catch(() => {});
  });
  window.addEventListener('storage', (e) => {
    if (e.key === 'g4s_ata_active_user_v1') {
      syncMasterlogsAuthState();
    } else if (e.key === STORAGE_OFFICER_SESSION_KEY) {
      renderMasterlogsAuthGate();
    }
  });

  if (typeof window !== 'undefined') {
    window.g4sMasterlogsApi = {
      getLogs: () => {
        if (!mlogState.logs.length) mlogState.logs = loadLocalLogs();
        return mlogState.logs.slice();
      },
      syncLogs: async (opts = { forceCloud: true }) => {
        await refreshMasterlogsData(opts);
        return mlogState.logs.slice();
      },
      flushPending: () => flushPendingMasterlogsToFirestore(),
      getPendingCount: () => loadPendingLogIds().length,
      openDetail: (logId) => openDetailModal(logId),
      isSyncing: () => mlogState.loadingCloud,
      getCloudStatus: () => mlogState.cloudStatus,
      getLastSyncAt: () => mlogState.lastSyncAt,
      getCategoryMeta: (cat) => CATEGORY_META[cat] || CATEGORY_META.system,
      getCategoryLabel: (cat) => getCategoryLabel(cat),
      getStatusLabel: (status) => getStatusLabel(status),
      formatDisplayDateTime: (ms, iso) => formatDisplayDateTime(ms, iso)
    };
  }

  renderMasterlogsAuthGate();
  applyFiltersAndRender();
  if (isDeveloperLoggedIn()) {
    startMasterlogsRealtimeSync();
  }
  flushPendingMasterlogsToFirestore().catch(() => {});
  window.dispatchEvent(new CustomEvent('g4s:masterlogs-updated'));
}
