/**
 * Provident Fund Inclusion Portal — Frontend Logic (Vanilla JavaScript)
 *
 * STEP 4 OF DEPLOYMENT:
 * Replace the placeholder string below with your deployed Google Apps Script Web App URL
 * (it ends with /exec). Example:
 * const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycb.../exec';
 */
import {
  t,
  getSavedLang,
  getCurrentLang,
  setCurrentLangState,
  applyDomTranslations
} from './i18n.js';
import {
  initAttendanceModule,
  refreshAttendanceLanguage,
  isOfficerLoggedIn,
  getActiveOfficerUser,
  waitForOfficerSessionRestore,
  showAttendanceLoginNotice,
  refreshOfficerProfileView,
  syncOfficerProfileFromFirestore,
  changeOfficerPin,
  signOutOfficer
} from './attendance.js';
import {
  initAttendanceAdminModule,
  refreshAttendanceAdminData,
  refreshAttendanceAdminLanguage,
  isAttendanceAdminLoggedIn,
  isDeveloperLoggedIn,
  getActiveAdminUser,
  waitForAdminSessionRestore,
  refreshAdminToolsProfileView,
  changeAdminPin,
  signOutAttendanceAdmin,
  getGuardLocalSnapshot
} from './attendanceAdmin.js';
import {
  seedAdminUserInFirestore,
  seedDeveloperUserInFirestore,
  testConnection,
  subscribeToLatestAppNotifications,
  subscribeToBrimpStaffInFirestore
} from './src/firebaseClient.ts';
import {
  findMatchedBrimpStaff,
  getBanglaBalanceSummary
} from './src/brimp/brimpMatch.ts';
import {
  initPfExportModule,
  refreshPfExportLanguage
} from './pfExport.js';
import {
  initRecruitmentBillModule,
  refreshRecruitmentBillLanguage
} from './recruitmentBill.js';
import {
  initNominalRollModule,
  refreshNominalRollLanguage
} from './nominalRoll.js';
import {
  initScriptRunnerModule,
  refreshScriptRunnerLanguage
} from './scriptRunner.js';
import {
  initSheetTabsModule,
  refreshSheetTabsLanguage
} from './sheetTabs.js';
import {
  initMushakChallanModule,
  refreshMushakChallanLanguage
} from './mushakChallan.js';
import {
  initPdfLibraryModule,
  refreshPdfLibraryLanguage
} from './pdfLibrary.js';
import {
  initDeadlineRemindersModule,
  refreshDeadlineRemindersLanguage
} from './deadlineReminders.js';
import {
  initGuardInfoModule,
  refreshGuardInfoLanguage
} from './guardInfo.js';
import {
  initWagesModule,
  refreshWagesLanguage
} from './wages.js';
import {
  initClearanceCertModule,
  refreshClearanceCertLanguage
} from './clearanceCert.js';
import {
  initApplicationsModule,
  refreshApplicationsLanguage
} from './applications.js';
import {
  initFinanceModule,
  refreshFinanceLanguage
} from './finance.js';
import {
  initSmartFeedbackToasts
} from './feedbackToast.js';
import {
  initPdfProgressSystem
} from './pdfProgress.js';
import {
  initTrainingModule,
  refreshTrainingLanguage
} from './training.js';
import {
  initMasterlogsModule,
  refreshMasterlogsData,
  refreshMasterlogsLanguage,
  recordMasterlog
} from './masterlogs.js';

let brimpMounted = false;
let brimpMountPromise = null;
let brimpMountMod = null;
let brimpStaffMenuMap = null;
let brimpStaffMenuUnsub = null;

function getCachedBrimpStaffMap() {
  if (brimpStaffMenuMap && typeof brimpStaffMenuMap === 'object') {
    return brimpStaffMenuMap;
  }
  try {
    const raw = localStorage.getItem('g4s_imprest_staff_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        brimpStaffMenuMap = parsed;
        return parsed;
      }
    }
  } catch (_) {}
  return {};
}

function getMatchedBrimpAccountForCurrentUser() {
  if (isDeveloperLoggedIn()) return null;
  const user = getCurrentBrimpDevUser();
  if (!user) return null;
  return findMatchedBrimpStaff(getCachedBrimpStaffMap(), user);
}

function hasMatchedBrimpAccountForCurrentUser() {
  return Boolean(getMatchedBrimpAccountForCurrentUser());
}

function syncPortalBanglaImprestBanners(matchedEntry, canShow) {
  const targets = [
    ['att-home-imprest-banner', 'att-home-imprest-banner-text'],
    ['tools-profile-imprest-banner', 'tools-profile-imprest-banner-text']
  ];
  const staff = matchedEntry ? matchedEntry[1] : null;
  const shouldShow = Boolean(canShow && staff);
  const summary = shouldShow ? getBanglaBalanceSummary(Number(staff.balance || 0)) : null;

  targets.forEach(([wrapId, textId]) => {
    const wrap = document.getElementById(wrapId);
    const textEl = document.getElementById(textId);
    if (!wrap) return;
    wrap.classList.toggle('hidden', !shouldShow);
    if (!shouldShow || !summary) {
      wrap.classList.remove('is-payable', 'is-receivable');
      if (textEl) textEl.textContent = '';
      return;
    }
    wrap.classList.toggle('is-payable', summary.tone === 'payable');
    wrap.classList.toggle('is-receivable', summary.tone === 'receivable');
    if (textEl) {
      textEl.textContent = summary.text;
    }
  });
}

function syncBrimpMenuVisibilitySubscription() {
  const officerOn = isOfficerLoggedIn();
  const adminOn = isAttendanceAdminLoggedIn();
  const devOn = isDeveloperLoggedIn();
  const needListener = Boolean((officerOn || adminOn) && !devOn);

  if (!needListener) {
    brimpStaffMenuMap = null;
    if (typeof brimpStaffMenuUnsub === 'function') {
      try {
        brimpStaffMenuUnsub();
      } catch (_) {}
      brimpStaffMenuUnsub = null;
    }
    return;
  }

  if (brimpStaffMenuUnsub) return;

  brimpStaffMenuUnsub = subscribeToBrimpStaffInFirestore(
    (staffMap) => {
      brimpStaffMenuMap = staffMap && typeof staffMap === 'object' ? staffMap : {};
      try {
        localStorage.setItem('g4s_imprest_staff_v1', JSON.stringify(brimpStaffMenuMap));
      } catch (_) {}
      syncAppAuthChrome(isAnyUserLoggedIn());
    },
    () => {}
  );
}

function getCurrentBrimpDevUser() {
  if (isDeveloperLoggedIn()) {
    const admin = getActiveAdminUser();
    if (!admin) return null;
    return {
      username: String(admin.username || admin.usernameKey || 'developer').trim(),
      displayName: String(admin.displayName || admin.fullName || admin.username || 'Developer').trim(),
      phone: String(admin.phone || '').trim(),
      designation: String(admin.designation || 'Developer').trim(),
      role: 'developer'
    };
  }
  if (isOfficerLoggedIn()) {
    const officer = getActiveOfficerUser();
    if (!officer) return null;
    const adminFallback = isAttendanceAdminLoggedIn() ? getActiveAdminUser() : null;
    return {
      username: String(officer.personnelCode || officer.userId || '').trim(),
      personnelCode: String(officer.personnelCode || '').trim(),
      secondaryCode: adminFallback
        ? String(adminFallback.username || adminFallback.usernameKey || '').trim()
        : undefined,
      displayName: String(officer.fullName || officer.personnelCode || 'Officer').trim(),
      phone: String(officer.phone || '').trim(),
      designation: String(officer.designation || 'Officer').trim(),
      role: 'officer'
    };
  }
  if (isAttendanceAdminLoggedIn()) {
    const admin = getActiveAdminUser();
    if (!admin) return null;
    return {
      username: String(admin.username || admin.usernameKey || 'admin').trim(),
      displayName: String(admin.displayName || admin.fullName || admin.username || 'Admin').trim(),
      phone: String(admin.phone || '').trim(),
      designation: String(admin.designation || 'Admin').trim(),
      role: String(admin.role || 'admin')
    };
  }
  return null;
}

const BRIMP_PAGE_MAP = {
  '#tools-brimp': 'dashboard-page',
  '#tools-brimp-entry': 'entry-page',
  '#tools-brimp-users': 'users-page',
  '#tools-brimp-reports': 'reports-page',
  '#tools-brimp-trxid': 'trxid-lookup-page',
  '#tools-brimp-staff': 'staff-mgmt-page',
  '#tools-brimp-history': 'history-page',
  '#tools-brimp-backup': 'settings-page'
};

const BRIMP_HASH_BY_PAGE = Object.fromEntries(
  Object.entries(BRIMP_PAGE_MAP).map(([h, p]) => [p, h])
);

const BRIMP_PAGE_META = {
  menu: { titleKey: 'tools.brimpMenu.title', subKey: 'tools.brimpMenu.sub' },
  'dashboard-page': { titleKey: 'tools.brimp.title', subKey: 'tools.brimp.sub' },
  'entry-page': { titleKey: 'tools.brimp.entry.title', subKey: 'tools.brimp.entry.sub' },
  'users-page': { titleKey: 'tools.brimp.users.title', subKey: 'tools.brimp.users.sub' },
  'reports-page': { titleKey: 'tools.brimp.reports.title', subKey: 'tools.brimp.reports.sub' },
  'trxid-lookup-page': { titleKey: 'tools.brimp.trxid.title', subKey: 'tools.brimp.trxid.sub' },
  'staff-mgmt-page': { titleKey: 'tools.brimp.staff.title', subKey: 'tools.brimp.staff.sub' },
  'history-page': { titleKey: 'tools.brimp.history.title', subKey: 'tools.brimp.history.sub' },
  'settings-page': { titleKey: 'tools.brimp.backup.title', subKey: 'tools.brimp.backup.sub' }
};

function getBrimpPageFromHash(hash) {
  const key = String(hash || '').trim().toLowerCase();
  if (key === '#tools-brimp-menu') return 'menu';
  if (key === '#tools-brimp-summary') return 'users-page';
  return Object.prototype.hasOwnProperty.call(BRIMP_PAGE_MAP, key) ? BRIMP_PAGE_MAP[key] : null;
}

function isBrimpRouteHash(hash) {
  return getBrimpPageFromHash(hash) !== null;
}

let brimpCurrentPage = 'dashboard-page';
let brimpOpenedFromMenu = false;

function isAdminTransactionsHomepageActive() {
  return (
    isAttendanceAdminLoggedIn() &&
    !isDeveloperLoggedIn() &&
    !isOfficerLoggedIn() &&
    String(getActiveAdminUser()?.homepage || '').toLowerCase() === 'transactions'
  );
}

function syncBrimpOuterChrome(requestedPage, devOn) {
  const view = els.toolsBrimpView;
  if (!view) return;
  const isMenuPage = devOn && requestedPage === 'menu';
  const menuGrid = document.getElementById('brimp-menu-grid');
  const reactRoot = document.getElementById('brimp-react-root');
  if (menuGrid) menuGrid.classList.toggle('hidden', !isMenuPage);
  if (reactRoot) reactRoot.classList.toggle('hidden', isMenuPage);

  const brimpOuterHeader = view.querySelector('.ata-header');
  const brimpBackBtn = document.getElementById('brimp-back-btn');
  const brimpHeaderEl = view.querySelector('.ata-header-copy');
  const hideOuterHeaderForHome =
    requestedPage === 'dashboard-page' &&
    ((devOn && !brimpOpenedFromMenu) || isAdminTransactionsHomepageActive());
  if (brimpOuterHeader) {
    brimpOuterHeader.classList.toggle('hidden', hideOuterHeaderForHome);
  }
  if (brimpBackBtn) {
    const backTarget = isMenuPage
      ? '#tools'
      : devOn && brimpOpenedFromMenu
      ? '#tools-brimp-menu'
      : devOn && requestedPage !== 'dashboard-page'
      ? '#tools-brimp'
      : '#tools';
    brimpBackBtn.setAttribute('href', backTarget);
    brimpBackBtn.classList.toggle('hidden', hideOuterHeaderForHome);
  }
  if (brimpHeaderEl) {
    const eyebrowEl = brimpHeaderEl.querySelector('.menu-mod-eyebrow');
    const titleEl = brimpHeaderEl.querySelector('.ata-header-title');
    const subEl = brimpHeaderEl.querySelector('.ata-header-sub');
    const meta = BRIMP_PAGE_META[requestedPage] || BRIMP_PAGE_META['dashboard-page'];
    if (eyebrowEl) {
      eyebrowEl.setAttribute('data-i18n', devOn ? 'menuHeader.eyebrow.brimp' : 'fin.myImprest.eyebrow');
      eyebrowEl.textContent = devOn ? t('menuHeader.eyebrow.brimp') : t('fin.myImprest.eyebrow');
    }
    if (titleEl) {
      titleEl.setAttribute('data-i18n', devOn ? meta.titleKey : 'fin.myImprest.title');
      titleEl.textContent = devOn ? t(meta.titleKey) : t('fin.myImprest.title');
    }
    if (subEl) {
      subEl.setAttribute('data-i18n', devOn ? meta.subKey : 'fin.myImprest.viewSub');
      subEl.textContent = devOn ? t(meta.subKey) : t('fin.myImprest.viewSub');
    }
  }
}

function handleBrimpPageChange(pageId) {
  if (!isDeveloperLoggedIn()) return;
  const targetHash = BRIMP_HASH_BY_PAGE[pageId] || '#tools-brimp';
  brimpCurrentPage = pageId;
  syncBrimpOuterChrome(pageId, true);
  if (String(window.location.hash || '').toLowerCase() !== targetHash) {
    try {
      history.replaceState(null, '', targetHash);
    } catch (_) {
      window.location.hash = targetHash;
    }
  }
  saveLastOpenRoute(targetHash);
}

function syncBrimpDevSession(targetPage) {
  const container = document.getElementById('brimp-react-root');
  if (!container || !brimpMountMod || typeof brimpMountMod.mountBrimpApp !== 'function') return;
  const pageToRender = targetPage || brimpCurrentPage || 'dashboard-page';
  brimpCurrentPage = pageToRender;
  brimpMountMod.mountBrimpApp(
    container,
    getCurrentBrimpDevUser(),
    pageToRender,
    handleBrimpPageChange,
    getConfiguredUrl
  );
}

window.addEventListener('g4s:admin-auth-changed', () => syncBrimpDevSession());
window.addEventListener('g4s:admin-session-restored', () => syncBrimpDevSession());
window.addEventListener('g4s:admin-profile-synced', () => syncBrimpDevSession());
window.addEventListener('g4s:officer-auth-changed', () => syncBrimpDevSession());

function renderBrimpLoadingState(container) {
  if (!container || container.childElementCount > 0) return;
  container.innerHTML =
    '<div role="status" aria-live="polite" style="margin:28px auto;max-width:360px;padding:22px 16px;text-align:center;color:var(--text-muted,#64748b);font-size:13px;font-weight:600;">' +
    '<div style="width:28px;height:28px;margin:0 auto 10px;border-radius:999px;border:3px solid rgba(16,185,129,0.22);border-top-color:var(--accent-emerald,#059669);animation:g4sPreSpin 0.8s linear infinite;"></div>' +
    '<span>Loading dashboard...</span>' +
    '</div>';
}

function renderBrimpLoadErrorState(container) {
  if (!container) return;
  container.innerHTML =
    '<div role="alert" style="margin:28px auto;max-width:400px;padding:20px 18px;border-radius:14px;border:1px solid var(--border-strong,#b7d2c6);background:var(--bg-surface,#ffffff);color:var(--text-primary,#0f172a);text-align:center;">' +
    '<h3 style="margin:0 0 6px;font-size:15px;font-weight:800;">Could not load dashboard</h3>' +
    '<p style="margin:0 0 14px;font-size:12.5px;color:var(--text-muted,#64748b);">Check your internet connection or refresh after an update.</p>' +
    '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">' +
    '<button type="button" id="brimp-retry-load-btn" style="padding:8px 16px;border-radius:10px;border:none;background:var(--accent-emerald,#059669);color:#fff;font-size:13px;font-weight:700;cursor:pointer;">Retry</button>' +
    '<button type="button" id="brimp-reload-app-btn" style="padding:8px 16px;border-radius:10px;border:1px solid var(--border-strong,#b7d2c6);background:var(--bg-subtle,#f6fbf9);color:var(--text-primary,#0f172a);font-size:13px;font-weight:700;cursor:pointer;">Reload App</button>' +
    '</div></div>';
  const retryBtn = document.getElementById('brimp-retry-load-btn');
  if (retryBtn) {
    retryBtn.addEventListener('click', () => {
      container.innerHTML = '';
      ensureBrimpMounted(brimpCurrentPage || 'dashboard-page');
    });
  }
  const reloadBtn = document.getElementById('brimp-reload-app-btn');
  if (reloadBtn) {
    reloadBtn.addEventListener('click', () => window.location.reload());
  }
}

function ensureBrimpMounted(targetPage = 'dashboard-page') {
  const container = document.getElementById('brimp-react-root');
  if (!container) return;
  brimpCurrentPage = targetPage;
  if (brimpMounted && brimpMountMod) {
    syncBrimpDevSession(targetPage);
    return;
  }
  if (!brimpMountPromise) {
    renderBrimpLoadingState(container);
    brimpMountPromise = import('./src/brimp/mountBrimp.tsx')
      .then((mod) => {
        if (mod && typeof mod.mountBrimpApp === 'function') {
          brimpMountMod = mod;
          if (!brimpMounted) {
            container.innerHTML = '';
          }
          mod.mountBrimpApp(
            container,
            getCurrentBrimpDevUser(),
            brimpCurrentPage,
            handleBrimpPageChange,
            getConfiguredUrl
          );
          brimpMounted = true;
        } else {
          brimpMountPromise = null;
          renderBrimpLoadErrorState(container);
        }
      })
      .catch((err) => {
        brimpMountPromise = null;
        console.error('Failed to load BRIMP module:', err);
        renderBrimpLoadErrorState(container);
      });
  }
}

let nidStudioMounted = false;
let nidStudioMountPromise = null;

function renderNidStudioLoadErrorState(container) {
  if (!container) return;
  container.innerHTML =
    '<div role="alert" style="margin:28px auto;max-width:400px;padding:20px 18px;border-radius:14px;border:1px solid #bfdbfe;background:#ffffff;color:#0f172a;text-align:center;">' +
    '<h3 style="margin:0 0 6px;font-size:15px;font-weight:800;">Could not load NID Studio BD</h3>' +
    '<p style="margin:0 0 14px;font-size:12.5px;color:#475569;">Please retry or reload the app to fetch the latest module.</p>' +
    '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">' +
    '<button type="button" id="nid-studio-retry-load-btn" style="padding:8px 16px;border-radius:10px;border:none;background:#2563eb;color:#fff;font-size:13px;font-weight:700;cursor:pointer;">Retry</button>' +
    '<button type="button" id="nid-studio-reload-app-btn" style="padding:8px 16px;border-radius:10px;border:1px solid #bfdbfe;background:#eff6ff;color:#0f172a;font-size:13px;font-weight:700;cursor:pointer;">Reload App</button>' +
    '</div></div>';
  const retryBtn = document.getElementById('nid-studio-retry-load-btn');
  if (retryBtn) {
    retryBtn.addEventListener('click', () => {
      container.innerHTML = '';
      ensureNidStudioMounted();
    });
  }
  const reloadBtn = document.getElementById('nid-studio-reload-app-btn');
  if (reloadBtn) {
    reloadBtn.addEventListener('click', () => window.location.reload());
  }
}

function ensureNidStudioMounted() {
  const container = document.getElementById('nid-studio-react-root');
  if (!container || nidStudioMounted) return;
  if (!nidStudioMountPromise) {
    container.innerHTML =
      '<div role="status" aria-live="polite" style="margin:28px auto;max-width:360px;padding:22px 16px;text-align:center;color:#2563eb;font-size:13px;font-weight:700;">' +
      '<div style="width:28px;height:28px;margin:0 auto 10px;border-radius:999px;border:3px solid rgba(37,99,235,0.2);border-top-color:#2563eb;animation:g4sPreSpin 0.8s linear infinite;"></div>' +
      '<span>Loading NID Studio BD...</span>' +
      '</div>';
    nidStudioMountPromise = import('./src/nidStudio/mountNidStudio.tsx')
      .then((mod) => {
        if (mod && typeof mod.mountNidStudioApp === 'function') {
          container.innerHTML = '';
          mod.mountNidStudioApp(container);
          nidStudioMounted = true;
        } else {
          nidStudioMountPromise = null;
          renderNidStudioLoadErrorState(container);
        }
      })
      .catch((err) => {
        nidStudioMountPromise = null;
        console.error('Failed to load NID Studio BD module:', err);
        renderNidStudioLoadErrorState(container);
      });
  }
}

const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwBMnDoMwWe6hfbB-pCsxMgfk-TZDI1yXfxovpT9VSoF4gteW5HxNx0j_T30m7pxtisKA/exec';

const STORAGE_URL_KEY = 'g4s_pf_apps_script_url';
const PLACEHOLDER_URL = 'PASTE_YOUR_APPS_SCRIPT_WEB_APP_URL_HERE';

const SPREADSHEET_ID = '1FhK4ToZEr7UXfFcK4k-vszPcmw01ix3yuAzCL0s25ns';

const state = {
  currentClock: '',
  currentRecord: null,
  lastLookupData: null,
  canSubmit: false,
  alreadySubmitted: false,
  isSearching: false,
  isSaving: false,
  serviceEndDate: getLocalEndOfMonthLabel(),
  directory: [],
  directoryByClock: new Map(),
  directoryLoaded: false,
  pfActivatedSet: new Set(),
  pfActivatedLoaded: false,
  sheetSyncPromise: null,
  activeSuggestionIndex: -1,
  currentSuggestions: [],
  portalStage: 'search'
};

const els = {
  setupCard: document.getElementById('setup-card'),
  setupForm: document.getElementById('setup-form'),
  setupUrlInput: document.getElementById('apps-script-url-input'),
  setupFeedback: document.getElementById('setup-feedback'),
  endpointManageWrap: document.getElementById('endpoint-manage-wrap'),
  changeEndpointBtn: document.getElementById('change-endpoint-btn'),

  topbarLiveBtn: document.getElementById('topbar-live-btn'),
  topbarSignoutBtn: document.getElementById('topbar-signout-btn'),
  toolsPage: document.getElementById('tools-page'),
  toolsPageTitle: document.getElementById('tools-page-title'),
  toolsPageSub: document.getElementById('tools-page-sub'),
  pfPortalShell: document.getElementById('pf-portal-shell'),
  toolsMenuView: document.getElementById('tools-menu-view'),
  toolsPfLink: document.getElementById('tools-pf-link'),
  toolsDownloadLink: document.getElementById('tools-download-link'),
  toolsDownloadView: document.getElementById('tools-download-view'),
  toolsIdCardLink: document.getElementById('tools-id-card-link'),
  toolsIdCardView: document.getElementById('tools-id-card-view'),
  toolsProfileLink: document.getElementById('tools-profile-link'),
  toolsProfileView: document.getElementById('tools-profile-view'),
  toolsProfileBackBtn: document.getElementById('tools-profile-back-btn'),
  toolsAttendanceSettingsLink: document.getElementById('tools-attendance-settings-link'),
  toolsAttendanceView: document.getElementById('tools-attendance-view'),
  toolsAttendanceBackBtn: document.getElementById('tools-attendance-back-btn'),
  toolsAttendanceAdminLink: document.getElementById('tools-attendance-admin-link'),
  toolsAttendanceAdminView: document.getElementById('tools-attendance-admin-view'),
  toolsAttendanceAdminSettingsView: document.getElementById('tools-attendance-admin-settings-view'),
  toolsUserManagementLink: document.getElementById('tools-user-management-link'),
  toolsUserManagementView: document.getElementById('tools-user-management-view'),
  toolsUserManagementBackBtn: document.getElementById('ata-um-back-btn'),
  toolsPushNotificationsLink: document.getElementById('tools-push-notifications-link'),
  toolsPushNotificationsView: document.getElementById('tools-push-notifications-view'),
  toolsPushNotificationsBackBtn: document.getElementById('ata-notif-back-btn'),
  toolsTrainingLink: document.getElementById('tools-training-link'),
  toolsTrainingView: document.getElementById('tools-training-view'),
  toolsTrainingBackBtn: document.getElementById('tools-training-back-btn'),
  toolsMasterlogsLink: document.getElementById('tools-masterlogs-link'),
  toolsMasterlogsView: document.getElementById('tools-masterlogs-view'),
  toolsMasterlogsBackBtn: document.getElementById('tools-masterlogs-back-btn'),
  toolsLimitationsLink: document.getElementById('tools-limitations-link'),
  toolsLimitationsView: document.getElementById('tools-limitations-view'),
  toolsBackupLink: document.getElementById('tools-backup-link'),
  toolsBackupView: document.getElementById('tools-backup-view'),
  toolsBackupBackBtn: document.getElementById('ata-backup-back-btn'),
  toolsPfExportLink: document.getElementById('tools-pf-export-link'),
  toolsPfExportView: document.getElementById('tools-pf-export-view'),
  toolsPfExportBackBtn: document.getElementById('pfexp-back-btn'),
  toolsRecruitmentBillLink: document.getElementById('tools-recruitment-bill-link'),
  toolsRecruitmentBillView: document.getElementById('tools-recruitment-bill-view'),
  toolsRecruitmentBillBackBtn: document.getElementById('rb-back-btn'),
  toolsNominalRollLink: document.getElementById('tools-nominal-roll-link'),
  toolsNominalRollView: document.getElementById('tools-nominal-roll-view'),
  toolsNominalRollBackBtn: document.getElementById('nr-back-btn'),
  toolsScriptRunnerLink: document.getElementById('tools-script-runner-link'),
  toolsScriptRunnerView: document.getElementById('tools-script-runner-view'),
  toolsScriptRunnerBackBtn: document.getElementById('srun-back-btn'),
  toolsSheetTabsLink: document.getElementById('tools-sheet-tabs-link'),
  toolsSheetTabsView: document.getElementById('tools-sheet-tabs-view'),
  toolsSheetTabsBackBtn: document.getElementById('stabs-back-btn'),
  toolsMushakLink: document.getElementById('tools-mushak-challan-link'),
  toolsMushakView: document.getElementById('tools-mushak-challan-view'),
  toolsMushakBackBtn: document.getElementById('mc-back-btn'),
  toolsPdfUploadLink: document.getElementById('tools-pdf-upload-link'),
  toolsPdfUploadView: document.getElementById('tools-pdf-upload-view'),
  toolsPdfUploadBackBtn: document.getElementById('pdfu-back-btn'),
  toolsDeadlinesLink: document.getElementById('tools-deadlines-link'),
  toolsDeadlinesView: document.getElementById('tools-deadlines-view'),
  toolsDeadlinesBackBtn: document.getElementById('dlr-back-btn'),
  toolsGuardInfoLink: document.getElementById('tools-guard-info-link'),
  toolsGuardInfoView: document.getElementById('tools-guard-info-view'),
  toolsGuardInfoBackBtn: document.getElementById('gi-back-btn'),
  toolsWagesLink: document.getElementById('tools-wages-link'),
  toolsWagesView: document.getElementById('tools-wages-view'),
  toolsWagesBackBtn: document.getElementById('wages-back-btn'),
  toolsClearanceCertLink: document.getElementById('tools-clearance-cert-link'),
  toolsClearanceCertView: document.getElementById('tools-clearance-cert-view'),
  toolsClearanceCertBackBtn: document.getElementById('cc-back-btn'),
  toolsApplicationsLink: document.getElementById('tools-applications-link'),
  toolsApplicationsView: document.getElementById('tools-applications-view'),
  toolsApplicationsBackBtn: document.getElementById('apps-back-btn'),
  toolsFinanceLink: document.getElementById('tools-finance-link'),
  toolsFinanceView: document.getElementById('tools-finance-view'),
  toolsFinanceBackBtn: document.getElementById('fin-back-btn'),
  toolsFinanceRecruitmentLink: document.getElementById('tools-finance-recruitment-link'),
  toolsBrimpLink: document.getElementById('tools-brimp-link'),
  toolsBrimpView: document.getElementById('tools-brimp-view'),
  toolsBrimpBackBtn: document.getElementById('brimp-back-btn'),
  toolsNidStudioLink: document.getElementById('tools-nid-studio-link'),
  toolsNidStudioView: document.getElementById('tools-nid-studio-view'),
  toolsNidStudioBackBtn: document.getElementById('nid-studio-back-btn'),
  toolsFaqLink: document.getElementById('tools-faq-link'),
  toolsFaqView: document.getElementById('tools-faq-view'),
  toolsFaqBackBtn: document.getElementById('tools-faq-back-btn'),
  toolsPrivacyLink: document.getElementById('tools-privacy-link'),
  toolsPrivacyView: document.getElementById('tools-privacy-view'),
  toolsPrivacyBackBtn: document.getElementById('tools-privacy-back-btn'),
  toolsTermsLink: document.getElementById('tools-terms-link'),
  toolsTermsView: document.getElementById('tools-terms-view'),
  toolsTermsBackBtn: document.getElementById('tools-terms-back-btn'),
  toolsAboutLink: document.getElementById('tools-about-link'),
  toolsAboutView: document.getElementById('tools-about-view'),
  toolsAboutBackBtn: document.getElementById('tools-about-back-btn'),
  toolsAboutDevLink: document.getElementById('tools-about-dev-link'),
  toolsAboutDevView: document.getElementById('tools-about-developer-view'),
  toolsAboutDevBackBtn: document.getElementById('tools-about-dev-back-btn'),
  aboutDevAppVersion: document.getElementById('about-dev-app-version'),
  aboutDevApkBtn: document.getElementById('about-dev-apk-btn'),
  toolsContactLink: document.getElementById('tools-contact-link'),
  toolsContactView: document.getElementById('tools-contact-view'),
  toolsContactBackBtn: document.getElementById('tools-contact-back-btn'),
  toolsThemeAvatar: document.getElementById('tools-theme-avatar'),
  toolsThemeAvatarSun: document.getElementById('tools-theme-avatar-sun'),
  toolsThemeAvatarMoon: document.getElementById('tools-theme-avatar-moon'),
  toolsThemeFlag: document.getElementById('tools-theme-flag'),
  toolsThemeLightBtn: document.getElementById('tools-theme-light-btn'),
  toolsThemeDarkBtn: document.getElementById('tools-theme-dark-btn'),
  toolsLangFlag: document.getElementById('tools-lang-flag'),
  toolsLangEnBtn: document.getElementById('tools-lang-en-btn'),
  toolsLangBnBtn: document.getElementById('tools-lang-bn-btn'),
  idcardForm: document.getElementById('idcard-form'),
  idcardClock1Input: document.getElementById('idcard-clock-1'),
  idcardClock2Input: document.getElementById('idcard-clock-2'),
  idcardError: document.getElementById('idcard-error'),
  idcardErrorText: document.getElementById('idcard-error-text'),
  idcardReviewPanel: document.getElementById('idcard-review-panel'),
  idcardReviewP1Badge: document.getElementById('idcard-review-p1-badge'),
  idcardReviewP2Badge: document.getElementById('idcard-review-p2-badge'),
  idcardPreviewBtn: document.getElementById('idcard-preview-btn'),
  idcardChangeClocksBtn: document.getElementById('idcard-change-clocks-btn'),
  idcardResult: document.getElementById('idcard-result'),
  idcardA4Sheet: document.getElementById('idcard-a4-sheet'),
  idcardPrintBtn: document.getElementById('idcard-print-btn'),
  idcardPrintSpinner: document.getElementById('idcard-print-spinner'),
  idcardPrintLabel: document.getElementById('idcard-print-label'),
  idcardShareBtn: document.getElementById('idcard-share-btn'),
  idcardShareSpinner: document.getElementById('idcard-share-spinner'),
  idcardShareLabel: document.getElementById('idcard-share-label'),
  idcardDownloadBtn: document.getElementById('idcard-download-btn'),
  idcardDownloadSpinner: document.getElementById('idcard-download-spinner'),
  idcardDownloadLabel: document.getElementById('idcard-download-label'),
  idcardShareStatus: document.getElementById('idcard-share-status'),
  idcardShareStatusText: document.getElementById('idcard-share-status-text'),
  idcardEditAgainBtn: document.getElementById('idcard-edit-again-btn'),
  idcardResetBtn: document.getElementById('idcard-reset-btn'),
  lookupSection: document.getElementById('lookup-section'),
  searchForm: document.getElementById('search-form'),
  clockAutocompleteWrap: document.getElementById('clock-autocomplete-wrap'),
  clockInput: document.getElementById('clock-input'),
  clockClearBtn: document.getElementById('clock-clear-btn'),
  clockSuggestions: document.getElementById('clock-suggestions'),
  searchBtn: document.getElementById('search-btn'),
  searchBtnLabel: document.getElementById('search-btn-label'),

  lookupLoading: document.getElementById('lookup-loading'),
  lookupError: document.getElementById('lookup-error'),
  lookupErrorText: document.getElementById('lookup-error-text'),

  previewSection: document.getElementById('preview-section'),
  previewTitle: document.getElementById('preview-title'),
  previewDesc: document.getElementById('preview-desc'),
  pfMemberBanner: document.getElementById('pf-member-banner'),
  pfMemberBannerText: document.getElementById('pf-member-banner-text'),
  duplicateWarning: document.getElementById('duplicate-warning'),
  duplicateWarningText: document.getElementById('duplicate-warning-text'),
  valClock: document.getElementById('val-clock'),
  valName: document.getElementById('val-name'),
  valRank: document.getElementById('val-rank'),
  itemEffectiveDate: document.getElementById('item-effective-date'),
  itemJoiningDate: document.getElementById('item-joining-date'),
  itemServiceLength: document.getElementById('item-service-length'),
  valEffectiveDate: document.getElementById('val-effective-date'),
  valJoiningDate: document.getElementById('val-joining-date'),
  labelServiceLength: document.getElementById('label-service-length'),
  valServiceLength: document.getElementById('val-service-length'),

  submitError: document.getElementById('submit-error'),
  submitErrorText: document.getElementById('submit-error-text'),
  previewActionBar: document.getElementById('preview-action-bar'),
  previewAltActions: document.getElementById('preview-alt-actions'),
  previewBackHomeBtn: document.getElementById('preview-back-home-btn'),
  previewToolsBtn: document.getElementById('preview-tools-btn'),
  confirmSaveBtn: document.getElementById('confirm-save-btn'),
  confirmSaveSpinner: document.getElementById('confirm-save-spinner'),
  confirmSaveLabel: document.getElementById('confirm-save-label'),
  cancelBtn: document.getElementById('cancel-btn'),

  successSection: document.getElementById('success-section'),
  resSubmissionId: document.getElementById('res-submission-id'),
  resTimestamp: document.getElementById('res-timestamp'),
  resSl: document.getElementById('res-sl'),
  resClock: document.getElementById('res-clock'),
  resName: document.getElementById('res-name'),
  anotherBtn: document.getElementById('another-btn'),
  successToolsBtn: document.getElementById('success-tools-btn'),
  mobileBottomNav: document.getElementById('mobile-bottom-nav'),
  bottomNavPostTxn: document.getElementById('bottom-nav-post-txn'),
  signoutConfirmModal: document.getElementById('signout-confirm-modal'),
  signoutConfirmAccount: document.getElementById('signout-confirm-account'),
  signoutConfirmCancelBtn: document.getElementById('signout-confirm-cancel-btn'),
  signoutConfirmOkBtn: document.getElementById('signout-confirm-ok-btn'),
  signoutConfirmCloseX: document.getElementById('signout-confirm-close-x'),
  appUpdateBanner: document.getElementById('app-update-banner'),
  appUpdateBannerTitle: document.getElementById('app-update-banner-title'),
  appUpdateBannerVersion: document.getElementById('app-update-banner-version'),
  appUpdateBannerReady: document.getElementById('app-update-banner-ready'),
  appUpdateBannerNotes: document.getElementById('app-update-banner-notes'),
  appUpdateBannerSub: document.getElementById('app-update-banner-sub'),
  appUpdateBannerChangelog: document.getElementById('app-update-banner-changelog'),
  appUpdateBannerBtn: document.getElementById('app-update-banner-btn'),
  appUpdateDismissBtn: document.getElementById('app-update-dismiss-btn'),
  appChangelogModal: document.getElementById('app-changelog-modal'),
  appChangelogModalVersion: document.getElementById('app-changelog-modal-version'),
  appChangelogModalNotes: document.getElementById('app-changelog-modal-notes'),
  appChangelogCloseBtn: document.getElementById('app-changelog-close-btn'),
  androidWebInstallBanner: document.getElementById('android-web-install-banner'),
  androidWebInstallLaterBtn: document.getElementById('android-web-install-later-btn'),
  portalPushBanner: document.getElementById('portal-push-banner'),
  portalPushBadge: document.getElementById('portal-push-badge'),
  portalPushTitle: document.getElementById('portal-push-title'),
  portalPushMessage: document.getElementById('portal-push-message'),
  portalPushActionBtn: document.getElementById('portal-push-action-btn'),
  portalPushDismissBtn: document.getElementById('portal-push-dismiss-btn'),
  toolsAppDownloadSection: document.getElementById('tools-app-download-section'),
  toolsDownloadAppLink: document.getElementById('tools-download-app-link'),
  toolsAppCardAvatar: document.getElementById('tools-app-card-avatar'),
  toolsAppAvatarBadge: document.getElementById('tools-app-avatar-badge'),
  toolsAppCardFlag: document.getElementById('tools-app-card-flag'),
  toolsAppCardTitle: document.getElementById('tools-app-card-title'),
  toolsAppCardSub: document.getElementById('tools-app-card-sub'),
  toolsAppCardBtn: document.getElementById('tools-app-card-btn'),
  toolsAppCardBtnLabel: document.getElementById('tools-app-card-btn-label'),
  bottomNavToolsDot: document.getElementById('bottom-nav-tools-dot')
};

const STORAGE_THEME_KEY = 'pf_portal_theme';
const STORAGE_LAST_ROUTE_KEY = 'g4s_last_open_route_v1';
let initialSessionsResolved = false;
let lastRouteRestoredOnBoot = false;
let splashShownAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
let splashHideTimer = null;
let splashDoneTimer = null;
let shellRevealTimer = null;
let lastRenderedRouteKey = '';
let lastAuthLoggedInState = false;

function isRestorableRouteHash(rawHash) {
  const h = String(rawHash || '').trim().toLowerCase();
  if (!h || h === '#portal' || h.length > 80) return false;
  if (!/^#(?:tools(?:-[a-z0-9-]+)?|pf)$/.test(h)) return false;
  return true;
}

function saveLastOpenRoute(rawHash) {
  if (!initialSessionsResolved || !isAnyUserLoggedIn()) return;
  const h = String(rawHash || '').trim().toLowerCase();
  if (!isRestorableRouteHash(h)) return;
  try {
    if (localStorage.getItem(STORAGE_LAST_ROUTE_KEY) !== h) {
      localStorage.setItem(STORAGE_LAST_ROUTE_KEY, h);
    }
  } catch (_) {}
}

function readSavedLastOpenRoute() {
  try {
    const h = String(localStorage.getItem(STORAGE_LAST_ROUTE_KEY) || '').trim().toLowerCase();
    return isRestorableRouteHash(h) ? h : '';
  } catch (_) {
    return '';
  }
}

function clearSavedLastOpenRoute() {
  try {
    localStorage.removeItem(STORAGE_LAST_ROUTE_KEY);
  } catch (_) {}
}

function getSplashSubtitleText(mode = 'startup') {
  const isBn = getCurrentLang() === 'bn';
  if (mode === 'post-login') {
    return isBn ? 'আপনার ড্যাশবোর্ড লোড হচ্ছে...' : 'Loading your dashboard...';
  }
  return isBn ? 'জি৪এস কুমিল্লা ড্যাশবোর্ড চালু হচ্ছে...' : 'Starting G4S Cumilla Dashboard...';
}

function dismissAppSplashOverlay({ immediate = false } = {}) {
  const splash = document.getElementById('app-startup-splash');
  if (!splash) return;
  if (splashHideTimer) {
    clearTimeout(splashHideTimer);
    splashHideTimer = null;
  }
  if (splashDoneTimer) {
    clearTimeout(splashDoneTimer);
    splashDoneTimer = null;
  }
  if (immediate) {
    splash.classList.remove('is-exiting');
    splash.classList.add('is-hidden');
    return;
  }
  if (splash.classList.contains('is-hidden') || splash.classList.contains('is-exiting')) {
    return;
  }
  if (shellRevealTimer) {
    clearTimeout(shellRevealTimer);
    shellRevealTimer = null;
  }
  document.body.classList.remove('app-shell-revealing');
  void document.body.offsetWidth;
  document.body.classList.add('app-shell-revealing');
  splash.classList.add('is-exiting');
  splashDoneTimer = setTimeout(() => {
    splash.classList.add('is-hidden');
    splash.classList.remove('is-exiting');
    splashDoneTimer = null;
  }, 400);
  shellRevealTimer = setTimeout(() => {
    document.body.classList.remove('app-shell-revealing');
    shellRevealTimer = null;
  }, 420);
}

function showAppSplashOverlay(mode = 'post-login', autoDismissMs = 440) {
  const splash = document.getElementById('app-startup-splash');
  const sub = document.getElementById('app-splash-sub');
  if (!splash) return;
  if (splashHideTimer) {
    clearTimeout(splashHideTimer);
    splashHideTimer = null;
  }
  if (splashDoneTimer) {
    clearTimeout(splashDoneTimer);
    splashDoneTimer = null;
  }
  if (sub) {
    sub.textContent = getSplashSubtitleText(mode);
  }
  splash.classList.remove('is-hidden', 'is-exiting');
  void splash.offsetWidth;
  splashShownAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (autoDismissMs > 0) {
    splashHideTimer = setTimeout(() => {
      dismissAppSplashOverlay();
    }, autoDismissMs);
  }
}

function triggerViewEnterAnimation(targetEl, routeKey) {
  if (!targetEl) return;
  const normalizedKey = String(routeKey || '').trim();
  if (normalizedKey && normalizedKey === lastRenderedRouteKey) {
    return;
  }
  lastRenderedRouteKey = normalizedKey;
  targetEl.classList.remove('view-enter-anim');
  void targetEl.offsetWidth;
  targetEl.classList.add('view-enter-anim');
}

function init() {
  initThemeToggle();
  initLanguageMenu();
  const splashSubEl = document.getElementById('app-splash-sub');
  if (splashSubEl) {
    splashSubEl.textContent = getSplashSubtitleText('startup');
  }
  const brandLogoImg = document.getElementById('brand-logo-img');
  const brandLogoFallback = document.getElementById('brand-logo-fallback');
  if (brandLogoImg && brandLogoFallback) {
    let triedPublicPath = false;
    brandLogoImg.addEventListener('error', () => {
      if (!triedPublicPath) {
        triedPublicPath = true;
        brandLogoImg.src = './assets/aistudio/images__1__44af763e.png';
        return;
      }
      brandLogoImg.classList.add('hidden');
      brandLogoFallback.classList.remove('hidden');
    });
  }

  const initialHash = String(window.location.hash || '').toLowerCase();
  state.portalStage = 'search';
  document.body.dataset.stage =
    initialHash === '#tools-pf' || initialHash === '#pf' ? 'search' : 'tools';
  els.labelServiceLength.textContent = t('preview.lblServiceTill', { date: state.serviceEndDate });
  syncEndpointVisibility();

  els.setupForm.addEventListener('submit', handleSaveEndpoint);
  els.changeEndpointBtn.addEventListener('click', handleOpenEndpointEditor);
  els.searchForm.addEventListener('submit', handleLookupSubmit);
  els.confirmSaveBtn.addEventListener('click', handleConfirmSave);
  els.cancelBtn.addEventListener('click', resetToSearch);
  els.anotherBtn.addEventListener('click', resetToSearch);
  if (els.successToolsBtn) {
    els.successToolsBtn.addEventListener('click', () => navigateToHash('#tools'));
  }
  if (els.previewBackHomeBtn) {
    els.previewBackHomeBtn.addEventListener('click', resetToSearch);
  }
  if (els.previewToolsBtn) {
    els.previewToolsBtn.addEventListener('click', () => navigateToHash('#tools'));
  }

  const safeInit = (label, fn) => {
    try {
      fn();
    } catch (err) {
      console.error(`Init step failed (${label}):`, err);
    }
  };

  safeInit('toolsMenu', () => initToolsMenu());
  safeInit('toolsMenuSearch', () => initToolsMenuSearch());
  safeInit('limitationsView', () => initLimitationsView());
  safeInit('mobileBottomNav', () => initMobileBottomNav());
  safeInit('topbarLiveButton', () => initTopbarLiveButton());
  safeInit('signOutConfirmModal', () => initSignOutConfirmModal());
  safeInit('androidAppEnv', () => initAndroidAppEnvironment());
  safeInit('clockAutocomplete', () => initClockAutocomplete());
  safeInit('idCardTool', () => initIdCardTool());
  safeInit('attendance', () =>
    initAttendanceModule({
      state,
      callAppsScript,
      get isAndroidApp() {
        return appEnvState.isApp || detectAndroidAppContext().isApp;
      }
    })
  );
  safeInit('attendanceAdmin', () =>
    initAttendanceAdminModule({
      state,
      callAppsScript,
      getConfiguredUrl,
      navigate: navigateToHash,
      get isAndroidApp() {
        return appEnvState.isApp || detectAndroidAppContext().isApp;
      }
    })
  );
  safeInit('training', () =>
    initTrainingModule({
      state,
      openExternalAppUrl,
      get isAndroidApp() {
        return appEnvState.isApp || detectAndroidAppContext().isApp;
      }
    })
  );
  safeInit('masterlogs', () =>
    initMasterlogsModule({
      state,
      navigate: navigateToHash,
      get isAndroidApp() {
        return appEnvState.isApp || detectAndroidAppContext().isApp;
      }
    })
  );
  safeInit('pfExport', () =>
    initPfExportModule({
      isAdminLoggedIn: isAttendanceAdminLoggedIn,
      t,
      getLang: getCurrentLang
    })
  );
  safeInit('recruitmentBill', () =>
    initRecruitmentBillModule({
      appState: state,
      isAdminLoggedIn: isAttendanceAdminLoggedIn,
      loadDirectory: loadSheetReferenceData,
      loadLogoDataUrl: loadIdCardLogoDataUrl,
      getApiUrl: getConfiguredUrl,
      callApi: callAppsScript,
      t,
      getLang: getCurrentLang,
      recordMasterlog
    })
  );
  safeInit('nominalRoll', () =>
    initNominalRollModule({
      appState: state,
      loadDirectory: loadSheetReferenceData,
      loadLogoDataUrl: loadIdCardLogoDataUrl,
      getApiUrl: getConfiguredUrl,
      callApi: callAppsScript,
      t,
      getLang: getCurrentLang,
      recordMasterlog
    })
  );
  safeInit('scriptRunner', () =>
    initScriptRunnerModule({
      isAdminLoggedIn: isDeveloperLoggedIn,
      t
    })
  );
  safeInit('sheetTabs', () =>
    initSheetTabsModule({
      isDeveloperLoggedIn,
      t
    })
  );
  safeInit('mushakChallan', () =>
    initMushakChallanModule({
      isDeveloperLoggedIn,
      getApiUrl: getConfiguredUrl,
      callApi: callAppsScript,
      t,
      recordMasterlog
    })
  );
  safeInit('pdfLibrary', () =>
    initPdfLibraryModule({
      isDeveloperLoggedIn,
      t,
      getLang: getCurrentLang,
      recordMasterlog
    })
  );
  safeInit('deadlineReminders', () =>
    initDeadlineRemindersModule({
      isDeveloperLoggedIn,
      getApiUrl: getConfiguredUrl,
      callApi: callAppsScript,
      t,
      recordMasterlog
    })
  );
  safeInit('guardInfo', () =>
    initGuardInfoModule({
      appState: state,
      isAdminLoggedIn: isAttendanceAdminLoggedIn,
      getApiUrl: getConfiguredUrl,
      loadDirectory: loadSheetReferenceData,
      getGuardLocalSnapshot,
      t,
      getLang: getCurrentLang,
      recordMasterlog
    })
  );
  safeInit('clearanceCert', () =>
    initClearanceCertModule({
      appState: state,
      getApiUrl: getConfiguredUrl,
      loadDirectory: loadSheetReferenceData,
      t,
      getLang: getCurrentLang,
      recordMasterlog
    })
  );
  safeInit('applications', () =>
    initApplicationsModule({
      appState: state,
      getApiUrl: getConfiguredUrl,
      loadDirectory: loadSheetReferenceData,
      t,
      getLang: getCurrentLang,
      recordMasterlog
    })
  );
  safeInit('finance', () =>
    initFinanceModule({
      getCurrentProfile: () => {
        const officer = isOfficerLoggedIn() ? getActiveOfficerUser() : null;
        if (officer) {
          return {
            name: String(officer.fullName || '').trim(),
            clock: String(officer.personnelCode || '').trim(),
            designation: String(officer.rank || officer.designation || '').trim(),
            mobile: String(officer.phone || officer.mobile || '').trim(),
            department: String(officer.zone || officer.post || 'Cumilla Branch').trim()
          };
        }
        const admin = isAttendanceAdminLoggedIn() ? getActiveAdminUser() : null;
        if (admin) {
          return {
            name: String(admin.displayName || admin.username || '').trim(),
            clock: String(admin.personnelCode || admin.username || '').trim(),
            designation: String(admin.rank || 'Branch Admin').trim(),
            mobile: String(admin.phone || '').trim(),
            department: String(admin.unit || 'Cumilla Branch').trim()
          };
        }
        return null;
      },
      t,
      getLang: getCurrentLang,
      recordMasterlog
    })
  );
  safeInit('wages', () =>
    initWagesModule({
      isLoggedIn: isAnyUserLoggedIn,
      getCurrentProfile: () => {
        const officer = isOfficerLoggedIn() ? getActiveOfficerUser() : null;
        if (officer) {
          return {
            name: String(officer.fullName || '').trim(),
            clock: String(officer.personnelCode || '').trim()
          };
        }
        const admin = isAttendanceAdminLoggedIn() ? getActiveAdminUser() : null;
        if (admin) {
          return {
            name: String(admin.displayName || admin.username || '').trim(),
            clock: String(admin.personnelCode || admin.username || '').trim()
          };
        }
        return null;
      },
      getApiUrl: getConfiguredUrl,
      t,
      getLang: getCurrentLang,
      recordMasterlog
    })
  );
  safeInit('feedbackToasts', () => initSmartFeedbackToasts());
  safeInit('pdfProgress', () => initPdfProgressSystem());
  safeInit('responsiveA4Zoom', () => initResponsiveA4PreviewZoom());
  lastAuthLoggedInState = isAnyUserLoggedIn();
  const handleAuthLifecycleUpdate = () => {
    toolsHelpAudienceOverride = null;
    const nowLoggedIn = isAnyUserLoggedIn();
    const justLoggedIn = !lastAuthLoggedInState && nowLoggedIn && initialSessionsResolved;
    lastAuthLoggedInState = nowLoggedIn;
    if (justLoggedIn) {
      showAppSplashOverlay('post-login', 440);
      try {
        if (
          window.AndroidAppBridge &&
          typeof window.AndroidAppBridge.promptBiometricSetupIfNeeded === 'function'
        ) {
          setTimeout(() => {
            try {
              window.AndroidAppBridge.promptBiometricSetupIfNeeded();
            } catch (_) {}
          }, 520);
        }
      } catch (_) {}
    }
    syncToolsRoute();
    syncAppNotificationSubscription();
    if (els.toolsProfileView && !els.toolsProfileView.classList.contains('hidden')) {
      refreshToolsProfileView();
    }
  };
  syncToolsRoute({ suppressGuestNotice: true });
  initPushNotificationsModule();
  syncAppNotificationSubscription();
  const splashFailsafeTimer = setTimeout(() => {
    dismissAppSplashOverlay();
  }, 3600);
  const startedWithoutDeepLink = !initialHash || initialHash === '#portal';
  Promise.all([waitForOfficerSessionRestore(), waitForAdminSessionRestore()]).finally(() => {
    clearTimeout(splashFailsafeTimer);
    initialSessionsResolved = true;
    lastAuthLoggedInState = isAnyUserLoggedIn();
    if (startedWithoutDeepLink && lastAuthLoggedInState && !lastRouteRestoredOnBoot) {
      lastRouteRestoredOnBoot = true;
      const forceAdminTxnHome = isAdminTransactionsHomepageActive();
      const savedRoute = forceAdminTxnHome ? '#tools-brimp' : readSavedLastOpenRoute();
      if (savedRoute && String(window.location.hash || '').toLowerCase() !== savedRoute) {
        try {
          history.replaceState(null, '', savedRoute);
        } catch (_) {
          window.location.hash = savedRoute;
        }
      }
    }
    syncToolsRoute({ suppressGuestNotice: false });
    syncAppNotificationSubscription();
    if (els.toolsProfileView && !els.toolsProfileView.classList.contains('hidden')) {
      refreshToolsProfileView();
    }
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsedMs = Math.max(0, nowMs - splashShownAt);
    const isRunningInApp = appEnvState.isApp || detectAndroidAppContext().isApp;
    const minSplashMs = isRunningInApp ? 150 : 480;
    const waitMs = Math.max(0, minSplashMs - elapsedMs);
    if (waitMs > 0) {
      splashHideTimer = setTimeout(() => {
        dismissAppSplashOverlay();
      }, waitMs);
    } else {
      dismissAppSplashOverlay();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      saveLastOpenRoute(window.location.hash || '');
    }
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && initialSessionsResolved) {
      syncToolsRoute({ suppressGuestNotice: true });
    }
  });
  window.addEventListener('g4s:admin-auth-changed', handleAuthLifecycleUpdate);
  window.addEventListener('g4s:admin-session-restored', handleAuthLifecycleUpdate);
  window.addEventListener('g4s:officer-auth-changed', handleAuthLifecycleUpdate);
  window.addEventListener('g4s:officer-session-restored', handleAuthLifecycleUpdate);
  window.addEventListener('g4s:profile-saved', () => {
    setToolsProfilePanel('none');
    refreshToolsProfileView({ skipCloudFetch: true });
  });
  window.addEventListener('g4s:officer-profile-synced', () => {
    refreshToolsProfileView({ skipCloudFetch: true });
    syncAppAuthChrome(isAnyUserLoggedIn());
  });
  let lastSyncedAdminHomepage = String(getActiveAdminUser()?.homepage || '').toLowerCase();
  window.addEventListener('g4s:admin-profile-synced', (ev) => {
    refreshToolsProfileView({ skipCloudFetch: true });
    syncAppAuthChrome(isAnyUserLoggedIn());
    const nextHomepage = String(
      ev?.detail?.admin?.homepage ?? getActiveAdminUser()?.homepage ?? ''
    ).toLowerCase();
    const curHash = String(window.location.hash || '').toLowerCase();
    const switchedToTxn =
      nextHomepage === 'transactions' && lastSyncedAdminHomepage !== 'transactions';
    lastSyncedAdminHomepage = nextHomepage;
    if (
      isAdminTransactionsHomepageActive() &&
      (switchedToTxn ||
        curHash === '' ||
        curHash === '#portal' ||
        curHash === '#tools-attendance' ||
        curHash === '#tools-brimp')
    ) {
      try {
        history.replaceState(null, '', '#tools-brimp');
      } catch (_) {
        window.location.hash = '#tools-brimp';
      }
      syncToolsRoute({ suppressGuestNotice: true });
      return;
    }
    syncMobileBottomNav(curHash);
  });
  window.addEventListener('g4s:open-profile-edit', () => {
    setToolsProfilePanel('edit', { focusInput: true, scroll: true });
  });
  const profileEditToggleBtn = document.getElementById('tools-profile-edit-toggle-btn');
  if (profileEditToggleBtn) {
    profileEditToggleBtn.addEventListener('click', () => {
      const next = toolsProfilePanelMode === 'edit' ? 'none' : 'edit';
      setToolsProfilePanel(next, { focusInput: next === 'edit', scroll: next === 'edit' });
    });
  }
  const profilePinToggleBtn = document.getElementById('tools-profile-pin-toggle-btn');
  if (profilePinToggleBtn) {
    profilePinToggleBtn.addEventListener('click', () => {
      const next = toolsProfilePanelMode === 'pin' ? 'none' : 'pin';
      setToolsProfilePanel(next, { focusInput: next === 'pin', scroll: next === 'pin' });
    });
  }
  const officerCancelEditBtn = document.getElementById('tools-profile-officer-cancel-btn');
  if (officerCancelEditBtn) {
    officerCancelEditBtn.addEventListener('click', () => {
      refreshOfficerProfileView();
      setToolsProfilePanel('none');
    });
  }
  const adminCancelEditBtn = document.getElementById('tools-profile-admin-cancel-btn');
  if (adminCancelEditBtn) {
    adminCancelEditBtn.addEventListener('click', () => {
      refreshAdminToolsProfileView();
      setToolsProfilePanel('none');
    });
  }
  const closeToolsProfileModal = () => {
    if (toolsProfilePanelMode === 'pin') {
      resetToolsPinForm();
    } else if (toolsProfilePanelMode === 'edit') {
      if (isOfficerLoggedIn()) refreshOfficerProfileView();
      if (isAttendanceAdminLoggedIn()) refreshAdminToolsProfileView();
    }
    setToolsProfilePanel('none');
  };
  document.querySelectorAll('[data-close-profile-modal]').forEach((btn) => {
    btn.addEventListener('click', closeToolsProfileModal);
  });
  const profileModalBackdrop = document.getElementById('tools-profile-modal');
  if (profileModalBackdrop) {
    // Portal directly to body so parent view transforms/animations never trap position:fixed.
    if (profileModalBackdrop.parentNode !== document.body) {
      document.body.appendChild(profileModalBackdrop);
    }
    profileModalBackdrop.addEventListener('click', (event) => {
      if (event.target === profileModalBackdrop) {
        closeToolsProfileModal();
      }
    });

    const scrollModalFieldIntoView = (fieldEl) => {
      if (!fieldEl || profileModalBackdrop.classList.contains('hidden')) return;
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

    const syncProfileModalViewport = () => {
      if (profileModalBackdrop.classList.contains('hidden')) {
        profileModalBackdrop.style.top = '';
        profileModalBackdrop.style.bottom = '';
        profileModalBackdrop.style.height = '';
        profileModalBackdrop.style.maxHeight = '';
        profileModalBackdrop.classList.remove('is-keyboard-open');
        return;
      }
      const vv = window.visualViewport;
      if (vv) {
        const kbOpen = window.innerHeight - vv.height > 120;
        profileModalBackdrop.classList.toggle('is-keyboard-open', kbOpen);
        profileModalBackdrop.style.top = Math.max(0, Math.round(vv.offsetTop)) + 'px';
        profileModalBackdrop.style.bottom = 'auto';
        profileModalBackdrop.style.height = Math.round(vv.height) + 'px';
        profileModalBackdrop.style.maxHeight = Math.round(vv.height) + 'px';
        if (kbOpen && profileModalBackdrop.contains(document.activeElement)) {
          requestAnimationFrame(() => scrollModalFieldIntoView(document.activeElement));
        }
      } else {
        profileModalBackdrop.classList.remove('is-keyboard-open');
        profileModalBackdrop.style.top = '';
        profileModalBackdrop.style.bottom = '';
        profileModalBackdrop.style.height = '';
        profileModalBackdrop.style.maxHeight = '';
      }
    };

    window.__syncToolsProfileModalViewport = syncProfileModalViewport;
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncProfileModalViewport);
      window.visualViewport.addEventListener('scroll', syncProfileModalViewport);
    }
    window.addEventListener('resize', syncProfileModalViewport);

    profileModalBackdrop.addEventListener('focusin', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (!target.matches('input, select, textarea')) return;
      syncProfileModalViewport();
      setTimeout(() => {
        syncProfileModalViewport();
        scrollModalFieldIntoView(target);
      }, 240);
      setTimeout(() => scrollModalFieldIntoView(target), 420);
    });

    profileModalBackdrop.addEventListener('focusout', () => {
      setTimeout(() => {
        if (!profileModalBackdrop.contains(document.activeElement)) {
          syncProfileModalViewport();
        }
      }, 120);
    });

    profileModalBackdrop.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      const target = event.target;
      if (!(target instanceof HTMLInputElement)) return;
      if (target.getAttribute('enterkeyhint') !== 'next') return;
      const form = target.closest('form');
      if (!form) return;
      const fields = Array.from(form.querySelectorAll('input:not([disabled]):not([readonly]), select:not([disabled])'))
        .filter((el) => el.offsetParent !== null);
      const idx = fields.indexOf(target);
      const next = idx >= 0 ? fields[idx + 1] : null;
      if (next) {
        event.preventDefault();
        next.focus();
      }
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && toolsProfilePanelMode !== 'none') {
      const modalEl = document.getElementById('tools-profile-modal');
      if (modalEl && !modalEl.classList.contains('hidden')) {
        event.preventDefault();
        closeToolsProfileModal();
      }
    }
  });
  const profileBannerEl = document.getElementById('tools-profile-banner');
  if (profileBannerEl && typeof MutationObserver === 'function') {
    const syncModalAlert = () => {
      const alertEl = document.getElementById('tools-profile-modal-alert');
      if (!alertEl) return;
      const modalEl = document.getElementById('tools-profile-modal');
      const isModalOpen = Boolean(modalEl && !modalEl.classList.contains('hidden'));
      const isErr = profileBannerEl.classList.contains('is-error') && !profileBannerEl.classList.contains('hidden');
      const text = (profileBannerEl.textContent || '').trim();
      if (isModalOpen && isErr && text) {
        alertEl.textContent = text;
        alertEl.classList.remove('hidden');
      } else {
        alertEl.textContent = '';
        alertEl.classList.add('hidden');
      }
    };
    const bannerObserver = new MutationObserver(syncModalAlert);
    bannerObserver.observe(profileBannerEl, { attributes: true, childList: true, characterData: true, subtree: true });
  }
  const pinCancelBtn = document.getElementById('tools-profile-pin-cancel-btn');
  if (pinCancelBtn) {
    pinCancelBtn.addEventListener('click', () => {
      resetToolsPinForm();
      setToolsProfilePanel('none');
    });
  }
  ['tools-pin-new', 'tools-pin-confirm'].forEach((id) => {
    const input = document.getElementById(id);
    if (!input) return;
    input.addEventListener('input', () => {
      if (isOfficerLoggedIn() && !isAttendanceAdminLoggedIn()) {
        const digitsOnly = input.value.replace(/\D+/g, '');
        if (input.value !== digitsOnly) {
          input.value = digitsOnly;
        }
      }
      const newVal = (document.getElementById('tools-pin-new')?.value || '').trim();
      const confVal = (document.getElementById('tools-pin-confirm')?.value || '').trim();
      if (confVal.length > 0 && newVal.length > 0) {
        if (newVal === confVal) {
          updateToolsPinFeedback('PIN entries match.', false);
        } else {
          updateToolsPinFeedback('Entries do not match yet.', true);
        }
      } else {
        updateToolsPinFeedback('');
      }
    });
  });
  document.querySelectorAll('[data-toggle-pin-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-toggle-pin-target');
      const input = targetId ? document.getElementById(targetId) : null;
      if (!input) return;
      const isHidden = input.type === 'password';
      input.type = isHidden ? 'text' : 'password';
      btn.classList.toggle('is-revealed', isHidden);
      btn.setAttribute('aria-label', isHidden ? 'Hide PIN' : 'Show PIN');
      btn.setAttribute('title', isHidden ? 'Hide PIN' : 'Show PIN');
    });
  });
  const profilePinForm = document.getElementById('tools-profile-pin-form');
  if (profilePinForm) {
    profilePinForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const newInput = document.getElementById('tools-pin-new');
      const confirmInput = document.getElementById('tools-pin-confirm');
      const saveBtn = document.getElementById('tools-pin-save-btn');
      if (!isDeveloperLoggedIn()) {
        updateToolsPinFeedback('PIN can only be changed by Developer in User Management.', true);
        return;
      }
      const isOfficerMode = isOfficerLoggedIn() && !isAttendanceAdminLoggedIn();
      const newPin = (newInput?.value || '').trim();
      const confirmPin = (confirmInput?.value || '').trim();
      if (isOfficerMode) {
        if (!/^\d+$/.test(newPin) || newPin.length < 4) {
          updateToolsPinFeedback('Enter at least 4 numeric digits (0–9 only).', true);
          if (newInput) newInput.focus();
          return;
        }
      } else if (newPin.length < 4 || newPin.length > 50) {
        updateToolsPinFeedback('Enter 4–50 characters (letters, digits, or symbols).', true);
        if (newInput) newInput.focus();
        return;
      }
      if (newPin !== confirmPin) {
        updateToolsPinFeedback('Both entries must match.', true);
        if (confirmInput) confirmInput.focus();
        return;
      }
      if (saveBtn) saveBtn.disabled = true;
      try {
        const result = isOfficerMode
          ? await changeOfficerPin(newPin, confirmPin)
          : await changeAdminPin(newPin, confirmPin);
        if (!result?.ok) {
          updateToolsPinFeedback(result?.message || 'Could not update PIN.', true);
          return;
        }
        resetToolsPinForm();
        setToolsProfilePanel('none');
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });
  }
  window.addEventListener('storage', (e) => {
    if (e.key === 'g4s_att_active_user_v1' || e.key === 'g4s_ata_active_user_v1') {
      syncToolsRoute();
      syncAppNotificationSubscription();
    }
  });
  const pfFormDownloadLink = document.getElementById('pf-form-download-link');
  if (pfFormDownloadLink) {
    pfFormDownloadLink.addEventListener('click', () => {
      recordMasterlog({
        category: 'pf_portal',
        module: 'Official PF Form',
        action: 'Download Official PF Form',
        status: 'info',
        target: 'PF_Inclusion_Form',
        details: 'Opened/downloaded Official Provident Fund Inclusion Form from Tools.'
      });
    });
  }
  state.sheetSyncPromise = loadSheetReferenceData();
  testConnection();
  seedAdminUserInFirestore();
  seedDeveloperUserInFirestore();
}

function syncClockClearButton() {
  if (!els.clockClearBtn || !els.clockInput) return;
  const hasVal = Boolean(els.clockInput.value && els.clockInput.value.trim().length > 0);
  els.clockClearBtn.classList.toggle('hidden', !hasVal);
}

function initClockAutocomplete() {
  if (!els.clockInput || !els.clockSuggestions || !els.clockAutocompleteWrap) {
    return;
  }

  syncClockClearButton();

  if (els.clockClearBtn) {
    els.clockClearBtn.addEventListener('click', () => {
      els.clockInput.value = '';
      syncClockClearButton();
      hideElement(els.lookupError);
      hideClockSuggestions();
      els.clockInput.focus();
    });
  }

  els.clockInput.addEventListener('input', () => {
    syncClockClearButton();
    hideElement(els.lookupError);
    updateClockSuggestions();
  });

  els.clockInput.addEventListener('focus', () => {
    scrollLookupForKeyboard();
    if (els.clockInput.value.trim()) {
      updateClockSuggestions();
    }
  });

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => {
      if (!els.clockSuggestions.classList.contains('hidden')) {
        positionClockSuggestions();
      }
    });
    window.visualViewport.addEventListener('scroll', () => {
      if (!els.clockSuggestions.classList.contains('hidden')) {
        positionClockSuggestions();
      }
    });
  }

  window.addEventListener('resize', () => {
    if (!els.clockSuggestions.classList.contains('hidden')) {
      positionClockSuggestions();
    }
  });

  els.clockInput.addEventListener('keydown', (event) => {
    if (els.clockSuggestions.classList.contains('hidden') || state.currentSuggestions.length === 0) {
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = (state.activeSuggestionIndex + 1) % state.currentSuggestions.length;
      setActiveSuggestion(next);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prev =
        state.activeSuggestionIndex <= 0
          ? state.currentSuggestions.length - 1
          : state.activeSuggestionIndex - 1;
      setActiveSuggestion(prev);
    } else if (event.key === 'Enter' && state.activeSuggestionIndex >= 0) {
      event.preventDefault();
      const chosen = state.currentSuggestions[state.activeSuggestionIndex];
      if (chosen) {
        selectSuggestion(chosen.clock);
      }
    } else if (event.key === 'Escape') {
      hideClockSuggestions();
    }
  });

  document.addEventListener('click', (event) => {
    if (!els.clockAutocompleteWrap.contains(event.target)) {
      hideClockSuggestions();
    }
  });
}

function scrollLookupForKeyboard() {
  if (window.innerWidth >= 900 || !els.lookupSection) {
    return;
  }
  setTimeout(() => {
    if (document.activeElement === els.clockInput) {
      els.lookupSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => {
        if (!els.clockSuggestions.classList.contains('hidden')) {
          positionClockSuggestions();
        }
      }, 220);
    }
  }, 140);
}

function positionClockSuggestions() {
  if (!els.clockAutocompleteWrap || !els.clockSuggestions) {
    return;
  }

  const vv = window.visualViewport;
  const visibleTop = vv ? vv.offsetTop : 0;
  const visibleHeight = vv ? vv.height : window.innerHeight;
  const visibleBottom = visibleTop + visibleHeight;

  const rect = els.clockAutocompleteWrap.getBoundingClientRect();
  const topbar = document.querySelector('.topbar');
  const topbarBottom = topbar ? topbar.getBoundingClientRect().bottom : 50;

  const spaceBelow = visibleBottom - rect.bottom - 10;
  const spaceAbove = rect.top - Math.max(visibleTop, topbarBottom) - 10;

  const shouldFlipAbove = spaceBelow < 150 && spaceAbove > spaceBelow;
  els.clockSuggestions.classList.toggle('is-above', shouldFlipAbove);

  const available = shouldFlipAbove ? spaceAbove : spaceBelow;
  const clampedMaxHeight = Math.max(112, Math.min(230, Math.floor(available)));
  els.clockSuggestions.style.maxHeight = clampedMaxHeight + 'px';
}

async function loadSheetReferenceData() {
  const apiUrl = getConfiguredUrl();
  if (apiUrl) {
    try {
      const sep = apiUrl.indexOf('?') === -1 ? '?' : '&';
      const resp = await fetch(`${apiUrl}${sep}action=pfdirectory&_=${Date.now()}`, {
        method: 'GET',
        redirect: 'follow'
      });
      if (resp.ok) {
        const json = await resp.json();
        if (json && json.ok && Array.isArray(json.entries) && json.entries.length > 0) {
          const entries = [];
          const byClock = new Map();
          const pfSet = new Set();

          for (const item of json.entries) {
            const clock = String(item?.clock || '').trim();
            if (!clock) continue;
            const name = String(item?.name || '').trim();
            const rank = String(item?.rank || '').trim();
            const joiningDateBangla = formatDateToBanglaIdFormat(String(item?.joiningDate || '').trim());
            const entry = {
              clock: clock,
              name: name,
              rank: rank,
              rankBangla: formatRankToBangla(rank),
              joiningDateBangla: joiningDateBangla,
              isInactive: Boolean(item?.isInactive),
              clockLower: clock.toLowerCase(),
              nameLower: name.toLowerCase()
            };
            entries.push(entry);
            byClock.set(clock, entry);
            const stripped = clock.replace(/^0+/, '');
            if (stripped && !byClock.has(stripped)) {
              byClock.set(stripped, entry);
            }
            if (item?.pfActivated) {
              pfSet.add(clock);
              if (stripped) pfSet.add(stripped);
            }
          }

          state.directory = entries;
          state.directoryByClock = byClock;
          state.directoryLoaded = true;
          state.pfActivatedSet = pfSet;
          state.pfActivatedLoaded = true;
          if (json.serviceEndDate) {
            state.serviceEndDate = String(json.serviceEndDate).trim();
          }
          if (document.activeElement === els.clockInput && els.clockInput.value.trim()) {
            updateClockSuggestions();
          }
          return;
        }
      }
    } catch (_) {
      // Fallback to gviz reference lookup below
    }
  }

  const fetchFirstGvizSheet = async (sheetCandidates, rangeStr) => {
    for (const sheetName of sheetCandidates) {
      const url =
        'https://docs.google.com/spreadsheets/d/' +
        SPREADSHEET_ID +
        '/gviz/tq?tqx=out:json&headers=0&sheet=' +
        encodeURIComponent(sheetName) +
        '&range=' +
        rangeStr;
      try {
        const rows = await fetchGvizRows(url);
        if (Array.isArray(rows) && rows.length > 0) {
          return rows;
        }
      } catch (_) {
        // Try next alias
      }
    }
    return [];
  };

  const [dirResult, pfResult] = await Promise.allSettled([
    (async () => {
      const dataRows = await fetchFirstGvizSheet(['PFData', 'Data'], 'B2:E500');
      if (dataRows.length > 0) return dataRows;
      return fetchFirstGvizSheet(['Guards', 'GuardsMaster'], 'B3:E1000');
    })(),
    fetchFirstGvizSheet(['PFActive', 'PFactivated'], 'B4:B1000')
  ]);

  if (dirResult.status === 'fulfilled') {
    const entries = [];
    const byClock = new Map();
    for (const row of dirResult.value) {
      const cells = row && row.c ? row.c : [];
      const clock = cleanGvizCell(cells[0]);
      const name = cleanGvizCell(cells[1]);
      const rank = cleanGvizCell(cells[2]);
      const joiningDateBangla = formatDateToBanglaIdFormat(cells[3]);
      if (!clock) {
        if (rank === 'Grand Total') break;
        continue;
      }
      const entry = {
        clock: clock,
        name: name,
        rank: rank,
        rankBangla: formatRankToBangla(rank),
        joiningDateBangla: joiningDateBangla,
        clockLower: clock.toLowerCase(),
        nameLower: name.toLowerCase()
      };
      entries.push(entry);
      byClock.set(clock, entry);
      const stripped = clock.replace(/^0+/, '');
      if (stripped && !byClock.has(stripped)) {
        byClock.set(stripped, entry);
      }
    }
    state.directory = entries;
    state.directoryByClock = byClock;
    state.directoryLoaded = true;
    if (document.activeElement === els.clockInput && els.clockInput.value.trim()) {
      updateClockSuggestions();
    }
  }

  if (pfResult.status === 'fulfilled') {
    const set = new Set();
    for (const row of pfResult.value) {
      const cells = row && row.c ? row.c : [];
      const clock = cleanGvizCell(cells[0]);
      if (clock) {
        set.add(clock);
      }
    }
    state.pfActivatedSet = set;
    state.pfActivatedLoaded = true;
  }
}

async function fetchGvizRows(url) {
  const response = await fetch(url, {
    method: 'GET',
    mode: 'cors',
    referrerPolicy: 'no-referrer'
  });
  if (!response.ok) {
    throw new Error('HTTP ' + response.status);
  }
  const text = await response.text();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new Error('Invalid gviz payload');
  }
  const json = JSON.parse(text.slice(start, end + 1));
  if (!json || !json.table || !Array.isArray(json.table.rows)) {
    return [];
  }
  return json.table.rows;
}

function cleanGvizCell(cell) {
  if (!cell) return '';
  const raw = cell.f !== undefined && cell.f !== null ? cell.f : cell.v;
  const val = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!val || val === '#N/A' || val === '#VALUE!' || val === '#REF!' || val === '#NAME?' || val === '#ERROR!') {
    return '';
  }
  return val;
}

function updateClockSuggestions() {
  const query = els.clockInput.value.trim().toLowerCase();
  if (!query || !state.directoryLoaded || state.directory.length === 0) {
    hideClockSuggestions();
    return;
  }

  const prefixMatches = [];
  const containsMatches = [];
  const nameMatches = [];

  for (const item of state.directory) {
    if (item && item.isInactive) continue;
    if (item.clockLower.startsWith(query)) {
      prefixMatches.push(item);
    } else if (item.clockLower.includes(query)) {
      containsMatches.push(item);
    } else if (item.nameLower.includes(query)) {
      nameMatches.push(item);
    }
  }

  const matches = prefixMatches.concat(containsMatches, nameMatches).slice(0, 8);
  if (matches.length === 0) {
    hideClockSuggestions();
    return;
  }

  state.currentSuggestions = matches;
  state.activeSuggestionIndex = -1;
  els.clockSuggestions.replaceChildren();

  matches.forEach((item, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'suggestion-item';
    btn.id = 'clock-suggestion-' + index;
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', 'false');

    const main = document.createElement('span');
    main.className = 'suggestion-main';

    const clockBadge = document.createElement('span');
    clockBadge.className = 'suggestion-clock';
    clockBadge.textContent = item.clock;

    const textWrap = document.createElement('span');
    textWrap.className = 'suggestion-text';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'suggestion-name';
    nameSpan.textContent = item.name || item.clock;

    const rankSpan = document.createElement('span');
    rankSpan.className = 'suggestion-rank';
    rankSpan.textContent = item.rank || '';

    textWrap.appendChild(nameSpan);
    if (item.rank) {
      textWrap.appendChild(rankSpan);
    }

    main.appendChild(clockBadge);
    main.appendChild(textWrap);
    btn.appendChild(main);

    if (state.pfActivatedSet.has(item.clock)) {
      const pfTag = document.createElement('span');
      pfTag.className = 'suggestion-pf-tag';
      pfTag.innerHTML =
        '<svg class="inline-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true"><path d="m20 6-11 11-5-5"/></svg><span>' +
        escapeHtmlAttr(t('lookup.pfTag')) +
        '</span>';
      btn.appendChild(pfTag);
    }

    btn.addEventListener('click', () => {
      selectSuggestion(item.clock);
    });

    els.clockSuggestions.appendChild(btn);
  });

  showElement(els.clockSuggestions);
  els.clockInput.setAttribute('aria-expanded', 'true');
  positionClockSuggestions();
}

function escapeHtmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function setActiveSuggestion(index) {
  const buttons = els.clockSuggestions.querySelectorAll('.suggestion-item');
  buttons.forEach((btn, idx) => {
    const active = idx === index;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
    if (active) {
      els.clockInput.setAttribute('aria-activedescendant', btn.id);
      btn.scrollIntoView({ block: 'nearest' });
    }
  });
  state.activeSuggestionIndex = index;
}

function hideClockSuggestions() {
  state.currentSuggestions = [];
  state.activeSuggestionIndex = -1;
  if (els.clockSuggestions) {
    hideElement(els.clockSuggestions);
    els.clockSuggestions.replaceChildren();
  }
  if (els.clockInput) {
    els.clockInput.setAttribute('aria-expanded', 'false');
    els.clockInput.removeAttribute('aria-activedescendant');
  }
}

function selectSuggestion(clock) {
  els.clockInput.value = clock;
  syncClockClearButton();
  hideClockSuggestions();
  performLookup(clock);
}

function initToolsMenu() {
  window.addEventListener('hashchange', syncToolsRoute);

  const toolsBackLinkConfigs = [
    { id: 'tools-page-back-btn', hash: '#tools' },
    { id: 'idcard-back-btn', hash: '#tools' },
    { id: 'pf-back-to-tools-btn', hash: '#tools' },
    { id: 'att-header-menu-btn', hash: '#tools' }
  ];
  toolsBackLinkConfigs.forEach(({ id, hash }) => {
    const linkEl = document.getElementById(id);
    if (linkEl) {
      linkEl.addEventListener('click', (event) => {
        event.preventDefault();
        navigateToHash(hash);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
  });

  if (els.toolsPfLink) {
    els.toolsPfLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-pf');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsDownloadLink) {
    els.toolsDownloadLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-download');
    });
  }

  if (els.toolsIdCardLink) {
    els.toolsIdCardLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-id-card');
    });
  }

  if (els.toolsNominalRollLink) {
    els.toolsNominalRollLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-nominal-roll');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsNominalRollBackBtn) {
    els.toolsNominalRollBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsClearanceCertLink) {
    els.toolsClearanceCertLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-clearance-cert');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsClearanceCertBackBtn) {
    els.toolsClearanceCertBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsApplicationsLink) {
    els.toolsApplicationsLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-applications');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsApplicationsBackBtn) {
    els.toolsApplicationsBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      const curHash = String(window.location.hash || '').toLowerCase();
      navigateToHash(curHash.startsWith('#tools-applications-') ? '#tools-applications' : '#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  document.querySelectorAll('[data-app-open]').forEach((card) => {
    card.addEventListener('click', (event) => {
      event.preventDefault();
      const slug = card.getAttribute('data-app-open') || '';
      navigateToHash(slug ? `#tools-applications-${slug}` : '#tools-applications');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  const appsDetailBackBtn = document.getElementById('apps-detail-back-btn');
  if (appsDetailBackBtn) {
    appsDetailBackBtn.addEventListener('click', () => {
      navigateToHash('#tools-applications');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsFinanceLink) {
    els.toolsFinanceLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-finance');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsBrimpLink) {
    els.toolsBrimpLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash(isDeveloperLoggedIn() ? '#tools-brimp-menu' : '#tools-brimp');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsBrimpBackBtn) {
    els.toolsBrimpBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      const target = els.toolsBrimpBackBtn.getAttribute('href') || '#tools';
      navigateToHash(target);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsFinanceBackBtn) {
    els.toolsFinanceBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      const curHash = String(window.location.hash || '').toLowerCase();
      navigateToHash(curHash.startsWith('#tools-finance-') ? '#tools-finance' : '#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  document.querySelectorAll('[data-fin-open]').forEach((card) => {
    card.addEventListener('click', (event) => {
      event.preventDefault();
      const slug = card.getAttribute('data-fin-open') || '';
      navigateToHash(slug ? `#tools-finance-${slug}` : '#tools-finance');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  if (els.toolsFinanceRecruitmentLink) {
    els.toolsFinanceRecruitmentLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-recruitment-bill');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  const appsShortcutClearance = document.getElementById('apps-shortcut-clearance');
  if (appsShortcutClearance) {
    appsShortcutClearance.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-clearance-cert');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsProfileLink) {
    els.toolsProfileLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-profile');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsProfileBackBtn) {
    els.toolsProfileBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsAttendanceSettingsLink) {
    els.toolsAttendanceSettingsLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-attendance-admin-settings');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsAttendanceBackBtn) {
    els.toolsAttendanceBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsAttendanceAdminLink) {
    els.toolsAttendanceAdminLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-attendance-admin');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  const ataSettingsBackBtn = document.getElementById('ata-settings-back-btn');
  if (ataSettingsBackBtn) {
    ataSettingsBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsUserManagementLink) {
    els.toolsUserManagementLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-user-management');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsUserManagementBackBtn) {
    els.toolsUserManagementBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsPushNotificationsLink) {
    els.toolsPushNotificationsLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-push-notifications');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsPushNotificationsBackBtn) {
    els.toolsPushNotificationsBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsTrainingLink) {
    els.toolsTrainingLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-training');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsTrainingBackBtn) {
    els.toolsTrainingBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsMasterlogsLink) {
    els.toolsMasterlogsLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-masterlogs');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsMasterlogsBackBtn) {
    els.toolsMasterlogsBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsLimitationsLink) {
    els.toolsLimitationsLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-limitations');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsBackupLink) {
    els.toolsBackupLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-backup');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsBackupBackBtn) {
    els.toolsBackupBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      const currentHash = String(window.location.hash || '').toLowerCase();
      const panel = getBackupPanelFromHash(currentHash);
      navigateToHash(panel && panel !== 'menu' ? '#tools-backup' : '#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsPfExportLink) {
    els.toolsPfExportLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-pf-export');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsPfExportBackBtn) {
    els.toolsPfExportBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsRecruitmentBillLink) {
    els.toolsRecruitmentBillLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-recruitment-bill');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsRecruitmentBillBackBtn) {
    els.toolsRecruitmentBillBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-finance');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsScriptRunnerLink) {
    els.toolsScriptRunnerLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-script-runner');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsScriptRunnerBackBtn) {
    els.toolsScriptRunnerBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsSheetTabsLink) {
    els.toolsSheetTabsLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-sheet-tabs');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsSheetTabsBackBtn) {
    els.toolsSheetTabsBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsMushakLink) {
    els.toolsMushakLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-mushak-challan');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsMushakBackBtn) {
    els.toolsMushakBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsNidStudioLink) {
    els.toolsNidStudioLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-nid-studio');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsNidStudioBackBtn) {
    els.toolsNidStudioBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsPdfUploadLink) {
    els.toolsPdfUploadLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-pdf-upload');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsPdfUploadBackBtn) {
    els.toolsPdfUploadBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsDeadlinesLink) {
    els.toolsDeadlinesLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-deadlines');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsDeadlinesBackBtn) {
    els.toolsDeadlinesBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsGuardInfoLink) {
    els.toolsGuardInfoLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-guard-info');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsGuardInfoBackBtn) {
    els.toolsGuardInfoBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsWagesLink) {
    els.toolsWagesLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-wages');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsWagesBackBtn) {
    els.toolsWagesBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  document.querySelectorAll('#ata-backup-menu a[href^="#tools-backup-"]').forEach((link) => {
    link.addEventListener('click', (event) => {
      const targetHash = link.getAttribute('href');
      if (!targetHash) return;
      event.preventDefault();
      navigateToHash(targetHash);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  document.querySelectorAll('[data-hp-audience-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-hp-audience-btn');
      if (target === 'user' || target === 'admin') {
        toolsHelpAudienceOverride = target;
        syncToolsHelpAudienceUI();
      }
    });
  });

  if (els.toolsFaqLink) {
    els.toolsFaqLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-faq');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsFaqBackBtn) {
    els.toolsFaqBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsPrivacyLink) {
    els.toolsPrivacyLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-privacy');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsPrivacyBackBtn) {
    els.toolsPrivacyBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsTermsLink) {
    els.toolsTermsLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-terms');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsTermsBackBtn) {
    els.toolsTermsBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsAboutLink) {
    els.toolsAboutLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-about');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsAboutBackBtn) {
    els.toolsAboutBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsAboutDevLink) {
    els.toolsAboutDevLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-about-developer');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsAboutDevBackBtn) {
    els.toolsAboutDevBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsContactLink) {
    els.toolsContactLink.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools-contact');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (els.toolsContactBackBtn) {
    els.toolsContactBackBtn.addEventListener('click', (event) => {
      event.preventDefault();
      navigateToHash('#tools');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }
}

const IDCARD_FIELD_KEYS = [
  'name',
  'rank',
  'clock',
  'joining',
  'phone',
  'address',
  'blood',
  'nid',
  'type',
  'division'
];

const IDCARD_DEFAULTS = {
  type: 'স্থায়ী',
  division: 'সার্ভিস অপারেশনস'
};

const CLIENT_BLOOD_GROUP_MAP = {
  'A+': 'এ পজিটিভ',
  'A +': 'এ পজিটিভ',
  'A POSITIVE': 'এ পজিটিভ',
  'A-': 'এ নেগেটিভ',
  'A -': 'এ নেগেটিভ',
  'A NEGATIVE': 'এ নেগেটিভ',
  'B+': 'বি পজিটিভ',
  'B +': 'বি পজিটিভ',
  'B POSITIVE': 'বি পজিটিভ',
  'B-': 'বি নেগেটিভ',
  'B -': 'বি নেগেটিভ',
  'B NEGATIVE': 'বি নেগেটিভ',
  'O+': 'ও পজিটিভ',
  'O +': 'ও পজিটিভ',
  'O POSITIVE': 'ও পজিটিভ',
  'O-': 'ও নেগেটিভ',
  'O -': 'ও নেগেটিভ',
  'O NEGATIVE': 'ও নেগেটিভ',
  'AB+': 'এবি পজিটিভ',
  'AB +': 'এবি পজিটিভ',
  'AB POSITIVE': 'এবি পজিটিভ',
  'AB-': 'এবি নেগেটিভ',
  'AB -': 'এবি নেগেটিভ',
  'AB NEGATIVE': 'এবি নেগেটিভ',
  'এ+': 'এ পজিটিভ',
  'এ-': 'এ নেগেটিভ',
  'বি+': 'বি পজিটিভ',
  'বি-': 'বি নেগেটিভ',
  'ও+': 'ও পজিটিভ',
  'ও-': 'ও নেগেটিভ',
  'এবি+': 'এবি পজিটিভ',
  'এবি-': 'এবি নেগেটিভ',
  'এ পজিটিভ': 'এ পজিটিভ',
  'এ পিজিটিভ': 'এ পজিটিভ',
  'এ পজেটিভ': 'এ পজিটিভ',
  'এ নেগেটিভ': 'এ নেগেটিভ',
  'এ নেগেটীভ': 'এ নেগেটিভ',
  'বি পজিটিভ': 'বি পজিটিভ',
  'বি পিজিটিভ': 'বি পজিটিভ',
  'বি পজেটিভ': 'বি পজিটিভ',
  'বি নেগেটিভ': 'বি নেগেটিভ',
  'বি নেগেটীভ': 'বি নেগেটিভ',
  'ও পজিটিভ': 'ও পজিটিভ',
  'ও পিজিটিভ': 'ও পজিটিভ',
  'ও পজেটিভ': 'ও পজিটিভ',
  'ও নেগেটিভ': 'ও নেগেটিভ',
  'ও নেগেটীভ': 'ও নেগেটিভ',
  'এবি পজিটিভ': 'এবি পজিটিভ',
  'এবি পিজিটিভ': 'এবি পজিটিভ',
  'এবি পজেটিভ': 'এবি পজিটিভ',
  'এবি নেগেটিভ': 'এবি নেগেটিভ',
  'এবি নেগেটীভ': 'এবি নেগেটিভ'
};

const CLIENT_CANONICAL_BLOOD_MAP = {
  'A+': 'এ পজিটিভ',
  'A-': 'এ নেগেটিভ',
  'B+': 'বি পজিটিভ',
  'B-': 'বি নেগেটিভ',
  'O+': 'ও পজিটিভ',
  'O-': 'ও নেগেটিভ',
  'AB+': 'এবি পজিটিভ',
  'AB-': 'এবি নেগেটিভ'
};

function normalizeBloodGroupToBangla(raw) {
  if (!raw) return '';
  const str = String(raw).trim();
  if (!str) return '';
  const upper = str.toUpperCase().replace(/\s+/g, ' ').trim();
  if (CLIENT_BLOOD_GROUP_MAP[upper]) return CLIENT_BLOOD_GROUP_MAP[upper];
  const compact = upper.replace(/\s+/g, '');
  if (CLIENT_BLOOD_GROUP_MAP[compact]) return CLIENT_BLOOD_GROUP_MAP[compact];
  const signMatch = str.replace(/\s+/g, '');
  if (CLIENT_BLOOD_GROUP_MAP[signMatch]) return CLIENT_BLOOD_GROUP_MAP[signMatch];

  const cleaned = str
    .replace(/(?:blood\s*group|blood|group|rh|রক্তের\s*গ্রুপ|ব্লাড\s*গ্রুপ|গ্রুপ)/giu, ' ')
    .replace(/[()[\]{}:ঃ.,/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const bnMatch = cleaned.match(
    /(এবি|এ|বি|ও)\s*(পজিটিভ|পজেটিভ|পিজিটিভ|পসিটিভ|\+|নেগেটিভ|নেগেটীভ|নেগেটিব|-)/u
  );
  if (bnMatch) {
    const groupMap = { এবি: 'AB', এ: 'A', বি: 'B', ও: 'O' };
    const abo = groupMap[bnMatch[1]];
    const rh = /(\+|পজি|পজে|পিজি|পসি)/u.test(bnMatch[2]) ? '+' : '-';
    return CLIENT_CANONICAL_BLOOD_MAP[abo + rh] || '';
  }

  const en = cleaned
    .toUpperCase()
    .replace(/\bPOSITIVE\b|\bPOS\b|\+\s*VE\b|VE\s*\+/g, '+')
    .replace(/\bNEGATIVE\b|\bNEG\b|-\s*VE\b|VE\s*-/g, '-')
    .replace(/(?:^|\s)0(?=\s*[+-])/g, ' O')
    .replace(/\s+/g, ' ')
    .trim();

  const enMatch =
    en.match(/(?:^|[^A-Z])(AB|A|B|O)\s*([+-])/) ||
    en.match(/([+-])\s*(AB|A|B|O)(?:[^A-Z]|$)/);
  if (enMatch) {
    const abo = enMatch[1] === '+' || enMatch[1] === '-' ? enMatch[2] : enMatch[1];
    const rh = enMatch[1] === '+' || enMatch[1] === '-' ? enMatch[1] : enMatch[2];
    return CLIENT_CANONICAL_BLOOD_MAP[abo + rh] || '';
  }

  return '';
}

const RANK_BANGLA_MAP = {
  'security guard': 'সিকিউরিটি গার্ড',
  guard: 'সিকিউরিটি গার্ড',
  sg: 'সিকিউরিটি গার্ড',
  'senior security guard': 'সিনিয়র সিকিউরিটি গার্ড',
  'sr. security guard': 'সিনিয়র সিকিউরিটি গার্ড',
  supervisor: 'সুপারভাইজার',
  inspector: 'ইন্সপেক্টর',
  'lady security guard': 'লেডি সিকিউরিটি গার্ড',
  'lady guard': 'লেডি সিকিউরিটি গার্ড',
  lsg: 'লেডি সিকিউরিটি গার্ড',
  aao: 'এ এ ও',
  'a.a.o': 'এ এ ও',
  dao: 'ডি এ ও',
  'd.a.o': 'ডি এ ও'
};

const RANK_ENGLISH_MAP = {
  'security guard': 'Security Guard',
  guard: 'Security Guard',
  sg: 'Security Guard',
  'senior security guard': 'Security Guard',
  'sr. security guard': 'Security Guard',
  'lady security guard': 'Lady Security Guard',
  'lady guard': 'Lady Security Guard',
  lsg: 'Lady Security Guard',
  supervisor: 'Supervisor',
  inspector: 'Inspector',
  aao: 'AAO',
  'a.a.o': 'AAO',
  dao: 'DAO',
  'd.a.o': 'DAO',
  'সিকিউরিটি গার্ড': 'Security Guard',
  'সিনিয়র সিকিউরিটি গার্ড': 'Security Guard',
  'সিনিয়র সিকিউরিটি গার্ড': 'Security Guard',
  'লেডি সিকিউরিটি গার্ড': 'Lady Security Guard',
  'সুপারভাইজার': 'Supervisor',
  'ইন্সপেক্টর': 'Inspector',
  'এ এ ও': 'AAO',
  'এ.এ.ও': 'AAO',
  'ডি এ ও': 'DAO',
  'ডি.এ.ও': 'DAO'
};

function normalizeRankToEnglish(rank) {
  const raw = String(rank || '').trim();
  if (!raw) return '';
  const normalized = raw.normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
  if (Object.prototype.hasOwnProperty.call(RANK_ENGLISH_MAP, normalized)) {
    return RANK_ENGLISH_MAP[normalized];
  }
  const noDots = normalized.replace(/\./g, '').replace(/\s+/g, ' ').trim();
  if (Object.prototype.hasOwnProperty.call(RANK_ENGLISH_MAP, noDots)) {
    return RANK_ENGLISH_MAP[noDots];
  }
  return '';
}

function formatRankToBangla(rank) {
  const raw = String(rank || '').trim();
  if (!raw) return '';
  const normalized = raw.normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
  if (Object.prototype.hasOwnProperty.call(RANK_BANGLA_MAP, normalized)) {
    return RANK_BANGLA_MAP[normalized];
  }
  const en = normalizeRankToEnglish(raw);
  if (en) {
    const enKey = en.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(RANK_BANGLA_MAP, enKey)) {
      return RANK_BANGLA_MAP[enKey];
    }
  }
  return raw;
}

const BANGLA_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

const BANGLA_MONTHS = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর'
];

const ENGLISH_MONTH_MAP = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11
};

function toBanglaDigits(value) {
  return String(value || '').replace(/[0-9]/g, (d) => BANGLA_DIGITS[Number(d)]);
}

function toEnglishNumeric(value) {
  return String(value || '')
    .replace(/[০-৯]/g, (d) => String(BANGLA_DIGITS.indexOf(d)))
    .replace(/[^0-9]/g, '');
}

function normalizeBangladeshiPhone(value) {
  let digits = toEnglishNumeric(value);
  if (!digits) return '';
  if (digits.startsWith('008801') && digits.length === 15) {
    digits = '0' + digits.slice(5);
  } else if (digits.startsWith('8801') && digits.length === 13) {
    digits = '0' + digits.slice(3);
  } else if (digits.startsWith('88001') && digits.length === 14) {
    digits = digits.slice(3);
  } else if (digits.length === 10 && digits.startsWith('1')) {
    digits = '0' + digits;
  }
  return digits;
}

function formatDateToBanglaIdFormat(cellOrValue) {
  if (!cellOrValue) return '';

  let year = null;
  let monthIndex = null;
  let day = null;

  if (typeof cellOrValue === 'object' && cellOrValue !== null) {
    const rawV = cellOrValue.v !== undefined && cellOrValue.v !== null ? String(cellOrValue.v) : '';
    const gvizMatch = rawV.match(/^Date\(\s*(\d{4})\s*,\s*(\d{1,2})\s*,\s*(\d{1,2})/);
    if (gvizMatch) {
      year = parseInt(gvizMatch[1], 10);
      monthIndex = parseInt(gvizMatch[2], 10);
      day = parseInt(gvizMatch[3], 10);
    }
  }

  if (year === null || monthIndex === null || day === null) {
    const text =
      typeof cellOrValue === 'object' && cellOrValue !== null
        ? cleanGvizCell(cellOrValue)
        : String(cellOrValue).trim();

    if (!text) return '';

    // 1. DD-MMM-YYYY or D-MMM-YY (e.g. 01-Apr-2000 or 29-Jul-03)
    const dmyText = text.match(/^(\d{1,2})[\s\-\/]([A-Za-z]+)[\s\-\/](\d{2,4})$/);
    if (dmyText) {
      const m = ENGLISH_MONTH_MAP[dmyText[2].toLowerCase()];
      if (m !== undefined) {
        day = parseInt(dmyText[1], 10);
        monthIndex = m;
        let yr = parseInt(dmyText[3], 10);
        if (dmyText[3].length === 2) {
          yr = yr >= 50 ? 1900 + yr : 2000 + yr;
        }
        year = yr;
      }
    }

    // 2. YYYY-MM-DD (or ISO timestamp)
    if (year === null) {
      const isoMatch = text.match(/^(\d{4})[\-\/](\d{1,2})[\-\/](\d{1,2})(?:[T\s].*)?$/);
      if (isoMatch) {
        year = parseInt(isoMatch[1], 10);
        monthIndex = parseInt(isoMatch[2], 10) - 1;
        day = parseInt(isoMatch[3], 10);
      }
    }

    // 3. DD/MM/YYYY or DD-MM-YYYY
    if (year === null) {
      const dmyNum = text.match(/^(\d{1,2})[\-\/](\d{1,2})[\-\/](\d{2,4})$/);
      if (dmyNum) {
        day = parseInt(dmyNum[1], 10);
        monthIndex = parseInt(dmyNum[2], 10) - 1;
        let yr = parseInt(dmyNum[3], 10);
        if (dmyNum[3].length === 2) {
          yr = yr >= 50 ? 1900 + yr : 2000 + yr;
        }
        year = yr;
      }
    }
  }

  if (
    year === null ||
    monthIndex === null ||
    day === null ||
    monthIndex < 0 ||
    monthIndex > 11 ||
    day < 1 ||
    day > 31
  ) {
    return '';
  }

  const ddBangla = toBanglaDigits(String(day).padStart(2, '0'));
  const monthBangla = BANGLA_MONTHS[monthIndex];
  const yyyyBangla = toBanglaDigits(String(year));
  return ddBangla + '-' + monthBangla + '-' + yyyyBangla;
}

const idcardLookupCache = new Map();
const idcardSlotLocked = { p1: false, p2: false };
const idcardEnglishNameHints = { p1: '', p2: '' };
let lastSavedIdCardSignature = '';

function setIdCardNameHint(slot, englishName) {
  const cleanName = String(englishName || '').trim();
  idcardEnglishNameHints[slot] = cleanName;
  const hintEl = document.getElementById('idcard-name-hint-' + slot);
  if (!hintEl) return;
  if (cleanName) {
    hintEl.textContent = t('idcard.nameBranchHint', { name: cleanName });
    hintEl.classList.add('is-present');
    showElement(hintEl);
  } else {
    hintEl.textContent = '';
    hintEl.classList.remove('is-present');
    hideElement(hintEl);
  }
}

function getLocalIdCardInfo(clock) {
  const cleanClock = String(clock || '').trim();
  const empty = {
    name: '',
    englishName: '',
    joiningDateBangla: '',
    rankEnglish: '',
    rankBangla: '',
    phone: '',
    blood: '',
    nid: '',
    address: '',
    type: '',
    division: '',
    lockedByGuardsMaster: false
  };
  if (!cleanClock) return empty;
  const stripped = cleanClock.replace(/^0+/, '');
  const entry =
    state.directoryByClock.get(cleanClock) ||
    (stripped ? state.directoryByClock.get(stripped) : null);
  if (!entry) return empty;
  return {
    ...empty,
    englishName: String(entry.name || '').trim(),
    joiningDateBangla: entry.joiningDateBangla || '',
    rankEnglish: normalizeRankToEnglish(entry.rank || entry.rankBangla),
    rankBangla: entry.rankBangla || formatRankToBangla(entry.rank)
  };
}

function pickValidIdDocNumber(...candidates) {
  for (const raw of candidates) {
    const str = String(raw || '').trim();
    if (!str) continue;
    const low = str.toLowerCase();
    if (low === 'n/a' || low === 'na' || low === 'nil' || low === 'none' || low === '-' || low === '--' || low === 'no') {
      continue;
    }
    const digits = toEnglishNumeric(str);
    if (digits && !/^0+$/.test(digits)) {
      return digits;
    }
    if (/[0-9০-৯]/.test(str)) {
      return str;
    }
  }
  return '';
}

function buildBanglaAddress(bnAddress, bnDistrict) {
  const addr = String(bnAddress || '').trim();
  const dist = String(bnDistrict || '').trim();
  if (!addr && !dist) return '';
  if (!addr) return 'জেলা: ' + dist;
  if (!dist) return addr;
  const normAddr = addr.normalize('NFC');
  const normDist = dist.normalize('NFC');
  if (normAddr.includes(normDist)) {
    return addr;
  }
  return addr + ', জেলা: ' + dist;
}

function formatIdCardLookupResult(data, localInfo) {
  const off = (data && data.official) || {};
  const usr = (data && data.userInput) || {};

  const rawJoiningUser = String(usr.joining || '').trim();
  const joiningUser = rawJoiningUser
    ? (formatDateToBanglaIdFormat(rawJoiningUser) || rawJoiningUser)
    : '';
  const joiningOfficial = off.joiningDate ? formatDateToBanglaIdFormat(off.joiningDate) : '';

  const rawRankUser = String(usr.rank || '').trim();
  const rankUser = rawRankUser ? formatRankToBangla(rawRankUser) : '';
  const rankOfficial = off.rank ? formatRankToBangla(off.rank) : '';
  const rankUserEn = rawRankUser ? normalizeRankToEnglish(rawRankUser) : '';
  const rankOfficialEn = off.rank ? normalizeRankToEnglish(off.rank) : '';

  const rawPhone = String(usr.phone || off.phone || '').trim();
  const cleanPhone = rawPhone ? (normalizeBangladeshiPhone(rawPhone) || rawPhone) : '';

  const cleanNid = pickValidIdDocNumber(usr.nid, off.nid, off.bcNumber);
  const officialBnAddress = buildBanglaAddress(off.bnAddress, off.bnDistrict);

  const resolvedName = String(usr.name || off.bnName || '').trim();
  const resolvedAddress = String(usr.address || officialBnAddress || '').trim();
  const hasBanglaText = (val) => /[\u0980-\u09FF]/.test(String(val || ''));
  const fromGuardsMaster = Boolean(data && data.source === 'GuardsMaster');

  return {
    name: resolvedName,
    englishName: String(off.name || localInfo.englishName || '').trim(),
    rankEnglish: rankOfficialEn || localInfo.rankEnglish || '',
    rankBangla: rankOfficial || localInfo.rankBangla || '',
    joiningDateBangla: joiningOfficial || localInfo.joiningDateBangla || '',
    phone: cleanPhone,
    blood: normalizeBloodGroupToBangla(usr.blood || off.blood || ''),
    nid: cleanNid,
    address: resolvedAddress,
    type: String(usr.type || '').trim(),
    division: String(usr.division || '').trim(),
    lockedByGuardsMaster: Boolean(
      fromGuardsMaster && hasBanglaText(resolvedName) && hasBanglaText(resolvedAddress)
    )
  };
}

async function resolveExistingIdCardInfo(clock) {
  const cleanClock = String(clock || '').trim();
  const localInfo = getLocalIdCardInfo(cleanClock);
  if (!cleanClock) return localInfo;

  if (idcardLookupCache.has(cleanClock)) {
    return idcardLookupCache.get(cleanClock);
  }

  const apiUrl = getConfiguredUrl();
  if (!apiUrl) {
    return localInfo;
  }

  try {
    const data = await callAppsScript(apiUrl, {
      action: 'idcardlookup',
      clock: cleanClock
    });
    if (data && data.ok === true) {
      const formatted = data.found ? formatIdCardLookupResult(data, localInfo) : localInfo;
      idcardLookupCache.set(cleanClock, formatted);
      return formatted;
    }
  } catch (_) {
    // Fall back below if idcardlookup is unavailable or offline
  }

  if (localInfo.joiningDateBangla || localInfo.rankBangla) {
    return localInfo;
  }

  const stripped = cleanClock.replace(/^0+/, '');
  const entryExistsInDir =
    state.directoryLoaded &&
    (state.directoryByClock.has(cleanClock) || (stripped && state.directoryByClock.has(stripped)));
  if (entryExistsInDir) {
    return localInfo;
  }

  try {
    const data = await callAppsScript(apiUrl, {
      action: 'lookup',
      clock: cleanClock
    });
    if (data && data.ok === true && data.record) {
      const fallback = {
        ...localInfo,
        englishName: String(data.record.name || localInfo.englishName || '').trim(),
        joiningDateBangla: data.record.joiningDate
          ? formatDateToBanglaIdFormat(data.record.joiningDate)
          : '',
        rankEnglish: data.record.rank ? normalizeRankToEnglish(data.record.rank) : '',
        rankBangla: data.record.rank ? formatRankToBangla(data.record.rank) : ''
      };
      idcardLookupCache.set(cleanClock, fallback);
      return fallback;
    }
  } catch (_) {
    // Existing sheet lookup is optional; ignore lookup network errors cleanly
  }
  return localInfo;
}

function extractIdCardSlotEntry(slotFields) {
  if (!slotFields || !slotFields.clock || !slotFields.clock.input) return null;
  const rawClock = slotFields.clock.input.value.trim();
  const clock = toEnglishNumeric(rawClock) || rawClock;
  if (!clock) return null;

  const valOf = (key) => (slotFields[key] && slotFields[key].input ? slotFields[key].input.value.trim() : '');
  const hasBangla = (s) => /[\u0980-\u09FF]/.test(s);

  const rawName = valOf('name').replace(/[A-Za-z]/g, '').replace(/\s+/g, ' ').trim();
  const cleanName = hasBangla(rawName) ? rawName : '';

  const rawPhone = valOf('phone');
  const cleanPhone = rawPhone
    ? (normalizeBangladeshiPhone(rawPhone) || toEnglishNumeric(rawPhone).replace(/[^0-9]/g, ''))
    : '';

  const rawAddress = toBanglaDigits(valOf('address')).replace(/[A-Za-z]/g, '').replace(/\s+/g, ' ').trim();
  const cleanAddress = hasBangla(rawAddress) ? rawAddress : '';

  const rawBlood = valOf('blood');
  const cleanBlood = rawBlood ? (normalizeBloodGroupToBangla(rawBlood) || rawBlood) : '';

  const rawNid = valOf('nid');
  const cleanNid = rawNid ? toEnglishNumeric(rawNid).replace(/[^0-9]/g, '') : '';

  const entry = {
    clock: clock,
    name: cleanName,
    phone: cleanPhone,
    address: cleanAddress,
    blood: cleanBlood,
    nid: cleanNid
  };

  const hasMeaningful = ['name', 'phone', 'address', 'blood', 'nid'].some(
    (k) => Boolean(entry[k])
  );
  return hasMeaningful ? entry : null;
}

async function saveIdCardSlotsToMaster(p1Fields, p2Fields) {
  const apiUrl = getConfiguredUrl();
  if (!apiUrl) return;

  const entries = [extractIdCardSlotEntry(p1Fields), extractIdCardSlotEntry(p2Fields)].filter(Boolean);
  if (entries.length === 0) return;

  const signature = JSON.stringify(entries);
  if (signature === lastSavedIdCardSignature) return;
  lastSavedIdCardSignature = signature;

  entries.forEach((e) => {
    if (e.clock) idcardLookupCache.delete(e.clock);
  });

  try {
    const res = await callAppsScript(apiUrl, {
      action: 'saveidcardinput',
      entries: entries
    });
    if (!res || res.ok !== true) {
      if (lastSavedIdCardSignature === signature) {
        lastSavedIdCardSignature = '';
      }
    }
  } catch (_) {
    if (lastSavedIdCardSignature === signature) {
      lastSavedIdCardSignature = '';
    }
  }
}

function getIdCardSlotElements(slot) {
  const fields = {};
  IDCARD_FIELD_KEYS.forEach((key) => {
    fields[key] = {
      input: document.getElementById('idcard-edit-' + slot + '-' + key),
      cell: document.getElementById('idcard-' + slot + '-' + key)
    };
  });
  return fields;
}

function applyIdCardSlotDefaults(slotFields) {
  Object.keys(IDCARD_DEFAULTS).forEach((key) => {
    const pair = slotFields[key];
    if (pair && pair.input) {
      pair.input.value = IDCARD_DEFAULTS[key];
    }
  });
}

function syncIdCardSlotToSheet(slot, fields) {
  IDCARD_FIELD_KEYS.forEach((key) => {
    const pair = fields[key];
    if (pair && pair.input && pair.cell) {
      const raw = pair.input.value.trim();
      if (key === 'blood') {
        pair.cell.textContent = normalizeBloodGroupToBangla(raw);
      } else if (key === 'rank') {
        pair.cell.textContent = formatRankToBangla(raw);
      } else if (key === 'type') {
        pair.cell.textContent = IDCARD_DEFAULTS.type;
      } else if (key === 'division') {
        pair.cell.textContent = IDCARD_DEFAULTS.division;
      } else {
        const useBanglaDigits = key === 'clock' || key === 'phone' || key === 'nid';
        pair.cell.textContent = useBanglaDigits ? toBanglaDigits(raw) : raw;
      }
    }
  });

  const badge = slot === 'p1' ? els.idcardReviewP1Badge : els.idcardReviewP2Badge;
  const clockVal = fields.clock && fields.clock.input ? fields.clock.input.value.trim() : '';
  if (badge) {
    badge.textContent = t('idcard.clockPrefix') + (clockVal || '—');
  }
}

function wireIdCardCompanyLogos() {
  const logos = document.querySelectorAll('.idcard-company-logo');
  logos.forEach((img) => {
    let triedPublicPath = false;
    const fallback = img.parentElement
      ? img.parentElement.querySelector('.idcard-company-logo-fallback')
      : null;
    img.addEventListener('error', () => {
      if (!triedPublicPath) {
        triedPublicPath = true;
        img.src = './assets/aistudio/images__1__44af763e.png';
        return;
      }
      img.classList.add('hidden');
      if (fallback) {
        fallback.classList.remove('hidden');
      }
    });
  });
}

function showIdCardShareStatus(type, message) {
  if (!els.idcardShareStatus || !els.idcardShareStatusText) {
    return;
  }
  els.idcardShareStatus.classList.remove('status-info', 'status-error', 'status-warning');
  els.idcardShareStatus.classList.add(type === 'error' ? 'status-error' : 'status-info');
  els.idcardShareStatusText.textContent = message;
  showElement(els.idcardShareStatus);
}

function setIdCardSharingState(active, mode = 'share') {
  if (els.idcardShareBtn) {
    els.idcardShareBtn.disabled = active;
  }
  if (els.idcardDownloadBtn) {
    els.idcardDownloadBtn.disabled = active;
  }
  if (els.idcardPrintBtn) {
    els.idcardPrintBtn.disabled = active;
  }
  if (els.idcardEditAgainBtn) {
    els.idcardEditAgainBtn.disabled = active;
  }
  if (els.idcardShareLabel) {
    els.idcardShareLabel.textContent = active && mode === 'share' ? t('idcard.preparingPdf') : 'Share';
  }
  if (els.idcardDownloadLabel) {
    els.idcardDownloadLabel.textContent = active && mode === 'download' ? t('idcard.preparingPdf') : 'Download';
  }
  if (active && mode === 'share') {
    showElement(els.idcardShareSpinner);
  } else {
    hideElement(els.idcardShareSpinner);
  }
  if (active && mode === 'download') {
    showElement(els.idcardDownloadSpinner);
  } else {
    hideElement(els.idcardDownloadSpinner);
  }
}

function setIdCardPrintingState(active) {
  if (els.idcardPrintBtn) {
    els.idcardPrintBtn.disabled = active;
  }
  if (els.idcardShareBtn) {
    els.idcardShareBtn.disabled = active;
  }
  if (els.idcardDownloadBtn) {
    els.idcardDownloadBtn.disabled = active;
  }
  if (els.idcardEditAgainBtn) {
    els.idcardEditAgainBtn.disabled = active;
  }
  if (els.idcardPrintLabel) {
    els.idcardPrintLabel.textContent = active ? t('idcard.preparingPrint') : t('idcard.printBtn');
  }
  if (active) {
    showElement(els.idcardPrintSpinner);
  } else {
    hideElement(els.idcardPrintSpinner);
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not encode PDF file.'));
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

let idcardLogoDataUrlPromise = null;

async function loadIdCardLogoDataUrl() {
  if (!idcardLogoDataUrlPromise) {
    idcardLogoDataUrlPromise = (async () => {
      try {
        const resp = await fetch('./assets/aistudio/images__1__44af763e.png');
        if (!resp.ok) return '';
        const blob = await resp.blob();
        const dataUrl = await blobToDataUrl(blob);
        return typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') ? dataUrl : '';
      } catch (_) {
        return '';
      }
    })();
  }
  const res = await idcardLogoDataUrlPromise;
  if (!res) idcardLogoDataUrlPromise = null;
  return res;
}

async function prepareIdCardImages(rootEl) {
  if (!rootEl) return;
  const logoDataUrl = await loadIdCardLogoDataUrl();
  const imgs = Array.from(rootEl.querySelectorAll('img'));
  await Promise.all(
    imgs.map(async (img) => {
      img.loading = 'eager';
      img.decoding = 'sync';
      if (img.classList.contains('idcard-company-logo')) {
        if (logoDataUrl && img.src !== logoDataUrl) {
          img.src = logoDataUrl;
        } else if (!img.getAttribute('src')) {
          img.src = './assets/aistudio/images__1__44af763e.png';
        }
        img.classList.remove('hidden');
        const fallback = img.parentElement
          ? img.parentElement.querySelector('.idcard-company-logo-fallback')
          : null;
        if (fallback) fallback.classList.add('hidden');
      }
      if (!img.complete || img.naturalWidth === 0) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 4000);
          img.addEventListener('load', () => { clearTimeout(timer); resolve(); }, { once: true });
          img.addEventListener('error', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
      }
      if (img.naturalWidth > 0 && typeof img.decode === 'function') {
        await img.decode().catch(() => {});
      }
    })
  );
}

async function generateIdCardPdfFile(p1Fields, p2Fields) {
  if (typeof window.html2canvas !== 'function' || !window.jspdf || !window.jspdf.jsPDF) {
    throw new Error(t('idcard.pdfLibMissing'));
  }
  if (!els.idcardA4Sheet) {
    throw new Error(t('idcard.sheetMissing'));
  }

  if (document.fonts && document.fonts.status !== 'loaded' && document.fonts.ready) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 150))
      ]);
    } catch (_) {
      // Proceed even if fonts readiness rejects
    }
  }

  const stage = document.createElement('div');
  stage.className = 'idcard-a4-pdf-stage';
  const clone = els.idcardA4Sheet.cloneNode(true);
  clone.removeAttribute('id');
  clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  stage.appendChild(clone);
  document.body.appendChild(stage);

  try {
    await prepareIdCardImages(stage);

    await new Promise((resolve) => requestAnimationFrame(resolve));

    const rect = clone.getBoundingClientRect();
    const captureW = Math.ceil(rect.width || stage.offsetWidth || 718);
    const captureH = Math.ceil(rect.height || stage.offsetHeight);

    const canvas = await window.html2canvas(clone, {
      scale: 1.65,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      imageTimeout: 3000,
      scrollX: 0,
      scrollY: 0,
      x: 0,
      y: 0,
      width: captureW,
      height: captureH,
      windowWidth: captureW,
      windowHeight: captureH,
      removeContainer: true,
      ignoreElements: (el) => {
        if (!el || el.nodeType !== 1) return false;
        const tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'NOSCRIPT' || tag === 'IFRAME' || tag === 'VIDEO' || tag === 'AUDIO') {
          return true;
        }
        return el.parentElement === document.body && el !== stage;
      },
      onclone: (clonedDoc) => {
        clonedDoc.documentElement.classList.remove('dark');
        clonedDoc.documentElement.style.background = '#ffffff';
        clonedDoc.body.style.background = '#ffffff';
        clonedDoc.body.style.margin = '0';
        clonedDoc.body.style.padding = '0';
        const clonedStage = clonedDoc.querySelector('.idcard-a4-pdf-stage');
        if (clonedStage) {
          Array.from(clonedDoc.body.children).forEach((el) => {
            if (el !== clonedStage) el.remove();
          });
          clonedStage.style.position = 'static';
          clonedStage.style.left = '0';
          clonedStage.style.top = '0';
          clonedStage.style.zIndex = '1';
          clonedStage.style.transform = 'none';
        }
      }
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
    const imgData = canvas.toDataURL('image/jpeg', 0.92);
    doc.addImage(imgData, 'JPEG', x, y, renderW, renderH, undefined, 'FAST');

    const c1 = (p1Fields.clock && p1Fields.clock.input ? p1Fields.clock.input.value.trim() : '').replace(
      /[^A-Za-z0-9_-]/g,
      ''
    );
    const c2 = (p2Fields.clock && p2Fields.clock.input ? p2Fields.clock.input.value.trim() : '').replace(
      /[^A-Za-z0-9_-]/g,
      ''
    );
    const suffix = [c1, c2].filter(Boolean).join('_');
    const fileName = suffix ? 'ID_Card_Form_' + suffix + '.pdf' : 'ID_Card_Form.pdf';

    const pdfBlob = doc.output('blob');
    const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });
    return { pdfBlob, pdfFile, fileName };
  } finally {
    stage.remove();
  }
}

async function handleShareIdCardPdf(p1Fields, p2Fields, mode = 'share') {
  hideElement(els.idcardShareStatus);
  const validationErr = getIdCardIssueValidationMessage(p1Fields, p2Fields);
  if (validationErr) {
    setIdCardReviewError(validationErr);
    showIdCardShareStatus('error', validationErr);
    return;
  }
  setIdCardReviewError('');
  syncIdCardSlotToSheet('p1', p1Fields);
  syncIdCardSlotToSheet('p2', p2Fields);
  void saveIdCardSlotsToMaster(p1Fields, p2Fields);
  setIdCardSharingState(true, mode);

  const pdfProg = window.G4SPdfProgress;
  const pdfTask = pdfProg?.start({
    title: 'G4S ID Card PDF',
    detail: mode === 'download' ? 'Preparing A4 PDF download...' : 'Preparing ID card layout...'
  });

  try {
    pdfTask?.update(28, 'Capturing ID card A4 sheet...');
    const { pdfBlob, fileName } = await generateIdCardPdfFile(p1Fields, p2Fields);
    pdfTask?.throwIfCancelled();
    pdfTask?.finish(mode === 'download' ? 'PDF Ready!' : 'Opening share...');

    let outcome = 'downloaded';
    if (pdfProg && typeof pdfProg.deliverFile === 'function') {
      outcome = await pdfProg.deliverFile({
        mode,
        blob: pdfBlob,
        fileName,
        mimeType: 'application/pdf',
        title: 'G4S ID Card Form',
        text: 'ID Card Form (2 Personnel)'
      });
    } else {
      downloadBlobInBrowser(pdfBlob, fileName);
    }

    if (outcome === 'downloaded') {
      showIdCardShareStatus(
        'info',
        t('idcard.pdfShareFallback', { file: fileName })
      );
    }
    recordMasterlog({
      category: 'id_card',
      module: 'ID Card Form',
      action: mode === 'download' ? 'Download ID Card PDF' : 'Export / Share ID Card PDF',
      status: 'success',
      target: fileName,
      details: `Generated ID Card PDF (${fileName}) for clocks ${[p1Fields.clock?.input?.value?.trim(), p2Fields.clock?.input?.value?.trim()].filter(Boolean).join(', ') || 'manual'}.`,
      meta: { method: mode === 'download' ? 'download' : 'share' }
    });
  } catch (err) {
    pdfTask?.finish();
    if (err && err.name === 'AbortError') {
      return;
    }
    recordMasterlog({
      category: 'id_card',
      module: 'ID Card Form',
      action: 'ID Card PDF Export Failed',
      status: 'error',
      details: (err && err.message) || 'Failed to export ID Card PDF.'
    });
    showIdCardShareStatus(
      'error',
      (err && err.message) || t('idcard.pdfShareErr')
    );
  } finally {
    setIdCardSharingState(false, mode);
  }
}

async function handlePrintIdCard(p1Fields, p2Fields) {
  hideElement(els.idcardShareStatus);
  const validationErr = getIdCardIssueValidationMessage(p1Fields, p2Fields);
  if (validationErr) {
    setIdCardReviewError(validationErr);
    showIdCardShareStatus('error', validationErr);
    return;
  }
  setIdCardReviewError('');
  syncIdCardSlotToSheet('p1', p1Fields);
  syncIdCardSlotToSheet('p2', p2Fields);
  void saveIdCardSlotsToMaster(p1Fields, p2Fields);
  await prepareIdCardImages(els.idcardA4Sheet);

  const c1 = (p1Fields.clock && p1Fields.clock.input ? p1Fields.clock.input.value.trim() : '').replace(
    /[^A-Za-z0-9_-]/g,
    ''
  );
  const c2 = (p2Fields.clock && p2Fields.clock.input ? p2Fields.clock.input.value.trim() : '').replace(
    /[^A-Za-z0-9_-]/g,
    ''
  );
  const suffix = [c1, c2].filter(Boolean).join('_');
  const jobName = suffix ? 'G4S_ID_Card_' + suffix : 'G4S_ID_Card_Form';
  recordMasterlog({
    category: 'id_card',
    module: 'ID Card Form',
    action: 'Print ID Card Sheet',
    status: 'info',
    target: suffix || 'Manual ID Form',
    details: `Printed 2-per-page ID Card sheet (${jobName}).`,
    meta: { clockNumber: [c1, c2].filter(Boolean).join(', '), method: 'print' }
  });

  if (window.AndroidAppBridge && typeof window.AndroidAppBridge.printPage === 'function') {
    try {
      window.AndroidAppBridge.printPage(jobName);
      return;
    } catch (_) {
      // Fall through to PDF print fallback below
    }
  }

  const runningOlderAndroidApp = Boolean(
    (typeof appEnvState !== 'undefined' && appEnvState.isApp) ||
      (typeof detectAndroidAppContext === 'function' && detectAndroidAppContext().isApp)
  );

  if (!runningOlderAndroidApp && typeof window.print === 'function') {
    try {
      window.print();
      return;
    } catch (_) {
      // Fall through to printable PDF fallback below
    }
  }

  setIdCardPrintingState(true);
  const printTask = window.G4SPdfProgress?.start({
    title: 'Preparing Print PDF',
    detail: 'Rendering ID card A4 sheet...'
  });
  try {
    printTask?.update(35, 'Building A4 PDF...');
    const { pdfBlob, fileName } = await generateIdCardPdfFile(p1Fields, p2Fields);
    printTask?.throwIfCancelled();
    if (
      window.AndroidBlobBridge &&
      typeof window.AndroidBlobBridge.saveBase64File === 'function'
    ) {
      const dataUrl = await blobToDataUrl(pdfBlob);
      printTask?.throwIfCancelled();
      printTask?.finish('Opening Android share...');
      window.AndroidBlobBridge.saveBase64File(dataUrl, fileName, 'application/pdf');
      return;
    }
    printTask?.finish('Downloaded!');
    downloadBlobInBrowser(pdfBlob, fileName);
    showIdCardShareStatus('info', t('idcard.printPdfFallback', { file: fileName }));
  } catch (err) {
    printTask?.finish();
    if (err && err.name === 'AbortError') return;
    showIdCardShareStatus(
      'error',
      (err && err.message) || t('idcard.printErr')
    );
  } finally {
    setIdCardPrintingState(false);
  }
}

function setIdCardNidStatus(slot, type, message, errorMessage) {
  const statusEl = document.getElementById('idcard-nid-status-' + slot);
  const errorEl = document.getElementById('idcard-nid-error-' + slot);

  if (statusEl) {
    statusEl.classList.remove('is-loading', 'is-success', 'is-warning', 'is-error');
    if (type === 'error' || !message) {
      statusEl.textContent = '';
      hideElement(statusEl);
    } else {
      if (type === 'loading') statusEl.classList.add('is-loading');
      else if (type === 'success') statusEl.classList.add('is-success');
      else if (type === 'warning') statusEl.classList.add('is-warning');
      statusEl.textContent = message;
      showElement(statusEl);
    }
  }

  if (errorEl) {
    const resolvedError = type === 'error' ? message : errorMessage;
    if (!resolvedError) {
      errorEl.textContent = '';
      hideElement(errorEl);
    } else {
      errorEl.classList.add('is-error');
      errorEl.textContent = resolvedError;
      showElement(errorEl);
    }
  }
}

const nidCameraQueues = {
  p1: [],
  p2: []
};

function clearNidCameraQueue(slot) {
  const queue = nidCameraQueues[slot];
  if (Array.isArray(queue)) {
    queue.forEach((item) => {
      if (item && item.url) {
        try {
          URL.revokeObjectURL(item.url);
        } catch (_) {
          // Ignore object URL revocation errors.
        }
      }
    });
  }
  nidCameraQueues[slot] = [];

  const queueEl = document.getElementById('idcard-nid-cam-queue-' + slot);
  const thumbEl = document.getElementById('idcard-nid-cam-thumb-' + slot);
  const camBtn = document.getElementById('idcard-nid-camera-btn-' + slot);
  const camLabel = document.getElementById('idcard-nid-camera-label-' + slot);

  if (thumbEl) thumbEl.removeAttribute('src');
  if (queueEl) hideElement(queueEl);
  if (camBtn) camBtn.classList.remove('has-queued-photo');
  if (camLabel) camLabel.textContent = t('idcard.camBtn');
}

function queueNidCameraFirstPhoto(slot, file) {
  clearNidCameraQueue(slot);
  if (!file) return;

  const objectUrl = URL.createObjectURL(file);
  nidCameraQueues[slot] = [{ file, url: objectUrl }];

  const queueEl = document.getElementById('idcard-nid-cam-queue-' + slot);
  const thumbEl = document.getElementById('idcard-nid-cam-thumb-' + slot);
  const camBtn = document.getElementById('idcard-nid-camera-btn-' + slot);
  const camLabel = document.getElementById('idcard-nid-camera-label-' + slot);

  setIdCardNidStatus(slot, '', '');
  if (thumbEl) thumbEl.src = objectUrl;
  if (queueEl) showElement(queueEl);
  if (camBtn) camBtn.classList.add('has-queued-photo');
  if (camLabel) camLabel.textContent = t('idcard.camBtnQueued');
}

function setIdCardNidBusy(slot, busy) {
  const camBtn = document.getElementById('idcard-nid-camera-btn-' + slot);
  const upBtn = document.getElementById('idcard-nid-upload-btn-' + slot);
  const camInput = document.getElementById('idcard-nid-camera-' + slot);
  const upInput = document.getElementById('idcard-nid-upload-' + slot);
  const scanNowBtn = document.getElementById('idcard-nid-scan-now-' + slot);
  const clearBtn = document.getElementById('idcard-nid-cam-clear-' + slot);
  const removeBtn = document.getElementById('idcard-nid-cam-remove-' + slot);
  if (camBtn) camBtn.classList.toggle('is-disabled', busy);
  if (upBtn) upBtn.classList.toggle('is-disabled', busy);
  if (camInput) camInput.disabled = busy;
  if (upInput) upInput.disabled = busy;
  if (scanNowBtn) scanNowBtn.disabled = busy;
  if (clearBtn) clearBtn.disabled = busy;
  if (removeBtn) removeBtn.disabled = busy;
}

function setIdCardJoiningNotFound(slot, fields, isNotFound) {
  const inp = (fields && fields.joining && fields.joining.input)
    || document.getElementById('idcard-edit-' + slot + '-joining');
  if (!inp) return;
  const flag = Boolean(isNotFound);
  inp.classList.toggle('is-not-found', flag);
  inp.dataset.notFound = flag ? '1' : '0';
  inp.placeholder = t(flag ? 'idcard.f.joiningNotFound' : 'idcard.f.joiningSheetPh');
}

function setIdCardReviewError(message) {
  const box = document.getElementById('idcard-review-error');
  const txt = document.getElementById('idcard-review-error-text');
  const clean = String(message || '').trim();
  if (txt) txt.textContent = clean;
  if (box) {
    if (clean) showElement(box);
    else hideElement(box);
  }
}

function getIdCardIssueValidationMessage(p1Fields, p2Fields) {
  const slots = [
    { labelKey: 'idcard.slotLabelP1', fields: p1Fields },
    { labelKey: 'idcard.slotLabelP2', fields: p2Fields }
  ];
  const valOf = (fields, key) =>
    fields && fields[key] && fields[key].input ? fields[key].input.value.trim() : '';

  const issues = [];
  let activeCount = 0;

  slots.forEach(({ labelKey, fields }) => {
    const clock = valOf(fields, 'clock');
    const hasOther = ['name', 'phone', 'blood', 'nid', 'address'].some((k) => Boolean(valOf(fields, k)));
    if (!clock && !hasOther) return;
    activeCount += 1;

    const hasRank = Boolean(valOf(fields, 'rank'));
    const hasJoining = Boolean(valOf(fields, 'joining'));
    if (!hasRank || !hasJoining) {
      const missingText =
        !hasRank && !hasJoining
          ? t('idcard.missingBoth')
          : !hasRank
            ? t('idcard.missingRank')
            : t('idcard.missingJoining');
      const slotLabel = t(labelKey) + (clock ? ' (Clock: ' + clock + ')' : '');
      issues.push(slotLabel + ' — ' + missingText);
    }
  });

  if (activeCount === 0) {
    return t('idcard.noSlotEntered');
  }
  if (issues.length > 0) {
    return t('idcard.missingSheetRequired', { details: issues.join('; ') });
  }
  return '';
}

function setIdCardSlotLock(slot, locked, fields) {
  const isLocked = Boolean(locked);
  idcardSlotLocked[slot] = isLocked;
  const editableKeys = new Set(['clock', 'phone']);
  const fixedKeys = new Set(['rank', 'joining', 'type', 'division']);
  IDCARD_FIELD_KEYS.forEach((key) => {
    const inp = fields && fields[key] && fields[key].input;
    if (!inp) return;
    const lockField = fixedKeys.has(key) || (isLocked && !editableKeys.has(key));
    if (inp.tagName === 'SELECT') {
      inp.disabled = lockField;
    } else {
      inp.readOnly = lockField;
      inp.setAttribute('aria-readonly', lockField ? 'true' : 'false');
    }
  });

  const cardEl = document.querySelector('.idcard-card-' + slot);
  if (cardEl) {
    cardEl.dataset.gmLocked = isLocked ? '1' : '0';
  }
  const lockNoteEl = document.getElementById('idcard-gm-lock-' + slot);
  if (lockNoteEl) {
    lockNoteEl.classList.toggle('hidden', !isLocked);
  }
  if (isLocked) {
    clearNidCameraQueue(slot);
    setIdCardNidStatus(slot, '', '');
  }
  setIdCardNidBusy(slot, isLocked);
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode the selected image.'));
    img.src = src;
  });
}

async function compressImageForNidScan(file, options = {}) {
  const maxDim = Number(options.maxDim) || 1600;
  const quality = Number(options.quality) || 0.86;
  const dataUrl = await readFileAsDataUrl(file);
  try {
    const img = await loadImageElement(dataUrl);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      throw new Error('Invalid image dimensions');
    }

    const scale = Math.min(1, maxDim / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas unavailable');
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
    const commaIdx = compressedDataUrl.indexOf(',');
    return {
      mimeType: 'image/jpeg',
      data: commaIdx >= 0 ? compressedDataUrl.slice(commaIdx + 1) : compressedDataUrl
    };
  } catch (_) {
    const commaIdx = dataUrl.indexOf(',');
    const mimeMatch = dataUrl.match(/^data:([^;]+);base64,/i);
    return {
      mimeType: mimeMatch ? mimeMatch[1] : file.type || 'image/jpeg',
      data: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl
    };
  }
}

async function handleNidScanFiles(slot, fileList, fields) {
  if (idcardSlotLocked[slot]) {
    return;
  }
  const files = Array.from(fileList || [])
    .filter((file) => file && (!file.type || file.type.startsWith('image/')))
    .slice(0, 2);

  if (files.length === 0) {
    return;
  }

  setIdCardNidBusy(slot, true);
  const countStr = getCurrentLang() === 'bn' ? toBanglaDigits(files.length) : String(files.length);
  setIdCardNidStatus(
    slot,
    'loading',
    t(files.length === 1 ? 'idcard.scanLoading' : 'idcard.scanLoadingPlural', { count: countStr })
  );

  try {
    const isPureStaticHost =
      window.location.hostname.includes('pages.dev') ||
      window.location.hostname.includes('github.io');
    const isWorkersDomain = window.location.hostname.includes('.workers.dev');

    // Single camera/gallery photos often contain BOTH front & back NID pages on one sheet;
    // keep higher resolution so tiny Bangla address text stays legible.
    const compOpts = files.length === 1 ? { maxDim: 2200, quality: 0.9 } : { maxDim: 1600, quality: 0.86 };
    let imagePayloads = [];
    for (const file of files) {
      const comp = await compressImageForNidScan(file, compOpts);
      imagePayloads.push({
        mimeType: comp.mimeType,
        data: comp.data
      });
    }

    let requestBody = JSON.stringify({
      images: imagePayloads,
      singleImageMode: files.length === 1
    });

    // Vercel Serverless Functions enforce a 4.5 MB request body cap; re-compress if needed.
    if (requestBody.length > 3600000) {
      const compactOpts = files.length === 1 ? { maxDim: 1600, quality: 0.78 } : { maxDim: 1280, quality: 0.76 };
      imagePayloads = [];
      for (const file of files) {
        const comp = await compressImageForNidScan(file, compactOpts);
        imagePayloads.push({
          mimeType: comp.mimeType,
          data: comp.data
        });
      }
      requestBody = JSON.stringify({
        images: imagePayloads,
        singleImageMode: files.length === 1
      });
    }

    let resultData = null;
    let scanDiagnostics = null;

    try {
      const resp = await fetch('/api/nid-scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: requestBody
      });

      const json = await resp.json().catch(() => null);

      if (!resp.ok || !json || !json.ok) {
        if ((isPureStaticHost || isWorkersDomain) && (resp.status === 404 || resp.status === 405) && (!json || !json.error)) {
          throw new Error(t('idcard.scanStaticErr'));
        }
        if (resp.status === 413 && (!json || !json.error)) {
          throw new Error('Image is too large. Please try a smaller or cropped photo.');
        }
        const codeStr = getCurrentLang() === 'bn' ? toBanglaDigits(resp.status) : String(resp.status);
        throw new Error(
          (json && json.error) || t('idcard.scanHttpErr', { code: codeStr })
        );
      }

      resultData = json.data;
      scanDiagnostics = json.diagnostics || null;
    } catch (fetchErr) {
      if (isPureStaticHost && fetchErr && fetchErr.name === 'TypeError') {
        throw new Error(t('idcard.scanStaticErr'));
      }
      throw fetchErr;
    }

    if (!resultData) {
      throw new Error(t('idcard.scanEmptyErr'));
    }

    const UNREADABLE_TEXT_RE =
      /(not\s*visible|not\s*available|not\s*found|not\s*clear|unable\s*to|cannot\s*(read|detect|see|understand)|unclear|unreadable|illegible|blurry|placeholder|example|sample|dummy|n\/a|পাওয়া\s*যায়নি|পাওয়া\s*যায়নি|দেখা\s*যাচ্ছে\s*না|বোঝা\s*যাচ্ছে\s*না|পড়া\s*যাচ্ছে\s*না|পড়া\s*যাচ্ছে\s*না|উল্লেখ\s*নেই|অস্পষ্ট|উদাহরণ|নমুনা|অজানা|তথ্য\s*নেই|প্রযোজ্য\s*নয়|প্রযোজ্য\s*নয়|\.\.\.|…|\*{3,}|x{3,}|\?{3,})/iu;

    const FRONT_LEAK_RE =
      /(গণপ্রজাতন্ত্রী\s*বাংলাদেশ|জাতীয়\s*পরিচয়\s*পত্র|জাতীয়\s*পরিচয়\s*পত্র|নির্বাচন\s*কমিশন|date\s*of\s*birth|জন্ম\s*তারিখ|জন্মস্থান|প্রদানের\s*তারিখ|blood\s*group|রক্তের\s*গ্রুপ|signature|স্বাক্ষর|^(?:পিতা|মাতা|স্বামী|স্ত্রী)\s*[:ঃ-])/iu;

    const GENERIC_CITY_ONLY_RE =
      /^(?:বাংলাদেশ|ঢাকা|কুমিল্লা|চট্টগ্রাম|সিলেট|রাজশাহী|খুলনা|বরিশাল|রংপুর|ময়মনসিংহ|ময়মনসিংহ)(?:\s*,\s*বাংলাদেশ)?$/u;

    const isValidBanglaName = (txt) => {
      const s = String(txt || '').trim();
      if (!s || UNREADABLE_TEXT_RE.test(s)) return false;
      const matches = s.match(/[\u0980-\u09FF]/g) || [];
      return matches.length >= 2;
    };

    const isValidBanglaAddress = (txt, extractedName) => {
      const s = String(txt || '')
        .replace(/^স্থায়ী\s*ঠিকানা\s*[:ঃ-]?\s*/u, '')
        .replace(/^ঠিকানা\s*[:ঃ-]?\s*/u, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!s) return false;
      if (UNREADABLE_TEXT_RE.test(s) || FRONT_LEAK_RE.test(s) || GENERIC_CITY_ONLY_RE.test(s)) {
        return false;
      }
      if (extractedName && s === extractedName) return false;
      const stripped = s
        .replace(
          /(?:বাসা|হোল্ডিং|গ্রাম|রাস্তা|মহল্লা|ডাকঘর|পোস্ট|পোঃ|উপজেলা|থানা|জেলা|ওয়ার্ড|ওয়ার্ড|পৌরসভা|নং|রোড|সড়ক|সড়ক|সেক্টর|ব্লক|বাংলাদেশ|[:ঃ,.\-\/\s])/gu,
          ''
        )
        .trim();
      if ((stripped.match(/[\u0980-\u09FF]/g) || []).length < 4) return false;
      if ((s.match(/[\u0980-\u09FF]/g) || []).length < 8) return false;
      return s.split(/[\s,]+/).filter(Boolean).length >= 2;
    };

    const filledLabels = [];
    let cleanNameVal = '';
    let nameFilled = false;
    let nidFilled = false;
    if (isValidBanglaName(resultData.name) && fields.name && fields.name.input) {
      cleanNameVal = String(resultData.name).trim();
      fields.name.input.value = cleanNameVal;
      filledLabels.push(t('idcard.fieldName'));
      nameFilled = true;
    }
    if (resultData.nid && fields.nid && fields.nid.input) {
      const nidDigits = toEnglishNumeric(resultData.nid).replace(/[^0-9]/g, '');
      if (nidDigits.length >= 10) {
        fields.nid.input.value = nidDigits;
        filledLabels.push(t('idcard.fieldNid'));
        nidFilled = true;
      }
    }
    let addressFilled = false;
    if (fields.address && fields.address.input) {
      if (isValidBanglaAddress(resultData.address, cleanNameVal)) {
        fields.address.input.value = String(resultData.address).trim();
        fields.address.input.dataset.aiFilled = '1';
        filledLabels.push(t('idcard.fieldAddress'));
        addressFilled = true;
      } else if (
        fields.address.input.dataset.aiFilled === '1' &&
        scanDiagnostics &&
        scanDiagnostics.backPresent === true &&
        !isValidBanglaAddress(fields.address.input.value, cleanNameVal)
      ) {
        fields.address.input.value = '';
        delete fields.address.input.dataset.aiFilled;
      }
    }

    if (resultData.bloodGroup && fields.blood && fields.blood.input) {
      const bnBlood = normalizeBloodGroupToBangla(resultData.bloodGroup);
      if (bnBlood) {
        const hasOption = Array.from(fields.blood.input.options || []).some(
          (opt) => opt.value === bnBlood
        );
        if (hasOption) {
          fields.blood.input.value = bnBlood;
          fields.blood.input.dispatchEvent(new Event('change', { bubbles: true }));
          filledLabels.push(t('idcard.fieldBlood'));
        }
      }
    }

    syncIdCardSlotToSheet(slot, fields);

    const addressIssue = (scanDiagnostics && scanDiagnostics.addressStatus) || 'unreadable';
    const frontIssue = (scanDiagnostics && scanDiagnostics.frontStatus) || 'unreadable';
    const frontPresent = scanDiagnostics ? scanDiagnostics.frontPresent !== false : nameFilled || nidFilled;
    const backPresent = scanDiagnostics ? scanDiagnostics.backPresent !== false : addressFilled;

    const hasNameNow = Boolean(fields.name && fields.name.input && fields.name.input.value.trim());
    const hasNidNow = Boolean(fields.nid && fields.nid.input && fields.nid.input.value.trim());
    const hasAddressNow = Boolean(fields.address && fields.address.input && fields.address.input.value.trim());

    const formatLocalizedList = (items) => {
      if (!items || items.length === 0) return '';
      if (items.length === 1) return items[0];
      return items.slice(0, -1).join(', ') + t('idcard.andJoin') + items[items.length - 1];
    };

    const describeIssueLocalized = (issueCode, targetLabel, imageCount, isAddressTarget) => {
      if (issueCode === 'not_nid') {
        return t('idcard.issueNotNid');
      }
      if (issueCode === 'front_only' || (!backPresent && isAddressTarget)) {
        return imageCount === 1
          ? t('idcard.issueNeedBack')
          : t('idcard.issueUnclearBack');
      }
      if (issueCode === 'back_only' || (!frontPresent && !isAddressTarget)) {
        return t('idcard.issueNeedFront', { target: targetLabel });
      }
      if (issueCode === 'blurry') {
        return t('idcard.issueBlurry', { target: targetLabel });
      }
      if (issueCode === 'glare_or_dark') {
        return t('idcard.issueGlare', { target: targetLabel });
      }
      if (issueCode === 'cropped') {
        return t('idcard.issueCropped', { target: targetLabel });
      }
      if (isAddressTarget && imageCount === 1 && !backPresent && !addressFilled && (nameFilled || nidFilled)) {
        return t('idcard.issueNeedBack');
      }
      return t('idcard.issueUnclear', { target: targetLabel });
    };

    if (filledLabels.length === 0) {
      const overallIssue = frontIssue !== 'unreadable' ? frontIssue : addressIssue;
      let failMsg = '';
      if (overallIssue === 'not_nid') {
        failMsg = t('idcard.scanFailNotNid');
      } else if (overallIssue === 'blurry') {
        failMsg = t('idcard.scanFailBlurry');
      } else if (overallIssue === 'glare_or_dark') {
        failMsg = t('idcard.scanFailGlare');
      } else if (overallIssue === 'cropped') {
        failMsg = t('idcard.scanFailCropped');
      } else if (overallIssue === 'back_only' && !hasNameNow && !hasNidNow) {
        failMsg = t('idcard.scanFailBackOnly');
      } else {
        failMsg = t('idcard.scanFailUnreadable');
      }
      setIdCardNidStatus(slot, 'error', failMsg);
      return;
    }

    if (hasNameNow && hasNidNow && hasAddressNow) {
      setIdCardNidStatus(
        slot,
        'success',
        t('idcard.scanSuccessAll', { fields: formatLocalizedList(filledLabels) })
      );
      return;
    }

    const missingFrontLabels = [];
    if (!hasNameNow) missingFrontLabels.push(t('idcard.fieldName'));
    if (!hasNidNow) missingFrontLabels.push(t('idcard.fieldNid'));

    const skipNotes = [];
    if (missingFrontLabels.length > 0) {
      const frontTarget = formatLocalizedList(missingFrontLabels);
      skipNotes.push(describeIssueLocalized(frontIssue, frontTarget, files.length, false));
    }
    if (!hasAddressNow) {
      skipNotes.push(describeIssueLocalized(addressIssue, t('idcard.fieldAddress'), files.length, true));
    }

    setIdCardNidStatus(
      slot,
      'success',
      t('idcard.scanSuccessPartial', { fields: formatLocalizedList(filledLabels) }),
      skipNotes.join('; ')
    );
    recordMasterlog({
      category: 'id_card',
      module: 'NID OCR Scan',
      action: 'NID Smart Scan Completed',
      status: 'success',
      target: fields.clock?.input?.value?.trim() || slot.toUpperCase(),
      details: `Scanned ${files.length} NID image(s) for slot ${slot.toUpperCase()}; filled: ${filledLabels.join(', ')}.`,
      meta: { clockNumber: fields.clock?.input?.value?.trim() || '', count: String(files.length), method: 'ocr' }
    });
  } catch (err) {
    recordMasterlog({
      category: 'id_card',
      module: 'NID OCR Scan',
      action: 'NID Smart Scan Failed',
      status: 'error',
      target: fields.clock?.input?.value?.trim() || slot.toUpperCase(),
      details: (err && err.message) || 'NID scan error.'
    });
    setIdCardNidStatus(
      slot,
      'error',
      (err && err.message) || t('idcard.scanFailGeneric')
    );
  } finally {
    setIdCardNidBusy(slot, false);
  }
}

const phonePickerTimers = { p1: null, p2: null };
const contactSlotFieldsMap = { p1: null, p2: null };

function setPhoneContactPicker(slot, mode, message, choices, fields) {
  const box = document.getElementById('idcard-phone-contact-picker-' + slot);
  if (!box) return;

  if (phonePickerTimers[slot]) {
    clearTimeout(phonePickerTimers[slot]);
    phonePickerTimers[slot] = null;
  }

  box.textContent = '';
  box.classList.remove('is-success', 'is-info', 'hidden');

  if (!mode) {
    box.classList.add('hidden');
    return;
  }

  if (mode === 'success') box.classList.add('is-success');
  if (mode === 'info') box.classList.add('is-info');

  if (Array.isArray(choices) && choices.length > 0) {
    const titleEl = document.createElement('div');
    titleEl.className = 'idcard-phone-contact-title';
    titleEl.textContent = message || t('contact.chooseTitle');
    box.appendChild(titleEl);

    const listEl = document.createElement('div');
    listEl.className = 'idcard-phone-contact-choices';
    choices.forEach((num) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'idcard-contact-choice-btn';
      btn.textContent = num;
      btn.addEventListener('click', () => {
        if (fields && fields.phone && fields.phone.input) {
          fields.phone.input.value = num;
          syncIdCardSlotToSheet(slot, fields);
          setPhoneContactPicker(slot, 'success', t('contact.selected', { num }), null, fields);
        }
      });
      listEl.appendChild(btn);
    });
    box.appendChild(listEl);
    return;
  }

  box.textContent = message || '';
  if (mode === 'success' || mode === 'info') {
    const hideDelay = mode === 'success' ? 2800 : 5200;
    phonePickerTimers[slot] = setTimeout(() => {
      setPhoneContactPicker(slot, '', '', null, fields);
    }, hideDelay);
  }
}

function applyPickedContactData(slot, fields, contactName, rawNumbers) {
  const seen = new Set();
  const uniqueNumbers = [];
  (Array.isArray(rawNumbers) ? rawNumbers : []).forEach((entry) => {
    const normalized = normalizeBangladeshiPhone(entry);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      uniqueNumbers.push(normalized);
    }
  });

  if (uniqueNumbers.length === 0) {
    setPhoneContactPicker(slot, 'info', t('contact.noNumber'), null, fields);
    return false;
  }

  if (uniqueNumbers.length === 1) {
    if (fields && fields.phone && fields.phone.input) {
      fields.phone.input.value = uniqueNumbers[0];
      syncIdCardSlotToSheet(slot, fields);
    }
    const label = contactName
      ? contactName + ': ' + uniqueNumbers[0]
      : t('contact.added', { num: uniqueNumbers[0] });
    setPhoneContactPicker(slot, 'success', label, null, fields);
    return true;
  }

  const promptText = contactName
    ? t('contact.chooseTitleNamed', { name: contactName })
    : t('contact.chooseTitle');
  setPhoneContactPicker(slot, 'info', promptText, uniqueNumbers, fields);
  return true;
}

function parseVCardContact(vcfText) {
  const unfolded = String(vcfText || '')
    .replace(/\r\n[ \t]/g, '')
    .replace(/\n[ \t]/g, '')
    .replace(/\r\n/g, '\n');

  let name = '';
  const numbers = [];

  unfolded.split('\n').forEach((line) => {
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) return;
    const keyPart = line.slice(0, colonIdx).toUpperCase();
    let valPart = line.slice(colonIdx + 1).trim();
    if (!valPart) return;

    if (keyPart.includes('ENCODING=QUOTED-PRINTABLE')) {
      valPart = valPart.replace(/=([0-9A-F]{2})/gi, (_, hex) =>
        String.fromCharCode(parseInt(hex, 16))
      );
      try {
        valPart = decodeURIComponent(escape(valPart));
      } catch (_) {
        // Keep raw decoded string
      }
    }

    const baseKey = keyPart.split(';')[0];
    if (baseKey === 'FN' && !name) {
      name = valPart.replace(/\\([,;:\\])/g, '$1').trim();
    } else if (baseKey === 'N' && !name) {
      const parts = valPart.split(';').map((p) => p.trim()).filter(Boolean);
      if (parts.length) name = parts.reverse().join(' ');
    } else if (baseKey === 'TEL') {
      const cleaned = valPart.replace(/^tel:/i, '').trim();
      if (cleaned) numbers.push(cleaned);
    }
  });

  return { name, numbers };
}

function showCrossBrowserContactHelper(slot, fields, customMessage) {
  const box = document.getElementById('idcard-phone-contact-picker-' + slot);
  if (!box) return;

  if (phonePickerTimers[slot]) {
    clearTimeout(phonePickerTimers[slot]);
    phonePickerTimers[slot] = null;
  }

  box.textContent = '';
  box.classList.remove('is-success', 'hidden');
  box.classList.add('is-info');

  const titleEl = document.createElement('div');
  titleEl.className = 'idcard-phone-contact-title';
  titleEl.textContent = customMessage || t('contact.helperTitle');
  box.appendChild(titleEl);

  const actionsEl = document.createElement('div');
  actionsEl.className = 'idcard-contact-helper-actions';

  const vcfInput = document.getElementById('idcard-contact-vcf-' + slot);
  if (vcfInput) {
    const vcfBtn = document.createElement('label');
    vcfBtn.setAttribute('for', 'idcard-contact-vcf-' + slot);
    vcfBtn.className = 'idcard-contact-helper-btn is-vcf';
    vcfBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
      '<rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="10" r="2.5"/><path d="M8 17c.8-1.8 2.2-2.6 4-2.6s3.2.8 4 2.6"/>' +
      '</svg><span></span>';
    vcfBtn.querySelector('span').textContent = t('contact.vcfBtn');
    actionsEl.appendChild(vcfBtn);
  }

  const pasteBtn = document.createElement('button');
  pasteBtn.type = 'button';
  pasteBtn.className = 'idcard-contact-helper-btn is-paste';
  pasteBtn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
    '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>' +
    '</svg><span></span>';
  pasteBtn.querySelector('span').textContent = t('contact.pasteBtn');
  pasteBtn.addEventListener('click', async () => {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      setPhoneContactPicker(slot, 'info', t('contact.pasteDenied'), null, fields);
      if (fields && fields.phone && fields.phone.input) fields.phone.input.focus();
      return;
    }
    try {
      const clipText = await navigator.clipboard.readText();
      const normalized = normalizeBangladeshiPhone(clipText);
      if (!normalized || normalized.length < 7) {
        setPhoneContactPicker(slot, 'info', t('contact.pasteEmpty'), null, fields);
        return;
      }
      if (fields && fields.phone && fields.phone.input) {
        fields.phone.input.value = normalized;
        syncIdCardSlotToSheet(slot, fields);
      }
      setPhoneContactPicker(slot, 'success', t('contact.added', { num: normalized }), null, fields);
    } catch (_) {
      setPhoneContactPicker(slot, 'info', t('contact.pasteDenied'), null, fields);
      if (fields && fields.phone && fields.phone.input) fields.phone.input.focus();
    }
  });
  actionsEl.appendChild(pasteBtn);
  box.appendChild(actionsEl);

  const hintEl = document.createElement('div');
  hintEl.className = 'idcard-contact-helper-note';
  hintEl.textContent = t('contact.hintAutofill');
  box.appendChild(hintEl);
}

window.__onAndroidContactPicked = function (slot, payload) {
  const targetSlot = slot === 'p2' ? 'p2' : 'p1';
  const fields = contactSlotFieldsMap[targetSlot] || getIdCardSlotElements(targetSlot);
  if (!payload || payload.cancelled) {
    setPhoneContactPicker(targetSlot, '', '', null, fields);
    return;
  }
  if (payload.error === 'permission_denied') {
    const msg =
      payload.canAskAgain === false
        ? t('contact.permissionBlocked')
        : t('contact.permissionDenied');
    showCrossBrowserContactHelper(targetSlot, fields, msg);
    return;
  }
  if (payload.error) {
    showCrossBrowserContactHelper(targetSlot, fields, t('contact.unsupported'));
    return;
  }
  applyPickedContactData(
    targetSlot,
    fields,
    payload.name ? String(payload.name).trim() : '',
    Array.isArray(payload.numbers) ? payload.numbers : []
  );
};

async function handlePickPhoneFromContacts(slot, fields) {
  contactSlotFieldsMap[slot] = fields;

  if (window.AndroidAppBridge && typeof window.AndroidAppBridge.pickContact === 'function') {
    try {
      window.AndroidAppBridge.pickContact(slot);
      return;
    } catch (_) {
      // Fall through to browser contact picker or helper
    }
  }

  const hasContactPicker =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.contacts && typeof navigator.contacts.select === 'function');

  if (!hasContactPicker) {
    showCrossBrowserContactHelper(slot, fields);
    return;
  }

  try {
    const contacts = await navigator.contacts.select(['name', 'tel'], { multiple: false });
    if (!contacts || contacts.length === 0) {
      setPhoneContactPicker(slot, '', '', null, fields);
      return;
    }

    const picked = contacts[0] || {};
    const contactName =
      Array.isArray(picked.name) && picked.name[0] ? String(picked.name[0]).trim() : '';
    const rawNumbers = Array.isArray(picked.tel) ? picked.tel : [];
    applyPickedContactData(slot, fields, contactName, rawNumbers);
  } catch (err) {
    const errName = err && err.name ? String(err.name) : '';
    if (errName === 'AbortError') {
      setPhoneContactPicker(slot, '', '', null, fields);
      return;
    }
    if (errName === 'SecurityError' || errName === 'NotAllowedError') {
      showCrossBrowserContactHelper(slot, fields, t('contact.unsupported'));
      return;
    }
    setPhoneContactPicker(
      slot,
      'info',
      t('contact.cancelled'),
      null,
      fields
    );
    if (fields && fields.phone && fields.phone.input) {
      fields.phone.input.focus();
    }
  }
}

let idcardSubmitted = false;

function syncIdCardStepIndicator(activeStep) {
  const stepNum = Number(activeStep) || 1;
  if (stepNum > 1) {
    idcardSubmitted = true;
  }
  document.querySelectorAll('.idcard-step-item[data-idcard-step]').forEach((item) => {
    const itemStep = Number(item.dataset.idcardStep) || 1;
    if (!idcardSubmitted) {
      item.classList.remove('is-active', 'is-done');
    } else {
      item.classList.toggle('is-active', itemStep === stepNum);
      item.classList.toggle('is-done', itemStep < stepNum);
    }
  });
}

function initIdCardTool() {
  wireIdCardCompanyLogos();
  syncIdCardStepIndicator(1);

  const guideToggleBtn = document.getElementById('idcard-guide-toggle-btn');
  const quickGuideBox = document.getElementById('idcard-quick-guide');
  if (guideToggleBtn && quickGuideBox) {
    guideToggleBtn.addEventListener('click', () => {
      const isHidden = quickGuideBox.classList.contains('hidden');
      if (isHidden) {
        showElement(quickGuideBox);
        guideToggleBtn.setAttribute('aria-expanded', 'true');
      } else {
        hideElement(quickGuideBox);
        guideToggleBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  if (!els.idcardForm || !els.idcardClock1Input || !els.idcardClock2Input) {
    return;
  }

  const p1Fields = getIdCardSlotElements('p1');
  const p2Fields = getIdCardSlotElements('p2');

  [p1Fields, p2Fields].forEach((slotFields) => {
    applyIdCardSlotDefaults(slotFields);
  });
  syncIdCardSlotToSheet('p1', p1Fields);
  syncIdCardSlotToSheet('p2', p2Fields);

  [els.idcardClock1Input, els.idcardClock2Input].forEach((input) => {
    input.addEventListener('input', () => {
      const cleaned = toEnglishNumeric(input.value);
      if (input.value !== cleaned) {
        input.value = cleaned;
      }
      hideElement(els.idcardError);
      syncIdCardStepIndicator(1);
    });
  });

  const slotClocksLoaded = { p1: null, p2: null };
  const slotLookupTimers = { p1: null, p2: null };
  const slotLookupSeq = { p1: 0, p2: 0 };
  const slotLookupPromises = { p1: Promise.resolve(), p2: Promise.resolve() };
  const generateBtn = document.getElementById('idcard-generate-btn');
  const generateBtnSpan = generateBtn ? generateBtn.querySelector('span') : null;

  const applyLookupToSlot = (slot, fields, clk, info, clockChanged) => {
    if (fields.clock && fields.clock.input) {
      fields.clock.input.value = clk;
    }
    const clearableKeys = ['name', 'rank', 'joining', 'phone', 'blood', 'nid', 'address'];
    if (!clk) {
      setIdCardSlotLock(slot, false, fields);
      setIdCardNameHint(slot, '');
      setIdCardJoiningNotFound(slot, fields, false);
      clearableKeys.forEach((k) => {
        if (fields[k] && fields[k].input) fields[k].input.value = '';
      });
      Object.keys(IDCARD_DEFAULTS).forEach((k) => {
        if (fields[k] && fields[k].input) fields[k].input.value = IDCARD_DEFAULTS[k];
      });
      return;
    }
    if (info === null) {
      if (!idcardEnglishNameHints[slot]) {
        const localFallback = getLocalIdCardInfo(clk);
        if (localFallback.englishName) {
          setIdCardNameHint(slot, localFallback.englishName);
        }
      }
      setIdCardJoiningNotFound(
        slot,
        fields,
        !(fields.joining && fields.joining.input && fields.joining.input.value.trim())
      );
      return;
    }

    const fieldMap = {
      name: info.name || '',
      rank: info.rankEnglish || '',
      joining: info.joiningDateBangla || '',
      phone: info.phone || '',
      blood: info.blood || '',
      nid: info.nid || '',
      address: info.address || ''
    };
    const shouldLock = Boolean(info.lockedByGuardsMaster);
    clearableKeys.forEach((k) => {
      const inp = fields[k] && fields[k].input;
      if (!inp) return;
      if (k === 'rank' || k === 'joining') {
        inp.value = fieldMap[k];
      } else if (shouldLock && k !== 'phone') {
        inp.value = fieldMap[k];
      } else if (clockChanged || !inp.value.trim()) {
        inp.value = fieldMap[k];
      }
    });
    ['type', 'division'].forEach((k) => {
      const inp = fields[k] && fields[k].input;
      if (!inp) return;
      inp.value = IDCARD_DEFAULTS[k] || '';
    });
    setIdCardJoiningNotFound(slot, fields, !fieldMap.joining);
    setIdCardNameHint(slot, info.englishName || getLocalIdCardInfo(clk).englishName || '');
    setIdCardSlotLock(slot, shouldLock, fields);
  };

  [
    { slot: 'p1', fields: p1Fields, topInput: els.idcardClock1Input },
    { slot: 'p2', fields: p2Fields, topInput: els.idcardClock2Input }
  ].forEach(({ slot, fields, topInput }) => {
    if (fields.clock && fields.clock.input) {
      fields.clock.input.addEventListener('input', () => {
        const cleaned = toEnglishNumeric(fields.clock.input.value);
        if (fields.clock.input.value !== cleaned) {
          fields.clock.input.value = cleaned;
        }
        topInput.value = cleaned;
        if (cleaned !== slotClocksLoaded[slot]) {
          if (slotLookupTimers[slot]) {
            clearTimeout(slotLookupTimers[slot]);
            slotLookupTimers[slot] = null;
          }
          const reqSeq = ++slotLookupSeq[slot];
          setIdCardReviewError('');
          setIdCardJoiningNotFound(slot, fields, false);
          clearNidCameraQueue(slot);
          setIdCardSlotLock(slot, false, fields);

          ['name', 'phone', 'blood', 'nid', 'address'].forEach((k) => {
            if (fields[k] && fields[k].input) fields[k].input.value = '';
          });

          if (!cleaned) {
            setIdCardNameHint(slot, '');
            if (fields.joining && fields.joining.input) fields.joining.input.value = '';
            if (fields.rank && fields.rank.input) fields.rank.input.value = '';
            applyIdCardSlotDefaults(fields);
            slotClocksLoaded[slot] = '';
            slotLookupPromises[slot] = Promise.resolve();
            syncIdCardSlotToSheet(slot, fields);
            return;
          }

          const localInfo = getLocalIdCardInfo(cleaned);
          setIdCardNameHint(slot, localInfo.englishName);
          if (fields.joining && fields.joining.input) {
            fields.joining.input.value = localInfo.joiningDateBangla || '';
          }
          if (fields.rank && fields.rank.input) {
            fields.rank.input.value = localInfo.rankEnglish || '';
          }
          slotClocksLoaded[slot] = cleaned;
          syncIdCardSlotToSheet(slot, fields);

          slotLookupPromises[slot] = new Promise((resolve) => {
            slotLookupTimers[slot] = setTimeout(async () => {
              slotLookupTimers[slot] = null;
              try {
                const info = await resolveExistingIdCardInfo(cleaned);
                if (reqSeq !== slotLookupSeq[slot]) return;
                if (fields.clock.input.value.trim() !== cleaned) return;
                applyLookupToSlot(slot, fields, cleaned, info, true);
                applyIdCardSlotDefaults(fields);
                syncIdCardSlotToSheet(slot, fields);
                setIdCardReviewError(getIdCardIssueValidationMessage(p1Fields, p2Fields));
              } finally {
                resolve();
              }
            }, 350);
          });
          return;
        }
        syncIdCardSlotToSheet(slot, fields);
      });
    }

    if (fields.rank && fields.rank.input) {
      fields.rank.input.addEventListener('change', () => {
        syncIdCardSlotToSheet(slot, fields);
      });
    }

    if (fields.phone && fields.phone.input) {
      fields.phone.input.addEventListener('input', () => {
        const cleaned = normalizeBangladeshiPhone(fields.phone.input.value);
        if (fields.phone.input.value !== cleaned) {
          fields.phone.input.value = cleaned;
        }
        setPhoneContactPicker(slot, '', '', null, fields);
        syncIdCardSlotToSheet(slot, fields);
      });
    }

    const contactPickBtn = document.getElementById('idcard-phone-contact-' + slot);
    if (contactPickBtn) {
      contactPickBtn.addEventListener('click', () => {
        handlePickPhoneFromContacts(slot, fields);
      });
    }

    const vcfInput = document.getElementById('idcard-contact-vcf-' + slot);
    if (vcfInput) {
      vcfInput.addEventListener('change', async () => {
        const file = vcfInput.files && vcfInput.files[0];
        vcfInput.value = '';
        if (!file) return;
        try {
          const text = await file.text();
          const parsed = parseVCardContact(text);
          if (!applyPickedContactData(slot, fields, parsed.name, parsed.numbers)) {
            setPhoneContactPicker(slot, 'info', t('contact.vcfInvalid'), null, fields);
          }
        } catch (_) {
          setPhoneContactPicker(slot, 'info', t('contact.vcfInvalid'), null, fields);
        }
      });
    }

    const sanitizeBanglaName = (raw) =>
      String(raw || '').replace(/[^\u0980-\u09FF\u200C\u200D .,\-'"’“”()।ঃ]/g, '');

    const sanitizeBanglaAddress = (raw) =>
      toBanglaDigits(String(raw || '')).replace(
        /[^\u0980-\u09FF\u200C\u200D\s.,\-/:;#()'"’“”।ঃ]/g,
        ''
      );

    const applySanitizedValue = (inputEl, sanitizer) => {
      const prev = inputEl.value;
      const next = sanitizer(prev);
      if (prev === next) return;
      const selStart = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : null;
      inputEl.value = next;
      if (selStart !== null && typeof inputEl.setSelectionRange === 'function') {
        const prefixNext = sanitizer(prev.slice(0, selStart));
        inputEl.setSelectionRange(prefixNext.length, prefixNext.length);
      }
    };

    if (fields.name && fields.name.input) {
      const handleNameSanitize = (event) => {
        if (idcardSlotLocked[slot]) return;
        if (event && event.isComposing) return;
        applySanitizedValue(fields.name.input, sanitizeBanglaName);
        syncIdCardSlotToSheet(slot, fields);
      };
      fields.name.input.addEventListener('input', handleNameSanitize);
      fields.name.input.addEventListener('compositionend', handleNameSanitize);
      fields.name.input.addEventListener('blur', handleNameSanitize);
    }

    if (fields.address && fields.address.input) {
      const handleAddressSanitize = (event) => {
        if (idcardSlotLocked[slot]) return;
        delete fields.address.input.dataset.aiFilled;
        if (event && event.isComposing) return;
        applySanitizedValue(fields.address.input, sanitizeBanglaAddress);
        syncIdCardSlotToSheet(slot, fields);
      };
      fields.address.input.addEventListener('input', handleAddressSanitize);
      fields.address.input.addEventListener('compositionend', handleAddressSanitize);
      fields.address.input.addEventListener('blur', handleAddressSanitize);
    }

    if (fields.nid && fields.nid.input) {
      fields.nid.input.addEventListener('input', () => {
        if (idcardSlotLocked[slot]) return;
        const cleaned = toEnglishNumeric(fields.nid.input.value).replace(/[^0-9]/g, '');
        if (fields.nid.input.value !== cleaned) {
          fields.nid.input.value = cleaned;
        }
        syncIdCardSlotToSheet(slot, fields);
      });
    }

    const camInput = document.getElementById('idcard-nid-camera-' + slot);
    if (camInput) {
      camInput.addEventListener('change', async () => {
        const selected = camInput.files
          ? Array.from(camInput.files).filter((file) => file && (!file.type || file.type.startsWith('image/')))
          : [];
        camInput.value = '';
        if (selected.length === 0) return;

        const existing = (nidCameraQueues[slot] || []).map((item) => item.file);
        const combined = existing.concat(selected).slice(0, 2);

        if (combined.length >= 2) {
          clearNidCameraQueue(slot);
          await handleNidScanFiles(slot, combined, fields);
        } else {
          queueNidCameraFirstPhoto(slot, combined[0]);
        }
      });
    }

    const upInput = document.getElementById('idcard-nid-upload-' + slot);
    if (upInput) {
      upInput.addEventListener('change', async () => {
        const selected = upInput.files
          ? Array.from(upInput.files).filter((file) => file && (!file.type || file.type.startsWith('image/')))
          : [];
        upInput.value = '';
        if (selected.length > 0) {
          clearNidCameraQueue(slot);
          await handleNidScanFiles(slot, selected, fields);
        }
      });
    }

    const scanNowBtn = document.getElementById('idcard-nid-scan-now-' + slot);
    if (scanNowBtn) {
      scanNowBtn.addEventListener('click', async () => {
        const filesToScan = (nidCameraQueues[slot] || []).map((item) => item.file);
        clearNidCameraQueue(slot);
        if (filesToScan.length > 0) {
          await handleNidScanFiles(slot, filesToScan, fields);
        }
      });
    }

    ['idcard-nid-cam-remove-' + slot, 'idcard-nid-cam-clear-' + slot].forEach((btnId) => {
      const btn = document.getElementById(btnId);
      if (btn) {
        btn.addEventListener('click', () => {
          clearNidCameraQueue(slot);
        });
      }
    });
  });

  els.idcardForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideElement(els.idcardError);
    hideElement(els.idcardShareStatus);

    const clock1 = toEnglishNumeric(els.idcardClock1Input.value);
    const clock2 = toEnglishNumeric(els.idcardClock2Input.value);
    els.idcardClock1Input.value = clock1;
    els.idcardClock2Input.value = clock2;

    if (!clock1 && !clock2) {
      if (els.idcardErrorText) {
        els.idcardErrorText.textContent = t('idcard.errNeedClock');
      }
      showElement(els.idcardError);
      els.idcardClock1Input.focus();
      return;
    }

    if (generateBtn) generateBtn.disabled = true;
    if (generateBtnSpan) generateBtnSpan.textContent = t('idcard.checkingBtn');

    try {
      if (state.sheetSyncPromise) {
        await Promise.race([
          state.sheetSyncPromise,
          new Promise((resolve) => setTimeout(resolve, 2000))
        ]);
      }

      const p1ClockChanged = slotClocksLoaded.p1 !== clock1;
      const p2ClockChanged = slotClocksLoaded.p2 !== clock2;
      const slotHasEmptyField = (fields) =>
        ['name', 'rank', 'joining', 'phone', 'blood', 'nid', 'address'].some(
          (k) => !(fields[k] && fields[k].input && fields[k].input.value.trim())
        );
      const p1NeedsLookup = Boolean(clock1 && (p1ClockChanged || slotHasEmptyField(p1Fields)));
      const p2NeedsLookup = Boolean(clock2 && (p2ClockChanged || slotHasEmptyField(p2Fields)));

      const [info1, info2] = await Promise.all([
        p1NeedsLookup ? resolveExistingIdCardInfo(clock1) : Promise.resolve(null),
        p2NeedsLookup ? resolveExistingIdCardInfo(clock2) : Promise.resolve(null)
      ]);

      applyLookupToSlot('p1', p1Fields, clock1, info1, p1ClockChanged);
      applyLookupToSlot('p2', p2Fields, clock2, info2, p2ClockChanged);

      if (p1ClockChanged) {
        clearNidCameraQueue('p1');
      }
      if (p2ClockChanged) {
        clearNidCameraQueue('p2');
      }

      slotClocksLoaded.p1 = clock1;
      slotClocksLoaded.p2 = clock2;

      applyIdCardSlotDefaults(p1Fields);
      applyIdCardSlotDefaults(p2Fields);
      syncIdCardSlotToSheet('p1', p1Fields);
      syncIdCardSlotToSheet('p2', p2Fields);
      setIdCardReviewError(getIdCardIssueValidationMessage(p1Fields, p2Fields));

      hideElement(els.idcardResult);
      showElement(els.idcardReviewPanel);
      syncIdCardStepIndicator(2);
      if (els.idcardReviewPanel) {
        els.idcardReviewPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    } finally {
      if (generateBtn) generateBtn.disabled = false;
      if (generateBtnSpan) generateBtnSpan.textContent = t('idcard.reviewBtn');
    }
  });

  if (els.idcardPreviewBtn) {
    els.idcardPreviewBtn.addEventListener('click', async () => {
      hideElement(els.idcardShareStatus);
      await Promise.all([slotLookupPromises.p1, slotLookupPromises.p2]);
      const validationErr = getIdCardIssueValidationMessage(p1Fields, p2Fields);
      if (validationErr) {
        setIdCardReviewError(validationErr);
        const errBox = document.getElementById('idcard-review-error');
        if (errBox) errBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
      setIdCardReviewError('');
      syncIdCardSlotToSheet('p1', p1Fields);
      syncIdCardSlotToSheet('p2', p2Fields);
      hideElement(els.idcardReviewPanel);
      showElement(els.idcardResult);
      syncIdCardStepIndicator(3);
      const clocks = [p1Fields.clock?.input?.value?.trim(), p2Fields.clock?.input?.value?.trim()].filter(Boolean).join(', ');
      recordMasterlog({
        category: 'id_card',
        module: 'ID Card Form',
        action: 'Generate ID Card Preview',
        status: 'info',
        target: clocks || 'Manual Entry',
        details: `Generated printable 2-per-page ID Card preview (${clocks || 'Manual'}).`,
        meta: { clockNumber: clocks }
      });
      if (els.idcardResult) {
        els.idcardResult.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  }

  if (els.idcardChangeClocksBtn) {
    els.idcardChangeClocksBtn.addEventListener('click', () => {
      idcardSubmitted = false;
      hideElement(els.idcardReviewPanel);
      hideElement(els.idcardResult);
      hideElement(els.idcardShareStatus);
      syncIdCardStepIndicator(1);
      els.idcardClock1Input.focus();
    });
  }

  if (els.idcardEditAgainBtn) {
    els.idcardEditAgainBtn.addEventListener('click', () => {
      hideElement(els.idcardResult);
      hideElement(els.idcardShareStatus);
      showElement(els.idcardReviewPanel);
      syncIdCardStepIndicator(2);
      if (els.idcardReviewPanel) {
        els.idcardReviewPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  }

  if (els.idcardPrintBtn) {
    els.idcardPrintBtn.addEventListener('click', () => {
      handlePrintIdCard(p1Fields, p2Fields);
    });
  }

  if (els.idcardShareBtn) {
    els.idcardShareBtn.addEventListener('click', () => {
      handleShareIdCardPdf(p1Fields, p2Fields, 'share');
    });
  }

  if (els.idcardDownloadBtn) {
    els.idcardDownloadBtn.addEventListener('click', () => {
      handleShareIdCardPdf(p1Fields, p2Fields, 'download');
    });
  }

  if (els.idcardResetBtn) {
    els.idcardResetBtn.addEventListener('click', () => {
      idcardSubmitted = false;
      lastSavedIdCardSignature = '';
      els.idcardClock1Input.value = '';
      els.idcardClock2Input.value = '';
      slotClocksLoaded.p1 = null;
      slotClocksLoaded.p2 = null;
      if (slotLookupTimers.p1) clearTimeout(slotLookupTimers.p1);
      if (slotLookupTimers.p2) clearTimeout(slotLookupTimers.p2);
      slotLookupTimers.p1 = null;
      slotLookupTimers.p2 = null;
      slotLookupSeq.p1 += 1;
      slotLookupSeq.p2 += 1;
      slotLookupPromises.p1 = Promise.resolve();
      slotLookupPromises.p2 = Promise.resolve();
      setIdCardReviewError('');
      setIdCardNidStatus('p1', '', '');
      setIdCardNidStatus('p2', '', '');
      setPhoneContactPicker('p1', '', '', null, p1Fields);
      setPhoneContactPicker('p2', '', '', null, p2Fields);
      setIdCardSlotLock('p1', false, p1Fields);
      setIdCardSlotLock('p2', false, p2Fields);
      setIdCardNameHint('p1', '');
      setIdCardNameHint('p2', '');
      setIdCardJoiningNotFound('p1', p1Fields, false);
      setIdCardJoiningNotFound('p2', p2Fields, false);
      [p1Fields, p2Fields].forEach((slotFields) => {
        IDCARD_FIELD_KEYS.forEach((key) => {
          const pair = slotFields[key];
          if (pair && pair.input) {
            pair.input.value = Object.prototype.hasOwnProperty.call(IDCARD_DEFAULTS, key)
              ? IDCARD_DEFAULTS[key]
              : '';
          }
          if (pair && pair.cell) pair.cell.textContent = '';
        });
      });
      syncIdCardSlotToSheet('p1', p1Fields);
      syncIdCardSlotToSheet('p2', p2Fields);
      if (els.idcardReviewP1Badge) els.idcardReviewP1Badge.textContent = t('idcard.clockPrefix') + '—';
      if (els.idcardReviewP2Badge) els.idcardReviewP2Badge.textContent = t('idcard.clockPrefix') + '—';
      hideElement(els.idcardError);
      hideElement(els.idcardShareStatus);
      hideElement(els.idcardReviewPanel);
      hideElement(els.idcardResult);
      syncIdCardStepIndicator(1);
      els.idcardClock1Input.focus();
    });
  }
}

function applyLanguage(lang) {
  const normalized = setCurrentLangState(lang);
  applyDomTranslations();

  if (els.toolsLangFlag) {
    els.toolsLangFlag.textContent = normalized === 'bn' ? t('tools.lang.bn') : t('tools.lang.en');
  }
  document.querySelectorAll('[data-tools-lang]').forEach((btn) => {
    const active = btn.dataset.toolsLang === normalized;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  syncToolsThemeUI();

  const effectiveEnd =
    (state.lastLookupData && state.lastLookupData.serviceEndDate) || state.serviceEndDate;
  if (els.labelServiceLength) {
    els.labelServiceLength.textContent = t('preview.lblServiceTill', { date: effectiveEnd });
  }
  if (els.searchBtnLabel) {
    els.searchBtnLabel.textContent = state.isSearching
      ? t('lookup.searchingBtn')
      : t('lookup.searchBtn');
  }
  if (els.confirmSaveLabel) {
    els.confirmSaveLabel.textContent = state.isSaving
      ? t('preview.savingBtn')
      : t('preview.confirmBtn');
  }

  ['p1', 'p2'].forEach((slot) => {
    const badge = slot === 'p1' ? els.idcardReviewP1Badge : els.idcardReviewP2Badge;
    const clockInp = document.getElementById('idcard-edit-' + slot + '-clock');
    if (badge) {
      const val = clockInp ? clockInp.value.trim() : '';
      badge.textContent = t('idcard.clockPrefix') + (val || '—');
    }
    const camLabel = document.getElementById('idcard-nid-camera-label-' + slot);
    if (camLabel) {
      const hasQueue = Array.isArray(nidCameraQueues[slot]) && nidCameraQueues[slot].length > 0;
      camLabel.textContent = hasQueue ? t('idcard.camBtnQueued') : t('idcard.camBtn');
    }
    setIdCardNameHint(slot, idcardEnglishNameHints[slot]);
    const joinInp = document.getElementById('idcard-edit-' + slot + '-joining');
    if (joinInp && joinInp.dataset.notFound === '1') {
      joinInp.placeholder = t('idcard.f.joiningNotFound');
    }
  });

  renderAndroidAppUpdateUI();
  refreshToolsMenuHeader();
  applyToolsMenuFilter();
  refreshAttendanceLanguage();
  refreshAttendanceAdminLanguage();
  refreshPfExportLanguage();
  refreshRecruitmentBillLanguage();
  refreshNominalRollLanguage();
  refreshScriptRunnerLanguage();
  refreshSheetTabsLanguage();
  refreshMushakChallanLanguage();
  refreshPdfLibraryLanguage();
  refreshDeadlineRemindersLanguage();
  refreshTrainingLanguage();
  refreshMasterlogsLanguage();
  refreshGuardInfoLanguage();
  refreshWagesLanguage();
  refreshClearanceCertLanguage();
  refreshApplicationsLanguage();
  refreshFinanceLanguage();
  if (isApplicationsRouteHash(window.location.hash)) {
    syncApplicationsView(window.location.hash);
  }
  if (isFinanceRouteHash(window.location.hash)) {
    syncFinanceView(window.location.hash);
  }

  if (state.portalStage === 'preview' && state.currentRecord) {
    const lookupPayload = state.lastLookupData || {
      record: state.currentRecord,
      alreadySubmitted: state.alreadySubmitted
    };
    applyPreviewEligibilityUI(
      resolveClientEligibility(lookupPayload, state.currentRecord),
      state.currentRecord
    );
  }

  if (els.clockSuggestions && !els.clockSuggestions.classList.contains('hidden')) {
    updateClockSuggestions();
  }
}

function initLanguageMenu() {
  const initialLang = getSavedLang();
  applyLanguage(initialLang);

  document.querySelectorAll('[data-tools-lang]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const chosen = btn.dataset.toolsLang || 'en';
      applyLanguage(chosen);
    });
  });
}

function syncToolsThemeUI() {
  const isDark = document.documentElement.classList.contains('dark');
  if (els.toolsThemeAvatar) {
    els.toolsThemeAvatar.classList.toggle('is-dark', isDark);
  }
  if (els.toolsThemeAvatarSun) {
    els.toolsThemeAvatarSun.classList.toggle('hidden', isDark);
  }
  if (els.toolsThemeAvatarMoon) {
    els.toolsThemeAvatarMoon.classList.toggle('hidden', !isDark);
  }
  if (els.toolsThemeFlag) {
    els.toolsThemeFlag.textContent = isDark ? t('tools.theme.dark') : t('tools.theme.light');
  }
  if (els.toolsThemeLightBtn) {
    els.toolsThemeLightBtn.classList.toggle('is-active', !isDark);
    els.toolsThemeLightBtn.setAttribute('aria-pressed', !isDark ? 'true' : 'false');
  }
  if (els.toolsThemeDarkBtn) {
    els.toolsThemeDarkBtn.classList.toggle('is-active', isDark);
    els.toolsThemeDarkBtn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
  }
}

function initThemeToggle() {
  const applyTheme = (isDark, persist = false) => {
    document.documentElement.classList.toggle('dark', isDark);
    syncToolsThemeUI();
    if (persist) {
      try {
        localStorage.setItem(STORAGE_THEME_KEY, isDark ? 'dark' : 'light');
      } catch (_) {
        // Ignore storage write errors
      }
    }
  };

  let savedTheme = '';
  try {
    savedTheme = localStorage.getItem(STORAGE_THEME_KEY) || '';
  } catch (_) {
    // Ignore storage access restrictions
  }
  applyTheme(savedTheme === 'dark', false);

  document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextDark = btn.dataset.themeChoice === 'dark';
      applyTheme(nextDark, true);
    });
  });
}

function canGoBackInPortal() {
  const hash = String(window.location.hash || '').toLowerCase();
  if (
    hash === '#tools' ||
    hash === '#tools-pf' ||
    hash === '#pf' ||
    hash === '#tools-profile' ||
    hash === '#tools-download' ||
    hash === '#tools-id-card' ||
    hash === '#tools-attendance' ||
    hash === '#tools-attendance-admin' ||
    hash === '#tools-attendance-settings' ||
    hash === '#tools-attendance-admin-settings' ||
    hash === '#tools-user-management' ||
    hash === '#tools-users' ||
    hash === '#tools-push-notifications' ||
    hash === '#tools-notifications' ||
    hash === '#tools-training' ||
    hash === '#tools-masterlogs' ||
    hash === '#tools-limitations' ||
    hash === '#tools-pf-export' ||
    hash === '#tools-recruitment-bill' ||
    hash === '#tools-nominal-roll' ||
    hash === '#tools-clearance-cert' ||
    isApplicationsRouteHash(hash) ||
    isFinanceRouteHash(hash) ||
    isBrimpRouteHash(hash) ||
    hash === '#tools-script-runner' ||
    hash === '#tools-sheet-tabs' ||
    hash === '#tools-mushak-challan' ||
    hash === '#tools-nid-studio' ||
    hash === '#tools-pdf-upload' ||
    hash === '#tools-deadlines' ||
    hash === '#tools-guard-info' ||
    hash === '#tools-wages' ||
    isBackupRouteHash(hash) ||
    hash === '#tools-faq' ||
    hash === '#tools-privacy' ||
    hash === '#tools-terms' ||
    hash === '#tools-about' ||
    hash === '#tools-about-developer' ||
    hash === '#tools-contact'
  ) {
    return true;
  }
  return false;
}

function getBackupPanelFromHash(hash) {
  const normalized = String(hash || '').toLowerCase();
  if (normalized === '#tools-backup') return 'menu';
  if (normalized === '#tools-backup-quota') return 'quota';
  if (normalized === '#tools-backup-export') return 'export';
  if (normalized === '#tools-backup-import') return 'import';
  if (normalized === '#tools-backup-cleanup') return 'cleanup';
  return null;
}

function isBackupRouteHash(hash) {
  return getBackupPanelFromHash(hash) !== null;
}

const APPLICATION_TYPES = {
  'regular-resign': {
    titleKey: 'apps.regular.title',
    subKey: 'apps.regular.sub',
    fallbackTitle: 'Regular Resign',
    fallbackSub: 'Standard guard resignation application.',
    iconClass: 'apps-icon-regular',
    showClearance: true,
    iconSvg:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="9" y1="13" x2="15" y2="13"></line><line x1="9" y1="17" x2="13" y2="17"></line></svg>'
  },
  'advance-resign': {
    titleKey: 'apps.advance.title',
    subKey: 'apps.advance.sub',
    fallbackTitle: 'Advance Resign',
    fallbackSub: 'Two months advance resignation notice (Bangla A4).',
    iconClass: 'apps-icon-advance',
    showClearance: true,
    iconSvg:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line><path d="M12 14v4"></path><path d="m10 16 2 2 2-2"></path></svg>'
  },
  'missing-guard-resign': {
    titleKey: 'apps.missing.title',
    subKey: 'apps.missing.sub',
    fallbackTitle: 'Missing Guard Resign',
    fallbackSub: 'Missing guard resignation & dues settlement application (Bangla A4).',
    iconClass: 'apps-icon-missing',
    showClearance: true,
    iconSvg:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><line x1="18" y1="8" x2="23" y2="13"></line><line x1="23" y1="8" x2="18" y2="13"></line></svg>'
  },
  rankdown: {
    titleKey: 'apps.rankdown.title',
    subKey: 'apps.rankdown.sub',
    fallbackTitle: 'RankDown Application',
    fallbackSub: 'Designation rank-down application (Bangla A4) & form.',
    iconClass: 'apps-icon-rankdown',
    showRankDownPdf: true,
    iconSvg:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 18 13.5 8.5 8.5 13.5 1 6"></polyline><polyline points="17 18 23 18 23 12"></polyline></svg>'
  },
  'rejoin-missing-guard': {
    titleKey: 'apps.rejoin.title',
    subKey: 'apps.rejoin.sub',
    fallbackTitle: 'Rejoin Application - Missing Guard',
    fallbackSub: 'Rejoin request for a previously missing guard.',
    iconClass: 'apps-icon-rejoin',
    iconSvg:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><polyline points="17 11 19 13 23 9"></polyline></svg>'
  }
};

function getApplicationSlugFromHash(hash) {
  const normalized = String(hash || '').toLowerCase();
  if (normalized === '#tools-applications') return '';
  if (normalized.startsWith('#tools-applications-')) {
    const slug = normalized.slice('#tools-applications-'.length);
    return APPLICATION_TYPES[slug] ? slug : '';
  }
  return null;
}

function isApplicationsRouteHash(hash) {
  return getApplicationSlugFromHash(hash) !== null;
}

const FINANCE_TYPES = {
  imprest: {
    titleKey: 'fin.imprest.title',
    subKey: 'fin.imprest.sub',
    fallbackTitle: 'Imprest Requisition',
    fallbackSub: 'Request branch imprest cash with itemized A4 sheet & PDF.'
  },
  'expense-claim': {
    titleKey: 'fin.expense.title',
    subKey: 'fin.expense.sub',
    fallbackTitle: 'Expense Claim',
    fallbackSub: 'Submit itemized expenses, adjust advance & export A4 PDF.'
  }
};

function getFinanceSlugFromHash(hash) {
  const normalized = String(hash || '').toLowerCase();
  if (normalized === '#tools-finance') return '';
  if (normalized.startsWith('#tools-finance-')) {
    const slug = normalized.slice('#tools-finance-'.length);
    return FINANCE_TYPES[slug] ? slug : '';
  }
  return null;
}

function isFinanceRouteHash(hash) {
  return getFinanceSlugFromHash(hash) !== null;
}

function syncFinanceView(hash) {
  const slug = getFinanceSlugFromHash(hash) || '';
  const grid = document.getElementById('fin-menu-grid');
  const docPanel = document.getElementById('fin-doc-panel');
  const headTitle = document.getElementById('fin-header-title');
  const headSub = document.getElementById('fin-header-sub');
  const cfg = slug ? FINANCE_TYPES[slug] : null;

  if (!cfg) {
    if (grid) grid.classList.remove('hidden');
    if (docPanel) docPanel.classList.add('hidden');
    if (headTitle) headTitle.textContent = t('tools.finance.title') || 'Finance';
    if (headSub) headSub.textContent = t('tools.finance.viewSub') || 'Requisitions, expense claims & branch billing tools.';
    return;
  }

  if (grid) grid.classList.add('hidden');
  if (docPanel) docPanel.classList.remove('hidden');
  if (headTitle) headTitle.textContent = t(cfg.titleKey) || cfg.fallbackTitle;
  if (headSub) headSub.textContent = t(cfg.subKey) || cfg.fallbackSub;

  const mode = slug === 'expense-claim' ? 'expense' : 'imprest';
  window.dispatchEvent(new CustomEvent('g4s:open-finance-doc', { detail: { mode } }));
}

function syncApplicationsView(hash) {
  const slug = getApplicationSlugFromHash(hash) || '';
  const grid = document.getElementById('apps-menu-grid');
  const regPanel = document.getElementById('apps-regular-resign-panel');
  const detail = document.getElementById('apps-detail-panel');
  const headTitle = document.getElementById('apps-header-title');
  const headSub = document.getElementById('apps-header-sub');
  const cfg = slug ? APPLICATION_TYPES[slug] : null;

  if (!cfg) {
    if (grid) grid.classList.remove('hidden');
    if (regPanel) regPanel.classList.add('hidden');
    if (detail) detail.classList.add('hidden');
    if (headTitle) headTitle.textContent = t('tools.apps.title') || 'Applications';
    if (headSub) headSub.textContent = t('tools.apps.viewSub') || 'Select an application type below.';
    return;
  }

  const title = t(cfg.titleKey) || cfg.fallbackTitle;
  const sub = t(cfg.subKey) || cfg.fallbackSub;
  if (grid) grid.classList.add('hidden');
  if (headTitle) headTitle.textContent = title;
  if (headSub) headSub.textContent = sub;

  if (
    slug === 'regular-resign' ||
    slug === 'advance-resign' ||
    slug === 'missing-guard-resign' ||
    slug === 'rankdown' ||
    slug === 'rejoin-missing-guard'
  ) {
    if (regPanel) regPanel.classList.remove('hidden');
    if (detail) detail.classList.add('hidden');
    const mode =
      slug === 'advance-resign'
        ? 'advance'
        : slug === 'missing-guard-resign'
          ? 'missing'
          : slug === 'rankdown'
            ? 'rankdown'
            : slug === 'rejoin-missing-guard'
              ? 'rejoin'
              : 'regular';
    window.dispatchEvent(
      new CustomEvent('g4s:open-resign-app', {
        detail: { mode }
      })
    );
    return;
  }

  if (regPanel) regPanel.classList.add('hidden');
  if (detail) detail.classList.remove('hidden');

  const iconEl = document.getElementById('apps-detail-icon');
  const titleEl = document.getElementById('apps-detail-title');
  const descEl = document.getElementById('apps-detail-desc');
  const clearanceBtn = document.getElementById('apps-shortcut-clearance');
  const rankdownBtn = document.getElementById('apps-shortcut-rankdown-pdf');

  if (iconEl) {
    iconEl.className = `tools-card-icon-wrap ${cfg.iconClass}`;
    iconEl.innerHTML = cfg.iconSvg;
  }
  if (titleEl) titleEl.textContent = title;
  if (descEl) descEl.textContent = sub;
  if (clearanceBtn) clearanceBtn.classList.toggle('hidden', !(cfg.showClearance && isAttendanceAdminLoggedIn()));
  if (rankdownBtn) rankdownBtn.classList.toggle('hidden', !cfg.showRankDownPdf);
}

function handleNavBack() {
  const hash = String(window.location.hash || '').toLowerCase();
  if (hash === '#tools-pf' || hash === '#pf') {
    if (state.portalStage === 'preview' || state.portalStage === 'success') {
      resetToSearch({ focusInput: true });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    navigateToHash('#tools');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  if (hash === '#tools-id-card') {
    if (els.idcardResult && !els.idcardResult.classList.contains('hidden')) {
      hideElement(els.idcardResult);
      hideElement(els.idcardShareStatus);
      showElement(els.idcardReviewPanel);
      syncIdCardStepIndicator(2);
      if (els.idcardReviewPanel) {
        els.idcardReviewPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      return;
    }
    if (els.idcardReviewPanel && !els.idcardReviewPanel.classList.contains('hidden')) {
      hideElement(els.idcardReviewPanel);
      hideElement(els.idcardShareStatus);
      syncIdCardStepIndicator(1);
      if (els.idcardClock1Input) els.idcardClock1Input.focus();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    navigateToHash('#tools');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  if (
    hash === '#tools-profile' ||
    hash === '#tools-download' ||
    hash === '#tools-attendance' ||
    hash === '#tools-attendance-admin' ||
    hash === '#tools-attendance-settings' ||
    hash === '#tools-attendance-admin-settings' ||
    hash === '#tools-user-management' ||
    hash === '#tools-users' ||
    hash === '#tools-push-notifications' ||
    hash === '#tools-notifications' ||
    hash === '#tools-training' ||
    hash === '#tools-masterlogs' ||
    hash === '#tools-limitations' ||
    hash === '#tools-pf-export' ||
    hash === '#tools-nominal-roll' ||
    hash === '#tools-clearance-cert' ||
    hash === '#tools-applications' ||
    hash === '#tools-finance' ||
    hash === '#tools-brimp-menu' ||
    (isBrimpRouteHash(hash) &&
      (!isDeveloperLoggedIn() || (hash === '#tools-brimp' && !brimpOpenedFromMenu))) ||
    hash === '#tools-script-runner' ||
    hash === '#tools-sheet-tabs' ||
    hash === '#tools-mushak-challan' ||
    hash === '#tools-nid-studio' ||
    hash === '#tools-pdf-upload' ||
    hash === '#tools-deadlines' ||
    hash === '#tools-guard-info' ||
    hash === '#tools-wages' ||
    hash === '#tools-backup' ||
    hash === '#tools-faq' ||
    hash === '#tools-privacy' ||
    hash === '#tools-terms' ||
    hash === '#tools-about' ||
    hash === '#tools-about-developer' ||
    hash === '#tools-contact'
  ) {
    navigateToHash('#tools');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  if (isBrimpRouteHash(hash) && hash !== '#tools-brimp-menu') {
    navigateToHash(brimpOpenedFromMenu ? '#tools-brimp-menu' : '#tools-brimp');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  if (hash === '#tools-recruitment-bill') {
    navigateToHash('#tools-finance');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  if (isFinanceRouteHash(hash)) {
    navigateToHash('#tools-finance');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  if (isApplicationsRouteHash(hash)) {
    navigateToHash('#tools-applications');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  if (isBackupRouteHash(hash)) {
    navigateToHash('#tools-backup');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  if (hash === '#tools') {
    navigateToHash('#portal');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function initMobileBottomNav() {
  document.querySelectorAll('[data-go-home], a.brand-lockup').forEach((el) => {
    el.addEventListener('click', (event) => {
      event.preventDefault();
      resetToSearch({ focusInput: false, updateStage: false });
      navigateToHash('#portal');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  document.querySelectorAll('[data-nav-back]').forEach((btn) => {
    btn.addEventListener('click', handleNavBack);
  });

  if (els.mobileBottomNav) {
    const toolsLink = els.mobileBottomNav.querySelector('a.bottom-nav-item[data-route="tools"]');
    if (toolsLink) {
      toolsLink.addEventListener('click', (event) => {
        event.preventDefault();
        navigateToHash('#tools');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
  }

  if (els.bottomNavPostTxn) {
    els.bottomNavPostTxn.addEventListener('click', (event) => {
      event.preventDefault();
      if (!isDeveloperLoggedIn()) return;
      navigateToHash('#tools-brimp-entry');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  syncMobileBottomNav(window.location.hash || '');
}

function syncMobileBottomNav(hash) {
  const normalized = String(hash || '').toLowerCase();
  const isTools =
    normalized === '#tools' ||
    normalized === '#tools-pf' ||
    normalized === '#pf' ||
    normalized === '#tools-profile' ||
    normalized === '#tools-id-card' ||
    normalized === '#tools-download' ||
    normalized === '#tools-attendance' ||
    normalized === '#tools-attendance-admin' ||
    normalized === '#tools-attendance-settings' ||
    normalized === '#tools-attendance-admin-settings' ||
    normalized === '#tools-user-management' ||
    normalized === '#tools-users' ||
    normalized === '#tools-push-notifications' ||
    normalized === '#tools-notifications' ||
    normalized === '#tools-training' ||
    normalized === '#tools-masterlogs' ||
    normalized === '#tools-limitations' ||
    normalized === '#tools-pf-export' ||
    normalized === '#tools-recruitment-bill' ||
    normalized === '#tools-nominal-roll' ||
    normalized === '#tools-clearance-cert' ||
    isApplicationsRouteHash(normalized) ||
    isFinanceRouteHash(normalized) ||
    isBrimpRouteHash(normalized) ||
    normalized === '#tools-script-runner' ||
    normalized === '#tools-sheet-tabs' ||
    normalized === '#tools-mushak-challan' ||
    normalized === '#tools-nid-studio' ||
    normalized === '#tools-pdf-upload' ||
    normalized === '#tools-deadlines' ||
    normalized === '#tools-guard-info' ||
    normalized === '#tools-wages' ||
    isBackupRouteHash(normalized) ||
    normalized === '#tools-faq' ||
    normalized === '#tools-privacy' ||
    normalized === '#tools-terms' ||
    normalized === '#tools-about' ||
    normalized === '#tools-about-developer' ||
    normalized === '#tools-contact';

  const isDevHome = isDeveloperLoggedIn() && !isOfficerLoggedIn() && normalized === '#tools-brimp';
  const isAdminTxnHome = isAdminTransactionsHomepageActive() && normalized === '#tools-brimp';
  const activeRoute = isDevHome || isAdminTxnHome ? 'portal' : isTools ? 'tools' : 'portal';

  if (els.mobileBottomNav) {
    els.mobileBottomNav.querySelectorAll('.bottom-nav-item[data-route]').forEach((item) => {
      item.classList.toggle('is-active', item.dataset.route === activeRoute);
    });
  }

  if (els.bottomNavPostTxn) {
    const showPostTxnFab =
      isDeveloperLoggedIn() &&
      isBrimpRouteHash(normalized) &&
      normalized !== '#tools-brimp-menu' &&
      normalized !== '#tools-brimp-entry';
    els.bottomNavPostTxn.classList.toggle('hidden', !showPostTxnFab);
  }

  const backAvailable = canGoBackInPortal();
  document.querySelectorAll('[data-nav-back]').forEach((btn) => {
    btn.classList.toggle('is-disabled', !backAvailable);
    btn.setAttribute('aria-disabled', backAvailable ? 'false' : 'true');
  });
}

function getSignedInAccountSummary() {
  const officer = isOfficerLoggedIn() ? getActiveOfficerUser() : null;
  const admin = isAttendanceAdminLoggedIn() ? getActiveAdminUser() : null;
  const parts = [];
  if (officer && officer.personnelCode) {
    const offName = String(officer.fullName || officer.personnelCode).trim();
    parts.push(`${offName} (CL# ${officer.personnelCode})`);
  }
  if (admin && admin.username) {
    const admName = String(admin.displayName || admin.username).trim();
    const admRoleLabel = admin.role === 'developer' ? 'Developer' : 'Admin';
    parts.push(`${admName} (${admRoleLabel})`);
  }
  return parts.join(' & ') || '--';
}

function closeSignOutConfirmModal() {
  if (!els.signoutConfirmModal) return;
  hideElement(els.signoutConfirmModal);
}

function openSignOutConfirmModal() {
  if (!isAnyUserLoggedIn()) return;
  const modal = els.signoutConfirmModal;
  if (!modal) {
    if (isOfficerLoggedIn()) signOutOfficer();
    if (isAttendanceAdminLoggedIn()) signOutAttendanceAdmin();
    syncToolsRoute();
    return;
  }
  if (els.signoutConfirmAccount) {
    els.signoutConfirmAccount.textContent = getSignedInAccountSummary();
  }
  showElement(modal);
  if (els.signoutConfirmCancelBtn) {
    els.signoutConfirmCancelBtn.focus();
  }
}

function executeConfirmedSignOut() {
  closeSignOutConfirmModal();
  clearSavedLastOpenRoute();
  lastRouteRestoredOnBoot = true;
  if (isOfficerLoggedIn()) {
    signOutOfficer();
  }
  if (isAttendanceAdminLoggedIn()) {
    signOutAttendanceAdmin();
  }
  try {
    history.replaceState(null, '', '#tools-attendance');
  } catch (_) {
    window.location.hash = '#tools-attendance';
  }
  syncToolsRoute({ suppressGuestNotice: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

const brimpTopbarSyncState = {
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
  firebaseConnected: true,
  syncPolling: false,
  pendingCount: 0
};

function syncTopbarLiveButton(partialDetail) {
  if (partialDetail && typeof partialDetail === 'object') {
    if (typeof partialDetail.isOnline === 'boolean') {
      brimpTopbarSyncState.isOnline = partialDetail.isOnline;
    }
    if (typeof partialDetail.firebaseConnected === 'boolean') {
      brimpTopbarSyncState.firebaseConnected = partialDetail.firebaseConnected;
    }
    if (typeof partialDetail.syncPolling === 'boolean') {
      brimpTopbarSyncState.syncPolling = partialDetail.syncPolling;
    }
    if (typeof partialDetail.pendingCount === 'number') {
      brimpTopbarSyncState.pendingCount = partialDetail.pendingCount;
    }
  }
  const btn = els.topbarLiveBtn || document.getElementById('topbar-live-btn');
  if (!btn) return;
  const labelEl = btn.querySelector('.topbar-live-label');
  const { isOnline, firebaseConnected, syncPolling, pendingCount } = brimpTopbarSyncState;
  const isOffline = !isOnline || !firebaseConnected;
  const isSyncing = isOnline && (syncPolling || pendingCount > 0);

  btn.classList.toggle('is-offline', isOffline);
  btn.classList.toggle('is-syncing', !isOffline && isSyncing);

  let labelText = 'Live';
  let titleText = 'BRIMP Live Vault — Synced';
  if (!isOnline) {
    labelText = pendingCount > 0 ? `Offline (${pendingCount})` : 'Offline';
    titleText =
      pendingCount > 0
        ? `Offline — ${pendingCount} pending change${pendingCount === 1 ? '' : 's'} queued`
        : 'Offline Mode — Changes saved locally';
  } else if (!firebaseConnected) {
    labelText = pendingCount > 0 ? `Queue (${pendingCount})` : 'Reconnecting';
    titleText = 'Waiting for BRIMP Firestore connection';
  } else if (pendingCount > 0) {
    labelText = `Syncing (${pendingCount})`;
    titleText = `Syncing ${pendingCount} pending BRIMP transaction${pendingCount === 1 ? '' : 's'}`;
  } else if (syncPolling) {
    labelText = 'Live';
    titleText = 'BRIMP Live Vault — Checking sync';
  }

  if (labelEl) {
    labelEl.textContent = labelText;
  }
  btn.title = titleText;
  btn.setAttribute('aria-label', titleText);
}

function initTopbarLiveButton() {
  const btn = els.topbarLiveBtn || document.getElementById('topbar-live-btn');
  if (!btn) return;
  els.topbarLiveBtn = btn;

  syncTopbarLiveButton();

  window.addEventListener('g4s:brimp-sync-status', (event) => {
    syncTopbarLiveButton(event && event.detail ? event.detail : {});
  });
  window.addEventListener('online', () => {
    syncTopbarLiveButton({ isOnline: true });
  });
  window.addEventListener('offline', () => {
    syncTopbarLiveButton({ isOnline: false });
  });

  btn.addEventListener('click', () => {
    if (!isDeveloperLoggedIn()) return;
    window.dispatchEvent(new CustomEvent('g4s:brimp-force-sync'));
    const curHash = String(window.location.hash || '').trim().toLowerCase();
    if (!isBrimpRouteHash(curHash)) {
      navigateToHash('#tools-brimp');
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });
}

function initSignOutConfirmModal() {
  window.g4sRequestSignOut = openSignOutConfirmModal;

  if (els.topbarSignoutBtn) {
    els.topbarSignoutBtn.addEventListener('click', () => {
      openSignOutConfirmModal();
    });
  }

  const modal = els.signoutConfirmModal;
  if (!modal) return;

  if (els.signoutConfirmCancelBtn) {
    els.signoutConfirmCancelBtn.addEventListener('click', closeSignOutConfirmModal);
  }
  if (els.signoutConfirmCloseX) {
    els.signoutConfirmCloseX.addEventListener('click', closeSignOutConfirmModal);
  }
  if (els.signoutConfirmOkBtn) {
    els.signoutConfirmOkBtn.addEventListener('click', executeConfirmedSignOut);
  }
  modal.addEventListener('click', (event) => {
    if (event.target === modal) {
      closeSignOutConfirmModal();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !modal.classList.contains('hidden')) {
      closeSignOutConfirmModal();
    }
  });
}

function navigateToHash(hash) {
  if (window.location.hash !== hash) {
    window.location.hash = hash;
  } else {
    syncToolsRoute();
  }
}

const GUEST_ALLOWED_HASHES = new Set([
  '',
  '#portal',
  '#tools-attendance',
  '#tools-attendance-admin',
  '#tools-masterlogs'
]);

let toolsHelpAudienceOverride = null;

function getEffectiveToolsHelpAudience() {
  if (toolsHelpAudienceOverride === 'user' || toolsHelpAudienceOverride === 'admin') {
    return toolsHelpAudienceOverride;
  }
  return isAttendanceAdminLoggedIn() || isDeveloperLoggedIn() ? 'admin' : 'user';
}

function syncToolsHelpAudienceUI() {
  const activeAudience = getEffectiveToolsHelpAudience();
  document.querySelectorAll('[data-hp-audience-btn]').forEach((btn) => {
    const isActive = btn.getAttribute('data-hp-audience-btn') === activeAudience;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });
  document.querySelectorAll('[data-hp-pane]').forEach((pane) => {
    const matches = pane.getAttribute('data-hp-pane') === activeAudience;
    pane.classList.toggle('hidden', !matches);
  });
}

function isAnyUserLoggedIn() {
  return isOfficerLoggedIn() || isAttendanceAdminLoggedIn();
}

function syncAppAuthChrome(anyLoggedIn) {
  const officerOn = isOfficerLoggedIn();
  const adminOn = isAttendanceAdminLoggedIn();
  const devOn = isDeveloperLoggedIn();
  const officerOnly = officerOn && !adminOn;
  const nonDev = !devOn;

  document.body.dataset.auth = anyLoggedIn ? 'authenticated' : 'guest';
  if (typeof renderProfileBiometricControl === 'function') {
    renderProfileBiometricControl();
  }
  const topbarNav = document.querySelector('.topbar-nav');
  if (topbarNav) {
    topbarNav.classList.toggle('hidden', !anyLoggedIn);
  }
  if (els.topbarLiveBtn) {
    els.topbarLiveBtn.classList.toggle('hidden', !(anyLoggedIn && devOn));
    if (anyLoggedIn && devOn) {
      syncTopbarLiveButton();
    }
  }
  if (els.topbarSignoutBtn) {
    els.topbarSignoutBtn.classList.toggle('hidden', !anyLoggedIn);
  }
  if (els.mobileBottomNav) {
    els.mobileBottomNav.classList.toggle('hidden', !anyLoggedIn);
  }
  if (els.bottomNavPostTxn && (!anyLoggedIn || !devOn)) {
    els.bottomNavPostTxn.classList.add('hidden');
  }
  const toolsMenuViewEl = els.toolsMenuView || document.getElementById('tools-menu-view');
  if (toolsMenuViewEl) {
    toolsMenuViewEl.classList.toggle('is-admin-first', adminOn);
    toolsMenuViewEl.classList.toggle('is-dev-first', devOn);
  }
  const toolsAdminSection = document.getElementById('tools-admin-section');
  if (toolsAdminSection) {
    toolsAdminSection.classList.toggle('hidden', officerOnly);
  }
  syncToolsHelpAudienceUI();
  const toolsDevSection = document.getElementById('tools-developer-section');
  if (toolsDevSection) {
    toolsDevSection.classList.toggle('hidden', nonDev);
  }
  syncBrimpMenuVisibilitySubscription();
  const matchedBrimpEntry =
    anyLoggedIn && !devOn ? getMatchedBrimpAccountForCurrentUser() : null;
  const showMyImprestMenu = Boolean(matchedBrimpEntry);
  syncPortalBanglaImprestBanners(matchedBrimpEntry, showMyImprestMenu);
  const toolsMyImprestLink = document.getElementById('tools-my-imprest-link');
  if (toolsMyImprestLink) {
    toolsMyImprestLink.classList.toggle('hidden', !showMyImprestMenu);
  }
  const toolsFinanceMyImprestLink = document.getElementById('tools-finance-my-imprest-link');
  if (toolsFinanceMyImprestLink) {
    toolsFinanceMyImprestLink.classList.toggle('hidden', !showMyImprestMenu);
  }
  if (els.toolsBrimpLink) {
    els.toolsBrimpLink.classList.toggle('hidden', nonDev);
  }
  if (els.toolsMasterlogsLink) {
    els.toolsMasterlogsLink.classList.toggle('hidden', nonDev);
  }
  if (els.toolsLimitationsLink) {
    els.toolsLimitationsLink.classList.toggle('hidden', nonDev);
  }
  if (els.toolsBackupLink) {
    els.toolsBackupLink.classList.toggle('hidden', nonDev);
  }
  if (els.toolsAttendanceSettingsLink) {
    els.toolsAttendanceSettingsLink.classList.toggle('hidden', officerOnly);
  }
  if (els.toolsUserManagementLink) {
    els.toolsUserManagementLink.classList.toggle('hidden', nonDev);
  }
  if (els.toolsPushNotificationsLink) {
    els.toolsPushNotificationsLink.classList.toggle('hidden', nonDev);
  }
  if (els.toolsScriptRunnerLink) {
    els.toolsScriptRunnerLink.classList.toggle('hidden', nonDev);
  }
  if (els.toolsSheetTabsLink) {
    els.toolsSheetTabsLink.classList.toggle('hidden', nonDev);
  }
  document.querySelectorAll('.rb-import-bank-link').forEach((el) => {
    el.classList.toggle('hidden', nonDev);
  });
  if (els.toolsAttendanceAdminLink) {
    els.toolsAttendanceAdminLink.classList.toggle('hidden', officerOnly);
  }
  if (els.toolsGuardInfoLink) {
    els.toolsGuardInfoLink.classList.toggle('hidden', officerOnly);
  }
  if (els.toolsPfExportLink) {
    els.toolsPfExportLink.classList.toggle('hidden', officerOnly);
  }
  if (els.toolsFinanceLink) {
    els.toolsFinanceLink.classList.toggle('hidden', officerOnly);
  }
  if (els.toolsClearanceCertLink) {
    els.toolsClearanceCertLink.classList.toggle('hidden', officerOnly);
  }
  if (els.toolsFinanceRecruitmentLink) {
    els.toolsFinanceRecruitmentLink.classList.toggle('hidden', officerOnly);
  }
  const toolsFilterAdminTab = document.getElementById('tools-filter-admin-tab');
  if (toolsFilterAdminTab) {
    toolsFilterAdminTab.classList.toggle('hidden', officerOnly);
    if (officerOnly && activeToolsMenuFilter === 'admin') {
      setActiveToolsMenuFilter('all');
    }
  }
  const toolsFilterDevTab = document.getElementById('tools-filter-dev-tab');
  if (toolsFilterDevTab) {
    toolsFilterDevTab.classList.toggle('hidden', nonDev);
    if (nonDev && activeToolsMenuFilter === 'dev') {
      setActiveToolsMenuFilter('all');
    }
  }
  if (!anyLoggedIn) {
    closeSignOutConfirmModal();
  }
  refreshToolsMenuHeader();
  applyToolsMenuFilter();
}

let toolsProfilePanelMode = 'none'; // 'none' | 'edit' | 'pin'
let lastToolsRouteHash = '';

function updateToolsPinFeedback(msg, isError = false) {
  const el = document.getElementById('tools-pin-feedback');
  if (!el) return;
  if (!msg) {
    el.textContent = '';
    el.classList.add('hidden');
    el.classList.remove('is-error');
    return;
  }
  el.textContent = msg;
  el.classList.remove('hidden');
  el.classList.toggle('is-error', isError);
}

function resetToolsPinForm() {
  ['tools-pin-new', 'tools-pin-confirm'].forEach((id) => {
    const input = document.getElementById(id);
    if (input) {
      input.value = '';
      input.type = 'password';
    }
  });
  document.querySelectorAll('[data-toggle-pin-target]').forEach((btn) => {
    btn.classList.remove('is-revealed');
    btn.setAttribute('aria-label', 'Show PIN');
    btn.setAttribute('title', 'Show PIN');
  });
  updateToolsPinFeedback('');
}

function setToolsProfilePanel(mode, { focusInput = false, scroll = false } = {}) {
  const officerOn = isOfficerLoggedIn();
  const adminOn = isAttendanceAdminLoggedIn();
  const devOn = isDeveloperLoggedIn();
  const anyOn = officerOn || adminOn;
  const allowPinMode = devOn;
  toolsProfilePanelMode = anyOn && (mode === 'edit' || (mode === 'pin' && allowPinMode)) ? mode : 'none';
  const showEdit = toolsProfilePanelMode === 'edit';
  const showPin = toolsProfilePanelMode === 'pin';

  const modalEl = document.getElementById('tools-profile-modal');
  const modalAlertEl = document.getElementById('tools-profile-modal-alert');
  const officerWrap = document.getElementById('tools-officer-profile-wrap');
  const adminWrap = document.getElementById('tools-admin-profile-wrap');
  const pinWrap = document.getElementById('tools-profile-pin-wrap');
  const editBtn = document.getElementById('tools-profile-edit-toggle-btn');
  const editLbl = document.getElementById('tools-profile-edit-toggle-label');
  const pinBtn = document.getElementById('tools-profile-pin-toggle-btn');
  const pinLbl = document.getElementById('tools-profile-pin-toggle-label');
  const isModalOpen = toolsProfilePanelMode !== 'none';

  if (modalEl) {
    if (!isModalOpen && modalEl.contains(document.activeElement) && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    modalEl.classList.toggle('hidden', !isModalOpen);
    const cardEl = modalEl.querySelector('.tools-profile-modal-card');
    if (cardEl) {
      cardEl.classList.toggle('is-pin-mode', showPin);
    }
    if (typeof window.__syncToolsProfileModalViewport === 'function') {
      window.__syncToolsProfileModalViewport();
    }
  }
  document.body.classList.toggle('tools-profile-modal-open', isModalOpen);
  if (modalAlertEl) {
    modalAlertEl.textContent = '';
    modalAlertEl.classList.add('hidden');
  }

  if (officerWrap) {
    officerWrap.classList.toggle('hidden', !(officerOn && showEdit));
    officerWrap.classList.toggle('tools-profile-edit-reveal', Boolean(officerOn && showEdit));
  }
  if (adminWrap) {
    adminWrap.classList.toggle('hidden', !(adminOn && showEdit));
    adminWrap.classList.toggle('tools-profile-edit-reveal', Boolean(adminOn && showEdit));
  }
  if (pinWrap) {
    pinWrap.classList.toggle('hidden', !showPin);
    pinWrap.classList.toggle('tools-profile-edit-reveal', Boolean(showPin));
    const isAdminPinMode = adminOn && !officerOn;
    const pinHeading = pinWrap.querySelector('[data-i18n="tools.profile.pinHeading"], [data-i18n="tools.profile.adminPinHeading"]');
    const pinSub = pinWrap.querySelector('[data-i18n="tools.profile.pinSub"], [data-i18n="tools.profile.adminPinSub"]');
    const pinNewLbl = pinWrap.querySelector('[data-i18n="tools.profile.pinNewLabel"], [data-i18n="tools.profile.adminPinNewLabel"]');
    const pinConfLbl = pinWrap.querySelector('[data-i18n="tools.profile.pinConfirmLabel"], [data-i18n="tools.profile.adminPinConfirmLabel"]');
    const pinSaveLbl = pinWrap.querySelector('[data-i18n="tools.profile.pinUpdateBtn"], [data-i18n="tools.profile.adminPinUpdateBtn"]');
    const pinNewInput = document.getElementById('tools-pin-new');
    const pinConfInput = document.getElementById('tools-pin-confirm');
    const setKey = (el, key) => {
      if (!el) return;
      el.dataset.i18n = key;
      el.textContent = t(key);
    };
    setKey(pinHeading, isAdminPinMode ? 'tools.profile.adminPinHeading' : 'tools.profile.pinHeading');
    setKey(pinSub, isAdminPinMode ? 'tools.profile.adminPinSub' : 'tools.profile.pinSub');
    setKey(pinNewLbl, isAdminPinMode ? 'tools.profile.adminPinNewLabel' : 'tools.profile.pinNewLabel');
    setKey(pinConfLbl, isAdminPinMode ? 'tools.profile.adminPinConfirmLabel' : 'tools.profile.pinConfirmLabel');
    setKey(pinSaveLbl, isAdminPinMode ? 'tools.profile.adminPinUpdateBtn' : 'tools.profile.pinUpdateBtn');
    [pinNewInput, pinConfInput].forEach((inp, idx) => {
      if (!inp) return;
      if (isAdminPinMode) {
        inp.setAttribute('inputmode', 'text');
        inp.removeAttribute('pattern');
        inp.setAttribute('maxlength', '50');
        inp.placeholder = idx === 0 ? '4–50 chars (a-z, 0-9, symbols)' : 'Re-enter new PIN / password';
      } else {
        inp.setAttribute('inputmode', 'numeric');
        inp.setAttribute('pattern', '[0-9]*');
        inp.setAttribute('maxlength', '12');
        inp.placeholder = idx === 0 ? 'Min 4 digits (0-9)' : 'Re-enter digits (0-9)';
      }
    });
  }
  if (!showPin) {
    updateToolsPinFeedback('');
  }

  if (editBtn) {
    editBtn.classList.toggle('hidden', !anyOn);
    editBtn.classList.toggle('is-open', showEdit);
    editBtn.setAttribute('aria-expanded', showEdit ? 'true' : 'false');
    editBtn.setAttribute('aria-label', t(showEdit ? 'tools.profile.closeEditBtn' : 'tools.profile.editBtn'));
    editBtn.setAttribute('title', t(showEdit ? 'tools.profile.closeEditBtn' : 'tools.profile.editBtn'));
  }
  if (editLbl) {
    editLbl.textContent = t(showEdit ? 'tools.profile.closeEditBtn' : 'tools.profile.editBtn');
  }

  if (pinBtn) {
    pinBtn.classList.toggle('hidden', !devOn);
    pinBtn.classList.toggle('is-open', showPin);
    pinBtn.setAttribute('aria-expanded', showPin ? 'true' : 'false');
    pinBtn.setAttribute('aria-label', t(showPin ? 'tools.profile.closeEditBtn' : 'tools.profile.pinBtn'));
    pinBtn.setAttribute('title', t(showPin ? 'tools.profile.closeEditBtn' : 'tools.profile.pinBtn'));
  }
  if (pinLbl) {
    pinLbl.textContent = t(showPin ? 'tools.profile.closeEditBtn' : 'tools.profile.pinBtn');
  }

  if (isModalOpen) {
    const bodyEl = modalEl ? modalEl.querySelector('.tools-modal-body') : null;
    if (bodyEl && scroll) {
      bodyEl.scrollTop = 0;
    }
    const isMobileTouch =
      window.innerWidth <= 600 &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    if (focusInput && (!isMobileTouch || showPin)) {
      const targetId = showPin
        ? 'tools-pin-new'
        : officerOn
          ? 'att-prof-post'
          : devOn
            ? 'tools-ap-name'
            : 'tools-ap-post';
      const targetInput = document.getElementById(targetId);
      if (targetInput) {
        setTimeout(() => {
          try {
            targetInput.focus({ preventScroll: true });
          } catch (_) {
            targetInput.focus();
          }
        }, 90);
      }
    }
  }
}

async function refreshToolsProfileView({ skipCloudFetch = false } = {}) {
  const officerOn = isOfficerLoggedIn();
  const adminOn = isAttendanceAdminLoggedIn();
  const devOn = isDeveloperLoggedIn();
  const anyOn = officerOn || adminOn;
  const matchedBrimpEntry = anyOn && !devOn ? getMatchedBrimpAccountForCurrentUser() : null;
  syncPortalBanglaImprestBanners(matchedBrimpEntry, Boolean(matchedBrimpEntry));

  const summaryCard = document.getElementById('tools-profile-summary-card');
  const summaryName = document.getElementById('tools-profile-summary-name');
  const summaryRole = document.getElementById('tools-profile-summary-role');
  const summaryCode = document.getElementById('tools-profile-summary-code');
  const summaryIdLabel = document.getElementById('tools-profile-summary-id-label');
  const summaryBranch = document.getElementById('tools-profile-summary-branch');
  const summaryRank = document.getElementById('tools-profile-summary-rank');
  const summaryZone = document.getElementById('tools-profile-summary-zone');
  const summaryIdLine = document.getElementById('tools-profile-summary-id-line');
  const summaryZoneChip = document.getElementById('tools-profile-summary-zone-chip');
  const summaryUsernameChip = document.getElementById('tools-profile-summary-username-chip');
  const summaryUsername = document.getElementById('tools-profile-summary-username');
  const summaryRoleChip = document.getElementById('tools-profile-summary-role-chip');
  const summaryRoleText = document.getElementById('tools-profile-summary-role-text');
  const summaryPhone = document.getElementById('tools-profile-summary-phone');

  const guestWrap = document.getElementById('tools-profile-guest-wrap');

  if (guestWrap) guestWrap.classList.toggle('hidden', anyOn);
  if (summaryCard) summaryCard.classList.toggle('hidden', !anyOn);
  if (summaryIdLine) summaryIdLine.classList.toggle('hidden', !officerOn);
  if (summaryZoneChip) summaryZoneChip.classList.toggle('hidden', !officerOn);
  if (summaryUsernameChip) summaryUsernameChip.classList.toggle('hidden', !adminOn || officerOn);
  if (summaryRoleChip) summaryRoleChip.classList.toggle('hidden', !adminOn || officerOn);
  setToolsProfilePanel(toolsProfilePanelMode);
  if (typeof renderProfileBiometricControl === 'function') {
    renderProfileBiometricControl();
  }

  let officerInfo = null;
  let adminInfo = null;

  if (officerOn) {
    officerInfo = refreshOfficerProfileView();
    if (!skipCloudFetch) {
      const freshOfficer = await syncOfficerProfileFromFirestore();
      if (freshOfficer) {
        officerInfo = freshOfficer;
      }
    }
  }
  if (adminOn) {
    adminInfo = await refreshAdminToolsProfileView({ skipCloudFetch });
  }

  const primary = officerInfo || adminInfo;
  if (primary && summaryCard) {
    const isOffPrimary = Boolean(officerInfo);
    const isDevAdmin = !isOffPrimary && adminInfo?.role === 'developer';
    const adminRoleShort = t(isDevAdmin ? 'tools.profile.roleDevShort' : 'tools.profile.roleAdminShort');
    if (summaryName) {
      summaryName.textContent = primary.fullName || (isOffPrimary ? 'Officer' : adminRoleShort);
    }
    if (summaryRole) {
      if (isOffPrimary) {
        summaryRole.textContent = '';
        summaryRole.className = 'menu-flag menu-flag-form hidden';
      } else {
        summaryRole.textContent = adminRoleShort;
        summaryRole.className = 'menu-flag menu-flag-app';
      }
    }
    if (summaryRoleText) {
      summaryRoleText.textContent = adminRoleShort;
    }
    if (summaryUsername) {
      summaryUsername.textContent = adminInfo?.username || '--';
    }
    if (summaryIdLabel) {
      const idKey = isOffPrimary ? 'tools.profile.idLabel' : 'tools.profile.adminIdLabel';
      summaryIdLabel.dataset.i18n = idKey;
      summaryIdLabel.textContent = t(idKey);
    }
    if (summaryCode) {
      summaryCode.textContent = (isOffPrimary ? officerInfo.personnelCode : adminInfo?.username) || '--';
    }
    if (summaryBranch) {
      summaryBranch.textContent = String(primary.branchUnit || 'Cumilla').trim().replace(/\s+Branch$/i, '') || 'Cumilla';
    }
    if (summaryRank) {
      summaryRank.textContent = primary.designation || (isOffPrimary ? 'Patrol Officer' : adminRoleShort);
    }
    if (summaryZoneChip) {
      const hasZone = Boolean(String(primary.dutyPost || '').trim());
      summaryZoneChip.classList.toggle('hidden', isDevAdmin || !hasZone);
    }
    if (summaryZone) {
      summaryZone.textContent = primary.dutyPost || '--';
    }
    if (summaryPhone) {
      summaryPhone.textContent = primary.phone || '--';
    }
  }
}

function syncToolsRoute({ suppressGuestNotice = false } = {}) {
  const officerOn = isOfficerLoggedIn();
  const adminOn = isAttendanceAdminLoggedIn();
  const devOn = isDeveloperLoggedIn();
  const anyLoggedIn = officerOn || adminOn;
  syncAppAuthChrome(anyLoggedIn);

  let hash = (window.location.hash || '').toLowerCase();

  if (!anyLoggedIn && !GUEST_ALLOWED_HASHES.has(hash)) {
    if (!initialSessionsResolved) {
      hash = '#tools-attendance';
    } else {
      try {
        history.replaceState(null, '', '#tools-attendance');
        hash = '#tools-attendance';
      } catch (_) {
        window.location.hash = '#tools-attendance';
        return;
      }
      if (!suppressGuestNotice) {
        showAttendanceLoginNotice('Please log in first to access the dashboard.');
      }
    }
  } else if (
    (hash === '' || hash === '#portal' || hash === '#tools-attendance') &&
    !officerOn &&
    adminOn
  ) {
    const defaultAdminHome =
      devOn || isAdminTransactionsHomepageActive() ? '#tools-brimp' : '#tools-attendance-admin';
    try {
      history.replaceState(null, '', defaultAdminHome);
      hash = defaultAdminHome;
    } catch (_) {
      window.location.hash = defaultAdminHome;
      return;
    }
  } else if (
    officerOn &&
    !adminOn &&
    (hash === '#tools-attendance-admin' ||
      hash === '#tools-attendance-admin-settings' ||
      hash === '#tools-attendance-settings' ||
      hash === '#tools-user-management' ||
      hash === '#tools-users' ||
      hash === '#tools-push-notifications' ||
      hash === '#tools-notifications' ||
      hash === '#tools-masterlogs' ||
      hash === '#tools-limitations' ||
      hash === '#tools-pf-export' ||
      hash === '#tools-recruitment-bill' ||
      hash === '#tools-clearance-cert' ||
      isFinanceRouteHash(hash) ||
      hash === '#tools-script-runner' ||
      hash === '#tools-sheet-tabs' ||
      hash === '#tools-mushak-challan' ||
      hash === '#tools-nid-studio' ||
      hash === '#tools-pdf-upload' ||
      hash === '#tools-deadlines' ||
      hash === '#tools-guard-info' ||
      isBackupRouteHash(hash))
  ) {
    try {
      history.replaceState(null, '', '#tools');
      hash = '#tools';
    } catch (_) {
      window.location.hash = '#tools';
      return;
    }
  } else if (
    anyLoggedIn &&
    !devOn &&
    (isBrimpRouteHash(hash) && hash !== '#tools-brimp')
  ) {
    try {
      history.replaceState(null, '', '#tools-brimp');
      hash = '#tools-brimp';
    } catch (_) {
      window.location.hash = '#tools-brimp';
      return;
    }
  } else if (
    anyLoggedIn &&
    !devOn &&
    (hash === '#tools-user-management' ||
      hash === '#tools-users' ||
      hash === '#tools-push-notifications' ||
      hash === '#tools-notifications' ||
      hash === '#tools-masterlogs' ||
      hash === '#tools-limitations' ||
      hash === '#tools-script-runner' ||
      hash === '#tools-sheet-tabs' ||
      hash === '#tools-mushak-challan' ||
      hash === '#tools-nid-studio' ||
      hash === '#tools-pdf-upload' ||
      hash === '#tools-deadlines' ||
      isBackupRouteHash(hash))
  ) {
    try {
      history.replaceState(null, '', '#tools');
      hash = '#tools';
    } catch (_) {
      window.location.hash = '#tools';
      return;
    }
  }

  const isPfRoute = hash === '#tools-pf' || hash === '#pf';
  const isSettingsRoute =
    hash === '#tools-attendance-admin-settings' || hash === '#tools-attendance-settings';
  const isUserMgmtRoute =
    hash === '#tools-user-management' || hash === '#tools-users';
  const isPushNotifRoute =
    hash === '#tools-push-notifications' || hash === '#tools-notifications';
  const isToolsRoute =
    hash === '#tools' ||
    hash === '#tools-profile' ||
    hash === '#tools-download' ||
    hash === '#tools-id-card' ||
    hash === '#tools-attendance' ||
    hash === '#tools-attendance-admin' ||
    isSettingsRoute ||
    isUserMgmtRoute ||
    isPushNotifRoute ||
    hash === '#tools-training' ||
    hash === '#tools-masterlogs' ||
    hash === '#tools-limitations' ||
    hash === '#tools-pf-export' ||
    hash === '#tools-recruitment-bill' ||
    hash === '#tools-nominal-roll' ||
    hash === '#tools-clearance-cert' ||
    isApplicationsRouteHash(hash) ||
    isFinanceRouteHash(hash) ||
    isBrimpRouteHash(hash) ||
    hash === '#tools-script-runner' ||
    hash === '#tools-sheet-tabs' ||
    hash === '#tools-mushak-challan' ||
    hash === '#tools-nid-studio' ||
    hash === '#tools-pdf-upload' ||
    hash === '#tools-deadlines' ||
    hash === '#tools-guard-info' ||
    hash === '#tools-wages' ||
    isBackupRouteHash(hash) ||
    hash === '#tools-faq' ||
    hash === '#tools-privacy' ||
    hash === '#tools-terms' ||
    hash === '#tools-about' ||
    hash === '#tools-about-developer' ||
    hash === '#tools-contact';

  syncMobileBottomNav(hash);

  if (isPfRoute) {
    hideElement(els.toolsPage);
    showElement(els.pfPortalShell);
    document.body.dataset.stage = state.portalStage || 'search';
    syncEndpointVisibility();
    triggerViewEnterAnimation(els.pfPortalShell, `pf:${anyLoggedIn ? 'in' : 'guest'}`);
    saveLastOpenRoute(hash);
    return;
  }

  hideClockSuggestions();
  hideElement(els.pfPortalShell);
  document.body.dataset.stage = 'tools';
  showElement(els.toolsPage);

  const isMenuRootRoute = hash === '#tools';
  const isHomeRoute = !isToolsRoute;
  const toolsPageHeader = document.querySelector('#tools-page > .tools-page-header');
  if (toolsPageHeader) {
    if (
      isHomeRoute ||
      isMenuRootRoute ||
      hash === '#tools-profile' ||
      hash === '#tools-attendance' ||
      hash === '#tools-attendance-admin' ||
      isSettingsRoute ||
      isUserMgmtRoute ||
      isPushNotifRoute ||
      hash === '#tools-training' ||
      hash === '#tools-masterlogs' ||
      hash === '#tools-pf-export' ||
      hash === '#tools-recruitment-bill' ||
      hash === '#tools-nominal-roll' ||
      hash === '#tools-clearance-cert' ||
      isApplicationsRouteHash(hash) ||
      isFinanceRouteHash(hash) ||
      isBrimpRouteHash(hash) ||
      hash === '#tools-script-runner' ||
      hash === '#tools-sheet-tabs' ||
      hash === '#tools-mushak-challan' ||
      hash === '#tools-nid-studio' ||
      hash === '#tools-pdf-upload' ||
      hash === '#tools-deadlines' ||
      hash === '#tools-guard-info' ||
      hash === '#tools-wages' ||
      isBackupRouteHash(hash) ||
      hash === '#tools-id-card'
    ) {
      hideElement(toolsPageHeader);
    } else {
      showElement(toolsPageHeader);
    }
  }

  hideElement(els.toolsMenuView);
  hideElement(els.toolsProfileView);
  hideElement(els.toolsDownloadView);
  hideElement(els.toolsAttendanceView);
  hideElement(els.toolsAttendanceAdminView);
  hideElement(els.toolsAttendanceAdminSettingsView);
  hideElement(els.toolsUserManagementView);
  hideElement(els.toolsPushNotificationsView);
  hideElement(els.toolsTrainingView);
  hideElement(els.toolsMasterlogsView);
  hideElement(els.toolsLimitationsView);
  hideElement(els.toolsBackupView);
  hideElement(els.toolsPfExportView);
  hideElement(els.toolsRecruitmentBillView);
  hideElement(els.toolsNominalRollView);
  hideElement(els.toolsClearanceCertView);
  hideElement(els.toolsApplicationsView);
  hideElement(els.toolsFinanceView);
  hideElement(els.toolsBrimpView);
  hideElement(els.toolsNidStudioView);
  hideElement(els.toolsScriptRunnerView);
  hideElement(els.toolsSheetTabsView);
  hideElement(els.toolsMushakView);
  hideElement(els.toolsPdfUploadView);
  hideElement(els.toolsDeadlinesView);
  hideElement(els.toolsGuardInfoView);
  hideElement(els.toolsWagesView);
  hideElement(els.toolsIdCardView);
  hideElement(els.toolsFaqView);
  hideElement(els.toolsPrivacyView);
  hideElement(els.toolsTermsView);
  hideElement(els.toolsAboutView);
  hideElement(els.toolsAboutDevView);
  hideElement(els.toolsContactView);

  let menuTitleKey = 'tools.title';
  let menuSubKey = 'tools.desc';
  let menuEyebrowKey = 'menuHeader.eyebrow.docs';
  let menuIconClass = 'tools-icon-pdf';
  let menuIconSvg =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"></path><path d="M14 2v6h6"></path><path d="M12 18v-6"></path><path d="m9 15 3 3 3-3"></path></svg>';

  let activeViewEl = els.toolsMenuView;
  let activeRouteKey = `tools-menu:${anyLoggedIn ? 'in' : 'guest'}`;

  if (isHomeRoute || hash === '#tools-attendance') {
    showElement(els.toolsAttendanceView);
    activeViewEl = els.toolsAttendanceView;
    activeRouteKey = `att:${officerOn ? 'off' : adminOn ? 'adm' : 'guest'}`;
  } else if (hash === '#tools-profile') {
    if (lastToolsRouteHash !== '#tools-profile') {
      toolsProfilePanelMode = 'none';
      resetToolsPinForm();
    }
    showElement(els.toolsProfileView);
    refreshToolsProfileView();
    activeViewEl = els.toolsProfileView;
    activeRouteKey = `profile:${anyLoggedIn ? 'in' : 'guest'}`;
  } else if (hash === '#tools-download') {
    showElement(els.toolsDownloadView);
    menuTitleKey = 'tools.form.title';
    menuSubKey = 'tools.form.sub';
    activeViewEl = els.toolsDownloadView;
    activeRouteKey = 'download';
  } else if (hash === '#tools-attendance-admin') {
    showElement(els.toolsAttendanceAdminView);
    refreshAttendanceAdminData();
    activeViewEl = els.toolsAttendanceAdminView;
    activeRouteKey = `att-admin:${adminOn ? 'in' : 'guest'}`;
  } else if (isSettingsRoute) {
    showElement(els.toolsAttendanceAdminSettingsView);
    refreshAttendanceAdminData();
    activeViewEl = els.toolsAttendanceAdminSettingsView;
    activeRouteKey = `att-settings:${adminOn ? 'in' : 'guest'}`;
  } else if (isUserMgmtRoute) {
    showElement(els.toolsUserManagementView);
    window.dispatchEvent(new CustomEvent('g4s:open-user-management'));
    activeViewEl = els.toolsUserManagementView;
    activeRouteKey = `user-mgmt:${adminOn ? 'in' : 'guest'}`;
  } else if (isPushNotifRoute) {
    showElement(els.toolsPushNotificationsView);
    window.dispatchEvent(new CustomEvent('g4s:open-push-notifications'));
    activeViewEl = els.toolsPushNotificationsView;
    activeRouteKey = `push-notif:${adminOn ? 'in' : 'guest'}`;
  } else if (hash === '#tools-training') {
    showElement(els.toolsTrainingView);
    activeViewEl = els.toolsTrainingView;
    activeRouteKey = 'training';
  } else if (hash === '#tools-masterlogs') {
    showElement(els.toolsMasterlogsView);
    refreshMasterlogsData({ forceCloud: true });
    activeViewEl = els.toolsMasterlogsView;
    activeRouteKey = `masterlogs:${adminOn ? 'in' : 'guest'}`;
  } else if (hash === '#tools-limitations') {
    showElement(els.toolsLimitationsView);
    menuTitleKey = 'tools.limitations.title';
    menuSubKey = 'tools.limitations.viewSub';
    menuEyebrowKey = 'menuHeader.eyebrow.limitations';
    menuIconClass = 'tools-icon-limitations';
    menuIconSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>';
    activeViewEl = els.toolsLimitationsView;
    activeRouteKey = `limitations:${adminOn ? 'in' : 'guest'}`;
  } else if (isBackupRouteHash(hash)) {
    const backupPanel = getBackupPanelFromHash(hash) || 'menu';
    showElement(els.toolsBackupView);
    window.dispatchEvent(new CustomEvent('g4s:open-backup', { detail: { panel: backupPanel } }));
    activeViewEl = els.toolsBackupView;
    activeRouteKey = `backup:${backupPanel}:${adminOn ? 'in' : 'guest'}`;
  } else if (hash === '#tools-pf-export') {
    showElement(els.toolsPfExportView);
    window.dispatchEvent(new CustomEvent('g4s:open-pf-export'));
    activeViewEl = els.toolsPfExportView;
    activeRouteKey = `pf-export:${adminOn ? 'in' : 'guest'}`;
  } else if (hash === '#tools-recruitment-bill') {
    showElement(els.toolsRecruitmentBillView);
    window.dispatchEvent(new CustomEvent('g4s:open-recruitment-bill'));
    activeViewEl = els.toolsRecruitmentBillView;
    activeRouteKey = `recruitment-bill:${adminOn ? 'in' : 'guest'}`;
  } else if (hash === '#tools-nominal-roll') {
    showElement(els.toolsNominalRollView);
    window.dispatchEvent(new CustomEvent('g4s:open-nominal-roll'));
    activeViewEl = els.toolsNominalRollView;
    activeRouteKey = `nominal-roll:${anyLoggedIn ? 'in' : 'guest'}`;
  } else if (hash === '#tools-clearance-cert') {
    showElement(els.toolsClearanceCertView);
    window.dispatchEvent(new CustomEvent('g4s:open-clearance-cert'));
    activeViewEl = els.toolsClearanceCertView;
    activeRouteKey = `clearance-cert:${adminOn ? 'in' : 'guest'}`;
  } else if (isApplicationsRouteHash(hash)) {
    const appSlug = getApplicationSlugFromHash(hash) || 'menu';
    showElement(els.toolsApplicationsView);
    syncApplicationsView(hash);
    activeViewEl = els.toolsApplicationsView;
    activeRouteKey = `applications:${appSlug}:${anyLoggedIn ? 'in' : 'guest'}`;
  } else if (isFinanceRouteHash(hash)) {
    const finSlug = getFinanceSlugFromHash(hash) || 'menu';
    showElement(els.toolsFinanceView);
    syncFinanceView(hash);
    activeViewEl = els.toolsFinanceView;
    activeRouteKey = `finance:${finSlug}:${adminOn ? 'in' : 'guest'}`;
  } else if (isBrimpRouteHash(hash)) {
    const requestedPage = devOn ? getBrimpPageFromHash(hash) || 'dashboard-page' : 'dashboard-page';
    if (requestedPage === 'menu') {
      brimpOpenedFromMenu = true;
    } else if (lastToolsRouteHash === '#tools-brimp-menu') {
      brimpOpenedFromMenu = true;
    } else if (!isBrimpRouteHash(lastToolsRouteHash)) {
      brimpOpenedFromMenu = false;
    }
    showElement(els.toolsBrimpView);
    syncBrimpOuterChrome(requestedPage, devOn);
    if (requestedPage !== 'menu') {
      ensureBrimpMounted(requestedPage);
    }
    activeViewEl = els.toolsBrimpView;
    activeRouteKey = `brimp:${requestedPage}:${devOn ? 'dev' : anyLoggedIn ? 'officer' : 'guest'}`;
  } else if (hash === '#tools-script-runner') {
    showElement(els.toolsScriptRunnerView);
    window.dispatchEvent(new CustomEvent('g4s:open-script-runner'));
    activeViewEl = els.toolsScriptRunnerView;
    activeRouteKey = `script-runner:${adminOn ? 'in' : 'guest'}`;
  } else if (hash === '#tools-sheet-tabs') {
    showElement(els.toolsSheetTabsView);
    window.dispatchEvent(new CustomEvent('g4s:open-sheet-tabs'));
    activeViewEl = els.toolsSheetTabsView;
    activeRouteKey = `sheet-tabs:${devOn ? 'dev' : 'guest'}`;
  } else if (hash === '#tools-mushak-challan') {
    showElement(els.toolsMushakView);
    window.dispatchEvent(new CustomEvent('g4s:open-mushak-challan'));
    activeViewEl = els.toolsMushakView;
    activeRouteKey = `mushak-challan:${devOn ? 'dev' : 'guest'}`;
  } else if (hash === '#tools-nid-studio') {
    showElement(els.toolsNidStudioView);
    ensureNidStudioMounted();
    activeViewEl = els.toolsNidStudioView;
    activeRouteKey = `nid-studio:${devOn ? 'dev' : 'guest'}`;
  } else if (hash === '#tools-pdf-upload') {
    showElement(els.toolsPdfUploadView);
    window.dispatchEvent(new CustomEvent('g4s:open-pdf-upload'));
    activeViewEl = els.toolsPdfUploadView;
    activeRouteKey = `pdf-upload:${devOn ? 'dev' : 'guest'}`;
  } else if (hash === '#tools-deadlines') {
    showElement(els.toolsDeadlinesView);
    window.dispatchEvent(new CustomEvent('g4s:open-deadlines'));
    activeViewEl = els.toolsDeadlinesView;
    activeRouteKey = `deadlines:${devOn ? 'dev' : 'guest'}`;
  } else if (hash === '#tools-guard-info') {
    showElement(els.toolsGuardInfoView);
    window.dispatchEvent(new CustomEvent('g4s:open-guard-info'));
    activeViewEl = els.toolsGuardInfoView;
    activeRouteKey = `guard-info:${adminOn ? 'in' : 'guest'}`;
  } else if (hash === '#tools-wages') {
    showElement(els.toolsWagesView);
    window.dispatchEvent(new CustomEvent('g4s:open-wages'));
    activeViewEl = els.toolsWagesView;
    activeRouteKey = `wages:${anyLoggedIn ? 'in' : 'guest'}`;
  } else if (hash === '#tools-id-card') {
    showElement(els.toolsIdCardView);
    menuTitleKey = 'idcard.title';
    menuSubKey = 'idcard.sub';
    activeViewEl = els.toolsIdCardView;
    activeRouteKey = 'id-card';
  } else if (hash === '#tools-faq') {
    syncToolsHelpAudienceUI();
    showElement(els.toolsFaqView);
    menuTitleKey = 'tools.faq.title';
    menuSubKey = 'tools.faq.viewSub';
    menuEyebrowKey = 'menuHeader.eyebrow.help';
    menuIconClass = 'tools-icon-faq';
    menuIconSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"></circle><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path><path d="M12 17h.01"></path></svg>';
    activeViewEl = els.toolsFaqView;
    activeRouteKey = 'faq';
  } else if (hash === '#tools-privacy') {
    syncToolsHelpAudienceUI();
    showElement(els.toolsPrivacyView);
    menuTitleKey = 'tools.privacy.title';
    menuSubKey = 'tools.privacy.viewSub';
    menuEyebrowKey = 'menuHeader.eyebrow.help';
    menuIconClass = 'tools-icon-privacy';
    menuIconSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"></path><path d="m9 12 2 2 4-4"></path></svg>';
    activeViewEl = els.toolsPrivacyView;
    activeRouteKey = 'privacy';
  } else if (hash === '#tools-terms') {
    syncToolsHelpAudienceUI();
    showElement(els.toolsTermsView);
    menuTitleKey = 'tools.terms.title';
    menuSubKey = 'tools.terms.viewSub';
    menuEyebrowKey = 'menuHeader.eyebrow.help';
    menuIconClass = 'tools-icon-terms';
    menuIconSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"></path><path d="M14 2v6h6"></path><path d="M16 13H8"></path><path d="M16 17H8"></path></svg>';
    activeViewEl = els.toolsTermsView;
    activeRouteKey = 'terms';
  } else if (hash === '#tools-about') {
    showElement(els.toolsAboutView);
    menuTitleKey = 'tools.about.title';
    menuSubKey = 'tools.about.viewSub';
    menuEyebrowKey = 'menuHeader.eyebrow.help';
    menuIconClass = 'tools-icon-about';
    menuIconSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"></circle><path d="M12 8h.01"></path><path d="M11 12h1v4h1"></path></svg>';
    activeViewEl = els.toolsAboutView;
    activeRouteKey = 'about';
  } else if (hash === '#tools-about-developer') {
    showElement(els.toolsAboutDevView);
    if (els.aboutDevAppVersion) {
      els.aboutDevAppVersion.textContent = appEnvState.isApp
        ? `v${appEnvState.versionName || '1.0'} (Build ${appEnvState.versionCode || 1})`
        : 'Web Latest';
    }
    if (els.aboutDevApkBtn) {
      els.aboutDevApkBtn.classList.toggle('hidden', appEnvState.isApp);
    }
    menuTitleKey = 'tools.aboutDev.title';
    menuSubKey = 'tools.aboutDev.viewSub';
    menuEyebrowKey = 'menuHeader.eyebrow.help';
    menuIconClass = 'tools-icon-about-dev';
    menuIconSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>';
    activeViewEl = els.toolsAboutDevView;
    activeRouteKey = 'about-developer';
  } else if (hash === '#tools-contact') {
    showElement(els.toolsContactView);
    menuTitleKey = 'tools.contact.title';
    menuSubKey = 'tools.contact.viewSub';
    menuEyebrowKey = 'menuHeader.eyebrow.help';
    menuIconClass = 'tools-icon-contact';
    menuIconSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>';
    activeViewEl = els.toolsContactView;
    activeRouteKey = 'contact';
  } else {
    showElement(els.toolsMenuView);
    refreshToolsMenuHeader();
    applyToolsMenuFilter();
    activeViewEl = els.toolsMenuView;
    activeRouteKey = `tools-menu:${anyLoggedIn ? 'in' : 'guest'}`;
  }

  if (hash !== '#tools-profile') {
    setToolsProfilePanel('none');
    resetToolsPinForm();
  }
  lastToolsRouteHash = hash;
  saveLastOpenRoute(hash);

  triggerViewEnterAnimation(activeViewEl, activeRouteKey);

  const toolsPageEyebrow = document.getElementById('tools-page-eyebrow');
  if (toolsPageEyebrow) {
    toolsPageEyebrow.dataset.i18n = menuEyebrowKey;
    toolsPageEyebrow.textContent = t(menuEyebrowKey);
  }
  const toolsPageIcon = document.getElementById('tools-page-header-icon');
  if (toolsPageIcon) {
    toolsPageIcon.className = `menu-mod-icon ${menuIconClass}`;
    toolsPageIcon.innerHTML = menuIconSvg;
  }
  if (els.toolsPageTitle) {
    els.toolsPageTitle.dataset.i18n = menuTitleKey;
    els.toolsPageTitle.textContent = t(menuTitleKey);
  }
  if (els.toolsPageSub) {
    els.toolsPageSub.dataset.i18n = menuSubKey;
    els.toolsPageSub.textContent = t(menuSubKey);
  }
}

function getConfiguredUrl() {
  const hardcoded = (APPS_SCRIPT_URL || '').trim();
  if (hardcoded && hardcoded !== PLACEHOLDER_URL) {
    return hardcoded;
  }
  try {
    const saved = (localStorage.getItem(STORAGE_URL_KEY) || '').trim();
    if (saved) {
      return saved;
    }
  } catch (_) {
    // Ignore storage access errors in private browsing
  }
  return '';
}

function isHardcodedUrlPresent() {
  const hardcoded = (APPS_SCRIPT_URL || '').trim();
  return Boolean(hardcoded && hardcoded !== PLACEHOLDER_URL);
}

function syncEndpointVisibility() {
  const url = getConfiguredUrl();
  if (!url) {
    showElement(els.setupCard);
    hideElement(els.endpointManageWrap);
  } else {
    hideElement(els.setupCard);
    if (!isHardcodedUrlPresent()) {
      showElement(els.endpointManageWrap);
      els.setupUrlInput.value = url;
    } else {
      hideElement(els.endpointManageWrap);
    }
  }
}

function handleOpenEndpointEditor() {
  els.setupUrlInput.value = getConfiguredUrl();
  hideElement(els.setupFeedback);
  showElement(els.setupCard);
  els.setupUrlInput.focus();
}

async function handleSaveEndpoint(event) {
  event.preventDefault();
  const candidate = els.setupUrlInput.value.trim();

  if (!isValidAppsScriptUrl(candidate)) {
    els.setupFeedback.textContent = t('setup.invalidUrl');
    showElement(els.setupFeedback);
    return;
  }

  els.setupFeedback.textContent = t('setup.checking');
  showElement(els.setupFeedback);

  try {
    const response = await fetch(candidate + '?action=health', {
      method: 'GET',
      redirect: 'follow'
    });
    const text = await response.text();
    const data = JSON.parse(text);
    if (!data || data.ok !== true) {
      throw new Error(data && data.message ? data.message : 'Unexpected server response.');
    }

    try {
      localStorage.setItem(STORAGE_URL_KEY, candidate);
    } catch (_) {
      // Ignore storage error
    }

    if (data.serviceEndDate) {
      state.serviceEndDate = data.serviceEndDate;
      els.labelServiceLength.textContent = t('preview.lblServiceTill', { date: data.serviceEndDate });
    }

    els.setupFeedback.textContent = t('setup.connected');
    syncEndpointVisibility();
    recordMasterlog({
      category: 'system',
      module: 'Dashboard Endpoint',
      action: 'Update Apps Script Endpoint',
      status: 'success',
      target: 'PF Backend URL',
      details: 'Verified and saved PF Apps Script Web App URL.'
    });
  } catch (err) {
    recordMasterlog({
      category: 'system',
      module: 'Dashboard Endpoint',
      action: 'Apps Script Endpoint Update Failed',
      status: 'error',
      details: err && err.message ? err.message : 'Endpoint validation error.'
    });
    els.setupFeedback.textContent = t('setup.errConnect', { msg: err.message });
  }
}

async function handleLookupSubmit(event) {
  event.preventDefault();
  hideClockSuggestions();
  const clock = els.clockInput.value.trim();
  await performLookup(clock);
}

async function performLookup(clock) {
  if (state.isSearching || state.isSaving) {
    return;
  }

  hideElement(els.lookupError);
  hideElement(els.submitError);

  if (!clock) {
    showLookupError(t('lookup.errEmpty'));
    els.clockInput.focus();
    return;
  }

  const apiUrl = getConfiguredUrl();
  if (!apiUrl) {
    showLookupError(t('lookup.errNoUrl'));
    showElement(els.setupCard);
    els.setupUrlInput.focus();
    return;
  }

  setSearchingState(true);
  hideElement(els.previewSection);
  hideElement(els.successSection);

  try {
    if (state.sheetSyncPromise) {
      await Promise.race([
        state.sheetSyncPromise,
        new Promise((resolve) => setTimeout(resolve, 1500))
      ]);
    }

    const data = await callAppsScript(apiUrl, {
      action: 'lookup',
      clock: clock
    });

    if (!data || data.ok !== true || !data.record) {
      const msg = (data && data.message) || t('lookup.errNotFound');
      recordMasterlog({
        category: 'pf_portal',
        module: 'PF Lookup',
        action: 'PF Clock Lookup Not Found',
        status: 'warning',
        target: clock,
        details: msg,
        meta: { clockNumber: clock }
      });
      showLookupError(msg);
      return;
    }

    state.currentClock = data.record.clock || clock;
    state.currentRecord = data.record;
    state.lastLookupData = data;
    state.alreadySubmitted = Boolean(data.alreadySubmitted);
    if (data.serviceEndDate) {
      state.serviceEndDate = data.serviceEndDate;
    }

    recordMasterlog({
      category: 'pf_portal',
      module: 'PF Lookup',
      action: 'PF Clock Lookup',
      status: 'info',
      target: `${data.record.clock || clock} · ${data.record.name || ''}`.trim(),
      details: `Looked up Clock# ${data.record.clock || clock} (${data.record.name || '--'}, ${data.record.rank || '--'}, Status: ${data.eligibilityStatus || (data.alreadySubmitted ? 'DUPLICATE' : 'ELIGIBLE')}).`,
      meta: { clockNumber: data.record.clock || clock, note: data.eligibilityStatus || '' }
    });

    renderPreview(data);
  } catch (err) {
    recordMasterlog({
      category: 'pf_portal',
      module: 'PF Lookup',
      action: 'PF Lookup Network Error',
      status: 'error',
      target: clock,
      details: (err && err.message) || 'Network error during lookup.',
      meta: { clockNumber: clock }
    });
    showLookupError(t('lookup.errNetwork'));
    console.error('Lookup error:', err);
  } finally {
    setSearchingState(false);
  }
}

function applyPreviewEligibilityUI(eligibility, rec) {
  const isPfMember = Boolean(eligibility && eligibility.isPfMember);
  const canSubmit = Boolean(eligibility && eligibility.canSubmit);

  els.duplicateWarning.classList.remove('status-warning', 'status-info', 'status-error');

  if (isPfMember) {
    if (els.previewTitle) {
      els.previewTitle.textContent = t('preview.titleMember');
    }
    if (els.previewDesc) {
      els.previewDesc.textContent = t('preview.descMember');
    }
    if (els.pfMemberBannerText) {
      const nameText = String((rec && rec.name) || '').trim() || t('preview.employeeFallback');
      els.pfMemberBannerText.replaceChildren();
      els.pfMemberBannerText.appendChild(document.createTextNode(t('preview.pfMemberPrefix')));
      const strongName = document.createElement('strong');
      strongName.textContent = nameText;
      els.pfMemberBannerText.appendChild(strongName);
      els.pfMemberBannerText.appendChild(
        document.createTextNode(t('preview.pfMemberSuffix'))
      );
    }
    showElement(els.pfMemberBanner);
    hideElement(els.duplicateWarning);
    els.previewSection.classList.add('is-pf-member-view');
    hideElement(els.itemEffectiveDate);
    hideElement(els.itemJoiningDate);
    hideElement(els.itemServiceLength);
    hideElement(els.previewActionBar);
    showElement(els.previewAltActions);
    els.confirmSaveBtn.disabled = true;
    return;
  }

  hideElement(els.pfMemberBanner);
  els.previewSection.classList.remove('is-pf-member-view');
  showElement(els.itemEffectiveDate);
  showElement(els.itemJoiningDate);
  showElement(els.itemServiceLength);

  if (!canSubmit) {
    if (els.previewTitle) {
      els.previewTitle.textContent = t('preview.titleSummary');
    }
    if (els.previewDesc) {
      els.previewDesc.textContent = t('preview.descSummary');
    }
    els.duplicateWarning.classList.add(eligibility.bannerClass || 'status-warning');
    els.duplicateWarningText.textContent = eligibility.message || '';
    showElement(els.duplicateWarning);
    hideElement(els.previewActionBar);
    showElement(els.previewAltActions);
    els.confirmSaveBtn.disabled = true;
  } else {
    if (els.previewTitle) {
      els.previewTitle.textContent = t('preview.title');
    }
    if (els.previewDesc) {
      els.previewDesc.textContent = t('preview.desc');
    }
    hideElement(els.duplicateWarning);
    showElement(els.previewActionBar);
    hideElement(els.previewAltActions);
    els.confirmSaveBtn.disabled = false;
  }
}


function renderPreview(data) {
  const rec = data.record;

  els.valClock.textContent = rec.clock || '';
  els.valName.textContent = rec.name || '';
  els.valRank.textContent = rec.rank || '';
  els.valEffectiveDate.textContent = rec.effectiveDate || '';
  els.valJoiningDate.textContent = rec.joiningDate || '';
  els.labelServiceLength.textContent = t('preview.lblServiceTill', {
    date: data.serviceEndDate || state.serviceEndDate
  });
  els.valServiceLength.textContent = rec.serviceLength || '';

  const eligibility = resolveClientEligibility(data, rec);
  state.canSubmit = eligibility.canSubmit;
  applyPreviewEligibilityUI(eligibility, rec);

  hideElement(els.submitError);
  state.portalStage = 'preview';
  document.body.dataset.stage = 'preview';
  showElement(els.previewSection);
  syncMobileBottomNav(window.location.hash || '');
  els.previewSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function resolveClientEligibility(data, rec) {
  const isClientPfMember =
    state.pfActivatedLoaded && state.pfActivatedSet.has(String(rec.clock || '').trim());

  if (data.eligibilityStatus === 'ALREADY_PF_MEMBER' || data.isPfMember || isClientPfMember) {
    const memberName = String((rec && rec.name) || '').trim() || t('preview.employeeFallback');
    return {
      canSubmit: false,
      isPfMember: true,
      bannerClass: 'status-info',
      message: t('elig.alreadyMember', { name: memberName })
    };
  }

  if (data.eligibilityStatus === 'PF_PENDING' || data.isPfPending) {
    const batchText = data.pendingBatchDate ? ` (Batch: ${data.pendingBatchDate})` : '';
    return {
      canSubmit: false,
      isPfMember: false,
      bannerClass: 'status-warning',
      message:
        data.eligibilityMessage ||
        t('elig.pfPending', { batch: batchText }) ||
        `PF Pending — Waiting for HO approval${batchText}.`
    };
  }

  if (data.eligibilityStatus === 'DUPLICATE' || data.alreadySubmitted) {
    const slText = data.existingSl ? ' (SL ' + data.existingSl + ')' : '';
    return {
      canSubmit: false,
      isPfMember: false,
      bannerClass: 'status-warning',
      message: t('elig.duplicate', { clock: rec.clock, sl: slText })
    };
  }

  if (data.eligibilityStatus === 'INACTIVE_GUARD' || data.isInactive) {
    return {
      canSubmit: false,
      isPfMember: false,
      bannerClass: 'status-error',
      message:
        data.eligibilityMessage ||
        t('elig.inactiveGuard') ||
        'PF applications are currently blocked for Inactive guards. Contact branch admin if this status needs review.'
    };
  }

  if (data.eligibilityStatus === 'PORTAL_CLOSED' || data.portalOpen === false) {
    return {
      canSubmit: false,
      isPfMember: false,
      bannerClass: 'status-warning',
      message:
        data.eligibilityMessage ||
        t('elig.portalClosed') ||
        'PF applications are currently closed. Please check back when the next monthly cycle opens.'
    };
  }

  if (data.eligibilityStatus === 'MISSING_JOINING_DATE' || !String(rec.joiningDate || '').trim()) {
    return {
      canSubmit: false,
      isPfMember: false,
      bannerClass: 'status-warning',
      message: t('elig.missingJoining')
    };
  }

  const serviceYearsMatch = String(rec.serviceLength || '').trim().match(/^(\d+)\s*Y/i);
  const serviceYears = serviceYearsMatch ? parseInt(serviceYearsMatch[1], 10) : null;
  if (
    data.eligibilityStatus === 'NOT_ELIGIBLE_SERVICE_LENGTH' ||
    (serviceYears !== null && serviceYears < 1)
  ) {
    return {
      canSubmit: false,
      isPfMember: false,
      bannerClass: 'status-error',
      message: t('elig.notEligibleService', { len: rec.serviceLength })
    };
  }

  if (data.canSubmit === false) {
    return {
      canSubmit: false,
      isPfMember: false,
      bannerClass: 'status-warning',
      message: data.eligibilityMessage || t('elig.disabled')
    };
  }

  return {
    canSubmit: true,
    isPfMember: false,
    bannerClass: 'status-info',
    message: ''
  };
}

async function handleConfirmSave() {
  if (state.isSaving || state.isSearching || !state.canSubmit || !state.currentClock) {
    return;
  }

  const apiUrl = getConfiguredUrl();
  if (!apiUrl) {
    showSubmitError(t('submit.errNoUrl'));
    return;
  }

  setSavingState(true);
  hideElement(els.submitError);

  try {
    const data = await callAppsScript(apiUrl, {
      action: 'submit',
      clock: state.currentClock
    });

    if (!data || data.ok !== true) {
      const message = (data && data.message) || t('submit.errFailed');
      recordMasterlog({
        category: 'pf_portal',
        module: 'PF Inclusion',
        action: 'PF Inclusion Submission Rejected',
        status: 'warning',
        target: state.currentClock,
        details: `${message} (Code: ${(data && data.code) || 'ERROR'})`,
        meta: { clockNumber: state.currentClock, note: (data && data.code) || '' }
      });
      const blockingCodes = [
        'PF_PENDING',
        'DUPLICATE',
        'ALREADY_PF_MEMBER',
        'INACTIVE_GUARD',
        'PORTAL_CLOSED',
        'MISSING_JOINING_DATE',
        'NOT_ELIGIBLE_SERVICE_LENGTH'
      ];
      if (data && blockingCodes.includes(data.code)) {
        state.canSubmit = false;
        applyPreviewEligibilityUI(
          {
            canSubmit: false,
            isPfMember: data.code === 'ALREADY_PF_MEMBER',
            bannerClass:
              data.code === 'ALREADY_PF_MEMBER'
                ? 'status-info'
                : data.code === 'NOT_ELIGIBLE_SERVICE_LENGTH' || data.code === 'INACTIVE_GUARD'
                  ? 'status-error'
                  : 'status-warning',
            message: message
          },
          state.currentRecord || { clock: state.currentClock }
        );
      } else {
        showSubmitError(message);
      }
      return;
    }

    recordMasterlog({
      category: 'pf_portal',
      module: 'PF Inclusion',
      action: 'PF Inclusion Application Submitted',
      status: 'success',
      target: `${state.currentClock} · ${(data.record && data.record.name) || (state.currentRecord && state.currentRecord.name) || ''}`.trim(),
      details: `Submitted PF Inclusion application for Clock# ${state.currentClock} (SL: ${data.sl || '--'}, Ref: ${data.submissionId || '--'}).`,
      meta: { clockNumber: state.currentClock, note: data.submissionId || '' }
    });

    renderSuccess(data);
  } catch (err) {
    recordMasterlog({
      category: 'pf_portal',
      module: 'PF Inclusion',
      action: 'PF Inclusion Submit Failed',
      status: 'error',
      target: state.currentClock,
      details: (err && err.message) || 'Network error submitting PF application.',
      meta: { clockNumber: state.currentClock }
    });
    showSubmitError(t('submit.errNetwork'));
    console.error('Submit error:', err);
  } finally {
    setSavingState(false);
  }
}

function renderSuccess(data) {
  const rec = data.record || state.currentRecord || {};

  els.resSubmissionId.textContent = data.submissionId || '';
  els.resTimestamp.textContent = data.submittedAtDisplay || data.submittedAtIso || '';
  els.resSl.textContent = data.sl ? String(data.sl) : '';
  els.resClock.textContent = rec.clock || state.currentClock || '';
  els.resName.textContent = rec.name || '';

  hideElement(els.previewSection);
  state.portalStage = 'success';
  document.body.dataset.stage = 'success';
  showElement(els.successSection);
  syncMobileBottomNav(window.location.hash || '');
  els.successSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function resetToSearch(options = {}) {
  const { focusInput = true, updateStage = true } = options || {};
  state.currentClock = '';
  state.currentRecord = null;
  state.lastLookupData = null;
  state.canSubmit = false;
  state.alreadySubmitted = false;

  els.clockInput.value = '';
  syncClockClearButton();
  hideClockSuggestions();
  hideElement(els.lookupError);
  hideElement(els.submitError);
  hideElement(els.pfMemberBanner);
  hideElement(els.duplicateWarning);
  els.duplicateWarning.classList.remove('status-info', 'status-error');
  els.duplicateWarning.classList.add('status-warning');
  els.previewSection.classList.remove('is-pf-member-view');
  showElement(els.itemEffectiveDate);
  showElement(els.itemJoiningDate);
  showElement(els.itemServiceLength);
  if (els.previewTitle) {
    els.previewTitle.textContent = t('preview.title');
  }
  if (els.previewDesc) {
    els.previewDesc.textContent = t('preview.desc');
  }
  showElement(els.previewActionBar);
  hideElement(els.previewAltActions);
  hideElement(els.previewSection);
  hideElement(els.successSection);
  els.confirmSaveBtn.disabled = false;
  state.portalStage = 'search';
  const currentHash = String(window.location.hash || '').toLowerCase();
  const isPfRoute = currentHash === '#tools-pf' || currentHash === '#pf';
  if (updateStage && isPfRoute) {
    document.body.dataset.stage = 'search';
  }
  syncMobileBottomNav(window.location.hash || '');
  if (focusInput && isPfRoute && els.clockInput) {
    els.clockInput.focus();
  }
}

/**
 * Sends a CORS-safe POST request to Google Apps Script using text/plain
 * so browsers do not trigger an OPTIONS preflight failure on GitHub Pages.
 */
async function callAppsScript(url, payload) {
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'follow',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8'
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error('HTTP ' + response.status);
  }

  const rawText = await response.text();
  try {
    return JSON.parse(rawText);
  } catch (_) {
    throw new Error('Invalid JSON response from server.');
  }
}

function setSearchingState(active) {
  state.isSearching = active;
  els.searchBtn.disabled = active;
  els.clockInput.disabled = active;
  els.searchBtnLabel.textContent = active ? t('lookup.searchingBtn') : t('lookup.searchBtn');
  if (active) {
    showElement(els.lookupLoading);
  } else {
    hideElement(els.lookupLoading);
  }
}

function setSavingState(active) {
  state.isSaving = active;
  els.confirmSaveBtn.disabled = active || !state.canSubmit;
  els.cancelBtn.disabled = active;
  els.confirmSaveLabel.textContent = active ? t('preview.savingBtn') : t('preview.confirmBtn');
  if (active) {
    showElement(els.confirmSaveSpinner);
  } else {
    hideElement(els.confirmSaveSpinner);
  }
}

function showLookupError(message) {
  els.lookupErrorText.textContent = message;
  showElement(els.lookupError);
}

function showSubmitError(message) {
  els.submitErrorText.textContent = message;
  showElement(els.submitError);
}

function showElement(el) {
  if (el) el.classList.remove('hidden');
}

function hideElement(el) {
  if (el) el.classList.add('hidden');
}

function isValidAppsScriptUrl(url) {
  return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/i.test(url);
}

function getLocalEndOfMonthLabel() {
  const now = new Date();
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dd = String(lastDay.getDate()).padStart(2, '0');
  const mmm = months[lastDay.getMonth()];
  const yyyy = lastDay.getFullYear();
  return dd + '-' + mmm + '-' + yyyy;
}

const DEFAULT_APK_DOWNLOAD_URL = '/api/download-app';
const APP_UPDATE_DISMISS_KEY = 'g4s_app_update_dismissed_code';
const ANDROID_WEB_VISIT_COUNT_KEY = 'g4s_android_web_visit_count_v1';

const appEnvState = {
  isApp: false,
  versionName: '',
  versionCode: 0,
  checking: false,
  updateAvailable: false,
  latestVersionName: '',
  latestVersionCode: 0,
  apkUrl: DEFAULT_APK_DOWNLOAD_URL,
  releaseNotes: '',
  checkedOnce: false,
  lastOutcome: ''
};

function parseUpdateChangelogLines(rawNotes, installedLabel, includeAll) {
  const cleaned = String(rawNotes || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => {
      const low = line.toLowerCase();
      if (low.startsWith('android webview apk for ')) return false;
      if (low.startsWith('version:')) return false;
      if (low.startsWith('signing mode:')) return false;
      if (low.startsWith('if android shows')) return false;
      if (low.includes('github.com')) return false;
      if (/^#{1,6}\s*$/.test(line)) return false;
      return true;
    })
    .map((line) => line.replace(/^#{1,6}\s+/, '').replace(/^[-*•]\s+/, '').trim())
    .filter(Boolean);

  if (cleaned.length > 0) {
    if (includeAll) return cleaned;
    const trimmed = cleaned.slice(0, 7);
    if (cleaned.length > 7) {
      trimmed.push(t('update.moreLine'));
    }
    return trimmed;
  }

  return String(t(includeAll ? 'update.noChangelog' : 'update.subVer', { cur: installedLabel }))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function renderUpdateDialogNotes(lines, errorMessage) {
  if (!els.appUpdateBannerNotes) return;
  els.appUpdateBannerNotes.textContent = '';
  const list = Array.isArray(lines) ? lines : [];
  list.forEach((text, idx) => {
    const p = document.createElement('p');
    p.className = 'app-update-note-line';
    if (idx === 0) p.id = 'app-update-banner-sub';
    p.textContent = text;
    els.appUpdateBannerNotes.appendChild(p);
  });
  if (errorMessage) {
    const err = document.createElement('p');
    err.className = 'app-update-note-line is-error';
    err.textContent = errorMessage;
    els.appUpdateBannerNotes.appendChild(err);
  }
}

function detectAndroidAppContext() {
  try {
    if (
      window.AndroidAppBridge &&
      typeof window.AndroidAppBridge.getAppInfoJson === 'function'
    ) {
      const parsed = JSON.parse(window.AndroidAppBridge.getAppInfoJson());
      if (parsed && parsed.isApp) {
        return {
          isApp: true,
          versionName: String(parsed.versionName || '1.0.2'),
          versionCode: Number(parsed.versionCode) || 3
        };
      }
    }
  } catch (_) {
    // Fall through to UA / legacy bridge checks
  }

  const uaMatch = String(navigator.userAgent || '').match(
    /G4SCumillaApp\/([0-9.]+)\s*\(Build\/([0-9]+)\)/i
  );
  if (uaMatch) {
    return {
      isApp: true,
      versionName: uaMatch[1],
      versionCode: Number(uaMatch[2]) || 3
    };
  }

  if (typeof window.AndroidBlobBridge !== 'undefined') {
    return {
      isApp: true,
      versionName: '1.0.1',
      versionCode: 2
    };
  }

  return {
    isApp: false,
    versionName: '',
    versionCode: 0
  };
}

function detectAndroidDevice() {
  if (appEnvState.isApp || detectAndroidAppContext().isApp) {
    return true;
  }
  const ua = String(navigator.userAgent || '');
  return /android/i.test(ua) && !/windows|macintosh|cros|iphone|ipad|ipod/i.test(ua);
}

function openExternalAppUrl(url) {
  const targetUrl = String(url || DEFAULT_APK_DOWNLOAD_URL).trim();
  try {
    if (
      window.AndroidAppBridge &&
      typeof window.AndroidAppBridge.openExternalUrl === 'function'
    ) {
      window.AndroidAppBridge.openExternalUrl(targetUrl);
      return;
    }
  } catch (_) {
    // Fall back to standard navigation
  }
  window.location.href = targetUrl;
}

function setToolsAppAvatarState(mode) {
  if (els.toolsAppCardAvatar) {
    els.toolsAppCardAvatar.classList.remove('is-update', 'is-uptodate');
    if (mode === 'update') els.toolsAppCardAvatar.classList.add('is-update');
    if (mode === 'ok') els.toolsAppCardAvatar.classList.add('is-uptodate');
  }
  if (els.toolsAppAvatarBadge) {
    els.toolsAppAvatarBadge.className =
      'tools-avatar-badge ' +
      (mode === 'update'
        ? 'tools-avatar-badge-update'
        : mode === 'ok'
          ? 'tools-avatar-badge-ok'
          : 'tools-avatar-badge-app');

    const badgeSvg =
      mode === 'update'
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>'
        : mode === 'ok'
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8"><path d="M20 6 9 17l-5-5"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>';
    els.toolsAppAvatarBadge.innerHTML = badgeSvg;
  }

  const showUpdateDots = mode === 'update';
  if (els.bottomNavToolsDot) {
    els.bottomNavToolsDot.classList.toggle('hidden', !showUpdateDots);
  }
}

function setToolsAppFlag(text, variant, show = true) {
  if (!els.toolsAppCardFlag) return;
  els.toolsAppCardFlag.textContent = text;
  els.toolsAppCardFlag.className =
    'menu-flag menu-flag-' + variant + (show ? '' : ' hidden');
}

function renderAndroidAppUpdateUI() {
  if (!appEnvState.isApp) {
    hideElement(els.appUpdateBanner);
    document.body.classList.remove('app-update-modal-open');
    setToolsAppAvatarState('app');
    setToolsAppFlag(t('tools.app.flag'), 'app', false);
    return;
  }

  const installedLabel = appEnvState.versionName
    ? 'v' + appEnvState.versionName
    : t('tools.app.installed');

  if (els.toolsDownloadAppLink) {
    els.toolsDownloadAppLink.removeAttribute('download');
  }

  if (appEnvState.checking) {
    setToolsAppAvatarState('app');
    setToolsAppFlag(t('tools.app.flagChecking'), 'app');
    if (els.toolsAppCardTitle) els.toolsAppCardTitle.textContent = t('tools.app.titleUpdates');
    if (els.toolsAppCardSub) {
      els.toolsAppCardSub.textContent = t('tools.app.subChecking', { cur: installedLabel });
    }
    if (els.toolsAppCardBtn) {
      els.toolsAppCardBtn.classList.remove('btn-primary');
      els.toolsAppCardBtn.classList.add('btn-mint-outline');
    }
    if (els.toolsAppCardBtnLabel) els.toolsAppCardBtnLabel.textContent = t('tools.app.btnChecking');
    if (els.infoDownloadAppLabel) {
      els.infoDownloadAppLabel.textContent = t('tools.app.infoChecking');
    }
    return;
  }

  if (appEnvState.updateAvailable && appEnvState.latestVersionName) {
    const nextLabel = 'v' + appEnvState.latestVersionName;
    setToolsAppAvatarState('update');
    setToolsAppFlag(t('tools.app.flagReady'), 'update');

    if (els.toolsDownloadAppLink) {
      els.toolsDownloadAppLink.href = appEnvState.apkUrl || DEFAULT_APK_DOWNLOAD_URL;
    }
    if (els.toolsAppCardTitle) {
      els.toolsAppCardTitle.textContent = t('tools.app.titleUpdateVer', { ver: nextLabel });
    }
    if (els.toolsAppCardSub) {
      els.toolsAppCardSub.textContent = t('tools.app.subUpdateVer', {
        ver: nextLabel,
        cur: installedLabel
      });
    }
    if (els.toolsAppCardBtn) {
      els.toolsAppCardBtn.classList.remove('btn-mint-outline');
      els.toolsAppCardBtn.classList.add('btn-primary');
    }
    if (els.toolsAppCardBtnLabel) {
      els.toolsAppCardBtnLabel.textContent = t('tools.app.btnUpdateVer', { ver: nextLabel });
    }

    if (els.infoDownloadAppBtn) {
      els.infoDownloadAppBtn.href = appEnvState.apkUrl || DEFAULT_APK_DOWNLOAD_URL;
    }
    if (els.infoDownloadAppLabel) {
      els.infoDownloadAppLabel.textContent = t('tools.app.titleUpdateVer', { ver: nextLabel });
    }

    let dismissedCode = 0;
    try {
      dismissedCode = Number(localStorage.getItem(APP_UPDATE_DISMISS_KEY) || '0');
    } catch (_) {
      dismissedCode = 0;
    }

    if (els.appUpdateBanner && dismissedCode !== appEnvState.latestVersionCode) {
      if (els.appUpdateBannerTitle) {
        els.appUpdateBannerTitle.textContent = t('update.title');
      }
      if (els.appUpdateBannerVersion) {
        els.appUpdateBannerVersion.textContent = t('update.versionLabel', {
          ver: appEnvState.latestVersionName
        });
      }
      if (els.appUpdateBannerReady) {
        els.appUpdateBannerReady.textContent = t('update.ready');
      }
      renderUpdateDialogNotes(
        parseUpdateChangelogLines(appEnvState.releaseNotes, installedLabel, false),
        ''
      );
      if (els.appUpdateBannerChangelog) {
        els.appUpdateBannerChangelog.textContent = t('update.fullChangelog');
      }
      if (els.appUpdateBannerBtn) {
        els.appUpdateBannerBtn.href = appEnvState.apkUrl || DEFAULT_APK_DOWNLOAD_URL;
        const btnSpan = els.appUpdateBannerBtn.querySelector('span');
        if (btnSpan && !els.appUpdateBannerBtn.classList.contains('is-disabled')) {
          btnSpan.textContent = t('update.btn');
        }
      }
      showElement(els.appUpdateBanner);
      document.body.classList.add('app-update-modal-open');
    } else {
      document.body.classList.remove('app-update-modal-open');
    }
    return;
  }

  hideElement(els.appUpdateBanner);
  document.body.classList.remove('app-update-modal-open');
  setToolsAppAvatarState('ok');
  setToolsAppFlag(t('tools.app.flagOk'), 'ok');

  const errCurLabel = 'v' + (appEnvState.versionName || '1.0');
  let statusMessage = t('tools.app.subUpToDate', { cur: installedLabel });
  if (appEnvState.lastOutcome === 'upToDateManual') {
    statusMessage = t('tools.app.subUpToDateManual', { cur: installedLabel });
  } else if (appEnvState.lastOutcome === 'errCheck') {
    statusMessage = t('tools.app.subErrCheck', { cur: errCurLabel });
  } else if (appEnvState.lastOutcome === 'errNet') {
    statusMessage = t('tools.app.subErrNet', { cur: errCurLabel });
  }

  if (els.toolsAppCardTitle) els.toolsAppCardTitle.textContent = t('tools.app.titleUpdates');
  if (els.toolsAppCardSub) {
    els.toolsAppCardSub.textContent = statusMessage;
  }
  if (els.toolsAppCardBtn) {
    els.toolsAppCardBtn.classList.remove('btn-primary');
    els.toolsAppCardBtn.classList.add('btn-mint-outline');
  }
  if (els.toolsAppCardBtnLabel) {
    els.toolsAppCardBtnLabel.textContent = t('tools.app.btnCheck');
  }
  if (els.infoDownloadAppLabel) {
    els.infoDownloadAppLabel.textContent = t('tools.app.infoCheckVer', { cur: installedLabel });
  }
}

async function checkForAppUpdate(options) {
  if (!appEnvState.isApp || appEnvState.checking) return;
  const manual = Boolean(options && options.manual);

  appEnvState.checking = true;
  renderAndroidAppUpdateUI();

  try {
    let data = null;
    try {
      const resp = await fetch('/api/app-version?_=' + Date.now(), {
        method: 'GET',
        cache: 'no-store'
      });
      if (resp.ok) {
        const parsed = await resp.json().catch(() => null);
        if (parsed && parsed.ok && Number(parsed.latestVersionCode) > 0) {
          data = parsed;
        }
      }
    } catch (_) {
      data = null;
    }

    if (data && data.ok && Number(data.latestVersionCode) > 0) {
      const latestCode = Number(data.latestVersionCode);
      const latestName = String(data.latestVersionName || '').trim();
      appEnvState.latestVersionCode = latestCode;
      appEnvState.latestVersionName = latestName;
      appEnvState.apkUrl = DEFAULT_APK_DOWNLOAD_URL;
      appEnvState.releaseNotes = String(data.releaseNotes || '');
      appEnvState.checkedOnce = true;

      if (latestCode > appEnvState.versionCode) {
        appEnvState.updateAvailable = true;
        appEnvState.lastOutcome = '';
      } else {
        appEnvState.updateAvailable = false;
        appEnvState.lastOutcome = manual ? 'upToDateManual' : 'upToDateAuto';
      }
    } else {
      appEnvState.checkedOnce = true;
      appEnvState.lastOutcome = 'errCheck';
    }
  } catch (_) {
    appEnvState.checkedOnce = true;
    appEnvState.lastOutcome = 'errNet';
  } finally {
    appEnvState.checking = false;
    renderAndroidAppUpdateUI();
    if (typeof flushDeferredApkUpdateNotifications === 'function') {
      flushDeferredApkUpdateNotifications();
    }
  }
}

function resolveDownloadUrl(rawUrl) {
  const candidate = String(rawUrl || DEFAULT_APK_DOWNLOAD_URL).trim();
  try {
    return new URL(candidate, window.location.origin).toString();
  } catch (_) {
    return DEFAULT_APK_DOWNLOAD_URL;
  }
}

function triggerApkUpdateDownload(url) {
  const targetUrl = resolveDownloadUrl(url);
  try {
    if (
      window.AndroidAppBridge &&
      typeof window.AndroidAppBridge.installApkUpdate === 'function'
    ) {
      window.AndroidAppBridge.installApkUpdate(targetUrl);
      return;
    }
  } catch (_) {
    // Fall back to external browser download for older APK versions
  }
  openExternalAppUrl(targetUrl);
}

function initAndroidAppEnvironment() {
  const ctx = detectAndroidAppContext();
  appEnvState.isApp = ctx.isApp;
  appEnvState.versionName = ctx.versionName;
  appEnvState.versionCode = ctx.versionCode;
  const isAndroid = ctx.isApp || detectAndroidDevice();
  document.body.dataset.runtime = ctx.isApp ? 'android-app' : 'web';
  document.body.dataset.platform = isAndroid ? 'android' : 'other';

  if (els.toolsAppDownloadSection) {
    els.toolsAppDownloadSection.classList.toggle('hidden', !isAndroid);
  }
  applyToolsMenuFilter();
  if (els.infoDownloadAppBtn) {
    els.infoDownloadAppBtn.classList.toggle('hidden', !isAndroid);
  }

  if (!ctx.isApp) {
    hideElement(els.appUpdateBanner);
    document.body.classList.remove('app-update-modal-open');
    if (els.androidWebInstallBanner) {
      let shouldShowGate = false;
      if (isAndroid) {
        if (typeof window.__g4sShowInstallGateForVisit === 'boolean') {
          shouldShowGate = window.__g4sShowInstallGateForVisit;
        } else {
          try {
            const prevCount =
              parseInt(localStorage.getItem(ANDROID_WEB_VISIT_COUNT_KEY) || '0', 10) || 0;
            const nextCount = prevCount + 1;
            localStorage.setItem(ANDROID_WEB_VISIT_COUNT_KEY, String(nextCount));
            shouldShowGate = nextCount % 2 === 1;
          } catch (_) {
            shouldShowGate = false;
          }
          window.__g4sShowInstallGateForVisit = shouldShowGate;
        }
      }
      if (isAndroid && shouldShowGate) {
        document.body.classList.add('android-web-install-gate-active');
        showElement(els.androidWebInstallBanner);
      } else {
        document.body.classList.remove('android-web-install-gate-active');
        hideElement(els.androidWebInstallBanner);
      }
      const continueToWeb = () => {
        window.__g4sShowInstallGateForVisit = false;
        document.body.classList.remove('android-web-install-gate-active');
        hideElement(els.androidWebInstallBanner);
        window.scrollTo({ top: 0 });
        try {
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } catch (_) {
          window.dispatchEvent(new Event('hashchange'));
        }
      };
      if (els.androidWebInstallLaterBtn) {
        els.androidWebInstallLaterBtn.addEventListener('click', continueToWeb);
      }
    }
    return;
  }

  document.body.classList.remove('android-web-install-gate-active');
  hideElement(els.androidWebInstallBanner);

  window.__onAndroidUpdateStatus = (payload) => {
    const status = String(payload?.status || '');
    const msg = String(payload?.message || '');
    if (els.appUpdateBannerBtn) {
      const span = els.appUpdateBannerBtn.querySelector('span');
      if (status === 'downloading') {
        els.appUpdateBannerBtn.classList.add('is-disabled');
        if (span) span.textContent = t('update.downloading');
      } else {
        els.appUpdateBannerBtn.classList.remove('is-disabled');
        if (span) span.textContent = t('update.btn');
      }
    }
    if (status === 'error' && msg) {
      const installedLabel = 'v' + (appEnvState.versionName || '1.0');
      renderUpdateDialogNotes(
        parseUpdateChangelogLines(appEnvState.releaseNotes, installedLabel),
        msg
      );
    }
  };

  const handleUpdateActionClick = (event) => {
    if (!appEnvState.isApp) return;
    if (appEnvState.updateAvailable) {
      event.preventDefault();
      triggerApkUpdateDownload(appEnvState.apkUrl || DEFAULT_APK_DOWNLOAD_URL);
      return;
    }
    event.preventDefault();
    checkForAppUpdate({ manual: true });
  };

  if (els.toolsDownloadAppLink) {
    els.toolsDownloadAppLink.addEventListener('click', handleUpdateActionClick);
  }
  if (els.infoDownloadAppBtn) {
    els.infoDownloadAppBtn.addEventListener('click', handleUpdateActionClick);
  }
  if (els.appUpdateBannerBtn) {
    els.appUpdateBannerBtn.addEventListener('click', (event) => {
      if (!appEnvState.isApp) return;
      event.preventDefault();
      triggerApkUpdateDownload(appEnvState.apkUrl || DEFAULT_APK_DOWNLOAD_URL);
    });
  }
  if (els.appUpdateDismissBtn) {
    els.appUpdateDismissBtn.addEventListener('click', () => {
      try {
        if (appEnvState.latestVersionCode > 0) {
          localStorage.setItem(
            APP_UPDATE_DISMISS_KEY,
            String(appEnvState.latestVersionCode)
          );
        }
      } catch (_) {
        // Ignore storage errors
      }
      hideElement(els.appUpdateBanner);
      hideElement(els.appChangelogModal);
      document.body.classList.remove('app-update-modal-open');
    });
  }
  if (els.appUpdateBannerChangelog && els.appChangelogModal) {
    els.appUpdateBannerChangelog.addEventListener('click', () => {
      if (els.appChangelogModalVersion) {
        els.appChangelogModalVersion.textContent = t('update.versionLabel', {
          ver: appEnvState.latestVersionName || 'Latest'
        });
      }
      if (els.appChangelogModalNotes) {
        els.appChangelogModalNotes.textContent = '';
        const installedLabel = 'v' + (appEnvState.versionName || '1.0');
        const allLines = parseUpdateChangelogLines(
          appEnvState.releaseNotes,
          installedLabel,
          true
        );
        allLines.forEach((line) => {
          const p = document.createElement('p');
          p.className = 'app-update-note-line';
          p.textContent = line;
          els.appChangelogModalNotes.appendChild(p);
        });
      }
      showElement(els.appChangelogModal);
    });
  }
  if (els.appChangelogCloseBtn && els.appChangelogModal) {
    els.appChangelogCloseBtn.addEventListener('click', () => {
      hideElement(els.appChangelogModal);
    });
  }
  if (els.appChangelogModal) {
    els.appChangelogModal.addEventListener('click', (event) => {
      if (event.target === els.appChangelogModal) {
        hideElement(els.appChangelogModal);
      }
    });
  }

  renderAndroidAppUpdateUI();
  checkForAppUpdate({ manual: false });
  initAndroidBiometricControl();
}

let androidBiometricStatusState = null;

function readAndroidBiometricStatus() {
  try {
    if (
      window.AndroidAppBridge &&
      typeof window.AndroidAppBridge.getBiometricStatusJson === 'function'
    ) {
      const parsed = JSON.parse(window.AndroidAppBridge.getBiometricStatusJson());
      if (parsed && typeof parsed === 'object') {
        androidBiometricStatusState = parsed;
        return parsed;
      }
    }
  } catch (_) {
    // Ignore bridge read failures
  }
  return androidBiometricStatusState;
}

function formatFingerprintTimeoutLabel(timeoutMs) {
  const num = Number(timeoutMs);
  if (num === 0) return 'Every Open';
  if (num === -1) return 'Never';
  if (num === 21600000) return '6 Hours';
  if (num === 43200000) return '12 Hours';
  if (num === 172800000) return '48 Hours';
  return '24 Hours';
}

function openFingerprintModModal() {
  const modal = document.getElementById('fingerprint-mod-modal');
  if (!modal) return;
  if (modal.parentNode !== document.body) {
    document.body.appendChild(modal);
  }
  renderProfileBiometricControl(readAndroidBiometricStatus());
  modal.classList.remove('hidden');
}

function closeFingerprintModModal() {
  const modal = document.getElementById('fingerprint-mod-modal');
  if (modal) {
    modal.classList.add('hidden');
  }
}

function renderProfileBiometricControl(nextStatus) {
  if (nextStatus && typeof nextStatus === 'object') {
    androidBiometricStatusState = nextStatus;
  }
  const btn = document.getElementById('tools-profile-biometric-btn');
  const label = document.getElementById('tools-profile-biometric-label');
  const menuCard = document.getElementById('tools-fingerprint-menu-card');
  const menuSub = document.getElementById('tools-fp-menu-sub');
  const menuBadge = document.getElementById('tools-fp-menu-badge');

  const isRunningInApp = appEnvState.isApp || detectAndroidAppContext().isApp;
  const anyLoggedIn = isOfficerLoggedIn() || isAttendanceAdminLoggedIn();
  const status = nextStatus || readAndroidBiometricStatus();
  const showControls = Boolean(isRunningInApp && anyLoggedIn && status && status.available);

  if (btn) {
    btn.classList.toggle('hidden', !showControls);
  }
  if (menuCard) {
    menuCard.classList.toggle('hidden', !showControls);
  }
  if (!showControls) {
    closeFingerprintModModal();
    return;
  }

  const enabled = Boolean(status.enabled);
  const enrolled = Boolean(status.enrolled);
  const rawTimeout = Number(status.lockTimeoutMs);
  const validTimeouts = [-1, 0, 21600000, 43200000, 86400000, 172800000];
  const timeoutMs = validTimeouts.includes(rawTimeout) ? rawTimeout : 86400000;
  const allowCred = status.allowDeviceCredential !== false;
  const timeoutLabel = formatFingerprintTimeoutLabel(timeoutMs);

  if (btn) {
    btn.classList.toggle('is-open', enabled);
    btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    btn.title = enabled
      ? 'Fingerprint Lock is enabled — tap to modify settings'
      : enrolled
        ? 'Tap to open Fingerprint Settings'
        : 'No fingerprint saved on this phone yet — tap to set up';
  }
  if (label) {
    if (enabled) {
      label.textContent = 'Fingerprint: On';
    } else if (enrolled) {
      label.textContent = 'Fingerprint Settings';
    } else {
      label.textContent = 'Add Fingerprint';
    }
  }

  if (menuSub) {
    if (enabled) {
      if (timeoutMs === 0) {
        menuSub.textContent = 'Active · Every App Open';
      } else if (timeoutMs === -1) {
        menuSub.textContent = 'Enabled · Auto-prompt off (Never)';
      } else {
        menuSub.textContent = `Active · Every ${timeoutLabel}`;
      }
    } else if (enrolled) {
      menuSub.textContent = 'Optional app lock · Tap to turn on or modify';
    } else {
      menuSub.textContent = 'No phone fingerprint saved · Tap to add in Settings';
    }
  }
  if (menuBadge) {
    menuBadge.classList.remove('is-on', 'is-warn');
    if (enabled) {
      menuBadge.textContent = 'On';
      menuBadge.classList.add('is-on');
    } else if (!enrolled) {
      menuBadge.textContent = 'Setup';
      menuBadge.classList.add('is-warn');
    } else {
      menuBadge.textContent = 'Off';
    }
  }

  // Update Fingerprint Modification Modal contents
  const statusBox = document.getElementById('fp-mod-status-box');
  const statusHeading = document.getElementById('fp-mod-status-heading');
  const statusBadge = document.getElementById('fp-mod-status-badge');
  const statusNote = document.getElementById('fp-mod-status-note');
  const toggleBtn = document.getElementById('fp-mod-toggle-lock-btn');
  const toggleLabel = document.getElementById('fp-mod-toggle-lock-label');
  const lockNowBtn = document.getElementById('fp-mod-lock-now-btn');
  const timeoutVal = document.getElementById('fp-mod-timeout-current');
  const credToggle = document.getElementById('fp-mod-credential-toggle');
  const credPill = document.getElementById('fp-mod-credential-pill');

  if (statusBox) {
    statusBox.classList.toggle('is-on', enabled);
  }
  if (statusHeading) {
    statusHeading.textContent = enabled
      ? 'Fingerprint Lock is On'
      : enrolled
        ? 'Fingerprint Lock is Off'
        : 'No Phone Fingerprint Found';
  }
  if (statusBadge) {
    statusBadge.classList.toggle('is-on', enabled);
    statusBadge.textContent = enabled ? 'On' : enrolled ? 'Off' : 'Not Set';
  }
  if (statusNote) {
    if (enabled) {
      if (timeoutMs === 0) {
        statusNote.textContent = 'Asks for your fingerprint every time you open G4S Cumilla.';
      } else if (timeoutMs === -1) {
        statusNote.textContent = 'Automatic fingerprint prompt is turned off; lock anytime with Lock App Now.';
      } else {
        statusNote.textContent = `G4S Cumilla checks your fingerprint once every ${timeoutLabel}.`;
      }
    } else if (enrolled) {
      statusNote.textContent =
        'Enable optional fingerprint lock so only you can open G4S Cumilla on this device.';
    } else {
      statusNote.textContent =
        'Add a fingerprint in your phone Security Settings first, then turn on app lock.';
    }
  }
  if (toggleBtn && toggleLabel) {
    toggleBtn.classList.toggle('is-danger', enabled);
    if (enabled) {
      toggleLabel.textContent = 'Turn Off Fingerprint Lock';
    } else if (enrolled) {
      toggleLabel.textContent = 'Enable Fingerprint Lock';
    } else {
      toggleLabel.textContent = 'Set Fingerprint in Settings';
    }
  }
  if (lockNowBtn) {
    lockNowBtn.classList.toggle('hidden', !enabled);
  }
  if (timeoutVal) {
    timeoutVal.textContent = timeoutLabel;
  }
  document.querySelectorAll('[data-fp-timeout]').forEach((tBtn) => {
    const btnVal = Number(tBtn.getAttribute('data-fp-timeout'));
    tBtn.classList.toggle('is-active', btnVal === timeoutMs);
  });
  if (credToggle && credPill) {
    credToggle.setAttribute('aria-pressed', allowCred ? 'true' : 'false');
    credPill.textContent = allowCred ? 'On' : 'Off';
    credPill.classList.toggle('is-on', allowCred);
  }
}

function initAndroidBiometricControl() {
  window.__onAndroidBiometricStatus = (payload) => {
    renderProfileBiometricControl(payload);
  };

  const openButtons = [
    document.getElementById('tools-profile-biometric-btn'),
    document.getElementById('tools-fingerprint-menu-card')
  ];
  openButtons.forEach((btn) => {
    if (btn && btn.dataset.bioWired !== '1') {
      btn.dataset.bioWired = '1';
      btn.addEventListener('click', () => {
        openFingerprintModModal();
      });
    }
  });

  const modal = document.getElementById('fingerprint-mod-modal');
  const closeBtn = document.getElementById('fp-mod-close-btn');
  const toggleLockBtn = document.getElementById('fp-mod-toggle-lock-btn');
  const lockNowBtn = document.getElementById('fp-mod-lock-now-btn');
  const credToggleBtn = document.getElementById('fp-mod-credential-toggle');
  const deviceSettingsBtn = document.getElementById('fp-mod-device-settings-btn');

  if (closeBtn && closeBtn.dataset.bioWired !== '1') {
    closeBtn.dataset.bioWired = '1';
    closeBtn.addEventListener('click', closeFingerprintModModal);
  }
  if (modal && modal.dataset.bioWired !== '1') {
    modal.dataset.bioWired = '1';
    modal.addEventListener('click', (event) => {
      if (event.target === modal) {
        closeFingerprintModModal();
      }
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !modal.classList.contains('hidden')) {
        closeFingerprintModModal();
      }
    });
  }

  if (toggleLockBtn && toggleLockBtn.dataset.bioWired !== '1') {
    toggleLockBtn.dataset.bioWired = '1';
    toggleLockBtn.addEventListener('click', () => {
      const bridge = window.AndroidAppBridge;
      if (!bridge) return;
      const status = readAndroidBiometricStatus();
      if (status && status.enabled && typeof bridge.disableBiometricLock === 'function') {
        bridge.disableBiometricLock();
      } else if (typeof bridge.enableBiometricLock === 'function') {
        bridge.enableBiometricLock();
      } else if (typeof bridge.openBiometricEnrollSettings === 'function') {
        bridge.openBiometricEnrollSettings();
      }
    });
  }

  if (lockNowBtn && lockNowBtn.dataset.bioWired !== '1') {
    lockNowBtn.dataset.bioWired = '1';
    lockNowBtn.addEventListener('click', () => {
      const bridge = window.AndroidAppBridge;
      closeFingerprintModModal();
      if (bridge && typeof bridge.lockAppNow === 'function') {
        bridge.lockAppNow();
      }
    });
  }

  document.querySelectorAll('[data-fp-timeout]').forEach((tBtn) => {
    if (tBtn.dataset.bioWired === '1') return;
    tBtn.dataset.bioWired = '1';
    tBtn.addEventListener('click', () => {
      const bridge = window.AndroidAppBridge;
      const ms = Number(tBtn.getAttribute('data-fp-timeout'));
      if (bridge && typeof bridge.setBiometricLockTimeoutMs === 'function') {
        bridge.setBiometricLockTimeoutMs(ms);
      }
      renderProfileBiometricControl({
        ...(readAndroidBiometricStatus() || {}),
        lockTimeoutMs: ms
      });
    });
  });

  if (credToggleBtn && credToggleBtn.dataset.bioWired !== '1') {
    credToggleBtn.dataset.bioWired = '1';
    credToggleBtn.addEventListener('click', () => {
      const bridge = window.AndroidAppBridge;
      const status = readAndroidBiometricStatus() || {};
      const nextAllow = status.allowDeviceCredential === false;
      if (bridge && typeof bridge.setBiometricAllowCredential === 'function') {
        bridge.setBiometricAllowCredential(nextAllow);
      }
      renderProfileBiometricControl({
        ...status,
        allowDeviceCredential: nextAllow
      });
    });
  }

  if (deviceSettingsBtn && deviceSettingsBtn.dataset.bioWired !== '1') {
    deviceSettingsBtn.dataset.bioWired = '1';
    deviceSettingsBtn.addEventListener('click', () => {
      const bridge = window.AndroidAppBridge;
      if (bridge && typeof bridge.openDeviceSecuritySettings === 'function') {
        bridge.openDeviceSecuritySettings();
      } else if (bridge && typeof bridge.openBiometricEnrollSettings === 'function') {
        bridge.openBiometricEnrollSettings();
      } else {
        const noteEl = document.getElementById('fp-mod-status-note');
        if (noteEl) {
          noteEl.textContent =
            'Open Android Settings > Security > Fingerprint on your phone (or install the latest APK update).';
        }
      }
    });
  }

  renderProfileBiometricControl();
}

const STORAGE_NOTIF_LAST_SEEN_KEY = 'g4s_notif_last_seen_ms_v1';
const STORAGE_NOTIF_DISMISSED_ID_KEY = 'g4s_notif_dismissed_id_v1';
const STORAGE_NOTIF_DISMISSED_IDS_KEY = 'g4s_notif_dismissed_ids_v1';
const MAX_DISMISSED_NOTIF_IDS = 30;
let notifUnsubscribe = null;
let currentPushNotif = null;
let pendingNotificationTapPayload = null;
let androidNotifPermAsked = false;
let deferredApkNotifItems = null;

function readNotifLastSeenMs() {
  try {
    return Number(localStorage.getItem(STORAGE_NOTIF_LAST_SEEN_KEY) || '0') || 0;
  } catch (_) {
    return 0;
  }
}

function readDismissedNotifIds() {
  const ids = new Set();
  try {
    const legacy = String(localStorage.getItem(STORAGE_NOTIF_DISMISSED_ID_KEY) || '').trim();
    if (legacy) ids.add(legacy);
    const rawList = localStorage.getItem(STORAGE_NOTIF_DISMISSED_IDS_KEY);
    if (rawList) {
      const parsed = JSON.parse(rawList);
      if (Array.isArray(parsed)) {
        parsed.forEach((id) => {
          const clean = String(id || '').trim();
          if (clean) ids.add(clean);
        });
      }
    }
  } catch (_) {
    // Ignore storage errors
  }
  return ids;
}

function markNotifIdDismissed(notifId) {
  const clean = String(notifId || '').trim();
  if (!clean) return;
  try {
    localStorage.setItem(STORAGE_NOTIF_DISMISSED_ID_KEY, clean);
    const existing = Array.from(readDismissedNotifIds()).filter((id) => id !== clean);
    existing.push(clean);
    const trimmed = existing.slice(-MAX_DISMISSED_NOTIF_IDS);
    localStorage.setItem(STORAGE_NOTIF_DISMISSED_IDS_KEY, JSON.stringify(trimmed));
  } catch (_) {
    // Ignore storage errors
  }
}

function saveNotifLastSeenMs(ms, notifId) {
  const safeMs = Number(ms) || 0;
  const cleanId = String(notifId || '').trim();
  if (safeMs <= 0) return;
  try {
    const prev = readNotifLastSeenMs();
    if (safeMs > prev) {
      localStorage.setItem(STORAGE_NOTIF_LAST_SEEN_KEY, String(safeMs));
    }
  } catch (_) {
    // Ignore storage errors
  }
  if (cleanId) {
    markNotifIdDismissed(cleanId);
  }
  try {
    if (
      cleanId &&
      window.AndroidAppBridge &&
      typeof window.AndroidAppBridge.markNotificationSeenWithId === 'function'
    ) {
      window.AndroidAppBridge.markNotificationSeenWithId(safeMs, cleanId);
    } else if (
      window.AndroidAppBridge &&
      typeof window.AndroidAppBridge.markNotificationSeen === 'function'
    ) {
      window.AndroidAppBridge.markNotificationSeen(safeMs);
    }
  } catch (_) {
    // Ignore bridge errors
  }
}

function extractVersionFromNotificationText(text) {
  const raw = String(text || '');
  const match = raw.match(/(?:\bv(?:ersion)?\.?\s*)(\d+(?:\.\d+)+)\b/i);
  return match ? match[1] : '';
}

function compareDottedVersions(a, b) {
  const pa = String(a || '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function isApkUpdateNotification(notif) {
  return Boolean(notif && (notif.category === 'apk_update' || notif.actionType === 'apk_update'));
}

function getApkUpdateSuppressionReason(notif) {
  if (!isApkUpdateNotification(notif)) return 'allow';
  if (!appEnvState.isApp) return 'suppress';

  const mentionedVer = extractVersionFromNotificationText(
    `${notif.title || ''} ${notif.message || ''}`
  );
  if (
    mentionedVer &&
    appEnvState.versionName &&
    compareDottedVersions(appEnvState.versionName, mentionedVer) >= 0
  ) {
    return 'suppress';
  }

  if (!appEnvState.checkedOnce) return 'defer';
  if (!appEnvState.updateAvailable) return 'suppress';
  return 'allow';
}

function flushDeferredApkUpdateNotifications() {
  if (!deferredApkNotifItems) return;
  const queued = deferredApkNotifItems;
  deferredApkNotifItems = null;
  handleIncomingAppNotifications(queued);
}

function dismissCurrentPushBanner(notifId) {
  if (notifId) {
    markNotifIdDismissed(notifId);
  }
  currentPushNotif = null;
  hideElement(els.portalPushBanner);
}

function executeNotificationAction(notif) {
  if (!notif || typeof notif !== 'object') return;
  const id = String(notif.id || '').trim();
  const createdMs = Number(notif.createdAtMs) || 0;
  if (createdMs > 0) saveNotifLastSeenMs(createdMs, id);
  if (id) dismissCurrentPushBanner(id);

  const actionType = String(notif.actionType || 'none').trim();
  const actionTarget = String(notif.actionTarget || '').trim();
  if (actionType === 'apk_update') {
    if (!appEnvState.isApp) return;
    if (appEnvState.checkedOnce && !appEnvState.updateAvailable) return;
    triggerApkUpdateDownload(appEnvState.apkUrl || DEFAULT_APK_DOWNLOAD_URL);
  } else if (actionType === 'route' && actionTarget.startsWith('#')) {
    if (isAnyUserLoggedIn()) {
      navigateToHash(actionTarget);
    }
  }
}

function renderPushNotificationBanner(notif) {
  if (!els.portalPushBanner || !notif) return;
  if (getApkUpdateSuppressionReason(notif) !== 'allow') {
    currentPushNotif = null;
    hideElement(els.portalPushBanner);
    return;
  }
  currentPushNotif = notif;

  els.portalPushBanner.classList.remove('is-apk-update', 'is-important');
  if (notif.category === 'apk_update') {
    els.portalPushBanner.classList.add('is-apk-update');
  } else if (notif.category === 'important') {
    els.portalPushBanner.classList.add('is-important');
  }

  if (els.portalPushBadge) {
    els.portalPushBadge.textContent =
      notif.category === 'apk_update'
        ? 'App Update'
        : notif.category === 'important'
          ? 'Important'
          : 'Notice';
  }
  if (els.portalPushTitle) {
    els.portalPushTitle.textContent = notif.title || 'Update Notification';
  }
  if (els.portalPushMessage) {
    els.portalPushMessage.textContent = notif.message || '';
  }
  if (els.portalPushActionBtn) {
    if (notif.actionType === 'apk_update' && appEnvState.isApp && appEnvState.updateAvailable) {
      els.portalPushActionBtn.textContent = 'Update App';
      showElement(els.portalPushActionBtn);
    } else if (notif.actionType === 'route' && notif.actionTarget) {
      els.portalPushActionBtn.textContent = 'Open';
      showElement(els.portalPushActionBtn);
    } else {
      hideElement(els.portalPushActionBtn);
    }
  }
  showElement(els.portalPushBanner);
}

function handleIncomingAppNotifications(items) {
  if (!Array.isArray(items) || items.length === 0) return;
  if (!isAnyUserLoggedIn()) return;

  const newest = items.find((item) => item && item.id && Number(item.createdAtMs) > 0);
  if (!newest) return;
  const createdMs = Number(newest.createdAtMs) || 0;
  if (createdMs <= 0) return;

  const lastSeenMs = readNotifLastSeenMs();
  const dismissedIds = readDismissedNotifIds();

  // First-ever visit / cleared storage: baseline silently so old notices do not pop up.
  if (lastSeenMs === 0) {
    saveNotifLastSeenMs(createdMs, newest.id);
    return;
  }

  // Already seen or previously dismissed: never re-show banner or resend OS notification.
  if (createdMs <= lastSeenMs || dismissedIds.has(String(newest.id))) {
    return;
  }

  const updateDecision = getApkUpdateSuppressionReason(newest);
  if (updateDecision === 'defer') {
    deferredApkNotifItems = items;
    return;
  }
  if (updateDecision === 'suppress') {
    saveNotifLastSeenMs(createdMs, newest.id);
    return;
  }

  saveNotifLastSeenMs(createdMs, newest.id);
  renderPushNotificationBanner(newest);

  try {
    if (
      appEnvState.isApp &&
      window.AndroidAppBridge &&
      typeof window.AndroidAppBridge.showAppNotification === 'function'
    ) {
      window.AndroidAppBridge.showAppNotification(
        String(newest.id),
        String(newest.title || 'G4S Cumilla Update'),
        String(newest.message || ''),
        String(newest.category || 'general'),
        String(newest.actionType || 'none'),
        String(newest.actionTarget || ''),
        createdMs
      );
    }
  } catch (_) {
    // Ignore bridge error
  }
}

function syncAppNotificationSubscription() {
  const loggedIn = isAnyUserLoggedIn();
  if (!loggedIn) {
    if (typeof notifUnsubscribe === 'function') {
      try {
        notifUnsubscribe();
      } catch (_) {
        // Ignore unsubscribe error
      }
      notifUnsubscribe = null;
    }
    hideElement(els.portalPushBanner);
    return;
  }

  if (
    !androidNotifPermAsked &&
    appEnvState.isApp &&
    window.AndroidAppBridge &&
    typeof window.AndroidAppBridge.requestNotificationPermission === 'function'
  ) {
    androidNotifPermAsked = true;
    try {
      window.AndroidAppBridge.requestNotificationPermission();
    } catch (_) {
      // Ignore permission request error
    }
  }

  if (!notifUnsubscribe) {
    notifUnsubscribe = subscribeToLatestAppNotifications(
      (items) => handleIncomingAppNotifications(items),
      () => {
        // Keep silent if offline; retry automatically via Firestore SDK
      }
    );
  }

  if (pendingNotificationTapPayload) {
    const queued = pendingNotificationTapPayload;
    pendingNotificationTapPayload = null;
    executeNotificationAction(queued);
  }
}

function initPushNotificationsModule() {
  if (els.portalPushActionBtn) {
    els.portalPushActionBtn.addEventListener('click', () => {
      if (currentPushNotif) {
        executeNotificationAction(currentPushNotif);
      }
    });
  }
  if (els.portalPushDismissBtn) {
    els.portalPushDismissBtn.addEventListener('click', () => {
      dismissCurrentPushBanner(currentPushNotif?.id || '');
    });
  }

  window.__onAndroidNotificationTapped = (payload) => {
    if (!payload || typeof payload !== 'object') return;
    if (!isAnyUserLoggedIn()) {
      pendingNotificationTapPayload = payload;
      return;
    }
    executeNotificationAction(payload);
  };
}

let activeToolsMenuFilter = 'all';

function getToolsInitials(name, fallback = 'G4') {
  const clean = String(name || '').trim();
  if (!clean) return fallback;
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function setActiveToolsMenuFilter(filterKey) {
  activeToolsMenuFilter = filterKey || 'all';
  document.querySelectorAll('.tools-filter-tab[data-tools-filter]').forEach((btn) => {
    const isSelected = (btn.dataset.toolsFilter || 'all') === activeToolsMenuFilter;
    btn.classList.toggle('is-active', isSelected);
    btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
  });
}

function refreshToolsMenuHeader() {
  const accountLink = document.getElementById('tools-menu-account-link');
  const avatarEl = document.getElementById('tools-menu-account-avatar');
  const nameEl = document.getElementById('tools-menu-account-name');
  const roleEl = document.getElementById('tools-menu-account-role');

  if (!accountLink) return;

  const profileIconSvg =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"></circle><path d="M5 20a7 7 0 0 1 14 0"></path></svg>';

  const officerOn = isOfficerLoggedIn();
  const adminOn = isAttendanceAdminLoggedIn();
  const officerUser = officerOn ? getActiveOfficerUser() : null;
  const adminUser = adminOn ? getActiveAdminUser() : null;

  if (officerUser) {
    const fullName = String(officerUser.fullName || '').trim() || t('tools.menuHeader.roleOfficer');
    const clCode = String(officerUser.personnelCode || '').trim();
    const roleText = clCode
      ? `${t('tools.menuHeader.roleOfficer')} · CL# ${clCode}`
      : t('tools.menuHeader.roleOfficer');
    const labelText = `${fullName} (${roleText})`;
    accountLink.setAttribute('href', '#tools-profile');
    accountLink.setAttribute('aria-label', labelText);
    accountLink.setAttribute('title', labelText);
    if (nameEl) nameEl.textContent = fullName;
    if (roleEl) roleEl.textContent = roleText;
  } else if (adminUser) {
    const isDev = adminUser.role === 'developer';
    const roleLabel = t(isDev ? 'tools.menuHeader.roleDev' : 'tools.menuHeader.roleAdmin');
    const fullName = String(adminUser.fullName || adminUser.username || '').trim() || roleLabel;
    const username = String(adminUser.username || '').trim();
    const roleText = username
      ? `${roleLabel} · @${username}`
      : roleLabel;
    const labelText = `${fullName} (${roleText})`;
    accountLink.setAttribute('href', '#tools-profile');
    accountLink.setAttribute('aria-label', labelText);
    accountLink.setAttribute('title', labelText);
    if (nameEl) nameEl.textContent = fullName;
    if (roleEl) roleEl.textContent = roleText;
  } else {
    const fallbackLabel = t('tools.menuHeader.accountFallback');
    accountLink.setAttribute('href', '#tools-attendance');
    accountLink.setAttribute('aria-label', fallbackLabel);
    accountLink.setAttribute('title', fallbackLabel);
    if (nameEl) nameEl.textContent = fallbackLabel;
    if (roleEl) roleEl.textContent = t('tools.menuHeader.accountGuestRole');
  }

  if (avatarEl) {
    avatarEl.innerHTML = profileIconSvg;
  }
}

function applyToolsMenuFilter() {
  const menuView = document.getElementById('tools-menu-view');
  if (!menuView) return;

  const searchInput = document.getElementById('tools-menu-search-input');
  const searchClear = document.getElementById('tools-menu-search-clear');
  const matchCountEl = document.getElementById('tools-menu-search-count');
  const toolCountEl = document.getElementById('tools-menu-tool-count');
  const emptyBox = document.getElementById('tools-menu-search-empty');
  const emptyTitle = document.getElementById('tools-search-empty-title');

  const rawQuery = searchInput ? searchInput.value.trim() : '';
  const query = rawQuery.toLowerCase();
  const hasQuery = query.length > 0;
  const activeFilter = hasQuery ? 'all' : activeToolsMenuFilter;

  if (searchClear) {
    searchClear.classList.toggle('hidden', !hasQuery);
  }

  let totalAvailableItems = 0;
  let visibleMatches = 0;

  const sections = menuView.querySelectorAll('.tools-section-group');
  sections.forEach((section) => {
    const isPermHidden = section.classList.contains('hidden');
    if (isPermHidden) return;

    const sectionKey = section.dataset.toolsSection || 'ops';
    const filterAllowsSection =
      activeFilter === 'all' ||
      activeFilter === sectionKey ||
      (activeFilter === 'help' && sectionKey === 'app');

    const items = section.querySelectorAll('.tools-menu-card, .tools-directory-row, .tools-pref-card');
    let visibleInSection = 0;

    items.forEach((item) => {
      if (item.classList.contains('hidden')) {
        return;
      }
      totalAvailableItems += 1;

      if (!filterAllowsSection) {
        item.classList.add('is-search-hidden');
        return;
      }

      if (!hasQuery) {
        item.classList.remove('is-search-hidden');
        visibleInSection += 1;
        visibleMatches += 1;
        return;
      }

      const keywords = String(item.dataset.searchKeywords || '').toLowerCase();
      const text = `${item.textContent || ''} ${keywords}`.toLowerCase();
      const isMatch = text.includes(query);
      item.classList.toggle('is-search-hidden', !isMatch);
      if (isMatch) {
        visibleInSection += 1;
        visibleMatches += 1;
      }
    });

    const nestedGrids = section.querySelectorAll('.tools-menu-grid');
    nestedGrids.forEach((grid) => {
      const hasVisibleChild = Array.from(
        grid.querySelectorAll('.tools-menu-card, .tools-pref-card')
      ).some((el) => !el.classList.contains('hidden') && !el.classList.contains('is-search-hidden'));
      grid.classList.toggle('is-search-hidden', !hasVisibleChild);
    });

    section.classList.toggle('is-search-hidden', visibleInSection === 0);
  });

  if (toolCountEl) {
    toolCountEl.textContent = t('tools.menuHeader.toolsCount', { count: totalAvailableItems });
  }

  if (matchCountEl && searchInput) {
    if (hasQuery) {
      matchCountEl.textContent = t('tools.search.matchesCount', { count: visibleMatches });
      matchCountEl.classList.remove('hidden');
      searchInput.classList.add('has-match-count');
    } else {
      matchCountEl.classList.add('hidden');
      searchInput.classList.remove('has-match-count');
    }
  }

  if (emptyBox) {
    const showEmpty = (hasQuery || activeToolsMenuFilter !== 'all') && visibleMatches === 0;
    emptyBox.classList.toggle('hidden', !showEmpty);
    if (showEmpty && emptyTitle) {
      emptyTitle.textContent = hasQuery
        ? t('tools.search.emptyTitleQuery', { query: rawQuery })
        : t('tools.search.emptyTitle');
    }
  }
}

function initToolsMenuSearch() {
  const searchToggle = document.getElementById('tools-menu-search-toggle');
  const searchPanel = document.getElementById('tools-menu-search-panel');
  const searchInput = document.getElementById('tools-menu-search-input');
  const searchClear = document.getElementById('tools-menu-search-clear');
  const emptyResetBtn = document.getElementById('tools-search-empty-reset');
  const filterTabs = document.querySelectorAll('.tools-filter-tab[data-tools-filter]');

  const setSearchOpen = (open, { focus = false, clearIfClosed = false } = {}) => {
    if (!searchPanel) return;
    searchPanel.classList.toggle('hidden', !open);
    if (searchToggle) {
      searchToggle.classList.toggle('is-open', open);
      searchToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (!open && clearIfClosed && searchInput && searchInput.value) {
      searchInput.value = '';
      applyToolsMenuFilter();
    }
    if (open && focus && searchInput) {
      setTimeout(() => searchInput.focus(), 40);
    }
  };

  if (searchToggle) {
    searchToggle.addEventListener('click', () => {
      const isOpen = searchPanel && !searchPanel.classList.contains('hidden');
      setSearchOpen(!isOpen, { focus: !isOpen, clearIfClosed: isOpen });
    });
  }

  filterTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const chosen = tab.dataset.toolsFilter || 'all';
      setActiveToolsMenuFilter(chosen);
      if (searchInput && searchInput.value.trim()) {
        searchInput.value = '';
      }
      applyToolsMenuFilter();
    });
  });

  if (searchInput) {
    searchInput.addEventListener('input', () => {
      applyToolsMenuFilter();
    });

    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (searchInput.value) {
          searchInput.value = '';
          applyToolsMenuFilter();
        } else {
          setSearchOpen(false);
        }
      }
    });
  }

  const resetAllFilters = ({ focusInput = false } = {}) => {
    if (searchInput) {
      searchInput.value = '';
      if (focusInput) {
        setSearchOpen(true, { focus: true });
      }
    }
    setActiveToolsMenuFilter('all');
    applyToolsMenuFilter();
  };

  if (searchClear) {
    searchClear.addEventListener('click', () => {
      if (searchInput) {
        searchInput.value = '';
        searchInput.focus();
      }
      applyToolsMenuFilter();
    });
  }

  if (emptyResetBtn) {
    emptyResetBtn.addEventListener('click', () => {
      resetAllFilters({ focusInput: true });
    });
  }

  refreshToolsMenuHeader();
  applyToolsMenuFilter();
}

function initLimitationsView() {
  const view = els.toolsLimitationsView;
  if (!view) return;

  const chips = Array.from(view.querySelectorAll('[data-lim-filter]'));
  const cards = Array.from(view.querySelectorAll('[data-lim-cat]'));

  const setFilter = (cat) => {
    chips.forEach((chip) => {
      const active = chip.dataset.limFilter === cat;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    cards.forEach((card) => {
      const match = cat === 'all' || card.dataset.limCat === cat;
      card.classList.toggle('hidden', !match);
    });
  };

  chips.forEach((chip) => {
    chip.addEventListener('click', () => {
      setFilter(chip.dataset.limFilter || 'all');
    });
  });

  view.querySelectorAll('[data-lim-nav]').forEach((link) => {
    link.addEventListener('click', (event) => {
      const target = link.getAttribute('data-lim-nav');
      if (!target) return;
      event.preventDefault();
      navigateToHash(target);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  const copyBtn = document.getElementById('lim-copy-summary-btn');
  const copyStatus = document.getElementById('lim-copy-status');
  if (copyBtn) {
    let statusTimer = null;
    const showStatus = (msg, isError = false) => {
      if (!copyStatus) return;
      copyStatus.textContent = msg;
      copyStatus.classList.toggle('is-error', isError);
      copyStatus.classList.remove('hidden');
      if (statusTimer) clearTimeout(statusTimer);
      statusTimer = setTimeout(() => {
        copyStatus.classList.add('hidden');
      }, 3200);
    };

    copyBtn.addEventListener('click', async () => {
      const lines = [
        'G4S Cumilla Dashboard — Free-Tier Limitations Summary',
        'Google Account: nothingistruehereinourselves@gmail.com',
        'Frontend: Vercel Hobby (g4scumilla.vercel.app)',
        'App & APK Releases: Managed Cloud Releases',
        'Users/Logins/Masterlogs: Firebase Spark Plan',
        ''
      ];
      cards.forEach((card) => {
        const title = card.querySelector('.lim-card-title')?.textContent?.trim() || '';
        if (title) lines.push(title);
        card.querySelectorAll('.lim-list li').forEach((li) => {
          const text = String(li.textContent || '').replace(/\s+/g, ' ').trim();
          if (text) lines.push(`- ${text}`);
        });
        lines.push('');
      });
      const summaryText = lines.join('\n').trim();

      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(summaryText);
        } else {
          const ta = document.createElement('textarea');
          ta.value = summaryText;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        }
        showStatus(t('lim.copied'), false);
      } catch (_) {
        showStatus(t('lim.copyFail'), true);
      }
    });
  }
}

function initResponsiveA4PreviewZoom() {
  const specs = [
    { containerSel: '.idcard-a4-scroll', sheetSel: '.idcard-a4-sheet', baseWidth: 560 },
    { containerSel: '.trn-a4-scroll', sheetSel: '.trn-a4-sheet', baseWidth: 710 },
    { containerSel: '.cc-a4-scroll', sheetSel: '.cc-a4-sheet', baseWidth: 750 },
    { containerSel: '.cc-a4-scroll', sheetSel: '.app-reg-a4-sheet', baseWidth: 750 },
    { containerSel: '.cc-a4-scroll', sheetSel: '.fin-a4-sheet', baseWidth: 760 }
  ];

  const updateZoom = () => {
    const isNarrow = window.innerWidth <= 820;
    specs.forEach(({ containerSel, sheetSel, baseWidth }) => {
      document.querySelectorAll(containerSel).forEach((container) => {
        const sheet = container.querySelector(`:scope > ${sheetSel}`);
        if (!sheet) return;
        if (!isNarrow) {
          container.style.removeProperty('--g4s-a4-zoom');
          return;
        }
        const width = container.clientWidth;
        if (!width || width <= 0) return;
        const cs = window.getComputedStyle(container);
        const padLeft = parseFloat(cs.paddingLeft) || 0;
        const padRight = parseFloat(cs.paddingRight) || 0;
        const available = Math.max(220, width - padLeft - padRight - 2);
        const scale = Math.min(1, Math.max(0.32, available / baseWidth));
        container.style.setProperty('--g4s-a4-zoom', scale.toFixed(4));
      });
    });
  };

  let rafId = 0;
  const scheduleUpdate = () => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      updateZoom();
    });
  };

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(scheduleUpdate);
    document.querySelectorAll('.idcard-a4-scroll, .trn-a4-scroll, .cc-a4-scroll').forEach((el) => {
      ro.observe(el);
    });
  }

  if (typeof MutationObserver !== 'undefined') {
    const mo = new MutationObserver(scheduleUpdate);
    document.querySelectorAll('.tools-subview').forEach((view) => {
      mo.observe(view, { attributes: true, attributeFilter: ['class'] });
    });
  }

  window.addEventListener('resize', scheduleUpdate, { passive: true });
  window.addEventListener('hashchange', scheduleUpdate);
  scheduleUpdate();
}

// Recover automatically once when a lazy JS chunk fails after a new deployment
window.addEventListener('vite:preloadError', (event) => {
  try {
    const key = 'g4s_chunk_reload_at';
    const last = Number(sessionStorage.getItem(key) || '0');
    const now = Date.now();
    if (!last || now - last > 30000) {
      event.preventDefault();
      sessionStorage.setItem(key, String(now));
      window.location.reload();
    }
  } catch (_) {}
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
