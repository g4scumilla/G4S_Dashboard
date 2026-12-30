/**
 * G4S Cumilla Branch — Patrol Officers Attendance & Operations
 * Google Apps Script Backend (AppsScript.gs)
 *
 * Google Sheet + Apps Script Web App for Attendance Logs, Drive Selfie Storage & Email Reports.
 * (Officer/Admin logins, user profiles, and saved email recipient lists are managed in Firebase.)
 *
 * SETUP:
 * 1. Create or open a Google Sheet for Patrol Officers Attendance.
 * 2. Open Extensions -> Apps Script, paste this entire file, and save.
 * 3. Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 4. Copy the Web App URL (ending in /exec) and paste it in the Portal under
 *    Tools -> Patrol & Attendance -> Settings -> Google Sheet Link.
 *
 * Auto-managed tabs created on first run:
 * - "Attendance" (Daily Check-In / Check-Out logs, GPS coordinates, and Drive photo URLs)
 * - "MailLogs"   (Audit log of sent attendance report emails)
 */

const ATT_CONFIG = {
  TIMEZONE: 'Asia/Dhaka',
  MAIL_RETENTION_DAYS: 60,
  PHOTO_FOLDER_ID: '1LyP990yFRv4xwMRomUtl0WebfUMxD95T',
  SHEETS: {
    ATTENDANCE: 'Att',
    ATTENDANCE_LEGACY: 'Attendance',
    MAIL_LOGS: 'Mail',
    MAIL_LOGS_LEGACY: 'MailLogs'
  },
  ATTENDANCE_HEADERS: [
    'ID', 'Personnel ID', 'Personnel Code', 'Officer Name', 'Duty Post',
    'Date Key', 'Month Key', 'Status', 'Check-In Time', 'Check-Out Time',
    'Check-In Note', 'Check-Out Note', 'Created At', 'Updated At',
    'Check-In Lat', 'Check-In Lng', 'Check-Out Lat', 'Check-Out Lng',
    'In Photo URL', 'Out Photo URL'
  ],
  ATTENDANCE_COL_WIDTHS: [
    140, 95, 110, 175, 165,
    105, 90, 125, 110, 110,
    180, 180, 155, 155,
    92, 92, 92, 92,
    185, 185
  ],
  MAIL_LOG_HEADERS: [
    'ID', 'Sent At', 'Sender Username', 'Sender Name', 'Format', 'To', 'CC', 'BCC',
    'Subject', 'Rows', 'Status'
  ],
  MAIL_LOG_COL_WIDTHS: [
    140, 145, 115, 175, 80, 210, 170, 160, 240, 70, 115
  ]
};

function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const action = String(params.action || 'health').trim().toLowerCase();

    if (action === 'health') {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const mergedTabs = hasMergedPfTabs_(ss);
      let pfEndDate = '';
      try {
        pfEndDate = formatDisplayDate_(getEndOfCurrentMonth_());
      } catch (_) {
        pfEndDate = '';
      }
      let sheetQuota = null;
      try {
        sheetQuota = getSheetQuotaSummary_(ss);
      } catch (_) {
        sheetQuota = null;
      }
      let runtimeQuota = null;
      try {
        runtimeQuota = getRuntimeQuotaSummary_();
      } catch (_) {
        runtimeQuota = null;
      }
      return attJsonResponse_({
        ok: true,
        service: 'G4S Cumilla Patrol Officers Attendance, Admin & PF API',
        status: 'ready',
        pfMerged: true,
        pfTabsMerged: mergedTabs,
        pfSource: mergedTabs ? 'merged_workbook' : 'separate_pf_sheet',
        serviceEndDate: pfEndDate,
        spreadsheetName: ss ? ss.getName() : 'Active Spreadsheet',
        remainingMailQuota: getSafeRemainingMailQuota_(),
        sheetQuota: sheetQuota,
        runtimeQuota: runtimeQuota,
        serverTime: Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm:ss a')
      });
    }

    if (action === 'sync' || action === 'adminlist' || action === 'list') {
      return attJsonResponse_(handleSync_());
    }
    if (action === 'drivestorage') {
      return attJsonResponse_(getDriveStorageSummary_());
    }
    if (action === 'sheetquota') {
      return attJsonResponse_(getSheetQuotaSummary_());
    }
    if (action === 'runtimequota') {
      return attJsonResponse_(getRuntimeQuotaSummary_());
    }
    if (action === 'lookup') {
      return jsonResponse_(handleLookup_(params.clock));
    }
    if (action === 'pfexportlist') {
      const incEmpty = String(params.includeEmpty || '').toLowerCase() === 'true' || params.includeEmpty === '1';
      return attJsonResponse_(handleExportPfList_({ includeEmpty: incEmpty }));
    }
    if (action === 'pfmanagerstate') {
      return attJsonResponse_(handleGetPfManagerState_());
    }
    if (action === 'pfdirectory') {
      return attJsonResponse_(handleGetPfDirectory_());
    }
    if (action === 'idcardlookup') {
      return attJsonResponse_(handleIdCardLookup_(params.clock));
    }
    if (action === 'guardinfo') {
      return attJsonResponse_(handleGuardInfoLookup_(params.clock));
    }
    if (action === 'listadmintasks') {
      return attJsonResponse_(handleListAdminTasks_());
    }
    if (action === 'nruserguardslist') {
      return attJsonResponse_(handleNrUserGuardsList_());
    }
    if (action === 'nrguardfields') {
      const clocksParam = String(params.clocks || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      return attJsonResponse_(handleNrGuardFields_({ clocks: clocksParam }));
    }
    if (action === 'recruitmentguardslist') {
      return attJsonResponse_(handleRecruitmentGuardsList_());
    }
    if (action === 'wagesmonths') {
      return attJsonResponse_(handleWagesMonths_());
    }
    if (action === 'wageslookup') {
      return attJsonResponse_(handleWagesLookup_(params));
    }
    if (action === 'mushaklist') {
      return attJsonResponse_(handleMushakList_());
    }
    if (action === 'deadlinelist') {
      return attJsonResponse_(handleDeadlineList_());
    }
    if (action === 'expenseclaimstate') {
      return attJsonResponse_(handleExpenseClaimState_());
    }

    return attJsonResponse_({
      ok: false,
      code: 'UNKNOWN_ACTION',
      message: 'Unsupported action.'
    });
  } catch (err) {
    return attJsonResponse_({
      ok: false,
      code: 'SERVER_ERROR',
      message: 'Server error: ' + err.message
    });
  }
}

function doPost(e) {
  try {
    const payload = parseAttBody_(e);
    const action = String(payload.action || '').trim().toLowerCase();

    if (action === 'sync' || action === 'adminlist' || action === 'list') {
      return attJsonResponse_(handleSync_());
    }
    if (action === 'checkin') {
      return attJsonResponse_(handleCheckIn_(payload));
    }
    if (action === 'checkout') {
      return attJsonResponse_(handleCheckOut_(payload));
    }
    if (action === 'autostop') {
      return attJsonResponse_(handleAutoStop_(payload));
    }
    if (action === 'upsertrecord') {
      return attJsonResponse_(handleUpsertRecord_(payload));
    }
    if (action === 'logmail') {
      return attJsonResponse_(handleLogMail_(payload));
    }
    if (action === 'sendattendancereportemail') {
      return attJsonResponse_(handleSendAttendanceReportEmail_(payload));
    }
    if (action === 'previewolddata') {
      return attJsonResponse_(handlePreviewOldData_(payload));
    }
    if (action === 'cleanupolddata') {
      return attJsonResponse_(handleCleanupOldData_(payload));
    }
    if (action === 'drivestorage') {
      return attJsonResponse_(getDriveStorageSummary_());
    }
    if (action === 'sheetquota') {
      return attJsonResponse_(getSheetQuotaSummary_());
    }
    if (action === 'runtimequota') {
      return attJsonResponse_(getRuntimeQuotaSummary_());
    }
    if (action === 'lookup') {
      return jsonResponse_(handleLookup_(payload.clock));
    }
    if (action === 'submit') {
      return jsonResponse_(handleSubmit_(payload.clock));
    }
    if (action === 'pfexportlist') {
      const incEmpty = Boolean(payload.includeEmpty);
      return attJsonResponse_(handleExportPfList_({ includeEmpty: incEmpty }));
    }
    if (action === 'pfmanagerstate') {
      return attJsonResponse_(handleGetPfManagerState_());
    }
    if (action === 'pfcyclesave') {
      return attJsonResponse_(handleSavePfCycle_(payload));
    }
    if (action === 'pfarchiveandnext') {
      return attJsonResponse_(handleArchiveAndStartNextPfCycle_(payload));
    }
    if (action === 'pfapprovebatch') {
      return attJsonResponse_(handleApprovePfBatch_(payload));
    }
    if (action === 'pfupdatebatchrowstatus') {
      return attJsonResponse_(handleUpdatePfBatchRowStatus_(payload));
    }
    if (action === 'pfdirectory') {
      return attJsonResponse_(handleGetPfDirectory_());
    }
    if (action === 'idcardlookup') {
      return attJsonResponse_(handleIdCardLookup_(payload.clock));
    }
    if (action === 'guardinfo') {
      return attJsonResponse_(handleGuardInfoLookup_(payload.clock));
    }
    if (action === 'saveidcardinput') {
      return attJsonResponse_(handleSaveIdCardInput_(payload));
    }
    if (action === 'listadmintasks') {
      return attJsonResponse_(handleListAdminTasks_());
    }
    if (action === 'runadmintask') {
      return attJsonResponse_(handleRunAdminTask_(payload));
    }
    if (action === 'nominalrolllist') {
      return attJsonResponse_(handleNominalRollList_());
    }
    if (action === 'nominalrollget') {
      return attJsonResponse_(handleNominalRollGet_(payload));
    }
    if (action === 'nominalrollsave') {
      return attJsonResponse_(handleNominalRollSave_(payload));
    }
    if (action === 'nominalrolldelete') {
      return attJsonResponse_(handleNominalRollDelete_(payload));
    }
    if (action === 'nominalrollmeta') {
      return attJsonResponse_(handleNominalRollUpdateMeta_(payload));
    }
    if (action === 'upsertguardsmaster') {
      return attJsonResponse_(handleUpsertGuardsMaster_(payload));
    }
    if (action === 'nruserguardslist') {
      return attJsonResponse_(handleNrUserGuardsList_());
    }
    if (action === 'nruserguardssave') {
      return attJsonResponse_(handleNrUserGuardsSave_(payload));
    }
    if (action === 'nrguardfields') {
      return attJsonResponse_(handleNrGuardFields_(payload));
    }
    if (action === 'recruitmentguardslist') {
      return attJsonResponse_(handleRecruitmentGuardsList_());
    }
    if (action === 'wagesmonths') {
      return attJsonResponse_(handleWagesMonths_());
    }
    if (action === 'wageslookup') {
      return attJsonResponse_(handleWagesLookup_(payload));
    }
    if (action === 'importwagesmail') {
      return attJsonResponse_(handleImportWagesMail_(payload));
    }
    if (action === 'mushaklist') {
      return attJsonResponse_(handleMushakList_());
    }
    if (action === 'mushaksave') {
      return attJsonResponse_(handleMushakSave_(payload));
    }
    if (action === 'mushakdelete') {
      return attJsonResponse_(handleMushakDelete_(payload));
    }
    if (action === 'deadlinelist') {
      return attJsonResponse_(handleDeadlineList_());
    }
    if (action === 'deadlinesave') {
      return attJsonResponse_(handleDeadlineSave_(payload));
    }
    if (action === 'deadlinedelete') {
      return attJsonResponse_(handleDeadlineDelete_(payload));
    }
    if (action === 'expenseclaimstate') {
      return attJsonResponse_(handleExpenseClaimState_());
    }
    if (action === 'expenseclaimsave') {
      return attJsonResponse_(handleExpenseClaimSave_(payload));
    }
    if (action === 'expenseclaimheadadd') {
      return attJsonResponse_(handleExpenseClaimHeadAdd_(payload));
    }

    return attJsonResponse_({
      ok: false,
      code: 'UNKNOWN_ACTION',
      message: 'Unsupported action requested.'
    });
  } catch (err) {
    return attJsonResponse_({
      ok: false,
      code: 'SERVER_ERROR',
      message: 'Server error: ' + err.message
    });
  }
}

/**
 * Permission helper: Select "authorizeSheetsAndMail" in the Apps Script
 * toolbar and click Run to grant Sheets + Drive + Mail permissions.
 */
function authorizeSheetsAndMail() {
  const tabs = getOrCreateSheets_();
  const folder = DriveApp.getFolderById(ATT_CONFIG.PHOTO_FOLDER_ID);
  const quota = getSafeRemainingMailQuota_();
  Logger.log(
    'Sheets ready: ' + tabs.ss.getName() +
    ' | Drive photo folder: ' + folder.getName() +
    ' | Remaining MailApp daily quota: ' + quota
  );
}

const SHEET_CATALOG_ = [
  {
    key: 'cover',
    shortName: 'home',
    legacyNames: [],
    category: 'core',
    tabColor: '#94a3b8',
    headerBg: '#334155',
    keepVisible: true,
    autoSynced: false,
    modules: 'Visible Cover Tab (Google Sheets / Drive)',
    description: 'Empty visible cover tab so ALL real data tabs stay hidden. Renaming or editing it in Sheets affects nothing.'
  },
  {
    key: 'guards',
    shortName: 'Guards',
    legacyNames: ['GuardsMaster'],
    category: 'core',
    tabColor: '#0f172a',
    headerBg: '#0f172a',
    keepVisible: false,
    autoSynced: false,
    modules: 'Master Directory, Guard Info, ID Card, PF, Recruitment Bill, Nominal Roll, Resign, Clearance',
    description: 'Single master guard directory (EN/BN info, NID, phone, bank, PF & Active/Inactive Employment Status). Hidden behind "home".'
  },
  {
    key: 'att',
    shortName: 'Att',
    legacyNames: ['Attendance'],
    category: 'ops',
    tabColor: '#059669',
    headerBg: '#064e3b',
    keepVisible: false,
    autoSynced: false,
    modules: 'Patrol Attendance, Check-In/Out, GPS & Selfies',
    description: 'Daily officer duty check-in/out records, GPS coordinates, and selfie URLs.'
  },
  {
    key: 'mail',
    shortName: 'Mail',
    legacyNames: ['MailLogs'],
    category: 'ops',
    tabColor: '#0284c7',
    headerBg: '#0369a1',
    keepVisible: false,
    autoSynced: false,
    modules: 'Attendance Email Reports Audit',
    description: 'Log of sent PDF/DOC/CSV attendance report emails (60-day retention).'
  },
  {
    key: 'wages',
    shortName: 'Wages',
    legacyNames: [],
    category: 'ops',
    tabColor: '#d97706',
    headerBg: '#92400e',
    keepVisible: false,
    autoSynced: false,
    modules: 'Monthly Wages Lookup, Active Split Sync',
    description: 'Latest month salary summary imported from forwarded Wage Summary emails.'
  },
  {
    key: 'iddata',
    shortName: 'IDData',
    legacyNames: ['ID_User_Data'],
    category: 'ops',
    tabColor: '#0d9488',
    headerBg: '#0f766e',
    keepVisible: false,
    autoSynced: false,
    modules: 'ID Card Generator, Guard Info Merge',
    description: 'Saved user-entered ID card edits (Bangla name, phone, blood, NID, address).'
  },
  {
    key: 'nrguards',
    shortName: 'NRGuards',
    legacyNames: ['User Saved Guards'],
    category: 'nr',
    tabColor: '#0891b2',
    headerBg: '#155e75',
    keepVisible: false,
    autoSynced: false,
    modules: 'Nominal Roll Custom Guards',
    description: 'Extra guards added from Nominal Roll that are not yet in Guards master.'
  },
  {
    key: 'pfdata',
    shortName: 'PFData',
    legacyNames: ['Data'],
    category: 'pf',
    tabColor: '#334155',
    headerBg: '#1e293b',
    keepVisible: false,
    autoSynced: false,
    modules: 'PF Directory Fallback',
    description: 'Legacy/fallback PF employee source sheet.'
  },
  {
    key: 'pfactive',
    shortName: 'PFActive',
    legacyNames: ['PFactivated'],
    category: 'pf',
    tabColor: '#9333ea',
    headerBg: '#6b21a8',
    keepVisible: false,
    autoSynced: false,
    modules: 'PF Portal, Active PF Verification',
    description: 'Guards with activated Provident Fund accounts.'
  },
  {
    key: 'pflist',
    shortName: 'PFList',
    legacyNames: ['List'],
    category: 'pf',
    tabColor: '#15803d',
    headerBg: '#14532d',
    keepVisible: false,
    autoSynced: false,
    modules: 'PF Submission Form, PF Export',
    description: 'Active PF inclusion staging list (SL 1..147) with formula columns.'
  },
  {
    key: 'pfbatch',
    shortName: 'PFBatch',
    legacyNames: ['PF_Batches'],
    category: 'pf',
    tabColor: '#b45309',
    headerBg: '#78350f',
    keepVisible: false,
    autoSynced: false,
    modules: 'PF Batch Archive & HO Approval',
    description: 'Archived PF cycles awaiting HO approval or marked Approved/Held.'
  },
  {
    key: 'pflogs',
    shortName: 'PFLogs',
    legacyNames: ['_SubmissionLogs'],
    category: 'pf',
    tabColor: '#475569',
    headerBg: '#334155',
    keepVisible: false,
    autoSynced: false,
    modules: 'PF Submission Receipts Audit',
    description: 'Timestamped submission receipt audit log for PF applications.'
  },
  {
    key: 'mushak66',
    shortName: 'Mushak Challan 6.6',
    legacyNames: ['Mushak 6.6', 'MushakChallan'],
    category: 'ops',
    tabColor: '#1d4ed8',
    headerBg: '#1e3a8a',
    keepVisible: false,
    autoSynced: false,
    modules: 'Developer Mushak Challan 6.6 Preparation & Client Directory',
    description: 'Saved client details (Name, Address, BIN, Certificate No) and latest Mushak-6.3 invoice info for Mushak-6.6 certificates.'
  },
  {
    key: 'deadlines',
    shortName: 'Deadline Reminders',
    legacyNames: ['Deadlines', 'Reminders'],
    category: 'ops',
    tabColor: '#d97706',
    headerBg: '#92400e',
    keepVisible: false,
    autoSynced: false,
    modules: 'Developer Deadline Reminders & Recurring Checklist',
    description: 'Tracks recurring branch deadlines (Mushak-6.6, PF cycle, wages, backups, renewals) with priority and completion status.'
  }
];

const WORKBOOK_PROTECT_HIDE_PROP_ = 'WORKBOOK_LOCK_HIDE_MODE_V1';
const COVER_TAB_DEFAULT_NAME_ = 'home';
const COVER_SHEET_ID_PROP_ = 'COVER_SHEET_ID_V1';
const TAB_ID_MAP_PROP_ = 'WORKBOOK_TAB_ID_MAP_V1';

function isWorkbookProtectHideModeEnabled_() {
  try {
    return PropertiesService.getScriptProperties().getProperty(WORKBOOK_PROTECT_HIDE_PROP_) === '1';
  } catch (_) {
    return false;
  }
}

function getTabIdMap_() {
  const out = { byKey: {}, nrClientIds: {}, coverSheetId: null };
  try {
    const props = PropertiesService.getScriptProperties();
    const raw = props.getProperty(TAB_ID_MAP_PROP_);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (parsed.byKey && typeof parsed.byKey === 'object') out.byKey = parsed.byKey;
        if (parsed.nrClientIds && typeof parsed.nrClientIds === 'object') out.nrClientIds = parsed.nrClientIds;
        if (parsed.coverSheetId != null && isFinite(Number(parsed.coverSheetId))) {
          out.coverSheetId = Number(parsed.coverSheetId);
        }
      }
    }
    const coverProp = props.getProperty(COVER_SHEET_ID_PROP_);
    if (coverProp != null && coverProp !== '' && isFinite(Number(coverProp))) {
      out.coverSheetId = Number(coverProp);
    }
  } catch (_) {}
  return out;
}

function saveTabIdMap_(map) {
  try {
    const clean = {
      byKey: (map && map.byKey) || {},
      nrClientIds: (map && map.nrClientIds) || {},
      coverSheetId: (map && map.coverSheetId != null) ? Number(map.coverSheetId) : null
    };
    const props = PropertiesService.getScriptProperties();
    props.setProperty(TAB_ID_MAP_PROP_, JSON.stringify(clean));
    if (clean.coverSheetId != null && isFinite(clean.coverSheetId)) {
      props.setProperty(COVER_SHEET_ID_PROP_, String(clean.coverSheetId));
    }
  } catch (_) {}
}

function findSheetById_(ss, sheetId) {
  if (!ss || sheetId == null || sheetId === '') return null;
  const target = Number(sheetId);
  if (!isFinite(target)) return null;
  const sheets = ss.getSheets();
  for (let i = 0; i < sheets.length; i++) {
    if (sheets[i].getSheetId() === target) return sheets[i];
  }
  return null;
}

function registerSheetIdForKey_(key, sheet) {
  if (!key || !sheet) return;
  try {
    const map = getTabIdMap_();
    const sid = sheet.getSheetId();
    let changed = false;
    if (key === 'cover') {
      if (map.coverSheetId !== sid) {
        map.coverSheetId = sid;
        changed = true;
      }
    }
    if (Number(map.byKey[key]) !== sid) {
      map.byKey[key] = sid;
      changed = true;
    }
    if (changed) saveTabIdMap_(map);
  } catch (_) {}
}

function registerNrClientSheetId_(sheet, clientName) {
  if (!sheet || !clientName) return;
  try {
    const map = getTabIdMap_();
    const sidKey = String(sheet.getSheetId());
    if (map.nrClientIds[sidKey] !== clientName) {
      map.nrClientIds[sidKey] = clientName;
      saveTabIdMap_(map);
    }
  } catch (_) {}
}

function getCoverSheet_(ss) {
  if (!ss) return null;
  const map = getTabIdMap_();
  if (map.coverSheetId != null) {
    const byId = findSheetById_(ss, map.coverSheetId);
    if (byId) return byId;
  }
  const byHome = ss.getSheetByName(COVER_TAB_DEFAULT_NAME_) || ss.getSheetByName('Home');
  if (byHome) {
    const catByName = getCatalogEntryForSheetName_(byHome.getName());
    if (!catByName || catByName.key === 'cover') {
      registerSheetIdForKey_('cover', byHome);
      return byHome;
    }
  }
  return null;
}

function ensureCoverHomeSheet_(ss) {
  if (!ss) return null;
  let cover = getCoverSheet_(ss);
  if (!cover) {
    let targetName = COVER_TAB_DEFAULT_NAME_;
    if (ss.getSheetByName(targetName)) {
      targetName = 'home_cover';
    }
    cover = ss.insertSheet(targetName, 0);
    try { cover.setTabColor('#94a3b8'); } catch (_) {}
    trimSheetUnusedGrid_(cover, { minRows: 2, minCols: 2 });
  }
  registerSheetIdForKey_('cover', cover);
  return cover;
}

function isCoverSheet_(sh) {
  if (!sh) return false;
  const map = getTabIdMap_();
  if (map.coverSheetId != null && sh.getSheetId() === Number(map.coverSheetId)) {
    return true;
  }
  const nm = String(sh.getName() || '').trim().toLowerCase();
  return nm === COVER_TAB_DEFAULT_NAME_ && map.coverSheetId == null;
}

function getCatalogEntryByKey_(key) {
  for (let i = 0; i < SHEET_CATALOG_.length; i++) {
    if (SHEET_CATALOG_[i].key === key) return SHEET_CATALOG_[i];
  }
  return null;
}

function getCatalogEntryForSheetName_(name) {
  const raw = String(name || '').trim();
  if (!raw) return null;
  for (let i = 0; i < SHEET_CATALOG_.length; i++) {
    const c = SHEET_CATALOG_[i];
    if (c.key === 'cover') {
      if (raw.toLowerCase() === c.shortName.toLowerCase()) return c;
      continue;
    }
    if (c.shortName === raw) return c;
    if (c.legacyNames && c.legacyNames.indexOf(raw) !== -1) return c;
  }
  if (raw.indexOf('NR-') === 0 || raw.indexOf('NR - ') === 0) {
    const clientSlug = raw.indexOf('NR - ') === 0 ? raw.slice(5).trim() : raw.slice(3).trim();
    return {
      key: 'nr_client',
      shortName: ('NR-' + clientSlug).slice(0, 99),
      legacyNames: ['NR - ' + clientSlug],
      category: 'nr',
      tabColor: '#7c3aed',
      headerBg: '#0f172a',
      keepVisible: false,
      autoSynced: false,
      modules: 'Nominal Roll Client Storage, PDF/Excel Export',
      description: 'Saved Nominal Roll roster for client "' + clientSlug + '".'
    };
  }
  return null;
}

function getCatalogEntryForSheet_(sh) {
  if (!sh) return null;
  const sid = sh.getSheetId();
  const map = getTabIdMap_();

  if (map.coverSheetId != null && sid === Number(map.coverSheetId)) {
    return getCatalogEntryByKey_('cover');
  }

  const byKeyEntries = Object.keys(map.byKey || {});
  for (let i = 0; i < byKeyEntries.length; i++) {
    const k = byKeyEntries[i];
    if (Number(map.byKey[k]) === sid) {
      const entry = getCatalogEntryByKey_(k);
      if (entry) return entry;
    }
  }

  const nrClient = map.nrClientIds && map.nrClientIds[String(sid)];
  if (nrClient) {
    return {
      key: 'nr_client',
      shortName: sh.getName(),
      legacyNames: ['NR-' + nrClient, 'NR - ' + nrClient],
      category: 'nr',
      tabColor: '#7c3aed',
      headerBg: '#0f172a',
      keepVisible: false,
      autoSynced: false,
      modules: 'Nominal Roll Client Storage, PDF/Excel Export',
      description: 'Saved Nominal Roll roster for client "' + nrClient + '".'
    };
  }

  const byName = getCatalogEntryForSheetName_(sh.getName());
  if (byName) {
    if (byName.key === 'nr_client') {
      registerNrClientSheetId_(sh, nrExtractClientFromSheetName_(sh.getName()));
    } else if (byName.key !== 'cover') {
      registerSheetIdForKey_(byName.key, sh);
    }
    return byName;
  }
  return null;
}

function resolveSheetByAliases_(ss, primaryName, legacyNames, optionalKey) {
  if (!ss) return null;
  const inferredCat = optionalKey ? getCatalogEntryByKey_(optionalKey) : getCatalogEntryForSheetName_(primaryName);
  const key = optionalKey || (inferredCat ? inferredCat.key : '');
  const map = getTabIdMap_();

  if (key && key !== 'nr_client' && map.byKey && map.byKey[key] != null) {
    const byId = findSheetById_(ss, map.byKey[key]);
    if (byId) return byId;
  }

  let sh = primaryName ? ss.getSheetByName(primaryName) : null;
  if (!sh) {
    const alts = Array.isArray(legacyNames) ? legacyNames : (legacyNames ? [legacyNames] : []);
    for (let i = 0; i < alts.length; i++) {
      sh = ss.getSheetByName(alts[i]);
      if (sh) break;
    }
  }
  if (!sh && inferredCat) {
    if (inferredCat.shortName && inferredCat.shortName !== primaryName) {
      sh = ss.getSheetByName(inferredCat.shortName);
    }
    if (!sh && Array.isArray(inferredCat.legacyNames)) {
      for (let j = 0; j < inferredCat.legacyNames.length; j++) {
        sh = ss.getSheetByName(inferredCat.legacyNames[j]);
        if (sh) break;
      }
    }
  }
  if (sh && key && key !== 'nr_client') {
    registerSheetIdForKey_(key, sh);
  }
  return sh;
}

function resolveSheetByKey_(ss, key) {
  const entry = getCatalogEntryByKey_(key);
  if (!entry) return null;
  if (key === 'cover') return getCoverSheet_(ss);
  return resolveSheetByAliases_(ss, entry.shortName, entry.legacyNames, key);
}

function resolveTabNameForCreate_(ss, primaryName, legacyNames, optionalKey) {
  const existing = resolveSheetByAliases_(ss, primaryName, legacyNames, optionalKey);
  return existing ? existing.getName() : primaryName;
}

function ensureSheetGridCapacity_(sheet, minRows, minCols) {
  if (!sheet) return;
  const needRows = Math.max(1, Math.round(Number(minRows) || 1));
  const needCols = Math.max(1, Math.round(Number(minCols) || 1));
  const curMaxRows = sheet.getMaxRows();
  if (curMaxRows < needRows) {
    sheet.insertRowsAfter(curMaxRows, needRows - curMaxRows);
  }
  const curMaxCols = sheet.getMaxColumns();
  if (curMaxCols < needCols) {
    sheet.insertColumnsAfter(curMaxCols, needCols - curMaxCols);
  }
}

function applyManagedSheetAutoState_(sheet, key) {
  if (!sheet) return;
  const entry = getCatalogEntryForSheet_(sheet) || getCatalogEntryByKey_(key);
  const resolvedKey = entry ? entry.key : key;
  if (resolvedKey && resolvedKey !== 'nr_client' && resolvedKey !== 'cover') {
    registerSheetIdForKey_(resolvedKey, sheet);
  }
  if (entry && entry.tabColor) {
    try { sheet.setTabColor(entry.tabColor); } catch (_) {}
  }
  const isCover = resolvedKey === 'cover' || isCoverSheet_(sheet);
  if (isWorkbookProtectHideModeEnabled_()) {
    if (isCover) {
      try { sheet.showSheet(); } catch (_) {}
    } else {
      try { applyWarningProtectionToSheet_(sheet); } catch (_) {}
      try {
        const ss = sheet.getParent();
        if (ss) {
          ensureCoverHomeSheet_(ss);
          if (ss.getSheets().length > 1) {
            sheet.hideSheet();
          }
        }
      } catch (_) {}
    }
  }
}

function getOrCreateSheets_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('No bound Google Spreadsheet found. Open Apps Script from inside your Google Sheet (Extensions -> Apps Script).');
  }

  const attendance = ensureTab_(ss, ATT_CONFIG.SHEETS.ATTENDANCE, ATT_CONFIG.ATTENDANCE_HEADERS, [ATT_CONFIG.SHEETS.ATTENDANCE_LEGACY]);
  ensureAttendancePhotoHeaders_(attendance);

  const mailLogs = ensureTab_(ss, ATT_CONFIG.SHEETS.MAIL_LOGS, ATT_CONFIG.MAIL_LOG_HEADERS, [ATT_CONFIG.SHEETS.MAIL_LOGS_LEGACY]);
  ensureMailLogSchema_(mailLogs);

  trimExtraColumns_(attendance, ATT_CONFIG.ATTENDANCE_HEADERS.length);
  trimExtraColumns_(mailLogs, ATT_CONFIG.MAIL_LOG_HEADERS.length);

  return { ss, attendance, mailLogs };
}

function ensureMailLogSchema_(sheet) {
  if (!sheet) return;
  try {
    const lastCol = sheet.getLastColumn();
    if (lastCol < 4) return;
    const row1 = sheet.getRange(1, 1, 1, Math.min(lastCol, 12)).getDisplayValues()[0];
    const c3 = String(row1[2] || '').trim().toLowerCase();
    const c4 = String(row1[3] || '').trim().toLowerCase();
    if (c4 === 'format' && (c3 === 'sender user' || c3 === 'sender username' || c3 === 'sender')) {
      sheet.insertColumnAfter(3);
      formatSheetBeautifully_(sheet, 'mailLogs');
    } else if (c3 === 'sender user' && c4 === 'sender name') {
      sheet.getRange(1, 3).setValue('Sender Username');
    }
  } catch (_) {
    // Non-blocking schema migration
  }
}

function trimExtraColumns_(sheet, expectedCols) {
  if (!sheet) return 0;
  const minCols = Math.max(1, expectedCols, sheet.getFrozenColumns() + 1);
  const maxCols = sheet.getMaxColumns();
  if (maxCols > minCols) {
    const count = maxCols - minCols;
    sheet.deleteColumns(minCols + 1, count);
    return count;
  }
  return 0;
}

function ensureTab_(ss, name, headers, legacyNames) {
  let sheet = resolveSheetByAliases_(ss, name, legacyNames);
  let shouldFormat = false;
  const isMail = name === ATT_CONFIG.SHEETS.MAIL_LOGS || name === ATT_CONFIG.SHEETS.MAIL_LOGS_LEGACY;
  if (!sheet) {
    sheet = ss.insertSheet(name);
    ensureSheetGridCapacity_(sheet, 2, headers.length);
    sheet.appendRow(headers);
    shouldFormat = true;
  } else if (sheet.getLastRow() === 0) {
    ensureSheetGridCapacity_(sheet, 2, headers.length);
    sheet.appendRow(headers);
    shouldFormat = true;
  }
  if (shouldFormat) {
    formatSheetBeautifully_(sheet, isMail ? 'mailLogs' : 'attendance');
    applyManagedSheetAutoState_(sheet, isMail ? 'mail' : 'att');
  }
  return sheet;
}

function formatSheetBeautifully_(sheet, type) {
  if (!sheet) return;
  const isMail = type === 'mailLogs';
  const headers = isMail ? ATT_CONFIG.MAIL_LOG_HEADERS : ATT_CONFIG.ATTENDANCE_HEADERS;
  const widths = isMail ? ATT_CONFIG.MAIL_LOG_COL_WIDTHS : ATT_CONFIG.ATTENDANCE_COL_WIDTHS;
  const colCount = headers.length;
  const headerColor = isMail ? '#0369a1' : '#064e3b';
  const borderColor = isMail ? '#0284c7' : '#047857';
  const tabHex = isMail ? '#0284c7' : '#059669';
  const lastRow = Math.max(sheet.getLastRow(), 1);
  ensureSheetGridCapacity_(sheet, Math.max(lastRow, 2), colCount);

  try { sheet.setTabColor(tabHex); } catch (_) {}

  // Clean headers & freeze top row
  sheet.setFrozenRows(1);
  const headerRange = sheet.getRange(1, 1, 1, colCount);
  headerRange
    .setValues([headers])
    .setBackground(headerColor)
    .setFontColor('#ffffff')
    .setFontFamily('Arial')
    .setFontSize(10)
    .setFontWeight('bold')
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle')
    .setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP)
    .setBorder(true, true, true, true, true, true, borderColor, SpreadsheetApp.BorderStyle.SOLID);
  sheet.setRowHeight(1, 34);

  // Tailored column widths
  for (let c = 0; c < widths.length; c++) {
    sheet.setColumnWidth(c + 1, widths[c]);
  }

  // Alternating row shading (zebra striping) extending across table
  const bandings = sheet.getBandings();
  for (let b = 0; b < bandings.length; b++) {
    bandings[b].remove();
  }
  const bandingRows = Math.max(lastRow, 2);
  const bandRange = sheet.getRange(1, 1, bandingRows, colCount);
  const banding = bandRange.applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, true, false);
  banding
    .setHeaderRowColor(headerColor)
    .setFirstRowColor('#ffffff')
    .setSecondRowColor('#f8fafc');

  // Re-ensure crisp white header text after banding
  headerRange.setFontColor('#ffffff').setFontWeight('bold');

  // Style existing data rows
  if (lastRow > 1) {
    styleDataRange_(sheet, 2, lastRow - 1, type);
  }

  // Conditional status badge colors
  sheet.clearConditionalFormatRules();
  const statusCol = isMail ? 11 : 8;
  const statusRange = sheet.getRange(2, statusCol, Math.max(sheet.getMaxRows() - 1, 1), 1);
  const rules = [];
  if (isMail) {
    rules.push(
      SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo('SENT')
        .setBackground('#dcfce7')
        .setFontColor('#166534')
        .setBold(true)
        .setRanges([statusRange])
        .build(),
      SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo('DRAFT_OPENED')
        .setBackground('#fef3c7')
        .setFontColor('#92400e')
        .setBold(true)
        .setRanges([statusRange])
        .build()
    );
  } else {
    rules.push(
      SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo('CHECKED_IN')
        .setBackground('#dcfce7')
        .setFontColor('#166534')
        .setBold(true)
        .setRanges([statusRange])
        .build(),
      SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo('CHECKED_OUT')
        .setBackground('#e0f2fe')
        .setFontColor('#075985')
        .setBold(true)
        .setRanges([statusRange])
        .build(),
      SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo('AUTO_STOPPED')
        .setBackground('#fee2e2')
        .setFontColor('#b91c1c')
        .setBold(true)
        .setRanges([statusRange])
        .build()
    );
  }
  sheet.setConditionalFormatRules(rules);

  // Clean header filter
  try {
    const existingFilter = sheet.getFilter();
    if (existingFilter) existingFilter.remove();
    sheet.getRange(1, 1, lastRow, colCount).createFilter();
  } catch (_) {
    // Ignore filter errors if concurrent filter exists
  }
}

function styleLiveRow_(sheet, rowNum, type) {
  if (!sheet || !rowNum || rowNum < 2) return;
  try {
    styleDataRange_(sheet, rowNum, 1, type);
  } catch (_) {
    // Non-blocking row polish
  }
}

function styleDataRange_(sheet, startRow, numRows, type) {
  if (!sheet || numRows < 1) return;
  const isMail = type === 'mailLogs';
  const colCount = isMail ? ATT_CONFIG.MAIL_LOG_HEADERS.length : ATT_CONFIG.ATTENDANCE_HEADERS.length;

  const range = sheet.getRange(startRow, 1, numRows, colCount);
  range
    .setFontFamily('Arial')
    .setFontSize(10)
    .setFontColor('#0f172a')
    .setFontWeight('normal')
    .setVerticalAlignment('middle')
    .setBorder(true, true, true, true, true, true, '#e2e8f0', SpreadsheetApp.BorderStyle.SOLID);

  sheet.setRowHeights(startRow, numRows, 28);

  if (isMail) {
    sheet.getRange(startRow, 1, numRows, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP).setFontColor('#64748b').setFontSize(9);
    sheet.getRange(startRow, 2, numRows, 1).setHorizontalAlignment('center').setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
    sheet.getRange(startRow, 3, numRows, 1).setHorizontalAlignment('center').setNumberFormat('@').setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP).setFontWeight('bold');
    sheet.getRange(startRow, 4, numRows, 1).setHorizontalAlignment('left').setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
    sheet.getRange(startRow, 5, numRows, 1).setHorizontalAlignment('center').setFontWeight('bold');
    sheet.getRange(startRow, 6, numRows, 4).setHorizontalAlignment('left').setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
    sheet.getRange(startRow, 10, numRows, 1).setHorizontalAlignment('center').setNumberFormat('0');
    sheet.getRange(startRow, 11, numRows, 1).setHorizontalAlignment('center').setFontWeight('bold');
    return;
  }

  // Attendance column styling
  sheet.getRange(startRow, 1, numRows, 2).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP).setFontColor('#64748b').setFontSize(9);
  sheet.getRange(startRow, 3, numRows, 1).setHorizontalAlignment('center').setNumberFormat('@').setFontWeight('bold');
  sheet.getRange(startRow, 4, numRows, 2).setHorizontalAlignment('left').setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
  sheet.getRange(startRow, 6, numRows, 2).setHorizontalAlignment('center').setNumberFormat('@');
  sheet.getRange(startRow, 8, numRows, 1).setHorizontalAlignment('center').setFontWeight('bold');
  sheet.getRange(startRow, 9, numRows, 2).setHorizontalAlignment('center').setNumberFormat('@');
  sheet.getRange(startRow, 11, numRows, 2).setHorizontalAlignment('left').setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
  sheet.getRange(startRow, 13, numRows, 2).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP).setFontColor('#64748b').setFontSize(9);
  sheet.getRange(startRow, 15, numRows, 4).setHorizontalAlignment('right').setNumberFormat('0.00000').setFontSize(9);
  sheet.getRange(startRow, 19, numRows, 2).setHorizontalAlignment('left').setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP).setFontColor('#0369a1').setFontSize(9);
}

function ensureAttendancePhotoHeaders_(sheet) {
  if (!sheet) return;
  try {
    const h19 = String(sheet.getRange(1, 19).getValue() || '').trim();
    const h20 = String(sheet.getRange(1, 20).getValue() || '').trim();
    if (!h19) sheet.getRange(1, 19).setValue('In Photo URL').setFontWeight('bold');
    if (!h20) sheet.getRange(1, 20).setValue('Out Photo URL').setFontWeight('bold');
  } catch (_) {
    // Ignore header check errors
  }
}

function getOrCreateSubfolder_(parentFolder, name) {
  const it = parentFolder.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parentFolder.createFolder(name);
}

function getAttendanceMonthFolder_(dateKey) {
  const root = DriveApp.getFolderById(ATT_CONFIG.PHOTO_FOLDER_ID);
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let year = '';
  let monthIdx = -1;

  const clean = String(dateKey || '').trim();
  const m = clean.match(/^(\d{4})-(\d{2})/);
  if (m) {
    year = m[1];
    monthIdx = parseInt(m[2], 10) - 1;
  } else {
    const now = new Date();
    year = Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'yyyy');
    monthIdx = parseInt(Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'MM'), 10) - 1;
  }

  const monLabel = (monthIdx >= 0 && monthIdx < 12 ? monthNames[monthIdx] : 'Jan') + '_' + year;
  const yearFolder = getOrCreateSubfolder_(root, year);
  return getOrCreateSubfolder_(yearFolder, monLabel);
}

function saveAttendancePhoto_(base64Data, fileName, dateKey) {
  if (!base64Data || !ATT_CONFIG.PHOTO_FOLDER_ID) return '';
  try {
    const clean = String(base64Data).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
    if (!clean) return '';
    const blob = Utilities.newBlob(
      Utilities.base64Decode(clean),
      'image/jpeg',
      fileName || ('ATT_' + Date.now() + '.jpg')
    );
    const folder = getAttendanceMonthFolder_(dateKey);
    const file = folder.createFile(blob);
    // Individual file is VIEW-ONLY via link while parent folders stay Restricted
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return 'https://drive.google.com/uc?export=view&id=' + file.getId();
  } catch (err) {
    Logger.log('Photo save warning: ' + (err && err.message ? err.message : err));
    return '';
  }
}

function handleSync_() {
  const tabs = getOrCreateSheets_();

  const attendance = readRowsAsObjects_(tabs.attendance, function (r) {
    const inLat = r[14] !== '' && r[14] !== undefined ? Number(r[14]) : null;
    const inLng = r[15] !== '' && r[15] !== undefined ? Number(r[15]) : null;
    const outLat = r[16] !== '' && r[16] !== undefined ? Number(r[16]) : null;
    const outLng = r[17] !== '' && r[17] !== undefined ? Number(r[17]) : null;
    return {
      id: r[0],
      personnelId: r[1],
      personnelCode: r[2],
      personnelName: r[3],
      dutyPost: r[4],
      dateKey: r[5],
      monthKey: r[6],
      status: r[7] || 'CHECKED_IN',
      checkInTime: r[8] || '',
      checkOutTime: r[9] || '',
      checkInNote: r[10] || '',
      checkOutNote: r[11] || '',
      createdAt: r[12] || '',
      updatedAt: r[13] || '',
      checkInLat: inLat !== null && !isNaN(inLat) ? inLat : null,
      checkInLng: inLng !== null && !isNaN(inLng) ? inLng : null,
      checkOutLat: outLat !== null && !isNaN(outLat) ? outLat : null,
      checkOutLng: outLng !== null && !isNaN(outLng) ? outLng : null,
      checkInPhotoUrl: r[18] || '',
      checkOutPhotoUrl: r[19] || ''
    };
  }).reverse();

  return {
    ok: true,
    attendance: attendance,
    records: attendance,
    syncedAt: new Date().toISOString()
  };
}

function handleCheckIn_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const code = cleanStr_(payload.personnelCode, 32);
    const name = cleanStr_(payload.personnelName, 100);
    const post = cleanStr_(payload.dutyPost, 100);
    const note = cleanStr_(payload.note, 300);
    const personnelId = cleanStr_(payload.personnelId, 64) || sanitizeKey_(code);

    if (code.length < 2 || name.length < 2 || post.length < 2) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Officer Code, Name, and Duty Post are required.' };
    }

    const now = new Date();
    const dateKey = cleanStr_(payload.dateKey, 16) || Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'yyyy-MM-dd');
    const monthKey = dateKey.slice(0, 7);
    const timeLabel = Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'hh:mm a');
    const nowIso = now.toISOString();

    const rows = tabs.attendance.getLastRow() > 1
      ? tabs.attendance.getRange(2, 1, tabs.attendance.getLastRow() - 1, 10).getDisplayValues()
      : [];

    for (let i = 0; i < rows.length; i++) {
      const existingCode = String(rows[i][2] || '').trim().toLowerCase();
      const existingStatus = String(rows[i][7] || '').trim().toUpperCase();
      const existingOut = String(rows[i][9] || '').trim();
      if (existingCode === code.toLowerCase() && existingStatus === 'CHECKED_IN' && !existingOut) {
        return {
          ok: false,
          code: 'ACTIVE_SHIFT_EXISTS',
          message: 'An open duty shift is already active for ' + code + '.'
        };
      }
    }

    const inLat = typeof payload.lat === 'number' && !isNaN(payload.lat) ? payload.lat : '';
    const inLng = typeof payload.lng === 'number' && !isNaN(payload.lng) ? payload.lng : '';
    const id = cleanStr_(payload.attendanceId, 80) || ('ATT_' + sanitizeKey_(code) + '_' + dateKey.replace(/-/g, '') + '_' + now.getTime());
    const inPhotoUrl = payload.photoBase64
      ? saveAttendancePhoto_(payload.photoBase64, sanitizeKey_(code) + '_' + dateKey + '_IN.jpg', dateKey)
      : '';
    const newRow = tabs.attendance.getLastRow() + 1;
    ensureSheetGridCapacity_(tabs.attendance, newRow, ATT_CONFIG.ATTENDANCE_HEADERS.length);
    tabs.attendance.getRange(newRow, 3).setNumberFormat('@');
    tabs.attendance.getRange(newRow, 6, 1, 2).setNumberFormat('@');
    tabs.attendance.getRange(newRow, 9, 1, 2).setNumberFormat('@');
    tabs.attendance.getRange(newRow, 1, 1, 20).setValues([[
      id, personnelId, code, name, post, dateKey, monthKey,
      'CHECKED_IN', timeLabel, '', note, '', nowIso, nowIso,
      inLat, inLng, '', '', inPhotoUrl, ''
    ]]);
    styleLiveRow_(tabs.attendance, newRow, 'attendance');
    SpreadsheetApp.flush();

    return {
      ok: true,
      record: {
        id: id,
        personnelId: personnelId,
        personnelCode: code,
        personnelName: name,
        dutyPost: post,
        dateKey: dateKey,
        monthKey: monthKey,
        status: 'CHECKED_IN',
        checkInTime: timeLabel,
        checkOutTime: '',
        checkInNote: note,
        checkOutNote: '',
        checkInLat: inLat === '' ? null : inLat,
        checkInLng: inLng === '' ? null : inLng,
        checkOutLat: null,
        checkOutLng: null,
        checkInPhotoUrl: inPhotoUrl,
        checkOutPhotoUrl: '',
        createdAt: nowIso,
        updatedAt: nowIso
      }
    };
  } finally {
    lock.releaseLock();
  }
}

function handleCheckOut_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const attendanceId = cleanStr_(payload.attendanceId, 80);
    const note = cleanStr_(payload.note, 300);
    if (!attendanceId) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Attendance ID is required.' };
    }

    const lastRow = tabs.attendance.getLastRow();
    if (lastRow < 2) {
      return { ok: false, code: 'NOT_FOUND', message: 'Attendance record not found.' };
    }

    const rows = tabs.attendance.getRange(2, 1, lastRow - 1, 10).getDisplayValues();
    let targetRow = -1;
    let existingStatus = '';
    let existingOut = '';
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim() === attendanceId) {
        targetRow = i + 2;
        existingStatus = String(rows[i][7] || '').trim().toUpperCase();
        existingOut = String(rows[i][9] || '').trim();
        break;
      }
    }
    if (targetRow === -1) {
      return { ok: false, code: 'NOT_FOUND', message: 'Attendance record not found.' };
    }
    if (existingStatus === 'CHECKED_OUT' && existingOut) {
      return {
        ok: false,
        code: 'ALREADY_CHECKED_OUT',
        message: 'This shift is already checked out at ' + existingOut + '.'
      };
    }

    const now = new Date();
    const timeLabel = Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'hh:mm a');
    const nowIso = now.toISOString();

    const outLat = typeof payload.lat === 'number' && !isNaN(payload.lat) ? payload.lat : '';
    const outLng = typeof payload.lng === 'number' && !isNaN(payload.lng) ? payload.lng : '';

    const rowDateKey = String(tabs.attendance.getRange(targetRow, 6).getDisplayValue() || '').trim();
    const outPhotoUrl = payload.photoBase64
      ? saveAttendancePhoto_(payload.photoBase64, sanitizeKey_(attendanceId) + '_OUT.jpg', rowDateKey)
      : '';

    tabs.attendance.getRange(targetRow, 8).setValue('CHECKED_OUT');
    tabs.attendance.getRange(targetRow, 10).setNumberFormat('@').setValue(timeLabel);
    if (note) {
      tabs.attendance.getRange(targetRow, 12).setValue(note);
    }
    tabs.attendance.getRange(targetRow, 14).setValue(nowIso);
    if (outLat !== '' && outLng !== '') {
      tabs.attendance.getRange(targetRow, 17).setValue(outLat);
      tabs.attendance.getRange(targetRow, 18).setValue(outLng);
    }
    if (outPhotoUrl) {
      tabs.attendance.getRange(targetRow, 20).setValue(outPhotoUrl);
    }
    styleLiveRow_(tabs.attendance, targetRow, 'attendance');
    SpreadsheetApp.flush();

    return {
      ok: true,
      id: attendanceId,
      checkOutTime: timeLabel,
      checkOutLat: outLat === '' ? null : outLat,
      checkOutLng: outLng === '' ? null : outLng,
      checkOutPhotoUrl: outPhotoUrl,
      updatedAt: nowIso
    };
  } finally {
    lock.releaseLock();
  }
}

function handleAutoStop_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const attendanceId = cleanStr_(payload.attendanceId, 80);
    if (!attendanceId) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Attendance ID is required.' };
    }

    const lastRow = tabs.attendance.getLastRow();
    if (lastRow < 2) {
      return { ok: false, code: 'NOT_FOUND', message: 'Attendance record not found.' };
    }

    const rows = tabs.attendance.getRange(2, 1, lastRow - 1, 10).getDisplayValues();
    let targetRow = -1;
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim() === attendanceId) {
        targetRow = i + 2;
        if (String(rows[i][9] || '').trim()) {
          return { ok: true, id: attendanceId, alreadyStopped: true };
        }
        break;
      }
    }
    if (targetRow === -1) {
      return { ok: false, code: 'NOT_FOUND', message: 'Attendance record not found.' };
    }

    const nowIso = new Date().toISOString();
    tabs.attendance.getRange(targetRow, 8).setValue('AUTO_STOPPED');
    tabs.attendance.getRange(targetRow, 12).setValue('Missing Out');
    tabs.attendance.getRange(targetRow, 14).setValue(nowIso);
    styleLiveRow_(tabs.attendance, targetRow, 'attendance');
    SpreadsheetApp.flush();

    return {
      ok: true,
      id: attendanceId,
      status: 'AUTO_STOPPED',
      updatedAt: nowIso
    };
  } finally {
    lock.releaseLock();
  }
}

function handleUpsertRecord_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const rec = (payload && payload.record && typeof payload.record === 'object') ? payload.record : payload;
    const id = cleanStr_(rec.id || rec.attendanceId, 80);
    const code = cleanStr_(rec.personnelCode, 32);
    if (!id || !code) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Record ID and Personnel Code are required.' };
    }

    const personnelId = cleanStr_(rec.personnelId, 64) || sanitizeKey_(code);
    const name = cleanStr_(rec.personnelName, 100);
    const post = cleanStr_(rec.dutyPost, 100);
    const dateKey = cleanStr_(rec.dateKey, 16);
    const monthKey = cleanStr_(rec.monthKey || dateKey.slice(0, 7), 12);
    const status = cleanStr_(rec.status, 24) || 'CHECKED_IN';
    const checkInTime = cleanStr_(rec.checkInTime, 30);
    const checkOutTime = cleanStr_(rec.checkOutTime, 30);
    const checkInNote = cleanStr_(rec.checkInNote, 300);
    const checkOutNote = cleanStr_(rec.checkOutNote, 300);
    const createdAt = cleanStr_(rec.createdAt, 50) || new Date().toISOString();
    const updatedAt = cleanStr_(rec.updatedAt, 50) || new Date().toISOString();
    const inLat = typeof rec.checkInLat === 'number' && !isNaN(rec.checkInLat) ? rec.checkInLat : '';
    const inLng = typeof rec.checkInLng === 'number' && !isNaN(rec.checkInLng) ? rec.checkInLng : '';
    const outLat = typeof rec.checkOutLat === 'number' && !isNaN(rec.checkOutLat) ? rec.checkOutLat : '';
    const outLng = typeof rec.checkOutLng === 'number' && !isNaN(rec.checkOutLng) ? rec.checkOutLng : '';
    const inPhotoUrl = cleanStr_(rec.checkInPhotoUrl, 500);
    const outPhotoUrl = cleanStr_(rec.checkOutPhotoUrl, 500);

    const lastRow = tabs.attendance.getLastRow();
    let targetRow = -1;
    if (lastRow >= 2) {
      const ids = tabs.attendance.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
      for (let i = 0; i < ids.length; i++) {
        if (String(ids[i][0] || '').trim() === id) {
          targetRow = i + 2;
          break;
        }
      }
    }

    const rowValues = [
      id, personnelId, code, name, post, dateKey, monthKey,
      status, checkInTime, checkOutTime, checkInNote, checkOutNote,
      createdAt, updatedAt, inLat, inLng, outLat, outLng, inPhotoUrl, outPhotoUrl
    ];

    const writeRow = targetRow === -1 ? (tabs.attendance.getLastRow() + 1) : targetRow;
    ensureSheetGridCapacity_(tabs.attendance, writeRow, rowValues.length);
    tabs.attendance.getRange(writeRow, 3).setNumberFormat('@');
    tabs.attendance.getRange(writeRow, 6, 1, 2).setNumberFormat('@');
    tabs.attendance.getRange(writeRow, 9, 1, 2).setNumberFormat('@');
    tabs.attendance.getRange(writeRow, 1, 1, rowValues.length).setValues([rowValues]);
    styleLiveRow_(tabs.attendance, writeRow, 'attendance');
    SpreadsheetApp.flush();
    return { ok: true, id: id };
  } finally {
    lock.releaseLock();
  }
}


function handleSendAttendanceReportEmail_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const toList = normalizeEmailList_(payload.toList, payload.to);
    const ccList = normalizeEmailList_(payload.ccList, payload.cc);
    const bccList = normalizeEmailList_(payload.bccList, payload.bcc);

    if (toList.length === 0) {
      return {
        ok: false,
        code: 'INVALID_RECIPIENT',
        message: 'At least one valid To email address is required.'
      };
    }

    const remainingQuota = getSafeRemainingMailQuota_();
    if (remainingQuota !== null && remainingQuota < 1) {
      return {
        ok: false,
        code: 'QUOTA_EXCEEDED',
        message: 'Daily Gmail/Apps Script email limit reached. Try again tomorrow.'
      };
    }

    const rawFormat = String(payload.format || 'pdf').trim().toLowerCase();
    const format = (rawFormat === 'doc' || rawFormat === 'csv') ? rawFormat : 'pdf';
    const reportMode = String(payload.reportMode || 'combined').trim().toLowerCase() === 'individual'
      ? 'individual'
      : 'combined';
    const reportTitle = cleanStr_(payload.reportTitle, 140) || 'Branch Attendance Report';
    const individualDocTitle = cleanStr_(payload.individualDocTitle, 140) || 'User Monthly Attendance Report';
    const scopeName = cleanStr_(payload.scopeName, 120) || 'All Personnel';
    const scopeCode = cleanStr_(payload.scopeCode, 60) || 'Branch-Wide';
    const scopeZone = cleanStr_(payload.scopeZone, 80) || 'All Zones';
    const periodLabel = cleanStr_(payload.periodLabel, 80) || 'Current Period';
    const senderUser = cleanStr_(payload.senderUser, 80) || 'admin';
    const senderName = cleanStr_(payload.senderName, 120) || '';
    const subject = cleanStr_(payload.subject, 200) || (reportTitle + ' - ' + scopeName + ' (' + periodLabel + ')');
    const summary = (payload.summary && typeof payload.summary === 'object') ? payload.summary : {};
    const records = Array.isArray(payload.records) ? payload.records : [];
    const officerGroups = Array.isArray(payload.officerGroups) ? payload.officerGroups : [];
    const textBody = String(payload.textBody || '').trim() || buildPlainReportBody_({
      reportTitle, scopeName, scopeCode, scopeZone, periodLabel, summary, records
    });

    const rawLogo = String(payload.logoDataUrl || '').trim();
    const logoDataUrl =
      /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(rawLogo) && rawLogo.length <= 120000
        ? rawLogo
        : '';

    const slugScope = sanitizeKey_(scopeCode || scopeName || 'All_Users');
    const slugPeriod = sanitizeKey_(periodLabel || 'Report');
    const baseName = 'G4S_Admin_Attendance_' + slugScope + '_' + slugPeriod;

    const thumbCache = {};
    const attachmentPhotoState = { embeddedCount: 0, maxPhotos: 50 };
    const attachments = [];
    const attachPerOfficer = reportMode === 'individual' && officerGroups.length > 1;

    if (attachPerOfficer) {
      const usedBaseNames = {};
      for (let gIdx = 0; gIdx < officerGroups.length; gIdx++) {
        const g = officerGroups[gIdx] || {};
        const gRecords = Array.isArray(g.records) ? g.records : [];
        if (gRecords.length === 0) continue;

        const gName = cleanStr_(g.name, 120) || 'Officer';
        const gCode = cleanStr_(g.code, 60);
        const gScopeCode = gCode ? ('CL# ' + gCode) : '--';
        const gZone = cleanStr_(g.zone, 80) || scopeZone;
        const gSummary = (g.summary && typeof g.summary === 'object') ? g.summary : {
          officerCount: 1,
          shiftCount: gRecords.length,
          completedCount: 0,
          totalHoursFormatted: '0h 00m',
          exceptionCount: 0
        };
        const gSlugUser = sanitizeKey_(gName + (gCode ? ('_' + gCode) : ''));
        let gBaseName = gSlugUser + '_G4S_Attendance_' + slugPeriod;
        if (usedBaseNames[gBaseName]) {
          usedBaseNames[gBaseName] += 1;
          gBaseName = gBaseName + '_' + usedBaseNames[gBaseName];
        } else {
          usedBaseNames[gBaseName] = 1;
        }

        attachments.push(buildReportAttachmentBlob_({
          format,
          baseName: gBaseName,
          reportTitle: individualDocTitle,
          scopeName: gName,
          scopeCode: gScopeCode,
          scopeZone: gZone,
          periodLabel,
          logoDataUrl,
          summary: gSummary,
          records: gRecords,
          thumbCache,
          photoState: attachmentPhotoState
        }));
      }
    }

    if (attachments.length === 0) {
      attachments.push(buildReportAttachmentBlob_({
        format,
        baseName,
        reportTitle,
        scopeName,
        scopeCode,
        scopeZone,
        periodLabel,
        logoDataUrl,
        summary,
        records,
        thumbCache,
        photoState: attachmentPhotoState
      }));
    }

    const attachmentNames = attachments.map(function (b) { return b.getName(); });
    const htmlBody = buildEmailReportHtml_({
      reportTitle,
      scopeName,
      scopeCode,
      scopeZone,
      periodLabel,
      logoDataUrl,
      summary,
      recordsCount: records.length,
      attachmentNames: attachmentNames
    });

    const mailOptions = {
      to: toList.join(','),
      subject: subject,
      body: textBody,
      htmlBody: htmlBody,
      name: 'G4S Cumilla Attendance Admin (Do Not Reply)',
      attachments: attachments
    };
    if (ccList.length > 0) {
      mailOptions.cc = ccList.join(',');
    }
    if (bccList.length > 0) {
      mailOptions.bcc = bccList.join(',');
    }

    MailApp.sendEmail(mailOptions);

    const now = new Date();
    const sentAtLabel = Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'yyyy-MM-dd hh:mm a');
    const logId = 'MAIL_' + now.getTime();
    const loggedFormat = attachments.length > 1
      ? (format.toUpperCase() + ' x' + attachments.length)
      : format.toUpperCase();
    tabs.mailLogs.appendRow([
      logId,
      sentAtLabel,
      senderUser,
      senderName,
      loggedFormat,
      toList.join(', '),
      ccList.join(', '),
      bccList.join(', '),
      subject,
      records.length,
      'SENT'
    ]);
    styleLiveRow_(tabs.mailLogs, tabs.mailLogs.getLastRow(), 'mailLogs');

    const prunedMailLogs = pruneOldMailLogs_(tabs.mailLogs, ATT_CONFIG.MAIL_RETENTION_DAYS);
    const prunedSentEmails = cleanupOldSentReportEmails_(ATT_CONFIG.MAIL_RETENTION_DAYS);
    SpreadsheetApp.flush();

    return {
      ok: true,
      id: logId,
      format: format.toUpperCase(),
      attachmentName: attachmentNames.join(', '),
      attachmentNames: attachmentNames,
      attachmentCount: attachments.length,
      recipientCount: toList.length + ccList.length + bccList.length,
      prunedMailLogs: prunedMailLogs,
      prunedSentEmails: prunedSentEmails,
      remainingQuota: getSafeRemainingMailQuota_()
    };
  } finally {
    lock.releaseLock();
  }
}

function handleLogMail_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const now = new Date();
    const sentAtLabel = Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'yyyy-MM-dd hh:mm a');
    const logId = cleanStr_(payload.id, 80) || ('MAIL_' + now.getTime());
    const senderUser = cleanStr_(payload.senderUser, 80) || 'admin';
    const senderName = cleanStr_(payload.senderName, 120) || '';
    const format = cleanStr_(payload.format || 'MAILTO', 20).toUpperCase();
    const toList = normalizeEmailList_(payload.toList, payload.to);
    const ccList = normalizeEmailList_(payload.ccList, payload.cc);
    const bccList = normalizeEmailList_(payload.bccList, payload.bcc);
    const subject = cleanStr_(payload.subject, 200) || 'Branch Attendance Report';
    const rowCount = typeof payload.rowCount === 'number' && !isNaN(payload.rowCount) ? payload.rowCount : 0;
    const status = cleanStr_(payload.status || 'DRAFT_OPENED', 30).toUpperCase();

    tabs.mailLogs.appendRow([
      logId,
      sentAtLabel,
      senderUser,
      senderName,
      format,
      toList.join(', '),
      ccList.join(', '),
      bccList.join(', '),
      subject,
      rowCount,
      status
    ]);
    styleLiveRow_(tabs.mailLogs, tabs.mailLogs.getLastRow(), 'mailLogs');
    pruneOldMailLogs_(tabs.mailLogs, ATT_CONFIG.MAIL_RETENTION_DAYS);
    SpreadsheetApp.flush();
    return { ok: true, id: logId };
  } finally {
    lock.releaseLock();
  }
}

function pruneOldMailLogs_(mailLogsSheet, retentionDays) {
  if (!mailLogsSheet) return 0;
  try {
    const lastRow = mailLogsSheet.getLastRow();
    if (lastRow < 2) return 0;
    const days = typeof retentionDays === 'number' && retentionDays > 0 ? retentionDays : 60;
    const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
    const rows = mailLogsSheet.getRange(2, 1, lastRow - 1, 2).getValues();
    const toDelete = [];

    for (let i = 0; i < rows.length; i++) {
      const rowNum = i + 2;
      const idStr = String(rows[i][0] || '').trim();
      const sentVal = rows[i][1];
      let rowMs = NaN;

      const idMatch = idStr.match(/^MAIL_(\d{10,15})$/);
      if (idMatch && idMatch[1]) {
        rowMs = Number(idMatch[1]);
      } else if (sentVal instanceof Date && !isNaN(sentVal.getTime())) {
        rowMs = sentVal.getTime();
      } else if (sentVal) {
        const parsed = Date.parse(String(sentVal).trim());
        if (!isNaN(parsed)) rowMs = parsed;
      }

      if (!isNaN(rowMs) && rowMs < cutoffMs) {
        toDelete.push(rowNum);
      }
    }

    if (toDelete.length === 0) return 0;
    toDelete.sort(function (a, b) { return b - a; });
    for (let j = 0; j < toDelete.length; j++) {
      mailLogsSheet.deleteRow(toDelete[j]);
    }
    return toDelete.length;
  } catch (_) {
    return 0;
  }
}

function cleanupOldSentReportEmails_(retentionDays) {
  try {
    if (typeof GmailApp === 'undefined') return 0;
    const days = typeof retentionDays === 'number' && retentionDays > 0 ? retentionDays : 60;
    const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
    const query = 'in:sent older_than:' + days + 'd ("G4S Secure Solutions" OR "Branch Attendance Report" OR "User Monthly Attendance Report")';
    const threads = GmailApp.search(query, 0, 50);
    let trashedCount = 0;

    for (let t = 0; t < threads.length; t++) {
      const messages = threads[t].getMessages();
      for (let m = 0; m < messages.length; m++) {
        const msg = messages[m];
        const msgDate = msg.getDate();
        if (!msgDate || msgDate.getTime() >= cutoffMs) continue;
        const subj = String(msg.getSubject() || '');
        const body = String(msg.getPlainBody() || '');
        const isPortalReport =
          body.indexOf('G4S Secure Solutions') !== -1 ||
          body.indexOf('G4S Cumilla Attendance Admin') !== -1 ||
          subj.indexOf('Attendance Report') !== -1;
        if (isPortalReport) {
          msg.moveToTrash();
          trashedCount++;
        }
      }
    }
    return trashedCount;
  } catch (_) {
    return 0;
  }
}

function normalizeEmailList_(arrVal, strVal) {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const rawItems = [];
  if (Array.isArray(arrVal)) {
    for (let i = 0; i < arrVal.length; i++) {
      rawItems.push(String(arrVal[i] || ''));
    }
  }
  if (typeof strVal === 'string' && strVal.trim()) {
    const split = strVal.split(/[\s,;]+/);
    for (let j = 0; j < split.length; j++) {
      rawItems.push(split[j]);
    }
  }
  const seen = {};
  const result = [];
  for (let k = 0; k < rawItems.length; k++) {
    const clean = String(rawItems[k] || '').trim();
    const lower = clean.toLowerCase();
    if (clean && emailRegex.test(clean) && !seen[lower]) {
      seen[lower] = true;
      result.push(clean);
    }
  }
  return result;
}

function getSafeRemainingMailQuota_() {
  try {
    return MailApp.getRemainingDailyQuota();
  } catch (_) {
    return null;
  }
}

function extractDriveFileId_(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url || url.indexOf('data:image/') === 0) return '';
  const m =
    url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    url.match(/[?&]id=([a-zA-Z0-9_-]+)/) ||
    url.match(/\/d\/([a-zA-Z0-9_-]+)/);
  return m && m[1] ? m[1] : '';
}

function getDriveThumbDataUrl_(rawUrl, cacheMap) {
  const url = String(rawUrl || '').trim();
  if (!url) return '';
  if (url.indexOf('data:image/') === 0) return url;
  const fileId = extractDriveFileId_(url);
  if (!fileId) return '';
  if (cacheMap && cacheMap[fileId] !== undefined) return cacheMap[fileId];
  let result = '';
  try {
    const file = DriveApp.getFileById(fileId);
    const blob = file.getThumbnail() || file.getBlob();
    if (blob) {
      const bytes = blob.getBytes();
      if (bytes && bytes.length > 0 && bytes.length <= 400000) {
        const mime = blob.getContentType() || 'image/png';
        result = 'data:' + mime + ';base64,' + Utilities.base64Encode(bytes);
      }
    }
  } catch (_) {
    result = '';
  }
  if (cacheMap) cacheMap[fileId] = result;
  return result;
}

function buildReportAttachmentBlob_(opts) {
  if (opts.format === 'csv') {
    const header = ['SL', 'Date', 'CL#', 'Officer Name', 'Zone', 'In Time', 'Out Time', 'Total Duty', 'Remarks'];
    const lines = [header.map(escapeCsvCell_).join(',')];
    for (let i = 0; i < opts.records.length; i++) {
      const r = opts.records[i] || {};
      lines.push([
        i + 1,
        r.dateKey || '',
        r.personnelCode || '',
        r.personnelName || '',
        r.dutyPost || '',
        r.checkInTime || '',
        r.checkOutTime || '',
        r.dutyHours || '',
        r.remarks || ''
      ].map(escapeCsvCell_).join(','));
    }
    return Utilities.newBlob('\uFEFF' + lines.join('\r\n'), 'text/csv', opts.baseName + '.csv');
  }

  if (opts.format === 'doc') {
    const docHtml = buildReportHtmlDocument_({
      reportTitle: opts.reportTitle,
      scopeName: opts.scopeName,
      scopeCode: opts.scopeCode,
      scopeZone: opts.scopeZone,
      periodLabel: opts.periodLabel,
      logoDataUrl: opts.logoDataUrl || '',
      summary: opts.summary,
      records: opts.records,
      forWord: true,
      thumbCache: opts.thumbCache,
      photoState: opts.photoState
    });
    return Utilities.newBlob('\ufeff' + docHtml, 'application/msword', opts.baseName + '.doc');
  }

  const pdfHtml = buildReportHtmlDocument_({
    reportTitle: opts.reportTitle,
    scopeName: opts.scopeName,
    scopeCode: opts.scopeCode,
    scopeZone: opts.scopeZone,
    periodLabel: opts.periodLabel,
    logoDataUrl: opts.logoDataUrl || '',
    summary: opts.summary,
    records: opts.records,
    forWord: false,
    thumbCache: opts.thumbCache,
    photoState: opts.photoState
  });
  return Utilities.newBlob(pdfHtml, 'text/html', opts.baseName + '.html')
    .getAs('application/pdf')
    .setName(opts.baseName + '.pdf');
}

function buildEmailReportHtml_(opts) {
  const s = opts.summary || {};
  const officerCount = s.officerCount !== undefined ? s.officerCount : 0;
  const shiftCount = s.shiftCount !== undefined ? s.shiftCount : (opts.recordsCount || 0);
  const completedCount = s.completedCount !== undefined ? s.completedCount : 0;
  const totalHours = s.totalHoursFormatted || '0h 00m';
  const exceptions = s.exceptionCount !== undefined ? s.exceptionCount : 0;
  const nowStr = Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm a');

  const logoHtml = '<div style="display:inline-block;padding:8px 16px;background:#ce1126;color:#ffffff;font-weight:bold;font-size:16px;letter-spacing:1.5px;border-radius:4px;text-align:center;font-family:Arial,sans-serif;">G4S</div>';

  const attachmentList = Array.isArray(opts.attachmentNames) ? opts.attachmentNames : [];
  let attachmentDisplayHtml = '';
  if (attachmentList.length > 0) {
    attachmentDisplayHtml = '<div style="border:1px solid #a7f3d0;background:#ecfdf5;color:#065f46;padding:10px 12px;border-radius:6px;margin-bottom:14px;font-size:11px;">' +
      '<strong>Attached Reports (' + attachmentList.length + '):</strong>' +
      '<ul style="margin:6px 0 0 16px;padding:0;list-style-type:disc;">';
    for (let ai = 0; ai < attachmentList.length; ai++) {
      attachmentDisplayHtml += '<li style="margin:2px 0;"><strong>' + escapeHtml_(attachmentList[ai]) + '</strong></li>';
    }
    attachmentDisplayHtml += '</ul></div>';
  } else {
    attachmentDisplayHtml = '<div style="border:1px solid #a7f3d0;background:#ecfdf5;color:#065f46;padding:10px 12px;border-radius:6px;margin-bottom:14px;font-size:11px;">' +
      '<strong>Attachment Notice:</strong> The attendance report document is attached to this email.' +
      '</div>';
  }

  return '<!DOCTYPE html><html>' +
    '<head><meta charset="utf-8"><title>' + escapeHtml_(opts.reportTitle) + '</title></head>' +
    '<body style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;margin:20px;font-size:12px;">' +
      '<table style="width:100%;border-collapse:collapse;border-bottom:2px solid #065f46;margin-bottom:14px;">' +
        '<tr>' +
          '<td style="vertical-align:top;padding-bottom:10px;">' +
            '<div style="font-size:11px;font-weight:bold;color:#065f46;letter-spacing:0.4px;">G4S Secure Solutions · Cumilla Branch</div>' +
            '<div style="font-size:16px;font-weight:bold;color:#0f172a;margin-top:3px;">' + escapeHtml_(opts.reportTitle) + '</div>' +
            '<div style="font-size:11px;color:#475569;margin-top:3px;">Period: ' + escapeHtml_(opts.periodLabel) + '</div>' +
          '</td>' +
          '<td style="text-align:right;vertical-align:top;padding-bottom:10px;width:100px;">' +
            logoHtml +
          '</td>' +
        '</tr>' +
      '</table>' +
      '<div style="border:1px solid #cbd5e1;background:#f8fafc;padding:12px;border-radius:6px;margin-bottom:14px;">' +
        '<div style="font-weight:bold;font-size:13px;color:#065f46;margin-bottom:6px;">Report Overview</div>' +
        '<table style="width:100%;border-collapse:collapse;font-size:11px;">' +
          '<tr>' +
            '<td style="padding:4px 0;"><strong>Scope:</strong> ' + escapeHtml_(opts.scopeName) + ' (' + escapeHtml_(opts.scopeCode) + ')</td>' +
            '<td style="padding:4px 0;"><strong>Zone:</strong> ' + escapeHtml_(opts.scopeZone) + '</td>' +
          '</tr>' +
          '<tr>' +
            '<td style="padding:4px 0;"><strong>Personnel:</strong> ' + escapeHtml_(officerCount) + '</td>' +
            '<td style="padding:4px 0;"><strong>Shifts:</strong> ' + escapeHtml_(shiftCount) + ' (Completed: ' + escapeHtml_(completedCount) + ')</td>' +
          '</tr>' +
          '<tr>' +
            '<td style="padding:4px 0;"><strong>Total Duty:</strong> ' + escapeHtml_(totalHours) + '</td>' +
            '<td style="padding:4px 0;"><strong>Exceptions:</strong> ' + escapeHtml_(exceptions) + '</td>' +
          '</tr>' +
        '</table>' +
      '</div>' +
      attachmentDisplayHtml +
      '<div style="border:1px solid #fde68a;background:#fffbeb;color:#92400e;padding:8px 10px;border-radius:4px;margin-bottom:12px;font-size:10.5px;">' +
        '<strong>Do Not Reply:</strong> This is an automated attendance report from G4S Cumilla Branch. Please do not reply to this email.' +
      '</div>' +
      '<p style="margin-top:10px;font-size:10px;color:#64748b;">Generated via G4S Cumilla Attendance Admin · ' + escapeHtml_(nowStr) + '</p>' +
    '</body></html>';
}

function buildReportHtmlDocument_(opts) {
  const s = opts.summary || {};
  const officerCount = s.officerCount !== undefined ? s.officerCount : 0;
  const shiftCount = s.shiftCount !== undefined ? s.shiftCount : opts.records.length;
  const completedCount = s.completedCount !== undefined ? s.completedCount : 0;
  const totalHours = s.totalHoursFormatted || '0h 00m';
  const exceptions = s.exceptionCount !== undefined ? s.exceptionCount : 0;
  const nowStr = Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm a');
  const thumbCache = opts.thumbCache || {};
  const photoState = opts.photoState || { embeddedCount: 0, maxPhotos: 40 };
  const maxPhotos = typeof photoState.maxPhotos === 'number' ? photoState.maxPhotos : 40;

  const renderRecordPicHtml = (rawUrl, label) => {
    const cleanUrl = String(rawUrl || '').trim();
    if (!cleanUrl) return '';
    let dataUrl = '';
    if (photoState.embeddedCount < maxPhotos) {
      dataUrl = getDriveThumbDataUrl_(cleanUrl, thumbCache);
      if (dataUrl) photoState.embeddedCount++;
    }
    if (dataUrl) {
      return '<img src="' + dataUrl + '" width="32" height="32" alt="' + escapeHtml_(label) + '" style="width:32px;height:32px;object-fit:cover;border:1px solid #94a3b8;vertical-align:middle;" />';
    }
    return '<a href="' + escapeHtml_(cleanUrl) + '" style="font-size:9px;color:#0369a1;text-decoration:underline;">' + escapeHtml_(label) + '</a>';
  };

  let rowsHtml = '';
  if (!opts.records || opts.records.length === 0) {
    rowsHtml = '<tr><td colspan="9" style="border:1px solid #cbd5e1;padding:12px;text-align:center;color:#64748b;">No attendance records for the selected filters.</td></tr>';
  } else {
    for (let i = 0; i < opts.records.length; i++) {
      const r = opts.records[i] || {};
      const officerStr = r.personnelCode
        ? (String(r.personnelName || 'Officer') + ' (' + r.personnelCode + ')')
        : String(r.personnelName || 'Officer');
      const picParts = [];
      const inPic = renderRecordPicHtml(r.checkInPhotoUrl, 'In');
      const outPic = renderRecordPicHtml(r.checkOutPhotoUrl, 'Out');
      if (inPic) picParts.push(inPic);
      if (outPic) picParts.push(outPic);
      const picCell = picParts.length > 0 ? picParts.join(' ') : '--';

      rowsHtml += '<tr>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;">' + (i + 1) + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(r.dateKey || '--') + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(officerStr) + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(r.dutyPost || '--') + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(r.checkInTime || '--') + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(r.checkOutTime || '--') + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(r.dutyHours || '--') + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:4px 6px;text-align:center;white-space:nowrap;">' + picCell + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(r.remarks || '--') + '</td>' +
        '</tr>';
    }
  }

  const htmlOpen = opts.forWord
    ? '<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">'
    : '<!DOCTYPE html><html>';

  const logoHtml = opts.logoDataUrl
    ? '<img src="' + opts.logoDataUrl + '" width="88" height="66" alt="G4S Logo" style="width:88px;height:66px;object-fit:contain;display:block;margin-left:auto;" />'
    : '<span style="display:inline-block;padding:5px 10px;background:#ce1126;color:#ffffff;font-weight:bold;font-size:14px;border-radius:4px;">G4S</span>';

  const attachmentList = Array.isArray(opts.attachmentNames) ? opts.attachmentNames : [];
  const attachmentBannerHtml = attachmentList.length > 1
    ? '<div style="border:1px solid #a7f3d0;background:#ecfdf5;color:#065f46;padding:8px 10px;border-radius:4px;margin-bottom:12px;font-size:11px;"><strong>Attached Individual Reports (' + attachmentList.length + '):</strong> ' + escapeHtml_(attachmentList.join(', ')) + '</div>'
    : '';

  return htmlOpen +
    '<head><meta charset="utf-8"><title>' + escapeHtml_(opts.reportTitle) + '</title>' +
    '<style>table{border-collapse:collapse;}thead{display:table-header-group;}tr{page-break-inside:avoid;break-inside:avoid;}</style>' +
    '</head>' +
    '<body style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;margin:24px;font-size:12px;">' +
      '<table style="width:100%;border-collapse:collapse;font-size:10.5px;">' +
        '<thead>' +
          '<tr>' +
            '<td colspan="9" style="padding:0;border:none;">' +
              '<table style="width:100%;border-collapse:collapse;border-bottom:2px solid #065f46;margin-bottom:14px;">' +
                '<tr>' +
                  '<td style="vertical-align:top;padding-bottom:10px;">' +
                    '<div style="font-size:11px;font-weight:bold;color:#065f46;letter-spacing:0.4px;">G4S Secure Solutions · Cumilla Branch</div>' +
                    '<div style="font-size:18px;font-weight:bold;color:#0f172a;margin-top:3px;">' + escapeHtml_(opts.reportTitle) + '</div>' +
                    '<div style="font-size:11px;color:#475569;margin-top:3px;">Period: ' + escapeHtml_(opts.periodLabel) + '</div>' +
                  '</td>' +
                  '<td style="text-align:right;vertical-align:top;padding-bottom:10px;width:110px;">' +
                    logoHtml +
                  '</td>' +
                '</tr>' +
              '</table>' +
              '<table style="width:100%;border-collapse:collapse;margin-bottom:14px;font-size:11px;">' +
                '<tr>' +
                  '<td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>Scope:</strong> ' + escapeHtml_(opts.scopeName) + '</td>' +
                  '<td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>CL#:</strong> ' + escapeHtml_(opts.scopeCode) + '</td>' +
                  '<td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>Zone:</strong> ' + escapeHtml_(opts.scopeZone) + '</td>' +
                '</tr>' +
                '<tr>' +
                  '<td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>Users:</strong> ' + escapeHtml_(officerCount) + '</td>' +
                  '<td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>Shifts:</strong> ' + escapeHtml_(shiftCount) + ' (Completed: ' + escapeHtml_(completedCount) + ')</td>' +
                  '<td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>Total Duty:</strong> ' + escapeHtml_(totalHours) + ' · <strong>Exceptions:</strong> ' + escapeHtml_(exceptions) + '</td>' +
                '</tr>' +
              '</table>' +
              attachmentBannerHtml +
              (opts.isEmailBody
                ? '<div style="border:1px solid #fde68a;background:#fffbeb;color:#92400e;padding:8px 10px;border-radius:4px;margin-bottom:12px;font-size:11px;"><strong>Do Not Reply:</strong> This is an automated attendance report from G4S Cumilla Branch. Please do not reply to this email.</div>'
                : '') +
            '</td>' +
          '</tr>' +
          '<tr style="background:#f1f5f9;">' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">SL</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Date</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Officer</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Zone</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">In Time</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Out Time</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Total Duty</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Picture</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Remarks</th>' +
          '</tr>' +
        '</thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>' +
      (opts.isEmailBody
        ? '<p style="margin-top:14px;font-size:10.5px;color:#92400e;"><strong>Please do not reply to this email.</strong> This automated mailbox is not monitored.</p>'
        : '') +
      '<p style="margin-top:10px;font-size:10px;color:#64748b;">Generated via G4S Cumilla Attendance Admin · ' + escapeHtml_(nowStr) + '</p>' +
    '</body></html>';
}

function buildPlainReportBody_(opts) {
  const s = opts.summary || {};
  const lines = [
    'G4S Secure Solutions · Cumilla Branch',
    opts.reportTitle,
    'Scope: ' + opts.scopeName + ' (' + opts.scopeCode + ')',
    'Zone: ' + opts.scopeZone,
    'Period: ' + opts.periodLabel,
    'Summary: Users ' + (s.officerCount || 0) + ' | Shifts ' + (s.shiftCount || opts.records.length) +
      ' | Completed ' + (s.completedCount || 0) + ' | Total Duty ' + (s.totalHoursFormatted || '0h 00m') +
      ' | Exceptions ' + (s.exceptionCount || 0),
    '',
    'NOTE: This is an automated email. Please do not reply to this mail.'
  ];
  return lines.join('\n');
}

function escapeHtml_(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCsvCell_(val) {
  const s = String(val === null || val === undefined ? '' : val);
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function readRowsAsObjects_(sheet, mapper) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const lastCol = sheet.getLastColumn();
  const rows = sheet.getRange(2, 1, lastRow - 1, lastCol).getDisplayValues();
  const list = [];
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim()) {
      list.push(mapper(rows[i]));
    }
  }
  return list;
}

function cleanStr_(val, maxLen) {
  return String(val === null || val === undefined ? '' : val).trim().slice(0, maxLen || 200);
}

function sanitizeKey_(raw) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || ('REC_' + Date.now());
}

function parseAttBody_(e) {
  if (!e || !e.postData || !e.postData.contents) return {};
  try {
    return JSON.parse(e.postData.contents);
  } catch (_) {
    return {};
  }
}

function attJsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Unified Retention Cleanup (Attendance Sheet + MailLogs + Drive Verification Selfies)
 * Uses the exact same cutoffMs / cutoffDateKey timeline as Firebase cleanup.
 */
function resolveRetentionCutoff_(payload) {
  const opts = payload || {};
  let cutoffMs = Number(opts.cutoffMs);
  let cutoffDateKey = String(opts.cutoffDateKey || '').trim().slice(0, 10);
  const months = Number(opts.months);

  if ((!cutoffMs || isNaN(cutoffMs)) && months > 0) {
    const dt = new Date();
    dt.setMonth(dt.getMonth() - Math.floor(months));
    cutoffMs = dt.getTime();
    cutoffDateKey = Utilities.formatDate(dt, ATT_CONFIG.TIMEZONE, 'yyyy-MM-dd');
  }

  if (!cutoffMs || isNaN(cutoffMs)) {
    const fallbackDt = new Date();
    fallbackDt.setMonth(fallbackDt.getMonth() - 12);
    cutoffMs = fallbackDt.getTime();
    if (!cutoffDateKey) {
      cutoffDateKey = Utilities.formatDate(fallbackDt, ATT_CONFIG.TIMEZONE, 'yyyy-MM-dd');
    }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoffDateKey)) {
    cutoffDateKey = Utilities.formatDate(new Date(cutoffMs), ATT_CONFIG.TIMEZONE, 'yyyy-MM-dd');
  }

  return { cutoffMs: cutoffMs, cutoffDateKey: cutoffDateKey };
}

function parseMonthFolderEndKey_(folderName, parentYearName) {
  const monthMap = {
    jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
    jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12'
  };
  const m = String(folderName || '').trim().match(/^([a-zA-Z]{3})[_\-\s](\d{4})$/);
  if (!m) {
    const yMatch = String(parentYearName || '').trim().match(/^(\d{4})$/);
    return yMatch ? yMatch[1] + '-12-31' : '';
  }
  const mm = monthMap[m[1].toLowerCase()];
  if (!mm) return '';
  const yr = parseInt(m[2], 10);
  const mo = parseInt(mm, 10);
  const lastDay = new Date(yr, mo, 0).getDate();
  return m[2] + '-' + mm + '-' + (lastDay < 10 ? '0' + lastDay : String(lastDay));
}

function parseRowTimestampMs_(rawVal, idPrefixRegex) {
  const s = String(rawVal || '').trim();
  if (idPrefixRegex) {
    const m = s.match(idPrefixRegex);
    if (m && m[1]) return Number(m[1]);
  }
  if (rawVal instanceof Date && !isNaN(rawVal.getTime())) {
    return rawVal.getTime();
  }
  if (s) {
    const parsed = Date.parse(s);
    if (!isNaN(parsed)) return parsed;
  }
  return NaN;
}

function collectOldAttendanceRows_(attendanceSheet, cutoffMs, cutoffDateKey) {
  const result = { rowNums: [], driveFileIds: {} };
  if (!attendanceSheet) return result;
  const lastRow = attendanceSheet.getLastRow();
  if (lastRow < 2) return result;

  const numCols = Math.max(attendanceSheet.getLastColumn(), 20);
  const displayRows = attendanceSheet.getRange(2, 1, lastRow - 1, numCols).getDisplayValues();
  const rawRows = attendanceSheet.getRange(2, 1, lastRow - 1, numCols).getValues();

  for (let i = 0; i < displayRows.length; i++) {
    const rowNum = i + 2;
    const dRow = displayRows[i];
    const rRow = rawRows[i];
    const dateKey = String(dRow[5] || '').trim().slice(0, 10);
    let isOld = false;

    if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      isOld = dateKey < cutoffDateKey;
    } else {
      const updatedMs = parseRowTimestampMs_(rRow[13]);
      const createdMs = parseRowTimestampMs_(rRow[12]);
      const refMs = !isNaN(updatedMs) ? updatedMs : createdMs;
      if (!isNaN(refMs) && refMs < cutoffMs) {
        isOld = true;
      }
    }

    if (isOld) {
      result.rowNums.push(rowNum);
      const inId = extractDriveFileId_(dRow[18]);
      const outId = extractDriveFileId_(dRow[19]);
      if (inId) result.driveFileIds[inId] = true;
      if (outId) result.driveFileIds[outId] = true;
    }
  }
  return result;
}

function collectOldMailLogRowNums_(mailLogsSheet, cutoffMs) {
  const toDelete = [];
  if (!mailLogsSheet) return toDelete;
  const lastRow = mailLogsSheet.getLastRow();
  if (lastRow < 2) return toDelete;

  const rows = mailLogsSheet.getRange(2, 1, lastRow - 1, 2).getValues();
  for (let i = 0; i < rows.length; i++) {
    const rowNum = i + 2;
    let rowMs = parseRowTimestampMs_(rows[i][0], /^MAIL_(\d{10,15})$/);
    if (isNaN(rowMs)) {
      rowMs = parseRowTimestampMs_(rows[i][1]);
    }
    if (!isNaN(rowMs) && rowMs < cutoffMs) {
      toDelete.push(rowNum);
    }
  }
  return toDelete;
}

function collectOldDriveFileIds_(cutoffMs, cutoffDateKey, initialMap) {
  const fileMap = {};
  if (initialMap) {
    Object.keys(initialMap).forEach(function (k) {
      if (k) fileMap[k] = true;
    });
  }
  if (!ATT_CONFIG.PHOTO_FOLDER_ID) return fileMap;

  try {
    const root = DriveApp.getFolderById(ATT_CONFIG.PHOTO_FOLDER_ID);
    const rootFiles = root.getFiles();
    while (rootFiles.hasNext()) {
      const f = rootFiles.next();
      if (f.getDateCreated().getTime() < cutoffMs) {
        fileMap[f.getId()] = true;
      }
    }

    const yearFolders = root.getFolders();
    while (yearFolders.hasNext()) {
      const yFolder = yearFolders.next();
      const yFiles = yFolder.getFiles();
      while (yFiles.hasNext()) {
        const yf = yFiles.next();
        if (yf.getDateCreated().getTime() < cutoffMs) {
          fileMap[yf.getId()] = true;
        }
      }

      const monthFolders = yFolder.getFolders();
      while (monthFolders.hasNext()) {
        const mFolder = monthFolders.next();
        const folderEndKey = parseMonthFolderEndKey_(mFolder.getName(), yFolder.getName());
        const folderAllOld = Boolean(folderEndKey && folderEndKey < cutoffDateKey);
        const mFiles = mFolder.getFiles();
        while (mFiles.hasNext()) {
          const mf = mFiles.next();
          if (folderAllOld || mf.getDateCreated().getTime() < cutoffMs) {
            fileMap[mf.getId()] = true;
          }
        }
      }
    }
  } catch (err) {
    Logger.log('Drive old files scan warning: ' + (err && err.message ? err.message : err));
  }
  return fileMap;
}

function pruneEmptyPhotoSubfolders_() {
  if (!ATT_CONFIG.PHOTO_FOLDER_ID) return 0;
  let removed = 0;
  try {
    const root = DriveApp.getFolderById(ATT_CONFIG.PHOTO_FOLDER_ID);
    const yearFolders = root.getFolders();
    while (yearFolders.hasNext()) {
      const yFolder = yearFolders.next();
      const monthFolders = yFolder.getFolders();
      while (monthFolders.hasNext()) {
        const mFolder = monthFolders.next();
        if (!mFolder.getFiles().hasNext() && !mFolder.getFolders().hasNext()) {
          mFolder.setTrashed(true);
          removed++;
        }
      }
      if (!yFolder.getFiles().hasNext() && !yFolder.getFolders().hasNext()) {
        yFolder.setTrashed(true);
        removed++;
      }
    }
  } catch (_) {
    // Ignore folder cleanup errors
  }
  return removed;
}

function getDriveStorageSummary_() {
  let usedBytes = 0;
  let limitBytes = 0;
  let usageInDriveBytes = 0;
  let usageInTrashBytes = 0;
  let scope = 'drive_only';
  let folderName = '';

  // Try Advanced Drive Service first for TRUE total Google Account quota (Drive + Gmail + Photos)
  try {
    if (typeof Drive !== 'undefined' && Drive && Drive.About && typeof Drive.About.get === 'function') {
      let about = null;
      try {
        // Drive API v3 (default when adding Drive API in Apps Script)
        about = Drive.About.get({ fields: 'storageQuota' });
      } catch (_) {
        // Fallback for Drive API v2
        about = Drive.About.get();
      }
      if (about && about.storageQuota) {
        const sq = about.storageQuota;
        usedBytes = Math.max(0, Number(sq.usage) || 0);
        limitBytes = Number(sq.limit);
        usageInDriveBytes = Math.max(0, Number(sq.usageInDrive) || 0);
        usageInTrashBytes = Math.max(0, Number(sq.usageInDriveTrash) || 0);
        scope = 'account_total';
      } else if (about && (about.quotaBytesUsedAggregate !== undefined || about.quotaBytesTotal !== undefined)) {
        usedBytes = Math.max(0, Number(about.quotaBytesUsedAggregate || about.quotaBytesUsed) || 0);
        limitBytes = Number(about.quotaBytesTotal);
        usageInDriveBytes = Math.max(0, Number(about.quotaBytesUsed) || 0);
        usageInTrashBytes = Math.max(0, Number(about.quotaBytesUsedInTrash) || 0);
        scope = 'account_total';
      }
    }
  } catch (_) {
    scope = 'drive_only';
  }

  // Fallback to built-in DriveApp (Drive files only — excludes Gmail & Google Photos)
  if (scope !== 'account_total') {
    try {
      usedBytes = Math.max(0, Number(DriveApp.getStorageUsed()) || 0);
      limitBytes = Number(DriveApp.getStorageLimit());
      usageInDriveBytes = usedBytes;
      if (!Number.isFinite(limitBytes) || limitBytes < 0) {
        limitBytes = 0;
      }
    } catch (err) {
      return {
        ok: false,
        message: 'Unable to read Google account quota: ' + (err && err.message ? err.message : err)
      };
    }
  }

  if (!Number.isFinite(limitBytes) || limitBytes < 0) {
    limitBytes = 0;
  }

  try {
    if (ATT_CONFIG.PHOTO_FOLDER_ID) {
      folderName = DriveApp.getFolderById(ATT_CONFIG.PHOTO_FOLDER_ID).getName();
    }
  } catch (_) {
    folderName = '';
  }

  // Some unlimited Google Workspace domains return 0 or sentinel > 100 PB; handle cleanly
  const isUnlimited = limitBytes <= 0 || limitBytes > 1e17;
  const effectiveLimitBytes = isUnlimited ? 0 : limitBytes;
  const freeBytes = isUnlimited ? 0 : Math.max(0, effectiveLimitBytes - usedBytes);
  const otherBytes = scope === 'account_total' ? Math.max(0, usedBytes - usageInDriveBytes - usageInTrashBytes) : 0;
  const usedPct = effectiveLimitBytes > 0
    ? Math.min(100, Math.round((usedBytes / effectiveLimitBytes) * 1000) / 10)
    : 0;

  return {
    ok: true,
    scope: scope,
    usedBytes: usedBytes,
    limitBytes: effectiveLimitBytes,
    freeBytes: freeBytes,
    usageInDriveBytes: usageInDriveBytes,
    usageInTrashBytes: usageInTrashBytes,
    gmailPhotosBytes: otherBytes,
    usedPct: usedPct,
    unlimited: isUnlimited,
    folderName: folderName
  };
}

function getSheetQuotaSummary_(ssOpt) {
  const ss = ssOpt || SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    return { ok: false, message: 'Active spreadsheet not available.' };
  }
  const SHEETS_CELL_LIMIT = 10000000;
  const sheets = ss.getSheets();
  let totalGridCells = 0;
  let visibleCount = 0;
  let hiddenCount = 0;
  let topTabName = '';
  let topTabCells = 0;

  for (let i = 0; i < sheets.length; i++) {
    const sh = sheets[i];
    const maxR = Math.max(0, Number(sh.getMaxRows()) || 0);
    const maxC = Math.max(0, Number(sh.getMaxColumns()) || 0);
    const cells = maxR * maxC;
    totalGridCells += cells;
    if (sh.isSheetHidden()) {
      hiddenCount += 1;
    } else {
      visibleCount += 1;
    }
    if (cells > topTabCells) {
      topTabCells = cells;
      topTabName = sh.getName();
    }
  }

  const freeCells = Math.max(0, SHEETS_CELL_LIMIT - totalGridCells);
  const usedPct = Math.max(0, Math.min(100, Number(((totalGridCells / SHEETS_CELL_LIMIT) * 100).toFixed(2))));

  return {
    ok: true,
    spreadsheetName: ss.getName(),
    tabCount: sheets.length,
    visibleCount: visibleCount,
    hiddenCount: hiddenCount,
    totalCells: totalGridCells,
    totalGridCells: totalGridCells,
    freeCells: freeCells,
    limitCells: SHEETS_CELL_LIMIT,
    usedPct: usedPct,
    topTabName: topTabName,
    topTabCells: topTabCells
  };
}

const RUNTIME_QUOTA_PROP_ = 'ATT_RUNTIME_USAGE_V1';
const RUNTIME_DAILY_LIMIT_MS_ = 90 * 60 * 1000; // 90 min/day free Gmail trigger runtime
const RUNTIME_SINGLE_MAX_MS_ = 6 * 60 * 1000;   // 6 min max per execution

function getRuntimeTodayKey_() {
  return Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'yyyy-MM-dd');
}

function readRuntimeState_(props) {
  const today = getRuntimeTodayKey_();
  const base = {
    day: today,
    triggerMs: 0,
    triggerRuns: 0,
    taskMs: 0,
    taskRuns: 0,
    maxRunMs: 0,
    lastRunAt: '',
    lastLabel: ''
  };
  try {
    const raw = (props || PropertiesService.getScriptProperties()).getProperty(RUNTIME_QUOTA_PROP_);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.day !== today) return base;
    return {
      day: today,
      triggerMs: Math.max(0, Number(parsed.triggerMs) || 0),
      triggerRuns: Math.max(0, Number(parsed.triggerRuns) || 0),
      taskMs: Math.max(0, Number(parsed.taskMs) || 0),
      taskRuns: Math.max(0, Number(parsed.taskRuns) || 0),
      maxRunMs: Math.max(0, Number(parsed.maxRunMs) || 0),
      lastRunAt: String(parsed.lastRunAt || ''),
      lastLabel: String(parsed.lastLabel || '')
    };
  } catch (_) {
    return base;
  }
}

function recordScriptRuntime_(kind, durationMs, label) {
  try {
    const ms = Math.max(0, Math.round(Number(durationMs) || 0));
    const props = PropertiesService.getScriptProperties();
    const st = readRuntimeState_(props);
    if (kind === 'trigger') {
      st.triggerMs += ms;
      st.triggerRuns += 1;
    } else {
      st.taskMs += ms;
      st.taskRuns += 1;
    }
    if (ms > st.maxRunMs) st.maxRunMs = ms;
    st.lastRunAt = Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'hh:mm a');
    st.lastLabel = String(label || kind || 'run').slice(0, 60);
    props.setProperty(RUNTIME_QUOTA_PROP_, JSON.stringify(st));
  } catch (_) {
    // Never break actual app task execution if telemetry write fails
  }
}

function getRuntimeQuotaSummary_() {
  const st = readRuntimeState_();
  const totalMs = st.triggerMs + st.taskMs;
  const freeMs = Math.max(0, RUNTIME_DAILY_LIMIT_MS_ - totalMs);
  const usedPct = Math.max(0, Math.min(100, Number(((totalMs / RUNTIME_DAILY_LIMIT_MS_) * 100).toFixed(2))));
  let triggerCount = 0;
  try {
    triggerCount = (ScriptApp.getProjectTriggers() || []).length;
  } catch (_) {
    triggerCount = 0;
  }
  return {
    ok: true,
    day: st.day,
    usedMs: totalMs,
    freeMs: freeMs,
    limitMs: RUNTIME_DAILY_LIMIT_MS_,
    maxSingleRunMs: RUNTIME_SINGLE_MAX_MS_,
    triggerMs: st.triggerMs,
    triggerRuns: st.triggerRuns,
    taskMs: st.taskMs,
    taskRuns: st.taskRuns,
    totalRuns: st.triggerRuns + st.taskRuns,
    maxRunMs: st.maxRunMs,
    installedTriggers: triggerCount,
    lastRunAt: st.lastRunAt,
    lastLabel: st.lastLabel,
    usedPct: usedPct,
    note: 'Tracks timed triggers & admin/Sheet Tabs runs today (free Gmail cap: 90 min/day, 6 min/run).'
  };
}

function handlePreviewOldData_(payload) {
  const cutoff = resolveRetentionCutoff_(payload);
  const tabs = getOrCreateSheets_();
  const oldAtt = collectOldAttendanceRows_(tabs.attendance, cutoff.cutoffMs, cutoff.cutoffDateKey);
  const oldMailRows = collectOldMailLogRowNums_(tabs.mailLogs, cutoff.cutoffMs);
  const oldDriveMap = collectOldDriveFileIds_(cutoff.cutoffMs, cutoff.cutoffDateKey, oldAtt.driveFileIds);

  return {
    ok: true,
    cutoffDateKey: cutoff.cutoffDateKey,
    cutoffMs: cutoff.cutoffMs,
    attendanceRows: oldAtt.rowNums.length,
    mailLogRows: oldMailRows.length,
    driveFiles: Object.keys(oldDriveMap).length,
    driveStorage: getDriveStorageSummary_()
  };
}

function handleCleanupOldData_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const cutoff = resolveRetentionCutoff_(payload);
    const tabs = getOrCreateSheets_();
    const deleteAttendanceRows = !(payload && payload.deleteAttendanceRows === false);
    const deleteMailLogRows = !(payload && payload.deleteMailLogRows === false);
    const deleteDriveFiles = !(payload && payload.deleteDriveFiles === false);

    const oldAtt = (deleteAttendanceRows || deleteDriveFiles)
      ? collectOldAttendanceRows_(tabs.attendance, cutoff.cutoffMs, cutoff.cutoffDateKey)
      : { rowNums: [], driveFileIds: [] };
    const oldMailRows = deleteMailLogRows
      ? collectOldMailLogRowNums_(tabs.mailLogs, cutoff.cutoffMs)
      : [];
    const oldDriveMap = deleteDriveFiles
      ? collectOldDriveFileIds_(cutoff.cutoffMs, cutoff.cutoffDateKey, oldAtt.driveFileIds)
      : {};

    let trashedDriveFiles = 0;
    if (deleteDriveFiles) {
      const fileIds = Object.keys(oldDriveMap);
      for (let i = 0; i < fileIds.length; i++) {
        try {
          const f = DriveApp.getFileById(fileIds[i]);
          if (!f.isTrashed()) {
            f.setTrashed(true);
            trashedDriveFiles++;
          }
        } catch (_) {
          // File already removed or inaccessible
        }
      }
    }

    let deletedAttendanceRows = 0;
    if (deleteAttendanceRows) {
      oldAtt.rowNums.sort(function (a, b) { return b - a; });
      for (let r = 0; r < oldAtt.rowNums.length; r++) {
        tabs.attendance.deleteRow(oldAtt.rowNums[r]);
        deletedAttendanceRows++;
      }
    }

    let deletedMailLogRows = 0;
    if (deleteMailLogRows) {
      oldMailRows.sort(function (a, b) { return b - a; });
      for (let m = 0; m < oldMailRows.length; m++) {
        tabs.mailLogs.deleteRow(oldMailRows[m]);
        deletedMailLogRows++;
      }
    }

    const removedEmptyFolders = deleteDriveFiles ? pruneEmptyPhotoSubfolders_() : 0;
    if (deletedAttendanceRows > 0 || deletedMailLogRows > 0) {
      SpreadsheetApp.flush();
    }

    return {
      ok: true,
      supportsLayers: true,
      cutoffDateKey: cutoff.cutoffDateKey,
      cutoffMs: cutoff.cutoffMs,
      deletedAttendanceRows: deletedAttendanceRows,
      deletedMailLogRows: deletedMailLogRows,
      trashedDriveFiles: trashedDriveFiles,
      removedEmptyFolders: removedEmptyFolders,
      driveStorage: getDriveStorageSummary_()
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Optional Apps Script helper: Run or schedule manually for e.g. 12 or 18 months retention.
 */
function cleanupOldAttendanceAndDriveByMonths(months) {
  const res = handleCleanupOldData_({ months: months || 12 });
  Logger.log('Old data cleanup result: ' + JSON.stringify(res));
  return res;
}


// ============================================================================
// Merged Provident Fund (PF) Inclusion Portal Backend (from Code.gs)
// Automatically uses Attendance_Data_Web once PF tabs are merged; otherwise
// falls back safely to CONFIG.SPREADSHEET_ID (zero downtime before/after merge).
// ============================================================================

const CONFIG = {
  SPREADSHEET_ID: '1FhK4ToZEr7UXfFcK4k-vszPcmw01ix3yuAzCL0s25ns',
  SOURCE_SHEET_NAME: 'PFData',
  SOURCE_SHEET_LEGACY: 'Data',
  PF_ACTIVATED_SHEET_NAME: 'PFActive',
  PF_ACTIVATED_SHEET_LEGACY: 'PFactivated',
  DEST_SHEET_NAME: 'PFList',
  DEST_SHEET_LEGACY: 'List',
  BATCHES_SHEET_NAME: 'PFBatch',
  BATCHES_SHEET_LEGACY: 'PF_Batches',
  LOG_SHEET_NAME: 'PFLogs',
  LOG_SHEET_LEGACY: '_SubmissionLogs',
  DEST_START_ROW: 4,
  DEST_END_ROW: 150,
  EFFECTIVE_DATE_LABEL: '01-Feb-2027',
  CYCLE_CUTOFF_ISO: '2027-01-31',
  CYCLE_EFFECTIVE_ISO: '2027-02-01',
  CYCLE_PROP_KEY: 'PF_CYCLE_CONFIG_V1',
  MIN_SERVICE_YEARS: 1,
  TIMEZONE: 'Asia/Dhaka'
};

function getGuardsMasterSheet_(ss) {
  if (!ss) return null;
  const sh = resolveSheetByAliases_(ss, 'Guards', ['GuardsMaster'], 'guards');
  if (!sh || sh.getLastRow() < 3 || sh.getLastColumn() < 8) return null;
  return sh;
}

function getGuardsMasterRawSheet_(ss) {
  return resolveSheetByAliases_(ss, 'Guards', ['GuardsMaster'], 'guards');
}

function getPfSourceDataSheet_(ss) {
  return resolveSheetByAliases_(ss, CONFIG.SOURCE_SHEET_NAME, [CONFIG.SOURCE_SHEET_LEGACY], 'pfdata');
}

function getPfActivatedSheet_(ss) {
  return resolveSheetByAliases_(ss, CONFIG.PF_ACTIVATED_SHEET_NAME, [CONFIG.PF_ACTIVATED_SHEET_LEGACY], 'pfactive');
}

function getPfListSheet_(ss) {
  return resolveSheetByAliases_(ss, CONFIG.DEST_SHEET_NAME, [CONFIG.DEST_SHEET_LEGACY], 'pflist');
}

function getPfBatchesSheetExisting_(ss) {
  return resolveSheetByAliases_(ss, CONFIG.BATCHES_SHEET_NAME, [CONFIG.BATCHES_SHEET_LEGACY], 'pfbatch');
}

function getPfLogsSheetExisting_(ss) {
  return resolveSheetByAliases_(ss, CONFIG.LOG_SHEET_NAME, [CONFIG.LOG_SHEET_LEGACY], 'pflogs');
}

function hasMergedPfTabs_(ss) {
  if (!ss) return false;
  if (!getPfListSheet_(ss)) return false;
  if (getGuardsMasterSheet_(ss)) return true;
  return Boolean(
    getPfSourceDataSheet_(ss) &&
    getPfActivatedSheet_(ss)
  );
}

function getPfSpreadsheet_() {
  const activeSs = SpreadsheetApp.getActiveSpreadsheet();
  if (hasMergedPfTabs_(activeSs)) {
    return activeSs;
  }
  return SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
}

function handleGetPfDirectory_() {
  const ss = getPfSpreadsheet_();
  const cycle = getPfCycleConfig_();
  const endOfMonth = getEndOfCurrentMonth_();
  const serviceEndDate = formatDisplayDate_(endOfMonth);
  const effectiveDate = getPfEffectiveDateLabel_();
  const pendingMap = getPfPendingClockMap_(ss);
  const inactiveSet = getInactiveGuardClockSet_(ss);
  const entries = [];

  const gmSheet = getGuardsMasterSheet_(ss);
  if (gmSheet) {
    const rowCount = gmSheet.getLastRow() - 2;
    const gmRange = gmSheet.getRange(3, 2, rowCount, 7); // B:H
    const disp = gmRange.getDisplayValues();
    const raw = gmRange.getValues();
    for (let i = 0; i < disp.length; i++) {
      const clock = normalizeClockInput_(disp[i][0]);
      if (!clock) continue;
      const stripped = /^\d+$/.test(clock) ? (clock.replace(/^0+/, '') || '0') : '';
      const name = cleanFieldValue_(disp[i][1]);
      const rank = cleanFieldValue_(disp[i][2]);
      const jDateObj = parseSheetDate_(raw[i][3], disp[i][3]);
      const joiningDate = jDateObj ? formatDisplayDate_(jDateObj) : String(disp[i][3] || '').trim();
      const pfActivated = String(disp[i][6] || '').trim().toLowerCase() === 'yes';
      const pendingBatch = pendingMap[clock] || (stripped && pendingMap[stripped]) || '';
      const isInactive = Boolean(inactiveSet[clock] || (stripped && inactiveSet[stripped]));
      entries.push({
        clock: clock,
        name: name,
        rank: rank,
        joiningDate: joiningDate,
        pfActivated: pfActivated,
        pfPending: Boolean(pendingBatch),
        pendingBatchDate: pendingBatch || '',
        isInactive: isInactive
      });
    }
    return {
      ok: true,
      source: 'GuardsMaster',
      serviceEndDate: serviceEndDate,
      effectiveDate: effectiveDate,
      portalOpen: cycle.portalOpen,
      entries: entries
    };
  }

  // Fallback to PFData/Data + PFActive/PFactivated if Guards has not been built yet
  const pfSet = {};
  const pfSheet = getPfActivatedSheet_(ss);
  if (pfSheet && pfSheet.getLastRow() >= 4) {
    const pfVals = pfSheet.getRange(4, 2, pfSheet.getLastRow() - 3, 1).getDisplayValues();
    for (let i = 0; i < pfVals.length; i++) {
      const pc = normalizeClockInput_(pfVals[i][0]);
      if (pc) pfSet[pc] = true;
    }
  }
  const dataSheet = getPfSourceDataSheet_(ss);
  if (dataSheet && dataSheet.getLastRow() >= 2) {
    const lastRow = Math.min(dataSheet.getLastRow(), 280);
    const pRange = dataSheet.getRange(2, 2, lastRow - 1, 4);
    const pDisp = pRange.getDisplayValues();
    const pRaw = pRange.getValues();
    for (let i = 0; i < pDisp.length; i++) {
      const clock = normalizeClockInput_(pDisp[i][0]);
      const rank = cleanFieldValue_(pDisp[i][2]);
      if (!clock) {
        if (rank === 'Grand Total') break;
        continue;
      }
      const jDateObj = parseSheetDate_(pRaw[i][3], pDisp[i][3]);
      entries.push({
        clock: clock,
        name: cleanFieldValue_(pDisp[i][1]),
        rank: rank,
        joiningDate: jDateObj ? formatDisplayDate_(jDateObj) : '',
        pfActivated: Boolean(pfSet[clock])
      });
    }
  }
  return {
    ok: true,
    source: 'Data',
    serviceEndDate: serviceEndDate,
    entries: entries
  };
}

function handleRecruitmentGuardsList_() {
  const ss = getPfSpreadsheet_();
  const gmSheet = getGuardsMasterSheet_(ss);
  const entries = [];

  if (gmSheet) {
    const hdr = getGuardsMasterHeaderIndexMap_(gmSheet);
    const hMap = hdr.map;
    const rowCount = gmSheet.getLastRow() - 2;
    if (rowCount >= 1) {
      const disp = gmSheet.getRange(3, 1, rowCount, hdr.lastCol).getDisplayValues();
      const clockCol = (hMap['clock number'] || 2) - 1;
      const nameCol = (hMap['employee name'] || 3) - 1;
      const rankCol = (hMap['designation / rank'] || 4) - 1;
      const zoneCol = (hMap['posting zone'] || 0) - 1;
      const mobileCol = (hMap['mobile no'] || 0) - 1;
      const statusCol = (hMap['employment status'] || hMap['guard status'] || hMap['active status'] || 0) - 1;

      const bankNameAliases = [
        'bank name',
        'bank',
        'name of bank',
        'bank title'
      ];
      const accountAliases = [
        'a/c number',
        'a/c no',
        'ac number',
        'ac no',
        'account number',
        'account no',
        'bank account',
        'bank account number',
        'bank account no',
        'bank a/c',
        'dbbl a/c',
        'dbbl account'
      ];

      let bankNameCol = -1;
      for (let b = 0; b < bankNameAliases.length; b++) {
        if (hMap[bankNameAliases[b]]) {
          bankNameCol = hMap[bankNameAliases[b]] - 1;
          break;
        }
      }
      let accountCol = -1;
      for (let a = 0; a < accountAliases.length; a++) {
        if (hMap[accountAliases[a]]) {
          accountCol = hMap[accountAliases[a]] - 1;
          break;
        }
      }

      for (let i = 0; i < disp.length; i++) {
        const row = disp[i];
        const clock = normalizeClockInput_(row[clockCol]);
        if (!clock) continue;
        const empStatus = cleanFieldValue_(statusCol >= 0 ? row[statusCol] : '');
        const sv = empStatus.toLowerCase();
        const isInactive = sv.indexOf('inactive') !== -1 || sv.indexOf('resign') !== -1;
        entries.push({
          clock: clock,
          name: cleanFieldValue_(nameCol >= 0 ? row[nameCol] : ''),
          rank: cleanFieldValue_(rankCol >= 0 ? row[rankCol] : ''),
          postingZone: cleanFieldValue_(zoneCol >= 0 ? row[zoneCol] : ''),
          phone: cleanFieldValue_(mobileCol >= 0 ? row[mobileCol] : ''),
          bankName: cleanFieldValue_(bankNameCol >= 0 ? row[bankNameCol] : ''),
          accountNumber: cleanFieldValue_(accountCol >= 0 ? row[accountCol] : ''),
          employmentStatus: empStatus,
          isInactive: isInactive
        });
      }
    }

    return {
      ok: true,
      source: 'GuardsMaster',
      hasBankColumns: entries.some(function (e) { return Boolean(e.accountNumber || e.bankName); }),
      entries: entries
    };
  }

  // Fallback to pfdirectory if GuardsMaster has not been built yet
  const pfDir = handleGetPfDirectory_();
  const fallbackEntries = (pfDir && Array.isArray(pfDir.entries) ? pfDir.entries : []).map(function (item) {
    return {
      clock: String(item.clock || '').trim(),
      name: String(item.name || '').trim(),
      rank: String(item.rank || '').trim(),
      postingZone: '',
      phone: '',
      bankName: '',
      accountNumber: '',
      isInactive: Boolean(item && item.isInactive)
    };
  });

  return {
    ok: true,
    source: pfDir && pfDir.source ? pfDir.source : 'Data',
    hasBankColumns: false,
    entries: fallbackEntries
  };
}

function handleExportPfList_(options) {
  const opts = options || {};
  const includeEmpty = Boolean(opts.includeEmpty);
  const ss = getPfSpreadsheet_();
  const destSheet = getPfListSheet_(ss);
  if (!destSheet) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      message: 'Tab "' + CONFIG.DEST_SHEET_NAME + '" was not found in ' + ss.getName() + '.'
    };
  }

  const lastRow = Math.max(destSheet.getLastRow(), CONFIG.DEST_START_ROW - 1);
  const lastCol = Math.max(destSheet.getLastColumn(), 2);
  const readEndRow = Math.min(Math.max(lastRow, CONFIG.DEST_START_ROW), CONFIG.DEST_END_ROW, destSheet.getMaxRows());
  const readCols = Math.min(lastCol, 20);

  const allDisplay = destSheet.getRange(1, 1, readEndRow, readCols).getDisplayValues();
  const headerIdx = Math.max(0, CONFIG.DEST_START_ROW - 2);
  const headerRowRaw = allDisplay[headerIdx] || [];

  // Collect candidate data rows strictly inside DEST_START_ROW .. DEST_END_ROW
  const rawCandidateRows = [];
  let submittedCount = 0;
  const maxScanIdx = Math.min(allDisplay.length, CONFIG.DEST_END_ROW);
  for (let r = CONFIG.DEST_START_ROW - 1; r < maxScanIdx; r++) {
    const rowVals = allDisplay[r].slice(0, readCols).map(function (v) {
      return String(v === null || v === undefined ? '' : v).trim();
    });
    const clockVal = rowVals[1] || '';
    const isSubmitted = clockVal !== '';
    if (isSubmitted) {
      submittedCount++;
      rawCandidateRows.push(rowVals);
    } else if (includeEmpty) {
      rawCandidateRows.push(rowVals);
    }
  }

  // Keep only necessary columns: Sl (0), Clock (1), and columns with a real header
  // that contain at least one value across exported rows (or any named header if 0 rows).
  const activeColIndices = [];
  for (let c = 0; c < readCols; c++) {
    const rawH = String(headerRowRaw[c] || '').trim();
    const isPlaceholderHeader = rawH === '' || /^Column\s*\d+$/i.test(rawH);
    let hasAnyData = false;
    for (let r = 0; r < rawCandidateRows.length; r++) {
      if (rawCandidateRows[r][c] !== '') {
        hasAnyData = true;
        break;
      }
    }
    if (c < 2) {
      activeColIndices.push(c);
    } else if (!isPlaceholderHeader && (rawCandidateRows.length === 0 || hasAnyData)) {
      activeColIndices.push(c);
    }
  }

  // Extract optional title banner rows above header row (bounded to active columns)
  const titleLines = [];
  for (let r = 0; r < headerIdx; r++) {
    const line = activeColIndices
      .map(function (c) { return String(allDisplay[r] ? (allDisplay[r][c] || '') : '').trim(); })
      .filter(Boolean)
      .join(' — ');
    if (line) titleLines.push(line);
  }

  const headers = activeColIndices.map(function (c) {
    const rawH = String(headerRowRaw[c] || '').trim();
    return rawH || (c === 0 ? 'SL' : c === 1 ? 'Clock Number' : 'Column ' + (c + 1));
  });

  const rows = rawCandidateRows.map(function (rowVals) {
    return activeColIndices.map(function (c) {
      return rowVals[c] || '';
    });
  });

  const totalSlots = CONFIG.DEST_END_ROW - CONFIG.DEST_START_ROW + 1;
  const now = new Date();
  let serviceEndDate = '';
  try {
    serviceEndDate = formatDisplayDate_(getEndOfCurrentMonth_());
  } catch (_) {
    serviceEndDate = '';
  }

  const cycle = getPfCycleConfig_();
  return {
    ok: true,
    spreadsheetName: ss.getName(),
    sheetName: destSheet.getName(),
    pfSource: hasMergedPfTabs_(SpreadsheetApp.getActiveSpreadsheet()) ? 'merged_workbook' : 'separate_pf_sheet',
    titleText: titleLines.join(' | '),
    headers: headers,
    rows: rows,
    submittedCount: submittedCount,
    totalSlots: totalSlots,
    includeEmpty: includeEmpty,
    serviceEndDate: serviceEndDate,
    effectiveDate: getPfEffectiveDateLabel_(),
    cycle: cycle,
    exportedAt: Utilities.formatDate(now, CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm:ss a'),
    exportedIso: now.toISOString()
  };
}

// ============================================================================
// Secure Admin Script Runner (run allowlisted tasks directly from the app)
// Requires one-time secret: Apps Script -> Project Settings -> Script Properties
// Add property: SCRIPT_RUNNER_KEY = <your private passcode>
// ============================================================================

const ADMIN_TASK_REGISTRY_ = [
  {
    id: 'build_guards_master',
    title: 'New Guards Details Sync',
    description: 'Pulls all guard details (EN, BN, NID, Phone, Posting, Joining, Bank if present) from your source sheet into exact GuardsMaster columns while keeping all website functions intact.',
    risk: 'write',
    category: 'regular',
    permanent: true,
    run: function (payload) {
      return buildGuardsMasterTab_(payload);
    }
  },
  {
    id: 'extract_bank_accounts',
    title: 'Bank Account Update',
    description: 'Monthly run before Recruitment Bills: scans every tab of your bank sheet, optionally adds missing guards, pulls Bank Name & Bank Account Number by Clock Number, and updates GuardsMaster.',
    risk: 'write',
    category: 'regular',
    permanent: true,
    run: function (payload) {
      return extractBankAccountsFromSheet_(payload);
    }
  },
  {
    id: 'email_sync_get_config',
    title: 'Load Email Sync Settings',
    description: 'Reads saved approved senders, subject filter, auto-schedule & last email sync summary.',
    risk: 'safe',
    category: 'regular',
    permanent: true,
    run: function () {
      return getEmailSyncConfigResponse_();
    }
  },
  {
    id: 'email_sync_save_config',
    title: 'Save Email Sync Settings',
    description: 'Saves approved sender emails, optional subject keyword & updates the automatic Apps Script timer.',
    risk: 'write',
    category: 'regular',
    permanent: true,
    run: function (payload) {
      return saveEmailSyncConfig_(payload);
    }
  },
  {
    id: 'email_sync_preview',
    title: 'Preview Email Attachments',
    description: 'Dry-run scan of forwarded Gmail Excel attachments (no changes written, nothing marked processed).',
    risk: 'safe',
    category: 'regular',
    permanent: true,
    run: function () {
      return processEmailGuardsSync_({ previewOnly: true, triggeredBy: 'manual' });
    }
  },
  {
    id: 'email_sync_run',
    title: 'Sync Email Attachments Now',
    description: 'Imports forwarded Excel attachments (Type 1: Posting Zone = Cumilla/Comilla only; Type 2: adds missing guards & fills Bank A/C).',
    risk: 'write',
    category: 'regular',
    permanent: true,
    run: function () {
      return processEmailGuardsSync_({ previewOnly: false, triggeredBy: 'manual' });
    }
  },
  {
    id: 'sync_guard_master_split',
    title: 'Sync Guards Active / Inactive Status',
    description: 'Updates the Employment Status column directly inside the single Guards tab from latest Wage Summary (no duplicate Active/Inactive tabs).',
    risk: 'write',
    category: 'regular',
    permanent: false,
    run: function () {
      return syncGuardMasterActiveInactiveTabs_();
    }
  },
  {
    id: 'sheet_tabs_inspect',
    title: 'Inspect Sheet Tabs & Capacity',
    description: 'Returns live tab details: custom/short names, colors, visibility, warning locks, rows, columns & 10M cell usage.',
    risk: 'safe',
    category: 'sheet_tabs',
    permanent: true,
    run: function () {
      return listWorkbookTabsSummary_();
    }
  },
  {
    id: 'sheet_tabs_custom_rename',
    title: 'Rename Any Tab (Custom)',
    description: 'Renames any tab to your chosen custom name while preserving its permanent sheetId & all app functions.',
    risk: 'write',
    category: 'sheet_tabs',
    permanent: true,
    run: function (payload) {
      return renameSingleWorkbookTab_(payload);
    }
  },
  {
    id: 'sheet_tabs_preview',
    title: 'Preview Sheet Tab Data',
    description: 'Reads searchable, paginated rows, headers & formula indicators from any tab inside the app.',
    risk: 'safe',
    category: 'sheet_tabs',
    permanent: true,
    run: function (payload) {
      return previewSheetTabData_(payload);
    }
  },
  {
    id: 'sheet_tabs_update_cells',
    title: 'Edit Sheet Row Cells',
    description: 'Updates one or more cells on a row inside a hidden/protected tab with formula safety checks.',
    risk: 'write',
    category: 'sheet_tabs',
    permanent: true,
    run: function (payload) {
      return updateSheetTabRowCells_(payload);
    }
  },
  {
    id: 'sheet_tabs_add_row',
    title: 'Add Row to Sheet Tab',
    description: 'Appends a new row cleanly to the selected tab and auto-expands grid capacity.',
    risk: 'write',
    category: 'sheet_tabs',
    permanent: true,
    run: function (payload) {
      return addSheetTabRow_(payload);
    }
  },
  {
    id: 'sheet_tabs_delete_rows',
    title: 'Delete Selected Rows from Sheet Tab',
    description: 'Deletes specific data rows safely (protecting header/title rows) and trims extra blank rows.',
    risk: 'write',
    category: 'sheet_tabs',
    permanent: true,
    run: function (payload) {
      return deleteSheetTabRows_(payload);
    }
  },
  {
    id: 'health_summary',
    title: 'Email & Storage Space Check',
    description: 'Shows how many emails you can still send today, Google Drive free space, and PF sheet status. Safe to run anytime (does not change any data).',
    risk: 'safe',
    category: 'regular',
    permanent: true,
    run: function () {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const merged = hasMergedPfTabs_(ss);
      return {
        ok: true,
        spreadsheetName: ss ? ss.getName() : 'N/A',
        pfTabsMerged: merged,
        pfSource: merged ? 'merged_workbook' : 'separate_pf_sheet',
        remainingMailQuota: getSafeRemainingMailQuota_(),
        driveStorage: getDriveStorageSummary_()
      };
    }
  }
];

function constantTimeEqual_(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  let diff = s1.length ^ s2.length;
  const maxLen = Math.max(s1.length, s2.length);
  for (let i = 0; i < maxLen; i++) {
    diff |= (s1.charCodeAt(i) || 0) ^ (s2.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function getConfiguredRunnerKey_() {
  try {
    return String(PropertiesService.getScriptProperties().getProperty('SCRIPT_RUNNER_KEY') || '').trim();
  } catch (_) {
    return '';
  }
}

function getSavedScriptSheetId_(propKey) {
  try {
    return extractSpreadsheetId_(PropertiesService.getScriptProperties().getProperty(propKey) || '');
  } catch (_) {
    return '';
  }
}

function saveScriptSheetId_(propKey, sheetId) {
  const cleanId = extractSpreadsheetId_(sheetId);
  if (!cleanId) return false;
  try {
    PropertiesService.getScriptProperties().setProperty(propKey, cleanId);
    return true;
  } catch (_) {
    return false;
  }
}

function normalizeUploadedSheets_(payload) {
  if (!payload || !Array.isArray(payload.uploadedSheets) || payload.uploadedSheets.length === 0) {
    return null;
  }
  const MAX_TABS = 100;
  const MAX_ROWS = 5000;
  const MAX_COLS = 80;
  const MAX_CELL_LEN = 500;
  const out = [];
  const rawTabs = payload.uploadedSheets;
  for (let s = 0; s < rawTabs.length && out.length < MAX_TABS; s++) {
    const tab = rawTabs[s];
    if (!tab || !Array.isArray(tab.rows) || tab.rows.length === 0) continue;
    const rawRows = tab.rows;
    const normRows = [];
    let maxCols = 0;
    const rowLimit = Math.min(rawRows.length, MAX_ROWS);
    for (let r = 0; r < rowLimit; r++) {
      const rr = rawRows[r];
      if (!Array.isArray(rr)) continue;
      const colLimit = Math.min(rr.length, MAX_COLS);
      if (colLimit > maxCols) maxCols = colLimit;
      const rowStr = new Array(colLimit);
      for (let c = 0; c < colLimit; c++) {
        const v = rr[c] === null || rr[c] === undefined ? '' : String(rr[c]);
        rowStr[c] = v.length > MAX_CELL_LEN ? v.slice(0, MAX_CELL_LEN) : v;
      }
      normRows.push(rowStr);
    }
    if (normRows.length === 0 || maxCols < 2) continue;
    for (let r = 0; r < normRows.length; r++) {
      while (normRows[r].length < maxCols) normRows[r].push('');
    }
    out.push({
      name: sanitizeSheetTextValue_(tab.name || ('Sheet' + (s + 1))) || ('Sheet' + (s + 1)),
      rows: normRows,
      colCount: maxCols
    });
  }
  return out.length > 0 ? out : null;
}

function handleListAdminTasks_() {
  const emailCfg = getEmailSyncPublicStatus_();
  return {
    ok: true,
    keyConfigured: Boolean(getConfiguredRunnerKey_()),
    savedGuardsSheetConfigured: Boolean(getSavedScriptSheetId_('GUARDS_INFO_SHEET_ID')),
    savedBankSheetConfigured: Boolean(getSavedScriptSheetId_('BANK_ACCOUNTS_SHEET_ID')),
    emailSyncScheduleEnabled: emailCfg.scheduleEnabled,
    emailSyncScheduleHours: emailCfg.scheduleHours,
    emailSyncSendersConfigured: emailCfg.sendersConfigured,
    emailSyncLastRunAt: emailCfg.lastRunAt,
    tasks: ADMIN_TASK_REGISTRY_.map(function (t) {
      return {
        id: t.id,
        title: t.title,
        description: t.description,
        risk: t.risk,
        category: t.category || 'utility',
        permanent: Boolean(t.permanent)
      };
    })
  };
}

function handleRunAdminTask_(payload) {
  const configuredKey = getConfiguredRunnerKey_();
  if (!configuredKey) {
    return {
      ok: false,
      code: 'KEY_NOT_SET',
      message: 'Set SCRIPT_RUNNER_KEY in Apps Script -> Project Settings -> Script Properties first (one-time setup).'
    };
  }

  const providedKey = String((payload && payload.runnerKey) || '').trim();
  if (!providedKey || !constantTimeEqual_(providedKey, configuredKey)) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'Invalid Runner Key. Check your SCRIPT_RUNNER_KEY and try again.'
    };
  }

  const taskId = String((payload && payload.taskId) || '').trim();
  let matched = null;
  for (let i = 0; i < ADMIN_TASK_REGISTRY_.length; i++) {
    if (ADMIN_TASK_REGISTRY_[i].id === taskId) {
      matched = ADMIN_TASK_REGISTRY_[i];
      break;
    }
  }
  if (!matched) {
    return {
      ok: false,
      code: 'TASK_NOT_FOUND',
      message: 'Unknown task "' + taskId + '". Refresh task list and try again.'
    };
  }

  const startedAt = new Date();
  let result;
  try {
    result = matched.run(payload || {});
  } finally {
    recordScriptRuntime_('task', Date.now() - startedAt.getTime(), matched.id);
  }
  return {
    ok: true,
    taskId: matched.id,
    taskTitle: matched.title,
    executedAt: Utilities.formatDate(startedAt, ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm:ss a'),
    result: result
  };
}

function inspectSheetProtectionStatus_(sh) {
  let protections = [];
  try {
    protections = sh.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
  } catch (_) {
    protections = [];
  }
  const hasProtection = protections.length > 0;
  let warningOnly = false;
  for (let i = 0; i < protections.length; i++) {
    try {
      if (protections[i].isWarningOnly()) {
        warningOnly = true;
        break;
      }
    } catch (_) {}
  }
  return {
    protected: hasProtection,
    warningOnly: warningOnly,
    protectionCount: protections.length
  };
}

function getHeaderRowNumberForKey_(key, lastRow) {
  if (key === 'cover') return 0;
  if (key === 'guards' || key === 'active' || key === 'inactive' || key === 'iddata') {
    return lastRow >= 2 ? 2 : 1;
  }
  if (key === 'pflist' || key === 'pfactive') {
    return lastRow >= 3 ? 3 : 1;
  }
  if (key === 'nr_client') {
    return lastRow >= 5 ? 5 : 1;
  }
  return lastRow >= 1 ? 1 : 0;
}

function colIndexToLetter_(colNum) {
  let n = Math.max(1, Math.round(Number(colNum) || 1));
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function getSmartHeaderPreviewForTab_(sh, key, lastRow, lastCol) {
  if (!sh || lastRow < 1 || lastCol < 1 || key === 'cover') return [];
  const headerRow = getHeaderRowNumberForKey_(key, lastRow);
  if (headerRow < 1) return [];
  try {
    return sh.getRange(headerRow, 1, 1, Math.min(lastCol, 24))
      .getDisplayValues()[0]
      .map(function (v) { return String(v || '').trim(); })
      .filter(Boolean);
  } catch (_) {
    return [];
  }
}

function listWorkbookTabsSummary_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('No bound Google Spreadsheet found.');
  }

  let totalGridCells = 0;
  let visibleCount = 0;
  let hiddenCount = 0;
  let protectedCount = 0;
  let renamedReadyCount = 0;
  const coverSh = getCoverSheet_(ss);
  const coverId = coverSh ? coverSh.getSheetId() : null;

  const tabs = ss.getSheets().map(function (sh) {
    const name = sh.getName();
    const sid = sh.getSheetId();
    const lastRow = sh.getLastRow();
    const lastCol = sh.getLastColumn();
    const maxRows = sh.getMaxRows();
    const maxCols = sh.getMaxColumns();
    const totalCells = maxRows * maxCols;
    const usedCells = Math.max(lastRow, 1) * Math.max(lastCol, 1);
    const excessCells = Math.max(0, totalCells - usedCells);
    const hidden = sh.isSheetHidden();
    const prot = inspectSheetProtectionStatus_(sh);
    const cat = getCatalogEntryForSheet_(sh);
    const key = (coverId != null && sid === coverId) ? 'cover' : (cat ? cat.key : 'other');
    const isCover = key === 'cover';
    const headerRow = getHeaderRowNumberForKey_(key, lastRow);
    let tabColor = '';
    try { tabColor = sh.getTabColor() || ''; } catch (_) {}

    let sampleHeaders = [];
    if (lastRow > 0 && lastCol > 0) {
      sampleHeaders = sh.getRange(1, 1, 1, Math.min(lastCol, 15))
        .getDisplayValues()[0]
        .map(function (v) { return String(v || '').trim(); });
    }
    const smartHeaders = getSmartHeaderPreviewForTab_(sh, key, lastRow, lastCol);

    totalGridCells += totalCells;
    if (hidden) hiddenCount++; else visibleCount++;
    if (prot.protected) protectedCount++;
    if (cat && name === cat.shortName) renamedReadyCount++;

    return {
      name: name,
      shortName: cat ? cat.shortName : name,
      legacyNames: cat ? cat.legacyNames : [],
      key: key,
      isCover: isCover,
      autoSynced: Boolean(cat && cat.autoSynced),
      headerRow: headerRow,
      category: cat ? cat.category : 'other',
      keepVisible: isCover,
      expectedTabColor: cat ? cat.tabColor : '#64748b',
      expectedHeaderBg: cat ? cat.headerBg : '#0f172a',
      modules: cat ? cat.modules : 'Custom / Workbook Tab',
      description: cat ? cat.description : 'Additional spreadsheet tab inside the workbook.',
      tabColor: tabColor,
      sheetId: sid,
      hidden: hidden,
      protected: prot.protected,
      warningOnly: prot.warningOnly,
      protectionCount: prot.protectionCount,
      rows: lastRow,
      cols: lastCol,
      maxRows: maxRows,
      maxCols: maxCols,
      totalCells: totalCells,
      usedCells: usedCells,
      excessCells: excessCells,
      isShortName: cat ? (name === cat.shortName) : true,
      headers: smartHeaders,
      row1Preview: sampleHeaders
    };
  });

  let listFormulaCheck = null;
  const listSh = getPfListSheet_(ss);
  const guardsSh = getGuardsMasterRawSheet_(ss);
  const guardsNameEscaped = guardsSh
    ? guardsSh.getName().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    : 'Guards';
  if (listSh && listSh.getLastRow() >= 1 && listSh.getLastColumn() >= 1) {
    const lr = listSh.getLastRow();
    const lc = listSh.getLastColumn();
    const formulas = listSh.getRange(1, 1, lr, lc).getFormulas();
    let totalFormulas = 0;
    let refsData = 0;
    let refsPfActivated = 0;
    let refsGuardsMaster = 0;
    const sampleRow4 = {};
    const sampleDataFormulas = [];
    const samplePfFormulas = [];
    const headersRow3 = lr >= 3
      ? listSh.getRange(3, 1, 1, lc).getDisplayValues()[0].map(function (v) { return String(v || '').trim(); })
      : [];
    const guardsRegex = new RegExp("(^|[^A-Za-z0-9_])'?(?:GuardsMaster|Guards|" + guardsNameEscaped + ")'?!");

    for (let r = 0; r < lr; r++) {
      for (let c = 0; c < lc; c++) {
        const f = String(formulas[r][c] || '').trim();
        if (!f) continue;
        totalFormulas++;
        const cellAddr = colIndexToLetter_(c + 1) + (r + 1);
        if (r === 3) sampleRow4[cellAddr] = f;
        if (/(^|[^A-Za-z0-9_])'?(?:Data|PFData)'?!/.test(f)) {
          refsData++;
          if (sampleDataFormulas.length < 7) sampleDataFormulas.push(cellAddr + ': ' + f);
        }
        if (/(^|[^A-Za-z0-9_])'?(?:PFactivated|PFActive)'?!/.test(f)) {
          refsPfActivated++;
          if (samplePfFormulas.length < 7) samplePfFormulas.push(cellAddr + ': ' + f);
        }
        if (guardsRegex.test(f)) {
          refsGuardsMaster++;
        }
      }
    }

    listFormulaCheck = {
      row3Headers: headersRow3,
      totalFormulas: totalFormulas,
      referencesDataTab: refsData,
      referencesPfActivatedTab: refsPfActivated,
      referencesGuardsMasterTab: refsGuardsMaster,
      sampleRow4Formulas: sampleRow4,
      sampleDataFormulas: sampleDataFormulas,
      samplePfActivatedFormulas: samplePfFormulas,
      safeToDeleteDataTab: refsData === 0,
      safeToDeletePfActivatedTab: refsPfActivated === 0
    };
  }

  return {
    ok: true,
    spreadsheetName: ss.getName(),
    coverSheetName: coverSh ? coverSh.getName() : COVER_TAB_DEFAULT_NAME_,
    coverSheetId: coverId,
    tabCount: tabs.length,
    visibleCount: visibleCount,
    hiddenCount: hiddenCount,
    protectedCount: protectedCount,
    renamedReadyCount: renamedReadyCount,
    totalGridCells: totalGridCells,
    cellLimit: 10000000,
    usedPct: Math.round((totalGridCells / 10000000) * 10000) / 100,
    protectHideModeEnabled: isWorkbookProtectHideModeEnabled_(),
    tabs: tabs,
    catalog: SHEET_CATALOG_,
    listFormulaCheck: listFormulaCheck
  };
}

function getLastNonEmptyRowAndCol_(sh, capRows, capCols) {
  const lr = Math.min(sh.getLastRow(), capRows || sh.getMaxRows());
  const lc = Math.min(sh.getLastColumn(), capCols || sh.getMaxColumns());
  if (lr < 1 || lc < 1) return { rows: 1, cols: 1 };
  const disp = sh.getRange(1, 1, lr, lc).getDisplayValues();
  const forms = sh.getRange(1, 1, lr, lc).getFormulas();
  let lastDataRow = 1;
  let lastDataCol = 1;
  for (let r = lr - 1; r >= 0; r--) {
    let rowHasVal = false;
    for (let c = 0; c < lc; c++) {
      if (String(disp[r][c] || '').trim() !== '' || String(forms[r][c] || '').trim() !== '') {
        rowHasVal = true;
        if (c + 1 > lastDataCol) lastDataCol = c + 1;
      }
    }
    if (rowHasVal && r + 1 > lastDataRow) {
      lastDataRow = r + 1;
      break;
    }
  }
  for (let r = 0; r < lastDataRow; r++) {
    for (let c = lc - 1; c >= lastDataCol; c--) {
      if (String(disp[r][c] || '').trim() !== '' || String(forms[r][c] || '').trim() !== '') {
        if (c + 1 > lastDataCol) lastDataCol = c + 1;
        break;
      }
    }
  }
  return { rows: lastDataRow, cols: lastDataCol };
}

function trimSheetUnusedGrid_(sh, opts) {
  if (!sh) return { rowsRemoved: 0, colsRemoved: 0 };
  const o = opts || {};
  const cat = getCatalogEntryForSheet_(sh);
  const key = cat ? cat.key : '';
  const detected = getLastNonEmptyRowAndCol_(sh);

  let minKeepRows = Math.max(detected.rows, o.minRows || 1, sh.getFrozenRows() + 1, 2);
  let minKeepCols = Math.max(detected.cols, o.minCols || 1, sh.getFrozenColumns() + 1, 1);

  if (key === 'cover') {
    minKeepCols = Math.max(minKeepCols, 2);
  } else if (key === 'pflist') {
    // Preserve PFList / List formula staging rows (1..150) so array/slot formulas are never truncated
    minKeepRows = Math.max(minKeepRows, CONFIG.DEST_END_ROW);
  } else if (key === 'att') {
    minKeepCols = Math.max(minKeepCols, ATT_CONFIG.ATTENDANCE_HEADERS.length);
  } else if (key === 'mail') {
    minKeepCols = Math.max(minKeepCols, ATT_CONFIG.MAIL_LOG_HEADERS.length);
  }

  let rowsRemoved = 0;
  let colsRemoved = 0;
  const maxRows = sh.getMaxRows();
  if (maxRows > minKeepRows) {
    try {
      const delR = maxRows - minKeepRows;
      sh.deleteRows(minKeepRows + 1, delR);
      rowsRemoved = delR;
    } catch (_) {}
  }
  const maxCols = sh.getMaxColumns();
  if (maxCols > minKeepCols) {
    try {
      const delC = maxCols - minKeepCols;
      sh.deleteColumns(minKeepCols + 1, delC);
      colsRemoved = delC;
    } catch (_) {}
  }
  return { rowsRemoved: rowsRemoved, colsRemoved: colsRemoved };
}

function applyWarningProtectionToSheet_(sh) {
  if (!sh) return false;
  let protections = [];
  try {
    protections = sh.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
  } catch (_) {
    protections = [];
  }
  if (protections.length > 1) {
    for (let i = 1; i < protections.length; i++) {
      try { protections[i].remove(); } catch (_) {}
    }
  }
  let prot = protections[0] || null;
  if (!prot) {
    prot = sh.protect();
  }
  prot.setWarningOnly(true);
  try {
    prot.setDescription('G4S Cumilla Managed Sheet — Edit carefully (App synced).');
  } catch (_) {}
  return true;
}

function styleGenericManagedSheet_(sh, headerRowNum, headerBg, tabColor, stripeEvenBg, borderHex) {
  if (!sh) return;
  try { if (tabColor) sh.setTabColor(tabColor); } catch (_) {}
  const lastRow = sh.getLastRow();
  const lastCol = sh.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return;

  const hRow = Math.min(Math.max(headerRowNum || 1, 1), lastRow);
  try { sh.setFrozenRows(hRow); } catch (_) {}

  const hdrRange = sh.getRange(hRow, 1, 1, lastCol);
  hdrRange
    .setBackground(headerBg || '#0f172a')
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle')
    .setWrap(true)
    .setBorder(true, true, true, true, true, true, borderHex || headerBg || '#334155', SpreadsheetApp.BorderStyle.SOLID);
  try { sh.setRowHeight(hRow, 28); } catch (_) {}

  if (lastRow > hRow) {
    const dataRows = lastRow - hRow;
    const dataRange = sh.getRange(hRow + 1, 1, dataRows, lastCol);
    dataRange
      .setVerticalAlignment('middle')
      .setBorder(true, true, true, true, true, true, '#cbd5e1', SpreadsheetApp.BorderStyle.SOLID);
    const bgs = [];
    for (let i = 0; i < dataRows; i++) {
      const c = (i % 2 === 1) ? (stripeEvenBg || '#f8fafc') : '#ffffff';
      bgs.push(new Array(lastCol).fill(c));
    }
    dataRange.setBackgrounds(bgs);
  }
}

function applyColorfulDesignToSheet_(sh) {
  if (!sh) return;
  const cat = getCatalogEntryForSheet_(sh);
  const key = cat ? cat.key : 'other';
  const tabColor = (cat && cat.tabColor) || '#475569';
  const headerBg = (cat && cat.headerBg) || '#0f172a';

  try { sh.setTabColor(tabColor); } catch (_) {}

  if (key === 'cover') {
    // Keep empty visible cover tab completely untouched so user notes/renames work freely
    return;
  }
  if (key === 'att') {
    formatSheetBeautifully_(sh, 'attendance');
    return;
  }
  if (key === 'mail') {
    formatSheetBeautifully_(sh, 'mailLogs');
    return;
  }
  if (key === 'guards') {
    if (sh.getLastRow() >= 2 && sh.getLastColumn() >= 1) {
      const lc = sh.getLastColumn();
      try { sh.setRowHeight(1, 30); sh.setRowHeight(2, 28); } catch (_) {}
      try {
        sh.getRange(2, 1, 1, lc).setBorder(true, true, true, true, true, true, '#334155', SpreadsheetApp.BorderStyle.SOLID);
      } catch (_) {}
    }
    return;
  }
  if (key === 'active' || key === 'inactive') {
    return;
  }
  if (key === 'nr_client') {
    return;
  }
  if (key === 'iddata') {
    try {
      if (sh.getLastRow() >= 2 && sh.getLastColumn() >= 2) {
        sh.getRange(1, 1, 1, Math.min(2, sh.getLastColumn())).setBackground('#0f766e');
        if (sh.getLastColumn() > 2) {
          sh.getRange(1, 3, 1, sh.getLastColumn() - 2).setBackground('#115e59').setFontColor('#ccfbf1');
        }
        sh.getRange(2, 1, 1, 2).setBackground('#0d9488');
        if (sh.getLastColumn() > 2) {
          sh.getRange(2, 3, 1, sh.getLastColumn() - 2).setBackground('#b45309');
        }
      }
    } catch (_) {}
    return;
  }
  if (key === 'nrguards') {
    styleGenericManagedSheet_(sh, 1, '#155e75', '#0891b2', '#ecfeff', '#0891b2');
    return;
  }
  if (key === 'wages') {
    styleGenericManagedSheet_(sh, 1, '#92400e', '#d97706', '#fffbeb', '#b45309');
    if (sh.getLastColumn() >= 1) {
      try {
        for (let c = 1; c <= sh.getLastColumn(); c++) {
          sh.autoResizeColumn(c);
          const curW = sh.getColumnWidth(c);
          if (curW < 95) sh.setColumnWidth(c, 95);
          if (curW > 240) sh.setColumnWidth(c, 240);
        }
      } catch (_) {}
    }
    return;
  }
  if (key === 'pflogs') {
    styleGenericManagedSheet_(sh, 1, '#334155', '#475569', '#f8fafc', '#475569');
    return;
  }
  if (key === 'pfbatch') {
    if (sh.getLastRow() >= 1 && sh.getLastColumn() >= 1) {
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, sh.getLastColumn())
        .setBackground('#78350f')
        .setFontColor('#ffffff')
        .setFontWeight('bold')
        .setHorizontalAlignment('center')
        .setVerticalAlignment('middle');
      sh.setRowHeight(1, 28);
      if (sh.getLastRow() >= 2) {
        sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn())
          .setBorder(true, true, true, true, true, true, '#cbd5e1', SpreadsheetApp.BorderStyle.SOLID);
      }
    }
    return;
  }
  if (key === 'pflist' || key === 'pfactive' || key === 'pfdata') {
    const lr = sh.getLastRow();
    const lc = sh.getLastColumn();
    if (lr >= 1 && lc >= 1) {
      const hRow = (key === 'pflist' || key === 'pfactive') ? (lr >= 3 ? 3 : 1) : 1;
      try {
        sh.getRange(hRow, 1, 1, lc)
          .setBackground(headerBg)
          .setFontColor('#ffffff')
          .setFontWeight('bold')
          .setVerticalAlignment('middle')
          .setBorder(true, true, true, true, true, true, tabColor, SpreadsheetApp.BorderStyle.SOLID);
        if (key === 'pflist' && lr >= 1 && lc >= 1) {
          sh.getRange(1, 1, 1, lc).setBackground('#ecfdf5').setFontColor('#065f46').setFontWeight('bold');
        }
        const styleEndRow = key === 'pfdata' ? Math.min(lr, 285) : lr;
        if (styleEndRow > hRow) {
          sh.getRange(hRow + 1, 1, styleEndRow - hRow, lc)
            .setBorder(true, true, true, true, true, true, '#cbd5e1', SpreadsheetApp.BorderStyle.SOLID);
        }
      } catch (_) {}
    }
    return;
  }

  styleGenericManagedSheet_(sh, 1, headerBg, tabColor, '#f8fafc', '#334155');
}

function renameWorkbookTabsToShort_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new Error('No bound Google Spreadsheet found.');

    const renamed = [];
    const skipped = [];
    const sheets = ss.getSheets();

    for (let i = 0; i < sheets.length; i++) {
      const sh = sheets[i];
      const curName = sh.getName();
      if (isCoverSheet_(sh)) continue;

      let targetName = '';
      if (curName.indexOf('NR - ') === 0) {
        const clientPart = curName.slice(5).trim();
        targetName = ('NR-' + clientPart).slice(0, 99);
      } else {
        const cat = getCatalogEntryForSheet_(sh);
        if (cat && cat.shortName && cat.key !== 'nr_client' && cat.key !== 'cover') {
          targetName = cat.shortName;
        }
      }

      if (!targetName || curName === targetName) continue;

      const collision = ss.getSheetByName(targetName);
      if (collision && collision.getSheetId() !== sh.getSheetId()) {
        skipped.push({ from: curName, to: targetName, reason: 'Target tab name already exists' });
        continue;
      }
      sh.setName(targetName);
      renamed.push({ from: curName, to: targetName });
    }

    SpreadsheetApp.flush();
    return {
      ok: true,
      renamedCount: renamed.length,
      skippedCount: skipped.length,
      renamed: renamed,
      skipped: skipped,
      summary: listWorkbookTabsSummary_(),
      message: renamed.length > 0
        ? ('Renamed ' + renamed.length + ' tab(s) to short default names.')
        : 'All standard tabs already use short names.'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function renameSingleWorkbookTab_(payload) {
  const rawId = payload && payload.sheetId;
  const rawCurrentName = String((payload && payload.currentName) || '').trim();
  const rawNewName = String((payload && payload.newName) || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!rawNewName) {
    return { ok: false, code: 'NAME_REQUIRED', message: 'Enter a new tab name.' };
  }
  if (/[:\\/?*\[\]]/.test(rawNewName)) {
    return { ok: false, code: 'INVALID_CHARS', message: 'Tab names cannot contain : \\ / ? * [ ]' };
  }
  const cleanNewName = rawNewName.slice(0, 99);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new Error('No bound Google Spreadsheet found.');

    let sh = rawId != null && rawId !== '' ? findSheetById_(ss, rawId) : null;
    if (!sh && rawCurrentName) {
      sh = ss.getSheetByName(rawCurrentName);
    }
    if (!sh) {
      return { ok: false, code: 'NOT_FOUND', message: 'Tab not found in spreadsheet.' };
    }

    const oldName = sh.getName();
    const cat = getCatalogEntryForSheet_(sh);
    if (cat) {
      if (cat.key === 'cover') registerSheetIdForKey_('cover', sh);
      else if (cat.key === 'nr_client') registerNrClientSheetId_(sh, nrExtractClientFromSheetName_(oldName));
      else registerSheetIdForKey_(cat.key, sh);
    }

    if (oldName === cleanNewName) {
      return {
        ok: true,
        sheetId: sh.getSheetId(),
        oldName: oldName,
        newName: cleanNewName,
        summary: listWorkbookTabsSummary_(),
        message: 'Tab is already named "' + cleanNewName + '".'
      };
    }

    const collision = ss.getSheetByName(cleanNewName);
    if (collision && collision.getSheetId() !== sh.getSheetId()) {
      return { ok: false, code: 'NAME_EXISTS', message: 'Another tab is already named "' + cleanNewName + '".' };
    }

    sh.setName(cleanNewName);
    SpreadsheetApp.flush();

    return {
      ok: true,
      sheetId: sh.getSheetId(),
      oldName: oldName,
      newName: cleanNewName,
      summary: listWorkbookTabsSummary_(),
      message: 'Renamed "' + oldName + '" → "' + cleanNewName + '" (sheetId locked, all app links preserved).'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function designAndTrimAllWorkbookTabs_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new Error('No bound Google Spreadsheet found.');

    const sheets = ss.getSheets();
    let totalRowsRemoved = 0;
    let totalColsRemoved = 0;
    const details = [];

    for (let i = 0; i < sheets.length; i++) {
      const sh = sheets[i];
      applyColorfulDesignToSheet_(sh);
      const trimRes = trimSheetUnusedGrid_(sh);
      totalRowsRemoved += trimRes.rowsRemoved;
      totalColsRemoved += trimRes.colsRemoved;
      details.push({
        name: sh.getName(),
        rowsRemoved: trimRes.rowsRemoved,
        colsRemoved: trimRes.colsRemoved,
        maxRows: sh.getMaxRows(),
        maxCols: sh.getMaxColumns()
      });
    }

    SpreadsheetApp.flush();
    const summary = listWorkbookTabsSummary_();
    return {
      ok: true,
      tabsStyled: sheets.length,
      totalRowsRemoved: totalRowsRemoved,
      totalColsRemoved: totalColsRemoved,
      details: details,
      summary: summary,
      message: 'Beautified ' + sheets.length + ' tab(s) and trimmed ' + totalRowsRemoved + ' blank row(s) & ' + totalColsRemoved + ' blank column(s).'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function applyVisibilityAndProtectionPolicy_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new Error('No bound Google Spreadsheet found.');

    PropertiesService.getScriptProperties().setProperty(WORKBOOK_PROTECT_HIDE_PROP_, '1');

    // Ensure empty cover tab ("home") exists, is visible, positioned #1, and unlocked
    const coverSh = ensureCoverHomeSheet_(ss);
    const coverId = coverSh ? coverSh.getSheetId() : -1;
    if (coverSh) {
      try { coverSh.showSheet(); } catch (_) {}
      try {
        ss.setActiveSheet(coverSh);
        ss.moveActiveSheet(1);
      } catch (_) {}
      try {
        const coverProts = coverSh.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
        for (let p = 0; p < coverProts.length; p++) {
          try { coverProts[p].remove(); } catch (_) {}
        }
      } catch (_) {}
    }

    const sheets = ss.getSheets();
    let hiddenCount = 0;
    let protectedCount = 0;

    for (let i = 0; i < sheets.length; i++) {
      const sh = sheets[i];
      if (sh.getSheetId() === coverId) {
        try { sh.showSheet(); } catch (_) {}
        continue;
      }
      if (applyWarningProtectionToSheet_(sh)) {
        protectedCount++;
      }
      try {
        sh.hideSheet();
        hiddenCount++;
      } catch (_) {}
    }

    SpreadsheetApp.flush();
    const summary = listWorkbookTabsSummary_();
    return {
      ok: true,
      visibleTab: coverSh ? coverSh.getName() : COVER_TAB_DEFAULT_NAME_,
      hiddenCount: hiddenCount,
      protectedCount: protectedCount,
      summary: summary,
      message: 'Only empty "' + (coverSh ? coverSh.getName() : 'home') + '" tab is visible; hid all ' + hiddenCount + ' data tab(s) & warning-locked ' + protectedCount + ' tab(s).'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function optimizeWorkbookAllInOne_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('No bound Google Spreadsheet found.');
  ensureCoverHomeSheet_(ss);
  const cleanupRes = removeLegacyGuardSplitTabs_(ss);
  const designRes = designAndTrimAllWorkbookTabs_();
  const protRes = applyVisibilityAndProtectionPolicy_();
  const deletedNote = (cleanupRes && cleanupRes.deletedCount > 0)
    ? (', removed duplicate tab(s): ' + cleanupRes.deleted.join(', '))
    : '';
  return {
    ok: true,
    tabsStyled: designRes.tabsStyled,
    totalRowsRemoved: designRes.totalRowsRemoved,
    totalColsRemoved: designRes.totalColsRemoved,
    duplicateTabsRemoved: cleanupRes ? cleanupRes.deleted : [],
    visibleTab: protRes.visibleTab,
    hiddenCount: protRes.hiddenCount,
    protectedCount: protRes.protectedCount,
    summary: protRes.summary,
    message:
      'Done! Styled ' + designRes.tabsStyled + ' tab(s), trimmed ' +
      designRes.totalRowsRemoved + ' blank rows & ' + designRes.totalColsRemoved +
      ' cols' + deletedNote + ', kept only "' + protRes.visibleTab +
      '" visible, and hid & protected all ' + protRes.hiddenCount + ' data tab(s).'
  };
}

function sanitizeSheetCellInput_(rawVal, allowFormula) {
  if (rawVal == null) return { ok: true, value: '' };
  const str = String(rawVal).replace(/[\r\n\t]+/g, ' ');
  const trimmed = str.trim();
  if (!trimmed) return { ok: true, value: '' };
  if (trimmed.charAt(0) === '=') {
    if (!allowFormula) {
      return {
        ok: false,
        code: 'FORMULA_NOT_ALLOWED',
        message: 'Formula editing is locked by default. Enable formula overwrite if you intentionally want to write a formula.'
      };
    }
    return { ok: true, value: trimmed };
  }
  return { ok: true, value: str, forceText: /^[+\-@]/.test(trimmed) };
}

function previewSheetTabData_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('No bound Google Spreadsheet found.');

  const sh = findSheetById_(ss, payload && payload.sheetId) ||
    (payload && payload.sheetName ? ss.getSheetByName(String(payload.sheetName).trim()) : null);
  if (!sh) {
    return { ok: false, code: 'NOT_FOUND', message: 'Selected tab was not found.' };
  }

  const cat = getCatalogEntryForSheet_(sh);
  const key = cat ? cat.key : (isCoverSheet_(sh) ? 'cover' : 'other');
  const lastRow = sh.getLastRow();
  const lastCol = sh.getLastColumn();
  const maxRows = sh.getMaxRows();
  const maxCols = sh.getMaxColumns();
  const headerRow = getHeaderRowNumberForKey_(key, lastRow);
  const search = String((payload && payload.search) || '').trim().toLowerCase();
  const offset = Math.max(0, Math.round(Number(payload && payload.offset) || 0));
  const limit = Math.min(80, Math.max(10, Math.round(Number(payload && payload.limit) || 40)));

  const readCols = Math.min(Math.max(lastCol, 1), 60);
  const readRows = lastRow;

  const columns = [];
  let headerVals = [];
  if (headerRow >= 1 && readRows >= headerRow && readCols >= 1) {
    headerVals = sh.getRange(headerRow, 1, 1, readCols).getDisplayValues()[0];
  }
  for (let c = 0; c < readCols; c++) {
    const lbl = String((headerVals && headerVals[c]) || '').trim();
    columns.push({
      col: c + 1,
      colLetter: colIndexToLetter_(c + 1),
      label: lbl || ('Col ' + colIndexToLetter_(c + 1))
    });
  }

  const allDataRows = [];
  if (readRows >= 1 && readCols >= 1) {
    const disp = sh.getRange(1, 1, readRows, readCols).getDisplayValues();
    const forms = sh.getRange(1, 1, readRows, readCols).getFormulas();
    for (let r = 0; r < readRows; r++) {
      const rowNum = r + 1;
      const isProtectedRow = headerRow > 0 && rowNum <= headerRow;
      if (isProtectedRow && search) continue;

      if (search) {
        let matched = false;
        for (let c = 0; c < readCols; c++) {
          if (String(disp[r][c] || '').toLowerCase().indexOf(search) !== -1) {
            matched = true;
            break;
          }
        }
        if (!matched) continue;
      }

      const cells = new Array(readCols);
      for (let c = 0; c < readCols; c++) {
        cells[c] = {
          col: c + 1,
          colLetter: columns[c].colLetter,
          value: String(disp[r][c] == null ? '' : disp[r][c]),
          formula: String(forms[r][c] || '').trim()
        };
      }
      allDataRows.push({
        rowNum: rowNum,
        isHeaderOrTitle: isProtectedRow,
        cells: cells
      });
    }
  }

  const totalMatched = allDataRows.length;
  const safeOffset = offset >= totalMatched ? 0 : offset;
  const pagedRows = allDataRows.slice(safeOffset, safeOffset + limit);

  return {
    ok: true,
    sheetId: sh.getSheetId(),
    sheetName: sh.getName(),
    key: key,
    isCover: key === 'cover',
    autoSynced: Boolean(cat && cat.autoSynced),
    headerRow: headerRow,
    protectedHeaderRows: headerRow,
    lastRow: lastRow,
    lastCol: lastCol,
    maxRows: maxRows,
    maxCols: maxCols,
    columns: columns,
    totalRows: totalMatched,
    offset: safeOffset,
    limit: limit,
    rows: pagedRows
  };
}

function updateSheetTabRowCells_(payload) {
  const rowNum = Math.round(Number(payload && payload.rowNum) || 0);
  const updates = Array.isArray(payload && payload.updates) ? payload.updates : [];
  if (rowNum < 1) {
    return { ok: false, code: 'INVALID_ROW', message: 'Invalid row number.' };
  }
  if (updates.length === 0) {
    return { ok: false, code: 'NO_UPDATES', message: 'No cell changes to save.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new Error('No bound Google Spreadsheet found.');
    const sh = findSheetById_(ss, payload && payload.sheetId);
    if (!sh) {
      return { ok: false, code: 'NOT_FOUND', message: 'Selected tab was not found.' };
    }

    let maxCol = 1;
    const prepared = [];
    for (let i = 0; i < updates.length; i++) {
      const u = updates[i] || {};
      const col = Math.round(Number(u.col) || 0);
      if (col < 1 || col > 80) {
        return { ok: false, code: 'INVALID_COL', message: 'Column out of range: ' + col };
      }
      if (col > maxCol) maxCol = col;
      const allowFormula = Boolean(u.forceFormulaOverwrite);
      const parsedVal = sanitizeSheetCellInput_(u.value, allowFormula);
      if (!parsedVal.ok) return parsedVal;
      prepared.push({
        col: col,
        value: parsedVal.value,
        forceText: Boolean(parsedVal.forceText),
        forceFormulaOverwrite: allowFormula
      });
    }

    ensureSheetGridCapacity_(sh, rowNum, maxCol);

    for (let i = 0; i < prepared.length; i++) {
      const item = prepared[i];
      const cell = sh.getRange(rowNum, item.col);
      const existingFormula = String(cell.getFormula() || '').trim();
      if (existingFormula && !item.forceFormulaOverwrite) {
        return {
          ok: false,
          code: 'FORMULA_PROTECTED',
          message: 'Cell ' + colIndexToLetter_(item.col) + rowNum + ' contains a formula. Unlock the formula checkbox to overwrite it.'
        };
      }
      if (item.forceText) {
        cell.setNumberFormat('@');
      }
      cell.setValue(item.value);
    }

    SpreadsheetApp.flush();
    return {
      ok: true,
      sheetId: sh.getSheetId(),
      sheetName: sh.getName(),
      rowNum: rowNum,
      updatedCount: prepared.length,
      summary: listWorkbookTabsSummary_(),
      message: 'Saved ' + prepared.length + ' cell change(s) on Row ' + rowNum + ' of "' + sh.getName() + '".'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function addSheetTabRow_(payload) {
  const values = Array.isArray(payload && payload.values) ? payload.values : [];
  if (values.length === 0) {
    return { ok: false, code: 'EMPTY_ROW', message: 'Provide at least one column value to add a row.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new Error('No bound Google Spreadsheet found.');
    const sh = findSheetById_(ss, payload && payload.sheetId);
    if (!sh) {
      return { ok: false, code: 'NOT_FOUND', message: 'Selected tab was not found.' };
    }

    const cat = getCatalogEntryForSheet_(sh);
    const key = cat ? cat.key : (isCoverSheet_(sh) ? 'cover' : 'other');
    const colCount = Math.min(Math.max(values.length, sh.getLastColumn(), 1), 80);
    const headerRow = getHeaderRowNumberForKey_(key, sh.getLastRow());
    const targetRow = Math.max(sh.getLastRow(), headerRow) + 1;

    const rowOut = new Array(colCount);
    const textCols = [];
    for (let c = 0; c < colCount; c++) {
      const parsed = sanitizeSheetCellInput_(c < values.length ? values[c] : '', Boolean(payload && payload.allowFormula));
      if (!parsed.ok) return parsed;
      rowOut[c] = parsed.value;
      if (parsed.forceText) textCols.push(c + 1);
    }

    ensureSheetGridCapacity_(sh, targetRow, colCount);
    for (let t = 0; t < textCols.length; t++) {
      sh.getRange(targetRow, textCols[t]).setNumberFormat('@');
    }
    sh.getRange(targetRow, 1, 1, colCount).setValues([rowOut]);

    try {
      sh.getRange(targetRow, 1, 1, colCount)
        .setVerticalAlignment('middle')
        .setBorder(true, true, true, true, true, true, '#cbd5e1', SpreadsheetApp.BorderStyle.SOLID);
    } catch (_) {}

    SpreadsheetApp.flush();
    return {
      ok: true,
      sheetId: sh.getSheetId(),
      sheetName: sh.getName(),
      addedRowNum: targetRow,
      summary: listWorkbookTabsSummary_(),
      message: 'Added Row ' + targetRow + ' to "' + sh.getName() + '".'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function deleteSheetTabRows_(payload) {
  const rawRows = Array.isArray(payload && payload.rowNums) ? payload.rowNums : [];
  if (rawRows.length === 0) {
    return { ok: false, code: 'NO_ROWS', message: 'Select at least one row to delete.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new Error('No bound Google Spreadsheet found.');
    const sh = findSheetById_(ss, payload && payload.sheetId);
    if (!sh) {
      return { ok: false, code: 'NOT_FOUND', message: 'Selected tab was not found.' };
    }

    const cat = getCatalogEntryForSheet_(sh);
    const key = cat ? cat.key : (isCoverSheet_(sh) ? 'cover' : 'other');
    const lastRow = sh.getLastRow();
    const headerRow = getHeaderRowNumberForKey_(key, lastRow);

    const uniqueMap = {};
    const validRows = [];
    for (let i = 0; i < rawRows.length; i++) {
      const rn = Math.round(Number(rawRows[i]) || 0);
      if (rn < 1 || uniqueMap[rn]) continue;
      if (headerRow > 0 && rn <= headerRow) {
        return {
          ok: false,
          code: 'PROTECTED_HEADER_ROW',
          message: 'Row ' + rn + ' is part of the header/title rows (1..' + headerRow + ') and cannot be deleted.'
        };
      }
      uniqueMap[rn] = true;
      validRows.push(rn);
    }

    if (validRows.length === 0) {
      return { ok: false, code: 'NO_VALID_ROWS', message: 'No valid data rows to delete.' };
    }

    // Delete from bottom upwards so earlier row indices stay intact
    validRows.sort(function (a, b) { return b - a; });
    let deletedCount = 0;
    for (let i = 0; i < validRows.length; i++) {
      const rn = validRows[i];
      if (rn > sh.getMaxRows()) continue;
      if (sh.getMaxRows() <= 1) {
        sh.getRange(1, 1, 1, Math.max(sh.getMaxColumns(), 1)).clearContent();
      } else {
        sh.deleteRow(rn);
      }
      deletedCount++;
    }

    trimSheetUnusedGrid_(sh);
    SpreadsheetApp.flush();

    return {
      ok: true,
      sheetId: sh.getSheetId(),
      sheetName: sh.getName(),
      deletedCount: deletedCount,
      summary: listWorkbookTabsSummary_(),
      message: 'Deleted ' + deletedCount + ' row(s) from "' + sh.getName() + '".'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function extractSpreadsheetId_(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/);
  if (m && m[1]) return m[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(s)) return s;
  return '';
}

function normalizeHeaderKey_(raw) {
  return String(raw || '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019'`]/g, '')
    .replace(/\s+/g, ' ');
}

const EXTRA_GUARD_FIELDS_ = [
  // Personal & Contact (group: personal)
  { header: "Father's Name", aliases: ["father's name", 'fathers name', 'father name'], group: 'personal', width: 165, align: 'left' },
  { header: "Mother's Name", aliases: ["mother's name", 'mothers name', 'mother name'], group: 'personal', width: 165, align: 'left' },
  { header: 'Date of Birth', aliases: ['date of birth', 'dob', 'birth date'], group: 'personal', width: 105, align: 'center' },
  { header: 'Age', aliases: ['age'], group: 'personal', width: 58, align: 'center' },
  {
    header: 'Mobile No',
    aliases: [
      'mobile no', 'mobile no.', 'mobile number', 'mobile', 'mobile #',
      'mob no', 'mob. no', 'mob. no.', 'mob number', 'mob',
      'phone no', 'phone no.', 'phone number', 'phone', 'ph no', 'ph. no',
      'contact no', 'contact no.', 'contact number', 'contact', 'contract no', 'contract number',
      'cell no', 'cell no.', 'cell number', 'cell', 'cell phone',
      'personal mobile', 'personal mobile no', 'personal mobile number',
      'personal phone', 'personal contact', 'personal contact no', 'personal no',
      'own mobile', 'own mobile no', 'guard mobile', 'guards mobile', 'guard mobile no',
      'employee mobile', 'emp mobile', 'self mobile',
      'telephone', 'tel no', 'tel', 'whatsapp', 'whatsapp no', 'whatsapp number',
      'মোবাইল', 'মোবাইল নং', 'মোবাইল নম্বর', 'ফোন', 'ফোন নং', 'ফোন নম্বর'
    ],
    group: 'personal',
    width: 118,
    align: 'center',
    isText: true
  },
  { header: 'E-Mail', aliases: ['e-mail', 'email', 'mail'], group: 'personal', width: 175, align: 'left' },
  {
    header: 'Blood Group',
    aliases: [
      'blood group', 'blood', 'blood gr', 'blood grp', 'blood type',
      'b group', 'b g', 'bg', 'blood g',
      'রক্তের গ্রুপ', 'রক্তের ধরন', 'রক্তের ধরণ', 'ব্লাড গ্রুপ'
    ],
    group: 'personal',
    width: 88,
    align: 'center'
  },
  { header: 'Marital Status', aliases: ['marital status'], group: 'personal', width: 96, align: 'center' },
  { header: 'Education', aliases: ['education', 'qualification'], group: 'personal', width: 110, align: 'center' },
  { header: 'Height (Feet)', aliases: ['height (feet)', 'height feet', 'feet'], group: 'personal', width: 82, align: 'center' },
  { header: 'Height (Inch)', aliases: ['height (inch)', 'height inch', 'inch'], group: 'personal', width: 82, align: 'center' },
  { header: 'NID Number', aliases: ['nid number', 'nid', 'nid no'], group: 'personal', width: 140, align: 'center', isText: true },
  { header: 'BC Number', aliases: ['bc number', 'bc no', 'birth certificate', 'bc'], group: 'personal', width: 140, align: 'center', isText: true },
  { header: 'District', aliases: ['district'], group: 'personal', width: 110, align: 'center' },
  { header: 'Home Address', aliases: ['home address', 'address', 'permanent address'], group: 'personal', width: 220, align: 'left' },
  // Training, Posting & Referee (group: ops)
  {
    header: 'Batch No',
    aliases: [
      'batch no', 'batch no.', 'batch number', 'batch', 'batchno', 'batch #',
      'batch id', 'batch code', 'batch sl', 'batch name',
      'trg batch', 'trg batch no', 'trg batch no.', 'trg batch number',
      'training batch', 'training batch no', 'training batch no.', 'training batch number',
      'basic batch', 'basic batch no', 'induction batch', 'induction batch no',
      'cts batch', 'cts batch no', 'dts batch', 'dts batch no',
      'recruit batch', 'joining batch', 'course no', 'course batch',
      'b no', 'b.no', 'b/no',
      'ব্যাচ নং', 'ব্যাচ নম্বর', 'ব্যাচ'
    ],
    group: 'ops',
    width: 88,
    align: 'center',
    isText: true
  },
  {
    header: 'Passing Out Date',
    aliases: [
      'passing out date', 'passing out', 'pass out date', 'pass out',
      'passing-out date', 'passing out dt', 'passout date', 'passout',
      'passing date', 'date of passing out', 'date of pass out',
      'p/o date', 'po date', 'p.o date', 'p.o. date',
      'training completion date', 'trg completion date', 'completion date',
      'course end date', 'course completion date',
      'পাসিং আউট তারিখ', 'পাসিং আউট ডেট', 'পাসিং আউট'
    ],
    group: 'ops',
    width: 112,
    align: 'center',
    isText: true
  },
  { header: 'Referee Clock', aliases: ['referee clock'], group: 'ops', width: 100, align: 'center', isText: true },
  { header: 'Referee Name', aliases: ['referee name'], group: 'ops', width: 155, align: 'left' },
  { header: 'Referee Rank', aliases: ['referee rank'], group: 'ops', width: 115, align: 'center' },
  { header: 'Ex-G4S / Old Clock', aliases: ['ex-g4s / old clock', 'old clock', 'old clock no', 'old clock number', 'previous clock', 'prev clock', 'ex-g4s clock', 'ex g4s clock', 'ex-g4s', 'ex g4s / old clock'], group: 'ops', width: 125, align: 'center', isText: true },
  { header: 'Remarks', aliases: ['remarks', 'remark', 'note', 'notes'], group: 'ops', width: 180, align: 'left' },
  // Bangla Information (group: bn)
  { header: 'নাম', aliases: ['নাম'], group: 'bn', width: 165, align: 'left' },
  { header: 'পিতার নাম', aliases: ['পিতার নাম'], group: 'bn', width: 165, align: 'left' },
  { header: 'মাতার নাম', aliases: ['মাতার নাম'], group: 'bn', width: 165, align: 'left' },
  { header: 'স্থায়ী জেলা', aliases: ['স্থায়ী জেলা', 'স্থায়ী জেলা'], group: 'bn', width: 115, align: 'center' },
  { header: 'স্থায়ী ঠিকানা', aliases: ['স্থায়ী ঠিকানা', 'স্থায়ী ঠিকানা'], group: 'bn', width: 220, align: 'left' }
];

const ID_USER_DATA_SHEET_NAME_ = 'IDData';
const ID_USER_DATA_SHEET_LEGACY_ = 'ID_User_Data';

const USER_INPUT_IDCARD_FIELDS_ = [
  { key: 'name', header: '[User Input] ID Card Name', tabHeader: 'ID Card Name', width: 175, align: 'left' },
  { key: 'rank', header: '[User Input] ID Card Rank', tabHeader: 'ID Card Rank', width: 145, align: 'center' },
  { key: 'joining', header: '[User Input] ID Card Joining Date', tabHeader: 'ID Card Joining Date', width: 145, align: 'center', isText: true },
  { key: 'phone', header: '[User Input] ID Card Mobile', tabHeader: 'ID Card Mobile', width: 125, align: 'center', isText: true },
  { key: 'blood', header: '[User Input] ID Card Blood Group', tabHeader: 'ID Card Blood Group', width: 120, align: 'center' },
  { key: 'nid', header: '[User Input] ID Card NID', tabHeader: 'ID Card NID', width: 145, align: 'center', isText: true },
  { key: 'address', header: '[User Input] ID Card Address', tabHeader: 'ID Card Address', width: 230, align: 'left' },
  { key: 'type', header: '[User Input] ID Card Type', tabHeader: 'ID Card Type', width: 105, align: 'center' },
  { key: 'division', header: '[User Input] ID Card Division', tabHeader: 'ID Card Division', width: 145, align: 'center' },
  { key: 'updatedAt', header: '[User Input] ID Card Updated At', tabHeader: 'ID Card Updated At', width: 155, align: 'center', isText: true }
];

const BANK_ACCOUNT_FIELDS_ = [
  {
    key: 'bankName',
    header: 'Bank Name',
    aliases: ['bank name', 'bank', 'name of bank', 'bank title', 'payment bank', 'bank / mfs', 'bank/mfs'],
    width: 195,
    align: 'left',
    isText: true
  },
  {
    key: 'accountNumber',
    header: 'Bank Account Number',
    aliases: [
      'bank account number',
      'bank account no',
      'bank account',
      'bank a/c',
      'bank ac',
      'a/c number',
      'a/c no',
      'ac number',
      'ac no',
      'account number',
      'account no',
      'acc number',
      'acc no',
      'dbbl a/c',
      'dbbl ac',
      'dbbl account',
      'salary a/c',
      'salary account'
    ],
    width: 175,
    align: 'center',
    isText: true
  }
];

function pickBetterMergedText_(existing, incoming) {
  const a = cleanFieldValue_(existing);
  const b = cleanFieldValue_(incoming);
  if (!a) return b;
  if (!b) return a;
  const aNorm = a.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const bNorm = b.replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (aNorm === bNorm) {
    return b.length > a.length ? b : a;
  }
  if (aNorm && bNorm.indexOf(aNorm) !== -1 && b.length > a.length) {
    return b;
  }
  return a;
}

/**
 * Creates or refreshes a clean, styled "GuardsMaster" tab combining every guard's
 * info from Data, PFactivated, List, plus an optional external Google Sheet or uploaded file.
 * - NEVER modifies or deletes any existing tab.
 * - NEVER reads sensitive email/password columns in Data rows 296+.
 */
function buildGuardsMasterTab_(payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('No bound Google Spreadsheet found.');
  }

  const TAB_NAME = resolveTabNameForCreate_(ss, 'Guards', ['GuardsMaster']);
  const endOfMonth = getEndOfCurrentMonth_();
  const map = {}; // key: normalized clock -> merged record
  const order = []; // preserves natural order (Data first, then extras)

  function ensureGuard(rawClock) {
    const clock = normalizeClockInput_(rawClock);
    if (!clock) return null;
    if (!map[clock]) {
      map[clock] = {
        clock: clock,
        name: '',
        rank: '',
        joiningDate: '',
        serviceYears: -1,
        serviceLength: '',
        pfActivated: false,
        listSubmitted: false,
        isNewFromExtra: false,
        extra: {},
        userInput: {},
        bank: {},
        sources: {}
      };
      order.push(clock);
    }
    return map[clock];
  }

  // 0) Snapshot existing Guards/GuardsMaster base/PF/Extra/[User Input]/Bank/custom state so data is preserved across rebuilds
  const prevMasterSheet = getGuardsMasterRawSheet_(ss);
  const prevMasterByClock = {};
  const prevMasterOrder = [];
  const knownHeaderKeys = {};
  [
    'sl', 'clock number', 'employee name', 'designation / rank',
    'joining date', 'service length', 'pf status', 'pf activated',
    'list submitted', 'list sl', 'submission id', 'submitted at',
    'latest duty post', 'attendance logs', 'trg id', 'posting zone',
    'referee zone', 'sources'
  ].forEach(function (k) { knownHeaderKeys[k] = true; });
  EXTRA_GUARD_FIELDS_.forEach(function (f) { knownHeaderKeys[normalizeHeaderKey_(f.header)] = true; });
  USER_INPUT_IDCARD_FIELDS_.forEach(function (f) { knownHeaderKeys[normalizeHeaderKey_(f.header)] = true; });
  BANK_ACCOUNT_FIELDS_.forEach(function (f) {
    knownHeaderKeys[normalizeHeaderKey_(f.header)] = true;
    f.aliases.forEach(function (a) { knownHeaderKeys[normalizeHeaderKey_(a)] = true; });
  });
  const prevCustomCols = []; // [{ header, index }]

  let prevMasterHasExtra = false;
  let prevMasterHasBank = false;
  if (prevMasterSheet && prevMasterSheet.getLastRow() >= 3 && prevMasterSheet.getLastColumn() >= 8) {
    const pmLastRow = prevMasterSheet.getLastRow();
    const pmLastCol = prevMasterSheet.getLastColumn();
    const pmHeaderRow = prevMasterSheet.getRange(2, 1, 1, pmLastCol).getDisplayValues()[0];
    const pmHeaderMap = {};
    for (let c = 0; c < pmHeaderRow.length; c++) {
      const rawH = cleanFieldValue_(pmHeaderRow[c]);
      const hk = normalizeHeaderKey_(rawH);
      if (hk && pmHeaderMap[hk] === undefined) {
        pmHeaderMap[hk] = c;
        if (!knownHeaderKeys[hk] && !/^column\s*\d+$/i.test(rawH)) {
          prevCustomCols.push({ header: rawH, index: c });
        }
      }
    }

    const pmExtraIdx = EXTRA_GUARD_FIELDS_.map(function (f) {
      const hk = normalizeHeaderKey_(f.header);
      const idx = pmHeaderMap[hk] !== undefined ? pmHeaderMap[hk] : -1;
      if (idx >= 0) prevMasterHasExtra = true;
      return idx;
    });
    const pmUserIdx = {};
    for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
      const uf = USER_INPUT_IDCARD_FIELDS_[u];
      const uhk = normalizeHeaderKey_(uf.header);
      pmUserIdx[uf.key] = pmHeaderMap[uhk] !== undefined ? pmHeaderMap[uhk] : -1;
    }
    const pmBankIdx = {};
    for (let b = 0; b < BANK_ACCOUNT_FIELDS_.length; b++) {
      const bf = BANK_ACCOUNT_FIELDS_[b];
      let bIdx = -1;
      const bKeys = [normalizeHeaderKey_(bf.header)].concat(bf.aliases.map(normalizeHeaderKey_));
      for (let k = 0; k < bKeys.length; k++) {
        if (pmHeaderMap[bKeys[k]] !== undefined) {
          bIdx = pmHeaderMap[bKeys[k]];
          prevMasterHasBank = true;
          break;
        }
      }
      pmBankIdx[bf.key] = bIdx;
    }

    const pmClockCol = pmHeaderMap['clock number'] !== undefined ? pmHeaderMap['clock number'] : 1;
    const pmNameCol = pmHeaderMap['employee name'] !== undefined ? pmHeaderMap['employee name'] : 2;
    const pmRankCol = pmHeaderMap['designation / rank'] !== undefined ? pmHeaderMap['designation / rank'] : 3;
    const pmJoinCol = pmHeaderMap['joining date'] !== undefined ? pmHeaderMap['joining date'] : 4;
    const pmStatusCol = pmHeaderMap['pf status'] !== undefined ? pmHeaderMap['pf status'] : 6;
    const pmPfCol = pmHeaderMap['pf activated'] !== undefined ? pmHeaderMap['pf activated'] : 7;

    const pmRange = prevMasterSheet.getRange(3, 1, pmLastRow - 2, pmLastCol);
    const pmDisp = pmRange.getDisplayValues();
    const pmRaw = pmRange.getValues();
    for (let i = 0; i < pmDisp.length; i++) {
      const clk = normalizeClockInput_(pmDisp[i][pmClockCol]);
      if (!clk || prevMasterByClock[clk]) continue;
      const statusTxt = String(pmDisp[i][pmStatusCol] || '').trim().toLowerCase();
      const extraSnap = {};
      for (let f = 0; f < EXTRA_GUARD_FIELDS_.length; f++) {
        if (pmExtraIdx[f] >= 0) {
          const ev = cleanFieldValue_(pmDisp[i][pmExtraIdx[f]]);
          if (ev) extraSnap[f] = ev;
        }
      }
      const userSnap = {};
      for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
        const uf = USER_INPUT_IDCARD_FIELDS_[u];
        const uc = pmUserIdx[uf.key];
        if (uc >= 0) {
          const uv = cleanFieldValue_(pmDisp[i][uc]);
          if (uv) userSnap[uf.key] = uv;
        }
      }
      const bankSnap = {};
      for (let b = 0; b < BANK_ACCOUNT_FIELDS_.length; b++) {
        const bf = BANK_ACCOUNT_FIELDS_[b];
        const bc = pmBankIdx[bf.key];
        if (bc >= 0) {
          const bv = cleanFieldValue_(pmDisp[i][bc]);
          if (bv) bankSnap[bf.key] = bv;
        }
      }
      const customSnap = {};
      for (let cc = 0; cc < prevCustomCols.length; cc++) {
        const cv = cleanFieldValue_(pmDisp[i][prevCustomCols[cc].index]);
        if (cv) customSnap[prevCustomCols[cc].header] = cv;
      }
      prevMasterByClock[clk] = {
        name: cleanFieldValue_(pmDisp[i][pmNameCol]),
        rank: cleanFieldValue_(pmDisp[i][pmRankCol]),
        joiningDateObj: parseSheetDate_(pmRaw[i][pmJoinCol], pmDisp[i][pmJoinCol]),
        pfActivated: String(pmDisp[i][pmPfCol] || '').trim().toLowerCase() === 'yes',
        isNewFromExtra: statusTxt.indexOf('new (extra sheet)') !== -1,
        isNewFromUserInput: statusTxt.indexOf('new (user input)') !== -1,
        extra: extraSnap,
        userInput: userSnap,
        bank: bankSnap,
        custom: customSnap
      };
      prevMasterOrder.push(clk);
    }
  }

  // 1) Master "PFData" / "Data" tab — primary table B2:E{<=280}, stops at "Grand Total"
  const dataSheet = getPfSourceDataSheet_(ss);
  const fallbackJoiningMap = {};
  if (dataSheet) {
    const maxDataRow = dataSheet.getLastRow();
    // Safe fallback joining dates only from C297:E{<=550} (NEVER reads F..L sensitive cols)
    if (maxDataRow >= 297) {
      const fbEnd = Math.min(maxDataRow, 550);
      const fbRange = dataSheet.getRange(297, 3, fbEnd - 296, 3);
      const fbDisp = fbRange.getDisplayValues();
      const fbRaw = fbRange.getValues();
      for (let i = 0; i < fbDisp.length; i++) {
        const fbClock = normalizeClockInput_(fbDisp[i][0]);
        if (!fbClock || fallbackJoiningMap[fbClock]) continue;
        const dt = parseSheetDate_(fbRaw[i][2], fbDisp[i][2]);
        if (dt) fallbackJoiningMap[fbClock] = dt;
      }
    }

    const primEnd = Math.min(maxDataRow, 280);
    if (primEnd >= 2) {
      const pRange = dataSheet.getRange(2, 2, primEnd - 1, 4); // B2:E
      const pDisp = pRange.getDisplayValues();
      const pRaw = pRange.getValues();
      for (let i = 0; i < pDisp.length; i++) {
        const rawClk = String(pDisp[i][0] || '').trim();
        const marker = String(pDisp[i][2] || '').trim();
        if (!rawClk) {
          if (marker === 'Grand Total') break;
          continue;
        }
        const g = ensureGuard(rawClk);
        if (!g) continue;
        const name = cleanFieldValue_(pDisp[i][1]);
        const rank = cleanFieldValue_(pDisp[i][2]);
        if (name && !g.name) g.name = name;
        if (rank && !g.rank) g.rank = rank;
        let jDate = parseSheetDate_(pRaw[i][3], pDisp[i][3]);
        if (!jDate && fallbackJoiningMap[g.clock]) {
          jDate = fallbackJoiningMap[g.clock];
        }
        if (jDate) {
          g.joiningDate = formatDisplayDate_(jDate);
          const diff = calculateDatedifParts_(jDate, endOfMonth);
          if (diff) {
            g.serviceYears = diff.years;
            g.serviceLength = diff.formatted;
          }
        }
        g.sources['Data'] = true;
      }
    }
  } else if (prevMasterOrder.length > 0) {
    // Preserve previous GuardsMaster roster if Data tab was removed
    for (let i = 0; i < prevMasterOrder.length; i++) {
      const prevClk = prevMasterOrder[i];
      const prev = prevMasterByClock[prevClk];
      if (!prev) continue;
      if (prev.isNewFromUserInput && !prev.pfActivated && Object.keys(prev.extra || {}).length === 0 && Object.keys(prev.bank || {}).length === 0) {
        continue;
      }
      const g = ensureGuard(prevClk);
      if (!g) continue;
      if (prev.name && !g.name) g.name = prev.name;
      if (prev.rank && !g.rank) g.rank = prev.rank;
      if (prev.joiningDateObj) {
        g.joiningDate = formatDisplayDate_(prev.joiningDateObj);
        const diff = calculateDatedifParts_(prev.joiningDateObj, endOfMonth);
        if (diff) {
          g.serviceYears = diff.years;
          g.serviceLength = diff.formatted;
        }
      }
      if (prev.isNewFromExtra) g.isNewFromExtra = true;
      g.sources['GuardsMaster'] = true;
    }
  }

  // Legacy [User Input] ID Card migration: move any remaining userInput values out of GuardsMaster into ID_User_Data
  const legacyUserInputEntries = [];
  for (let i = 0; i < prevMasterOrder.length; i++) {
    const prevClk = prevMasterOrder[i];
    const prev = prevMasterByClock[prevClk];
    if (!prev || !prev.userInput) continue;
    const uiKeys = Object.keys(prev.userInput);
    if (uiKeys.length === 0) continue;
    const migEntry = { clock: prevClk };
    for (let uk = 0; uk < uiKeys.length; uk++) {
      migEntry[uiKeys[uk]] = prev.userInput[uiKeys[uk]];
    }
    legacyUserInputEntries.push(migEntry);
  }
  if (legacyUserInputEntries.length > 0) {
    try {
      upsertIdUserDataEntries_(ss, legacyUserInputEntries, { preserveExisting: true });
    } catch (_) {}
  }

  // 2) "PFActive" / "PFactivated" tab (auto-detect Clock column & Name/Rank columns if present)
  const pfSheet = getPfActivatedSheet_(ss);
  if (pfSheet && pfSheet.getLastRow() >= 1) {
    const lastRow = pfSheet.getLastRow();
    const lastCol = Math.min(Math.max(pfSheet.getLastColumn(), 2), 10);
    const sampleRows = Math.min(lastRow, 10);
    const sample = pfSheet.getRange(1, 1, sampleRows, lastCol).getDisplayValues();
    let clockCol = 1; // 0-based default Col B
    let nameCol = -1;
    let rankCol = -1;
    let startRow = 4; // 1-based default

    for (let r = 0; r < sample.length; r++) {
      let foundClk = false;
      for (let c = 0; c < sample[r].length; c++) {
        const lbl = String(sample[r][c] || '').trim().toLowerCase();
        if (lbl === 'clock' || lbl === 'clock number' || lbl === 'employee numbers') {
          clockCol = c;
          startRow = r + 2;
          foundClk = true;
        } else if (foundClk || lbl.indexOf('name') !== -1) {
          if (lbl.indexOf('name') !== -1 && nameCol === -1) nameCol = c;
          if ((lbl.indexOf('rank') !== -1 || lbl.indexOf('designation') !== -1) && rankCol === -1) rankCol = c;
        }
      }
      if (foundClk) break;
    }

    if (lastRow >= startRow) {
      const pfVals = pfSheet.getRange(startRow, 1, lastRow - startRow + 1, lastCol).getDisplayValues();
      for (let i = 0; i < pfVals.length; i++) {
        const g = ensureGuard(pfVals[i][clockCol]);
        if (!g) continue;
        g.pfActivated = true;
        if (nameCol >= 0) {
          const nm = cleanFieldValue_(pfVals[i][nameCol]);
          if (nm && !g.name) g.name = nm;
        }
        if (rankCol >= 0) {
          const rk = cleanFieldValue_(pfVals[i][rankCol]);
          if (rk && !g.rank) g.rank = rk;
        }
        g.sources['PFactivated'] = true;
      }
    }
  } else if (prevMasterOrder.length > 0) {
    // Preserve PF Activated flags from previous GuardsMaster if PFactivated tab was removed
    for (let i = 0; i < prevMasterOrder.length; i++) {
      const prevClk = prevMasterOrder[i];
      const prev = prevMasterByClock[prevClk];
      if (!prev || !prev.pfActivated) continue;
      const g = ensureGuard(prevClk);
      if (!g) continue;
      g.pfActivated = true;
      if (prev.name && !g.name) g.name = prev.name;
      if (prev.rank && !g.rank) g.rank = prev.rank;
      g.sources['GuardsMaster'] = true;
    }
  }

  // 3) "PFList" / "List" tab (SL 1..147, rows 4..150)
  const listSheet = getPfListSheet_(ss);
  if (listSheet && listSheet.getLastRow() >= CONFIG.DEST_START_ROW) {
    const readCols = Math.min(Math.max(listSheet.getLastColumn(), 4), 7);
    const numRows = Math.min(listSheet.getLastRow(), CONFIG.DEST_END_ROW) - CONFIG.DEST_START_ROW + 1;
    if (numRows > 0) {
      const listVals = listSheet.getRange(CONFIG.DEST_START_ROW, 1, numRows, readCols).getDisplayValues();
      for (let i = 0; i < listVals.length; i++) {
        const g = ensureGuard(listVals[i][1]);
        if (!g) continue;
        g.listSubmitted = true;
        const nm = cleanFieldValue_(listVals[i][2]);
        const rk = cleanFieldValue_(listVals[i][3]);
        if (nm && !g.name) g.name = nm;
        if (rk && !g.rank) g.rank = rk;
        g.sources['List'] = true;
      }
    }
  }

  // 4) "PFLogs" / "_SubmissionLogs" tab (track source when guard appears in submission logs)
  const logSheet = getPfLogsSheetExisting_(ss);
  if (logSheet && logSheet.getLastRow() >= 2) {
    const logCols = Math.min(Math.max(logSheet.getLastColumn(), 7), 7);
    const logVals = logSheet.getRange(2, 1, logSheet.getLastRow() - 1, logCols).getDisplayValues();
    for (let i = 0; i < logVals.length; i++) {
      const g = ensureGuard(logVals[i][1]);
      if (!g) continue;
      const subName = cleanFieldValue_(logVals[i][2]);
      if (subName && !g.name) g.name = subName;
      g.sources['_SubmissionLogs'] = true;
    }
  }

  // 5) Optional External Guards Info Source (uploaded Excel/CSV OR Google Sheet link/saved ID)
  const uploadedGuardTabs = normalizeUploadedSheets_(payload);
  const skipSaveSourceId = Boolean(payload && payload.skipSaveSourceId);
  const cumillaOnly = Boolean(payload && payload.cumillaOnly);
  let rawExtraRef = uploadedGuardTabs ? '' : String((payload && (payload.extraSheetUrl || payload.extraSheetId)) || '').trim();
  const extraRefProvided = Boolean(rawExtraRef);
  if (!uploadedGuardTabs && !rawExtraRef && !skipSaveSourceId) {
    rawExtraRef = getSavedScriptSheetId_('GUARDS_INFO_SHEET_ID');
  }
  const extraSheetId = uploadedGuardTabs ? '' : extractSpreadsheetId_(rawExtraRef);
  let extraSheetHasBank = false;
  const extraStats = {
    configured: Boolean(uploadedGuardTabs || extraSheetId),
    sourceMode: uploadedGuardTabs ? 'file_upload' : (extraSheetId ? 'google_sheet' : ''),
    cumillaOnly: cumillaOnly,
    sourceSheetSaved: false,
    sourceName: '',
    tabsScanned: [],
    skippedTabsNoZone: [],
    scannedRows: 0,
    skippedNonCumillaRows: 0,
    skippedNameMismatchRows: 0,
    nameMismatchSamples: [],
    matchedGuards: 0,
    newGuardsAdded: 0,
    detectedColumns: 0,
    fieldsPopulated: 0,
    bankFieldsPopulated: 0,
    passingOutDatesFound: [],
    topBannerSamples: [],
    error: ''
  };

  if (uploadedGuardTabs || extraSheetId) {
    try {
      const sourceTabEntries = [];
      if (uploadedGuardTabs) {
        extraStats.sourceName = sanitizeSheetTextValue_((payload && payload.uploadedFileName) || 'Uploaded File') || 'Uploaded File';
        for (let u = 0; u < uploadedGuardTabs.length; u++) {
          sourceTabEntries.push({
            name: uploadedGuardTabs[u].name,
            grid: uploadedGuardTabs[u].rows,
            rawRows: null,
            sheetObj: null
          });
        }
      } else {
        const extSs = SpreadsheetApp.openById(extraSheetId);
        extraStats.sourceName = extSs.getName();
        extraStats.sourceSheetSaved = skipSaveSourceId
          ? false
          : (extraRefProvided ? saveScriptSheetId_('GUARDS_INFO_SHEET_ID', extraSheetId) : true);
        const extSheets = extSs.getSheets();
        for (let s = 0; s < extSheets.length; s++) {
          sourceTabEntries.push({
            name: extSheets[s].getName(),
            grid: null,
            rawRows: null,
            sheetObj: extSheets[s]
          });
        }
      }

      const preferNewClock = Boolean(payload && payload.preferNewClock);
      const newClockAliases = ['new clock', 'new clock no', 'new clock number', 'new clk', 'new clk no', 'rehire clock', 'rehire clock no'];
      const clockAliases = (preferNewClock ? newClockAliases : []).concat([
        'clock no', 'clock', 'clock number', 'clockno', 'clock #', 'clk', 'clk no',
        'employee clock', 'emp code', 'emp id', 'emp no', 'employee code',
        'employee id', 'employee no', 'staff id', 'guard id', 'id no', 'service no'
      ]).concat(preferNewClock ? [] : newClockAliases);
      const nameAliases = ['employee name', 'name of the employee', 'name of employee', 'guard name', 'full name', 'name'];
      const rankAliases = ['designation / rank', 'designation', 'rank', 'post', 'position'];
      const joiningAliases = ['joining date', 'date of joining', 'join date', 'joining', 'doj', 'rehire date'];

      // Build unpadded numeric lookup index so "01234" also matches "1234" if formatting differs
      const unpaddedClockIndex = {};
      for (let i = 0; i < order.length; i++) {
        const k = order[i];
        if (/^\d+$/.test(k)) {
          const stripped = k.replace(/^0+/, '') || '0';
          if (!unpaddedClockIndex[stripped]) unpaddedClockIndex[stripped] = k;
        }
      }

      const detectedColSet = {};
      const matchedSet = {};
      const passingOutFoundSet = {};

      // Pre-scan top rows of ALL tabs (including cover/summary tabs without a Clock column)
      // so a workbook-wide Batch No, Passing Out Date, or Duration end-date banner applies even if repeated tabs omit it.
      const workbookBatchCandidates = {};
      const workbookPassingOutCandidates = {};
      const workbookDurationCandidates = {};
      for (let sPre = 0; sPre < sourceTabEntries.length; sPre++) {
        const preEntry = sourceTabEntries[sPre];
        let preTop = [];
        if (preEntry.grid) {
          preTop = preEntry.grid.slice(0, Math.min(preEntry.grid.length, 20));
        } else if (preEntry.sheetObj) {
          const plr = Math.min(preEntry.sheetObj.getLastRow(), 20);
          const plc = Math.min(preEntry.sheetObj.getLastColumn(), 40);
          if (plr >= 1 && plc >= 1) {
            preTop = preEntry.sheetObj.getRange(1, 1, plr, plc).getDisplayValues();
          }
        }
        const preBatch = extractBatchNoFromTitleText_(preEntry.name) ||
          (function () {
            for (let r = 0; r < preTop.length; r++) {
              const joined = Array.isArray(preTop[r]) ? preTop[r].join(' ') : '';
              const hit = extractBatchNoFromTitleText_(joined);
              if (hit) return hit;
            }
            return '';
          })();
        if (preBatch) workbookBatchCandidates[preBatch] = true;

        const prePo = extractPassingOutDateFromTopGrid_(preTop, preTop.length, preEntry.name);
        if (prePo) {
          workbookPassingOutCandidates[prePo] = true;
        } else {
          const preDur = extractDurationEndDateFromTopGrid_(preTop, preTop.length, preEntry.name);
          if (preDur) workbookDurationCandidates[preDur] = true;
        }
      }
      const uniqueWbBatches = Object.keys(workbookBatchCandidates);
      const uniqueWbPassingOut = Object.keys(workbookPassingOutCandidates);
      const uniqueWbDuration = Object.keys(workbookDurationCandidates);
      const workbookBannerBatchNo = uniqueWbBatches.length === 1 ? uniqueWbBatches[0] : '';
      const workbookBannerPassingOut = uniqueWbPassingOut.length === 1
        ? uniqueWbPassingOut[0]
        : (uniqueWbPassingOut.length === 0 && uniqueWbDuration.length === 1 ? uniqueWbDuration[0] : '');

      for (let s = 0; s < sourceTabEntries.length; s++) {
        const entry = sourceTabEntries[s];
        const sh = entry.sheetObj;
        let topVals = [];
        let lr = 0;
        let lc = 0;
        if (entry.grid) {
          lr = entry.grid.length;
          lc = lr > 0 ? entry.grid[0].length : 0;
          if (lr < 2 || lc < 2) continue;
          topVals = entry.grid.slice(0, Math.min(lr, 35));
        } else {
          lr = sh.getLastRow();
          lc = sh.getLastColumn();
          if (lr < 2 || lc < 2) continue;
          const scanRows = Math.min(lr, 50);
          const scanCols = Math.min(lc, 80);
          topVals = sh.getRange(1, 1, scanRows, scanCols).getDisplayValues();
        }

        const clkMatch = findGuardClockColumnInGrid_(topVals, preferNewClock, 50);
        const headerRowIdx = clkMatch.headerRowIdx;
        const extClockCol = clkMatch.clockCol;
        if (headerRowIdx === -1 || extClockCol === -1) continue;
        let headerRowDisp = buildMergedHeaderRow_(topVals, headerRowIdx, extClockCol);
        const tabLabel = entry.name;
        if (extraStats.topBannerSamples.length === 0 && headerRowIdx > 0) {
          for (let br = 0; br < headerRowIdx && extraStats.topBannerSamples.length < 6; br++) {
            const lineTxt = Array.isArray(topVals[br])
              ? topVals[br].map(function (v) { return String(v || '').replace(/\s+/g, ' ').trim(); }).filter(Boolean).join(' | ')
              : '';
            if (lineTxt) extraStats.topBannerSamples.push(lineTxt.slice(0, 180));
          }
        }

        const headerIndexMap = {};
        const headerColKeys = new Array(headerRowDisp.length);
        for (let c = 0; c < headerRowDisp.length; c++) {
          const hk = normalizeHeaderKey_(headerRowDisp[c]).replace(/[.:#]+$/g, '').trim();
          const hkFlat = hk.replace(/[.:/#()\-]+/g, ' ').replace(/\s+/g, ' ').trim();
          headerColKeys[c] = hkFlat || hk;
          if (hk && headerIndexMap[hk] === undefined) {
            headerIndexMap[hk] = c;
          }
          if (hkFlat && headerIndexMap[hkFlat] === undefined) {
            headerIndexMap[hkFlat] = c;
          }
        }

        const findByAliases = function (aliases) {
          for (let a = 0; a < aliases.length; a++) {
            const ak = normalizeHeaderKey_(aliases[a]).replace(/[.:#]+$/g, '').trim();
            if (headerIndexMap[ak] !== undefined) return headerIndexMap[ak];
            const akFlat = ak.replace(/[.:/#()\-]+/g, ' ').replace(/\s+/g, ' ').trim();
            if (headerIndexMap[akFlat] !== undefined) return headerIndexMap[akFlat];
          }
          return -1;
        };

        const findAllColsForField = function (def) {
          const cols = [];
          const seenCols = {};
          const addCol = function (idx) {
            if (idx >= 0 && !seenCols[idx]) {
              seenCols[idx] = true;
              cols.push(idx);
            }
          };
          for (let a = 0; a < def.aliases.length; a++) {
            const ak = normalizeHeaderKey_(def.aliases[a]).replace(/[.:#]+$/g, '').trim();
            const akFlat = ak.replace(/[.:/#()\-]+/g, ' ').replace(/\s+/g, ' ').trim();
            for (let c = 0; c < headerRowDisp.length; c++) {
              const ch = normalizeHeaderKey_(headerRowDisp[c]).replace(/[.:#]+$/g, '').trim();
              const chFlat = headerColKeys[c] || '';
              if (ch === ak || (akFlat && chFlat === akFlat)) {
                addCol(c);
              }
            }
          }
          // Fuzzy personal mobile fallback (never picks referee/emergency/nominee/office/email columns)
          if (def.header === 'Mobile No') {
            for (let c = 0; c < headerRowDisp.length; c++) {
              if (seenCols[c]) continue;
              const rawC = String(headerRowDisp[c] || '').trim();
              const chFlat = headerColKeys[c] || '';
              if (!chFlat && !rawC) continue;
              if (/(referee|\bref\b|emergency|nominee|guarantor|parent|father|mother|wife|husband|relative|witness|branch\s*contact|office\s*phone|e[\s\-]?mail|\bmail\b)/.test(chFlat)) {
                continue;
              }
              if (/\b(mobile|cell|contact|contract|phone|mob|whatsapp|tel|telephone)\b/.test(chFlat) || /মোবাইল|ফোন/.test(rawC)) {
                addCol(c);
              }
            }
          }
          // Fuzzy personal blood group fallback (never picks referee/emergency/nominee columns)
          if (def.header === 'Blood Group') {
            for (let c = 0; c < headerRowDisp.length; c++) {
              if (seenCols[c]) continue;
              const rawC = String(headerRowDisp[c] || '').trim();
              const chFlat = headerColKeys[c] || '';
              if (!chFlat && !rawC) continue;
              if (/(referee|\bref\b|emergency|nominee|guarantor|parent|father|mother|wife|husband|relative|witness)/.test(chFlat)) {
                continue;
              }
              if (/\b(blood|bg|blood\s*gr\w*|blood\s*type)\b/.test(chFlat) || /রক্তের|ব্লাড/.test(rawC)) {
                addCol(c);
              }
            }
          }
          // Fuzzy Batch No fallback (never picks referee/emergency/nominee columns)
          if (def.header === 'Batch No') {
            for (let c = 0; c < headerRowDisp.length; c++) {
              if (seenCols[c]) continue;
              const rawC = String(headerRowDisp[c] || '').trim();
              const chFlat = headerColKeys[c] || '';
              if (!chFlat && !rawC) continue;
              if (/(referee|\bref\b|emergency|nominee|guarantor|parent|father|mother|wife|husband|relative|witness)/.test(chFlat)) {
                continue;
              }
              if (/\bbatch\b/.test(chFlat) || /ব্যাচ/.test(rawC)) {
                addCol(c);
              }
            }
          }
          // Fuzzy Passing Out Date fallback
          if (def.header === 'Passing Out Date') {
            for (let c = 0; c < headerRowDisp.length; c++) {
              if (seenCols[c]) continue;
              const rawC = String(headerRowDisp[c] || '').trim();
              const chFlat = headerColKeys[c] || '';
              if (!chFlat && !rawC) continue;
              if (/(referee|\bref\b|emergency|nominee|guarantor|parent|father|mother|wife|husband|relative|witness)/.test(chFlat)) {
                continue;
              }
              if (/\b(passing[\s\-]*out|pass[\s\-]*out|passout)\b/.test(chFlat) || /পাসিং\s*আউট/.test(rawC)) {
                addCol(c);
              }
            }
          }
          return cols;
        };

        const fieldColLists = [];
        for (let f = 0; f < EXTRA_GUARD_FIELDS_.length; f++) {
          const def = EXTRA_GUARD_FIELDS_[f];
          const colsList = findAllColsForField(def);
          fieldColLists.push(colsList);
          if (colsList.length > 0) detectedColSet[f] = true;
        }

        // Fallback Duration columns (e.g. Training Duration / Course Duration / Period / সময়কাল)
        // used to extract the last date as Passing Out Date when explicit Passing Out Date is missing.
        const durationColList = [];
        for (let c = 0; c < headerRowDisp.length; c++) {
          const rawC = String(headerRowDisp[c] || '').trim();
          const chFlat = headerColKeys[c] || '';
          if (!chFlat && !rawC) continue;
          if (/(referee|\bref\b|emergency|nominee|guarantor|parent|father|mother|wife|husband|relative|witness|service|employment|leave|job|work|contract)/.test(chFlat)) {
            continue;
          }
          if (/\b(duration|period|date\s*range|from\s*to)\b/.test(chFlat) || /সময়কাল|মেয়াদ|সময়কাল|মেয়াদ/.test(rawC)) {
            durationColList.push(c);
          }
        }

        const bankFieldColMap = {};
        for (let b = 0; b < BANK_ACCOUNT_FIELDS_.length; b++) {
          const bf = BANK_ACCOUNT_FIELDS_[b];
          const bCol = findByAliases([bf.header].concat(bf.aliases));
          bankFieldColMap[bf.key] = bCol;
          if (bCol >= 0) extraSheetHasBank = true;
        }

        const extNameCol = findByAliases(nameAliases);
        const extRankCol = findByAliases(rankAliases);
        const extJoiningCol = findByAliases(joiningAliases);
        const extPostingZoneCol = findPostingZoneColIndex_(headerRowDisp);
        const tabNameIsCumilla = isCumillaPostingZoneValue_(tabLabel);
        // For Cumilla-only mode, zone-less tabs only enrich existing Cumilla guards (never add unknown new guards).
        const existingOnlyForTab = Boolean(cumillaOnly && extPostingZoneCol < 0 && !tabNameIsCumilla);
        let tabExistingMatched = 0;
        extraStats.tabsScanned.push(existingOnlyForTab ? (tabLabel + ' (existing guards only)') : tabLabel);

        let extRows = [];
        let extRawRows = null;
        if (entry.grid) {
          if (entry.grid.length <= headerRowIdx + 1) continue;
          extRows = entry.grid.slice(headerRowIdx + 1);
        } else {
          const dataStartRow = headerRowIdx + 2; // 1-based
          if (lr < dataStartRow) continue;
          const readCols = Math.min(lc, 80);
          const extRange = sh.getRange(dataStartRow, 1, lr - dataStartRow + 1, readCols);
          extRows = extRange.getDisplayValues();
          try {
            const mergedRanges = extRange.getMergedRanges();
            for (let m = 0; m < mergedRanges.length; m++) {
              const mr = mergedRanges[m];
              if (mr.getNumRows() > 1 && mr.getNumColumns() === 1) {
                const c0 = mr.getColumn() - 1;
                if (c0 < 0 || c0 >= readCols) continue;
                const firstSheetRow = mr.getRow();
                const lastSheetRow = firstSheetRow + mr.getNumRows() - 1;
                const topIdx = firstSheetRow - dataStartRow;
                let topVal = '';
                if (topIdx >= 0 && topIdx < extRows.length) {
                  topVal = extRows[topIdx][c0];
                } else if (firstSheetRow >= 1 && firstSheetRow - 1 < topVals.length && c0 < topVals[firstSheetRow - 1].length) {
                  topVal = topVals[firstSheetRow - 1][c0];
                }
                if (String(topVal || '').trim() !== '') {
                  const rStart = Math.max(0, topIdx);
                  const rEnd = Math.min(extRows.length, lastSheetRow - dataStartRow + 1);
                  for (let rr = rStart; rr < rEnd; rr++) {
                    if (!String(extRows[rr][c0] || '').trim()) {
                      extRows[rr][c0] = topVal;
                    }
                  }
                }
              }
            }
          } catch (_) {}
          extRawRows = extJoiningCol >= 0 ? extRange.getValues() : null;
        }

        // Fallback Batch No & Passing Out Date from tab name or top-of-sheet banner rows
        const batchFieldIdx = EXTRA_GUARD_FIELDS_.findIndex(function (d) { return d.header === 'Batch No'; });
        let tabBannerBatchNo = '';
        if (batchFieldIdx >= 0) {
          tabBannerBatchNo = extractBatchNoFromTitleText_(tabLabel);
          if (!tabBannerBatchNo && headerRowIdx > 0) {
            for (let br = 0; br < headerRowIdx && !tabBannerBatchNo; br++) {
              const rowJoined = Array.isArray(topVals[br]) ? topVals[br].join(' ') : '';
              tabBannerBatchNo = extractBatchNoFromTitleText_(rowJoined);
            }
          }
          if (!tabBannerBatchNo) {
            tabBannerBatchNo = workbookBannerBatchNo ||
              extractBatchNoFromTitleText_(payload && payload.uploadedFileName) ||
              extractBatchNoFromTitleText_(payload && payload.uploadedSubject) ||
              extractBatchNoFromTitleText_(payload && payload.uploadedBodyText);
          }
          if (tabBannerBatchNo) {
            detectedColSet[batchFieldIdx] = true;
          }
        }

        const passingOutFieldIdx = EXTRA_GUARD_FIELDS_.findIndex(function (d) { return d.header === 'Passing Out Date'; });
        let tabBannerPassingOutDate = '';
        let tabBannerDurationEndDate = '';
        if (passingOutFieldIdx >= 0) {
          tabBannerPassingOutDate = extractPassingOutDateFromTopGrid_(topVals, headerRowIdx, tabLabel) ||
            extractPassingOutDateFromText_(payload && payload.uploadedFileName) ||
            extractPassingOutDateFromText_(payload && payload.uploadedSubject) ||
            extractPassingOutDateFromText_(payload && payload.uploadedBodyText) ||
            (uniqueWbPassingOut.length === 1 ? uniqueWbPassingOut[0] : '');

          tabBannerDurationEndDate = extractDurationEndDateFromTopGrid_(topVals, headerRowIdx, tabLabel) ||
            extractDurationEndDateFromText_(payload && payload.uploadedFileName) ||
            extractDurationEndDateFromText_(payload && payload.uploadedSubject) ||
            extractDurationEndDateFromText_(payload && payload.uploadedBodyText) ||
            (uniqueWbDuration.length === 1 ? uniqueWbDuration[0] : '');

          if (!tabBannerPassingOutDate && workbookBannerPassingOut) {
            tabBannerPassingOutDate = workbookBannerPassingOut;
          }
          if (tabBannerPassingOutDate || tabBannerDurationEndDate || durationColList.length > 0) {
            detectedColSet[passingOutFieldIdx] = true;
          }
        }

        // Content-based Mobile No auto-detection: find any column holding 11-digit numbers starting with 01
        // when the header text itself was missing, blank, or non-standard (strictly skips Referee/NID/BC/Bank cols).
        const mobileFieldIdx = EXTRA_GUARD_FIELDS_.findIndex(function (d) { return d.header === 'Mobile No'; });
        if (mobileFieldIdx >= 0 && extRows.length > 0) {
          const mobileCols = fieldColLists[mobileFieldIdx] || [];
          const alreadyMobileSet = {};
          for (let mc = 0; mc < mobileCols.length; mc++) alreadyMobileSet[mobileCols[mc]] = true;

          const reservedCols = {};
          reservedCols[extClockCol] = true;
          if (extNameCol >= 0) reservedCols[extNameCol] = true;
          if (extRankCol >= 0) reservedCols[extRankCol] = true;
          if (extJoiningCol >= 0) reservedCols[extJoiningCol] = true;
          if (extPostingZoneCol >= 0) reservedCols[extPostingZoneCol] = true;
          for (let f = 0; f < fieldColLists.length; f++) {
            if (f === mobileFieldIdx) continue;
            const fl = fieldColLists[f] || [];
            for (let fi = 0; fi < fl.length; fi++) reservedCols[fl[fi]] = true;
          }
          Object.keys(bankFieldColMap).forEach(function (bk) {
            if (bankFieldColMap[bk] >= 0) reservedCols[bankFieldColMap[bk]] = true;
          });

          const totalColCount = Math.max(headerRowDisp.length, extRows[0] ? extRows[0].length : 0);
          const scanRowLimit = Math.min(extRows.length, 150);
          const contentMobileCandidates = [];
          for (let c = 0; c < totalColCount; c++) {
            if (alreadyMobileSet[c] || reservedCols[c]) continue;
            const chFlat = headerColKeys[c] || '';
            if (/(referee|\bref\b|emergency|nominee|guarantor|parent|father|mother|wife|husband|relative|witness|nid|national\s*id|\bbc\b|birth\s*cert|bank|account|a\/c|bkash|nagad|rocket|salary|wage|amount|date|dob|joining|clock|serial|\bsl\b|tin|passport|routing|trg|training|batch|e[\s\-]?mail|\bmail\b)/.test(chFlat)) {
              continue;
            }
            let nonEmptyCount = 0;
            let mobileHits = 0;
            let overElevenDigits = 0;
            for (let r = 0; r < scanRowLimit; r++) {
              const rawCell = extRows[r] && extRows[r][c] !== undefined ? String(extRows[r][c]).trim() : '';
              if (!rawCell || isPlaceholderFieldValue_(rawCell, true)) continue;
              nonEmptyCount++;
              const enCell = rawCell.replace(/[০-৯]/g, function (ch) { return String(ch.charCodeAt(0) - 0x09E6); });
              const strippedDigits = enCell.replace(/[^0-9]/g, '');
              if (strippedDigits.length > 11 && !/^8801[3-9]\d{8}$/.test(strippedDigits)) {
                overElevenDigits++;
              }
              if (/^(?:\+?88)?01[3-9]\d{8}$/.test(enCell.replace(/[\s\-().]/g, '')) ||
                  /(?:^|\D)(?:\+?88)?01[3-9]\d{8}(?!\d)/.test(enCell)) {
                mobileHits++;
              }
            }
            if (mobileHits > 0 &&
                (mobileHits >= 2 || nonEmptyCount <= 2) &&
                mobileHits >= nonEmptyCount * 0.4 &&
                overElevenDigits <= nonEmptyCount * 0.2) {
              contentMobileCandidates.push({ col: c, hits: mobileHits });
            }
          }
          if (contentMobileCandidates.length > 0) {
            contentMobileCandidates.sort(function (a, b) { return b.hits - a.hits; });
            for (let cm = 0; cm < contentMobileCandidates.length; cm++) {
              mobileCols.push(contentMobileCandidates[cm].col);
            }
            fieldColLists[mobileFieldIdx] = mobileCols;
            detectedColSet[mobileFieldIdx] = true;
          }
        }

        // Content-based Blood Group auto-detection: find any unassigned column holding standard blood group values
        const bloodFieldIdx = EXTRA_GUARD_FIELDS_.findIndex(function (d) { return d.header === 'Blood Group'; });
        if (bloodFieldIdx >= 0 && extRows.length > 0) {
          const bloodCols = fieldColLists[bloodFieldIdx] || [];
          const alreadyBloodSet = {};
          for (let bc = 0; bc < bloodCols.length; bc++) alreadyBloodSet[bloodCols[bc]] = true;

          const reservedBloodCols = {};
          reservedBloodCols[extClockCol] = true;
          if (extNameCol >= 0) reservedBloodCols[extNameCol] = true;
          if (extRankCol >= 0) reservedBloodCols[extRankCol] = true;
          if (extJoiningCol >= 0) reservedBloodCols[extJoiningCol] = true;
          if (extPostingZoneCol >= 0) reservedBloodCols[extPostingZoneCol] = true;
          for (let f = 0; f < fieldColLists.length; f++) {
            if (f === bloodFieldIdx) continue;
            const fl = fieldColLists[f] || [];
            for (let fi = 0; fi < fl.length; fi++) reservedBloodCols[fl[fi]] = true;
          }
          Object.keys(bankFieldColMap).forEach(function (bk) {
            if (bankFieldColMap[bk] >= 0) reservedBloodCols[bankFieldColMap[bk]] = true;
          });

          const totalColCountB = Math.max(headerRowDisp.length, extRows[0] ? extRows[0].length : 0);
          const scanRowLimitB = Math.min(extRows.length, 150);
          const contentBloodCandidates = [];
          for (let c = 0; c < totalColCountB; c++) {
            if (alreadyBloodSet[c] || reservedBloodCols[c]) continue;
            const chFlat = headerColKeys[c] || '';
            if (/(referee|\bref\b|emergency|nominee|guarantor|parent|father|mother|wife|husband|relative|witness|grade|education|qualification|rank|designation|status|zone|branch|district|bank|account|a\/c|clock|nid|mobile|phone|date|dob|joining|\bsl\b)/.test(chFlat)) {
              continue;
            }
            let nonEmptyCount = 0;
            let bloodHits = 0;
            for (let r = 0; r < scanRowLimitB; r++) {
              const rawCell = extRows[r] && extRows[r][c] !== undefined ? String(extRows[r][c]).trim() : '';
              if (!rawCell || isPlaceholderFieldValue_(rawCell, false)) continue;
              nonEmptyCount++;
              if (parseStandardBloodGroup_(rawCell)) {
                bloodHits++;
              }
            }
            if (bloodHits > 0 &&
                (bloodHits >= 2 || nonEmptyCount <= 2) &&
                bloodHits >= nonEmptyCount * 0.4) {
              contentBloodCandidates.push({ col: c, hits: bloodHits });
            }
          }
          if (contentBloodCandidates.length > 0) {
            contentBloodCandidates.sort(function (a, b) { return b.hits - a.hits; });
            for (let cb = 0; cb < contentBloodCandidates.length; cb++) {
              bloodCols.push(contentBloodCandidates[cb].col);
            }
            fieldColLists[bloodFieldIdx] = bloodCols;
            detectedColSet[bloodFieldIdx] = true;
          }
        }

        let lastNonEmptyZone = '';
        for (let i = 0; i < extRows.length; i++) {
          const row = extRows[i];
          const clk = normalizeClockInput_(row[extClockCol]);
          if (!clk) continue;
          if (/^(total|grand\s*total|sub\s*total|sl|clock|clock\s*no|clock\s*number)$/i.test(clk)) {
            lastNonEmptyZone = '';
            continue;
          }
          extraStats.scannedRows++;

          let g = map[clk];
          if (!g && /^\d+$/.test(clk)) {
            const stripped = clk.replace(/^0+/, '') || '0';
            if (unpaddedClockIndex[stripped]) {
              g = map[unpaddedClockIndex[stripped]];
            }
          }

          // Strict Posting Zone filter for Cumilla/Comilla:
          // - Tracks vertically-merged blank Posting Zone cells via lastNonEmptyZone
          // - Accepts Cumilla / Comilla / CML / Lima posts
          // - On existing GuardsMaster guards with a blank Posting Zone cell (or zone-less sheet), fills missing details safely without adding unknown new guards
          if (cumillaOnly) {
            if (existingOnlyForTab) {
              if (!g) {
                extraStats.skippedNonCumillaRows++;
                continue;
              }
            } else if (extPostingZoneCol >= 0) {
              const rawZone = String(row[extPostingZoneCol] || '').replace(/\s+/g, ' ').trim();
              if (rawZone) lastNonEmptyZone = rawZone;
              const effectiveZone = rawZone || lastNonEmptyZone;
              if (!isCumillaPostingZoneValue_(effectiveZone)) {
                if (!(!rawZone && g)) {
                  extraStats.skippedNonCumillaRows++;
                  continue;
                }
              }
            } else if (!tabNameIsCumilla && !g) {
              extraStats.skippedNonCumillaRows++;
              continue;
            }
          }

          // Safety guard: never merge a completely different person's row onto an existing guard
          const incomingName = extNameCol >= 0 ? sanitizeSheetTextValue_(row[extNameCol]) : '';
          if (g && g.name && incomingName && namesClearlyMismatch_(g.name, incomingName)) {
            extraStats.skippedNameMismatchRows++;
            if (extraStats.nameMismatchSamples.length < 15) {
              extraStats.nameMismatchSamples.push({
                clock: clk,
                existingName: g.name,
                incomingName: incomingName,
                tab: tabLabel
              });
            }
            continue;
          }

          if (!g) {
            g = ensureGuard(clk);
            if (!g) continue;
            g.isNewFromExtra = true;
            extraStats.newGuardsAdded++;
            if (/^\d+$/.test(clk)) {
              const stripped = clk.replace(/^0+/, '') || '0';
              if (!unpaddedClockIndex[stripped]) {
                unpaddedClockIndex[stripped] = g.clock;
              }
            }
          } else {
            tabExistingMatched++;
            if (!g.isNewFromExtra && !matchedSet[g.clock]) {
              matchedSet[g.clock] = true;
              extraStats.matchedGuards++;
            }
          }

          // Smart-merge core columns (English Name, Rank & Joining Date) into the single main columns
          if (extNameCol >= 0) {
            const mergedNm = pickBetterMergedText_(g.name, incomingName);
            if (mergedNm) g.name = mergedNm;
          }
          if (extRankCol >= 0) {
            const mergedRk = pickBetterMergedText_(g.rank, sanitizeSheetTextValue_(row[extRankCol]));
            if (mergedRk) g.rank = mergedRk;
          }
          if (extJoiningCol >= 0 && !g.joiningDate) {
            const rawJoinCell = extRawRows ? extRawRows[i][extJoiningCol] : null;
            const extJoinDt = parseSheetDate_(rawJoinCell, row[extJoiningCol]);
            if (extJoinDt) {
              g.joiningDate = formatDisplayDate_(extJoinDt);
              const diff = calculateDatedifParts_(extJoinDt, endOfMonth);
              if (diff) {
                g.serviceYears = diff.years;
                g.serviceLength = diff.formatted;
              }
            }
          }

          for (let f = 0; f < EXTRA_GUARD_FIELDS_.length; f++) {
            const colsList = fieldColLists[f];
            const existingVal = g.extra[f];
            const hdrName = EXTRA_GUARD_FIELDS_[f].header;
            const isMobileField = hdrName === 'Mobile No';
            const isBloodField = hdrName === 'Blood Group';
            const isBatchField = hdrName === 'Batch No';
            const isPassingOutField = hdrName === 'Passing Out Date';
            const isNumericIdField = isMobileField || isBatchField || hdrName === 'NID Number' || hdrName === 'BC Number';
            if (existingVal && !isPlaceholderFieldValue_(existingVal, isNumericIdField)) continue;

            let populatedThisField = false;
            if (colsList && colsList.length > 0) {
              for (let ci = 0; ci < colsList.length; ci++) {
                const colIdx = colsList[ci];
                let val = '';
                if (isMobileField) {
                  val = normalizeMobileFieldValue_(row[colIdx]);
                } else if (isBloodField) {
                  val = normalizeBloodGroupFieldValue_(row[colIdx]);
                } else if (isBatchField) {
                  val = normalizeBatchNoFieldValue_(row[colIdx]);
                } else if (isPassingOutField) {
                  val = normalizePassingOutDateFieldValue_(row[colIdx]);
                } else {
                  val = sanitizeSheetTextValue_(row[colIdx]);
                }
                if (!val || isPlaceholderFieldValue_(val, isNumericIdField)) continue;
                g.extra[f] = val;
                extraStats.fieldsPopulated++;
                if (isPassingOutField) passingOutFoundSet[val] = true;
                populatedThisField = true;
                break;
              }
            }
            if (!populatedThisField) {
              if (isBatchField && tabBannerBatchNo) {
                g.extra[f] = tabBannerBatchNo;
                extraStats.fieldsPopulated++;
              } else if (isPassingOutField) {
                // Priority: explicit banner -> row Duration column end date -> Duration banner end date
                let fallbackPo = tabBannerPassingOutDate || '';
                if (!fallbackPo && durationColList.length > 0) {
                  for (let dci = 0; dci < durationColList.length; dci++) {
                    const durVal = extractLastDateFromRangeString_(row[durationColList[dci]]);
                    if (durVal) {
                      fallbackPo = durVal;
                      break;
                    }
                  }
                }
                if (!fallbackPo && tabBannerDurationEndDate) {
                  fallbackPo = tabBannerDurationEndDate;
                }
                if (fallbackPo) {
                  g.extra[f] = fallbackPo;
                  passingOutFoundSet[fallbackPo] = true;
                  extraStats.fieldsPopulated++;
                }
              }
            }
          }

          for (let b = 0; b < BANK_ACCOUNT_FIELDS_.length; b++) {
            const bf = BANK_ACCOUNT_FIELDS_[b];
            const bCol = bankFieldColMap[bf.key];
            if (bCol < 0) continue;
            const bVal = sanitizeSheetTextValue_(row[bCol]);
            if (bVal && !g.bank[bf.key]) {
              g.bank[bf.key] = bVal;
              extraStats.bankFieldsPopulated++;
            }
          }

          g.sources[tabLabel || 'ExtraSheet'] = true;
        }
        if (existingOnlyForTab && tabExistingMatched === 0) {
          extraStats.skippedTabsNoZone.push(tabLabel);
        }
      }

      extraStats.detectedColumns = Object.keys(detectedColSet).length;
      extraStats.passingOutDatesFound = Object.keys(passingOutFoundSet);
      if (extraStats.tabsScanned.length === 0) {
        extraStats.error = 'No tab with a "Clock No" header column was found in the source sheet.';
      }
    } catch (extErr) {
      extraStats.error = String((extErr && extErr.message) || extErr);
    }
  }

  // 6) "Att" / "Attendance" tab (track Attendance source for guards present in Guards)
  const attSheet = resolveSheetByKey_(ss, 'att');
  if (attSheet && attSheet.getLastRow() >= 2) {
    const attVals = attSheet.getRange(2, 1, attSheet.getLastRow() - 1, 6).getDisplayValues();
    for (let i = 0; i < attVals.length; i++) {
      const code = normalizeClockInput_(attVals[i][2]);
      if (!code || !map[code]) continue; // Only enrich guards/personnel present in GuardsMaster
      map[code].sources['Attendance'] = true;
    }
  }

  // 7) Always preserve existing Extra Sheet, Bank Account & custom columns across rebuilds
  const hasFreshExtra = extraStats.configured && !extraStats.error;
  if (prevMasterHasExtra) {
    for (let i = 0; i < prevMasterOrder.length; i++) {
      const prevClk = prevMasterOrder[i];
      const prev = prevMasterByClock[prevClk];
      const g = map[prevClk];
      if (!g || !prev || !prev.extra) continue;
      for (let f = 0; f < EXTRA_GUARD_FIELDS_.length; f++) {
        const hdrName = EXTRA_GUARD_FIELDS_[f].header;
        const isNumericIdField = hdrName === 'Mobile No' || hdrName === 'Batch No' || hdrName === 'NID Number' || hdrName === 'BC Number';
        if (prev.extra[f] && !isPlaceholderFieldValue_(prev.extra[f], isNumericIdField)) {
          if (!g.extra[f] || isPlaceholderFieldValue_(g.extra[f], isNumericIdField)) {
            g.extra[f] = prev.extra[f];
          }
        }
      }
    }
  }
  if (prevMasterHasBank) {
    for (let i = 0; i < prevMasterOrder.length; i++) {
      const prevClk = prevMasterOrder[i];
      const prev = prevMasterByClock[prevClk];
      const g = map[prevClk];
      if (!g || !prev || !prev.bank) continue;
      for (let b = 0; b < BANK_ACCOUNT_FIELDS_.length; b++) {
        const bf = BANK_ACCOUNT_FIELDS_[b];
        if (prev.bank[bf.key] && !g.bank[bf.key]) {
          g.bank[bf.key] = prev.bank[bf.key];
        }
      }
    }
  }

  // Build rows & summary counters
  const baseHeaders = [
    'SL', 'Clock Number', 'Employee Name', 'Designation / Rank',
    'Joining Date', 'Service Length', 'PF Status', 'PF Activated',
    'List Submitted', 'Sources'
  ];
  const includeExtraCols = hasFreshExtra || prevMasterHasExtra;
  const includeBankCols = prevMasterHasBank || extraSheetHasBank;
  const extraHeaders = includeExtraCols
    ? EXTRA_GUARD_FIELDS_.map(function (f) { return f.header; })
    : [];
  const bankHeaders = includeBankCols
    ? BANK_ACCOUNT_FIELDS_.map(function (f) { return f.header; })
    : [];
  const customHeaders = prevCustomCols.map(function (c) { return c.header; });
  const headers = baseHeaders.concat(extraHeaders).concat(bankHeaders).concat(customHeaders);

  const stats = {
    totalGuards: order.length,
    pfActivatedCount: 0,
    listSubmittedCount: 0,
    eligibleNotSubmittedCount: 0,
    belowOneYearCount: 0,
    missingJoiningCount: 0,
    newFromExtraCount: 0,
    bankAccountCount: 0,
    extraSheet: extraStats
  };

  // Sort permanently oldest-to-newest (numeric Clock Number ascending; non-numeric after numeric)
  order.sort(compareClockNumbersAsc_);

  const outRows = [];
  const statusBgColors = [];
  const bankStartCol = baseHeaders.length + extraHeaders.length + 1; // 1-based

  for (let i = 0; i < order.length; i++) {
    const g = map[order[i]];
    let statusLabel = '';
    let statusBg = '#ffffff';

    if (g.pfActivated) {
      statusLabel = 'Active PF Member';
      statusBg = '#d1fae5';
      stats.pfActivatedCount++;
    } else if (g.listSubmitted) {
      statusLabel = 'Submitted (Pending)';
      statusBg = '#dbeafe';
      stats.listSubmittedCount++;
    } else if (!g.joiningDate) {
      if (g.isNewFromExtra) {
        statusLabel = 'New (Extra Sheet)';
        statusBg = '#e0e7ff';
        stats.newFromExtraCount++;
      } else {
        statusLabel = g.sources['Data'] ? 'Missing Joining Date' : 'PF/List Only';
        statusBg = '#f1f5f9';
        stats.missingJoiningCount++;
      }
    } else if (g.serviceYears >= CONFIG.MIN_SERVICE_YEARS) {
      statusLabel = 'Eligible';
      statusBg = '#fef3c7';
      stats.eligibleNotSubmittedCount++;
    } else {
      statusLabel = 'Not Eligible (< 1 yr)';
      statusBg = '#fee2e2';
      stats.belowOneYearCount++;
    }

    const sourceList = Object.keys(g.sources).filter(function (srcName) {
      return srcName && srcName.toLowerCase() !== 'id card form';
    });

    const row = [
      i + 1,
      g.clock,
      g.name,
      g.rank,
      g.joiningDate,
      g.serviceLength,
      statusLabel,
      g.pfActivated ? 'Yes' : 'No',
      g.listSubmitted ? 'Yes' : 'No',
      sourceList.join(', ')
    ];
    if (includeExtraCols) {
      for (let f = 0; f < EXTRA_GUARD_FIELDS_.length; f++) {
        row.push(g.extra[f] || '');
      }
    }
    if (includeBankCols) {
      let hasBankAcc = false;
      for (let b = 0; b < BANK_ACCOUNT_FIELDS_.length; b++) {
        const bf = BANK_ACCOUNT_FIELDS_[b];
        const bVal = (g.bank && g.bank[bf.key]) ? g.bank[bf.key] : '';
        if (bf.key === 'accountNumber' && bVal) hasBankAcc = true;
        row.push(bVal);
      }
      if (hasBankAcc) stats.bankAccountCount++;
    }
    if (prevCustomCols.length > 0) {
      const prevRec = prevMasterByClock[g.clock];
      for (let cc = 0; cc < prevCustomCols.length; cc++) {
        const cHeader = prevCustomCols[cc].header;
        row.push((prevRec && prevRec.custom && prevRec.custom[cHeader]) ? prevRec.custom[cHeader] : '');
      }
    }
    outRows.push(row);
    statusBgColors.push([statusBg]);
  }

  // Create or cleanly refresh "Guards" (or "GuardsMaster") tab ONLY
  let targetSheet = getGuardsMasterRawSheet_(ss);
  if (!targetSheet) {
    targetSheet = ss.insertSheet(TAB_NAME);
  } else {
    try { if (targetSheet.getFilter()) targetSheet.getFilter().remove(); } catch (_) {}
    targetSheet.setFrozenRows(0);
    targetSheet.setFrozenColumns(0);
    try { targetSheet.getRange(1, 1, Math.max(targetSheet.getMaxRows(), 1), Math.max(targetSheet.getMaxColumns(), 1)).breakApart(); } catch (_) {}
    targetSheet.clear();
  }

  const colCount = headers.length;
  ensureSheetGridCapacity_(targetSheet, Math.max(outRows.length + 3, 4), colCount);
  // Row 1: Split cleanly at the Col 3 freeze boundary so A:C can stay frozen on scroll
  targetSheet.getRange(1, 1, 1, Math.min(3, colCount)).merge()
    .setValue('Guards Master Directory')
    .setBackground('#0f172a')
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setFontSize(12)
    .setHorizontalAlignment('center')
    .setVerticalAlignment('center');
  if (colCount > 3) {
    targetSheet.getRange(1, 4, 1, colCount - 3).merge()
      .setValue('G4S Cumilla Branch — ' + order.length + ' Guards' + (includeExtraCols ? ' (EN + BN)' : ''))
      .setBackground('#0f172a')
      .setFontColor('#e2e8f0')
      .setFontWeight('bold')
      .setFontSize(11)
      .setHorizontalAlignment('left')
      .setVerticalAlignment('center');
  }
  targetSheet.setRowHeight(1, 30);

  // Row 2: Grouped Color-Coded Column Headers
  const headerBgs = baseHeaders.map(function () { return '#065f46'; });
  if (includeExtraCols) {
    EXTRA_GUARD_FIELDS_.forEach(function (f) {
      if (f.group === 'personal') headerBgs.push('#1e3a8a');
      else if (f.group === 'ops') headerBgs.push('#4c1d95');
      else if (f.group === 'bn') headerBgs.push('#7c2d12');
      else headerBgs.push('#065f46');
    });
  }
  if (includeBankCols) {
    BANK_ACCOUNT_FIELDS_.forEach(function () {
      headerBgs.push('#0f766e');
    });
  }
  prevCustomCols.forEach(function () {
    headerBgs.push('#475569');
  });
  targetSheet.getRange(2, 1, 1, colCount)
    .setValues([headers])
    .setBackgrounds([headerBgs])
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setFontSize(9.5)
    .setHorizontalAlignment('center')
    .setVerticalAlignment('center')
    .setWrap(true);
  targetSheet.setRowHeight(2, 28);

  // Rows 3+: Data
  if (outRows.length > 0) {
    // Force Clock Number & ID/Phone/NID/BC & Bank columns as plain text
    targetSheet.getRange(3, 2, outRows.length, 1).setNumberFormat('@');
    if (includeExtraCols) {
      for (let f = 0; f < EXTRA_GUARD_FIELDS_.length; f++) {
        if (EXTRA_GUARD_FIELDS_[f].isText) {
          targetSheet.getRange(3, baseHeaders.length + f + 1, outRows.length, 1).setNumberFormat('@');
        }
      }
    }
    if (includeBankCols) {
      for (let b = 0; b < BANK_ACCOUNT_FIELDS_.length; b++) {
        if (BANK_ACCOUNT_FIELDS_[b].isText) {
          targetSheet.getRange(3, bankStartCol + b, outRows.length, 1).setNumberFormat('@');
        }
      }
    }
    const customStartCol = bankStartCol + bankHeaders.length;
    if (prevCustomCols.length > 0) {
      targetSheet.getRange(3, customStartCol, outRows.length, prevCustomCols.length).setNumberFormat('@');
    }

    const dataRange = targetSheet.getRange(3, 1, outRows.length, colCount);
    dataRange.setValues(outRows)
      .setFontSize(9.5)
      .setVerticalAlignment('middle')
      .setBorder(true, true, true, true, true, true, '#cbd5e1', SpreadsheetApp.BorderStyle.SOLID);

    // Subtle zebra striping (with soft teal on bank cells)
    const bgMatrix = outRows.map(function (rowArr, idx) {
      const baseC = idx % 2 === 1 ? '#f8fafc' : '#ffffff';
      const rowBgs = new Array(colCount).fill(baseC);
      if (includeBankCols) {
        for (let b = 0; b < BANK_ACCOUNT_FIELDS_.length; b++) {
          const bColZero = bankStartCol - 1 + b;
          if (String(rowArr[bColZero] || '').trim() !== '') {
            rowBgs[bColZero] = '#f0fdfa';
          }
        }
      }
      return rowBgs;
    });
    dataRange.setBackgrounds(bgMatrix);

    // Color-code PF Status column (Col G = col 7)
    targetSheet.getRange(3, 7, outRows.length, 1)
      .setBackgrounds(statusBgColors)
      .setFontWeight('bold')
      .setHorizontalAlignment('center');

    // Smart alignments
    targetSheet.getRange(3, 1, outRows.length, 2).setHorizontalAlignment('center');
    targetSheet.getRange(3, 5, outRows.length, 2).setHorizontalAlignment('center');
    targetSheet.getRange(3, 8, outRows.length, 2).setHorizontalAlignment('center');
    if (includeExtraCols) {
      for (let f = 0; f < EXTRA_GUARD_FIELDS_.length; f++) {
        const align = EXTRA_GUARD_FIELDS_[f].align || 'left';
        targetSheet.getRange(3, baseHeaders.length + f + 1, outRows.length, 1).setHorizontalAlignment(align);
      }
    }
    if (includeBankCols) {
      for (let b = 0; b < BANK_ACCOUNT_FIELDS_.length; b++) {
        const align = BANK_ACCOUNT_FIELDS_[b].align || 'left';
        targetSheet.getRange(3, bankStartCol + b, outRows.length, 1).setHorizontalAlignment(align);
      }
    }
  }

  targetSheet.setFrozenRows(2);
  targetSheet.setFrozenColumns(3);
  try {
    targetSheet.getRange(2, 1, Math.max(outRows.length + 1, 1), colCount).createFilter();
  } catch (_) {}

  const widths = [52, 95, 195, 155, 105, 130, 145, 92, 96, 195];
  if (includeExtraCols) {
    EXTRA_GUARD_FIELDS_.forEach(function (f) { widths.push(f.width || 130); });
  }
  if (includeBankCols) {
    BANK_ACCOUNT_FIELDS_.forEach(function (f) { widths.push(f.width || 175); });
  }
  prevCustomCols.forEach(function () { widths.push(150); });
  for (let c = 0; c < widths.length; c++) {
    targetSheet.setColumnWidth(c + 1, widths[c]);
  }

  trimSheetUnusedGrid_(targetSheet, { minRows: Math.max(outRows.length + 2, 3), minCols: colCount });
  applyManagedSheetAutoState_(targetSheet, 'guards');
  SpreadsheetApp.flush();
  nrRemoveUserSavedGuardsMatchingMaster_(ss);

  let activeInactiveSplit = null;
  if (!(payload && payload._skipSplitSync)) {
    try {
      activeInactiveSplit = syncGuardMasterActiveInactiveTabs_(ss);
    } catch (splitErr) {
      activeInactiveSplit = { ok: false, error: String((splitErr && splitErr.message) || splitErr) };
    }
  }

  return {
    ok: true,
    tabName: TAB_NAME,
    sheetId: targetSheet.getSheetId(),
    totalColumns: colCount,
    summary: stats,
    activeInactiveSplit: activeInactiveSplit,
    updatedAt: Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm:ss a')
  };
}

function getGuardsMasterHeaderIndexMap_(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const row2 = sheet.getRange(2, 1, 1, lastCol).getDisplayValues()[0];
  const map = {};
  for (let c = 0; c < row2.length; c++) {
    const hk = normalizeHeaderKey_(row2[c]);
    if (hk && map[hk] === undefined) {
      map[hk] = c + 1; // 1-based column index
    }
  }
  return { lastCol: lastCol, map: map };
}

function sanitizeSheetTextValue_(raw) {
  let s = cleanFieldValue_(raw).replace(/\s+/g, ' ');
  if (!s) return '';
  if (/^[=+\-@]/.test(s)) {
    s = s.replace(/^[=+\-@\s]+/, '').trim();
  }
  return s;
}

function inferBankNameFromText_(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  const low = raw.toLowerCase();
  if (/\bdbbl\b|dutch[\s-]*bangla|dutchbangla/.test(low)) {
    return /rocket/.test(low) ? 'DBBL Rocket' : 'Dutch Bangla Bank Limited';
  }
  if (/\bbkash\b/.test(low)) return 'bKash';
  if (/\bnagad\b/.test(low)) return 'Nagad';
  if (/\brocket\b/.test(low)) return 'DBBL Rocket';
  if (/\bupay\b/.test(low)) return 'Upay';
  if (/\bibl\b|\bibbl\b|islami\s*bank/.test(low)) return 'Islami Bank Bangladesh Ltd.';
  if (/\bbrac\b/.test(low)) return 'BRAC Bank PLC';
  if (/\bcity\s*bank\b/.test(low)) return 'The City Bank PLC';
  if (/\bebl\b|eastern\s*bank/.test(low)) return 'Eastern Bank PLC';
  if (/\bsonali\b/.test(low)) return 'Sonali Bank PLC';
  if (/\bjanata\b/.test(low)) return 'Janata Bank PLC';
  if (/\bagrani\b/.test(low)) return 'Agrani Bank PLC';
  if (/\brupali\b/.test(low)) return 'Rupali Bank PLC';
  if (/\bpubali\b/.test(low)) return 'Pubali Bank PLC';
  if (/\buttara\b/.test(low)) return 'Uttara Bank PLC';
  if (/\bprime\s*bank\b/.test(low)) return 'Prime Bank PLC';
  if (/\btrust\s*bank\b/.test(low)) return 'Trust Bank PLC';
  if (/\bmtb\b|mutual\s*trust/.test(low)) return 'Mutual Trust Bank PLC';
  if (/\bdhaka\s*bank\b/.test(low)) return 'Dhaka Bank PLC';
  if (/\bal[\s-]*arafah\b/.test(low)) return 'Al-Arafah Islami Bank PLC';
  if (/\bsocial\s*islami\b|\bsibl\b/.test(low)) return 'Social Islami Bank PLC';
  if (/\bstandard\s*chartered\b|\bscb\b/.test(low)) return 'Standard Chartered Bank';
  if (/\bhsbc\b/.test(low)) return 'HSBC';
  if (/\bab\s*bank\b/.test(low)) return 'AB Bank PLC';
  if (/\bsouthest\b|\bsoutheast\b/.test(low)) return 'Southeast Bank PLC';
  if (/\bjamuna\b/.test(low)) return 'Jamuna Bank PLC';
  if (/\bmercantile\b/.test(low)) return 'Mercantile Bank PLC';
  if (/\bone\s*bank\b/.test(low)) return 'One Bank PLC';
  if (/\bexim\b/.test(low)) return 'EXIM Bank PLC';
  if (/\bnational\s*bank\b/.test(low)) return 'National Bank PLC';
  if (/\bucb\b|united\s*commercial/.test(low)) return 'United Commercial Bank PLC';
  return '';
}

function digitsOnly_(val) {
  return String(val || '').replace(/\D+/g, '');
}

function isBdMobileNumber_(digits) {
  return /^01[3-9]\d{8}$/.test(digits) || /^8801[3-9]\d{8}$/.test(digits);
}

function extractAccountInfoFromCell_(rawVal, headerLabel, tabBankHint, isExplicitAccountCol, guardDenyDigits) {
  const txt = sanitizeSheetTextValue_(rawVal);
  if (!txt) return null;

  // Reject pure dates like 12-Nov-2026 or 2026-11-12 or 12/11/2026
  if (/^\d{1,4}[\/-](?:\d{1,2}|[A-Za-z]{3})[\/-]\d{1,4}$/.test(txt)) return null;
  // Reject amounts like 735.00 or 8,285.00
  if (/^\d{1,3}(?:,\d{3})*\.\d{1,2}$/.test(txt) || /^\d+\.\d{1,2}$/.test(txt)) return null;

  const hLow = String(headerLabel || '').toLowerCase();
  const isMfsHeader = /bkash|nagad|rocket|upay|mfs/.test(hLow);
  const bankFromCell = inferBankNameFromText_(txt);
  const bankFromHeader = inferBankNameFromText_(headerLabel);
  const resolvedBank = bankFromCell || bankFromHeader || tabBankHint || '';

  // 1) Dotted DBBL / bank account pattern e.g. 165.103.1523977 or 147.103.0625119
  const dottedMatch = txt.match(/\b(\d{3}\.\d{3}\.\d{5,9})\b/);
  if (dottedMatch && dottedMatch[1]) {
    return {
      accountNumber: dottedMatch[1],
      bankName: resolvedBank || 'Dutch Bangla Bank Limited',
      score: isExplicitAccountCol ? 4 : 3
    };
  }

  // 2) Explicitly labeled inside text e.g. "A/C: 1651030588582", "Account No - 1234-5678-901", "DBBL 1651030588582"
  const labeledMatch = txt.match(/(?:a\s*\/\s*c|a\.c\.?|acc(?:ount)?(?:\s*no\.?|\s*number)?|dbbl|bank\s*a\s*\/\s*c|bkash|nagad|rocket|upay)\s*[:#\-–.]*\s*([0-9][0-9.\-\s]{5,24}[0-9])/i);
  if (labeledMatch && labeledMatch[1]) {
    const candidate = labeledMatch[1].trim().replace(/\s+/g, '');
    const dig = digitsOnly_(candidate);
    const isMfsMatch = /bkash|nagad|rocket|upay/i.test(labeledMatch[0]) || isMfsHeader;
    if (dig.length >= 7 && dig.length <= 20 && (!isBdMobileNumber_(dig) || isMfsMatch)) {
      if (!guardDenyDigits || !guardDenyDigits[dig] || isMfsMatch) {
        return {
          accountNumber: candidate,
          bankName: resolvedBank || (/^\d{3}\.\d{3}\./.test(candidate) ? 'Dutch Bangla Bank Limited' : ''),
          score: isExplicitAccountCol ? 4 : 3
        };
      }
    }
  }

  // 3) Explicit account column: accept clean numeric, dotted, or dashed account numbers
  if (isExplicitAccountCol) {
    // Reject obvious placeholder words like N/A, Nil, None, Pending, Cash
    if (/^(n\/a|na|nil|none|no|null|cash|pending|not\s*available|missing|tbd|-+|\.+)$/i.test(txt)) {
      return null;
    }
    const cleanMatch = txt.match(/([0-9][0-9.\-\s]{5,24}[0-9])/);
    if (cleanMatch && cleanMatch[1]) {
      const cand = cleanMatch[1].trim().replace(/\s+/g, '');
      const dig = digitsOnly_(cand);
      if (dig.length >= 6 && dig.length <= 22) {
        // Avoid accidentally capturing a phone number unless header indicates MFS/wallet
        if (isBdMobileNumber_(dig) && !isMfsHeader && !/bkash|nagad|rocket|upay/i.test(txt)) {
          return null;
        }
        return {
          accountNumber: cand,
          bankName: resolvedBank,
          score: 4
        };
      }
    }
    return null;
  }

  // 4) Non-explicit column fallback ("wherever the bank account is in sheet"):
  //    a) Bank-style dashed/dotted segments like 165-103-1523977 or 0123-456789-01
  const segmentedMatch = txt.match(/\b(\d{3,5}[.\-]\d{2,5}[.\-]\d{4,9})\b/);
  if (segmentedMatch && segmentedMatch[1]) {
    const cand = segmentedMatch[1];
    const dig = digitsOnly_(cand);
    if (dig.length >= 9 && dig.length <= 20 && !isBdMobileNumber_(dig) && (!guardDenyDigits || !guardDenyDigits[dig])) {
      return {
        accountNumber: cand,
        bankName: resolvedBank || (cand.indexOf('.') !== -1 && /^\d{3}\.\d{3}\./.test(cand) ? 'Dutch Bangla Bank Limited' : ''),
        score: 2
      };
    }
  }

  //    b) Cell mentions a known bank name + a digit string (e.g. "Dutch Bangla 1651030588582")
  if (bankFromCell) {
    const numMatch = txt.match(/\b(\d{8,20})\b/);
    if (numMatch && numMatch[1]) {
      const dig = numMatch[1];
      const isMfs = /bkash|nagad|rocket|upay/i.test(bankFromCell);
      if ((!isBdMobileNumber_(dig) || isMfs) && (!guardDenyDigits || !guardDenyDigits[dig] || isMfs)) {
        return {
          accountNumber: dig,
          bankName: bankFromCell,
          score: 3
        };
      }
    }
  }

  //    c) Pure standalone 11–18 digit number (skipping Bangladesh mobile numbers, NIDs, BCs)
  if (/^\d{11,18}$/.test(txt)) {
    if (isBdMobileNumber_(txt)) return null;
    if (guardDenyDigits && guardDenyDigits[txt]) return null;
    // Skip standard 13/17-digit NID/BC values if cell header gives no clue unless starting with typical DBBL branch code
    if ((txt.length === 13 || txt.length === 17) && !/^(147|165|10[0-9]|11[0-9]|12[0-9]|13[0-9]|14[0-9]|15[0-9]|16[0-9]|17[0-9]|18[0-9]|19[0-9]|20[0-9])/.test(txt)) {
      return null;
    }
    if (txt.length === 17 && /^(19|20)\d{2}/.test(txt)) {
      return null; // Likely a birth year prefixed NID/BC
    }
    return {
      accountNumber: txt,
      bankName: tabBankHint || '',
      score: 1
    };
  }

  return null;
}

function ensureBankAccountColumns_(sheet) {
  if (!sheet) throw new Error('GuardsMaster sheet is missing.');
  const info = getGuardsMasterHeaderIndexMap_(sheet);
  const prevLastCol = info.lastCol;
  const headerMap = info.map;

  const colByKey = {};
  const missingFields = [];
  for (let b = 0; b < BANK_ACCOUNT_FIELDS_.length; b++) {
    const bf = BANK_ACCOUNT_FIELDS_[b];
    let foundCol = -1;
    const keys = [normalizeHeaderKey_(bf.header)].concat(bf.aliases.map(normalizeHeaderKey_));
    for (let k = 0; k < keys.length; k++) {
      if (headerMap[keys[k]]) {
        foundCol = headerMap[keys[k]];
        break;
      }
    }
    if (foundCol >= 1) {
      colByKey[bf.key] = foundCol;
    } else {
      missingFields.push(bf);
    }
  }

  let newLastCol = prevLastCol;
  const addedHeaders = [];
  if (missingFields.length > 0) {
    const startCol = prevLastCol + 1;
    newLastCol = prevLastCol + missingFields.length;
    if (sheet.getMaxColumns() < newLastCol) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), newLastCol - sheet.getMaxColumns());
    }

    if (newLastCol > 3) {
      try {
        if (prevLastCol > 3) {
          sheet.getRange(1, 4, 1, prevLastCol - 3).breakApart();
        }
      } catch (_) {}
      const d1Text = prevLastCol >= 4
        ? String(sheet.getRange(1, 4).getDisplayValue() || '').trim()
        : 'G4S Cumilla Branch';
      const nextBanner = d1Text.indexOf('Bank') === -1
        ? (d1Text + ' (+ Bank A/C)')
        : d1Text;
      sheet.getRange(1, 4, 1, newLastCol - 3).merge()
        .setValue(nextBanner)
        .setBackground('#0f172a')
        .setFontColor('#e2e8f0')
        .setFontWeight('bold')
        .setFontSize(11)
        .setHorizontalAlignment('left')
        .setVerticalAlignment('center');
    }

    const newHeaders = missingFields.map(function (f) { return f.header; });
    const newBgs = missingFields.map(function () { return '#0f766e'; });
    sheet.getRange(2, startCol, 1, missingFields.length)
      .setValues([newHeaders])
      .setBackgrounds([newBgs])
      .setFontColor('#ffffff')
      .setFontWeight('bold')
      .setFontSize(9.5)
      .setHorizontalAlignment('center')
      .setVerticalAlignment('center')
      .setWrap(true);

    const lastRow = sheet.getLastRow();
    for (let m = 0; m < missingFields.length; m++) {
      const bf = missingFields[m];
      const colNum = startCol + m;
      sheet.setColumnWidth(colNum, bf.width || 175);
      headerMap[normalizeHeaderKey_(bf.header)] = colNum;
      colByKey[bf.key] = colNum;
      addedHeaders.push(bf.header);
      if (lastRow >= 3) {
        const colRange = sheet.getRange(3, colNum, lastRow - 2, 1);
        colRange.setNumberFormat('@')
          .setFontSize(9.5)
          .setVerticalAlignment('middle')
          .setHorizontalAlignment(bf.align || 'left')
          .setBorder(true, true, true, true, true, true, '#cbd5e1', SpreadsheetApp.BorderStyle.SOLID);
        const colBgs = [];
        for (let r = 0; r < lastRow - 2; r++) {
          colBgs.push([r % 2 === 1 ? '#f8fafc' : '#ffffff']);
        }
        colRange.setBackgrounds(colBgs);
      }
    }

    try {
      const existingFilter = sheet.getFilter();
      if (existingFilter) {
        existingFilter.remove();
        sheet.getRange(2, 1, Math.max(lastRow - 1, 1), newLastCol).createFilter();
      }
    } catch (_) {}
    SpreadsheetApp.flush();
  }

  return {
    totalCols: newLastCol,
    headerMap: headerMap,
    colByKey: colByKey,
    addedHeaders: addedHeaders
  };
}

function ensureEmploymentStatusColumn_(sheet) {
  if (!sheet) throw new Error('GuardsMaster sheet is missing.');
  const info = getGuardsMasterHeaderIndexMap_(sheet);
  const prevLastCol = info.lastCol;
  const headerMap = info.map;
  const targetHeader = 'Employment Status';
  const targetKey = normalizeHeaderKey_(targetHeader);
  let colNum = headerMap[targetKey] || headerMap['guard status'] || headerMap['active status'] || -1;
  let added = false;

  if (colNum < 1) {
    colNum = prevLastCol + 1;
    if (sheet.getMaxColumns() < colNum) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), colNum - sheet.getMaxColumns());
    }
    if (colNum > 3) {
      try {
        if (prevLastCol > 3) {
          sheet.getRange(1, 4, 1, prevLastCol - 3).breakApart();
        }
      } catch (_) {}
      const d1Text = prevLastCol >= 4
        ? String(sheet.getRange(1, 4).getDisplayValue() || '').trim()
        : 'G4S Cumilla Branch';
      const nextBanner = d1Text.indexOf('Status') === -1
        ? (d1Text + ' (+ Status)')
        : d1Text;
      sheet.getRange(1, 4, 1, colNum - 3).merge()
        .setValue(nextBanner)
        .setBackground('#0f172a')
        .setFontColor('#e2e8f0')
        .setFontWeight('bold')
        .setFontSize(11)
        .setHorizontalAlignment('left')
        .setVerticalAlignment('center');
    }
    sheet.getRange(2, colNum)
      .setValue(targetHeader)
      .setBackground('#4338ca')
      .setFontColor('#ffffff')
      .setFontWeight('bold')
      .setFontSize(9.5)
      .setHorizontalAlignment('center')
      .setVerticalAlignment('center')
      .setWrap(true);
    sheet.setColumnWidth(colNum, 185);
    const lastRow = sheet.getLastRow();
    if (lastRow >= 3) {
      sheet.getRange(3, colNum, lastRow - 2, 1)
        .setNumberFormat('@')
        .setFontSize(9.5)
        .setHorizontalAlignment('center')
        .setVerticalAlignment('middle');
    }
    headerMap[targetKey] = colNum;
    added = true;
  }

  return {
    colNum: colNum,
    headerName: targetHeader,
    added: added
  };
}

function extractBankAccountsFromSheet_(payload) {
  const uploadedBankTabs = normalizeUploadedSheets_(payload);
  let sourceName = '';
  let bankSheetSaved = false;
  let sourceTabEntries = [];
  let savedSourceRefForSync = '';
  const overwriteExisting = Boolean(payload && payload.overwriteExisting);
  const addMissingGuards = Boolean(payload && payload.addMissingGuards);
  const cumillaOnly = Boolean(payload && payload.cumillaOnly);
  const markWageSummaryStatus = Boolean(payload && payload.markWageSummaryStatus);

  if (uploadedBankTabs) {
    sourceName = sanitizeSheetTextValue_((payload && payload.uploadedFileName) || 'Uploaded File') || 'Uploaded File';
    for (let u = 0; u < uploadedBankTabs.length; u++) {
      sourceTabEntries.push({
        name: uploadedBankTabs[u].name,
        grid: uploadedBankTabs[u].rows,
        sheetObj: null
      });
    }
  } else {
    let rawRef = String(
      (payload && (payload.bankSheetUrl || payload.sheetUrl || payload.bankSheetId)) || ''
    ).trim();
    const bankRefProvided = Boolean(rawRef);
    if (!rawRef) {
      rawRef = getSavedScriptSheetId_('BANK_ACCOUNTS_SHEET_ID');
    }
    if (!rawRef) {
      return {
        ok: false,
        code: 'MISSING_SHEET_URL',
        message: 'Please upload an Excel/CSV file or paste a Google Sheet link containing bank account numbers.'
      };
    }
    const sourceSheetId = extractSpreadsheetId_(rawRef);
    if (!sourceSheetId) {
      return {
        ok: false,
        code: 'INVALID_SHEET_URL',
        message: 'Could not find a valid Google Sheet ID in that link. Paste the full Google Sheets URL.'
      };
    }

    let sourceSs;
    try {
      sourceSs = SpreadsheetApp.openById(sourceSheetId);
    } catch (err) {
      return {
        ok: false,
        code: 'OPEN_SHEET_FAILED',
        message: 'Could not open that Google Sheet. Make sure it is in the same Google account and the link is correct.'
      };
    }

    savedSourceRefForSync = sourceSheetId;
    sourceName = sourceSs.getName();
    bankSheetSaved = bankRefProvided
      ? saveScriptSheetId_('BANK_ACCOUNTS_SHEET_ID', sourceSheetId)
      : true;
    const sourceSheets = sourceSs.getSheets();
    for (let s = 0; s < sourceSheets.length; s++) {
      sourceTabEntries.push({
        name: sourceSheets[s].getName(),
        grid: null,
        sheetObj: sourceSheets[s]
      });
    }
  }

  // Optional Type 2 step: also add missing guards from the same sheet while keeping all existing GuardsMaster data intact.
  let missingGuardsSync = null;
  if (addMissingGuards) {
    try {
      const syncPayload = {
        skipSaveSourceId: true,
        _skipSplitSync: true,
        cumillaOnly: cumillaOnly,
        preferNewClock: Boolean(payload && payload.preferNewClock),
        uploadedFileName: sourceName,
        uploadedSubject: String((payload && payload.uploadedSubject) || ''),
        uploadedBodyText: String((payload && payload.uploadedBodyText) || '')
      };
      if (uploadedBankTabs) {
        syncPayload.uploadedSheets = payload.uploadedSheets;
      } else if (savedSourceRefForSync) {
        syncPayload.extraSheetId = savedSourceRefForSync;
      }
      const gmRes = buildGuardsMasterTab_(syncPayload);
      const gmExt = (gmRes && gmRes.summary && gmRes.summary.extraSheet) || {};
      missingGuardsSync = {
        newGuardsAdded: Number(gmExt.newGuardsAdded || 0),
        matchedGuards: Number(gmExt.matchedGuards || 0),
        fieldsPopulated: Number(gmExt.fieldsPopulated || 0),
        skippedNonCumillaRows: Number(gmExt.skippedNonCumillaRows || 0),
        passingOutDatesFound: Array.isArray(gmExt.passingOutDatesFound) ? gmExt.passingOutDatesFound : [],
        topBannerSamples: Array.isArray(gmExt.topBannerSamples) ? gmExt.topBannerSamples : [],
        error: String(gmExt.error || '')
      };
    } catch (syncErr) {
      missingGuardsSync = {
        newGuardsAdded: 0,
        matchedGuards: 0,
        fieldsPopulated: 0,
        skippedNonCumillaRows: 0,
        error: String((syncErr && syncErr.message) || syncErr)
      };
    }
  }

  const targetSs = SpreadsheetApp.getActiveSpreadsheet() || getPfSpreadsheet_();
  const gmSheet = getGuardsMasterSheet_(targetSs);
  if (!gmSheet || gmSheet.getLastRow() < 3) {
    return {
      ok: false,
      code: 'NO_GUARDS_MASTER',
      message: 'GuardsMaster tab was not found. Run "Build Guards Master Tab" first.'
    };
  }

  const bankSchema = ensureBankAccountColumns_(gmSheet);
  const hMap = bankSchema.headerMap;
  const clockCol = hMap['clock number'] || 2;
  const sourcesCol = hMap['sources'] || -1;
  const nidCol = hMap['nid number'] || -1;
  const bcCol = hMap['bc number'] || -1;
  const mobileCol = hMap['mobile no'] || -1;
  const userNidCol = hMap['[user input] id card nid'] || -1;
  const userMobileCol = hMap['[user input] id card mobile'] || -1;
  const bankNameCol = bankSchema.colByKey.bankName;
  const accountCol = bankSchema.colByKey.accountNumber;
  const rowCount = gmSheet.getLastRow() - 2;

  const masterDisp = gmSheet.getRange(3, 1, rowCount, bankSchema.totalCols).getDisplayValues();
  const exactClockToIdx = {};
  const unpaddedClockToIdx = {};
  const denyDigitsByIdx = {};
  const existingBankName = new Array(rowCount);
  const existingAccount = new Array(rowCount);
  const existingSources = new Array(rowCount);

  for (let i = 0; i < rowCount; i++) {
    const row = masterDisp[i];
    const clk = normalizeClockInput_(row[clockCol - 1]);
    existingBankName[i] = bankNameCol >= 1 ? cleanFieldValue_(row[bankNameCol - 1]) : '';
    existingAccount[i] = accountCol >= 1 ? cleanFieldValue_(row[accountCol - 1]) : '';
    existingSources[i] = sourcesCol >= 1 ? cleanFieldValue_(row[sourcesCol - 1]) : '';
    if (!clk) continue;
    if (exactClockToIdx[clk] === undefined) exactClockToIdx[clk] = i;
    if (/^\d+$/.test(clk)) {
      const stripped = clk.replace(/^0+/, '') || '0';
      if (unpaddedClockToIdx[stripped] === undefined) unpaddedClockToIdx[stripped] = i;
    }
    const deny = {};
    const addDeny = function (colNum) {
      if (colNum < 1) return;
      const d = digitsOnly_(row[colNum - 1]);
      if (d.length >= 8) deny[d] = true;
    };
    addDeny(nidCol);
    addDeny(bcCol);
    addDeny(mobileCol);
    addDeny(userNidCol);
    addDeny(userMobileCol);
    denyDigitsByIdx[i] = deny;
  }

  const clockAliases = [
    'clock', 'clock no', 'clock number', 'clockno', 'clock #', 'clk', 'clk no',
    'emp code', 'emp id', 'emp no', 'employee code', 'employee id', 'employee no',
    'staff id', 'guard id', 'id no', 'service no', 'badge no'
  ];
  const accountHeaderAliases = [
    'bank account number', 'bank account no', 'bank account', 'bank a/c', 'bank ac',
    'a/c number', 'a/c no', 'a/c', 'ac number', 'ac no', 'ac#', 'ac #',
    'account number', 'account no', 'account #', 'account',
    'acc number', 'acc no', 'acc#', 'dbbl a/c', 'dbbl ac', 'dbbl account',
    'salary a/c', 'salary account', 'bkash', 'bkash no', 'bkash number',
    'nagad', 'nagad no', 'nagad number', 'rocket', 'rocket no', 'mfs account',
    'bank a/c no', 'bank a/c number', 'a/c no.'
  ];
  const bankNameAliases = [
    'bank name', 'bank', 'name of bank', 'bank title', 'payment bank',
    'bank / mfs', 'bank/mfs', 'mfs name'
  ];

  const isExcludedFallbackHeader = function (hk) {
    if (!hk) return false;
    return /\b(nid|national id|bc|birth cert|birth certificate|mobile|phone|cell|contact|whatsapp|date|dob|joining|salary|amount|taka|total|conveyance|routing|branch|sl|serial|tin|passport|trg|training|batch|age|height|weight|clock|referee|father|mother|district|address|email|e-mail)\b/.test(hk);
  };

  const bestMatchByIdx = {}; // idx -> { accountNumber, bankName, score, tabName }
  const presentRowIdxSet = {}; // every GuardsMaster index seen in the Wage Summary (even if bank A/C is blank)
  let maxNumericClockInSheet = 0;
  const tabsScanned = [];
  const tabsWithMatches = [];
  const unmatchedMap = {};
  let totalRowsChecked = 0;

  for (let s = 0; s < sourceTabEntries.length; s++) {
    const tabEntry = sourceTabEntries[s];
    let grid = null;
    let lr = 0;
    let lc = 0;
    if (tabEntry.grid) {
      grid = tabEntry.grid;
      lr = grid.length;
      lc = lr > 0 ? grid[0].length : 0;
      if (lr < 1 || lc < 2) continue;
    } else {
      const sh = tabEntry.sheetObj;
      lr = Math.min(sh.getLastRow(), 5000);
      lc = Math.min(sh.getLastColumn(), 60);
      if (lr < 1 || lc < 2) continue;
      grid = sh.getRange(1, 1, lr, lc).getDisplayValues();
    }
    const tabName = tabEntry.name;
    tabsScanned.push(tabName);

    // Check tab name + top banner rows for a bank name hint (e.g., "DBBL", "Bank Name : Dutch Bangla Bank Ltd.")
    let tabBankHint = inferBankNameFromText_(tabName);
    const bannerLimit = Math.min(12, grid.length);
    for (let r = 0; r < bannerLimit && !tabBankHint; r++) {
      for (let c = 0; c < grid[r].length; c++) {
        const cellTxt = cleanFieldValue_(grid[r][c]);
        if (!cellTxt) continue;
        if (/bank\s*name/i.test(cellTxt)) {
          const inferred = inferBankNameFromText_(cellTxt);
          if (inferred) { tabBankHint = inferred; break; }
          if (c + 1 < grid[r].length) {
            const nextTxt = cleanFieldValue_(grid[r][c + 1]);
            const inferredNext = inferBankNameFromText_(nextTxt);
            if (inferredNext) { tabBankHint = inferredNext; break; }
          }
        }
      }
    }

    // Step A: Find guard's Clock column via header row (rows 1..25), skipping Referee/Old Clock columns
    const clkHeaderMatch = findGuardClockColumnInGrid_(grid, Boolean(payload && payload.preferNewClock), 25);
    let headerRowIdx = clkHeaderMatch.headerRowIdx;
    let extClockCol = clkHeaderMatch.clockCol;

    // Fallback: headerless sheet -> pick column with the most matching GuardsMaster clock numbers
    if (extClockCol === -1) {
      let bestCount = 0;
      let bestCol = -1;
      for (let c = 0; c < lc; c++) {
        let hits = 0;
        const seen = {};
        for (let r = 0; r < grid.length; r++) {
          const rawC = normalizeClockInput_(grid[r][c]);
          if (!rawC || seen[rawC]) continue;
          const stripped = /^\d+$/.test(rawC) ? (rawC.replace(/^0+/, '') || '0') : '';
          if (exactClockToIdx[rawC] !== undefined || (stripped && unpaddedClockToIdx[stripped] !== undefined)) {
            seen[rawC] = true;
            hits++;
          }
        }
        if (hits > bestCount) {
          bestCount = hits;
          bestCol = c;
        }
      }
      const minRequired = lr <= 5 ? 1 : 2;
      if (bestCol !== -1 && bestCount >= minRequired) {
        extClockCol = bestCol;
      }
    }

    if (extClockCol === -1) continue;

    // Step B: Classify columns from detected header row
    const headerRow = headerRowIdx >= 0 ? grid[headerRowIdx] : [];
    const explicitAccountCols = [];
    const bankNameCols = [];
    const excludedCols = {};
    excludedCols[extClockCol] = true;

    for (let c = 0; c < lc; c++) {
      if (c === extClockCol) continue;
      const rawH = headerRowIdx >= 0 ? cleanFieldValue_(headerRow[c]) : '';
      const hk = normalizeHeaderKey_(rawH).replace(/\.$/, '').trim();
      if (!hk) continue;

      const isAccountHdr = accountHeaderAliases.indexOf(hk) !== -1
        || /\b(a\/c|acc(?:ount)?\s*(?:no|number|#)|bank\s*a\/c|bank\s*ac|bank\s*account|dbbl\s*a\/c|salary\s*a\/c)\b/.test(hk);
      const isBankNameHdr = !isAccountHdr && !/routing|branch\s*(code|id)?$/.test(hk) && (
        bankNameAliases.indexOf(hk) !== -1 || hk === 'bank name'
      );

      if (isAccountHdr) {
        explicitAccountCols.push(c);
      } else if (isBankNameHdr) {
        bankNameCols.push(c);
        excludedCols[c] = true;
      } else if (isExcludedFallbackHeader(hk)) {
        excludedCols[c] = true;
      }
    }

    // Step C: Extract bank account info per row
    let tabMatchedCount = 0;
    const startRow = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;
    for (let r = startRow; r < grid.length; r++) {
      const row = grid[r];
      const rawClock = normalizeClockInput_(row[extClockCol]);
      if (!rawClock) continue;
      // Ignore footer / header repeat rows
      if (/^(total|grand\s*total|sub\s*total|sl|clock|clock\s*no|clock\s*number)$/i.test(rawClock)) continue;

      totalRowsChecked++;
      const stripped = /^\d+$/.test(rawClock) ? (rawClock.replace(/^0+/, '') || '0') : '';
      if (stripped && stripped.length >= 1 && stripped.length <= 7) {
        const numClk = Number(stripped);
        if (isFinite(numClk) && numClk > maxNumericClockInSheet) {
          maxNumericClockInSheet = numClk;
        }
      }
      let targetIdx = exactClockToIdx[rawClock];
      if (targetIdx === undefined && stripped) {
        targetIdx = unpaddedClockToIdx[stripped];
      }
      if (targetIdx === undefined) {
        if (/^[A-Za-z0-9\-]{2,15}$/.test(rawClock)) {
          unmatchedMap[rawClock] = true;
        }
        continue;
      }
      presentRowIdxSet[targetIdx] = true;

      const denyDigits = denyDigitsByIdx[targetIdx] || {};
      let explicitBankVal = '';
      for (let b = 0; b < bankNameCols.length; b++) {
        const bv = sanitizeSheetTextValue_(row[bankNameCols[b]]);
        if (bv) {
          explicitBankVal = bv;
          break;
        }
      }

      let found = null;
      // Priority 1: Explicit account columns
      for (let a = 0; a < explicitAccountCols.length; a++) {
        const colIdx = explicitAccountCols[a];
        const info = extractAccountInfoFromCell_(
          row[colIdx],
          headerRow[colIdx] || '',
          explicitBankVal || tabBankHint,
          true,
          denyDigits
        );
        if (info) {
          if (!found || info.score > found.score || info.accountNumber.length > found.accountNumber.length) {
            found = info;
          }
          break;
        }
      }

      // Priority 2: Row-wide scan wherever the bank account number appears
      if (!found) {
        for (let c = 0; c < lc; c++) {
          if (excludedCols[c] || explicitAccountCols.indexOf(c) !== -1) continue;
          const cellVal = row[c];
          if (!cleanFieldValue_(cellVal)) continue;
          const info = extractAccountInfoFromCell_(
            cellVal,
            headerRow[c] || '',
            explicitBankVal || tabBankHint,
            false,
            denyDigits
          );
          if (info && (!found || info.score > found.score)) {
            found = info;
            if (found.score >= 3) break;
          }
        }
      }

      if (!found) continue;
      tabMatchedCount++;

      const resolvedBankName = explicitBankVal || found.bankName || tabBankHint || '';
      const prev = bestMatchByIdx[targetIdx];
      const shouldReplace = !prev
        || found.score > prev.score
        || (found.score === prev.score && found.accountNumber.indexOf('.') !== -1 && prev.accountNumber.indexOf('.') === -1)
        || (found.score === prev.score && !prev.bankName && Boolean(resolvedBankName));
      if (shouldReplace) {
        bestMatchByIdx[targetIdx] = {
          accountNumber: found.accountNumber,
          bankName: resolvedBankName,
          score: found.score,
          tabName: tabName
        };
      }
    }

    if (tabMatchedCount > 0) {
      tabsWithMatches.push(tabName + ' (' + tabMatchedCount + ')');
    }
  }

  // Step D: Apply updates to GuardsMaster in clean batched writes
  const outBankNames = existingBankName.map(function (v) { return [v]; });
  const outAccounts = existingAccount.map(function (v) { return [v]; });
  const outSources = existingSources.map(function (v) { return [v]; });
  const updatedRowFlags = new Array(rowCount).fill(false);

  let updatedAccountCount = 0;
  let updatedBankNameCount = 0;
  let skippedAlreadyFilled = 0;
  let matchedInSheet = 0;
  const conflicts = [];

  for (let i = 0; i < rowCount; i++) {
    const m = bestMatchByIdx[i];
    if (!m) continue;
    matchedInSheet++;

    const curAcc = existingAccount[i];
    const curBank = existingBankName[i];
    const clk = normalizeClockInput_(masterDisp[i][clockCol - 1]);

    if (!curAcc || overwriteExisting) {
      if (m.accountNumber && m.accountNumber !== curAcc) {
        outAccounts[i][0] = m.accountNumber;
        updatedAccountCount++;
        updatedRowFlags[i] = true;
      } else if (curAcc && m.accountNumber === curAcc) {
        skippedAlreadyFilled++;
      }
    } else if (m.accountNumber && digitsOnly_(curAcc) !== digitsOnly_(m.accountNumber)) {
      if (conflicts.length < 15) {
        conflicts.push({ clock: clk, existing: curAcc, foundInSheet: m.accountNumber, tab: m.tabName });
      }
      skippedAlreadyFilled++;
    } else {
      skippedAlreadyFilled++;
    }

    if ((!curBank || overwriteExisting) && m.bankName && m.bankName !== curBank) {
      outBankNames[i][0] = m.bankName;
      updatedBankNameCount++;
      updatedRowFlags[i] = true;
    }

    if (updatedRowFlags[i] && sourcesCol >= 1) {
      const curSrc = outSources[i][0];
      if (curSrc.toLowerCase().indexOf('bank sheet') === -1) {
        outSources[i][0] = curSrc ? (curSrc + ', Bank Sheet') : 'Bank Sheet';
      }
    }
  }

  if (updatedAccountCount > 0 || updatedBankNameCount > 0) {
    if (accountCol >= 1) {
      const accRange = gmSheet.getRange(3, accountCol, rowCount, 1);
      accRange.setNumberFormat('@').setValues(outAccounts);
      const accBgs = outAccounts.map(function (r, idx) {
        if (String(r[0] || '').trim() !== '') return ['#f0fdfa'];
        return [idx % 2 === 1 ? '#f8fafc' : '#ffffff'];
      });
      accRange.setBackgrounds(accBgs);
    }
    if (bankNameCol >= 1) {
      const bankRange = gmSheet.getRange(3, bankNameCol, rowCount, 1);
      bankRange.setNumberFormat('@').setValues(outBankNames);
      const bankBgs = outBankNames.map(function (r, idx) {
        if (String(r[0] || '').trim() !== '') return ['#f0fdfa'];
        return [idx % 2 === 1 ? '#f8fafc' : '#ffffff'];
      });
      bankRange.setBackgrounds(bankBgs);
    }
    if (sourcesCol >= 1) {
      gmSheet.getRange(3, sourcesCol, rowCount, 1).setValues(outSources);
    }
    SpreadsheetApp.flush();
  }

  let totalWithAccount = 0;
  let stillMissingAccount = 0;
  for (let i = 0; i < rowCount; i++) {
    const clk = normalizeClockInput_(masterDisp[i][clockCol - 1]);
    if (!clk) continue;
    if (String(outAccounts[i][0] || '').trim() !== '') totalWithAccount++;
    else stillMissingAccount++;
  }

  // Optional Wage Summary rule: mark Active (in Wage Summary), Active (New) (numeric clock > max Wage Summary clock),
  // or Inactive (Resigned / Missing). Never deletes rows or overwrites any existing guard data.
  let employmentStatusSummary = null;
  const presentCount = Object.keys(presentRowIdxSet).length;
  if (markWageSummaryStatus) {
    if (presentCount < 20) {
      employmentStatusSummary = {
        applied: false,
        reason: 'Safety skip: only ' + presentCount + ' matching clock(s) found (minimum 20 required before marking others inactive).',
        lastWageClock: maxNumericClockInSheet
      };
    } else {
      const statusColInfo = ensureEmploymentStatusColumn_(gmSheet);
      const outStatuses = [];
      const outStatusBgs = [];
      const outStatusColors = [];
      let activeInWage = 0;
      let activeNewerClock = 0;
      let inactiveCount = 0;

      for (let i = 0; i < rowCount; i++) {
        const clk = normalizeClockInput_(masterDisp[i][clockCol - 1]);
        if (!clk) {
          outStatuses.push(['']);
          outStatusBgs.push([i % 2 === 1 ? '#f8fafc' : '#ffffff']);
          outStatusColors.push(['#334155']);
          continue;
        }
        const strippedClk = /^\d+$/.test(clk) ? (clk.replace(/^0+/, '') || '0') : '';
        const clkNum = (strippedClk && strippedClk.length >= 1 && strippedClk.length <= 7) ? Number(strippedClk) : NaN;

        if (presentRowIdxSet[i]) {
          outStatuses.push(['Active']);
          outStatusBgs.push(['#ecfdf5']);
          outStatusColors.push(['#065f46']);
          activeInWage++;
        } else if (isFinite(clkNum) && maxNumericClockInSheet > 0 && clkNum > maxNumericClockInSheet) {
          outStatuses.push(['Active (New)']);
          outStatusBgs.push(['#eff6ff']);
          outStatusColors.push(['#1d4ed8']);
          activeNewerClock++;
        } else {
          outStatuses.push(['Inactive (Resigned / Missing)']);
          outStatusBgs.push(['#fef2f2']);
          outStatusColors.push(['#991b1b']);
          inactiveCount++;
        }
      }

      const statusRange = gmSheet.getRange(3, statusColInfo.colNum, rowCount, 1);
      statusRange.setNumberFormat('@')
        .setValues(outStatuses)
        .setBackgrounds(outStatusBgs)
        .setFontColors(outStatusColors)
        .setFontWeight('bold')
        .setHorizontalAlignment('center');
      SpreadsheetApp.flush();

      employmentStatusSummary = {
        applied: true,
        columnHeader: statusColInfo.headerName,
        columnAdded: statusColInfo.added,
        lastWageClock: maxNumericClockInSheet,
        activeInWage: activeInWage,
        activeNewerClock: activeNewerClock,
        inactiveResignedMissing: inactiveCount
      };
    }
  }

  let activeInactiveSplit = null;
  if (!(payload && payload._skipSplitSync)) {
    try {
      activeInactiveSplit = syncGuardMasterActiveInactiveTabs_(targetSs);
    } catch (splitErr) {
      activeInactiveSplit = { ok: false, error: String((splitErr && splitErr.message) || splitErr) };
    }
  }

  return {
    ok: true,
    sourceMode: uploadedBankTabs ? 'file_upload' : 'google_sheet',
    sourceSheetName: sourceName,
    sourceSheetSaved: bankSheetSaved,
    tabsScanned: tabsScanned,
    tabsWithMatches: tabsWithMatches,
    columnsAdded: bankSchema.addedHeaders.concat(employmentStatusSummary && employmentStatusSummary.columnAdded ? [employmentStatusSummary.columnHeader] : []),
    totalRowsChecked: totalRowsChecked,
    matchedInSheet: matchedInSheet,
    updatedAccountCount: updatedAccountCount,
    updatedBankNameCount: updatedBankNameCount,
    skippedAlreadyFilled: skippedAlreadyFilled,
    totalWithAccountNow: totalWithAccount,
    stillMissingAccount: stillMissingAccount,
    newGuardsAdded: missingGuardsSync ? missingGuardsSync.newGuardsAdded : 0,
    missingGuardsSync: missingGuardsSync,
    employmentStatusSummary: employmentStatusSummary,
    activeInactiveSplit: activeInactiveSplit,
    conflictsSample: conflicts,
    unmatchedClocksSample: Object.keys(unmatchedMap).slice(0, 15)
  };
}

// ============================================================================
// GUARDMASTER ACTIVE / INACTIVE SPLIT TABS (AUTO-SYNCED FROM GUARDSMASTER)
// ============================================================================

const GUARD_MASTER_ACTIVE_TAB_ = 'Active';
const GUARD_MASTER_ACTIVE_LEGACY_ = 'GuardMaster Active';
const GUARD_MASTER_INACTIVE_TAB_ = 'Inactive';
const GUARD_MASTER_INACTIVE_LEGACY_ = 'GuardMaster Inactive';

function parseNumericClockValue_(clockStr) {
  const clk = normalizeClockInput_(clockStr);
  if (!/^\d+$/.test(clk)) return NaN;
  const stripped = clk.replace(/^0+/, '') || '0';
  if (stripped.length < 1 || stripped.length > 7) return NaN;
  return Number(stripped);
}

function compareGuardRowsByClock_(a, b, clockIdx) {
  const ca = normalizeClockInput_(a[clockIdx]);
  const cb = normalizeClockInput_(b[clockIdx]);
  const na = parseNumericClockValue_(ca);
  const nb = parseNumericClockValue_(cb);
  const aNum = isFinite(na);
  const bNum = isFinite(nb);
  if (aNum && bNum && na !== nb) return na - nb;
  if (aNum && !bNum) return -1;
  if (!aNum && bNum) return 1;
  return ca.localeCompare(cb);
}

function readLatestWageClockIndex_(ss) {
  const out = {
    hasValidWages: false,
    monthLabel: '',
    clockSet: {},
    strippedSet: {},
    maxNumericClock: 0,
    clockCount: 0
  };
  const wageSheet = ss ? resolveSheetByKey_(ss, 'wages') : null;
  if (!wageSheet || wageSheet.getLastRow() < 2 || wageSheet.getLastColumn() < 2) {
    return out;
  }
  const lastRow = wageSheet.getLastRow();
  const lastCol = wageSheet.getLastColumn();
  const headers = wageSheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  let clockCol = -1;
  let monthCol = -1;
  for (let c = 0; c < headers.length; c++) {
    const hk = normalizeHeaderKey_(headers[c]);
    if (clockCol === -1 && (hk === 'clock number' || hk === 'clock no' || hk === 'clock' || hk === 'emp id' || hk === 'employee id' || hk === 'id')) {
      clockCol = c;
    }
    if (monthCol === -1 && (hk === 'month' || hk === 'wage month' || hk === 'salary month' || hk === 'period')) {
      monthCol = c;
    }
  }
  if (clockCol === -1) return out;

  const data = wageSheet.getRange(2, 1, lastRow - 1, lastCol).getDisplayValues();
  for (let r = 0; r < data.length; r++) {
    const clk = normalizeClockInput_(data[r][clockCol]);
    if (!clk) continue;
    if (!out.monthLabel && monthCol !== -1) {
      const m = String(data[r][monthCol] || '').trim();
      if (m) out.monthLabel = m;
    }
    if (!out.clockSet[clk]) {
      out.clockSet[clk] = true;
      out.clockCount++;
    }
    if (/^\d+$/.test(clk)) {
      const stripped = clk.replace(/^0+/, '') || '0';
      out.strippedSet[stripped] = true;
      const num = parseNumericClockValue_(clk);
      if (isFinite(num) && num > out.maxNumericClock) {
        out.maxNumericClock = num;
      }
    }
  }
  out.hasValidWages = out.clockCount >= 20;
  return out;
}

function writeGuardMasterSplitSheet_(ss, tabName, legacyTabName, tabKey, bannerText, bannerBg, accentHex, headers, headerBgs, colWidths, textColSet, rows, slIdx, clockIdx, statusIdx, pfStatusIdx) {
  let sh = resolveSheetByAliases_(ss, tabName, legacyTabName ? [legacyTabName] : []);
  if (!sh) {
    sh = ss.insertSheet(tabName);
  }
  const displayTabTitle = sh.getName();
  try {
    const existingFilter = sh.getFilter();
    if (existingFilter) existingFilter.remove();
  } catch (_) {}

  const colCount = Math.max(headers.length, 1);
  if (sh.getMaxColumns() < colCount) {
    sh.insertColumnsAfter(sh.getMaxColumns(), colCount - sh.getMaxColumns());
  }
  const neededRows = Math.max(rows.length + 2, 3);
  if (sh.getMaxRows() < neededRows) {
    sh.insertRowsAfter(sh.getMaxRows(), neededRows - sh.getMaxRows());
  }
  try { sh.setFrozenColumns(0); } catch (_) {}
  try { sh.setFrozenRows(0); } catch (_) {}
  try { sh.getRange(1, 1, 1, Math.max(sh.getMaxColumns(), 1)).breakApart(); } catch (_) {}
  sh.clear();

  // Row 1: Split banner across A1:C1 and D1:lastCol so freezing columns 1-3 never cuts a merged cell
  if (colCount >= 4) {
    sh.getRange(1, 1, 1, 3).merge()
      .setValue(displayTabTitle)
      .setBackground(bannerBg)
      .setFontColor('#ffffff')
      .setFontWeight('bold')
      .setFontSize(11)
      .setHorizontalAlignment('center')
      .setVerticalAlignment('center');
    sh.getRange(1, 4, 1, colCount - 3).merge()
      .setValue(bannerText)
      .setBackground(bannerBg)
      .setFontColor('#f8fafc')
      .setFontWeight('bold')
      .setFontSize(10.5)
      .setHorizontalAlignment('left')
      .setVerticalAlignment('center');
  } else {
    sh.getRange(1, 1, 1, colCount).merge()
      .setValue(bannerText)
      .setBackground(bannerBg)
      .setFontColor('#f8fafc')
      .setFontWeight('bold')
      .setFontSize(11)
      .setHorizontalAlignment('left')
      .setVerticalAlignment('center');
  }
  sh.setRowHeight(1, 30);

  // Row 2: Headers copied from GuardsMaster
  sh.getRange(2, 1, 1, colCount)
    .setValues([headers])
    .setBackgrounds([headerBgs])
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setFontSize(9.5)
    .setHorizontalAlignment('center')
    .setVerticalAlignment('center')
    .setWrap(true);
  sh.setRowHeight(2, 28);

  if (rows.length > 0) {
    // Renumber SL cleanly in the split tab without touching GuardsMaster
    const preparedRows = rows.map(function (r, idx) {
      const copy = r.slice();
      while (copy.length < colCount) copy.push('');
      if (slIdx >= 0) copy[slIdx] = idx + 1;
      return copy;
    });

    // Protect Clock Number, Phone, NID, Bank A/C, etc. from numeric coercion
    Object.keys(textColSet).forEach(function (idxStr) {
      const colOneBased = Number(idxStr) + 1;
      if (colOneBased >= 1 && colOneBased <= colCount) {
        sh.getRange(3, colOneBased, preparedRows.length, 1).setNumberFormat('@');
      }
    });

    const dataRange = sh.getRange(3, 1, preparedRows.length, colCount);
    dataRange.setValues(preparedRows)
      .setFontSize(9.5)
      .setVerticalAlignment('middle')
      .setBorder(true, true, true, true, true, true, '#cbd5e1', SpreadsheetApp.BorderStyle.SOLID);

    const bgMatrix = preparedRows.map(function (_, idx) {
      return new Array(colCount).fill(idx % 2 === 1 ? '#f8fafc' : '#ffffff');
    });
    dataRange.setBackgrounds(bgMatrix);

    if (slIdx >= 0) sh.getRange(3, slIdx + 1, preparedRows.length, 1).setHorizontalAlignment('center');
    if (clockIdx >= 0) sh.getRange(3, clockIdx + 1, preparedRows.length, 1).setHorizontalAlignment('center');

    if (pfStatusIdx >= 0) {
      const pfBgs = preparedRows.map(function (r) {
        const v = String(r[pfStatusIdx] || '').toLowerCase();
        if (v.indexOf('activated') !== -1 || v.indexOf('active') !== -1) return ['#ecfdf5'];
        if (v.indexOf('submitted') !== -1 || v.indexOf('pending') !== -1) return ['#fef3c7'];
        return ['#f1f5f9'];
      });
      sh.getRange(3, pfStatusIdx + 1, preparedRows.length, 1)
        .setBackgrounds(pfBgs)
        .setFontWeight('bold')
        .setHorizontalAlignment('center');
    }

    if (statusIdx >= 0) {
      const stBgs = [];
      const stColors = [];
      for (let i = 0; i < preparedRows.length; i++) {
        const sv = String(preparedRows[i][statusIdx] || '').toLowerCase();
        if (sv.indexOf('active (new)') !== -1) {
          stBgs.push(['#eff6ff']);
          stColors.push(['#1d4ed8']);
        } else if (sv.indexOf('active') === 0) {
          stBgs.push(['#ecfdf5']);
          stColors.push(['#065f46']);
        } else if (sv.indexOf('inactive') !== -1 || sv.indexOf('resign') !== -1) {
          stBgs.push(['#fef2f2']);
          stColors.push(['#991b1b']);
        } else {
          stBgs.push(['#fef9c3']);
          stColors.push(['#854d0e']);
        }
      }
      sh.getRange(3, statusIdx + 1, preparedRows.length, 1)
        .setBackgrounds(stBgs)
        .setFontColors(stColors)
        .setFontWeight('bold')
        .setHorizontalAlignment('center');
    }
  }

  // Trim extra columns/rows beyond current data to keep tabs fast & tidy
  sh.setFrozenRows(2);
  if (colCount >= 4) sh.setFrozenColumns(3);
  try {
    sh.getRange(2, 1, Math.max(rows.length + 1, 1), colCount).createFilter();
  } catch (_) {}
  try {
    sh.setTabColor(accentHex);
  } catch (_) {}
  for (let c = 0; c < colWidths.length && c < colCount; c++) {
    try { sh.setColumnWidth(c + 1, colWidths[c]); } catch (_) {}
  }
  trimSheetUnusedGrid_(sh, { minRows: Math.max(rows.length + 2, 3), minCols: colCount });
  applyManagedSheetAutoState_(sh, tabKey);
}

/**
 * Safely deletes legacy duplicate "Active" / "GuardMaster Active" and
 * "Inactive" / "GuardMaster Inactive" tabs once Guards is the single source of truth.
 * Before deleting, verifies Guards exists and copies any inactive marks if Guards'
 * Employment Status column is still blank.
 */
function removeLegacyGuardSplitTabs_(ssOpt) {
  const ss = ssOpt || SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    return { ok: false, deleted: [], deletedCount: 0, message: 'No bound spreadsheet found.' };
  }
  const gmSheet = getGuardsMasterRawSheet_(ss);
  if (!gmSheet || gmSheet.getLastRow() < 3) {
    return {
      ok: false,
      deleted: [],
      deletedCount: 0,
      message: 'Safety skip: Guards tab was not found or has no guard rows.'
    };
  }

  ensureCoverHomeSheet_(ss);
  const gmId = gmSheet.getSheetId();
  const coverSheet = getCoverSheet_(ss);
  const coverId = coverSheet ? coverSheet.getSheetId() : -1;

  const map = getTabIdMap_();
  const targetNames = {};
  targetNames[GUARD_MASTER_ACTIVE_TAB_.toLowerCase()] = true;
  targetNames[GUARD_MASTER_ACTIVE_LEGACY_.toLowerCase()] = true;
  targetNames[GUARD_MASTER_INACTIVE_TAB_.toLowerCase()] = true;
  targetNames[GUARD_MASTER_INACTIVE_LEGACY_.toLowerCase()] = true;

  const activeId = map.byKey && map.byKey.active != null ? Number(map.byKey.active) : null;
  const inactiveId = map.byKey && map.byKey.inactive != null ? Number(map.byKey.inactive) : null;

  const sheets = ss.getSheets();
  const toDelete = [];
  let inactiveSheet = null;
  for (let i = 0; i < sheets.length; i++) {
    const sh = sheets[i];
    const sid = sh.getSheetId();
    if (sid === gmId || sid === coverId) continue;
    const nmLow = String(sh.getName() || '').trim().toLowerCase();
    const isLegacyMatch =
      (activeId != null && sid === activeId) ||
      (inactiveId != null && sid === inactiveId) ||
      Boolean(targetNames[nmLow]);
    if (!isLegacyMatch) continue;
    toDelete.push(sh);
    if (
      (inactiveId != null && sid === inactiveId) ||
      nmLow === GUARD_MASTER_INACTIVE_TAB_.toLowerCase() ||
      nmLow === GUARD_MASTER_INACTIVE_LEGACY_.toLowerCase()
    ) {
      inactiveSheet = sh;
    }
  }

  // If Guards has no Employment Status marks yet, preserve inactive clocks from Inactive tab before deleting.
  let migratedInactiveCount = 0;
  if (inactiveSheet && inactiveSheet.getLastRow() >= 3) {
    const statusColInfo = ensureEmploymentStatusColumn_(gmSheet);
    const gmRowCount = gmSheet.getLastRow() - 2;
    const gmHdr = getGuardsMasterHeaderIndexMap_(gmSheet);
    const gmClockCol = gmHdr.map['clock number'] || gmHdr.map['clock no'] || gmHdr.map['clock'] || 2;
    const gmSts = gmSheet.getRange(3, statusColInfo.colNum, gmRowCount, 1).getDisplayValues();
    let hasAnyMark = false;
    for (let i = 0; i < gmSts.length; i++) {
      if (String(gmSts[i][0] || '').trim()) { hasAnyMark = true; break; }
    }
    if (!hasAnyMark) {
      const inHdr = getGuardsMasterHeaderIndexMap_(inactiveSheet);
      const inClockCol = inHdr.map['clock number'] || inHdr.map['clock no'] || inHdr.map['clock'] || 2;
      const inClks = inactiveSheet.getRange(3, inClockCol, inactiveSheet.getLastRow() - 2, 1).getDisplayValues();
      const inSet = {};
      for (let r = 0; r < inClks.length; r++) {
        const clk = normalizeClockInput_(inClks[r][0]);
        if (!clk) continue;
        inSet[clk] = true;
        if (/^\d+$/.test(clk)) inSet[clk.replace(/^0+/, '') || '0'] = true;
      }
      const gmClks = gmSheet.getRange(3, gmClockCol, gmRowCount, 1).getDisplayValues();
      const outVals = [];
      const outBgs = [];
      const outColors = [];
      for (let i = 0; i < gmRowCount; i++) {
        const clk = normalizeClockInput_(gmClks[i][0]);
        const stripped = /^\d+$/.test(clk) ? (clk.replace(/^0+/, '') || '0') : '';
        if (!clk) {
          outVals.push(['']);
          outBgs.push([i % 2 === 1 ? '#f8fafc' : '#ffffff']);
          outColors.push(['#334155']);
        } else if (inSet[clk] || (stripped && inSet[stripped])) {
          outVals.push(['Inactive (Resigned / Missing)']);
          outBgs.push(['#fef2f2']);
          outColors.push(['#991b1b']);
          migratedInactiveCount++;
        } else {
          outVals.push(['Active']);
          outBgs.push(['#ecfdf5']);
          outColors.push(['#065f46']);
        }
      }
      gmSheet.getRange(3, statusColInfo.colNum, gmRowCount, 1)
        .setNumberFormat('@')
        .setValues(outVals)
        .setBackgrounds(outBgs)
        .setFontColors(outColors)
        .setFontWeight('bold')
        .setHorizontalAlignment('center');
    }
  }

  const deleted = [];
  for (let i = 0; i < toDelete.length; i++) {
    if (ss.getSheets().length <= 2) break;
    const nm = toDelete[i].getName();
    try {
      ss.deleteSheet(toDelete[i]);
      deleted.push(nm);
    } catch (_) {}
  }

  // Clear stale tab ID mappings for removed split tabs
  if (map.byKey && (map.byKey.active != null || map.byKey.inactive != null)) {
    delete map.byKey.active;
    delete map.byKey.inactive;
    saveTabIdMap_(map);
  }

  return {
    ok: true,
    deleted: deleted,
    deletedCount: deleted.length,
    migratedInactiveCount: migratedInactiveCount,
    message: deleted.length > 0
      ? ('Removed duplicate tab(s): ' + deleted.join(', ') + '. Guards is now the single master tab.')
      : 'No duplicate Active or Inactive tabs found. Guards is already the single master tab.'
  };
}

/**
 * Updates Employment Status directly inside the single "Guards" tab
 * (Active / Active (New) / Inactive (Resigned / Missing)) from the latest Wage Summary.
 * No longer creates duplicate "Active" or "Inactive" tabs.
 */
function syncGuardMasterActiveInactiveTabs_(ssOpt) {
  const ss = ssOpt || getPfSpreadsheet_();
  const gmSheet = ss ? getGuardsMasterRawSheet_(ss) : null;
  if (!gmSheet || gmSheet.getLastRow() < 2 || gmSheet.getLastColumn() < 2) {
    return {
      ok: false,
      message: 'Guards tab was not found or is empty.'
    };
  }

  const lastRow = gmSheet.getLastRow();
  const lastCol = gmSheet.getLastColumn();
  const hdrInfo = getGuardsMasterHeaderIndexMap_(gmSheet);
  const hMap = hdrInfo.map;
  const clockIdx = (hMap['clock number'] || hMap['clock no'] || hMap['clock'] || 2) - 1;

  // Ensure Employment Status column exists on Guards
  const statusColInfo = ensureEmploymentStatusColumn_(gmSheet);
  const statusIdx = statusColInfo.colNum - 1;
  const totalCols = Math.max(lastCol, statusColInfo.colNum);

  const dataRowCount = Math.max(lastRow - 2, 0);
  const masterVals = dataRowCount > 0
    ? gmSheet.getRange(3, 1, dataRowCount, totalCols).getDisplayValues()
    : [];

  const wageInfo = readLatestWageClockIndex_(ss);
  const gmStatusesOut = [];
  const gmStatusBgs = [];
  const gmStatusColors = [];

  let mode = 'pending_wage_summary';
  let activeInWage = 0;
  let activeNewerClock = 0;
  let inactiveCount = 0;

  if (wageInfo.hasValidWages) {
    mode = 'wages_tab';
    for (let i = 0; i < masterVals.length; i++) {
      const row = masterVals[i];
      const clk = normalizeClockInput_(row[clockIdx]);
      if (!clk) {
        gmStatusesOut.push(['']);
        gmStatusBgs.push([i % 2 === 1 ? '#f8fafc' : '#ffffff']);
        gmStatusColors.push(['#334155']);
        continue;
      }
      const stripped = /^\d+$/.test(clk) ? (clk.replace(/^0+/, '') || '0') : '';
      const clkNum = parseNumericClockValue_(clk);
      const inWage = Boolean(wageInfo.clockSet[clk] || (stripped && wageInfo.strippedSet[stripped]));

      if (inWage) {
        gmStatusesOut.push(['Active']);
        gmStatusBgs.push(['#ecfdf5']);
        gmStatusColors.push(['#065f46']);
        activeInWage++;
      } else if (isFinite(clkNum) && wageInfo.maxNumericClock > 0 && clkNum > wageInfo.maxNumericClock) {
        gmStatusesOut.push(['Active (New)']);
        gmStatusBgs.push(['#eff6ff']);
        gmStatusColors.push(['#1d4ed8']);
        activeNewerClock++;
      } else {
        gmStatusesOut.push(['Inactive (Resigned / Missing)']);
        gmStatusBgs.push(['#fef2f2']);
        gmStatusColors.push(['#991b1b']);
        inactiveCount++;
      }
    }

    if (dataRowCount > 0) {
      gmSheet.getRange(3, statusIdx + 1, dataRowCount, 1)
        .setNumberFormat('@')
        .setValues(gmStatusesOut)
        .setBackgrounds(gmStatusBgs)
        .setFontColors(gmStatusColors)
        .setFontWeight('bold')
        .setHorizontalAlignment('center');
    }
  } else {
    mode = 'employment_status';
    for (let i = 0; i < masterVals.length; i++) {
      const clk = normalizeClockInput_(masterVals[i][clockIdx]);
      if (!clk) continue;
      const sv = String(masterVals[i][statusIdx] || '').trim().toLowerCase();
      if (sv.indexOf('inactive') !== -1 || sv.indexOf('resign') !== -1) {
        inactiveCount++;
      } else {
        activeInWage++;
      }
    }
  }

  // Ensure any old duplicate Active/Inactive tabs are removed once status lives in Guards
  const cleanup = removeLegacyGuardSplitTabs_(ss);
  SpreadsheetApp.flush();

  const nowStr = Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm a');

  return {
    ok: true,
    mode: mode,
    singleTab: gmSheet.getName(),
    activeCount: activeInWage + activeNewerClock,
    inactiveCount: inactiveCount,
    activeInWage: activeInWage,
    activeNewerClock: activeNewerClock,
    duplicateTabsRemoved: cleanup.deleted,
    wageMonth: wageInfo.monthLabel,
    maxWageClock: wageInfo.maxNumericClock,
    syncedAt: nowStr,
    message: 'Updated Guards Employment Status (' + (activeInWage + activeNewerClock) + ' Active, ' + inactiveCount + ' Inactive).'
  };
}

// ============================================================================
// CUMILLA POSTING ZONE FILTER & AUTOMATED GMAIL ATTACHMENT SYNC
// ============================================================================

const EMAIL_SYNC_LABEL_PENDING_ = 'G4S-Guards-Sync';
const EMAIL_SYNC_LABEL_DONE_ = 'Processed';
const EMAIL_SYNC_TRIGGER_FN_ = 'runScheduledEmailGuardsSync';
const EMAIL_SYNC_PROP_SENDERS_ = 'EMAIL_SYNC_ALLOWED_SENDERS';
const EMAIL_SYNC_PROP_KEYWORD_ = 'EMAIL_SYNC_SUBJECT_KEYWORD';
const EMAIL_SYNC_PROP_HOURS_ = 'EMAIL_SYNC_INTERVAL_HOURS';
const EMAIL_SYNC_PROP_PROCESSED_ = 'EMAIL_SYNC_PROCESSED_IDS';
const EMAIL_SYNC_PROP_RESYNC_DONE_ = 'EMAIL_SYNC_RESYNC_DONE_IDS';
const EMAIL_SYNC_PROP_LAST_RUN_ = 'EMAIL_SYNC_LAST_RUN_SUMMARY';
const EMAIL_SYNC_ALLOWED_HOURS_ = [0, 1, 2, 6, 12, 24];
const EMAIL_SYNC_MAX_ATTACHMENT_BYTES_ = 25 * 1024 * 1024;
const EMAIL_SYNC_ALLOWED_EXT_RE_ = /\.(xlsx|xls|csv|ods)$/i;

/**
 * Finds strictly the Posting Zone / Branch column index.
 * Explicitly excludes Address, Home Address, District, Permanent Address & Referee Zone.
 */
function findPostingZoneColIndex_(headerRowDisp) {
  if (!Array.isArray(headerRowDisp)) return -1;
  const preferredAliases = [
    'posting zone',
    'posting branch',
    'posting location',
    'posting station',
    'posting',
    'branch name',
    'branch',
    'zone name',
    'zone'
  ];
  const map = {};
  for (let c = 0; c < headerRowDisp.length; c++) {
    const hk = normalizeHeaderKey_(headerRowDisp[c]).replace(/\.$/, '').trim();
    if (!hk) continue;
    // Never treat address, district, or referee columns as Posting Zone
    if (/(referee|ref\b|address|home\s*addr|permanent|district|thana|village|post\s*office|routing|bank|স্থায়ী|স্থায়ী|ঠিকানা|জেলা)/.test(hk)) {
      continue;
    }
    if (map[hk] === undefined) map[hk] = c;
  }
  for (let a = 0; a < preferredAliases.length; a++) {
    const ak = preferredAliases[a];
    if (map[ak] !== undefined) return map[ak];
  }
  // Safe fuzzy fallback for slight variations (e.g. "Posting / Zone", "Posting Branch / Zone", "Present Posting", "Joining Zone")
  const keys = Object.keys(map);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (/(post\w*\s*[\/\-]?\s*(zone|branch|loc|station|place|area|unit)|present\s*post|joining\s*(zone|branch)|zone\s*[\/\-]\s*branch|branch\s*[\/\-]\s*zone|\bposting\b|\bbranch\b)/.test(k)) {
      return map[k];
    }
  }
  return -1;
}

/**
 * Comparator sorting Clock Numbers oldest-to-newest (numeric ascending).
 * e.g. 7147 -> 38075 -> 162787 -> 163346 -> 170538. Non-numeric clocks sort last.
 */
function compareClockNumbersAsc_(a, b) {
  const sa = normalizeClockInput_(a);
  const sb = normalizeClockInput_(b);
  const aIsNum = /^\d+$/.test(sa);
  const bIsNum = /^\d+$/.test(sb);
  if (aIsNum && bIsNum) {
    const na = Number(sa.replace(/^0+/, '') || '0');
    const nb = Number(sb.replace(/^0+/, '') || '0');
    if (na !== nb) return na - nb;
    return sa.length - sb.length;
  }
  if (aIsNum) return -1;
  if (bIsNum) return 1;
  return sa.localeCompare(sb);
}

/**
 * Returns true if the given column in a header row belongs to a Referee or Old Clock section
 * (either directly in the cell header, via adjacent "Referee ..." labels, or via a merged
 * group banner row above it). Prevents Referee Clock from being mistaken as the guard's Clock No.
 */
function isRefereeOrOldClockColumn_(grid, headerRowIdx, colIdx) {
  if (!Array.isArray(grid) || headerRowIdx < 0 || headerRowIdx >= grid.length) return false;
  const row = grid[headerRowIdx] || [];
  const rawCell = normalizeHeaderKey_(row[colIdx]).replace(/\.$/, '').trim();
  if (/(referee|\bref\b|old\s*clock|prev\w*\s*clock|ex[\s\-]*g4s)/.test(rawCell)) {
    return true;
  }

  // If this cell is a bare "clock"/"clk" label, check nearby sibling headers on the same row
  if (/^(clock|clk|clock\s*no|clock\s*number|clock\s*id|#)$/.test(rawCell)) {
    const neighborIdxs = [colIdx - 1, colIdx + 1, colIdx - 2, colIdx + 2];
    for (let n = 0; n < neighborIdxs.length; n++) {
      const nc = neighborIdxs[n];
      if (nc < 0 || nc >= row.length) continue;
      const nh = normalizeHeaderKey_(row[nc]).replace(/\.$/, '').trim();
      if (!nh) continue;
      // Only treat as a referee group if a direct neighbor (±1) is explicitly a referee column
      if (Math.abs(nc - colIdx) === 1 && /\breferee\b/.test(nh)) {
        return true;
      }
    }
  }

  // Check up to 2 rows above for a merged group banner like "Referee Information"
  for (let back = 1; back <= 2; back++) {
    const ar = headerRowIdx - back;
    if (ar < 0) break;
    const above = grid[ar];
    if (!Array.isArray(above) || colIdx >= above.length) continue;
    const directAbove = normalizeHeaderKey_(above[colIdx]).replace(/\.$/, '').trim();
    if (directAbove) {
      if (/(referee|\bref\b\s*(info|details?|zone|clock|name|rank)?)/.test(directAbove)) return true;
      // If another clear non-referee section header sits directly above, this column is NOT referee
      if (/(guard|employee|emp|candidate|trainee|personal|posting|joining|bank|salary|nominal)/.test(directAbove)) {
        return false;
      }
    } else {
      // Walk left across blank cells of a merged Excel group header (max 6 columns)
      for (let left = colIdx - 1; left >= Math.max(0, colIdx - 6); left--) {
        const lh = normalizeHeaderKey_(above[left]).replace(/\.$/, '').trim();
        if (!lh) continue;
        if (/(referee|\bref\b\s*(info|details?))/.test(lh)) {
          return true;
        }
        // Stop at the nearest non-empty banner cell (merged span belongs to that label)
        break;
      }
    }
  }
  return false;
}

/**
 * Finds the guard's own Clock column in a top header grid (rows 0..maxScanRows).
 * Strictly skips Referee Clock / Old Clock columns and prefers explicit labels
 * ("New Clock", "Clock No", "Clock Number") over bare "Clock".
 */
function findGuardClockColumnInGrid_(grid, preferNewClock, maxScanRows) {
  const result = { headerRowIdx: -1, clockCol: -1, isNewClock: false };
  if (!Array.isArray(grid) || grid.length === 0) return result;

  const newClockAliases = [
    'new clock', 'new clock no', 'new clock number', 'new clk', 'new clk no',
    'rehire clock', 'rehire clock no'
  ];
  const explicitClockAliases = [
    'clock no', 'clock number', 'clockno', 'clock #', 'clk no',
    'employee clock', 'emp code', 'emp id', 'emp no', 'employee code',
    'employee id', 'employee no', 'staff id', 'guard id', 'id no', 'service no', 'badge no'
  ];
  const bareClockAliases = ['clock', 'clk'];
  const limit = Math.min(grid.length, maxScanRows || 35);

  for (let r = 0; r < limit; r++) {
    const row = grid[r];
    if (!Array.isArray(row)) continue;
    let newCol = -1;
    let explicitCol = -1;
    let bareCol = -1;
    let fallbackNewCol = -1;

    for (let c = 0; c < row.length; c++) {
      const key = normalizeHeaderKey_(row[c]).replace(/\.$/, '').trim();
      if (!key) continue;

      if (newClockAliases.indexOf(key) !== -1) {
        if (preferNewClock) {
          if (newCol === -1) newCol = c;
        } else if (fallbackNewCol === -1) {
          fallbackNewCol = c;
        }
        continue;
      }

      if (isRefereeOrOldClockColumn_(grid, r, c)) continue;

      if (explicitCol === -1 && explicitClockAliases.indexOf(key) !== -1) {
        explicitCol = c;
      } else if (bareCol === -1 && bareClockAliases.indexOf(key) !== -1) {
        bareCol = c;
      }
    }

    if (preferNewClock && newCol !== -1) {
      return { headerRowIdx: r, clockCol: newCol, isNewClock: true };
    }
    if (explicitCol !== -1) {
      return { headerRowIdx: r, clockCol: explicitCol, isNewClock: false };
    }
    if (bareCol !== -1) {
      return { headerRowIdx: r, clockCol: bareCol, isNewClock: false };
    }
    if (fallbackNewCol !== -1) {
      return { headerRowIdx: r, clockCol: fallbackNewCol, isNewClock: true };
    }
  }
  return result;
}

/**
 * Extracts normalized meaningful English name tokens (ignoring prefixes like Md./Mst./Sk.).
 */
function getComparableNameTokens_(raw) {
  const stopWords = {
    md: 1, mst: 1, mohammad: 1, mohammed: 1, muhammad: 1, mhd: 1,
    sk: 1, sheikh: 1, mr: 1, mrs: 1, miss: 1, ms: 1, late: 1, al: 1, bin: 1
  };
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];
  return cleaned.split(' ').filter(function (w) {
    return w.length >= 3 && !stopWords[w];
  });
}

/**
 * Returns true ONLY when two non-empty English names clearly belong to completely
 * different people (zero shared/prefix tokens). Safe against minor spelling variants.
 */
function namesClearlyMismatch_(existingName, incomingName) {
  const aTokens = getComparableNameTokens_(existingName);
  const bTokens = getComparableNameTokens_(incomingName);
  if (aTokens.length === 0 || bTokens.length === 0) return false;

  const aCompact = aTokens.join('');
  const bCompact = bTokens.join('');
  if (aCompact.indexOf(bCompact) !== -1 || bCompact.indexOf(aCompact) !== -1) {
    return false;
  }

  for (let i = 0; i < aTokens.length; i++) {
    const at = aTokens[i];
    for (let j = 0; j < bTokens.length; j++) {
      const bt = bTokens[j];
      if (at === bt) return false;
      if (at.length >= 4 && bt.length >= 4 && (at.indexOf(bt) === 0 || bt.indexOf(at) === 0)) {
        return false;
      }
      // Allow 1-char spelling difference on longer tokens (e.g. Hossain/Hossain, Rahim/Rahim)
      if (at.length >= 5 && bt.length >= 5 && Math.abs(at.length - bt.length) <= 1) {
        let samePrefix = 0;
        const minLen = Math.min(at.length, bt.length);
        for (let k = 0; k < minLen; k++) {
          if (at.charAt(k) === bt.charAt(k)) samePrefix++;
          else break;
        }
        if (samePrefix >= 4) return false;
      }
    }
  }
  return true;
}

/**
 * Combines vertically merged multi-row Excel header bands (e.g., rows 8–10 where
 * "Posting Zone" sits in row 8 while "Clock No" or "Height / Feet / Inch" sit in rows 9–10).
 * Never merges single-cell title banners or data rows containing numeric clock numbers.
 */
function buildMergedHeaderRow_(grid, headerRowIdx, clockCol) {
  if (!Array.isArray(grid) || headerRowIdx < 0 || headerRowIdx >= grid.length) return [];
  const primary = grid[headerRowIdx] || [];
  const merged = primary.map(function (v) { return String(v || '').replace(/\s+/g, ' ').trim(); });
  let maxCols = merged.length;
  const candidateRows = [headerRowIdx - 1, headerRowIdx + 1, headerRowIdx - 2, headerRowIdx + 2];

  for (let i = 0; i < candidateRows.length; i++) {
    const r = candidateRows[i];
    if (r < 0 || r >= grid.length) continue;
    const row = grid[r];
    if (!Array.isArray(row)) continue;

    // Never merge a data row that already contains a clock number or non-empty clock cell below header
    const clkCell = clockCol >= 0 && clockCol < row.length
      ? String(row[clockCol] || '').trim()
      : '';
    if (clkCell && /\d/.test(clkCell)) continue;
    if (r > headerRowIdx && clkCell && !/^(clock|clk|no|#|id|emp|code|sl)/i.test(clkCell)) continue;
    if (r === headerRowIdx + 2) {
      // Only treat row +2 as a sub-header if it explicitly contains sub-header labels (never a data row)
      const joinedSub = row.join(' ');
      if (clkCell || !/\b(feet|ft|inch|in|zone|branch|name|clock|nid|mobile|date|blood|group|batch|trg|training|passing|pass|out|completion|remarks?)\b/i.test(joinedSub)) {
        continue;
      }
    }

    // Skip single-cell title banners (require at least 2 filled cells in an adjacent header band row)
    let nonEmptyCount = 0;
    for (let c = 0; c < row.length; c++) {
      if (String(row[c] || '').trim() !== '') nonEmptyCount++;
    }
    if (nonEmptyCount < 2) continue;

    if (row.length > maxCols) {
      while (merged.length < row.length) merged.push('');
      maxCols = row.length;
    }
    for (let c = 0; c < row.length; c++) {
      const val = String(row[c] || '').replace(/\s+/g, ' ').trim();
      if (!val) continue;
      if (!merged[c]) {
        merged[c] = val;
      } else if (
        r > headerRowIdx &&
        (
          (/^height$/i.test(merged[c]) && /^(feet|ft\.?|inch|inches|in\.?)$/i.test(val)) ||
          (/^(guard|guards|personal|self|own|present|permanent|home|mobile|phone|contact|cell|blood|nid|bc|bank|account|a\/c|ex[\s\-]*g4s|referee|father|mother|joining|birth|batch|trg|training|basic|induction|cts|dts|passing[\s\-]*out|passing|pass[\s\-]*out|passout|p\/o|po|completion)$/i.test(merged[c]) &&
            /^(mobile|phone|contact|no|no\.|number|#|name|date|address|account|a\/c|clock|zone|rank|group|grp|grp\.|gr|gr\.|type|blood|batch|id|code|out|out\s*date|feet|ft|inch|in)$/i.test(val))
        )
      ) {
        merged[c] = merged[c] + ' ' + val.replace(/\.$/, '');
      }
    }
  }
  return merged;
}

/**
 * Returns true if a Posting Zone / Branch value represents Cumilla (or Comilla),
 * including Cumilla post designations like "Lima -3", "Lima -4", "Lima -5", "Lima -6".
 */
function isCumillaPostingZoneValue_(val) {
  const s = String(val || '').replace(/\s+/g, ' ').trim();
  if (!s) return false;
  if (/(cumilla|comilla|\bcml\b)/i.test(s)) return true;
  if (/^lima\s*[-–]?\s*\d+$/i.test(s)) return true;
  return false;
}

function isPlaceholderFieldValue_(val, treatZeroAsEmpty) {
  const s = String(val || '').replace(/\s+/g, ' ').trim();
  if (!s) return true;
  if (/^(?:-|—|–|\.+|n\/?a|nil|none|null|blank|unknown|not\s*known|not\s*available|not\s*applicable)$/i.test(s)) {
    return true;
  }
  if (treatZeroAsEmpty && /^0+$/.test(s)) return true;
  return false;
}

function normalizeMobileFieldValue_(raw) {
  let s = sanitizeSheetTextValue_(raw);
  if (!s) return '';
  s = s.replace(/[০-৯]/g, function (ch) {
    return String(ch.charCodeAt(0) - 0x09E6);
  });
  if (/^[0-9\s\-().]+$/.test(s)) {
    const digits = s.replace(/[^0-9]/g, '');
    if (/^1[3-9]\d{8}$/.test(digits)) return '0' + digits;
    if (/^88(01[3-9]\d{8})$/.test(digits)) return digits.slice(2);
    if (/^01[3-9]\d{8}$/.test(digits)) return digits;
  }
  return s;
}

function parseStandardBloodGroup_(raw) {
  let s = String(raw === null || raw === undefined ? '' : raw)
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || isPlaceholderFieldValue_(s, true)) return '';

  // Map common Bangla blood group labels to English tokens before matching
  s = s
    .replace(/এ\s*বি/g, 'AB')
    .replace(/এবি/g, 'AB')
    .replace(/এ/g, 'A')
    .replace(/বি/g, 'B')
    .replace(/ও/g, 'O')
    .replace(/পজিটিভ|পজেটিভ|পজিটিব/g, '+')
    .replace(/নেগেটিভ|নেগেটিব/g, '-');

  // Support "+O" / "-AB" as well as "O+", "O (+ve)", "O positive", "0+", "0-ve"
  const leadSignMatch = s.match(/^([+-])\s*(?:\(?ve\)?\s*)?(AB|[ABO0])(?:\s*group)?$/i);
  if (leadSignMatch) {
    const grp = leadSignMatch[2].toUpperCase() === '0' ? 'O' : leadSignMatch[2].toUpperCase();
    return grp + leadSignMatch[1];
  }

  const m = s.match(/^(AB|[ABO0])\s*(?:\(\s*([^)]+)\s*\)|([+-])\s*(?:ve)?|(pos(?:itive)?|neg(?:ative)?))$/i);
  if (!m) return '';
  const grp = m[1].toUpperCase() === '0' ? 'O' : m[1].toUpperCase();
  const tail = String(m[2] || m[3] || m[4] || '').trim().toLowerCase();
  if (!tail) return '';
  if (/^(\+|ve\+|\+ve|pos|positive)$/.test(tail)) return grp + '+';
  if (/^(-|ve-|-ve|neg|negative)$/.test(tail)) return grp + '-';
  return '';
}

function normalizeBloodGroupFieldValue_(raw) {
  const parsed = parseStandardBloodGroup_(raw);
  if (parsed) return parsed;
  return sanitizeSheetTextValue_(raw);
}

function normalizeBatchNoFieldValue_(raw) {
  let s = sanitizeSheetTextValue_(raw);
  if (!s) return '';
  s = s.replace(/[০-৯]/g, function (ch) {
    return String(ch.charCodeAt(0) - 0x09E6);
  });
  if (/^\d+\.0+$/.test(s)) {
    s = s.replace(/\.0+$/, '');
  }
  return s;
}

function extractBatchNoFromTitleText_(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const m = s.match(/\b(?:cts|dts|trg|training|basic|induction|recruit)?\s*batch\s*(?:no\.?|number|#|id|code)?\s*[:\-–#]?\s*([A-Za-z0-9][A-Za-z0-9\-\/]{0,16})\b/i);
  if (!m || !m[1]) return '';
  const candidate = m[1].trim();
  if (!/\d/.test(candidate)) return '';
  return candidate;
}

function parseFlexibleDateString_(rawText) {
  let s = String(rawText === null || rawText === undefined ? '' : rawText)
    .replace(/[০-৯]/g, function (ch) { return String(ch.charCodeAt(0) - 0x09E6); })
    .replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i, '')
    .replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/gi, '$1')
    .replace(/['’]\s*(\d{2,4})\b/g, ' $1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;

  const monthMap = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
  };

  const makeValidDate = function (year, month, day) {
    if (year < 1950 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const dt = new Date(year, month - 1, day);
    if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) return null;
    return dt;
  };

  const expandYear = function (yrStr) {
    const n = parseInt(yrStr, 10);
    if (yrStr.length === 2) return n >= 70 ? 1900 + n : 2000 + n;
    return n;
  };

  let m = s.match(/^(\d{4})\s*[./\-]\s*(\d{1,2})\s*[./\-]\s*(\d{1,2})$/);
  if (m) {
    return makeValidDate(parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10));
  }

  m = s.match(/^(\d{1,2})[\s./\-,]+([A-Za-z]{3,9})[\s.,/\-]+(\d{2,4})$/);
  if (m && monthMap[m[2].toLowerCase()]) {
    return makeValidDate(expandYear(m[3]), monthMap[m[2].toLowerCase()], parseInt(m[1], 10));
  }

  m = s.match(/^([A-Za-z]{3,9})[\s./\-]+(\d{1,2})[\s.,/\-]+(\d{2,4})$/);
  if (m && monthMap[m[1].toLowerCase()]) {
    return makeValidDate(expandYear(m[3]), monthMap[m[1].toLowerCase()], parseInt(m[2], 10));
  }

  m = s.match(/^(\d{1,2})\s*[./\-]\s*(\d{1,2})\s*[./\-]\s*(\d{2,4})$/);
  if (m) {
    const p1 = parseInt(m[1], 10);
    const p2 = parseInt(m[2], 10);
    const yr = expandYear(m[3]);
    let day = p1;
    let month = p2;
    if (p1 <= 12 && p2 > 12) {
      month = p1;
      day = p2;
    }
    return makeValidDate(yr, month, day);
  }

  return null;
}

function extractLeadingDateFromString_(rawText) {
  const s = String(rawText === null || rawText === undefined ? '' : rawText)
    .replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  const direct = parseFlexibleDateString_(s);
  if (direct) return formatDisplayDate_(direct);

  const dateCandidates = [
    s.match(/^(\d{4}\s*[./\-]\s*\d{1,2}\s*[./\-]\s*\d{1,2})/),
    s.match(/^([0-9০-৯]{1,2}(?:st|nd|rd|th)?[\s./\-,]+[A-Za-z]{3,9}[\s.,/\-'’]+[0-9০-৯]{2,4})/),
    s.match(/^([A-Za-z]{3,9}[\s./\-]+[0-9০-৯]{1,2}(?:st|nd|rd|th)?[\s.,/\-'’]+[0-9০-৯]{2,4})/),
    s.match(/^([0-9০-৯]{1,2}\s*[./\-]\s*[0-9০-৯]{1,2}\s*[./\-]\s*[0-9০-৯]{2,4})/)
  ];
  for (let i = 0; i < dateCandidates.length; i++) {
    if (dateCandidates[i] && dateCandidates[i][1]) {
      const dt = parseFlexibleDateString_(dateCandidates[i][1]);
      if (dt) return formatDisplayDate_(dt);
    }
  }
  return '';
}

function extractLastDateFromRangeString_(rawText) {
  let s = String(rawText === null || rawText === undefined ? '' : rawText)
    .replace(/[০-৯]/g, function (ch) { return String(ch.charCodeAt(0) - 0x09E6); })
    .replace(/[\u2013\u2014\u2212~]/g, '–')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';

  // Strip leading filler words such as "from", "between", "held on", etc.
  s = s.replace(/^(?:from|between|held\s+on|held|date|dt\.?|duration|period)\s*[:\-–=.]*\s*/i, '').trim();
  if (!s) return '';

  // 1) Shared month/year day-first range: "01 to 15 Jan 2026", "10th–24th May, 2026", "01-15 Jan 26"
  let m = s.match(/^\d{1,2}(?:st|nd|rd|th)?\s*(?:to|till|until|thru|through|and|থেকে|হতে|পর্যন্ত|–|-)\s*(\d{1,2}(?:st|nd|rd|th)?[\s./\-,]+[A-Za-z]{3,9}[\s.,/\-'’]+\d{2,4})\b/i);
  if (m && m[1]) {
    const dt1 = parseFlexibleDateString_(m[1]);
    if (dt1) return formatDisplayDate_(dt1);
  }

  // 2) Shared month/year month-first range: "Jan 01-15, 2026", "May 10 to 24 2026"
  m = s.match(/^([A-Za-z]{3,9})[\s./\-]+\d{1,2}(?:st|nd|rd|th)?\s*(?:to|till|until|thru|through|and|থেকে|হতে|পর্যন্ত|–|-)\s*(\d{1,2})(?:st|nd|rd|th)?[\s.,/\-'’]+(\d{2,4})\b/i);
  if (m && m[1] && m[2] && m[3]) {
    const dt2 = parseFlexibleDateString_(m[2] + ' ' + m[1] + ' ' + m[3]);
    if (dt2) return formatDisplayDate_(dt2);
  }

  // 3) Split on explicit range separators and inspect from the last segment backwards
  const parts = s.split(/\s*(?:\b(?:to|till|until|thru|through|and)\b|থেকে|হতে|পর্যন্ত|–)\s*|\s+-\s+/i);
  if (parts.length >= 2) {
    for (let i = parts.length - 1; i >= 1; i--) {
      const seg = parts[i].replace(/^\s*(?:to|till|until|dt\.?)\s*[:\-–=.]*\s*/i, '').trim();
      if (!seg) continue;
      const segHit = extractLeadingDateFromString_(seg);
      if (segHit) return segHit;
    }
  }

  // 4) Find all valid date tokens anywhere in the range text (handles unspaced "01/01/2026-15/01/2026")
  const tokenRe = /\b(?:\d{4}\s*[./\-]\s*\d{1,2}\s*[./\-]\s*\d{1,2}|\d{1,2}(?:st|nd|rd|th)?[\s./\-,]+[A-Za-z]{3,9}[\s.,/\-'’]+\d{2,4}|[A-Za-z]{3,9}[\s./\-]+\d{1,2}(?:st|nd|rd|th)?[\s.,/\-'’]+\d{2,4}|\d{1,2}\s*[./\-]\s*\d{1,2}\s*[./\-]\s*\d{2,4})\b/gi;
  let lastValid = '';
  let tok;
  while ((tok = tokenRe.exec(s)) !== null) {
    const dt = parseFlexibleDateString_(tok[0]);
    if (dt) lastValid = formatDisplayDate_(dt);
  }
  return lastValid;
}

function normalizePassingOutDateFieldValue_(raw) {
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return formatDisplayDate_(raw);
  }
  const s = sanitizeSheetTextValue_(raw);
  if (!s || isPlaceholderFieldValue_(s, true)) return '';
  const dt = parseFlexibleDateString_(s);
  if (dt) return formatDisplayDate_(dt);
  const rangeEnd = extractLastDateFromRangeString_(s);
  if (rangeEnd) return rangeEnd;
  const parsed = parseSheetDate_(null, s);
  if (parsed) return formatDisplayDate_(parsed);
  return s;
}

function extractPassingOutDateFromText_(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const labelRe = /(?:date\s*of\s*(?:pass?ing[\s\-]*out|passed[\s\-]*out|pass[\s\-]*out|passout|pass?ing)|(?:pass?ing[\s\-]*out|passed[\s\-]*out|pass[\s\-]*out|passout|pass?ing\s*(?:date|dt)|p\.?\/?o\.?(?:\s*(?:date|dt))?|trg\.?\s*(?:end|comp(?:letion)?)|training\s*(?:end|comp(?:letion)?)|course\s*(?:end|comp(?:letion)?)|পাসিং\s*আউট)(?:\s*(?:date|dt|তারিখ|ডেট))?)\s*(?:held\s*on|was\s*on|held|was|on|is|from)?\s*[:\-–=.,]*\s*(?:on\s+|dt\.?\s*[:\-]?\s*)?/gi;
  let match;
  while ((match = labelRe.exec(s)) !== null) {
    const tail = s.slice(match.index + match[0].length, match.index + match[0].length + 55).trim();
    if (!tail) continue;
    const hit = extractLeadingDateFromString_(tail);
    if (hit) return hit;
  }
  return '';
}

function extractDurationEndDateFromText_(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';

  // 1) Explicit duration / period label followed by a date range
  const durLabelRe = /(?:(?:trg\.?|training|course|batch|basic|induction|cts|dts)\s*(?:duration|period)|time\s*period|date\s*(?:range|period)|(?:duration|period)(?:\s*of\s*(?:trg\.?|training|course|batch))?|সময়কাল|সময়কাল|মেয়াদ|মেয়াদ)\s*(?:is|was|held|from)?\s*[:\-–=.,]*\s*/gi;
  let match;
  while ((match = durLabelRe.exec(s)) !== null) {
    const tail = s.slice(match.index + match[0].length, match.index + match[0].length + 80).trim();
    if (!tail) continue;
    const endHit = extractLastDateFromRangeString_(tail);
    if (endHit) return endHit;
  }

  // 2) Fallback inline date range phrase like "from 01 Jan 2026 to 15 Jan 2026"
  const fromToRe = /\bfrom\s+([^\n;,|]{4,35}?\s*(?:\b(?:to|till|until|thru|through)\b|থেকে|পর্যন্ত|[\u2013\u2014~]|\s-\s)\s*[^\n;,|]{4,35})/gi;
  while ((match = fromToRe.exec(s)) !== null) {
    const hit = extractLastDateFromRangeString_(match[1]);
    if (hit) return hit;
  }
  return '';
}

function extractPassingOutDateFromTopGrid_(topVals, headerRowIdx, tabLabel) {
  const bannerRows = Math.min(Math.max(headerRowIdx, 0), Array.isArray(topVals) ? topVals.length : 0);
  const labelOnlyRe = /^(?:date\s*of\s*(?:pass?ing[\s\-]*out|passed[\s\-]*out|pass[\s\-]*out|passout|pass?ing)|(?:pass?ing[\s\-]*out|passed[\s\-]*out|pass[\s\-]*out|passout|pass?ing\s*(?:date|dt)|p\.?\/?o\.?(?:\s*(?:date|dt))?|trg\.?\s*(?:end|comp(?:letion)?)|training\s*(?:end|comp(?:letion)?)|course\s*(?:end|comp(?:letion)?)|পাসিং\s*আউট)(?:\s*(?:date|dt|তারিখ|ডেট))?)\s*[:\-–=.]*$/i;

  for (let r = 0; r < bannerRows; r++) {
    const row = topVals[r];
    if (!Array.isArray(row)) continue;

    for (let c = 0; c < row.length; c++) {
      const cellTxt = String(row[c] || '').replace(/\s+/g, ' ').trim();
      if (!cellTxt) continue;

      const inlineHit = extractPassingOutDateFromText_(cellTxt);
      if (inlineHit) return inlineHit;

      if (labelOnlyRe.test(cellTxt)) {
        for (let nc = c + 1; nc < row.length; nc++) {
          const adj = String(row[nc] || '').replace(/\s+/g, ' ').trim();
          if (!adj || /^[:\-–=|.]+$/.test(adj)) continue;
          const adjHit = extractLeadingDateFromString_(adj);
          if (adjHit) return adjHit;
          break;
        }
        if (r + 1 < bannerRows && Array.isArray(topVals[r + 1]) && c < topVals[r + 1].length) {
          const below = String(topVals[r + 1][c] || '').replace(/\s+/g, ' ').trim();
          if (below) {
            const belowHit = extractLeadingDateFromString_(below);
            if (belowHit) return belowHit;
          }
        }
      }
    }

    const rowJoined = row.join(' ');
    const rowHit = extractPassingOutDateFromText_(rowJoined);
    if (rowHit) return rowHit;
  }

  return extractPassingOutDateFromText_(tabLabel);
}

function extractDurationEndDateFromTopGrid_(topVals, headerRowIdx, tabLabel) {
  const bannerRows = Math.min(Math.max(headerRowIdx, 0), Array.isArray(topVals) ? topVals.length : 0);
  const durLabelOnlyRe = /^(?:(?:trg\.?|training|course|batch|basic|induction|cts|dts)\s*(?:duration|period)|time\s*period|date\s*(?:range|period)|(?:duration|period)(?:\s*of\s*(?:trg\.?|training|course|batch))?|সময়কাল|সময়কাল|মেয়াদ|মেয়াদ)\s*[:\-–=.]*$/i;

  for (let r = 0; r < bannerRows; r++) {
    const row = topVals[r];
    if (!Array.isArray(row)) continue;

    for (let c = 0; c < row.length; c++) {
      const cellTxt = String(row[c] || '').replace(/\s+/g, ' ').trim();
      if (!cellTxt) continue;

      const inlineHit = extractDurationEndDateFromText_(cellTxt);
      if (inlineHit) return inlineHit;

      if (durLabelOnlyRe.test(cellTxt)) {
        for (let nc = c + 1; nc < row.length; nc++) {
          const adj = String(row[nc] || '').replace(/\s+/g, ' ').trim();
          if (!adj || /^[:\-–=|.]+$/.test(adj)) continue;
          const adjHit = extractLastDateFromRangeString_(adj);
          if (adjHit) return adjHit;
          break;
        }
        if (r + 1 < bannerRows && Array.isArray(topVals[r + 1]) && c < topVals[r + 1].length) {
          const below = String(topVals[r + 1][c] || '').replace(/\s+/g, ' ').trim();
          if (below) {
            const belowHit = extractLastDateFromRangeString_(below);
            if (belowHit) return belowHit;
          }
        }
      }
    }

    const rowJoined = row.join(' ');
    const rowHit = extractDurationEndDateFromText_(rowJoined);
    if (rowHit) return rowHit;
  }

  return extractDurationEndDateFromText_(tabLabel);
}

function extractEmailAddress_(rawFrom) {
  const s = String(rawFrom || '').trim();
  const angleMatch = s.match(/<([^>]+)>/);
  const email = (angleMatch ? angleMatch[1] : s).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
}

function getScriptOwnerEmailSafe_() {
  try {
    return String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
  } catch (_) {
    return '';
  }
}

function parseEmailList_(raw) {
  const parts = String(raw || '').split(/[,;\s]+/);
  const seen = {};
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i].trim().toLowerCase();
    if (!e || seen[e]) continue;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
      seen[e] = true;
      out.push(e);
    }
  }
  return out;
}

function getEmailSyncProps_() {
  const props = PropertiesService.getScriptProperties();
  const allowedSenders = parseEmailList_(props.getProperty(EMAIL_SYNC_PROP_SENDERS_) || '');
  const subjectKeyword = String(props.getProperty(EMAIL_SYNC_PROP_KEYWORD_) || '').trim().slice(0, 80);
  const rawHours = Number(props.getProperty(EMAIL_SYNC_PROP_HOURS_) || 0);
  const scheduleHours = EMAIL_SYNC_ALLOWED_HOURS_.indexOf(rawHours) !== -1 ? rawHours : 0;
  let lastRun = null;
  try {
    const rawLast = props.getProperty(EMAIL_SYNC_PROP_LAST_RUN_) || '';
    if (rawLast) lastRun = JSON.parse(rawLast);
  } catch (_) {
    lastRun = null;
  }
  return {
    allowedSenders: allowedSenders,
    subjectKeyword: subjectKeyword,
    scheduleHours: scheduleHours,
    lastRun: lastRun
  };
}

function getEmailSyncPublicStatus_() {
  try {
    const cfg = getEmailSyncProps_();
    return {
      scheduleEnabled: cfg.scheduleHours > 0,
      scheduleHours: cfg.scheduleHours,
      sendersConfigured: cfg.allowedSenders.length > 0,
      lastRunAt: (cfg.lastRun && cfg.lastRun.ranAt) ? String(cfg.lastRun.ranAt) : ''
    };
  } catch (_) {
    return {
      scheduleEnabled: false,
      scheduleHours: 0,
      sendersConfigured: false,
      lastRunAt: ''
    };
  }
}

function getEmailSyncConfigResponse_() {
  const cfg = getEmailSyncProps_();
  let triggerCount = 0;
  try {
    const triggers = ScriptApp.getProjectTriggers();
    for (let i = 0; i < triggers.length; i++) {
      if (triggers[i].getHandlerFunction() === EMAIL_SYNC_TRIGGER_FN_) triggerCount++;
    }
  } catch (_) {}
  return {
    ok: true,
    ownerEmail: getScriptOwnerEmailSafe_(),
    allowedSenders: cfg.allowedSenders,
    subjectKeyword: cfg.subjectKeyword,
    labelName: EMAIL_SYNC_LABEL_PENDING_,
    processedLabelName: EMAIL_SYNC_LABEL_DONE_,
    scheduleHours: cfg.scheduleHours,
    scheduleEnabled: cfg.scheduleHours > 0 && triggerCount > 0,
    activeTriggerCount: triggerCount,
    lastRun: cfg.lastRun
  };
}

function syncEmailTrigger_(hours) {
  const triggers = ScriptApp.getProjectTriggers();
  for (let i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === EMAIL_SYNC_TRIGGER_FN_) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  if (hours > 0) {
    const builder = ScriptApp.newTrigger(EMAIL_SYNC_TRIGGER_FN_).timeBased();
    if (hours === 24) {
      builder.everyDays(1).atHour(7).create();
    } else {
      builder.everyHours(hours).create();
    }
  }
}

function saveEmailSyncConfig_(payload) {
  const rawSenders = payload && payload.allowedSenders !== undefined ? payload.allowedSenders : '';
  const senderList = Array.isArray(rawSenders) ? parseEmailList_(rawSenders.join(',')) : parseEmailList_(rawSenders);
  const rawKeyword = String((payload && payload.subjectKeyword) || '')
    .replace(/[\r\n"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const rawHours = Number((payload && payload.scheduleHours) || 0);
  const scheduleHours = EMAIL_SYNC_ALLOWED_HOURS_.indexOf(rawHours) !== -1 ? rawHours : 0;

  const props = PropertiesService.getScriptProperties();
  props.setProperty(EMAIL_SYNC_PROP_SENDERS_, senderList.join(','));
  props.setProperty(EMAIL_SYNC_PROP_KEYWORD_, rawKeyword);
  props.setProperty(EMAIL_SYNC_PROP_HOURS_, String(scheduleHours));

  let triggerError = '';
  try {
    syncEmailTrigger_(scheduleHours);
  } catch (err) {
    triggerError = String((err && err.message) || err);
  }

  const res = getEmailSyncConfigResponse_();
  if (triggerError) {
    res.triggerWarning = 'Settings saved, but automatic timer could not be updated: ' + triggerError;
  }
  return res;
}

function getProcessedEmailIds_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(EMAIL_SYNC_PROP_PROCESSED_) || '[]';
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

function saveProcessedEmailIds_(ids) {
  const trimmed = ids.length > 100 ? ids.slice(ids.length - 100) : ids;
  try {
    PropertiesService.getScriptProperties().setProperty(EMAIL_SYNC_PROP_PROCESSED_, JSON.stringify(trimmed));
  } catch (_) {}
}

function getResyncDoneEmailIds_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(EMAIL_SYNC_PROP_RESYNC_DONE_) || '[]';
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

function saveResyncDoneEmailIds_(ids) {
  const trimmed = ids.length > 100 ? ids.slice(ids.length - 100) : ids;
  try {
    PropertiesService.getScriptProperties().setProperty(EMAIL_SYNC_PROP_RESYNC_DONE_, JSON.stringify(trimmed));
  } catch (_) {}
}

function clearResyncDoneEmailIds_() {
  try {
    PropertiesService.getScriptProperties().deleteProperty(EMAIL_SYNC_PROP_RESYNC_DONE_);
  } catch (_) {}
}

function getOrCreateGmailLabel_(labelName) {
  let label = GmailApp.getUserLabelByName(labelName);
  if (!label) {
    label = GmailApp.createLabel(labelName);
  }
  return label;
}

function convertSpreadsheetAttachmentToTabs_(attachment) {
  const rawName = String((attachment && attachment.getName && attachment.getName()) || 'attachment.xlsx').trim();
  if (!EMAIL_SYNC_ALLOWED_EXT_RE_.test(rawName)) {
    return { ok: false, skipped: true, reason: 'Unsupported file type: ' + rawName };
  }
  const bytes = attachment.getSize ? attachment.getSize() : 0;
  if (bytes > EMAIL_SYNC_MAX_ATTACHMENT_BYTES_) {
    const mb = (bytes / (1024 * 1024)).toFixed(1);
    return { ok: false, skipped: true, reason: 'Attachment larger than 25 MB (' + mb + ' MB): ' + rawName };
  }

  // Fast direct parse for CSV attachments (no temporary Drive file needed)
  if (/\.csv$/i.test(rawName)) {
    try {
      const csvText = attachment.getDataAsString('UTF-8');
      const parsed = Utilities.parseCsv(csvText);
      const norm = normalizeUploadedSheets_({
        uploadedSheets: [{ name: rawName.replace(/\.csv$/i, '') || 'Sheet1', rows: parsed }]
      });
      if (!norm) {
        return { ok: false, skipped: false, reason: 'No usable rows found in CSV: ' + rawName };
      }
      return { ok: true, fileName: rawName, sheets: norm };
    } catch (csvErr) {
      return { ok: false, skipped: false, reason: 'Could not read CSV "' + rawName + '": ' + String((csvErr && csvErr.message) || csvErr) };
    }
  }

  if (typeof Drive === 'undefined' || !Drive.Files || typeof Drive.Files.create !== 'function') {
    return {
      ok: false,
      skipped: false,
      reason: 'Google Drive v3 Advanced Service is not enabled in Apps Script.'
    };
  }

  let tempFileId = '';
  try {
    const safeTempName = ('TMP_G4S_SYNC_' + Date.now() + '_' + rawName).slice(0, 120);
    const blob = attachment.copyBlob();
    const created = Drive.Files.create(
      { name: safeTempName, mimeType: 'application/vnd.google-apps.spreadsheet' },
      blob,
      { fields: 'id,name' }
    );
    tempFileId = created && created.id ? String(created.id) : '';
    if (!tempFileId) {
      return { ok: false, skipped: false, reason: 'Could not convert "' + rawName + '" to a temporary spreadsheet.' };
    }

    const tempSs = SpreadsheetApp.openById(tempFileId);
    const rawTabs = [];
    const shList = tempSs.getSheets();
    const tabLimit = Math.min(shList.length, 100);
    for (let s = 0; s < tabLimit; s++) {
      const sh = shList[s];
      const lr = Math.min(sh.getLastRow(), 5000);
      const lc = Math.min(sh.getLastColumn(), 80);
      if (lr < 1 || lc < 2) continue;
      const rng = sh.getRange(1, 1, lr, lc);
      const grid = rng.getDisplayValues();
      try {
        const mergedRanges = rng.getMergedRanges();
        for (let m = 0; m < mergedRanges.length; m++) {
          const mr = mergedRanges[m];
          const numRows = mr.getNumRows();
          const numCols = mr.getNumColumns();
          if (numRows > 1 && numCols === 1) {
            const r0 = mr.getRow() - 1;
            const c0 = mr.getColumn() - 1;
            if (r0 >= 0 && r0 < grid.length && c0 >= 0 && c0 < lc) {
              const topVal = grid[r0][c0];
              if (String(topVal || '').trim() !== '') {
                const rEnd = Math.min(r0 + numRows, grid.length);
                for (let rr = r0 + 1; rr < rEnd; rr++) {
                  if (!String(grid[rr][c0] || '').trim()) {
                    grid[rr][c0] = topVal;
                  }
                }
              }
            }
          }
        }
      } catch (_) {}
      rawTabs.push({
        name: sh.getName(),
        rows: grid
      });
    }
    const norm = normalizeUploadedSheets_({ uploadedSheets: rawTabs });
    if (!norm) {
      return { ok: false, skipped: false, reason: 'No usable rows found in "' + rawName + '".' };
    }
    return { ok: true, fileName: rawName, sheets: norm, totalTabsInWorkbook: shList.length };
  } catch (convErr) {
    const rawMsg = String((convErr && convErr.message) || convErr);
    const friendly = /encrypt|password|convert|invalid|corrupt/i.test(rawMsg)
      ? 'Could not open "' + rawName + '" (it may be password-protected or corrupted). Unlock it and forward again.'
      : 'Could not convert "' + rawName + '": ' + rawMsg;
    return { ok: false, skipped: false, reason: friendly };
  } finally {
    if (tempFileId) {
      try {
        Drive.Files.remove(tempFileId);
      } catch (_) {
        try { DriveApp.getFileById(tempFileId).setTrashed(true); } catch (__) {}
      }
    }
  }
}

function inspectTabsForCumillaAndBank_(tabs) {
  const newClockAliases = ['new clock', 'new clock no', 'new clock number', 'new clk', 'new clk no', 'rehire clock', 'rehire clock no'];
  const clockAliases = newClockAliases.concat([
    'clock', 'clock no', 'clock number', 'clockno', 'clock #', 'clk', 'clk no',
    'employee clock', 'emp code', 'emp id', 'emp no', 'employee code',
    'employee id', 'employee no', 'staff id', 'guard id', 'id no', 'service no', 'badge no'
  ]);
  const bankHeaderRe = /\b(bank\s*name|bank\s*a\/c|bank\s*ac|bank\s*account|a\/c\s*(?:no|number|#)|acc(?:ount)?\s*(?:no|number|#)|account\s*number|dbbl\s*a\/c|salary\s*a\/c|bkash|nagad|rocket|mfs)\b/;

  const zoneCounts = {};
  const zoneHeadersSet = {};
  const headerSamples = [];
  const headerSamplesSet = {};
  const tabNameSamples = [];
  const stats = {
    tabsWithClock: 0,
    hasPostingZoneCol: false,
    hasNewClockCol: false,
    cumillaRows: 0,
    nonCumillaRows: 0,
    hasBankColumns: false,
    hasBankBanner: false,
    totalDataRows: 0,
    detectedZoneHeaders: [],
    zoneValuesSample: []
  };

  for (let s = 0; s < tabs.length; s++) {
    const tab = tabs[s];
    const tName = String(tab.name || '').trim();
    if (tName && (tabNameSamples.length < 15 || isCumillaPostingZoneValue_(tName))) {
      tabNameSamples.push(tName);
    }
    const grid = tab.rows || [];
    if (grid.length < 2) continue;

    if (inferBankNameFromText_(tab.name)) stats.hasBankBanner = true;
    const bannerLimit = Math.min(12, grid.length);
    for (let r = 0; r < bannerLimit && !stats.hasBankBanner; r++) {
      for (let c = 0; c < grid[r].length; c++) {
        if (/bank\s*name/i.test(String(grid[r][c] || '')) && inferBankNameFromText_(grid[r][c] + ' ' + (grid[r][c + 1] || ''))) {
          stats.hasBankBanner = true;
          break;
        }
      }
    }

    const clkMatch = findGuardClockColumnInGrid_(grid, true, 35);
    const headerRowIdx = clkMatch.headerRowIdx;
    const clockCol = clkMatch.clockCol;
    if (headerRowIdx === -1 || clockCol === -1) continue;
    if (clkMatch.isNewClock) stats.hasNewClockCol = true;
    stats.tabsWithClock++;

    const headerRow = buildMergedHeaderRow_(grid, headerRowIdx, clockCol);
    const zoneCol = findPostingZoneColIndex_(headerRow);
    if (zoneCol >= 0) {
      stats.hasPostingZoneCol = true;
      const zh = String(headerRow[zoneCol] || '').trim();
      if (zh) zoneHeadersSet[zh] = true;
    } else if (headerSamples.length < 40) {
      for (let c = 0; c < headerRow.length && headerSamples.length < 40; c++) {
        const rawH = String(headerRow[c] || '').replace(/\s+/g, ' ').trim();
        if (rawH && !headerSamplesSet[rawH]) {
          headerSamplesSet[rawH] = true;
          headerSamples.push(rawH);
        }
      }
    }
    for (let c = 0; c < headerRow.length; c++) {
      const hk = normalizeHeaderKey_(headerRow[c]).replace(/\.$/, '').trim();
      if (bankHeaderRe.test(hk)) stats.hasBankColumns = true;
    }

    const tabIsCumilla = isCumillaPostingZoneValue_(tab.name);
    let lastZoneVal = '';
    for (let r = headerRowIdx + 1; r < grid.length; r++) {
      const row = grid[r];
      const clk = normalizeClockInput_(row[clockCol]);
      if (!clk) continue;
      if (/^(total|grand\s*total|sub\s*total|sl|clock|clock\s*no|clock\s*number)$/i.test(clk)) {
        lastZoneVal = '';
        continue;
      }
      stats.totalDataRows++;
      if (zoneCol >= 0) {
        const zVal = String(row[zoneCol] || '').replace(/\s+/g, ' ').trim();
        if (zVal) lastZoneVal = zVal;
        const effectiveZone = zVal || lastZoneVal;
        const zKey = effectiveZone || '(blank)';
        zoneCounts[zKey] = (zoneCounts[zKey] || 0) + 1;
        if (isCumillaPostingZoneValue_(effectiveZone)) stats.cumillaRows++;
        else if (zVal) stats.nonCumillaRows++;
      } else if (tabIsCumilla) {
        stats.cumillaRows++;
      }
    }
  }
  stats.detectedZoneHeaders = Object.keys(zoneHeadersSet).slice(0, 5);
  stats.zoneValuesSample = Object.keys(zoneCounts)
    .sort(function (a, b) { return zoneCounts[b] - zoneCounts[a]; })
    .slice(0, 15)
    .map(function (k) { return k + ' (' + zoneCounts[k] + ')'; });
  if (!stats.hasPostingZoneCol) {
    stats.sampleHeaders = headerSamples;
    stats.tabNamesSample = tabNameSamples.slice(0, 25);
  }
  return stats;
}

function classifyEmailAttachment_(subject, fileName, tabs) {
  const subj = String(subject || '').toLowerCase();
  const fname = String(fileName || '').toLowerCase();
  const info = inspectTabsForCumillaAndBank_(tabs);

  // Explicit subject keywords always win if unambiguous
  const isWageSummary = /\b(wage\s*sum|wage\s*summary)\b/.test(subj) || /\b(wage\s*sum|wage\s*summary)\b/.test(fname);
  const isRehire = /\brehire\b/.test(subj) || /\brehire\b/.test(fname);
  const subjForcesType1 = /\b(type\s*1|all\s*branch|all\s*zone|new\s*guard|new\s*guards|master\s*data|posting\s*state|cts|dts)\b/.test(subj);
  const subjForcesType2 = /\b(type\s*2|bank|bank\s*account|a\/c|account|dbbl|wage\s*sum|wage\s*summary|recruitment\s*bill)\b/.test(subj);

  if (isWageSummary) {
    return { type: 'type2_bank_and_guards', reason: 'Wage Summary (always Cumilla Branch: adds missing guards, fills missing details & Bank A/C)', info: info };
  }
  if (isRehire) {
    if (info.hasPostingZoneCol && info.nonCumillaRows > 0) {
      return { type: 'type1_guards_cumilla', reason: 'Rehire (multi-branch Posting Zone: New Clock accepted, Cumilla/Comilla only)', info: info };
    }
    return { type: 'type2_bank_and_guards', reason: 'Rehire Nominal Roll (New Clock accepted, Old Clock saved, all guard details & Bank A/C if present)', info: info };
  }
  if (subjForcesType1 && !subjForcesType2) {
    return { type: 'type1_guards_cumilla', reason: 'Subject matched Type 1 (New Guards)', info: info };
  }
  if (subjForcesType2 && info.nonCumillaRows === 0) {
    return { type: 'type2_bank_and_guards', reason: 'Subject matched Type 2 (Cumilla Bank Sheet)', info: info };
  }

  // Automatic content check: if Posting Zone lists ANY non-Cumilla branch -> ALWAYS Type 1 (strictly filter Cumilla/Comilla!)
  if (info.hasPostingZoneCol && info.nonCumillaRows > 0) {
    return {
      type: 'type1_guards_cumilla',
      reason: 'Detected multi-branch Posting Zone (' + info.cumillaRows + ' Cumilla, ' + info.nonCumillaRows + ' other branches)',
      info: info
    };
  }

  // If no multi-branch rows and sheet has bank columns/hints (or bank filename) -> Type 2
  if (info.hasBankColumns || info.hasBankBanner || /\b(bank|wage|dbbl|account|a\/c|bill)\b/.test(fname)) {
    return {
      type: 'type2_bank_and_guards',
      reason: 'Detected Cumilla-only sheet with bank account info',
      info: info
    };
  }

  // Safe default: treat as Type 1 with strict Cumilla/Comilla Posting Zone filter ON
  return {
    type: 'type1_guards_cumilla',
    reason: 'Default safe mode (Posting Zone = Cumilla/Comilla filter ON)',
    info: info
  };
}

function sendEmailSyncReport_(report) {
  const toEmail = getScriptOwnerEmailSafe_();
  if (!toEmail || getSafeRemainingMailQuota_() <= 1) return false;
  const lines = [
    'G4S Cumilla Branch — Email Attachment Sync Report',
    'Time: ' + report.ranAt,
    'Trigger: ' + report.triggeredBy,
    'Emails checked: ' + report.messagesChecked,
    'Attachments processed: ' + report.attachmentsProcessed,
    ''
  ];
  for (let i = 0; i < report.items.length; i++) {
    const it = report.items[i];
    lines.push('- ' + it.fileName + ' [' + it.classification + '] (From: ' + it.from + ')');
    lines.push('  Subject: ' + it.subject);
    if (it.error) {
      lines.push('  Note/Error: ' + it.error);
    } else if (it.summaryText) {
      lines.push('  Result: ' + it.summaryText);
    }
  }
  if (report.errors.length > 0) {
    lines.push('');
    lines.push('Warnings / Errors:');
    for (let e = 0; e < report.errors.length; e++) lines.push('- ' + report.errors[e]);
  }
  try {
    MailApp.sendEmail({
      to: toEmail,
      subject: '[G4S Sync] ' + report.attachmentsProcessed + ' attachment(s) processed',
      body: lines.join('\n')
    });
    return true;
  } catch (_) {
    return false;
  }
}

function processEmailGuardsSync_(options) {
  const previewOnly = Boolean(options && options.previewOnly);
  const reprocess = Boolean(options && options.reprocess);
  const triggeredBy = (options && options.triggeredBy) === 'schedule' ? 'schedule' : 'manual';
  const nowStr = Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm:ss a');

  const cfg = getEmailSyncProps_();
  const ownerEmail = getScriptOwnerEmailSafe_();
  const allowedSet = {};
  if (ownerEmail) allowedSet[ownerEmail] = true;
  for (let i = 0; i < cfg.allowedSenders.length; i++) {
    allowedSet[cfg.allowedSenders[i]] = true;
  }

  // Scope Gmail search narrowly to emails with attachments not yet marked synced
  // (file extension allowlist .xlsx/.xls/.csv/.ods is enforced strictly in code below)
  const searchParts = [
    'has:attachment',
    '-in:trash',
    '-in:spam'
  ];
  if (!reprocess) {
    searchParts.push('-label:' + EMAIL_SYNC_LABEL_DONE_);
  }
  if (cfg.subjectKeyword) {
    searchParts.push('(label:' + EMAIL_SYNC_LABEL_PENDING_ + ' OR subject:"' + cfg.subjectKeyword + '")');
  } else {
    const scopeTerms = [
      'label:' + EMAIL_SYNC_LABEL_PENDING_,
      'subject:G4S',
      'subject:GUARD',
      'subject:GUARDS',
      'subject:BANK',
      'subject:"BANK ACCOUNT"',
      'subject:CUMILLA',
      'subject:COMILLA',
      'subject:"POSTING STATE"',
      'subject:"WAGE SUMMARY"',
      'subject:"WAGE SUM"',
      'subject:CTS',
      'subject:DTS',
      'subject:REHIRE',
      'subject:"RECRUITMENT BILL"'
    ];
    for (let i = 0; i < cfg.allowedSenders.length; i++) {
      scopeTerms.push('from:' + cfg.allowedSenders[i]);
    }
    searchParts.push('(' + scopeTerms.join(' OR ') + ')');
  }
  const query = searchParts.join(' ');

  const report = {
    ok: true,
    previewOnly: previewOnly,
    reprocess: reprocess,
    triggeredBy: triggeredBy,
    ranAt: nowStr,
    query: query,
    labelName: EMAIL_SYNC_LABEL_PENDING_,
    processedLabelName: EMAIL_SYNC_LABEL_DONE_,
    approvedSendersCount: cfg.allowedSenders.length,
    messagesChecked: 0,
    skippedUnauthorizedSenders: 0,
    skippedAlreadyProcessed: 0,
    attachmentsProcessed: 0,
    items: [],
    errors: [],
    emailReportSent: false,
    hint: ''
  };

  if (typeof GmailApp === 'undefined') {
    report.ok = false;
    report.message = 'GmailApp is not available in this script.';
    return report;
  }

  const threadLimit = (options && Number(options.maxThreads) > 0) ? Math.min(Number(options.maxThreads), 20) : 20;
  let threads = [];
  try {
    threads = GmailApp.search(query, 0, threadLimit);
  } catch (searchErr) {
    report.ok = false;
    report.message = 'Gmail search failed: ' + String((searchErr && searchErr.message) || searchErr);
    return report;
  }

  const processedIds = getProcessedEmailIds_();
  const processedSet = {};
  for (let p = 0; p < processedIds.length; p++) processedSet[processedIds[p]] = true;

  let resyncDoneIds = reprocess ? getResyncDoneEmailIds_() : [];
  const resyncDoneSet = {};
  if (reprocess && resyncDoneIds.length > 0) {
    for (let rdi = 0; rdi < resyncDoneIds.length; rdi++) resyncDoneSet[resyncDoneIds[rdi]] = true;
    let hasUnresynced = false;
    for (let t = 0; t < threads.length && !hasUnresynced; t++) {
      const tMsgs = threads[t].getMessages();
      for (let m = 0; m < tMsgs.length; m++) {
        const mid = String(tMsgs[m].getId() || '');
        if (mid && !resyncDoneSet[mid]) {
          hasUnresynced = true;
          break;
        }
      }
    }
    if (!hasUnresynced) {
      resyncDoneIds = [];
      Object.keys(resyncDoneSet).forEach(function (k) { delete resyncDoneSet[k]; });
      clearResyncDoneEmailIds_();
    }
  }

  let doneLabel = null;
  const newlyProcessedIds = [];
  const newlyResyncedIds = [];
  const startedAtMs = Date.now();
  const softBudgetMs = triggeredBy === 'schedule' ? 240000 : 40000;
  let stoppedEarlyForTimeBudget = false;

  for (let t = 0; t < threads.length; t++) {
    if (report.attachmentsProcessed >= 1 && (Date.now() - startedAtMs) >= softBudgetMs) {
      stoppedEarlyForTimeBudget = true;
      break;
    }
    const thread = threads[t];
    const messages = thread.getMessages();
    let threadHadHandledMessage = false;

    for (let m = 0; m < messages.length; m++) {
      if (report.attachmentsProcessed >= 1 && (Date.now() - startedAtMs) >= softBudgetMs) {
        stoppedEarlyForTimeBudget = true;
        break;
      }
      const msg = messages[m];
      const msgId = String(msg.getId() || '');
      if (!msgId) continue;
      if ((!reprocess && processedSet[msgId]) || (reprocess && resyncDoneSet[msgId])) {
        report.skippedAlreadyProcessed++;
        continue;
      }

      const senderEmail = extractEmailAddress_(msg.getFrom());
      if (!senderEmail || !allowedSet[senderEmail]) {
        report.skippedUnauthorizedSenders++;
        continue;
      }

      const atts = msg.getAttachments({ includeInlineImages: false, includeAttachments: true }) || [];
      const spreadsheetAtts = [];
      for (let a = 0; a < atts.length; a++) {
        const nm = String(atts[a].getName() || '');
        if (EMAIL_SYNC_ALLOWED_EXT_RE_.test(nm)) {
          spreadsheetAtts.push(atts[a]);
        }
      }
      if (spreadsheetAtts.length === 0) continue;

      report.messagesChecked++;
      const subject = sanitizeSheetTextValue_(msg.getSubject() || '(No Subject)');
      let bodyText = '';
      try {
        bodyText = String(msg.getPlainBody() || '').slice(0, 2000);
      } catch (_) {}
      const msgDateStr = Utilities.formatDate(msg.getDate(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy hh:mm a');
      let msgSucceeded = false;

      for (let a = 0; a < spreadsheetAtts.length; a++) {
        const conv = convertSpreadsheetAttachmentToTabs_(spreadsheetAtts[a]);
        if (!conv.ok) {
          report.errors.push(conv.reason);
          report.items.push({
            messageId: msgId,
            date: msgDateStr,
            from: senderEmail,
            subject: subject,
            fileName: String(spreadsheetAtts[a].getName() || 'attachment'),
            classification: 'skipped',
            error: conv.reason,
            summaryText: ''
          });
          continue;
        }

        const cls = classifyEmailAttachment_(subject, conv.fileName, conv.sheets);
        const item = {
          messageId: msgId,
          date: msgDateStr,
          from: senderEmail,
          subject: subject,
          fileName: conv.fileName,
          classification: cls.type,
          reason: cls.reason,
          tabsCount: conv.sheets.length,
          detectedStats: cls.info,
          error: '',
          summaryText: ''
        };

        const isWageSummaryFile = /\b(wage\s*sum|wage\s*summary)\b/i.test(subject + ' ' + conv.fileName);
        const isRehireFile = /\brehire\b/i.test(subject + ' ' + conv.fileName);

        if (previewOnly) {
          if (cls.type === 'type1_guards_cumilla') {
            item.summaryText = (isRehireFile ? '[Rehire · New Clock] ' : '') + 'Would import Cumilla/Comilla rows only (' + cls.info.cumillaRows + ' Cumilla, ' + cls.info.nonCumillaRows + ' skipped non-Cumilla).';
          } else {
            item.summaryText = isWageSummaryFile
              ? 'Would add missing guards, fill details, update Bank A/C & mark Employment Status (Active / Active New / Inactive Resigned-Missing).'
              : (isRehireFile
                ? 'Would import Rehire guard(s) under New Clock, save Old Clock & pull available details (' + cls.info.totalDataRows + ' rows scanned).'
                : 'Would add missing guards, fill details & update Bank A/C (' + cls.info.totalDataRows + ' rows scanned).');
          }
          report.attachmentsProcessed++;
          report.items.push(item);
          continue;
        }

        try {
          if (cls.type === 'type1_guards_cumilla') {
            const gmRes = buildGuardsMasterTab_({
              uploadedSheets: conv.sheets,
              uploadedFileName: conv.fileName,
              uploadedSubject: subject,
              uploadedBodyText: bodyText,
              cumillaOnly: true,
              preferNewClock: isRehireFile,
              skipSaveSourceId: true
            });
            const ext = (gmRes && gmRes.summary && gmRes.summary.extraSheet) || {};
            if (ext.error) {
              item.error = ext.error;
              report.errors.push(conv.fileName + ': ' + ext.error);
            } else {
              const poList = Array.isArray(ext.passingOutDatesFound) ? ext.passingOutDatesFound : [];
              item.result = {
                totalGuards: gmRes.summary ? gmRes.summary.totalGuards : 0,
                matchedGuards: ext.matchedGuards || 0,
                newGuardsAdded: ext.newGuardsAdded || 0,
                skippedNonCumillaRows: ext.skippedNonCumillaRows || 0,
                skippedTabsNoZone: ext.skippedTabsNoZone || [],
                fieldsPopulated: ext.fieldsPopulated || 0,
                passingOutDatesFound: poList
              };
              if (poList.length === 0 && Array.isArray(ext.topBannerSamples) && ext.topBannerSamples.length > 0) {
                item.result.topBannerSamples = ext.topBannerSamples;
              }
              item.summaryText =
                'Type 1 done: ' + item.result.newGuardsAdded + ' new Cumilla guards, ' +
                item.result.matchedGuards + ' matched, ' +
                item.result.skippedNonCumillaRows + ' non-Cumilla skipped, ' +
                item.result.fieldsPopulated + ' details filled' +
                (poList.length > 0 ? (' (Passing Out: ' + poList.join(', ') + ').') : '.');
              msgSucceeded = true;
            }
          } else {
            const shouldSyncWagesTab = isWageSummaryFile || /\b(wage|wages|salary|payroll)\b|বেতন|মজুরি/i.test(subject + ' ' + conv.fileName);
            const bkRes = extractBankAccountsFromSheet_({
              uploadedSheets: conv.sheets,
              uploadedFileName: conv.fileName,
              uploadedSubject: subject,
              uploadedBodyText: bodyText,
              addMissingGuards: true,
              cumillaOnly: false,
              preferNewClock: isRehireFile,
              overwriteExisting: false,
              markWageSummaryStatus: isWageSummaryFile,
              _skipSplitSync: shouldSyncWagesTab
            });
            if (!bkRes || bkRes.ok === false) {
              item.error = (bkRes && bkRes.message) || 'Bank & missing guards sync failed.';
              report.errors.push(conv.fileName + ': ' + item.error);
            } else {
              const st = bkRes.employmentStatusSummary || null;
              const poList2 = (bkRes.missingGuardsSync && Array.isArray(bkRes.missingGuardsSync.passingOutDatesFound))
                ? bkRes.missingGuardsSync.passingOutDatesFound
                : [];
              item.result = {
                newGuardsAdded: bkRes.newGuardsAdded || 0,
                detailsFilledOnExisting: (bkRes.missingGuardsSync && bkRes.missingGuardsSync.fieldsPopulated) || 0,
                updatedAccountCount: bkRes.updatedAccountCount || 0,
                updatedBankNameCount: bkRes.updatedBankNameCount || 0,
                totalWithAccountNow: bkRes.totalWithAccountNow || 0,
                stillMissingAccount: bkRes.stillMissingAccount || 0,
                passingOutDatesFound: poList2,
                employmentStatusSummary: st
              };
              if (poList2.length === 0 && bkRes.missingGuardsSync && Array.isArray(bkRes.missingGuardsSync.topBannerSamples) && bkRes.missingGuardsSync.topBannerSamples.length > 0) {
                item.result.topBannerSamples = bkRes.missingGuardsSync.topBannerSamples;
              }
              const statusText = (st && st.applied)
                ? ' | Status: ' + st.activeInWage + ' Active, ' + st.activeNewerClock + ' Active (New > ' + st.lastWageClock + '), ' + st.inactiveResignedMissing + ' Inactive.'
                : '';
              let wageTabText = '';
              if (shouldSyncWagesTab && typeof wagesImportTabs_ === 'function') {
                try {
                  const wageRes = wagesImportTabs_(conv.sheets, {
                    sourceName: conv.fileName,
                    subject: subject,
                    bodyText: bodyText,
                    msgDate: msg.getDate(),
                    msgDateStr: msgDateStr
                  });
                  if (wageRes && (wageRes.importedRows > 0 || wageRes.updatedRows > 0)) {
                    wageTabText = ' | Wages tab: +' + wageRes.importedRows + ' new, ' + wageRes.updatedRows + ' updated';
                  }
                } catch (wageErr) {
                  report.errors.push(conv.fileName + ' (Wages tab): ' + String((wageErr && wageErr.message) || wageErr));
                }
              }
              let splitText = '';
              if (shouldSyncWagesTab) {
                try {
                  const splitRes = syncGuardMasterActiveInactiveTabs_();
                  if (splitRes && splitRes.ok) {
                    item.result.activeInactiveSplit = splitRes;
                    splitText = ' | Guards status: ' + splitRes.activeCount + ' Active, ' + splitRes.inactiveCount + ' Inactive';
                  }
                } catch (splitErr) {
                  report.errors.push(conv.fileName + ' (Guards status sync): ' + String((splitErr && splitErr.message) || splitErr));
                }
              }
              item.summaryText =
                'Type 2 done: ' + item.result.newGuardsAdded + ' new guards added, ' +
                item.result.detailsFilledOnExisting + ' missing details filled, ' +
                item.result.updatedAccountCount + ' bank A/C updated (' +
                item.result.totalWithAccountNow + ' filled, ' +
                item.result.stillMissingAccount + ' missing)' + statusText + wageTabText + splitText;
              msgSucceeded = true;
            }
          }
          report.attachmentsProcessed++;
        } catch (execErr) {
          item.error = String((execErr && execErr.message) || execErr);
          report.errors.push(conv.fileName + ': ' + item.error);
        }
        report.items.push(item);
      }

      if (!previewOnly && msgSucceeded) {
        if (!processedSet[msgId]) {
          processedSet[msgId] = true;
          newlyProcessedIds.push(msgId);
        }
        if (reprocess && !resyncDoneSet[msgId]) {
          resyncDoneSet[msgId] = true;
          newlyResyncedIds.push(msgId);
        }
        threadHadHandledMessage = true;
      }
    }

    if (!previewOnly && threadHadHandledMessage) {
      try {
        if (!doneLabel) doneLabel = getOrCreateGmailLabel_(EMAIL_SYNC_LABEL_DONE_);
        thread.addLabel(doneLabel);
      } catch (_) {}
    }
  }

  if (!previewOnly && newlyProcessedIds.length > 0) {
    saveProcessedEmailIds_(processedIds.concat(newlyProcessedIds));
  }
  if (!previewOnly && reprocess) {
    if (stoppedEarlyForTimeBudget && newlyResyncedIds.length > 0) {
      saveResyncDoneEmailIds_(resyncDoneIds.concat(newlyResyncedIds));
    } else if (!stoppedEarlyForTimeBudget) {
      clearResyncDoneEmailIds_();
    }
  }

  if (!previewOnly) {
    try {
      PropertiesService.getScriptProperties().setProperty(
        EMAIL_SYNC_PROP_LAST_RUN_,
        JSON.stringify({
          ranAt: nowStr,
          triggeredBy: triggeredBy,
          messagesChecked: report.messagesChecked,
          attachmentsProcessed: report.attachmentsProcessed,
          errorsCount: report.errors.length
        })
      );
    } catch (_) {}

    if (report.attachmentsProcessed > 0 && (triggeredBy === 'schedule' || report.errors.length > 0)) {
      report.emailReportSent = sendEmailSyncReport_(report);
    }
  }

  if (stoppedEarlyForTimeBudget && !report.hint) {
    report.hint = reprocess
      ? 'Processed this batch within the quick-response limit. Tap Sync Emails Now again to continue with any remaining queued emails.'
      : 'Processed the first batch within the quick-response limit. Tap Sync Email Attachments Now again if more queued emails remain.';
  } else if (reprocess && !stoppedEarlyForTimeBudget && report.messagesChecked > 0 && !report.hint) {
    report.hint = 'Re-sync complete across all recent matching email attachments!';
  }

  if (report.messagesChecked === 0) {
    if (report.skippedUnauthorizedSenders > 0) {
      report.hint = 'Found email(s), but sender is not in Approved sender email(s). Add your work email and tap Save Settings.';
    } else if (report.skippedAlreadyProcessed > 0) {
      report.hint = 'Matching email(s) were already processed earlier.';
    } else if (cfg.subjectKeyword) {
      report.hint = 'No .xlsx/.xls/.csv email matched subject filter "' + cfg.subjectKeyword + '" or label ' + EMAIL_SYNC_LABEL_PENDING_ + '. Clear the subject filter to match any Excel from your approved sender.';
    } else if (cfg.allowedSenders.length === 0) {
      report.hint = 'No matching email found. Save your work email under Approved sender email(s) (or forward with GUARDS / BANK in the subject).';
    } else {
      report.hint = 'No new .xlsx/.xls/.csv email found yet from your approved sender(s) or with label ' + EMAIL_SYNC_LABEL_PENDING_ + '. Make sure it is not in Spam/Trash.';
    }
  }

  if (previewOnly && report.messagesChecked === 0 && cfg.allowedSenders.length > 0) {
    try {
      const fromQuery = '(' + cfg.allowedSenders.map(function (e) { return 'from:' + e; }).join(' OR ') + ')';
      const diagThreads = GmailApp.search('in:anywhere ' + fromQuery, 0, 5);
      const recentSamples = [];
      for (let dt = 0; dt < diagThreads.length; dt++) {
        const dMsgs = diagThreads[dt].getMessages();
        const lastMsg = dMsgs[dMsgs.length - 1];
        if (!lastMsg) continue;
        const dAtts = lastMsg.getAttachments({ includeInlineImages: false, includeAttachments: true }) || [];
        recentSamples.push({
          date: Utilities.formatDate(lastMsg.getDate(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy hh:mm a'),
          inSpam: diagThreads[dt].isInSpam(),
          inTrash: diagThreads[dt].isInTrash(),
          subject: sanitizeSheetTextValue_(lastMsg.getSubject() || '(No Subject)').slice(0, 80),
          attachmentNames: dAtts.map(function (a) { return String(a.getName() || ''); }).slice(0, 5)
        });
      }
      report.previewDiagnostics = {
        inboxOwnerEmail: ownerEmail,
        threadsFromApprovedSendersAnywhere: diagThreads.length,
        recentSamples: recentSamples
      };
    } catch (diagErr) {
      report.previewDiagnostics = {
        inboxOwnerEmail: ownerEmail,
        error: String((diagErr && diagErr.message) || diagErr)
      };
    }
  }

  return report;
}

/**
 * Top-level Apps Script time-driven trigger entry point (do not rename).
 */
function runScheduledEmailGuardsSync() {
  const startedMs = Date.now();
  try {
    return processEmailGuardsSync_({ previewOnly: false, triggeredBy: 'schedule' });
  } finally {
    recordScriptRuntime_('trigger', Date.now() - startedMs, 'email_sync');
  }
}

function handleIdCardLookup_(rawClock) {
  const clock = normalizeClockInput_(rawClock);
  if (!clock) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Please enter a valid Clock Number.'
    };
  }

  const ss = getPfSpreadsheet_();
  const gmSheet = getGuardsMasterSheet_(ss);
  const tabUserMap = readIdUserDataByClock_(ss);
  const tabRec = lookupIdUserDataInMap_(tabUserMap, clock);
  const tabUserInput = (tabRec && tabRec.userInput) ? tabRec.userInput : {};

  if (!gmSheet || gmSheet.getLastRow() < 3) {
    const emp = findEmployeeByClock_(ss, clock);
    if (!emp && Object.keys(tabUserInput).length === 0) {
      return { ok: true, found: false, clock: clock };
    }
    return {
      ok: true,
      found: true,
      source: emp ? 'fallback' : ID_USER_DATA_SHEET_NAME_,
      clock: (emp && emp.clock) || (tabRec && tabRec.clock) || clock,
      official: {
        name: (emp && emp.name) || '',
        bnName: '',
        rank: (emp && emp.rank) || '',
        joiningDate: (emp && emp.joiningDate) || '',
        phone: '',
        blood: '',
        nid: '',
        homeAddress: '',
        bnAddress: ''
      },
      userInput: tabUserInput
    };
  }

  const hdr = getGuardsMasterHeaderIndexMap_(gmSheet);
  const hMap = hdr.map;
  const clockCol = hMap['clock number'] || 2;
  const rowCount = gmSheet.getLastRow() - 2;
  if (rowCount < 1 && Object.keys(tabUserInput).length === 0) {
    return { ok: true, found: false, clock: clock };
  }

  const clockDisp = rowCount >= 1 ? gmSheet.getRange(3, clockCol, rowCount, 1).getDisplayValues() : [];
  const strippedTarget = /^\d+$/.test(clock) ? (clock.replace(/^0+/, '') || '0') : '';
  let matchedRow = -1;
  let fallbackRow = -1;
  for (let i = 0; i < clockDisp.length; i++) {
    const c = normalizeClockInput_(clockDisp[i][0]);
    if (!c) continue;
    if (c === clock) {
      matchedRow = 3 + i;
      break;
    }
    if (fallbackRow === -1 && strippedTarget && /^\d+$/.test(c)) {
      if ((c.replace(/^0+/, '') || '0') === strippedTarget) {
        fallbackRow = 3 + i;
      }
    }
  }
  if (matchedRow === -1) matchedRow = fallbackRow;
  if (matchedRow === -1) {
    if (Object.keys(tabUserInput).length > 0) {
      return {
        ok: true,
        found: true,
        source: ID_USER_DATA_SHEET_NAME_,
        clock: (tabRec && tabRec.clock) || clock,
        official: {
          name: '',
          bnName: '',
          rank: '',
          joiningDate: '',
          phone: '',
          blood: '',
          nid: '',
          bcNumber: '',
          homeAddress: '',
          bnDistrict: '',
          bnAddress: ''
        },
        userInput: tabUserInput
      };
    }
    return { ok: true, found: false, clock: clock };
  }

  const rowRange = gmSheet.getRange(matchedRow, 1, 1, hdr.lastCol);
  const rowDisp = rowRange.getDisplayValues()[0];
  const rowRaw = rowRange.getValues()[0];

  function readByCol(colNum) {
    if (!colNum || colNum < 1 || colNum > rowDisp.length) return '';
    return cleanFieldValue_(rowDisp[colNum - 1]);
  }

  const joinCol = hMap['joining date'] || 5;
  const joinObj = (joinCol >= 1 && joinCol <= rowRaw.length)
    ? parseSheetDate_(rowRaw[joinCol - 1], rowDisp[joinCol - 1])
    : null;
  const joiningDate = joinObj ? formatDisplayDate_(joinObj) : readByCol(joinCol);

  const bnAddrCol = hMap[normalizeHeaderKey_('স্থায়ী ঠিকানা')] || hMap[normalizeHeaderKey_('স্থায়ী ঠিকানা')] || 0;
  const bnDistrictCol = hMap[normalizeHeaderKey_('স্থায়ী জেলা')] || hMap[normalizeHeaderKey_('স্থায়ী জেলা')] || 0;
  const bnNameCol = hMap[normalizeHeaderKey_('নাম')] || 0;

  // Prefer separate ID_User_Data tab; fall back to any unmigrated legacy [User Input] columns
  const userInput = {};
  for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
    const uf = USER_INPUT_IDCARD_FIELDS_[u];
    const fromTab = tabUserInput[uf.key] || '';
    if (fromTab) {
      userInput[uf.key] = fromTab;
    } else {
      const uc = hMap[normalizeHeaderKey_(uf.header)] || 0;
      const legacyVal = readByCol(uc);
      if (legacyVal) userInput[uf.key] = legacyVal;
    }
  }

  return {
    ok: true,
    found: true,
    source: 'GuardsMaster',
    clock: readByCol(clockCol) || clock,
    official: {
      name: readByCol(hMap['employee name'] || 3),
      bnName: readByCol(bnNameCol),
      rank: readByCol(hMap['designation / rank'] || 4),
      joiningDate: joiningDate,
      phone: readByCol(hMap['mobile no'] || 0),
      blood: readByCol(hMap['blood group'] || 0),
      nid: readByCol(hMap['nid number'] || 0),
      bcNumber: readByCol(hMap['bc number'] || 0),
      homeAddress: readByCol(hMap['home address'] || 0),
      bnDistrict: readByCol(bnDistrictCol),
      bnAddress: readByCol(bnAddrCol)
    },
    userInput: userInput
  };
}

function handleGuardInfoLookup_(rawClock) {
  const clock = normalizeClockInput_(rawClock);
  if (!clock) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Please enter a valid Clock Number.'
    };
  }

  const ss = getPfSpreadsheet_();
  const gmSheet = getGuardsMasterSheet_(ss);
  const strippedTarget = /^\d+$/.test(clock) ? (clock.replace(/^0+/, '') || '0') : '';

  const fields = [];
  const rawMap = {};
  let source = '';
  let resolvedClock = clock;
  let found = false;

  const tabUserMap = readIdUserDataByClock_(ss);
  const tabRec = lookupIdUserDataInMap_(tabUserMap, clock);
  const tabUserInput = (tabRec && tabRec.userInput) ? tabRec.userInput : {};
  const addedUserKeys = {};

  if (gmSheet && gmSheet.getLastRow() >= 3) {
    const hdr = getGuardsMasterHeaderIndexMap_(gmSheet);
    const hMap = hdr.map;
    const clockCol = hMap['clock number'] || 2;
    const rowCount = gmSheet.getLastRow() - 2;
    const clockDisp = gmSheet.getRange(3, clockCol, rowCount, 1).getDisplayValues();
    let matchedRow = -1;
    let fallbackRow = -1;
    for (let i = 0; i < clockDisp.length; i++) {
      const c = normalizeClockInput_(clockDisp[i][0]);
      if (!c) continue;
      if (c === clock) {
        matchedRow = 3 + i;
        break;
      }
      if (fallbackRow === -1 && strippedTarget && /^\d+$/.test(c)) {
        if ((c.replace(/^0+/, '') || '0') === strippedTarget) {
          fallbackRow = 3 + i;
        }
      }
    }
    if (matchedRow === -1) matchedRow = fallbackRow;

    if (matchedRow !== -1) {
      found = true;
      source = 'GuardsMaster';
      const headerDisp = gmSheet.getRange(2, 1, 1, hdr.lastCol).getDisplayValues()[0];
      const rowRange = gmSheet.getRange(matchedRow, 1, 1, hdr.lastCol);
      const rowDisp = rowRange.getDisplayValues()[0];
      const rowRaw = rowRange.getValues()[0];
      resolvedClock = normalizeClockInput_(rowDisp[clockCol - 1]) || clock;

      const dateKeys = { 'joining date': true, 'date of birth': true, 'submitted at': true };
      for (let c = 0; c < hdr.lastCol; c++) {
        const label = cleanFieldValue_(headerDisp[c]);
        if (!label || /^column\s*\d+$/i.test(label)) continue;
        const norm = normalizeHeaderKey_(label);
        if (norm === 'passing out date') continue;
        let value = cleanFieldValue_(rowDisp[c]);
        if (dateKeys[norm] && rowRaw[c] instanceof Date && !isNaN(rowRaw[c].getTime())) {
          value = formatDisplayDate_(rowRaw[c]);
        }
        if (norm.indexOf('[user input]') === 0) {
          // Skip legacy inline userInput column when ID_User_Data has values (or merge below)
          const matchedDef = USER_INPUT_IDCARD_FIELDS_.find(function (uf) {
            return normalizeHeaderKey_(uf.header) === norm;
          });
          if (matchedDef && tabUserInput[matchedDef.key]) {
            value = tabUserInput[matchedDef.key];
          }
          if (matchedDef) addedUserKeys[matchedDef.key] = true;
          fields.push({ key: norm, label: label.replace(/^\[User Input\]\s*/i, ''), value: value, group: 'userInput' });
        } else if (norm === 'clock number' || norm === 'employee name' || norm === 'designation / rank' || norm === 'joining date' || norm === 'service length' || norm === 'sl') {
          fields.push({ key: norm, label: label, value: value, group: 'core' });
        } else if (norm.indexOf('pf ') === 0 || norm.indexOf('list ') === 0 || norm === 'submission id' || norm === 'submitted at') {
          fields.push({ key: norm, label: label, value: value, group: 'pf' });
        } else if (/bank|account|a\/c|dbbl|bkash|nagad|routing|branch/.test(norm)) {
          fields.push({ key: norm, label: label, value: value, group: 'bank' });
        } else if (/[\u0980-\u09FF]/.test(label)) {
          fields.push({ key: norm, label: label, value: value, group: 'bn' });
        } else if (/father|mother|birth|dob|age|mobile|phone|mail|blood|marital|education|height|nid|bc |district|address/.test(norm)) {
          fields.push({ key: norm, label: label, value: value, group: 'personal' });
        } else if (/batch|trg|passing[\s\-]*out|pass[\s\-]*out|passout|zone|posting|referee|ex-g4s|old clock|duty|attendance|source|remark/.test(norm)) {
          fields.push({ key: norm, label: label, value: value, group: 'ops' });
        } else {
          fields.push({ key: norm, label: label, value: value, group: 'extra' });
        }
        if (value) rawMap[norm] = value;
      }
    }
  }

  // Merge user-input fields stored in separate ID_User_Data tab
  const hasTabUserData = Object.keys(tabUserInput).length > 0;
  if (hasTabUserData) {
    if (!found) {
      found = true;
      source = ID_USER_DATA_SHEET_NAME_;
      resolvedClock = (tabRec && tabRec.clock) || resolvedClock;
      fields.push({ key: 'clock number', label: 'Clock Number', value: resolvedClock, group: 'core' });
      rawMap['clock number'] = resolvedClock;
    }
    for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
      const uf = USER_INPUT_IDCARD_FIELDS_[u];
      const uVal = tabUserInput[uf.key] || '';
      const normKey = normalizeHeaderKey_(uf.header);
      if (uVal) rawMap[normKey] = uVal;
      if (!addedUserKeys[uf.key] && uVal) {
        fields.push({ key: normKey, label: uf.tabHeader, value: uVal, group: 'userInput' });
      }
    }
    const existingSrc = rawMap['sources'] || '';
    if (existingSrc.indexOf(ID_USER_DATA_SHEET_NAME_) === -1) {
      const mergedSrc = existingSrc ? (existingSrc + ', ' + ID_USER_DATA_SHEET_NAME_) : ID_USER_DATA_SHEET_NAME_;
      rawMap['sources'] = mergedSrc;
      for (let i = 0; i < fields.length; i++) {
        if (fields[i].key === 'sources') {
          fields[i].value = mergedSrc;
          break;
        }
      }
    }
  }

  // Enrich with live PF lookup evaluation when available
  let pfLookup = null;
  try {
    const lk = handleLookup_(resolvedClock);
    if (lk && lk.ok && lk.found) {
      pfLookup = lk;
      if (!found) {
        found = true;
        source = 'Data';
        resolvedClock = (lk.record && lk.record.clock) || resolvedClock;
      }
    }
  } catch (_) {}

  // Also check User Saved Guards sheet for guards not yet merged into GuardsMaster
  if (!found) {
    try {
      const nrRes = handleNrUserGuardsList_();
      const list = nrRes && Array.isArray(nrRes.entries) ? nrRes.entries : [];
      const match = list.find(function (e) {
        const ec = normalizeClockInput_(e.clock);
        if (!ec) return false;
        if (ec === clock) return true;
        return Boolean(strippedTarget && /^\d+$/.test(ec) && (ec.replace(/^0+/, '') || '0') === strippedTarget);
      });
      if (match) {
        found = true;
        source = 'NominalRoll User Guards';
        resolvedClock = match.clock || clock;
        if (match.name) rawMap['employee name'] = match.name;
        if (match.rank) rawMap['designation / rank'] = match.rank;
        if (match.postingZone) rawMap['posting zone'] = match.postingZone;
        if (match.phone) rawMap['mobile no'] = match.phone;
        fields.push({ key: 'clock number', label: 'Clock Number', value: resolvedClock, group: 'core' });
        fields.push({ key: 'employee name', label: 'Employee Name', value: match.name || '', group: 'core' });
        fields.push({ key: 'designation / rank', label: 'Designation / Rank', value: match.rank || '', group: 'core' });
        if (match.postingZone) fields.push({ key: 'posting zone', label: 'Posting Zone', value: match.postingZone, group: 'ops' });
        if (match.phone) fields.push({ key: 'mobile no', label: 'Mobile No', value: match.phone, group: 'personal' });
      }
    } catch (_) {}
  }

  return {
    ok: true,
    found: found,
    source: source,
    clock: resolvedClock,
    fields: fields,
    rawMap: rawMap,
    pfLookup: pfLookup
  };
}

function getOrCreateIdUserDataSheet_(ss) {
  let sh = resolveSheetByAliases_(ss, ID_USER_DATA_SHEET_NAME_, [ID_USER_DATA_SHEET_LEGACY_]);
  if (sh) return sh;

  sh = ss.insertSheet(ID_USER_DATA_SHEET_NAME_);
  const headers = ['SL', 'Clock Number'].concat(USER_INPUT_IDCARD_FIELDS_.map(function (f) { return f.tabHeader; }));
  const colCount = headers.length;
  ensureSheetGridCapacity_(sh, 3, colCount);

  sh.getRange(1, 1, 1, Math.min(2, colCount)).merge()
    .setValue('ID User Data')
    .setBackground('#0f172a')
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setFontSize(12)
    .setHorizontalAlignment('center')
    .setVerticalAlignment('center');
  if (colCount > 2) {
    sh.getRange(1, 3, 1, colCount - 2).merge()
      .setValue('G4S Cumilla — Saved ID Card Form User Inputs (Separate from GuardsMaster)')
      .setBackground('#0f172a')
      .setFontColor('#fde68a')
      .setFontWeight('bold')
      .setFontSize(10.5)
      .setHorizontalAlignment('left')
      .setVerticalAlignment('center');
  }
  sh.setRowHeight(1, 28);

  const headerBgs = ['#065f46', '#065f46'].concat(USER_INPUT_IDCARD_FIELDS_.map(function () { return '#b45309'; }));
  sh.getRange(2, 1, 1, colCount)
    .setValues([headers])
    .setBackgrounds([headerBgs])
    .setFontColor('#ffffff')
    .setFontWeight('bold')
    .setFontSize(9.5)
    .setHorizontalAlignment('center')
    .setVerticalAlignment('center')
    .setWrap(true);
  sh.setRowHeight(2, 26);

  const widths = [52, 105].concat(USER_INPUT_IDCARD_FIELDS_.map(function (f) { return f.width || 140; }));
  for (let c = 0; c < widths.length; c++) {
    sh.setColumnWidth(c + 1, widths[c]);
  }
  sh.setFrozenRows(2);
  sh.setFrozenColumns(2);
  try {
    sh.setTabColor('#0d9488');
  } catch (_) {}
  try {
    sh.getRange(2, 1, 1, colCount).createFilter();
  } catch (_) {}
  trimSheetUnusedGrid_(sh, { minRows: 3, minCols: colCount });
  applyManagedSheetAutoState_(sh, 'iddata');
  SpreadsheetApp.flush();
  return sh;
}

function getIdUserDataHeaderInfo_(sh) {
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const row2 = sh.getRange(2, 1, 1, lastCol).getDisplayValues()[0];
  const hMap = {};
  for (let c = 0; c < row2.length; c++) {
    const hk = normalizeHeaderKey_(row2[c]);
    if (hk && hMap[hk] === undefined) {
      hMap[hk] = c + 1;
    }
  }
  const userColByKey = {};
  for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
    const uf = USER_INPUT_IDCARD_FIELDS_[u];
    const col = hMap[normalizeHeaderKey_(uf.tabHeader)] || hMap[normalizeHeaderKey_(uf.header)] || -1;
    userColByKey[uf.key] = col;
  }
  return {
    lastCol: lastCol,
    hMap: hMap,
    slCol: hMap['sl'] || 1,
    clockCol: hMap['clock number'] || 2,
    userColByKey: userColByKey
  };
}

function readIdUserDataByClock_(ss) {
  const out = { byExact: {}, byStripped: {} };
  if (!ss) return out;
  const sh = resolveSheetByAliases_(ss, ID_USER_DATA_SHEET_NAME_, [ID_USER_DATA_SHEET_LEGACY_]);
  if (!sh || sh.getLastRow() < 3) return out;

  const info = getIdUserDataHeaderInfo_(sh);
  const rowCount = sh.getLastRow() - 2;
  const disp = sh.getRange(3, 1, rowCount, info.lastCol).getDisplayValues();
  for (let i = 0; i < disp.length; i++) {
    const row = disp[i];
    const clk = normalizeClockInput_(row[info.clockCol - 1]);
    if (!clk) continue;
    const ui = {};
    for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
      const uf = USER_INPUT_IDCARD_FIELDS_[u];
      const colNum = info.userColByKey[uf.key];
      if (colNum >= 1) {
        const val = cleanFieldValue_(row[colNum - 1]);
        if (val) ui[uf.key] = val;
      }
    }
    const rec = { clock: clk, rowNumber: 3 + i, userInput: ui };
    if (!out.byExact[clk]) out.byExact[clk] = rec;
    if (/^\d+$/.test(clk)) {
      const stripped = clk.replace(/^0+/, '') || '0';
      if (!out.byStripped[stripped]) out.byStripped[stripped] = rec;
    }
  }
  return out;
}

function lookupIdUserDataInMap_(idMap, rawClock) {
  if (!idMap) return null;
  const clk = normalizeClockInput_(rawClock);
  if (!clk) return null;
  if (idMap.byExact && idMap.byExact[clk]) return idMap.byExact[clk];
  if (/^\d+$/.test(clk)) {
    const stripped = clk.replace(/^0+/, '') || '0';
    if (idMap.byStripped && idMap.byStripped[stripped]) return idMap.byStripped[stripped];
  }
  return null;
}

function upsertIdUserDataEntries_(ss, entries, options) {
  const opts = options || {};
  const preserveExisting = Boolean(opts.preserveExisting);
  const sh = getOrCreateIdUserDataSheet_(ss);
  const info = getIdUserDataHeaderInfo_(sh);
  const totalCols = info.lastCol;
  const slCol = info.slCol;
  const clockCol = info.clockCol;
  const userColByKey = info.userColByKey;

  let lastRow = sh.getLastRow();
  const rowByClock = {};
  const rowByStripped = {};
  let maxSl = 0;

  if (lastRow >= 3) {
    const existingVals = sh.getRange(3, 1, lastRow - 2, totalCols).getDisplayValues();
    for (let i = 0; i < existingVals.length; i++) {
      const rowNum = 3 + i;
      const slNum = parseInt(String(existingVals[i][slCol - 1] || '').trim(), 10);
      if (!isNaN(slNum) && slNum > maxSl) maxSl = slNum;
      const clk = normalizeClockInput_(existingVals[i][clockCol - 1]);
      if (!clk) continue;
      if (!rowByClock[clk]) rowByClock[clk] = rowNum;
      if (/^\d+$/.test(clk)) {
        const stripped = clk.replace(/^0+/, '') || '0';
        if (!rowByStripped[stripped]) rowByStripped[stripped] = rowNum;
      }
    }
  }

  const nowDisplay = Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm:ss a');
  let updatedCount = 0;
  let createdCount = 0;
  const savedClocks = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const clk = normalizeClockInput_(entry && entry.clock);
    if (!clk) continue;

    let targetRow = rowByClock[clk] || -1;
    if (targetRow === -1 && /^\d+$/.test(clk)) {
      const stripped = clk.replace(/^0+/, '') || '0';
      targetRow = rowByStripped[stripped] || -1;
    }

    if (targetRow !== -1) {
      const curDisp = preserveExisting
        ? sh.getRange(targetRow, 1, 1, totalCols).getDisplayValues()[0]
        : null;
      let changedAny = false;
      for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
        const uf = USER_INPUT_IDCARD_FIELDS_[u];
        const colNum = userColByKey[uf.key];
        if (!colNum || colNum < 1) continue;
        let val = '';
        if (uf.key === 'updatedAt') {
          val = sanitizeSheetTextValue_(entry.updatedAt) || (preserveExisting ? '' : nowDisplay);
        } else {
          val = sanitizeSheetTextValue_(entry[uf.key]);
        }
        if (!val) continue;
        if (preserveExisting && curDisp && cleanFieldValue_(curDisp[colNum - 1])) {
          continue;
        }
        const cell = sh.getRange(targetRow, colNum);
        if (uf.isText) cell.setNumberFormat('@');
        cell.setValue(val).setBackground('#fffbeb');
        changedAny = true;
      }
      if (changedAny) {
        updatedCount++;
        savedClocks.push(clk);
      }
    } else {
      maxSl++;
      lastRow = Math.max(lastRow, 2) + 1;
      ensureSheetGridCapacity_(sh, lastRow, totalCols);
      const newRow = new Array(totalCols).fill('');
      newRow[slCol - 1] = maxSl;
      newRow[clockCol - 1] = clk;

      for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
        const uf = USER_INPUT_IDCARD_FIELDS_[u];
        const colNum = userColByKey[uf.key];
        if (!colNum || colNum < 1) continue;
        const val = uf.key === 'updatedAt'
          ? (sanitizeSheetTextValue_(entry.updatedAt) || nowDisplay)
          : sanitizeSheetTextValue_(entry[uf.key]);
        if (val) newRow[colNum - 1] = val;
      }

      sh.getRange(lastRow, clockCol).setNumberFormat('@');
      for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
        const uf = USER_INPUT_IDCARD_FIELDS_[u];
        const colNum = userColByKey[uf.key];
        if (uf.isText && colNum && colNum >= 1) {
          sh.getRange(lastRow, colNum).setNumberFormat('@');
        }
      }

      const newRange = sh.getRange(lastRow, 1, 1, totalCols);
      const rowBgs = new Array(totalCols).fill((lastRow - 3) % 2 === 1 ? '#f8fafc' : '#ffffff');
      for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
        const uf = USER_INPUT_IDCARD_FIELDS_[u];
        const colNum = userColByKey[uf.key];
        if (colNum && colNum >= 1 && String(newRow[colNum - 1] || '').trim() !== '') {
          rowBgs[colNum - 1] = '#fffbeb';
        }
      }
      newRange.setValues([newRow])
        .setBackgrounds([rowBgs])
        .setFontSize(9.5)
        .setVerticalAlignment('middle')
        .setBorder(true, true, true, true, true, true, '#cbd5e1', SpreadsheetApp.BorderStyle.SOLID);

      sh.getRange(lastRow, slCol).setHorizontalAlignment('center');
      sh.getRange(lastRow, clockCol).setHorizontalAlignment('center');
      for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
        const uf = USER_INPUT_IDCARD_FIELDS_[u];
        const colNum = userColByKey[uf.key];
        if (colNum && colNum >= 1) {
          sh.getRange(lastRow, colNum).setHorizontalAlignment(uf.align || 'left');
        }
      }

      rowByClock[clk] = lastRow;
      if (/^\d+$/.test(clk)) {
        const strippedNew = clk.replace(/^0+/, '') || '0';
        if (!rowByStripped[strippedNew]) rowByStripped[strippedNew] = lastRow;
      }
      createdCount++;
      savedClocks.push(clk);
    }
  }

  if (createdCount > 0) {
    try {
      const existingFilter = sh.getFilter();
      if (existingFilter) {
        existingFilter.remove();
        sh.getRange(2, 1, Math.max(lastRow - 1, 1), totalCols).createFilter();
      }
    } catch (_) {}
  }

  trimSheetUnusedGrid_(sh, { minRows: Math.max(lastRow, 3), minCols: totalCols });
  applyManagedSheetAutoState_(sh, 'iddata');
  SpreadsheetApp.flush();
  return {
    tabName: sh.getName(),
    updatedCount: updatedCount,
    createdCount: createdCount,
    savedClocks: savedClocks,
    updatedAt: nowDisplay
  };
}

function handleSaveIdCardInput_(payload) {
  let rawEntries = [];
  if (payload && Array.isArray(payload.entries)) {
    rawEntries = payload.entries;
  } else if (payload && payload.entry && typeof payload.entry === 'object') {
    rawEntries = [payload.entry];
  } else if (payload && payload.clock) {
    rawEntries = [payload];
  }

  const bnToEnDigits_ = (s) =>
    String(s || '').replace(/[০-৯]/g, (ch) => String(ch.charCodeAt(0) - 0x09E6));
  const enToBnDigits_ = (s) =>
    String(s || '').replace(/[0-9]/g, (ch) => String.fromCharCode(0x09E6 + Number(ch)));
  const hasBanglaText_ = (s) => /[\u0980-\u09FF]/.test(String(s || ''));

  const meaningfulKeys = ['name', 'phone', 'address', 'blood', 'nid'];
  const entries = [];
  for (let i = 0; i < rawEntries.length; i++) {
    const item = rawEntries[i] || {};
    const clk = normalizeClockInput_(item.clock);
    if (!clk) continue;

    const rawName = cleanFieldValue_(item.name).replace(/[A-Za-z]/g, '').replace(/\s+/g, ' ').trim();
    const cleanName = hasBanglaText_(rawName) ? rawName : '';

    const cleanPhone = bnToEnDigits_(cleanFieldValue_(item.phone)).replace(/[^0-9]/g, '');

    const rawAddr = enToBnDigits_(cleanFieldValue_(item.address)).replace(/[A-Za-z]/g, '').replace(/\s+/g, ' ').trim();
    const cleanAddr = hasBanglaText_(rawAddr) ? rawAddr : '';

    const cleanBlood = cleanFieldValue_(item.blood);
    const cleanNid = bnToEnDigits_(cleanFieldValue_(item.nid)).replace(/[^0-9]/g, '');

    const sanitized = {
      clock: clk,
      name: cleanName,
      phone: cleanPhone,
      address: cleanAddr,
      blood: cleanBlood,
      nid: cleanNid
    };

    let hasMeaningful = false;
    for (let k = 0; k < meaningfulKeys.length; k++) {
      if (sanitized[meaningfulKeys[k]]) {
        hasMeaningful = true;
        break;
      }
    }
    if (!hasMeaningful) continue;
    entries.push(sanitized);
  }

  if (entries.length === 0) {
    return {
      ok: true,
      updatedCount: 0,
      createdCount: 0,
      skipped: true
    };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getPfSpreadsheet_();
    // If IDData tab doesn't exist yet, create it and migrate any legacy [User Input] rows from Guards first
    if (!resolveSheetByAliases_(ss, ID_USER_DATA_SHEET_NAME_, [ID_USER_DATA_SHEET_LEGACY_])) {
      getOrCreateIdUserDataSheet_(ss);
      const gmSheet = getGuardsMasterSheet_(ss);
      if (gmSheet && gmSheet.getLastRow() >= 3) {
        const hdr = getGuardsMasterHeaderIndexMap_(gmSheet);
        const hMap = hdr.map;
        const clockCol = hMap['clock number'] || 2;
        const rowCount = gmSheet.getLastRow() - 2;
        const disp = gmSheet.getRange(3, 1, rowCount, hdr.lastCol).getDisplayValues();
        const legacyCols = {};
        for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
          const uf = USER_INPUT_IDCARD_FIELDS_[u];
          legacyCols[uf.key] = hMap[normalizeHeaderKey_(uf.header)] || -1;
        }
        const legacyEntries = [];
        for (let i = 0; i < disp.length; i++) {
          const clk = normalizeClockInput_(disp[i][clockCol - 1]);
          if (!clk) continue;
          const le = { clock: clk };
          let hasAny = false;
          for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
            const uf = USER_INPUT_IDCARD_FIELDS_[u];
            const c = legacyCols[uf.key];
            if (c >= 1) {
              const v = cleanFieldValue_(disp[i][c - 1]);
              if (v) { le[uf.key] = v; hasAny = true; }
            }
          }
          if (hasAny) legacyEntries.push(le);
        }
        if (legacyEntries.length > 0) {
          upsertIdUserDataEntries_(ss, legacyEntries, { preserveExisting: true });
        }
      }
    }

    const res = upsertIdUserDataEntries_(ss, entries, { preserveExisting: false });
    return {
      ok: true,
      tabName: res.tabName,
      updatedCount: res.updatedCount,
      createdCount: res.createdCount,
      savedClocks: res.savedClocks,
      updatedAt: res.updatedAt
    };
  } finally {
    lock.releaseLock();
  }
}

function handleLookup_(rawClock) {
  const clock = normalizeClockInput_(rawClock);
  if (!clock) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Please enter a valid Clock Number.'
    };
  }

  const ss = getPfSpreadsheet_();
  const employee = findEmployeeByClock_(ss, clock);

  if (!employee) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      message: 'No employee found for Clock Number "' + clock + '". Please check the number and try again.'
    };
  }

  const status = evaluateEligibility_(ss, employee);
  const endOfMonth = getEndOfCurrentMonth_();
  const cycle = getPfCycleConfig_();

  return {
    ok: true,
    clock: employee.clock,
    isPfMember: status.isPfMember,
    isPfPending: Boolean(status.isPfPending),
    pendingBatchDate: status.pendingBatchDate || '',
    isInactive: Boolean(status.isInactive),
    portalOpen: Boolean(cycle.portalOpen),
    alreadySubmitted: status.alreadySubmitted,
    existingSl: status.existingSl,
    existingRow: status.existingRow,
    canSubmit: status.canSubmit,
    eligibilityStatus: status.code,
    eligibilityMessage: status.message,
    serviceEndDate: formatDisplayDate_(endOfMonth),
    effectiveDate: getPfEffectiveDateLabel_(),
    record: {
      clock: employee.clock,
      name: employee.name,
      rank: employee.rank,
      effectiveDate: employee.effectiveDate,
      joiningDate: employee.joiningDate,
      serviceLength: employee.serviceLength
    }
  };
}

function handleSubmit_(rawClock) {
  const clock = normalizeClockInput_(rawClock);
  if (!clock) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Please enter a valid Clock Number.'
    };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getPfSpreadsheet_();
    const employee = findEmployeeByClock_(ss, clock);

    if (!employee) {
      return {
        ok: false,
        code: 'NOT_FOUND',
        message: 'Clock Number "' + clock + '" was not found in the Guards directory.'
      };
    }

    const status = evaluateEligibility_(ss, employee);
    if (!status.canSubmit) {
      return {
        ok: false,
        code: status.code,
        message: status.message,
        existingSl: status.existingSl,
        existingRow: status.existingRow
      };
    }

    const destSheet = getPfListSheet_(ss);
    if (!destSheet) {
      return {
        ok: false,
        code: 'CONFIG_ERROR',
        message: 'Destination sheet "' + CONFIG.DEST_SHEET_NAME + '" was not found.'
      };
    }

    const targetSlot = findFirstEmptySlotInList_(destSheet);
    if (!targetSlot) {
      return {
        ok: false,
        code: 'LIST_FULL',
        message: 'All available submission slots (SL 1 to 147) in the List sheet are full.'
      };
    }

    // Write ONLY into Column B (Clock) so existing formulas in Columns C:G remain untouched.
    const targetCell = destSheet.getRange(targetSlot.row, 2);
    const hasLeadingZero = /^0\d+/.test(clock);
    if (hasLeadingZero || employee.isTextClock || !/^\d+$/.test(clock)) {
      targetCell.setNumberFormat('@');
      targetCell.setValue(clock);
    } else {
      targetCell.setValue(Number(clock));
    }

    SpreadsheetApp.flush();

    const now = new Date();
    const submissionId = generateSubmissionId_(now);
    const submittedAtIso = now.toISOString();
    const submittedAtDisplay = Utilities.formatDate(now, CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm:ss a');

    appendSubmissionLog_(ss, {
      submissionId: submissionId,
      clock: employee.clock,
      name: employee.name,
      sl: targetSlot.sl,
      rowNumber: targetSlot.row,
      submittedAtIso: submittedAtIso,
      submittedAtDisplay: submittedAtDisplay
    });

    const endOfMonth = getEndOfCurrentMonth_();

    return {
      ok: true,
      submissionId: submissionId,
      submittedAtIso: submittedAtIso,
      submittedAtDisplay: submittedAtDisplay,
      sl: targetSlot.sl,
      rowNumber: targetSlot.row,
      serviceEndDate: formatDisplayDate_(endOfMonth),
      record: {
        clock: employee.clock,
        name: employee.name,
        rank: employee.rank,
        effectiveDate: employee.effectiveDate,
        joiningDate: employee.joiningDate,
        serviceLength: employee.serviceLength
      }
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Evaluates all PF eligibility rules on the server:
 * 1. Already active in PFactivated / GuardsMaster
 * 2. Pending HO approval in PF_Batches
 * 3. Already submitted in current open List tab
 * 4. Inactive / resigned guard (blocked for the time being)
 * 5. Portal closed by Admin
 * 6. Missing Joining Date
 * 7. Service length (Joining Date -> Cycle Cutoff Date) less than 1 year
 */
function evaluateEligibility_(ss, employee) {
  const pfMemberMatch = findInPfActivated_(ss, employee.clock);
  if (pfMemberMatch) {
    return {
      canSubmit: false,
      isPfMember: true,
      isPfPending: false,
      isInactive: false,
      alreadySubmitted: false,
      existingSl: null,
      existingRow: null,
      pendingBatchDate: '',
      code: 'ALREADY_PF_MEMBER',
      message: 'This employee (Clock Number "' + employee.clock + '") is already a Provident Fund member.'
    };
  }

  const pendingMatch = findPendingBatchRecord_(ss, employee.clock);
  if (pendingMatch) {
    const batchLabel = pendingMatch.batchDate ? (' (Batch: ' + pendingMatch.batchDate + ')') : '';
    return {
      canSubmit: false,
      isPfMember: false,
      isPfPending: true,
      isInactive: false,
      alreadySubmitted: true,
      existingSl: pendingMatch.sl || null,
      existingRow: pendingMatch.row || null,
      pendingBatchDate: pendingMatch.batchDate || '',
      code: 'PF_PENDING',
      message: 'PF Pending — Your application is submitted and waiting for HO approval' + batchLabel + '.'
    };
  }

  const existingSlot = findExistingSubmissionInList_(ss, employee.clock);
  if (existingSlot) {
    return {
      canSubmit: false,
      isPfMember: false,
      isPfPending: false,
      isInactive: false,
      alreadySubmitted: true,
      existingSl: existingSlot.sl,
      existingRow: existingSlot.row,
      pendingBatchDate: '',
      code: 'DUPLICATE',
      message: 'Clock Number "' + employee.clock + '" has already been submitted in the current cycle (SL ' + existingSlot.sl + ').'
    };
  }

  const inactiveSet = getInactiveGuardClockSet_(ss);
  const normClk = normalizeClockInput_(employee.clock);
  const strippedClk = /^\d+$/.test(normClk) ? (normClk.replace(/^0+/, '') || '0') : '';
  if (inactiveSet[normClk] || (strippedClk && inactiveSet[strippedClk])) {
    return {
      canSubmit: false,
      isPfMember: false,
      isPfPending: false,
      isInactive: true,
      alreadySubmitted: false,
      existingSl: null,
      existingRow: null,
      pendingBatchDate: '',
      code: 'INACTIVE_GUARD',
      message: 'PF applications are currently blocked for Inactive guards. Contact branch admin if this status needs review.'
    };
  }

  const cycle = getPfCycleConfig_();
  if (!cycle.portalOpen) {
    return {
      canSubmit: false,
      isPfMember: false,
      isPfPending: false,
      isInactive: false,
      alreadySubmitted: false,
      existingSl: null,
      existingRow: null,
      pendingBatchDate: '',
      code: 'PORTAL_CLOSED',
      message: 'PF applications are currently closed. Please check back when the next monthly cycle opens.'
    };
  }

  if (!employee.hasJoiningDate) {
    return {
      canSubmit: false,
      isPfMember: false,
      isPfPending: false,
      isInactive: false,
      alreadySubmitted: false,
      existingSl: null,
      existingRow: null,
      pendingBatchDate: '',
      code: 'MISSING_JOINING_DATE',
      message: 'Available information shown only. Joining date was not found, so submission is disabled.'
    };
  }

  if (employee.serviceYears < CONFIG.MIN_SERVICE_YEARS) {
    return {
      canSubmit: false,
      isPfMember: false,
      isPfPending: false,
      isInactive: false,
      alreadySubmitted: false,
      existingSl: null,
      existingRow: null,
      pendingBatchDate: '',
      code: 'NOT_ELIGIBLE_SERVICE_LENGTH',
      message:
        'Your service length is ' +
        employee.serviceLength +
        ' (less than 1 year as of ' + formatDisplayDate_(getEndOfCurrentMonth_()) + '). You are not yet eligible for Provident Fund inclusion.'
    };
  }

  return {
    canSubmit: true,
    isPfMember: false,
    isPfPending: false,
    isInactive: false,
    alreadySubmitted: false,
    existingSl: null,
    existingRow: null,
    pendingBatchDate: '',
    code: 'ELIGIBLE',
    message: ''
  };
}

/**
 * Checks "GuardsMaster" (preferred) or falls back to "PFactivated" for an active PF member Clock Number.
 */
function findInPfActivated_(ss, clock) {
  const gmSheet = getGuardsMasterSheet_(ss);
  if (gmSheet) {
    const rowCount = gmSheet.getLastRow() - 2;
    const gmVals = gmSheet.getRange(3, 2, rowCount, 7).getDisplayValues(); // B:H
    const normTarget = normalizeClockInput_(clock);
    const strippedTarget = /^\d+$/.test(normTarget) ? (normTarget.replace(/^0+/, '') || '0') : '';
    let fallbackHit = null;
    for (let i = 0; i < gmVals.length; i++) {
      const rowClock = normalizeClockInput_(gmVals[i][0]);
      if (!rowClock) continue;
      if (String(gmVals[i][6] || '').trim().toLowerCase() !== 'yes') continue;
      if (rowClock === normTarget) {
        return { row: 3 + i, clock: rowClock };
      }
      if (!fallbackHit && strippedTarget && /^\d+$/.test(rowClock)) {
        if ((rowClock.replace(/^0+/, '') || '0') === strippedTarget) {
          fallbackHit = { row: 3 + i, clock: rowClock };
        }
      }
    }
    return fallbackHit;
  }

  const pfSheet = getPfActivatedSheet_(ss);
  if (!pfSheet) {
    return null;
  }

  const lastRow = pfSheet.getLastRow();
  if (lastRow < 1) {
    return null;
  }

  const lastCol = Math.min(Math.max(pfSheet.getLastColumn(), 2), 10);
  const scanRows = Math.min(lastRow, 10);
  const headerSample = pfSheet.getRange(1, 1, scanRows, lastCol).getDisplayValues();

  let clockCol = 2; // Default Column B based on inspected PFactivated sheet
  let startRow = 4; // Default Row 4 based on inspected PFactivated sheet

  for (let r = 0; r < headerSample.length; r++) {
    for (let c = 0; c < headerSample[r].length; c++) {
      const cellText = String(headerSample[r][c] || '').trim().toLowerCase();
      if (cellText === 'clock' || cellText === 'clock number' || cellText === 'employee numbers') {
        clockCol = c + 1;
        startRow = r + 2;
        break;
      }
    }
    if (startRow === r + 2) {
      break;
    }
  }

  if (lastRow < startRow) {
    return null;
  }

  const clockValues = pfSheet.getRange(startRow, clockCol, lastRow - startRow + 1, 1).getDisplayValues();
  for (let i = 0; i < clockValues.length; i++) {
    const val = String(clockValues[i][0] || '').trim();
    if (val !== '' && val === clock) {
      return {
        row: startRow + i,
        clock: val
      };
    }
  }

  return null;
}

/**
 * Searches "GuardsMaster" (preferred) or falls back to "Data" for a matching Clock Number.
 * Never reads or exposes sensitive email/password columns in Data rows 296+.
 */
function findEmployeeByClock_(ss, clock) {
  const gmSheet = getGuardsMasterSheet_(ss);
  if (gmSheet) {
    const rowCount = gmSheet.getLastRow() - 2;
    const gmRange = gmSheet.getRange(3, 2, rowCount, 4); // B:E (Clock, Name, Rank, Joining Date)
    const disp = gmRange.getDisplayValues();
    const raw = gmRange.getValues();
    const normTarget = normalizeClockInput_(clock);
    const strippedTarget = /^\d+$/.test(normTarget) ? (normTarget.replace(/^0+/, '') || '0') : '';

    let matchedIdx = -1;
    let fallbackIdx = -1;
    for (let i = 0; i < disp.length; i++) {
      const c = normalizeClockInput_(disp[i][0]);
      if (!c) continue;
      if (c === normTarget) {
        matchedIdx = i;
        break;
      }
      if (fallbackIdx === -1 && strippedTarget && /^\d+$/.test(c)) {
        if ((c.replace(/^0+/, '') || '0') === strippedTarget) {
          fallbackIdx = i;
        }
      }
    }
    if (matchedIdx === -1) matchedIdx = fallbackIdx;
    if (matchedIdx === -1) return null;

    const rawClockVal = raw[matchedIdx][0];
    const displayClock = String(disp[matchedIdx][0] || '').trim();
    const name = cleanFieldValue_(disp[matchedIdx][1]);
    const rank = cleanFieldValue_(disp[matchedIdx][2]);
    const effectiveDate = (name !== '' && rank !== '') ? getPfEffectiveDateLabel_() : '';
    const joiningDateObj = parseSheetDate_(raw[matchedIdx][3], disp[matchedIdx][3]);
    const joiningDate = joiningDateObj ? formatDisplayDate_(joiningDateObj) : '';
    const endOfMonth = getEndOfCurrentMonth_();
    const serviceDiff = joiningDateObj ? calculateDatedifParts_(joiningDateObj, endOfMonth) : null;

    return {
      clock: displayClock,
      isTextClock: typeof rawClockVal === 'string',
      name: name,
      rank: rank,
      effectiveDate: effectiveDate,
      joiningDate: joiningDate,
      hasJoiningDate: Boolean(joiningDateObj),
      serviceYears: serviceDiff ? serviceDiff.years : -1,
      serviceLength: serviceDiff ? serviceDiff.formatted : ''
    };
  }

  const dataSheet = getPfSourceDataSheet_(ss);
  if (!dataSheet) {
    throw new Error('Neither "Guards" nor "' + CONFIG.SOURCE_SHEET_NAME + '" tab was found.');
  }

  const lastRow = Math.min(dataSheet.getLastRow(), 280);
  if (lastRow < 2) {
    return null;
  }

  const rowCount = lastRow - 1;
  const range = dataSheet.getRange(2, 2, rowCount, 4); // B2:E{lastRow}
  const displayValues = range.getDisplayValues();
  const rawValues = range.getValues();

  let matchedRowIndex = -1;
  for (let i = 0; i < displayValues.length; i++) {
    const cellDisplayClock = String(displayValues[i][0] || '').trim();
    const cellNameOrMarker = String(displayValues[i][2] || '').trim();
    if (!cellDisplayClock) {
      if (cellNameOrMarker === 'Grand Total') {
        break;
      }
      continue;
    }
    if (cellDisplayClock === clock) {
      matchedRowIndex = i;
      break;
    }
  }

  if (matchedRowIndex === -1) {
    return null;
  }

  const rawClockVal = rawValues[matchedRowIndex][0];
  const displayClock = String(displayValues[matchedRowIndex][0] || '').trim();
  const name = cleanFieldValue_(displayValues[matchedRowIndex][1]);
  const rank = cleanFieldValue_(displayValues[matchedRowIndex][2]);
  const effectiveDate = (name !== '' && rank !== '') ? getPfEffectiveDateLabel_() : '';

  let joiningDateObj = parseSheetDate_(rawValues[matchedRowIndex][3], displayValues[matchedRowIndex][3]);
  if (!joiningDateObj) {
    joiningDateObj = findFallbackJoiningDate_(dataSheet, clock);
  }

  const joiningDate = joiningDateObj ? formatDisplayDate_(joiningDateObj) : '';
  const endOfMonth = getEndOfCurrentMonth_();
  const serviceDiff = joiningDateObj ? calculateDatedifParts_(joiningDateObj, endOfMonth) : null;

  return {
    clock: displayClock,
    isTextClock: typeof rawClockVal === 'string',
    name: name,
    rank: rank,
    effectiveDate: effectiveDate,
    joiningDate: joiningDate,
    hasJoiningDate: Boolean(joiningDateObj),
    serviceYears: serviceDiff ? serviceDiff.years : -1,
    serviceLength: serviceDiff ? serviceDiff.formatted : ''
  };
}

function findFallbackJoiningDate_(dataSheet, clock) {
  const maxRow = dataSheet.getLastRow();
  if (maxRow < 297) {
    return null;
  }
  const endRow = Math.min(maxRow, 550);
  const range = dataSheet.getRange(297, 3, endRow - 296, 3); // C297:E{endRow}
  const displayValues = range.getDisplayValues();
  const rawValues = range.getValues();

  for (let i = 0; i < displayValues.length; i++) {
    const candidateClock = String(displayValues[i][0] || '').trim();
    if (candidateClock === clock) {
      return parseSheetDate_(rawValues[i][2], displayValues[i][2]);
    }
  }
  return null;
}

function findExistingSubmissionInList_(ss, clock) {
  const destSheet = getPfListSheet_(ss);
  if (!destSheet) {
    return null;
  }
  const endRow = Math.min(CONFIG.DEST_END_ROW, destSheet.getMaxRows());
  if (endRow < CONFIG.DEST_START_ROW) return null;
  const numRows = endRow - CONFIG.DEST_START_ROW + 1;
  const slAndClock = destSheet.getRange(CONFIG.DEST_START_ROW, 1, numRows, 2).getDisplayValues();

  for (let i = 0; i < slAndClock.length; i++) {
    const sl = String(slAndClock[i][0] || '').trim();
    const existingClock = String(slAndClock[i][1] || '').trim();
    if (existingClock !== '' && existingClock === clock) {
      return {
        row: CONFIG.DEST_START_ROW + i,
        sl: sl || String(i + 1)
      };
    }
  }
  return null;
}

function findFirstEmptySlotInList_(destSheet) {
  ensureSheetGridCapacity_(destSheet, CONFIG.DEST_END_ROW, 2);
  const numRows = CONFIG.DEST_END_ROW - CONFIG.DEST_START_ROW + 1;
  const slAndClock = destSheet.getRange(CONFIG.DEST_START_ROW, 1, numRows, 2).getDisplayValues();

  for (let i = 0; i < slAndClock.length; i++) {
    const sl = String(slAndClock[i][0] || '').trim();
    const existingClock = String(slAndClock[i][1] || '').trim();
    if (existingClock === '') {
      return {
        row: CONFIG.DEST_START_ROW + i,
        sl: sl || String(i + 1)
      };
    }
  }
  return null;
}

function appendSubmissionLog_(ss, entry) {
  let logSheet = getPfLogsSheetExisting_(ss);
  if (!logSheet) {
    logSheet = ss.insertSheet(resolveTabNameForCreate_(ss, CONFIG.LOG_SHEET_NAME, [CONFIG.LOG_SHEET_LEGACY]));
    ensureSheetGridCapacity_(logSheet, 2, 7);
    logSheet.appendRow([
      'Submission ID',
      'Clock Number',
      'Employee Name',
      'SL',
      'List Row',
      'Server Timestamp (ISO)',
      'Server Timestamp (Local)'
    ]);
    logSheet.getRange(1, 1, 1, 7)
      .setBackground('#334155')
      .setFontColor('#ffffff')
      .setFontWeight('bold');
    try { logSheet.setTabColor('#475569'); } catch (_) {}
    try { logSheet.hideSheet(); } catch (_) {}
  }

  const nextRow = Math.max(logSheet.getLastRow(), 1) + 1;
  ensureSheetGridCapacity_(logSheet, nextRow, 7);
  logSheet.getRange(nextRow, 1).setValue(entry.submissionId);
  logSheet.getRange(nextRow, 2).setNumberFormat('@').setValue(String(entry.clock));
  logSheet.getRange(nextRow, 3).setValue(entry.name);
  logSheet.getRange(nextRow, 4).setValue(entry.sl);
  logSheet.getRange(nextRow, 5).setValue(entry.rowNumber);
  logSheet.getRange(nextRow, 6).setValue(entry.submittedAtIso);
  logSheet.getRange(nextRow, 7).setValue(entry.submittedAtDisplay);
  trimSheetUnusedGrid_(logSheet, { minRows: nextRow, minCols: 7 });
  applyManagedSheetAutoState_(logSheet, 'pflogs');
}

function normalizeClockInput_(rawClock) {
  if (rawClock === null || rawClock === undefined) {
    return '';
  }
  let s = String(rawClock).trim();
  if (/^\d+\.0+$/.test(s)) {
    s = s.replace(/\.0+$/, '');
  }
  return s;
}

function cleanFieldValue_(val) {
  const s = String(val === null || val === undefined ? '' : val).trim();
  if (!s || s === '#N/A' || s === '#VALUE!' || s === '#REF!' || s === '#NAME?' || s === '#ERROR!') {
    return '';
  }
  return s;
}

function parseSheetDate_(rawVal, displayVal) {
  if (rawVal instanceof Date && !isNaN(rawVal.getTime())) {
    return new Date(rawVal.getFullYear(), rawVal.getMonth(), rawVal.getDate());
  }
  const disp = cleanFieldValue_(displayVal);
  if (!disp) {
    return null;
  }
  const parsed = new Date(disp);
  if (!isNaN(parsed.getTime())) {
    return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  }
  return null;
}

function parseIsoDateLocal_(isoStr) {
  const m = String(isoStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  const d = parseInt(m[3], 10);
  const dt = new Date(y, mo - 1, d);
  if (isNaN(dt.getTime()) || dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) {
    return null;
  }
  return dt;
}

function formatIsoDate_(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

function computeNextMonthCycle_(currentEffectiveIso) {
  const base = parseIsoDateLocal_(currentEffectiveIso) || new Date(2027, 0, 1);
  // Cutoff = end of currentEffectiveIso's month; next Effective = 1st of the following month
  const cutoff = new Date(base.getFullYear(), base.getMonth() + 1, 0);
  const effective = new Date(base.getFullYear(), base.getMonth() + 1, 1);
  return {
    cutoffDateIso: formatIsoDate_(cutoff),
    effectiveDateIso: formatIsoDate_(effective)
  };
}

function getPfCycleConfig_() {
  let saved = {};
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(CONFIG.CYCLE_PROP_KEY);
    if (raw) saved = JSON.parse(raw) || {};
  } catch (_) {}
  const cutoffIso = parseIsoDateLocal_(saved.cutoffDateIso) ? saved.cutoffDateIso : CONFIG.CYCLE_CUTOFF_ISO;
  const effectiveIso = parseIsoDateLocal_(saved.effectiveDateIso) ? saved.effectiveDateIso : CONFIG.CYCLE_EFFECTIVE_ISO;
  const portalOpen = saved.portalOpen === undefined ? true : Boolean(saved.portalOpen);
  const cutoffObj = parseIsoDateLocal_(cutoffIso);
  const effectiveObj = parseIsoDateLocal_(effectiveIso);
  return {
    cutoffDateIso: cutoffIso,
    cutoffDateLabel: cutoffObj ? formatDisplayDate_(cutoffObj) : '31-Jan-2027',
    effectiveDateIso: effectiveIso,
    effectiveDateLabel: effectiveObj ? formatDisplayDate_(effectiveObj) : CONFIG.EFFECTIVE_DATE_LABEL,
    portalOpen: portalOpen,
    updatedAt: String(saved.updatedAt || ''),
    lastArchivedBatch: String(saved.lastArchivedBatch || '')
  };
}

function getPfEffectiveDateLabel_() {
  return getPfCycleConfig_().effectiveDateLabel || CONFIG.EFFECTIVE_DATE_LABEL;
}

function getEndOfCurrentMonth_() {
  const cycle = getPfCycleConfig_();
  const cutoffObj = parseIsoDateLocal_(cycle.cutoffDateIso);
  if (cutoffObj) return cutoffObj;
  const todayStr = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
  const parts = todayStr.split('-');
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  return new Date(year, month, 0);
}

function formatDisplayDate_(dateObj) {
  return Utilities.formatDate(dateObj, Session.getScriptTimeZone(), 'dd-MMM-yyyy');
}

function getOrCreatePfBatchesSheet_(ss) {
  let sh = getPfBatchesSheetExisting_(ss);
  if (!sh) {
    sh = ss.insertSheet(resolveTabNameForCreate_(ss, CONFIG.BATCHES_SHEET_NAME, [CONFIG.BATCHES_SHEET_LEGACY]));
    const headers = [
      'Batch Effective Date',
      'SL',
      'Clock Number',
      'Employee Name',
      'Rank',
      'Joining Date',
      'Cutoff Date',
      'Submitted At',
      'Submission ID',
      'Status',
      'Decision Date'
    ];
    ensureSheetGridCapacity_(sh, 2, headers.length);
    sh.getRange(1, 1, 1, headers.length)
      .setValues([headers])
      .setBackground('#78350f')
      .setFontColor('#ffffff')
      .setFontWeight('bold')
      .setHorizontalAlignment('center')
      .setVerticalAlignment('center');
    sh.setRowHeight(1, 28);
    sh.setFrozenRows(1);
    const widths = [145, 55, 105, 200, 150, 110, 110, 165, 150, 105, 120];
    for (let c = 0; c < widths.length; c++) {
      sh.setColumnWidth(c + 1, widths[c]);
    }
    try { sh.setTabColor('#b45309'); } catch (_) {}
    trimSheetUnusedGrid_(sh, { minRows: 2, minCols: headers.length });
    applyManagedSheetAutoState_(sh, 'pfbatch');
  }
  return sh;
}

function getPfPendingClockMap_(ss) {
  const map = {};
  if (!ss) return map;
  const sh = getPfBatchesSheetExisting_(ss);
  if (!sh || sh.getLastRow() < 2) return map;
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 10).getDisplayValues();
  for (let i = 0; i < rows.length; i++) {
    const status = String(rows[i][9] || '').trim().toLowerCase();
    if (status !== 'pending') continue;
    const batchDate = String(rows[i][0] || '').trim();
    const clk = normalizeClockInput_(rows[i][2]);
    if (!clk) continue;
    map[clk] = batchDate;
    if (/^\d+$/.test(clk)) {
      const stripped = clk.replace(/^0+/, '') || '0';
      if (!map[stripped]) map[stripped] = batchDate;
    }
  }
  return map;
}

function findPendingBatchRecord_(ss, clock) {
  if (!ss) return null;
  const sh = getPfBatchesSheetExisting_(ss);
  if (!sh || sh.getLastRow() < 2) return null;
  const normTarget = normalizeClockInput_(clock);
  if (!normTarget) return null;
  const strippedTarget = /^\d+$/.test(normTarget) ? (normTarget.replace(/^0+/, '') || '0') : '';
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 10).getDisplayValues();
  let fallback = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const status = String(rows[i][9] || '').trim().toLowerCase();
    if (status !== 'pending') continue;
    const rowClk = normalizeClockInput_(rows[i][2]);
    if (!rowClk) continue;
    if (rowClk === normTarget) {
      return {
        row: 2 + i,
        batchDate: String(rows[i][0] || '').trim(),
        sl: String(rows[i][1] || '').trim(),
        clock: rowClk,
        status: 'Pending'
      };
    }
    if (!fallback && strippedTarget && /^\d+$/.test(rowClk) && (rowClk.replace(/^0+/, '') || '0') === strippedTarget) {
      fallback = {
        row: 2 + i,
        batchDate: String(rows[i][0] || '').trim(),
        sl: String(rows[i][1] || '').trim(),
        clock: rowClk,
        status: 'Pending'
      };
    }
  }
  return fallback;
}

function getInactiveGuardClockSet_(ss) {
  const set = {};
  if (!ss) return set;

  // Read Employment Status directly from the single Guards master tab
  const gmSheet = getGuardsMasterSheet_(ss);
  if (gmSheet) {
    const hdr = getGuardsMasterHeaderIndexMap_(gmSheet);
    const clockCol = hdr.map['clock number'] || hdr.map['clock no'] || hdr.map['clock'] || 2;
    const statusCol = hdr.map['employment status'] || hdr.map['guard status'] || hdr.map['active status'] || 0;
    if (statusCol >= 1 && gmSheet.getLastRow() >= 3) {
      const rowCount = gmSheet.getLastRow() - 2;
      const clks = gmSheet.getRange(3, clockCol, rowCount, 1).getDisplayValues();
      const sts = gmSheet.getRange(3, statusCol, rowCount, 1).getDisplayValues();
      for (let i = 0; i < rowCount; i++) {
        const sv = String(sts[i][0] || '').trim().toLowerCase();
        if (sv.indexOf('inactive') !== -1 || sv.indexOf('resign') !== -1) {
          const clk = normalizeClockInput_(clks[i][0]);
          if (!clk) continue;
          set[clk] = true;
          if (/^\d+$/.test(clk)) set[clk.replace(/^0+/, '') || '0'] = true;
        }
      }
    }
  }
  return set;
}

function handleGetPfManagerState_() {
  const ss = getPfSpreadsheet_();
  const cycle = getPfCycleConfig_();
  const destSheet = getPfListSheet_(ss);
  let listSubmittedCount = 0;
  if (destSheet) {
    const endRow = Math.min(CONFIG.DEST_END_ROW, destSheet.getMaxRows());
    if (endRow >= CONFIG.DEST_START_ROW) {
      const numRows = endRow - CONFIG.DEST_START_ROW + 1;
      const colB = destSheet.getRange(CONFIG.DEST_START_ROW, 2, numRows, 1).getDisplayValues();
      for (let i = 0; i < colB.length; i++) {
        if (normalizeClockInput_(colB[i][0])) listSubmittedCount++;
      }
    }
  }

  const batchMap = {};
  const batchOrder = [];
  let pendingTotal = 0;
  let heldTotal = 0;
  let approvedTotal = 0;

  const sh = getPfBatchesSheetExisting_(ss);
  if (sh && sh.getLastRow() >= 2) {
    const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 11).getDisplayValues();
    for (let i = 0; i < rows.length; i++) {
      const batchDate = String(rows[i][0] || '').trim() || 'Unknown';
      const statusRaw = String(rows[i][9] || '').trim() || 'Pending';
      const statusLow = statusRaw.toLowerCase();
      if (statusLow === 'pending') pendingTotal++;
      else if (statusLow === 'held') heldTotal++;
      else if (statusLow === 'approved') approvedTotal++;

      if (!batchMap[batchDate]) {
        batchMap[batchDate] = {
          batchDate: batchDate,
          pendingCount: 0,
          heldCount: 0,
          approvedCount: 0,
          totalCount: 0,
          cutoffDate: String(rows[i][6] || '').trim(),
          decisionDate: '',
          members: []
        };
        batchOrder.push(batchDate);
      }
      const b = batchMap[batchDate];
      b.totalCount++;
      if (statusLow === 'pending') b.pendingCount++;
      else if (statusLow === 'held') b.heldCount++;
      else if (statusLow === 'approved') b.approvedCount++;
      if (rows[i][10]) b.decisionDate = String(rows[i][10]).trim();
      b.members.push({
        row: 2 + i,
        sl: String(rows[i][1] || '').trim(),
        clock: normalizeClockInput_(rows[i][2]),
        name: String(rows[i][3] || '').trim(),
        rank: String(rows[i][4] || '').trim(),
        joiningDate: String(rows[i][5] || '').trim(),
        submittedAt: String(rows[i][7] || '').trim(),
        submissionId: String(rows[i][8] || '').trim(),
        status: statusRaw,
        decisionDate: String(rows[i][10] || '').trim()
      });
    }
  }

  const allBatches = batchOrder.map(function (k) { return batchMap[k]; }).reverse();
  const pendingBatches = allBatches.filter(function (b) { return b.pendingCount > 0 || b.heldCount > 0; });
  const approvedBatches = allBatches.filter(function (b) { return b.approvedCount > 0 && b.pendingCount === 0 && b.heldCount === 0; });

  return {
    ok: true,
    cycle: cycle,
    listSubmittedCount: listSubmittedCount,
    totalSlots: CONFIG.DEST_END_ROW - CONFIG.DEST_START_ROW + 1,
    hasArchivedBatches: batchOrder.length > 0,
    pendingTotal: pendingTotal,
    heldTotal: heldTotal,
    approvedTotal: approvedTotal,
    pendingBatches: pendingBatches,
    approvedBatches: approvedBatches,
    fetchedAt: Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm:ss a')
  };
}

function handleSavePfCycle_(payload) {
  const opts = payload || {};
  const current = getPfCycleConfig_();
  const nextCutoffIso = opts.cutoffDateIso ? String(opts.cutoffDateIso).trim() : current.cutoffDateIso;
  const nextEffectiveIso = opts.effectiveDateIso ? String(opts.effectiveDateIso).trim() : current.effectiveDateIso;
  if (!parseIsoDateLocal_(nextCutoffIso)) {
    return { ok: false, code: 'INVALID_DATE', message: 'Invalid Cutoff Date. Use YYYY-MM-DD format.' };
  }
  if (!parseIsoDateLocal_(nextEffectiveIso)) {
    return { ok: false, code: 'INVALID_DATE', message: 'Invalid Effective Date. Use YYYY-MM-DD format.' };
  }
  const portalOpen = opts.portalOpen === undefined ? current.portalOpen : Boolean(opts.portalOpen);
  const nowStr = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm a');

  PropertiesService.getScriptProperties().setProperty(
    CONFIG.CYCLE_PROP_KEY,
    JSON.stringify({
      cutoffDateIso: nextCutoffIso,
      effectiveDateIso: nextEffectiveIso,
      portalOpen: portalOpen,
      updatedAt: nowStr,
      lastArchivedBatch: current.lastArchivedBatch
    })
  );

  const stateRes = handleGetPfManagerState_();
  stateRes.message = 'PF cycle updated: Cutoff ' + stateRes.cycle.cutoffDateLabel + ', Effective ' + stateRes.cycle.effectiveDateLabel + ' (' + (portalOpen ? 'Open' : 'Closed') + ').';
  return stateRes;
}

function handleArchiveAndStartNextPfCycle_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const opts = payload || {};
    const ss = getPfSpreadsheet_();
    const destSheet = getPfListSheet_(ss);
    if (!destSheet) {
      return { ok: false, code: 'NOT_FOUND', message: 'PFList/List tab was not found.' };
    }

    const current = getPfCycleConfig_();
    const closingLabel = String(opts.closingBatchLabel || '').trim() || current.effectiveDateLabel;
    const batchSh = getOrCreatePfBatchesSheet_(ss);

    // Build lookup of latest Submission ID & timestamp from PFLogs/_SubmissionLogs
    const logMetaByClock = {};
    const logSheet = getPfLogsSheetExisting_(ss);
    if (logSheet && logSheet.getLastRow() >= 2) {
      const logRows = logSheet.getRange(2, 1, logSheet.getLastRow() - 1, 7).getDisplayValues();
      for (let i = 0; i < logRows.length; i++) {
        const clk = normalizeClockInput_(logRows[i][1]);
        if (!clk) continue;
        logMetaByClock[clk] = {
          submissionId: String(logRows[i][0] || '').trim(),
          submittedAt: String(logRows[i][6] || logRows[i][5] || '').trim()
        };
      }
    }

    // Build existing (batchDate|clock) set so re-running never duplicates
    const existingKeys = {};
    if (batchSh.getLastRow() >= 2) {
      const exRows = batchSh.getRange(2, 1, batchSh.getLastRow() - 1, 3).getDisplayValues();
      for (let i = 0; i < exRows.length; i++) {
        const k = String(exRows[i][0] || '').trim().toLowerCase() + '|' + normalizeClockInput_(exRows[i][2]);
        existingKeys[k] = true;
      }
    }

    // Read List tab rows (DEST_START_ROW..DEST_END_ROW)
    const numRows = CONFIG.DEST_END_ROW - CONFIG.DEST_START_ROW + 1;
    const lastCol = Math.min(Math.max(destSheet.getLastColumn(), 6), 12);
    const listHdr = destSheet.getRange(Math.max(1, CONFIG.DEST_START_ROW - 1), 1, 1, lastCol).getDisplayValues()[0];
    let nameCol = 2; // C
    let rankCol = 3; // D
    let joinCol = 4; // E
    for (let c = 0; c < listHdr.length; c++) {
      const hk = normalizeHeaderKey_(listHdr[c]);
      if (hk.indexOf('name') !== -1) nameCol = c;
      else if (hk.indexOf('rank') !== -1 || hk.indexOf('designation') !== -1) rankCol = c;
      else if (hk.indexOf('join') !== -1) joinCol = c;
    }

    const listDisp = destSheet.getRange(CONFIG.DEST_START_ROW, 1, numRows, lastCol).getDisplayValues();
    const toAppend = [];
    const closingLow = closingLabel.toLowerCase();
    for (let i = 0; i < listDisp.length; i++) {
      const clk = normalizeClockInput_(listDisp[i][1]);
      if (!clk) continue;
      const dedupeKey = closingLow + '|' + clk;
      if (existingKeys[dedupeKey]) continue;
      const emp = findEmployeeByClock_(ss, clk);
      const sl = String(listDisp[i][0] || (i + 1)).trim();
      const name = cleanFieldValue_(listDisp[i][nameCol]) || (emp ? emp.name : '');
      const rank = cleanFieldValue_(listDisp[i][rankCol]) || (emp ? emp.rank : '');
      const joinDate = cleanFieldValue_(listDisp[i][joinCol]) || (emp ? emp.joiningDate : '');
      const logMeta = logMetaByClock[clk] || { submissionId: '', submittedAt: '' };
      toAppend.push([
        closingLabel,
        sl,
        clk,
        name,
        rank,
        joinDate,
        String(opts.closingCutoffLabel || '').trim(),
        logMeta.submittedAt,
        logMeta.submissionId,
        'Pending',
        ''
      ]);
      existingKeys[dedupeKey] = true;
    }

    if (toAppend.length === 0 && opts.allowEmpty !== true) {
      return {
        ok: false,
        code: 'EMPTY_LIST',
        message: 'No submitted rows found in the List tab to archive.'
      };
    }

    if (toAppend.length > 0) {
      const startRow = Math.max(batchSh.getLastRow(), 1) + 1;
      ensureSheetGridCapacity_(batchSh, startRow + toAppend.length - 1, 11);
      batchSh.getRange(startRow, 3, toAppend.length, 1).setNumberFormat('@');
      batchSh.getRange(startRow, 1, toAppend.length, 11).setValues(toAppend)
        .setFontSize(9.5)
        .setVerticalAlignment('middle');
      batchSh.getRange(startRow, 10, toAppend.length, 1)
        .setBackground('#fef3c7')
        .setFontColor('#92400e')
        .setFontWeight('bold')
        .setHorizontalAlignment('center');
      batchSh.getRange(startRow, 2, toAppend.length, 2).setHorizontalAlignment('center');
      trimSheetUnusedGrid_(batchSh, { minRows: startRow + toAppend.length - 1, minCols: 11 });
      applyManagedSheetAutoState_(batchSh, 'pfbatch');
    }

    // Clear ONLY Column B (Clock) inside List so formulas in Columns C:G remain 100% intact
    destSheet.getRange(CONFIG.DEST_START_ROW, 2, numRows, 1).clearContent();

    // Update cycle dates: explicit values from UI if provided, else keep/advance cleanly
    const nextCutoffIso = parseIsoDateLocal_(opts.nextCutoffDateIso)
      ? String(opts.nextCutoffDateIso).trim()
      : (opts.autoAdvance ? computeNextMonthCycle_(current.effectiveDateIso).cutoffDateIso : current.cutoffDateIso);
    const nextEffectiveIso = parseIsoDateLocal_(opts.nextEffectiveDateIso)
      ? String(opts.nextEffectiveDateIso).trim()
      : (opts.autoAdvance ? computeNextMonthCycle_(current.effectiveDateIso).effectiveDateIso : current.effectiveDateIso);
    const nextOpen = opts.openPortal === undefined ? true : Boolean(opts.openPortal);
    const nowStr = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm a');

    PropertiesService.getScriptProperties().setProperty(
      CONFIG.CYCLE_PROP_KEY,
      JSON.stringify({
        cutoffDateIso: nextCutoffIso,
        effectiveDateIso: nextEffectiveIso,
        portalOpen: nextOpen,
        updatedAt: nowStr,
        lastArchivedBatch: closingLabel
      })
    );

    SpreadsheetApp.flush();

    const stateRes = handleGetPfManagerState_();
    stateRes.archivedCount = toAppend.length;
    stateRes.closingBatchLabel = closingLabel;
    stateRes.message = 'Archived ' + toAppend.length + ' guard(s) as PF Pending (Batch ' + closingLabel + '). List tab cleared and active cycle set to Cutoff ' + stateRes.cycle.cutoffDateLabel + ' → Effective ' + stateRes.cycle.effectiveDateLabel + '.';
    return stateRes;
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function appendApprovedToPfActivated_(ss, approvedEntries) {
  if (!approvedEntries || approvedEntries.length === 0) return { added: 0, skipped: 0 };
  let pfSheet = getPfActivatedSheet_(ss);
  if (!pfSheet) {
    pfSheet = ss.insertSheet(resolveTabNameForCreate_(ss, CONFIG.PF_ACTIVATED_SHEET_NAME, [CONFIG.PF_ACTIVATED_SHEET_LEGACY]));
    ensureSheetGridCapacity_(pfSheet, 4, 4);
    pfSheet.getRange(3, 1, 1, 4).setValues([['SL', 'Clock Number', 'Name', 'Rank']])
      .setBackground('#6b21a8')
      .setFontColor('#ffffff')
      .setFontWeight('bold');
    try { pfSheet.setTabColor('#9333ea'); } catch (_) {}
  }
  const lastRow = Math.max(pfSheet.getLastRow(), 3);
  const lastCol = Math.min(Math.max(pfSheet.getLastColumn(), 4), 10);
  const sampleRows = Math.min(lastRow, 10);
  const sample = pfSheet.getRange(1, 1, sampleRows, lastCol).getDisplayValues();
  let clockCol = 2; // 1-based Col B default
  let slCol = 1;
  let nameCol = 3;
  let rankCol = 4;
  let startRow = 4;

  for (let r = 0; r < sample.length; r++) {
    let found = false;
    for (let c = 0; c < sample[r].length; c++) {
      const lbl = String(sample[r][c] || '').trim().toLowerCase();
      if (lbl === 'clock' || lbl === 'clock number' || lbl === 'employee numbers') {
        clockCol = c + 1;
        startRow = r + 2;
        found = true;
      } else if (lbl === 'sl' || lbl === 'sl.') {
        slCol = c + 1;
      } else if (lbl.indexOf('name') !== -1) {
        nameCol = c + 1;
      } else if (lbl.indexOf('rank') !== -1 || lbl.indexOf('designation') !== -1) {
        rankCol = c + 1;
      }
    }
    if (found) break;
  }

  const existingSet = {};
  let maxSl = 0;
  let insertRow = startRow;
  if (pfSheet.getLastRow() >= startRow) {
    const existingCount = pfSheet.getLastRow() - startRow + 1;
    const scanCols = Math.max(slCol, clockCol);
    const existing = pfSheet.getRange(startRow, 1, existingCount, scanCols).getDisplayValues();
    for (let i = 0; i < existing.length; i++) {
      const slNum = parseInt(String(existing[i][slCol - 1] || '').trim(), 10);
      if (!isNaN(slNum) && slNum > maxSl) maxSl = slNum;
      const clk = normalizeClockInput_(existing[i][clockCol - 1]);
      if (clk) {
        existingSet[clk] = true;
        if (/^\d+$/.test(clk)) existingSet[clk.replace(/^0+/, '') || '0'] = true;
        insertRow = startRow + i + 1;
      }
    }
  }

  const writeCols = Math.max(lastCol, slCol, clockCol, nameCol, rankCol);
  const newRows = [];
  let skipped = 0;
  for (let i = 0; i < approvedEntries.length; i++) {
    const e = approvedEntries[i];
    const clk = normalizeClockInput_(e.clock);
    if (!clk) continue;
    const stripped = /^\d+$/.test(clk) ? (clk.replace(/^0+/, '') || '0') : '';
    if (existingSet[clk] || (stripped && existingSet[stripped])) {
      skipped++;
      continue;
    }
    const row = new Array(writeCols).fill('');
    if (slCol >= 1 && slCol <= writeCols) row[slCol - 1] = ++maxSl;
    if (clockCol >= 1 && clockCol <= writeCols) row[clockCol - 1] = clk;
    if (nameCol >= 1 && nameCol <= writeCols) row[nameCol - 1] = e.name || '';
    if (rankCol >= 1 && rankCol <= writeCols) row[rankCol - 1] = e.rank || '';
    newRows.push(row);
    existingSet[clk] = true;
    if (stripped) existingSet[stripped] = true;
  }

  if (newRows.length > 0) {
    ensureSheetGridCapacity_(pfSheet, insertRow + newRows.length - 1, writeCols);
    pfSheet.getRange(insertRow, clockCol, newRows.length, 1).setNumberFormat('@');
    pfSheet.getRange(insertRow, 1, newRows.length, writeCols).setValues(newRows);
    trimSheetUnusedGrid_(pfSheet, { minRows: insertRow + newRows.length - 1, minCols: writeCols });
    applyManagedSheetAutoState_(pfSheet, 'pfactive');
  }
  return { added: newRows.length, skipped: skipped };
}

function markApprovedInGuardsMaster_(ss, clockSet, strippedSet) {
  const gmSheet = getGuardsMasterSheet_(ss);
  if (!gmSheet || gmSheet.getLastRow() < 3) return 0;
  const rowCount = gmSheet.getLastRow() - 2;
  const clks = gmSheet.getRange(3, 2, rowCount, 1).getDisplayValues(); // Col B
  const pfRange = gmSheet.getRange(3, 7, rowCount, 2); // Col G (PF Status), Col H (PF Activated)
  const pfVals = pfRange.getDisplayValues();
  const pfBgs = pfRange.getBackgrounds();
  let updated = 0;

  for (let i = 0; i < rowCount; i++) {
    const clk = normalizeClockInput_(clks[i][0]);
    if (!clk) continue;
    const stripped = /^\d+$/.test(clk) ? (clk.replace(/^0+/, '') || '0') : '';
    if (clockSet[clk] || (stripped && strippedSet[stripped])) {
      pfVals[i][0] = 'PF Activated';
      pfVals[i][1] = 'Yes';
      pfBgs[i][0] = '#d1fae5';
      updated++;
    }
  }
  if (updated > 0) {
    pfRange.setValues(pfVals);
    gmSheet.getRange(3, 7, rowCount, 1).setBackgrounds(pfBgs.map(function (r) { return [r[0]]; }));
  }
  return updated;
}

function handleApprovePfBatch_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const opts = payload || {};
    const batchDate = String(opts.batchDate || '').trim();
    if (!batchDate) {
      return { ok: false, code: 'MISSING_BATCH', message: 'Select a pending batch to approve.' };
    }
    const holdArr = Array.isArray(opts.holdClocks) ? opts.holdClocks : [];
    const holdSet = {};
    for (let h = 0; h < holdArr.length; h++) {
      const c = normalizeClockInput_(holdArr[h]);
      if (c) holdSet[c] = true;
    }

    const ss = getPfSpreadsheet_();
    const sh = getPfBatchesSheetExisting_(ss);
    if (!sh || sh.getLastRow() < 2) {
      return { ok: false, code: 'NO_BATCHES', message: 'No pending PF batches found.' };
    }

    const rowCount = sh.getLastRow() - 1;
    const data = sh.getRange(2, 1, rowCount, 11).getDisplayValues();
    const decisionDate = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'dd-MMM-yyyy');
    const approvedEntries = [];
    const clockSet = {};
    const strippedSet = {};
    let heldCount = 0;
    let changed = false;

    const statusOut = [];
    const statusBgs = [];
    const statusColors = [];
    const decisionOut = [];

    for (let i = 0; i < rowCount; i++) {
      const rowBatch = String(data[i][0] || '').trim();
      const rowStatus = String(data[i][9] || '').trim() || 'Pending';
      const rowLow = rowStatus.toLowerCase();
      const clk = normalizeClockInput_(data[i][2]);
      let nextStatus = rowStatus;
      let nextDecision = String(data[i][10] || '').trim();

      if (rowBatch === batchDate && (rowLow === 'pending' || rowLow === 'held')) {
        if (holdSet[clk]) {
          nextStatus = 'Held';
          nextDecision = decisionDate;
          heldCount++;
          changed = true;
        } else {
          nextStatus = 'Approved';
          nextDecision = decisionDate;
          approvedEntries.push({
            clock: clk,
            name: String(data[i][3] || '').trim(),
            rank: String(data[i][4] || '').trim()
          });
          clockSet[clk] = true;
          if (/^\d+$/.test(clk)) strippedSet[clk.replace(/^0+/, '') || '0'] = true;
          changed = true;
        }
      }

      statusOut.push([nextStatus]);
      decisionOut.push([nextDecision]);
      const nLow = nextStatus.toLowerCase();
      if (nLow === 'approved') {
        statusBgs.push(['#d1fae5']);
        statusColors.push(['#065f46']);
      } else if (nLow === 'held') {
        statusBgs.push(['#fee2e2']);
        statusColors.push(['#991b1b']);
      } else {
        statusBgs.push(['#fef3c7']);
        statusColors.push(['#92400e']);
      }
    }

    if (!changed || approvedEntries.length === 0) {
      if (heldCount === 0) {
        return { ok: false, code: 'NOTHING_TO_APPROVE', message: 'No pending guards found in Batch ' + batchDate + '.' };
      }
    }

    sh.getRange(2, 10, rowCount, 1)
      .setValues(statusOut)
      .setBackgrounds(statusBgs)
      .setFontColors(statusColors)
      .setFontWeight('bold')
      .setHorizontalAlignment('center');
    sh.getRange(2, 11, rowCount, 1).setValues(decisionOut);

    const pfAddRes = appendApprovedToPfActivated_(ss, approvedEntries);
    const gmUpdated = markApprovedInGuardsMaster_(ss, clockSet, strippedSet);
    SpreadsheetApp.flush();

    try { syncGuardMasterActiveInactiveTabs_(ss); } catch (_) {}

    const stateRes = handleGetPfManagerState_();
    stateRes.approvedCount = approvedEntries.length;
    stateRes.heldCount = heldCount;
    stateRes.pfActivatedAdded = pfAddRes.added;
    stateRes.guardsMasterUpdated = gmUpdated;
    stateRes.message =
      'Approved ' + approvedEntries.length + ' guard(s) in Batch ' + batchDate +
      ' (PFactivated +' + pfAddRes.added + ', GuardsMaster updated: ' + gmUpdated +
      (heldCount > 0 ? ', Held: ' + heldCount : '') + ').';
    return stateRes;
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function handleUpdatePfBatchRowStatus_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const opts = payload || {};
    const batchDate = String(opts.batchDate || '').trim();
    const clock = normalizeClockInput_(opts.clock);
    const targetStatus = String(opts.status || '').trim();
    if (!batchDate || !clock || (targetStatus !== 'Pending' && targetStatus !== 'Held')) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Invalid batch row update.' };
    }
    const ss = getPfSpreadsheet_();
    const sh = getPfBatchesSheetExisting_(ss);
    if (!sh || sh.getLastRow() < 2) {
      return { ok: false, code: 'NO_BATCHES', message: 'PF_Batches tab is empty.' };
    }
    const rowCount = sh.getLastRow() - 1;
    const rows = sh.getRange(2, 1, rowCount, 10).getDisplayValues();
    let updated = false;
    for (let i = 0; i < rowCount; i++) {
      if (String(rows[i][0] || '').trim() === batchDate && normalizeClockInput_(rows[i][2]) === clock) {
        const curLow = String(rows[i][9] || '').toLowerCase();
        if (curLow === 'approved') continue;
        const cell = sh.getRange(2 + i, 10);
        cell.setValue(targetStatus)
          .setBackground(targetStatus === 'Held' ? '#fee2e2' : '#fef3c7')
          .setFontColor(targetStatus === 'Held' ? '#991b1b' : '#92400e')
          .setFontWeight('bold')
          .setHorizontalAlignment('center');
        updated = true;
        break;
      }
    }
    if (!updated) {
      return { ok: false, code: 'NOT_FOUND', message: 'Matching pending/held row not found.' };
    }
    const stateRes = handleGetPfManagerState_();
    stateRes.message = 'Updated ' + clock + ' to ' + targetStatus + '.';
    return stateRes;
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function calculateDatedifParts_(startDate, endDate) {
  const s = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const e = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
  if (e < s) {
    return null;
  }

  let years = e.getFullYear() - s.getFullYear();
  let months = e.getMonth() - s.getMonth();
  let days = e.getDate() - s.getDate();

  if (days < 0) {
    months -= 1;
    const prevMonthLastDay = new Date(e.getFullYear(), e.getMonth(), 0).getDate();
    days += prevMonthLastDay;
  }

  if (months < 0) {
    years -= 1;
    months += 12;
  }

  return {
    years: years,
    months: months,
    days: days,
    formatted: years + ' Y, ' + months + ' M & ' + days + ' D'
  };
}

function generateSubmissionId_(dateObj) {
  const datePart = Utilities.formatDate(dateObj, CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss');
  const randomPart = Utilities.getUuid().replace(/-/g, '').slice(0, 6).toUpperCase();
  return 'PF-' + datePart + '-' + randomPart;
}

function parseRequestBody_(e) {
  if (!e || !e.postData || !e.postData.contents) {
    return {};
  }
  try {
    return JSON.parse(e.postData.contents);
  } catch (err) {
    return {};
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ============================================================================
 * NOMINAL ROLL PERMANENT STORAGE (1 Tab per Client: "NR - <Client Name>")
 * Strict layout:
 *   Row 1: A1:D1 "Client Name: ..." (left)  | E1:E3 "G4S" (top-right)
 *   Row 2: A2:D2 "Client Address: ..." (left)
 *   Row 3: A3:D3 "Update Date: ..." (left)
 *   Row 4: A4:E4 "NOMINAL ROLL" (left)
 *   Row 5: A5:E5 Sl | Clock | Name | Rank | Remarks (all left-aligned)
 *   Rows 6..(5+N): data rows (all left-aligned, no Total Personnel row)
 *   Grid trimmed strictly to (5 + max(1, N) + 1) rows x 6 cols (1 extra each).
 * ========================================================================== */

const NR_SHEET_PREFIX_ = 'NR-';
const NR_SHEET_PREFIX_LEGACY_ = 'NR - ';
const NR_MAX_NAME_LEN_ = 90;
const NR_HEADER_ROWS_ = 5;
const NR_DATA_COLS_ = 5;

function nrSanitizeClientName_(raw) {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[:\\/?*\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NR_MAX_NAME_LEN_);
}

function nrSafeCellText_(raw) {
  const s = String(raw == null ? '' : raw)
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  if (!s) return '';
  if (/^[=+\-@]/.test(s)) return "'" + s;
  return s;
}

function nrStripLeadingQuote_(raw) {
  const s = String(raw == null ? '' : raw).trim();
  return s.startsWith("'") ? s.slice(1) : s;
}

function nrSheetNameForClient_(clientName) {
  const clean = nrSanitizeClientName_(clientName);
  if (!clean) return '';
  return (NR_SHEET_PREFIX_ + clean).slice(0, 99);
}

function nrIsNominalRollSheetName_(name) {
  const s = String(name || '');
  return s.indexOf(NR_SHEET_PREFIX_) === 0 || s.indexOf(NR_SHEET_PREFIX_LEGACY_) === 0;
}

function nrExtractClientFromSheetName_(name) {
  const s = String(name || '');
  if (s.indexOf(NR_SHEET_PREFIX_LEGACY_) === 0) return s.slice(NR_SHEET_PREFIX_LEGACY_.length).trim();
  if (s.indexOf(NR_SHEET_PREFIX_) === 0) return s.slice(NR_SHEET_PREFIX_.length).trim();
  return s.trim();
}

function nrIsRegisteredClientSheet_(sh) {
  if (!sh) return false;
  if (nrIsNominalRollSheetName_(sh.getName())) return true;
  const map = getTabIdMap_();
  return Boolean(map.nrClientIds && map.nrClientIds[String(sh.getSheetId())]);
}

function resolveNrSheet_(ss, targetName) {
  if (!ss || !targetName) return null;
  let sh = ss.getSheetByName(targetName);
  if (sh) {
    if (nrIsNominalRollSheetName_(sh.getName())) {
      registerNrClientSheetId_(sh, nrExtractClientFromSheetName_(sh.getName()));
    }
    return sh;
  }
  const slug = nrExtractClientFromSheetName_(targetName);
  if (!slug) return null;
  const alt1 = (NR_SHEET_PREFIX_ + slug).slice(0, 99);
  const alt2 = (NR_SHEET_PREFIX_LEGACY_ + slug).slice(0, 99);
  sh = ss.getSheetByName(alt1) || ss.getSheetByName(alt2);
  if (sh) {
    registerNrClientSheetId_(sh, slug);
    return sh;
  }
  const map = getTabIdMap_();
  const nrMap = map.nrClientIds || {};
  const ids = Object.keys(nrMap);
  const slugLower = slug.toLowerCase();
  for (let i = 0; i < ids.length; i++) {
    if (String(nrMap[ids[i]] || '').trim().toLowerCase() === slugLower) {
      const byId = findSheetById_(ss, ids[i]);
      if (byId) return byId;
    }
  }
  return null;
}

function nrFormatDisplayDate_(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return s;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const idx = parseInt(m[2], 10) - 1;
  return m[3] + '-' + (months[idx] || m[2]) + '-' + m[1];
}

function nrTrimSheetToSize_(sheet, targetRows, targetCols) {
  const wantRows = Math.max(NR_HEADER_ROWS_ + 2, Math.round(targetRows));
  const wantCols = Math.max(NR_DATA_COLS_ + 1, Math.round(targetCols));

  let maxRows = sheet.getMaxRows();
  if (maxRows < wantRows) {
    sheet.insertRowsAfter(maxRows, wantRows - maxRows);
  } else if (maxRows > wantRows) {
    sheet.deleteRows(wantRows + 1, maxRows - wantRows);
  }

  let maxCols = sheet.getMaxColumns();
  if (maxCols < wantCols) {
    sheet.insertColumnsAfter(maxCols, wantCols - maxCols);
  } else if (maxCols > wantCols) {
    sheet.deleteColumns(wantCols + 1, maxCols - wantCols);
  }
}

function nrParsePrefixedLine_(cellText, prefix) {
  const text = String(cellText || '').trim();
  const low = text.toLowerCase();
  const pLow = prefix.toLowerCase();
  if (low.indexOf(pLow) === 0) {
    return nrStripLeadingQuote_(text.slice(prefix.length).trim());
  }
  return nrStripLeadingQuote_(text);
}

function handleNominalRollList_() {
  const ss = getPfSpreadsheet_();
  const sheets = ss.getSheets();
  const clients = [];

  for (let i = 0; i < sheets.length; i++) {
    const sh = sheets[i];
    const name = sh.getName();
    if (!nrIsRegisteredClientSheet_(sh)) continue;

    let clientName = nrExtractClientFromSheetName_(name);
    const map = getTabIdMap_();
    if (map.nrClientIds && map.nrClientIds[String(sh.getSheetId())]) {
      clientName = map.nrClientIds[String(sh.getSheetId())];
    }
    let updateDate = '';
    let rowCount = 0;

    try {
      const lastRow = sh.getLastRow();
      if (lastRow >= 3) {
        const metaVals = sh.getRange(1, 1, 3, 1).getDisplayValues();
        const parsedClient = nrParsePrefixedLine_(metaVals[0][0], 'Client Name:');
        if (parsedClient && parsedClient !== '—') clientName = parsedClient;
        const parsedDate = nrParsePrefixedLine_(metaVals[2][0], 'Update Date:');
        if (parsedDate && parsedDate !== '—') updateDate = parsedDate;
      }
      if (lastRow >= NR_HEADER_ROWS_ + 1) {
        const dataVals = sh.getRange(NR_HEADER_ROWS_ + 1, 1, lastRow - NR_HEADER_ROWS_, NR_DATA_COLS_).getDisplayValues();
        for (let r = 0; r < dataVals.length; r++) {
          const hasAny = String(dataVals[r][1] || '').trim() ||
            String(dataVals[r][2] || '').trim() ||
            String(dataVals[r][3] || '').trim() ||
            String(dataVals[r][4] || '').trim();
          if (hasAny) rowCount++;
        }
      }
    } catch (_) {
      // Keep fallback metadata from tab name
    }

    clients.push({
      sheetName: name,
      clientName: clientName,
      updateDate: updateDate,
      rowCount: rowCount
    });
  }

  clients.sort(function(a, b) {
    return a.clientName.toLowerCase().localeCompare(b.clientName.toLowerCase());
  });

  return { ok: true, clients: clients };
}

function nrIsTextColumn_(label, key) {
  const s = String(label || '') + ' ' + String(key || '');
  return /clock|mobile|phone|contact|nid|bc |bcnumber|account|a\/c|code|id/i.test(s);
}

function nrDefaultWidthForColumn_(label, key) {
  const k = String(key || '').toLowerCase();
  if (k === 'sl') return 48;
  if (k === 'clock') return 110;
  if (k === 'name') return 240;
  if (k === 'rank') return 165;
  if (k === 'remarks') return 190;
  if (k === 'mobile') return 128;
  if (k === 'dob') return 112;
  if (/address/i.test(label)) return 230;
  if (/name|email/i.test(label)) return 175;
  if (/nid|bc |account/i.test(label)) return 145;
  return Math.min(200, Math.max(105, String(label || '').length * 9 + 28));
}

function nrMapHeaderToKey_(rawHeader) {
  const h = String(rawHeader || '').trim().toLowerCase().replace(/[\u2018\u2019'`]/g, '').replace(/\s+/g, ' ');
  if (h === 'sl' || h === 'sl.' || h === 'serial') return 'sl';
  if (h === 'clock' || h === 'clock no' || h === 'clock number') return 'clock';
  if (h === 'name' || h === 'employee name') return 'name';
  if (h === 'rank' || h === 'designation' || h === 'designation / rank') return 'rank';
  if (h === 'remarks' || h === 'remark' || h === 'note' || h === 'notes') return 'remarks';
  if (h === 'mobile#' || h === 'mobile no' || h === 'mobile number' || h === 'mobile' || h === 'phone') return 'mobile';
  if (h === 'dob' || h === 'date of birth' || h === 'birth date') return 'dob';
  if (h === 'joining date' || h === 'id card joining date') return 'joiningDate';
  if (h === 'blood group' || h === 'blood' || h === 'id card blood group') return 'bloodGroup';
  if (h === 'nid number' || h === 'nid' || h === 'id card nid') return 'nidNumber';
  if (h === 'home address' || h === 'address' || h === 'id card address') return 'homeAddress';
  return String(rawHeader || '').trim();
}

function handleNrGuardFields_(payload) {
  const rawClocks = Array.isArray(payload && payload.clocks) ? payload.clocks : [];
  const wantedExact = {};
  const wantedStripped = {};
  const hasFilter = rawClocks.length > 0;
  for (let i = 0; i < rawClocks.length; i++) {
    const v = nrClockVariants_(rawClocks[i]);
    if (!v.exact) continue;
    wantedExact[v.exact] = true;
    wantedStripped[v.stripped] = true;
  }

  const ss = getPfSpreadsheet_();
  const gmSheet = getGuardsMasterSheet_(ss);
  const guards = {};
  const colSet = {};
  const availableColumns = [];
  const skipNorms = {
    'sl': true, 'sl.': true, 'clock number': true, 'clock no': true, 'clock': true,
    'employee name': true, 'name': true, 'designation / rank': true, 'designation': true, 'rank': true,
    'passing out date': true, 'submission id': true, 'submitted at': true,
    'id card name': true, 'id card rank': true, 'id card updated at': true
  };

  function registerAvailable_(key, label) {
    const cleanLbl = String(label || key || '').replace(/^\[User Input\]\s*/i, '').trim();
    const norm = normalizeHeaderKey_(cleanLbl);
    if (!cleanLbl || skipNorms[norm] || colSet[norm] || /^column\s*\d+$/i.test(cleanLbl)) return;
    colSet[norm] = true;
    availableColumns.push({ key: key || cleanLbl, label: cleanLbl });
  }

  const tabUserMap = readIdUserDataByClock_(ss);

  if (gmSheet && gmSheet.getLastRow() >= 3) {
    const hdr = getGuardsMasterHeaderIndexMap_(gmSheet);
    const headerDisp = gmSheet.getRange(2, 1, 1, hdr.lastCol).getDisplayValues()[0];
    const clockCol = hdr.map['clock number'] || 2;
    const rowCount = gmSheet.getLastRow() - 2;
    const allDisp = gmSheet.getRange(3, 1, rowCount, hdr.lastCol).getDisplayValues();
    const allRaw = gmSheet.getRange(3, 1, rowCount, hdr.lastCol).getValues();
    const dateKeys = { 'joining date': true, 'date of birth': true };

    const activeMeta = [];
    for (let c = 0; c < hdr.lastCol; c++) {
      const label = cleanFieldValue_(headerDisp[c]);
      if (!label || /^column\s*\d+$/i.test(label)) continue;
      const norm = normalizeHeaderKey_(label);
      if (skipNorms[norm]) continue;
      const cleanLbl = label.replace(/^\[User Input\]\s*/i, '').trim();
      registerAvailable_(norm, cleanLbl);
      activeMeta.push({ colIdx: c, norm: norm, label: cleanLbl });
    }

    for (let r = 0; r < rowCount; r++) {
      const v = nrClockVariants_(allDisp[r][clockCol - 1]);
      if (!v.exact) continue;
      if (hasFilter && !wantedExact[v.exact] && !wantedStripped[v.stripped]) continue;

      const fields = [];
      for (let m = 0; m < activeMeta.length; m++) {
        const meta = activeMeta[m];
        let val = cleanFieldValue_(allDisp[r][meta.colIdx]);
        if (dateKeys[meta.norm] && allRaw[r][meta.colIdx] instanceof Date && !isNaN(allRaw[r][meta.colIdx].getTime())) {
          val = formatDisplayDate_(allRaw[r][meta.colIdx]);
        }
        if (val) {
          fields.push({ key: meta.norm, label: meta.label, value: val });
        }
      }

      const tabRec = lookupIdUserDataInMap_(tabUserMap, v.clock);
      if (tabRec && tabRec.userInput) {
        for (let u = 0; u < USER_INPUT_IDCARD_FIELDS_.length; u++) {
          const uf = USER_INPUT_IDCARD_FIELDS_[u];
          const normU = normalizeHeaderKey_(uf.tabHeader);
          if (skipNorms[normU]) continue;
          const valU = cleanFieldValue_(tabRec.userInput[uf.key]);
          if (valU) {
            registerAvailable_(normU, uf.tabHeader);
            fields.push({ key: normU, label: uf.tabHeader, value: valU });
          }
        }
      }

      guards[v.clock] = { fields: fields };
    }
  }

  return {
    ok: true,
    availableColumns: availableColumns,
    guards: guards
  };
}

function handleNominalRollGet_(payload) {
  const rawSheet = String((payload && payload.sheetName) || '').trim();
  const rawClient = nrSanitizeClientName_((payload && payload.clientName) || '');
  const targetName = rawSheet || (rawClient ? nrSheetNameForClient_(rawClient) : '');

  if (!targetName) {
    return { ok: false, code: 'INVALID_CLIENT', message: 'Invalid Nominal Roll client tab.' };
  }

  const ss = getPfSpreadsheet_();
  const sh = resolveNrSheet_(ss, targetName);
  if (!sh || !nrIsRegisteredClientSheet_(sh)) {
    return { ok: false, code: 'NOT_FOUND', message: 'Saved Nominal Roll not found for this client.' };
  }

  const fallbackClient = nrExtractClientFromSheetName_(sh.getName());
  let clientName = fallbackClient;
  let clientAddress = '';
  let updateDate = '';
  const rows = [];

  const lastRow = sh.getLastRow();
  const lastCol = Math.max(NR_DATA_COLS_, sh.getLastColumn());
  if (lastRow >= 3) {
    const metaVals = sh.getRange(1, 1, 3, 1).getDisplayValues();
    const cName = nrParsePrefixedLine_(metaVals[0][0], 'Client Name:');
    const cAddr = nrParsePrefixedLine_(metaVals[1][0], 'Client Address:');
    const uDate = nrParsePrefixedLine_(metaVals[2][0], 'Update Date:');
    if (cName && cName !== '—') clientName = cName;
    if (cAddr && cAddr !== '—') clientAddress = cAddr;
    if (uDate && uDate !== '—') updateDate = uDate;
  }

  // Dynamically read Row 5 headers (ignore trailing blank columns)
  const columns = [];
  if (lastRow >= NR_HEADER_ROWS_) {
    const hdrVals = sh.getRange(NR_HEADER_ROWS_, 1, 1, lastCol).getDisplayValues()[0];
    let effectiveCols = 0;
    for (let c = 0; c < hdrVals.length; c++) {
      const h = nrStripLeadingQuote_(hdrVals[c]);
      if (h) effectiveCols = c + 1;
    }
    if (effectiveCols < 4) effectiveCols = NR_DATA_COLS_;
    for (let c = 0; c < effectiveCols; c++) {
      const lbl = nrStripLeadingQuote_(hdrVals[c]) || (c === 0 ? 'Sl' : c === 1 ? 'Clock' : c === 2 ? 'Name' : c === 3 ? 'Rank' : 'Col ' + (c + 1));
      columns.push({ key: nrMapHeaderToKey_(lbl), label: lbl });
    }
  } else {
    columns.push(
      { key: 'sl', label: 'Sl' },
      { key: 'clock', label: 'Clock' },
      { key: 'name', label: 'Name' },
      { key: 'rank', label: 'Rank' },
      { key: 'remarks', label: 'Remarks' }
    );
  }

  if (lastRow >= NR_HEADER_ROWS_ + 1) {
    const colCount = columns.length;
    const dataVals = sh.getRange(NR_HEADER_ROWS_ + 1, 1, lastRow - NR_HEADER_ROWS_, colCount).getDisplayValues();
    for (let r = 0; r < dataVals.length; r++) {
      let hasAny = false;
      const obj = { clock: '', name: '', rank: '', remarks: '', extra: {} };
      for (let c = 0; c < colCount; c++) {
        const col = columns[c];
        const val = nrStripLeadingQuote_(dataVals[r][c]);
        if (val && col.key !== 'sl') hasAny = true;
        if (col.key === 'sl') continue;
        if (col.key === 'clock') obj.clock = val;
        else if (col.key === 'name') obj.name = val;
        else if (col.key === 'rank') obj.rank = val;
        else if (col.key === 'remarks') obj.remarks = val;
        else if (val) {
          obj.extra[col.key] = val;
          obj.extra[col.label] = val;
        }
      }
      if (!hasAny) continue;
      rows.push(obj);
    }
  }

  return {
    ok: true,
    record: {
      sheetName: targetName,
      clientName: clientName,
      clientAddress: clientAddress,
      updateDate: updateDate,
      columns: columns,
      rows: rows
    }
  };
}

function handleNominalRollSave_(payload) {
  const clientName = nrSanitizeClientName_(payload && payload.clientName);
  if (!clientName) {
    return { ok: false, code: 'CLIENT_REQUIRED', message: 'Client Name is required before saving.' };
  }

  const clientAddress = nrSafeCellText_(payload && payload.clientAddress);
  const updateDateRaw = String((payload && payload.updateDate) || '').trim();
  const updateDateDisplay = nrFormatDisplayDate_(updateDateRaw) || Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'dd-MMM-yyyy');

  // Resolve columns dynamically (default to classic 5-col layout if omitted)
  const rawCols = Array.isArray(payload && payload.columns) ? payload.columns : [];
  const activeCols = [];
  if (rawCols.length >= 4) {
    for (let c = 0; c < rawCols.length; c++) {
      const col = rawCols[c] || {};
      const key = String(col.key || '').trim();
      const label = nrSafeCellText_(col.label || key);
      if (!key && !label) continue;
      activeCols.push({ key: key || nrMapHeaderToKey_(label), label: label || key });
    }
  }
  if (activeCols.length < 4) {
    activeCols.length = 0;
    activeCols.push(
      { key: 'sl', label: 'Sl' },
      { key: 'clock', label: 'Clock' },
      { key: 'name', label: 'Name' },
      { key: 'rank', label: 'Rank' },
      { key: 'remarks', label: 'Remarks' }
    );
  }
  const dataCols = activeCols.length;

  const inputRows = Array.isArray(payload && payload.rows) ? payload.rows : [];
  const cleanRows = [];
  for (let i = 0; i < inputRows.length; i++) {
    const r = inputRows[i] || {};
    const extraObj = (r.extra && typeof r.extra === 'object') ? r.extra : {};
    const clock = nrStripLeadingQuote_(r.clock).replace(/[\r\n\t]+/g, ' ').trim();
    const name = nrSafeCellText_(r.name);
    const rank = nrSafeCellText_(r.rank);
    const remarks = nrSafeCellText_(r.remarks);
    if (!clock && !name && !rank && !remarks) continue;

    const rowArr = [];
    for (let c = 0; c < dataCols; c++) {
      const col = activeCols[c];
      if (col.key === 'sl') rowArr.push(cleanRows.length + 1);
      else if (col.key === 'clock') rowArr.push(clock);
      else if (col.key === 'name') rowArr.push(name);
      else if (col.key === 'rank') rowArr.push(rank);
      else if (col.key === 'remarks') rowArr.push(remarks);
      else {
        const rawVal = r[col.key] !== undefined ? r[col.key] : (extraObj[col.key] !== undefined ? extraObj[col.key] : extraObj[col.label]);
        rowArr.push(nrSafeCellText_(rawVal));
      }
    }
    cleanRows.push(rowArr);
  }

  if (cleanRows.length === 0) {
    return { ok: false, code: 'EMPTY_ROWS', message: 'Add at least one guard before saving.' };
  }

  const sheetName = nrSheetNameForClient_(clientName);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getPfSpreadsheet_();
    let sheet = resolveNrSheet_(ss, sheetName);
    const created = !sheet;
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    } else {
      const existingFilter = sheet.getFilter();
      if (existingFilter) existingFilter.remove();
      const prevMaxRows = sheet.getMaxRows();
      const prevMaxCols = sheet.getMaxColumns();
      if (prevMaxRows >= 1 && prevMaxCols >= 1) {
        const fullRange = sheet.getRange(1, 1, prevMaxRows, prevMaxCols);
        fullRange.breakApart();
        fullRange.clear();
      }
    }

    const usedRows = NR_HEADER_ROWS_ + cleanRows.length;
    const targetRows = usedRows + 1;   // Strictly 1 extra row
    const targetCols = dataCols + 1;   // Strictly 1 extra column
    nrTrimSheetToSize_(sheet, targetRows, targetCols);

    sheet.setFrozenRows(NR_HEADER_ROWS_);

    // Dynamic column widths (+ compact blank extra col)
    for (let c = 0; c < dataCols; c++) {
      sheet.setColumnWidth(c + 1, nrDefaultWidthForColumn_(activeCols[c].label, activeCols[c].key));
    }
    sheet.setColumnWidth(targetCols, 28);

    // Header block (Rows 1-3): left-aligned client info across A..(last-1), top-right G4S mark in last data col
    const metaCols = Math.max(1, dataCols - 1);
    sheet.getRange(1, 1, 1, metaCols).merge().setValue('Client Name: ' + nrSafeCellText_(clientName));
    sheet.getRange(2, 1, 1, metaCols).merge().setValue('Client Address: ' + (clientAddress || '—'));
    sheet.getRange(3, 1, 1, metaCols).merge().setValue('Update Date: ' + nrSafeCellText_(updateDateDisplay));
    sheet.getRange(1, dataCols, 3, 1).merge().setValue('G4S');

    sheet.getRange(1, 1, 3, metaCols)
      .setFontFamily('Calibri')
      .setFontColor('#0F172A')
      .setBackground('#FFFFFF')
      .setHorizontalAlignment('left')
      .setVerticalAlignment('middle')
      .setWrap(true);
    sheet.getRange(1, 1).setFontSize(12).setFontWeight('bold');
    sheet.getRange(2, 1, 2, 1).setFontSize(10.5).setFontWeight('normal');

    sheet.getRange(1, dataCols, 3, 1)
      .setFontFamily('Calibri')
      .setFontSize(16)
      .setFontWeight('bold')
      .setFontColor('#D91B24')
      .setBackground('#FFFFFF')
      .setHorizontalAlignment('right')
      .setVerticalAlignment('middle');

    sheet.setRowHeight(1, 24);
    sheet.setRowHeight(2, 26);
    sheet.setRowHeight(3, 24);

    // Row 4: Title banner (left-aligned)
    sheet.getRange(4, 1, 1, dataCols).merge().setValue('NOMINAL ROLL')
      .setFontFamily('Calibri')
      .setFontSize(12.5)
      .setFontWeight('bold')
      .setFontColor('#0F172A')
      .setBackground('#E2E8F0')
      .setHorizontalAlignment('left')
      .setVerticalAlignment('middle')
      .setBorder(true, true, true, true, false, false, '#0F172A', SpreadsheetApp.BorderStyle.SOLID);
    sheet.setRowHeight(4, 26);

    // Row 5: Table column headers (ALL left-aligned)
    const headerRange = sheet.getRange(5, 1, 1, dataCols);
    headerRange.setValues([activeCols.map(function (c) { return c.label; })])
      .setFontFamily('Calibri')
      .setFontSize(10.5)
      .setFontWeight('bold')
      .setFontColor('#FFFFFF')
      .setBackground('#0F172A')
      .setHorizontalAlignment('left')
      .setVerticalAlignment('middle')
      .setWrap(true)
      .setBorder(true, true, true, true, true, false, '#0F172A', SpreadsheetApp.BorderStyle.SOLID);
    sheet.setRowHeight(5, 26);

    // Force text format '@' on numeric-looking text columns (Clock, Mobile#, NID, BC, Account No, etc.)
    for (let c = 0; c < dataCols; c++) {
      if (nrIsTextColumn_(activeCols[c].label, activeCols[c].key)) {
        sheet.getRange(6, c + 1, cleanRows.length, 1).setNumberFormat('@');
      }
    }

    const dataRange = sheet.getRange(6, 1, cleanRows.length, dataCols);
    dataRange.setValues(cleanRows);
    dataRange
      .setFontFamily('Calibri')
      .setFontSize(10)
      .setFontColor('#0F172A')
      .setHorizontalAlignment('left')
      .setVerticalAlignment('middle')
      .setWrap(true)
      .setBorder(true, true, true, true, true, true, '#94A3B8', SpreadsheetApp.BorderStyle.SOLID);

    const rowBgs = [];
    for (let i = 0; i < cleanRows.length; i++) {
      const bg = i % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
      const bgRow = [];
      for (let c = 0; c < dataCols; c++) bgRow.push(bg);
      rowBgs.push(bgRow);
    }
    dataRange.setBackgrounds(rowBgs);
    sheet.getRange(6, 1, cleanRows.length, 1).setFontWeight('bold');
    sheet.setRowHeights(6, cleanRows.length, 22);

    // Cleanly keep the 1 extra row & 1 extra column completely blank and compact
    sheet.setRowHeight(targetRows, 20);
    sheet.getRange(5, 1, 1, dataCols).createFilter();
    try { sheet.setTabColor('#7c3aed'); } catch (_) {}
    registerNrClientSheetId_(sheet, clientName);
    applyManagedSheetAutoState_(sheet, 'nr_client');

    return {
      ok: true,
      created: created,
      sheetName: sheet.getName(),
      clientName: clientName,
      updateDate: updateDateDisplay,
      columnCount: dataCols,
      rowCount: cleanRows.length,
      totalRows: targetRows,
      totalCols: targetCols,
      message: (created ? 'Saved new Nominal Roll: ' : 'Updated Nominal Roll: ') + clientName
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function handleNominalRollDelete_(payload) {
  const rawSheet = String((payload && payload.sheetName) || '').trim();
  const rawClient = nrSanitizeClientName_((payload && payload.clientName) || '');
  const targetName = rawSheet || (rawClient ? nrSheetNameForClient_(rawClient) : '');

  if (!targetName) {
    return { ok: false, code: 'FORBIDDEN_TAB', message: 'Only saved Nominal Roll tabs can be deleted.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getPfSpreadsheet_();
    const sh = resolveNrSheet_(ss, targetName);
    if (!sh) {
      return { ok: false, code: 'NOT_FOUND', message: 'Saved Nominal Roll tab not found.' };
    }
    if (!nrIsRegisteredClientSheet_(sh)) {
      return { ok: false, code: 'FORBIDDEN_TAB', message: 'Only saved Nominal Roll tabs can be deleted.' };
    }
    if (ss.getSheets().length <= 1) {
      return { ok: false, code: 'LAST_SHEET', message: 'Cannot delete the only tab in the spreadsheet.' };
    }
    const deletedName = sh.getName();
    ss.deleteSheet(sh);
    return {
      ok: true,
      deletedSheet: deletedName,
      message: 'Deleted saved Nominal Roll: ' + nrExtractClientFromSheetName_(deletedName)
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function handleUpsertGuardsMaster_(payload) {
  const inputEntries = Array.isArray(payload && payload.entries) ? payload.entries : [];
  if (inputEntries.length === 0) {
    return { ok: false, code: 'EMPTY_ENTRIES', message: 'Provide at least one guard entry.' };
  }

  const cleanEntries = [];
  for (let i = 0; i < inputEntries.length; i++) {
    const item = inputEntries[i] || {};
    const clock = normalizeClockInput_(item.clock);
    const name = nrSafeCellText_(item.name);
    const rank = nrSafeCellText_(item.rank);
    if (!clock) continue;
    cleanEntries.push({ clock: clock, name: name, rank: rank });
  }
  if (cleanEntries.length === 0) {
    return { ok: false, code: 'NO_VALID_CLOCKS', message: 'No valid Clock Numbers provided.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getPfSpreadsheet_();
    let gmSheet = getGuardsMasterRawSheet_(ss);
    if (!gmSheet || gmSheet.getLastRow() < 2) {
      buildGuardsMasterTab_({});
      gmSheet = getGuardsMasterRawSheet_(ss);
    }
    if (!gmSheet) {
      return { ok: false, code: 'GM_MISSING', message: 'Guards tab could not be found.' };
    }

    const info = getGuardsMasterHeaderIndexMap_(gmSheet);
    const hMap = info.map;
    const slCol = hMap['sl'] || 1;
    const clockCol = hMap['clock number'] || 2;
    const nameCol = hMap['name'] || 3;
    const rankCol = hMap['rank'] || 4;
    const sourcesCol = hMap['sources'] || 0;
    const totalCols = Math.max(info.lastCol, clockCol, nameCol, rankCol, sourcesCol);

    const lastRow = gmSheet.getLastRow();
    const rowByClock = {};
    const rowByStripped = {};
    let maxSl = 0;

    if (lastRow >= 3) {
      const scanCols = Math.max(slCol, clockCol);
      const existingVals = gmSheet.getRange(3, 1, lastRow - 2, scanCols).getDisplayValues();
      for (let i = 0; i < existingVals.length; i++) {
        const rowNum = 3 + i;
        const slNum = parseInt(String(existingVals[i][slCol - 1] || '').trim(), 10);
        if (!isNaN(slNum) && slNum > maxSl) maxSl = slNum;

        const clk = normalizeClockInput_(existingVals[i][clockCol - 1]);
        if (!clk) continue;
        if (!rowByClock[clk]) rowByClock[clk] = rowNum;
        if (/^\d+$/.test(clk)) {
          const stripped = clk.replace(/^0+/, '') || '0';
          if (!rowByStripped[stripped]) rowByStripped[stripped] = rowNum;
        }
      }
    }

    let updatedCount = 0;
    let addedCount = 0;
    let nextRow = Math.max(lastRow, 2) + 1;

    for (let j = 0; j < cleanEntries.length; j++) {
      const e = cleanEntries[j];
      const stripped = /^\d+$/.test(e.clock) ? (e.clock.replace(/^0+/, '') || '0') : '';
      const existingRow = rowByClock[e.clock] || (stripped ? rowByStripped[stripped] : 0);

      if (existingRow) {
        if (e.name) gmSheet.getRange(existingRow, nameCol).setValue(e.name);
        if (e.rank) gmSheet.getRange(existingRow, rankCol).setValue(e.rank);
        updatedCount++;
      } else {
        const rowVals = new Array(totalCols).fill('');
        rowVals[slCol - 1] = ++maxSl;
        rowVals[clockCol - 1] = e.clock;
        rowVals[nameCol - 1] = e.name;
        rowVals[rankCol - 1] = e.rank;
        if (sourcesCol) rowVals[sourcesCol - 1] = 'Nominal Roll';

        ensureSheetGridCapacity_(gmSheet, nextRow, totalCols);
        gmSheet.getRange(nextRow, clockCol).setNumberFormat('@');
        gmSheet.getRange(nextRow, 1, 1, totalCols).setValues([rowVals]);
        rowByClock[e.clock] = nextRow;
        if (stripped) rowByStripped[stripped] = nextRow;
        nextRow++;
        addedCount++;
      }
    }

    trimSheetUnusedGrid_(gmSheet, { minRows: Math.max(nextRow - 1, 3), minCols: totalCols });
    applyManagedSheetAutoState_(gmSheet, 'guards');
    nrRemoveUserSavedGuardsMatchingMaster_(ss);

    try {
      syncGuardMasterActiveInactiveTabs_(ss);
    } catch (_) {}

    return {
      ok: true,
      added: addedCount,
      updated: updatedCount,
      total: cleanEntries.length,
      message: 'GuardsMaster updated: ' + addedCount + ' added, ' + updatedCount + ' updated.'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function handleNominalRollUpdateMeta_(payload) {
  const oldSheetName = String((payload && payload.sheetName) || '').trim();
  if (!oldSheetName) {
    return { ok: false, code: 'FORBIDDEN_TAB', message: 'Invalid Nominal Roll client tab.' };
  }

  const newClientName = nrSanitizeClientName_(payload && payload.clientName);
  if (!newClientName) {
    return { ok: false, code: 'CLIENT_REQUIRED', message: 'Client Name is required.' };
  }
  const newClientAddress = nrSafeCellText_(payload && payload.clientAddress);
  const newSheetName = nrSheetNameForClient_(newClientName);
  const todayDisplay = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'dd-MMM-yyyy');

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getPfSpreadsheet_();
    const sh = resolveNrSheet_(ss, oldSheetName);
    if (!sh) {
      return { ok: false, code: 'NOT_FOUND', message: 'Saved Nominal Roll tab not found.' };
    }
    if (!nrIsRegisteredClientSheet_(sh)) {
      return { ok: false, code: 'FORBIDDEN_TAB', message: 'Invalid Nominal Roll client tab.' };
    }

    const actualOldName = sh.getName();
    if (nrIsNominalRollSheetName_(actualOldName) && newSheetName !== actualOldName) {
      const collision = resolveNrSheet_(ss, newSheetName);
      if (collision && collision.getSheetId() !== sh.getSheetId()) {
        return { ok: false, code: 'NAME_EXISTS', message: 'Another client with this name already exists.' };
      }
      sh.setName(newSheetName);
    }
    registerNrClientSheetId_(sh, newClientName);

    sh.getRange('A1').setValue('Client Name: ' + nrSafeCellText_(newClientName));
    sh.getRange('A2').setValue('Client Address: ' + (newClientAddress || '—'));
    sh.getRange('A3').setValue('Update Date: ' + todayDisplay);

    return {
      ok: true,
      sheetName: newSheetName,
      oldSheetName: oldSheetName,
      clientName: newClientName,
      clientAddress: newClientAddress,
      updateDate: todayDisplay,
      message: 'Updated client: ' + newClientName
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* =========================================================
 * NOMINAL ROLL — USER SAVED GUARDS (Nominal Roll Only)
 * ========================================================= */

const NR_USER_GUARDS_TAB_ = 'NRGuards';
const NR_USER_GUARDS_LEGACY_ = 'User Saved Guards';

function nrClockVariants_(rawClock) {
  const cleaned = nrStripLeadingQuote_(normalizeClockInput_(rawClock)).trim();
  if (!cleaned) return { clock: '', exact: '', stripped: '' };
  const exact = cleaned.toLowerCase();
  const stripped = /^\d+$/.test(exact) ? (exact.replace(/^0+/, '') || '0') : exact;
  return { clock: cleaned, exact: exact, stripped: stripped };
}

function nrGetMasterClockSets_(ss) {
  const exact = {};
  const stripped = {};
  const gmSheet = getGuardsMasterSheet_(ss);
  if (gmSheet) {
    const info = getGuardsMasterHeaderIndexMap_(gmSheet);
    const clockCol = info.map['clock number'] || 2;
    const lastRow = gmSheet.getLastRow();
    if (lastRow >= 3) {
      const vals = gmSheet.getRange(3, clockCol, lastRow - 2, 1).getDisplayValues();
      for (let i = 0; i < vals.length; i++) {
        const v = nrClockVariants_(vals[i][0]);
        if (!v.exact) continue;
        exact[v.exact] = true;
        stripped[v.stripped] = true;
      }
    }
    return { exact: exact, stripped: stripped };
  }

  const dataSheet = getPfSourceDataSheet_(ss);
  if (dataSheet && dataSheet.getLastRow() >= 2) {
    const lastRow = Math.min(dataSheet.getLastRow(), 280);
    const vals = dataSheet.getRange(2, 2, lastRow - 1, 3).getDisplayValues();
    for (let i = 0; i < vals.length; i++) {
      const v = nrClockVariants_(vals[i][0]);
      const rank = cleanFieldValue_(vals[i][2]);
      if (!v.exact) {
        if (rank === 'Grand Total') break;
        continue;
      }
      exact[v.exact] = true;
      stripped[v.stripped] = true;
    }
  }
  return { exact: exact, stripped: stripped };
}

function nrMasterContainsClock_(masterSets, rawClock) {
  const v = nrClockVariants_(rawClock);
  if (!v.exact) return false;
  return Boolean(masterSets.exact[v.exact] || masterSets.stripped[v.stripped]);
}

function nrReadUserSavedGuards_(ss) {
  const sh = resolveSheetByAliases_(ss, NR_USER_GUARDS_TAB_, [NR_USER_GUARDS_LEGACY_]);
  if (!sh || sh.getLastRow() < 2) return [];
  const lastRow = sh.getLastRow();
  const vals = sh.getRange(2, 1, lastRow - 1, 4).getDisplayValues();
  const list = [];
  const seen = {};
  for (let i = 0; i < vals.length; i++) {
    const v = nrClockVariants_(vals[i][0]);
    if (!v.exact || seen[v.exact]) continue;
    seen[v.exact] = true;
    const name = nrStripLeadingQuote_(vals[i][1]).trim();
    const designation = nrStripLeadingQuote_(vals[i][2]).trim();
    const savedAt = nrStripLeadingQuote_(vals[i][3]).trim();
    list.push({
      clock: v.clock,
      name: name,
      designation: designation,
      rank: designation,
      savedAt: savedAt
    });
  }
  return list;
}

function nrTrimExactSheetToSize_(sheet, targetRows, targetCols) {
  const wantRows = Math.max(2, Math.round(targetRows));
  const wantCols = Math.max(2, Math.round(targetCols));

  const maxRows = sheet.getMaxRows();
  if (maxRows < wantRows) {
    sheet.insertRowsAfter(maxRows, wantRows - maxRows);
  } else if (maxRows > wantRows) {
    sheet.deleteRows(wantRows + 1, maxRows - wantRows);
  }

  const maxCols = sheet.getMaxColumns();
  if (maxCols < wantCols) {
    sheet.insertColumnsAfter(maxCols, wantCols - maxCols);
  } else if (maxCols > wantCols) {
    sheet.deleteColumns(wantCols + 1, maxCols - wantCols);
  }
}

function nrWriteUserSavedGuards_(ss, list) {
  let sh = resolveSheetByAliases_(ss, NR_USER_GUARDS_TAB_, [NR_USER_GUARDS_LEGACY_]);
  const items = Array.isArray(list) ? list : [];

  if (!sh) {
    sh = ss.insertSheet(NR_USER_GUARDS_TAB_);
  }

  sh.clear();
  const targetRows = 1 + items.length + 1; // Header + items + strictly 1 extra row
  const targetCols = 4 + 1;                // 4 data cols + strictly 1 extra column (Col E)
  nrTrimExactSheetToSize_(sh, targetRows, targetCols);

  const headerRange = sh.getRange(1, 1, 1, 4);
  headerRange
    .setValues([['Clock', 'Name', 'Designation', 'Saved At']])
    .setFontFamily('Calibri')
    .setFontSize(10.5)
    .setFontWeight('bold')
    .setFontColor('#ffffff')
    .setBackground('#155e75')
    .setHorizontalAlignment('left')
    .setVerticalAlignment('middle');
  sh.setRowHeight(1, 24);
  sh.setFrozenRows(1);

  if (items.length > 0) {
    const rows = items.map(function (item) {
      return [
        nrStripLeadingQuote_(item.clock).trim(),
        nrSafeCellText_(item.name),
        nrSafeCellText_(item.designation || item.rank),
        nrSafeCellText_(item.savedAt)
      ];
    });
    const dataRange = sh.getRange(2, 1, rows.length, 4);
    sh.getRange(2, 1, rows.length, 1).setNumberFormat('@');
    dataRange
      .setValues(rows)
      .setFontFamily('Calibri')
      .setFontSize(10)
      .setVerticalAlignment('middle')
      .setHorizontalAlignment('left')
      .setBorder(true, true, true, true, true, true, '#cbd5e1', SpreadsheetApp.BorderStyle.SOLID);
    for (let r = 0; r < rows.length; r++) {
      sh.setRowHeight(2 + r, 21);
    }
  }

  sh.setRowHeight(targetRows, 20);
  sh.setColumnWidth(1, 115);
  sh.setColumnWidth(2, 230);
  sh.setColumnWidth(3, 180);
  sh.setColumnWidth(4, 165);
  sh.setColumnWidth(5, 28); // Strictly 1 extra compact blank column
  try { sh.setTabColor('#0891b2'); } catch (_) {}
  applyManagedSheetAutoState_(sh, 'nrguards');
  return sh;
}

function nrRemoveUserSavedGuardsMatchingMaster_(ss) {
  const sh = resolveSheetByAliases_(ss, NR_USER_GUARDS_TAB_, [NR_USER_GUARDS_LEGACY_]);
  if (!sh || sh.getLastRow() < 2) return 0;

  const masterSets = nrGetMasterClockSets_(ss);
  const current = nrReadUserSavedGuards_(ss);
  const kept = [];
  let removed = 0;

  for (let i = 0; i < current.length; i++) {
    if (nrMasterContainsClock_(masterSets, current[i].clock)) {
      removed++;
    } else {
      kept.push(current[i]);
    }
  }

  if (removed > 0) {
    nrWriteUserSavedGuards_(ss, kept);
  }
  return removed;
}

function handleNrUserGuardsList_() {
  const ss = getPfSpreadsheet_();
  const sh = resolveSheetByAliases_(ss, NR_USER_GUARDS_TAB_, [NR_USER_GUARDS_LEGACY_]);
  if (!sh) {
    return { ok: true, guards: [], removedCount: 0 };
  }

  const masterSets = nrGetMasterClockSets_(ss);
  const current = nrReadUserSavedGuards_(ss);
  const kept = [];
  let removed = 0;

  for (let i = 0; i < current.length; i++) {
    if (nrMasterContainsClock_(masterSets, current[i].clock)) {
      removed++;
    } else {
      kept.push(current[i]);
    }
  }

  const wantRows = 1 + kept.length + 1;
  const needsTrim = sh.getMaxRows() !== wantRows || sh.getMaxColumns() !== 5;
  if (removed > 0 || needsTrim) {
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      nrWriteUserSavedGuards_(ss, kept);
    } finally {
      try { lock.releaseLock(); } catch (_) {}
    }
  }

  return { ok: true, guards: kept, removedCount: removed };
}

function handleNrUserGuardsSave_(payload) {
  const rawClock = payload && payload.clock;
  const v = nrClockVariants_(rawClock);
  const name = nrSafeCellText_(payload && payload.name);
  const designation = nrSafeCellText_((payload && (payload.designation || payload.rank)) || '');

  if (!v.clock || !name || !designation) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Clock, Name, and Designation are required.'
    };
  }

  const nowStr = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm a');
  const guardObj = {
    clock: v.clock,
    name: name,
    designation: designation,
    rank: designation,
    savedAt: nowStr
  };

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const ss = getPfSpreadsheet_();
    const masterSets = nrGetMasterClockSets_(ss);
    const current = nrReadUserSavedGuards_(ss);

    // Filter out any existing entry matching Master or matching this guard clock
    const nextList = [];
    for (let i = 0; i < current.length; i++) {
      const existing = current[i];
      if (nrMasterContainsClock_(masterSets, existing.clock)) continue;
      const ev = nrClockVariants_(existing.clock);
      if (ev.exact === v.exact || ev.stripped === v.stripped) continue;
      nextList.push(existing);
    }

    if (nrMasterContainsClock_(masterSets, v.clock)) {
      if (resolveSheetByAliases_(ss, NR_USER_GUARDS_TAB_, [NR_USER_GUARDS_LEGACY_])) {
        nrWriteUserSavedGuards_(ss, nextList);
      }
      return {
        ok: true,
        alreadyInMaster: true,
        guard: guardObj,
        guards: nextList,
        message: v.clock + ' is already in GuardsMaster.'
      };
    }

    nextList.push(guardObj);
    nrWriteUserSavedGuards_(ss, nextList);

    return {
      ok: true,
      alreadyInMaster: false,
      guard: guardObj,
      guards: nextList,
      message: 'Saved ' + v.clock + ' to ' + NR_USER_GUARDS_TAB_ + '.'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ============================================================================
   Monthly Wages Lookup & Forwarded Wage Mail Importer
   - Stores records in the `Wages` tab of this same Google Spreadsheet.
   - Completely dynamic columns: headers from forwarded CSV/Excel/HTML tables
     are preserved and merged automatically without breaking earlier months.
   - One-time setup:
     1) Deploy a New Version of this Web App.
     2) Select `authorizeWagesMailAndSheet` and click Run once (grants Gmail +
        Sheets + Drive permissions).
     3) Optional: Run `setupMonthlyWageTrigger` once to auto-check Gmail daily
        for newly forwarded monthly wage mails (free tier, zero duplicates).
   - Optional Script Property override:
     Set `WAGES_GMAIL_QUERY` in Project Settings -> Script Properties if your
     forwarded mail uses a custom label or subject (e.g. `label:Wages`).
   ============================================================================ */

const WAGES_CONFIG_ = {
  TAB_NAME: 'Wages',
  BASE_HEADERS: ['Month', 'Clock Number', 'Name', 'Source Mail Date'],
  MAX_THREADS: 15,
  MAX_PROCESSED_IDS: 150,
  PROCESSED_IDS_KEY: 'WAGES_PROCESSED_MSG_IDS_V1',
  LAST_IMPORT_KEY: 'WAGES_LAST_IMPORT_INFO_V1'
};

function authorizeWagesMailAndSheet() {
  const sheet = getOrCreateWagesSheet_();
  const q = wagesGetGmailQuery_();
  const threads = GmailApp.search(q, 0, 5);
  Logger.log(
    'Wages tab ready: ' + sheet.getName() +
    ' | Gmail search query (reusing Guard Info senders/labels): ' + q +
    ' | Matching threads: ' + threads.length
  );
}

function setupMonthlyWageTrigger() {
  const fnName = 'importLatestWageEmailsToSheet';
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === fnName) {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }
  ScriptApp.newTrigger(fnName)
    .timeBased()
    .everyDays(1)
    .atHour(9)
    .create();
  Logger.log('Installed daily Gmail check trigger for ' + fnName + ' (runs once daily around 09:00).');
}

function wagesGetGmailQuery_() {
  try {
    const custom = PropertiesService.getScriptProperties().getProperty('WAGES_GMAIL_QUERY');
    if (custom && String(custom).trim()) return String(custom).trim();
  } catch (_) {}

  // Reuse the EXACT same work senders, label, and Wage Summary subjects configured for Guard Info!
  const scopeTerms = [
    'subject:"WAGE SUMMARY"',
    'subject:"WAGE SUM"',
    'subject:WAGE',
    'subject:WAGES',
    'subject:SALARY',
    'subject:PAYROLL',
    'subject:"PAY SLIP"',
    'subject:PAYSLIP',
    'subject:বেতন',
    'subject:মজুরি'
  ];
  try {
    if (typeof EMAIL_SYNC_LABEL_PENDING_ !== 'undefined' && EMAIL_SYNC_LABEL_PENDING_) {
      scopeTerms.push('label:' + EMAIL_SYNC_LABEL_PENDING_);
    }
  } catch (_) {}
  try {
    if (typeof getEmailSyncProps_ === 'function') {
      const cfg = getEmailSyncProps_();
      if (cfg && cfg.subjectKeyword) {
        scopeTerms.push('subject:"' + cfg.subjectKeyword + '"');
      }
      if (cfg && Array.isArray(cfg.allowedSenders)) {
        for (let i = 0; i < cfg.allowedSenders.length; i++) {
          if (cfg.allowedSenders[i]) scopeTerms.push('from:' + cfg.allowedSenders[i]);
        }
      }
    }
  } catch (_) {}

  return '-in:trash -in:spam (' + scopeTerms.join(' OR ') + ')';
}

function wagesGetAllowedSenderSet_() {
  const allowedSet = {};
  try {
    if (typeof getScriptOwnerEmailSafe_ === 'function') {
      const owner = getScriptOwnerEmailSafe_();
      if (owner) allowedSet[owner] = true;
    }
  } catch (_) {}
  try {
    if (typeof getEmailSyncProps_ === 'function') {
      const cfg = getEmailSyncProps_();
      if (cfg && Array.isArray(cfg.allowedSenders)) {
        for (let i = 0; i < cfg.allowedSenders.length; i++) {
          const s = String(cfg.allowedSenders[i] || '').trim().toLowerCase();
          if (s) allowedSet[s] = true;
        }
      }
    }
  } catch (_) {}
  return allowedSet;
}

function getOrCreateWagesSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('No bound Google Spreadsheet found. Open Apps Script from inside your Google Sheet.');
  }
  let sheet = resolveSheetByAliases_(ss, WAGES_CONFIG_.TAB_NAME, ['Wages']);
  if (!sheet) {
    sheet = ss.insertSheet(WAGES_CONFIG_.TAB_NAME);
    ensureSheetGridCapacity_(sheet, 2, WAGES_CONFIG_.BASE_HEADERS.length);
    sheet.getRange(1, 1, 1, WAGES_CONFIG_.BASE_HEADERS.length)
      .setValues([WAGES_CONFIG_.BASE_HEADERS])
      .setBackground('#92400e')
      .setFontColor('#ffffff')
      .setFontWeight('bold');
    sheet.setFrozenRows(1);
    try { sheet.setTabColor('#d97706'); } catch (_) {}
    trimSheetUnusedGrid_(sheet, { minRows: 2, minCols: WAGES_CONFIG_.BASE_HEADERS.length });
    applyManagedSheetAutoState_(sheet, 'wages');
  } else if (sheet.getLastRow() === 0 || sheet.getLastColumn() === 0) {
    ensureSheetGridCapacity_(sheet, 2, WAGES_CONFIG_.BASE_HEADERS.length);
    sheet.getRange(1, 1, 1, WAGES_CONFIG_.BASE_HEADERS.length)
      .setValues([WAGES_CONFIG_.BASE_HEADERS])
      .setBackground('#92400e')
      .setFontColor('#ffffff')
      .setFontWeight('bold');
    sheet.setFrozenRows(1);
    try { sheet.setTabColor('#d97706'); } catch (_) {}
    trimSheetUnusedGrid_(sheet, { minRows: 2, minCols: WAGES_CONFIG_.BASE_HEADERS.length });
    applyManagedSheetAutoState_(sheet, 'wages');
  }
  return sheet;
}

function wagesNormHeader_(h) {
  return String(h === null || h === undefined ? '' : h)
    .toLowerCase()
    .replace(/[\s_./:-]+/g, ' ')
    .trim();
}

function wagesNormClock_(raw) {
  return String(raw === null || raw === undefined ? '' : raw).trim().replace(/\s+/g, '');
}

function wagesStripZeros_(raw) {
  const s = wagesNormClock_(raw);
  if (!/^\d+$/.test(s)) return '';
  return s.replace(/^0+/, '') || '0';
}

function wagesClockMatches_(a, b) {
  const ca = wagesNormClock_(a).toLowerCase();
  const cb = wagesNormClock_(b).toLowerCase();
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const sa = wagesStripZeros_(ca);
  const sb = wagesStripZeros_(cb);
  return Boolean(sa && sb && sa === sb);
}

function wagesFindColIndex_(headers, matchers) {
  for (let m = 0; m < matchers.length; m++) {
    for (let i = 0; i < headers.length; i++) {
      const n = wagesNormHeader_(headers[i]);
      if (matchers[m](n)) return i;
    }
  }
  return -1;
}

function wagesMonthKeyFromText_(raw, fallbackDate) {
  const s = String(raw || '').trim();
  if (s) {
    let m = s.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])\b/);
    if (m) return m[1] + '-' + String(m[2]).padStart(2, '0');

    m = s.match(/\b(0?[1-9]|1[0-2])[-/](20\d{2})\b/);
    if (m) return m[2] + '-' + String(m[1]).padStart(2, '0');

    const monthMap = {
      jan: '01', january: '01',
      feb: '02', february: '02',
      mar: '03', march: '03',
      apr: '04', april: '04',
      may: '05',
      jun: '06', june: '06',
      jul: '07', july: '07',
      aug: '08', august: '08',
      sep: '09', sept: '09', september: '09',
      oct: '10', october: '10',
      nov: '11', november: '11',
      dec: '12', december: '12'
    };
    const re = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*['’,-]?\s*(20\d{2}|\d{2})\b/i;
    m = s.match(re);
    if (m) {
      const mm = monthMap[m[1].toLowerCase()];
      const yy = m[2].length === 2 ? '20' + m[2] : m[2];
      if (mm) return yy + '-' + mm;
    }
  }
  if (fallbackDate === null) return '';
  const d = fallbackDate instanceof Date ? fallbackDate : new Date();
  return Utilities.formatDate(d, ATT_CONFIG.TIMEZONE, 'yyyy-MM');
}

function wagesReadLastImport_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(WAGES_CONFIG_.LAST_IMPORT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function wagesSaveLastImport_(info) {
  try {
    PropertiesService.getScriptProperties().setProperty(WAGES_CONFIG_.LAST_IMPORT_KEY, JSON.stringify(info || {}));
  } catch (_) {}
}

function wagesReadTable_(sheet) {
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 1 || lastCol < 1) {
    return { headers: WAGES_CONFIG_.BASE_HEADERS.slice(), rows: [] };
  }
  const values = sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
  const headers = values[0].map(function (h) { return String(h || '').trim(); });
  const rows = [];
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    let hasAny = false;
    for (let c = 0; c < row.length; c++) {
      if (String(row[c] || '').trim()) {
        hasAny = true;
        break;
      }
    }
    if (hasAny) rows.push(row);
  }
  return { headers: headers, rows: rows };
}

function wagesCollectMonths_(headers, rows) {
  const monthIdx = wagesFindColIndex_(headers, [
    function (k) { return k === 'month' || k === 'wage month' || k === 'salary month' || k === 'payroll month' || k === 'period'; },
    function (k) { return k.indexOf('month') !== -1; }
  ]);
  const set = {};
  if (monthIdx !== -1) {
    for (let i = 0; i < rows.length; i++) {
      const raw = String(rows[i][monthIdx] || '').trim();
      if (!raw) continue;
      const key = /^\d{4}-\d{2}$/.test(raw) ? raw : wagesMonthKeyFromText_(raw, new Date());
      if (key) set[key] = true;
    }
  }
  return Object.keys(set).sort().reverse();
}

function handleWagesMonths_() {
  const sheet = getOrCreateWagesSheet_();
  const table = wagesReadTable_(sheet);
  const months = wagesCollectMonths_(table.headers, table.rows);
  return {
    ok: true,
    tabName: sheet.getName(),
    months: months,
    latestMonth: months.length ? months[0] : '',
    totalRecords: table.rows.length,
    headers: table.headers,
    lastImport: wagesReadLastImport_(),
    updatedAt: Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy hh:mm a')
  };
}

function handleWagesLookup_(params) {
  const queryClock = wagesNormClock_(params && params.clock);
  if (!queryClock) {
    return {
      ok: false,
      code: 'MISSING_CLOCK',
      message: 'Please provide a Clock Number.'
    };
  }
  const reqMonth = String((params && params.month) || '').trim();
  const searchAll = reqMonth.toUpperCase() === 'ALL';

  const sheet = getOrCreateWagesSheet_();
  const table = wagesReadTable_(sheet);
  const headers = table.headers;
  const rows = table.rows;
  const months = wagesCollectMonths_(headers, rows);
  const targetMonth = searchAll ? '' : (reqMonth || (months.length ? months[0] : ''));

  const clockIdx = wagesFindColIndex_(headers, [
    function (k) { return k === 'clock number' || k === 'clock no' || k === 'clock'; },
    function (k) { return k.indexOf('clock') !== -1 || k === 'emp id' || k === 'employee id' || k === 'id'; }
  ]);
  const monthIdx = wagesFindColIndex_(headers, [
    function (k) { return k === 'month' || k === 'wage month' || k === 'salary month' || k === 'payroll month' || k === 'period'; },
    function (k) { return k.indexOf('month') !== -1; }
  ]);

  const records = [];
  if (clockIdx !== -1) {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowClock = wagesNormClock_(row[clockIdx]);
      if (!wagesClockMatches_(rowClock, queryClock)) continue;

      let rowMonth = '';
      if (monthIdx !== -1) {
        const rawM = String(row[monthIdx] || '').trim();
        rowMonth = /^\d{4}-\d{2}$/.test(rawM) ? rawM : (rawM ? wagesMonthKeyFromText_(rawM, new Date()) : '');
      }
      if (targetMonth && rowMonth && rowMonth !== targetMonth) continue;

      const fields = {};
      for (let c = 0; c < headers.length; c++) {
        const h = headers[c] || ('Col ' + (c + 1));
        fields[h] = String(row[c] === null || row[c] === undefined ? '' : row[c]).trim();
      }
      records.push({
        clock: rowClock,
        month: rowMonth || targetMonth,
        fields: fields
      });
    }
  }

  records.sort(function (a, b) {
    return String(b.month || '').localeCompare(String(a.month || ''));
  });

  return {
    ok: true,
    queryClock: queryClock,
    month: searchAll ? 'ALL' : targetMonth,
    months: months,
    latestMonth: months.length ? months[0] : '',
    headers: headers,
    record: records.length ? records[0] : null,
    records: records,
    totalMatches: records.length,
    updatedAt: Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy hh:mm a')
  };
}

function handleImportWagesMail_(payload) {
  const opts = {
    force: Boolean(payload && payload.force === true),
    query: payload && payload.query ? String(payload.query).trim() : ''
  };
  return importLatestWageEmailsToSheet(opts);
}

function wagesParseHtmlTable_(html) {
  const source = String(html || '');
  const tableMatches = source.match(/<table[\s\S]*?<\/table>/gi);
  if (!tableMatches || !tableMatches.length) return null;

  let best = null;
  for (let t = 0; t < tableMatches.length; t++) {
    const trMatches = tableMatches[t].match(/<tr[\s\S]*?<\/tr>/gi);
    if (!trMatches || trMatches.length < 2) continue;
    const grid = [];
    for (let r = 0; r < trMatches.length; r++) {
      const cells = trMatches[r].match(/<(?:th|td)[^>]*>[\s\S]*?<\/(?:th|td)>/gi);
      if (!cells || !cells.length) continue;
      const row = cells.map(function (cell) {
        return cell
          .replace(/<br\s*\/?>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/gi, ' ')
          .replace(/&amp;/gi, '&')
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>')
          .replace(/&quot;/gi, '"')
          .replace(/&#39;/gi, "'")
          .replace(/\s+/g, ' ')
          .trim();
      });
      if (row.some(Boolean)) grid.push(row);
    }
    if (grid.length >= 2 && (!best || grid.length > best.length)) {
      best = grid;
    }
  }
  return best;
}

function wagesConvertExcelToGrid_(attachment) {
  try {
    const token = ScriptApp.getOAuthToken();
    const metadata = {
      name: 'tmp_wages_' + new Date().getTime(),
      mimeType: 'application/vnd.google-apps.spreadsheet'
    };
    const boundary = 'wages_boundary_' + new Date().getTime();
    const contentType = attachment.getContentType() || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const fileBytes = attachment.copyBlob().getBytes();
    const head =
      '--' + boundary + '\r\n' +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(metadata) + '\r\n' +
      '--' + boundary + '\r\n' +
      'Content-Type: ' + contentType + '\r\n\r\n';
    const tail = '\r\n--' + boundary + '--';

    const payloadBytes = Utilities.newBlob(head).getBytes()
      .concat(fileBytes)
      .concat(Utilities.newBlob(tail).getBytes());

    const res = UrlFetchApp.fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
      {
        method: 'post',
        contentType: 'multipart/related; boundary=' + boundary,
        headers: { Authorization: 'Bearer ' + token },
        payload: payloadBytes,
        muteHttpExceptions: true
      }
    );
    if (res.getResponseCode() < 200 || res.getResponseCode() >= 300) {
      Logger.log('Excel convert skipped (HTTP ' + res.getResponseCode() + '): ' + res.getContentText());
      return null;
    }
    const created = JSON.parse(res.getContentText());
    const tempId = created && created.id;
    if (!tempId) return null;
    try {
      const tempSs = SpreadsheetApp.openById(tempId);
      const firstSheet = tempSs.getSheets()[0];
      if (!firstSheet) return null;
      return firstSheet.getDataRange().getDisplayValues();
    } finally {
      try { DriveApp.getFileById(tempId).setTrashed(true); } catch (_) {}
    }
  } catch (err) {
    Logger.log('Excel convert error: ' + err.message);
    return null;
  }
}

function wagesExtractGridsFromMessage_(msg) {
  const grids = [];
  const attachments = msg.getAttachments({ includeInlineImages: false, includeAttachments: true }) || [];
  for (let i = 0; i < attachments.length; i++) {
    const att = attachments[i];
    const name = String(att.getName() || '').trim();
    const lower = name.toLowerCase();
    const mime = String(att.getContentType() || '').toLowerCase();

    // Reuse the existing Guard Info spreadsheet converter (Drive v3 Advanced Service + CSV)
    const isSpreadsheetFile =
      /\.(xlsx|xls|csv|ods|tsv)$/i.test(lower) ||
      mime.indexOf('csv') !== -1 ||
      mime.indexOf('spreadsheetml') !== -1 ||
      mime.indexOf('ms-excel') !== -1;

    if (isSpreadsheetFile) {
      if (lower.endsWith('.tsv')) {
        try {
          const text = att.getDataAsString('UTF-8');
          const tsvGrid = Utilities.parseCsv(text, '\t');
          if (tsvGrid && tsvGrid.length >= 2) {
            grids.push({ sourceName: name, grid: tsvGrid });
            continue;
          }
        } catch (_) {}
      }
      if (typeof convertSpreadsheetAttachmentToTabs_ === 'function' && /\.(xlsx|xls|csv|ods)$/i.test(lower)) {
        const conv = convertSpreadsheetAttachmentToTabs_(att);
        if (conv && conv.ok && Array.isArray(conv.sheets)) {
          for (let s = 0; s < conv.sheets.length; s++) {
            const tab = conv.sheets[s];
            if (tab && Array.isArray(tab.rows) && tab.rows.length >= 2) {
              grids.push({
                sourceName: name + (tab.name ? (' ' + tab.name) : ''),
                grid: tab.rows
              });
            }
          }
          continue;
        }
      }
      if (lower.endsWith('.csv') || mime.indexOf('csv') !== -1) {
        try {
          const text = att.getDataAsString('UTF-8');
          const grid = Utilities.parseCsv(text);
          if (grid && grid.length >= 2) grids.push({ sourceName: name, grid: grid });
        } catch (_) {}
      } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || mime.indexOf('spreadsheetml') !== -1 || mime.indexOf('ms-excel') !== -1) {
        const grid = wagesConvertExcelToGrid_(att);
        if (grid && grid.length >= 2) grids.push({ sourceName: name, grid: grid });
      }
    }
  }
  if (!grids.length) {
    const htmlGrid = wagesParseHtmlTable_(msg.getBody());
    if (htmlGrid && htmlGrid.length >= 2) {
      grids.push({ sourceName: 'email_table', grid: htmlGrid });
    }
  }
  return grids;
}

function wagesFindHeaderRowIndex_(grid) {
  const limit = Math.min(grid.length, 12);
  for (let r = 0; r < limit; r++) {
    const row = grid[r];
    let nonEmpty = 0;
    let hasClock = false;
    for (let c = 0; c < row.length; c++) {
      const cell = String(row[c] || '').trim();
      if (!cell) continue;
      nonEmpty++;
      const n = wagesNormHeader_(cell);
      if (n.indexOf('clock') !== -1 || n === 'emp id' || n === 'employee id') {
        hasClock = true;
      }
    }
    if (hasClock && nonEmpty >= 2) return r;
  }
  return 0;
}

function wagesDetectMonthFromGridBanner_(grid, headerRowIdx) {
  const top = Math.min(grid.length, Math.max(headerRowIdx, 4));
  for (let r = 0; r < top; r++) {
    const line = (grid[r] || []).join(' ');
    const found = wagesMonthKeyFromText_(line, null);
    if (found) return found;
  }
  return '';
}

function wagesUpsertGridsIntoSheet_(grids, meta) {
  const opts = meta || {};
  const msgDate = opts.msgDate instanceof Date ? opts.msgDate : new Date();
  const msgDateStr = opts.msgDateStr || Utilities.formatDate(msgDate, ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy hh:mm a');
  const fallbackMonth = wagesMonthKeyFromText_(
    String(opts.subject || '') + ' ' + String(opts.bodyText || '').slice(0, 600),
    msgDate
  );

  // 1) Parse incoming grids first to determine the newest month in this email
  const parsedEntries = [];
  const incomingHeaders = WAGES_CONFIG_.BASE_HEADERS.slice();
  const incomingHeaderSet = {};
  for (let h = 0; h < incomingHeaders.length; h++) {
    incomingHeaderSet[wagesNormHeader_(incomingHeaders[h])] = true;
  }
  const addIncomingHeader = function (name) {
    const clean = String(name || '').trim();
    if (!clean) return '';
    const norm = wagesNormHeader_(clean);
    if (!incomingHeaderSet[norm]) {
      incomingHeaderSet[norm] = true;
      incomingHeaders.push(clean);
    }
    return clean;
  };

  let incomingLatestMonth = '';
  for (let g = 0; g < grids.length; g++) {
    const grid = grids[g].grid;
    if (!Array.isArray(grid) || grid.length < 2) continue;
    const headerRowIdx = wagesFindHeaderRowIndex_(grid);
    const rawHeaders = grid[headerRowIdx];
    if (!rawHeaders || !rawHeaders.length) continue;

    const colNames = [];
    let srcClockCol = -1;
    let srcMonthCol = -1;
    for (let c = 0; c < rawHeaders.length; c++) {
      const hLabel = String(rawHeaders[c] || '').trim();
      if (!hLabel) {
        colNames.push('');
        continue;
      }
      const hNorm = wagesNormHeader_(hLabel);
      if (hNorm === 'clock' || hNorm === 'clock no' || hNorm === 'clock number' || hNorm === 'emp id' || hNorm === 'employee id') {
        if (srcClockCol === -1) srcClockCol = c;
        colNames.push('Clock Number');
      } else if (hNorm === 'month' || hNorm === 'wage month' || hNorm === 'salary month' || hNorm === 'payroll month') {
        if (srcMonthCol === -1) srcMonthCol = c;
        colNames.push('Month');
      } else {
        colNames.push(addIncomingHeader(hLabel));
      }
    }
    if (srcClockCol === -1) continue;

    const bannerMonth = wagesDetectMonthFromGridBanner_(grid, headerRowIdx);
    const gridMonth = bannerMonth || wagesMonthKeyFromText_(grids[g].sourceName, null) || fallbackMonth;

    for (let r = headerRowIdx + 1; r < grid.length; r++) {
      const srcRow = grid[r];
      const clockVal = wagesNormClock_(srcRow[srcClockCol]);
      if (!clockVal || !/\d/.test(clockVal)) continue;
      if (/^(total|grand\s*total|sub\s*total|sl|clock)/i.test(clockVal)) continue;

      const monthRaw = srcMonthCol !== -1 ? String(srcRow[srcMonthCol] || '').trim() : '';
      const monthVal = monthRaw ? wagesMonthKeyFromText_(monthRaw, msgDate) : (gridMonth || fallbackMonth);
      if (!incomingLatestMonth || monthVal > incomingLatestMonth) {
        incomingLatestMonth = monthVal;
      }

      const values = {};
      for (let c = 0; c < srcRow.length; c++) {
        const colName = colNames[c];
        if (!colName) continue;
        const val = String(srcRow[c] === null || srcRow[c] === undefined ? '' : srcRow[c]).trim();
        if (val !== '') values[colName] = val;
      }
      values['Month'] = monthVal;
      values['Clock Number'] = clockVal;
      values['Source Mail Date'] = msgDateStr;
      parsedEntries.push({ month: monthVal, clock: clockVal, values: values });
    }
  }

  if (!parsedEntries.length || !incomingLatestMonth) {
    return {
      importedRows: 0,
      updatedRows: 0,
      clearedPreviousMonth: false,
      totalRecords: wagesReadTable_(getOrCreateWagesSheet_()).rows.length,
      monthsTouched: []
    };
  }

  // Keep only rows belonging to the newest month in this email
  const latestEntries = parsedEntries.filter(function (e) { return e.month === incomingLatestMonth; });

  const sheet = getOrCreateWagesSheet_();
  const existing = wagesReadTable_(sheet);
  const existingMonths = wagesCollectMonths_(existing.headers, existing.rows);
  const existingLatestMonth = existingMonths.length ? existingMonths[0] : '';

  // Never let an older month overwrite a newer month already in the Wages tab
  if (existingLatestMonth && incomingLatestMonth < existingLatestMonth) {
    return {
      importedRows: 0,
      updatedRows: 0,
      skippedOlderMonth: incomingLatestMonth,
      clearedPreviousMonth: false,
      totalRecords: existing.rows.length,
      monthsTouched: []
    };
  }

  const isNewerMonth = Boolean(!existingLatestMonth || incomingLatestMonth > existingLatestMonth);
  let headers;
  let rows;
  if (isNewerMonth) {
    // New month arrived -> clear ALL previous month data and start fresh
    headers = incomingHeaders.slice();
    rows = [];
  } else {
    // Same month update (or multiple tabs for the same month) -> merge cleanly
    headers = existing.headers.slice();
    rows = existing.rows.map(function (r) { return r.slice(); });
  }

  const headerIndexMap = {};
  for (let c = 0; c < headers.length; c++) {
    headerIndexMap[wagesNormHeader_(headers[c])] = c;
  }
  const ensureHeader = function (name) {
    const clean = String(name || '').trim();
    if (!clean) return -1;
    const norm = wagesNormHeader_(clean);
    if (headerIndexMap.hasOwnProperty(norm)) return headerIndexMap[norm];
    const idx = headers.length;
    headers.push(clean);
    headerIndexMap[norm] = idx;
    return idx;
  };

  const baseMonthIdx = ensureHeader('Month');
  const baseClockIdx = ensureHeader('Clock Number');
  ensureHeader('Name');
  const baseSourceDateIdx = ensureHeader('Source Mail Date');

  // Also ensure any existing row belongs strictly to incomingLatestMonth
  if (!isNewerMonth) {
    rows = rows.filter(function (r) {
      const m = String(r[baseMonthIdx] || '').trim();
      return !m || m === incomingLatestMonth;
    });
  }

  const rowIndexByClock = {};
  for (let r = 0; r < rows.length; r++) {
    while (rows[r].length < headers.length) rows[r].push('');
    const cl = wagesStripZeros_(rows[r][baseClockIdx]) || wagesNormClock_(rows[r][baseClockIdx]).toLowerCase();
    if (cl) rowIndexByClock[cl] = r;
  }

  let importedRows = 0;
  let updatedRows = 0;
  for (let i = 0; i < latestEntries.length; i++) {
    const entry = latestEntries[i];
    const clKey = wagesStripZeros_(entry.clock) || entry.clock.toLowerCase();
    let targetRow;
    let isUpdate = false;
    if (rowIndexByClock.hasOwnProperty(clKey)) {
      targetRow = rows[rowIndexByClock[clKey]];
      isUpdate = true;
    } else {
      targetRow = new Array(headers.length).fill('');
    }

    const keys = Object.keys(entry.values);
    for (let k = 0; k < keys.length; k++) {
      const dstIdx = ensureHeader(keys[k]);
      if (dstIdx === -1) continue;
      while (targetRow.length < headers.length) targetRow.push('');
      const val = entry.values[keys[k]];
      if (val !== '') targetRow[dstIdx] = val;
    }
    targetRow[baseMonthIdx] = incomingLatestMonth;
    targetRow[baseClockIdx] = entry.clock;
    targetRow[baseSourceDateIdx] = msgDateStr;

    if (isUpdate) {
      updatedRows++;
    } else {
      rowIndexByClock[clKey] = rows.length;
      rows.push(targetRow);
      importedRows++;
    }
  }

  for (let r = 0; r < rows.length; r++) {
    while (rows[r].length < headers.length) rows[r].push('');
  }

  // Write fresh sheet when a newer month replaces old data (removes ALL previous month rows)
  ensureSheetGridCapacity_(sheet, Math.max(rows.length + 1, 2), headers.length);
  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length)
    .setValues([headers])
    .setBackground('#92400e')
    .setFontColor('#ffffff')
    .setFontWeight('bold');
  sheet.setFrozenRows(1);
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  }
  applyColorfulDesignToSheet_(sheet);
  trimSheetUnusedGrid_(sheet, { minRows: Math.max(rows.length + 1, 2), minCols: headers.length });
  applyManagedSheetAutoState_(sheet, 'wages');

  return {
    importedRows: importedRows,
    updatedRows: updatedRows,
    clearedPreviousMonth: isNewerMonth && existing.rows.length > 0,
    totalRecords: rows.length,
    monthsTouched: [incomingLatestMonth]
  };
}

/**
 * Shared helper invoked automatically by processEmailGuardsSync_ whenever a
 * Wage Summary email arrives, keeping GuardsMaster AND Wages tab in sync.
 */
function wagesImportTabs_(tabs, meta) {
  if (!Array.isArray(tabs) || !tabs.length) return { importedRows: 0, updatedRows: 0, totalRecords: 0, monthsTouched: [] };
  const opts = meta || {};
  const grids = [];
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    if (t && Array.isArray(t.rows) && t.rows.length >= 2) {
      grids.push({
        sourceName: String(opts.sourceName || '') + (t.name ? (' ' + t.name) : ''),
        grid: t.rows
      });
    }
  }
  if (!grids.length) return { importedRows: 0, updatedRows: 0, totalRecords: 0, monthsTouched: [] };
  const res = wagesUpsertGridsIntoSheet_(grids, opts);
  const nowLabel = Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy hh:mm a');
  wagesSaveLastImport_({
    at: nowLabel,
    rows: res.totalRecords,
    importedRows: res.importedRows,
    updatedRows: res.updatedRows,
    processedEmails: 1
  });
  return res;
}

function wagesLooksLikeWageData_(subject, grids) {
  const subj = String(subject || '').toLowerCase();
  if (/\b(wage\s*sum|wage\s*summary|wage|wages|salary|payroll|pay\s*slip|payslip)\b|বেতন|মজুরি/.test(subj)) {
    return true;
  }
  for (let g = 0; g < grids.length; g++) {
    const nm = String((grids[g] && grids[g].sourceName) || '').toLowerCase();
    if (/\b(wage\s*sum|wage\s*summary|wage|wages|salary|payroll|pay\s*slip|payslip)\b|বেতন|মজুরি/.test(nm)) {
      return true;
    }
    const grid = grids[g] && grids[g].grid;
    if (!Array.isArray(grid) || grid.length < 2) continue;
    const hr = wagesFindHeaderRowIndex_(grid);
    const headers = grid[hr] || [];
    for (let c = 0; c < headers.length; c++) {
      const h = wagesNormHeader_(headers[c]);
      if (/\b(net payable|net pay|net salary|net wage|gross salary|gross pay|gross|basic salary|total payable|take home|wage|wages|salary|payroll|deduction|overtime)\b/.test(h)) {
        return true;
      }
    }
  }
  return false;
}

function importLatestWageEmailsToSheet(options) {
  const opts = options || {};
  const wageStartMs = Date.now();
  const wageRunKind = (opts && opts.manual) ? 'task' : 'trigger';
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    return {
      ok: false,
      code: 'BUSY',
      message: 'Another wage import is currently running. Please wait a moment.'
    };
  }
  try {
    const props = PropertiesService.getScriptProperties();
    const rawIds = props.getProperty(WAGES_CONFIG_.PROCESSED_IDS_KEY);
    const processedList = rawIds ? JSON.parse(rawIds) : [];
    const processedSet = {};
    for (let i = 0; i < processedList.length; i++) processedSet[processedList[i]] = true;

    const query = opts.query || wagesGetGmailQuery_();
    const allowedSet = wagesGetAllowedSenderSet_();
    const hasAllowedList = Object.keys(allowedSet).length > 0;
    const threads = GmailApp.search(query, 0, WAGES_CONFIG_.MAX_THREADS);

    let processedEmails = 0;
    let skippedEmails = 0;
    let skippedUnauthorized = 0;
    let importedRows = 0;
    let updatedRows = 0;
    let totalRecords = 0;
    const monthsTouched = {};

    for (let t = 0; t < threads.length; t++) {
      const messages = threads[t].getMessages();
      for (let m = 0; m < messages.length; m++) {
        const msg = messages[m];
        const msgId = msg.getId();
        if (!opts.force && processedSet[msgId]) {
          skippedEmails++;
          continue;
        }
        // Match the exact same sender authorization policy as Guard Info email sync
        if (hasAllowedList && typeof extractEmailAddress_ === 'function') {
          const senderEmail = extractEmailAddress_(msg.getFrom());
          if (!senderEmail || !allowedSet[senderEmail]) {
            skippedUnauthorized++;
            continue;
          }
        }

        const grids = wagesExtractGridsFromMessage_(msg);
        if (!grids.length) {
          skippedEmails++;
          continue;
        }

        const subject = msg.getSubject() || '';
        if (!wagesLooksLikeWageData_(subject, grids)) {
          skippedEmails++;
          continue;
        }

        const msgDate = msg.getDate();
        const msgDateStr = Utilities.formatDate(msgDate, ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy hh:mm a');
        const res = wagesUpsertGridsIntoSheet_(grids, {
          subject: subject,
          bodyText: String(msg.getPlainBody() || '').slice(0, 600),
          msgDate: msgDate,
          msgDateStr: msgDateStr
        });

        totalRecords = res.totalRecords;
        if (res.importedRows > 0 || res.updatedRows > 0) {
          importedRows += res.importedRows;
          updatedRows += res.updatedRows;
          for (let k = 0; k < res.monthsTouched.length; k++) {
            monthsTouched[res.monthsTouched[k]] = true;
          }
          processedEmails++;
          if (!processedSet[msgId]) {
            processedList.push(msgId);
            processedSet[msgId] = true;
          }
        } else {
          skippedEmails++;
        }
      }
    }

    if (!totalRecords) {
      totalRecords = wagesReadTable_(getOrCreateWagesSheet_()).rows.length;
    }

    const trimmedIds = processedList.slice(-WAGES_CONFIG_.MAX_PROCESSED_IDS);
    props.setProperty(WAGES_CONFIG_.PROCESSED_IDS_KEY, JSON.stringify(trimmedIds));

    const nowLabel = Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy hh:mm a');
    const lastInfo = {
      at: nowLabel,
      rows: totalRecords,
      importedRows: importedRows,
      updatedRows: updatedRows,
      processedEmails: processedEmails
    };
    wagesSaveLastImport_(lastInfo);

    let activeInactiveSplit = null;
    if (processedEmails > 0) {
      try {
        activeInactiveSplit = syncGuardMasterActiveInactiveTabs_();
      } catch (_) {}
    }

    const message = processedEmails > 0
      ? ('Imported ' + importedRows + ' new and updated ' + updatedRows + ' wage record(s) from ' + processedEmails + ' email(s).')
      : ('No new wage mails found from your authorized Guard Info senders' + (skippedUnauthorized > 0 ? ' (' + skippedUnauthorized + ' from other senders skipped).' : '.'));

    return {
      ok: true,
      processedEmails: processedEmails,
      skippedEmails: skippedEmails,
      skippedUnauthorized: skippedUnauthorized,
      importedRows: importedRows,
      updatedRows: updatedRows,
      monthsTouched: Object.keys(monthsTouched).sort().reverse(),
      totalRecords: totalRecords,
      lastImport: lastInfo,
      activeInactiveSplit: activeInactiveSplit,
      message: message
    };
  } finally {
    recordScriptRuntime_(wageRunKind, Date.now() - wageStartMs, 'wages_mail_sync');
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ===== Mushak Challan 6.6 Client Directory & Preparation ===== */

const MUSHAK66_TAB_NAME_ = 'Mushak Challan 6.6';
const MUSHAK66_LEGACY_TABS_ = ['Mushak 6.6', 'MushakChallan'];
const MUSHAK66_HEADERS_ = [
  'Client ID',
  'Client Name',
  'Client Address',
  'Client BIN No',
  'Certificate No',
  'Date of Issue',
  'Mushak-6.3 No',
  'Mushak-6.3 Issue Date',
  'Total Supply Value',
  'VAT Amount',
  'VAT Withheld',
  'Officer-in-charge',
  'Officer Designation',
  'Updated At'
];
const MUSHAK66_COL_WIDTHS_ = [
  95, 220, 250, 155, 165, 130, 155, 130, 130, 115, 115, 165, 155, 155
];

function getOrCreateMushak66Sheet_(ss) {
  const targetSs = ss || getPfSpreadsheet_();
  let sh = resolveSheetByAliases_(targetSs, MUSHAK66_TAB_NAME_, MUSHAK66_LEGACY_TABS_, 'mushak66');
  const isNew = !sh;
  if (!sh) {
    sh = targetSs.insertSheet(MUSHAK66_TAB_NAME_);
  }
  const colCount = MUSHAK66_HEADERS_.length;
  ensureSheetGridCapacity_(sh, 2, colCount);

  if (isNew || sh.getLastRow() < 1) {
    sh.getRange(1, 1, 1, colCount)
      .setValues([MUSHAK66_HEADERS_])
      .setFontFamily('Calibri')
      .setFontSize(10.5)
      .setFontWeight('bold')
      .setFontColor('#ffffff')
      .setBackground('#1e3a8a')
      .setHorizontalAlignment('left')
      .setVerticalAlignment('middle');
    sh.setRowHeight(1, 26);
    sh.setFrozenRows(1);
    for (let c = 0; c < MUSHAK66_COL_WIDTHS_.length; c++) {
      sh.setColumnWidth(c + 1, MUSHAK66_COL_WIDTHS_[c]);
    }
    try { sh.setTabColor('#1d4ed8'); } catch (_) {}
  }
  applyManagedSheetAutoState_(sh, 'mushak66');
  return sh;
}

function mushakCleanCell_(raw) {
  return nrStripLeadingQuote_(String(raw == null ? '' : raw)).trim();
}

function mushakSafeText_(raw) {
  return nrSafeCellText_(String(raw == null ? '' : raw).trim());
}

function mushakReadClients_(sh) {
  const rows = [];
  if (!sh || sh.getLastRow() < 2) return rows;
  const colCount = MUSHAK66_HEADERS_.length;
  const lastRow = sh.getLastRow();
  const data = sh.getRange(2, 1, lastRow - 1, colCount).getDisplayValues();
  for (let i = 0; i < data.length; i++) {
    const r = data[i];
    const clientName = mushakCleanCell_(r[1]);
    if (!clientName) continue;
    rows.push({
      id: mushakCleanCell_(r[0]) || ('MC-' + String(i + 1).padStart(3, '0')),
      clientName: clientName,
      clientAddress: mushakCleanCell_(r[2]),
      clientBin: mushakCleanCell_(r[3]),
      certificateNo: mushakCleanCell_(r[4]),
      dateOfIssue: mushakCleanCell_(r[5]),
      mushak63No: mushakCleanCell_(r[6]),
      mushak63Date: mushakCleanCell_(r[7]),
      supplyAmount: mushakCleanCell_(r[8]),
      vatAmount: mushakCleanCell_(r[9]),
      vatWithheld: mushakCleanCell_(r[10]),
      officerName: mushakCleanCell_(r[11]),
      officerDesignation: mushakCleanCell_(r[12]),
      updatedAt: mushakCleanCell_(r[13])
    });
  }
  return rows;
}

function mushakWriteClients_(sh, clients) {
  const colCount = MUSHAK66_HEADERS_.length;
  const list = Array.isArray(clients) ? clients : [];
  const needRows = Math.max(2, 1 + list.length);
  ensureSheetGridCapacity_(sh, needRows, colCount);

  if (sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, colCount).clearContent();
  }

  sh.getRange(1, 1, 1, colCount)
    .setValues([MUSHAK66_HEADERS_])
    .setFontFamily('Calibri')
    .setFontSize(10.5)
    .setFontWeight('bold')
    .setFontColor('#ffffff')
    .setBackground('#1e3a8a')
    .setHorizontalAlignment('left')
    .setVerticalAlignment('middle');
  sh.setRowHeight(1, 26);
  sh.setFrozenRows(1);

  if (list.length > 0) {
    const out = list.map(function (c) {
      return [
        mushakSafeText_(c.id),
        mushakSafeText_(c.clientName),
        mushakSafeText_(c.clientAddress),
        mushakSafeText_(c.clientBin),
        mushakSafeText_(c.certificateNo),
        mushakSafeText_(c.dateOfIssue),
        mushakSafeText_(c.mushak63No),
        mushakSafeText_(c.mushak63Date),
        mushakSafeText_(c.supplyAmount),
        mushakSafeText_(c.vatAmount),
        mushakSafeText_(c.vatWithheld),
        mushakSafeText_(c.officerName),
        mushakSafeText_(c.officerDesignation),
        mushakSafeText_(c.updatedAt)
      ];
    });
    // Preserve leading zeros on IDs, BIN, Certificate No, Mushak-6.3 No & Dates
    sh.getRange(2, 1, out.length, 1).setNumberFormat('@');
    sh.getRange(2, 4, out.length, 5).setNumberFormat('@');
    sh.getRange(2, 1, out.length, colCount)
      .setValues(out)
      .setFontFamily('Calibri')
      .setFontSize(10)
      .setVerticalAlignment('middle')
      .setHorizontalAlignment('left')
      .setBorder(true, true, true, true, true, true, '#cbd5e1', SpreadsheetApp.BorderStyle.SOLID);
    for (let r = 0; r < out.length; r++) {
      sh.setRowHeight(2 + r, 22);
    }
  }

  for (let w = 0; w < MUSHAK66_COL_WIDTHS_.length; w++) {
    sh.setColumnWidth(w + 1, MUSHAK66_COL_WIDTHS_[w]);
  }
  applyManagedSheetAutoState_(sh, 'mushak66');
}

function handleMushakList_() {
  const ss = getPfSpreadsheet_();
  const sh = getOrCreateMushak66Sheet_(ss);
  const clients = mushakReadClients_(sh);
  return {
    ok: true,
    tabName: sh.getName(),
    clients: clients
  };
}

function handleMushakSave_(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const clientName = mushakCleanCell_(p.clientName);
  if (!clientName) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Client Name is required.'
    };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getPfSpreadsheet_();
    const sh = getOrCreateMushak66Sheet_(ss);
    const list = mushakReadClients_(sh);
    const requestedId = mushakCleanCell_(p.id);
    const normName = clientName.toLowerCase();
    const reqBin = mushakCleanCell_(p.clientBin).toLowerCase();

    let matchIdx = -1;
    for (let i = 0; i < list.length; i++) {
      if (requestedId && list[i].id.toLowerCase() === requestedId.toLowerCase()) {
        matchIdx = i;
        break;
      }
      if (!requestedId && list[i].clientName.toLowerCase() === normName) {
        if (!reqBin || list[i].clientBin.toLowerCase() === reqBin) {
          matchIdx = i;
          break;
        }
      }
    }

    let nextId = requestedId;
    if (!nextId) {
      if (matchIdx >= 0 && list[matchIdx].id) {
        nextId = list[matchIdx].id;
      } else {
        let maxNum = 0;
        for (let k = 0; k < list.length; k++) {
          const m = String(list[k].id || '').match(/(\d+)$/);
          if (m) {
            const n = parseInt(m[1], 10);
            if (isFinite(n) && n > maxNum) maxNum = n;
          }
        }
        nextId = 'MC-' + String(maxNum + 1).padStart(3, '0');
      }
    }

    const nowStr = Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm a');
    const savedClient = {
      id: nextId,
      clientName: clientName,
      clientAddress: mushakCleanCell_(p.clientAddress),
      clientBin: mushakCleanCell_(p.clientBin),
      certificateNo: mushakCleanCell_(p.certificateNo),
      dateOfIssue: mushakCleanCell_(p.dateOfIssue),
      mushak63No: mushakCleanCell_(p.mushak63No),
      mushak63Date: mushakCleanCell_(p.mushak63Date),
      supplyAmount: mushakCleanCell_(p.supplyAmount),
      vatAmount: mushakCleanCell_(p.vatAmount),
      vatWithheld: mushakCleanCell_(p.vatWithheld),
      officerName: mushakCleanCell_(p.officerName),
      officerDesignation: mushakCleanCell_(p.officerDesignation),
      updatedAt: nowStr
    };

    if (matchIdx >= 0) {
      list[matchIdx] = savedClient;
    } else {
      list.unshift(savedClient);
    }

    mushakWriteClients_(sh, list);
    return {
      ok: true,
      tabName: sh.getName(),
      client: savedClient,
      clients: list,
      message: (matchIdx >= 0 ? 'Updated' : 'Saved') + ' "' + clientName + '" in ' + sh.getName() + '.'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function handleMushakDelete_(payload) {
  const id = mushakCleanCell_(payload && payload.id);
  if (!id) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Client ID is required.'
    };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getPfSpreadsheet_();
    const sh = getOrCreateMushak66Sheet_(ss);
    const list = mushakReadClients_(sh);
    const nextList = [];
    let removed = null;
    for (let i = 0; i < list.length; i++) {
      if (list[i].id.toLowerCase() === id.toLowerCase()) {
        removed = list[i];
      } else {
        nextList.push(list[i]);
      }
    }
    if (!removed) {
      return {
        ok: false,
        code: 'NOT_FOUND',
        message: 'Client not found in ' + sh.getName() + '.'
      };
    }
    mushakWriteClients_(sh, nextList);
    return {
      ok: true,
      tabName: sh.getName(),
      removedId: removed.id,
      clients: nextList,
      message: 'Deleted "' + removed.clientName + '" from ' + sh.getName() + '.'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

// ============================================================================
// Developer Deadline Reminders ("Deadline Reminders" tab)
// ============================================================================
const DEADLINE_TAB_NAME_ = 'Deadline Reminders';
const DEADLINE_LEGACY_TABS_ = ['Deadlines', 'Reminders'];
const DEADLINE_HEADERS_ = [
  'ID',
  'Title',
  'Due Date',
  'Category',
  'Repeat',
  'Priority',
  'Status',
  'Notes',
  'Completed At',
  'Updated At'
];
const DEADLINE_COL_WIDTHS_ = [95, 240, 120, 130, 100, 95, 95, 280, 155, 155];

function getOrCreateDeadlineSheet_(ss) {
  const targetSs = ss || getPfSpreadsheet_();
  let sh = resolveSheetByAliases_(targetSs, DEADLINE_TAB_NAME_, DEADLINE_LEGACY_TABS_, 'deadlines');
  const isNew = !sh;
  if (!sh) {
    sh = targetSs.insertSheet(DEADLINE_TAB_NAME_);
  }
  const colCount = DEADLINE_HEADERS_.length;
  ensureSheetGridCapacity_(sh, 2, colCount);

  if (isNew || sh.getLastRow() < 1) {
    sh.getRange(1, 1, 1, colCount)
      .setValues([DEADLINE_HEADERS_])
      .setFontFamily('Calibri')
      .setFontSize(10.5)
      .setFontWeight('bold')
      .setFontColor('#ffffff')
      .setBackground('#92400e')
      .setHorizontalAlignment('left')
      .setVerticalAlignment('middle');
    sh.setRowHeight(1, 26);
    sh.setFrozenRows(1);
    for (let c = 0; c < DEADLINE_COL_WIDTHS_.length; c++) {
      sh.setColumnWidth(c + 1, DEADLINE_COL_WIDTHS_[c]);
    }
    try { sh.setTabColor('#d97706'); } catch (_) {}
  }
  applyManagedSheetAutoState_(sh, 'deadlines');
  return sh;
}

function deadlineCleanCell_(raw) {
  return String(raw == null ? '' : raw).replace(/\r\n/g, ' ').replace(/\n/g, ' ').trim();
}

function deadlineSafeText_(raw) {
  const cleaned = deadlineCleanCell_(raw);
  return nrSafeCellText_(cleaned);
}

function deadlineReadItems_(sh) {
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  const rows = sh.getRange(2, 1, lastRow - 1, DEADLINE_HEADERS_.length).getDisplayValues();
  const list = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const title = deadlineCleanCell_(r[1]);
    if (!title) continue;
    list.push({
      id: deadlineCleanCell_(r[0]) || ('DL-' + String(i + 1).padStart(3, '0')),
      title: title,
      dueDate: deadlineCleanCell_(r[2]),
      category: deadlineCleanCell_(r[3]) || 'General',
      repeat: deadlineCleanCell_(r[4]).toLowerCase() || 'none',
      priority: deadlineCleanCell_(r[5]).toLowerCase() || 'normal',
      status: deadlineCleanCell_(r[6]).toLowerCase() === 'done' ? 'done' : 'pending',
      notes: deadlineCleanCell_(r[7]),
      completedAt: deadlineCleanCell_(r[8]),
      updatedAt: deadlineCleanCell_(r[9])
    });
  }
  return list;
}

function deadlineWriteItems_(sh, items) {
  const colCount = DEADLINE_HEADERS_.length;
  const maxRows = Math.max(sh.getMaxRows(), items.length + 2);
  ensureSheetGridCapacity_(sh, maxRows, colCount);

  const existingRows = sh.getLastRow();
  if (existingRows >= 2) {
    sh.getRange(2, 1, existingRows - 1, colCount).clearContent();
  }

  if (items.length === 0) return;

  const data = [];
  for (let i = 0; i < items.length; i++) {
    const d = items[i];
    data.push([
      deadlineSafeText_(d.id),
      deadlineSafeText_(d.title),
      deadlineSafeText_(d.dueDate),
      deadlineSafeText_(d.category || 'General'),
      deadlineSafeText_(d.repeat || 'none'),
      deadlineSafeText_(d.priority || 'normal'),
      deadlineSafeText_(d.status === 'done' ? 'done' : 'pending'),
      deadlineSafeText_(d.notes),
      deadlineSafeText_(d.completedAt),
      deadlineSafeText_(d.updatedAt)
    ]);
  }

  const range = sh.getRange(2, 1, data.length, colCount);
  range.setNumberFormat('@');
  range.setValues(data);
  range.setFontFamily('Calibri')
    .setFontSize(10)
    .setVerticalAlignment('middle');
}

function handleDeadlineList_() {
  const ss = getPfSpreadsheet_();
  const sh = getOrCreateDeadlineSheet_(ss);
  const items = deadlineReadItems_(sh);
  return {
    ok: true,
    tabName: sh.getName(),
    items: items
  };
}

function handleDeadlineSave_(payload) {
  const p = payload && payload.item ? payload.item : (payload || {});
  const title = deadlineCleanCell_(p.title);
  if (!title) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Reminder title is required.'
    };
  }
  const dueDate = deadlineCleanCell_(p.dueDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Due date must use YYYY-MM-DD format.'
    };
  }

  const allowedRepeats = { none: true, monthly: true, quarterly: true, yearly: true };
  const rawRepeat = deadlineCleanCell_(p.repeat).toLowerCase();
  const repeat = allowedRepeats[rawRepeat] ? rawRepeat : 'none';

  const allowedPriorities = { high: true, normal: true, low: true };
  const rawPriority = deadlineCleanCell_(p.priority).toLowerCase();
  const priority = allowedPriorities[rawPriority] ? rawPriority : 'normal';

  const status = deadlineCleanCell_(p.status).toLowerCase() === 'done' ? 'done' : 'pending';

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getPfSpreadsheet_();
    const sh = getOrCreateDeadlineSheet_(ss);
    const list = deadlineReadItems_(sh);
    const requestedId = deadlineCleanCell_(p.id);
    let matchIdx = -1;
    if (requestedId) {
      for (let i = 0; i < list.length; i++) {
        if (list[i].id.toLowerCase() === requestedId.toLowerCase()) {
          matchIdx = i;
          break;
        }
      }
    }

    let nextId = requestedId;
    if (!nextId) {
      let maxNum = 0;
      for (let k = 0; k < list.length; k++) {
        const m = String(list[k].id || '').match(/(\d+)$/);
        if (m) {
          const n = parseInt(m[1], 10);
          if (isFinite(n) && n > maxNum) maxNum = n;
        }
      }
      nextId = 'DL-' + String(maxNum + 1).padStart(3, '0');
    }

    const nowStr = Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm a');
    const saved = {
      id: nextId,
      title: title,
      dueDate: dueDate,
      category: deadlineCleanCell_(p.category) || 'General',
      repeat: repeat,
      priority: priority,
      status: status,
      notes: deadlineCleanCell_(p.notes),
      completedAt: deadlineCleanCell_(p.completedAt),
      updatedAt: nowStr
    };

    if (matchIdx >= 0) {
      list[matchIdx] = saved;
    } else {
      list.unshift(saved);
    }

    deadlineWriteItems_(sh, list);
    return {
      ok: true,
      tabName: sh.getName(),
      item: saved,
      items: list,
      message: (matchIdx >= 0 ? 'Updated' : 'Added') + ' "' + title + '" in ' + sh.getName() + '.'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function handleDeadlineDelete_(payload) {
  const id = deadlineCleanCell_(payload && payload.id);
  if (!id) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Reminder ID is required.'
    };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getPfSpreadsheet_();
    const sh = getOrCreateDeadlineSheet_(ss);
    const list = deadlineReadItems_(sh);
    const nextList = [];
    let removed = null;
    for (let i = 0; i < list.length; i++) {
      if (list[i].id.toLowerCase() === id.toLowerCase()) {
        removed = list[i];
      } else {
        nextList.push(list[i]);
      }
    }
    if (!removed) {
      return {
        ok: false,
        code: 'NOT_FOUND',
        message: 'Reminder not found in ' + sh.getName() + '.'
      };
    }
    deadlineWriteItems_(sh, nextList);
    return {
      ok: true,
      tabName: sh.getName(),
      removedId: removed.id,
      items: nextList,
      message: 'Deleted "' + removed.title + '" from ' + sh.getName() + '.'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

// ============================================================================
// Expense Claims Tab Storage (CONFIG defaults, permanent custom HEADs, CLAIMs)
// ============================================================================
const EXPENSE_CLAIM_TAB_NAME_ = 'Expense Claims';
const EXPENSE_CLAIM_HEADERS_ = [
  'Record Type',
  'Claim ID',
  'Submitted Date',
  'Signature Date',
  'Month',
  'Bill From',
  'Bill To',
  'Branch',
  'Claimant Name',
  'Designation',
  'Department',
  'Cost Centre',
  'Total Amount',
  'Head Date',
  'Head Name',
  'Head Amount',
  'Items JSON',
  'Updated At'
];
const EXPENSE_CLAIM_COL_WIDTHS_ = [
  100, 135, 112, 112, 95, 105, 105, 135, 160, 150, 110, 95, 110, 105, 220, 105, 320, 155
];

function ecApplyHeader_(sh) {
  const colCount = EXPENSE_CLAIM_HEADERS_.length;
  ensureSheetGridCapacity_(sh, 2, colCount);
  sh.getRange(1, 1, 1, colCount)
    .setValues([EXPENSE_CLAIM_HEADERS_])
    .setFontFamily('Calibri')
    .setFontSize(10.5)
    .setFontWeight('bold')
    .setFontColor('#ffffff')
    .setBackground('#047857')
    .setHorizontalAlignment('left')
    .setVerticalAlignment('middle');
  sh.setRowHeight(1, 26);
  sh.setFrozenRows(1);
  for (let c = 0; c < EXPENSE_CLAIM_COL_WIDTHS_.length; c++) {
    sh.setColumnWidth(c + 1, EXPENSE_CLAIM_COL_WIDTHS_[c]);
  }
  try { sh.setTabColor('#059669'); } catch (_) {}
}

function ecIsLegacyLayout_(sh) {
  if (!sh || sh.getLastRow() < 1) return false;
  const col4 = ecClean_(sh.getRange(1, 4).getDisplayValue()).toLowerCase();
  return col4 === 'month';
}

function ecHeaderMatches_(sh) {
  if (!sh || sh.getLastRow() < 1) return false;
  const colCount = EXPENSE_CLAIM_HEADERS_.length;
  if (sh.getMaxColumns() < colCount) return false;
  const existing = sh.getRange(1, 1, 1, colCount).getDisplayValues()[0];
  for (let i = 0; i < colCount; i++) {
    if (ecClean_(existing[i]) !== EXPENSE_CLAIM_HEADERS_[i]) return false;
  }
  return true;
}

function getOrCreateExpenseClaimSheet_(ss) {
  const targetSs = ss || getPfSpreadsheet_();
  let sh = targetSs.getSheetByName(EXPENSE_CLAIM_TAB_NAME_);
  const isNew = !sh;
  if (!sh) {
    sh = targetSs.insertSheet(EXPENSE_CLAIM_TAB_NAME_);
  }
  ensureSheetGridCapacity_(sh, 2, EXPENSE_CLAIM_HEADERS_.length);

  if (isNew || sh.getLastRow() < 1) {
    ecApplyHeader_(sh);
  }
  return sh;
}

function ecClean_(raw) {
  return String(raw == null ? '' : raw).replace(/\r\n/g, ' ').replace(/\n/g, ' ').trim();
}

function ecSafe_(raw) {
  return nrSafeCellText_(ecClean_(raw));
}

function ecReadState_(sh) {
  const state = {
    config: {
      branch: 'Cumilla Branch',
      name: 'Abdullahil Kuafi',
      designation: 'Operations Officer',
      department: 'MSD',
      defaultCostCentre: 'MSD',
      lastSubmissionDate: '',
      signatureDate: '',
      periodMonth: '',
      billFrom: '',
      billTo: ''
    },
    customHeads: [],
    claims: []
  };
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return state;

  const isLegacy = ecIsLegacyLayout_(sh);
  const readCols = isLegacy ? 16 : EXPENSE_CLAIM_HEADERS_.length;
  const availCols = Math.min(sh.getMaxColumns(), readCols);
  const rows = sh.getRange(2, 1, lastRow - 1, availCols).getDisplayValues();
  const headSeen = {};

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const recType = ecClean_(r[0]).toUpperCase();
    if (recType === 'CLAIM_ITEM') {
      // Derived from CLAIM.items on write; ignore on read to avoid duplicates.
      continue;
    }

    if (isLegacy) {
      if (recType === 'CONFIG') {
        const subDate = ecClean_(r[2]);
        const periodMonth = ecClean_(r[3]);
        const billFrom = ecClean_(r[4]);
        const billTo = ecClean_(r[5]);
        const branch = ecClean_(r[6]);
        const name = ecClean_(r[7]);
        const desig = ecClean_(r[8]);
        const dept = ecClean_(r[9]);
        const cc = ecClean_(r[10]);
        if (/^\d{4}-\d{2}-\d{2}$/.test(subDate)) state.config.lastSubmissionDate = subDate;
        if (periodMonth) state.config.periodMonth = periodMonth;
        if (billFrom) state.config.billFrom = billFrom;
        if (billTo) state.config.billTo = billTo;
        if (branch) state.config.branch = branch;
        if (name) state.config.name = name;
        if (desig) state.config.designation = desig;
        if (dept) state.config.department = dept;
        if (cc) state.config.defaultCostCentre = cc;
      } else if (recType === 'HEAD') {
        const headName = ecClean_(r[12]);
        if (headName && !headSeen[headName.toLowerCase()]) {
          headSeen[headName.toLowerCase()] = true;
          state.customHeads.push(headName);
        }
      } else if (recType === 'CLAIM') {
        let items = [];
        const rawJson = String(r[14] || '').trim();
        if (rawJson) {
          try {
            const parsed = JSON.parse(rawJson);
            if (Array.isArray(parsed)) items = parsed;
          } catch (_) {}
        }
        const subDate = ecClean_(r[2]);
        state.claims.push({
          id: ecClean_(r[1]),
          submittedDate: subDate,
          signatureDate: ecClean_(r[5]) || subDate,
          periodMonth: ecClean_(r[3]),
          billFrom: ecClean_(r[4]),
          billTo: ecClean_(r[5]),
          branch: ecClean_(r[6]),
          name: ecClean_(r[7]),
          designation: ecClean_(r[8]),
          department: ecClean_(r[9]),
          defaultCostCentre: ecClean_(r[10]),
          totalAmount: Number(String(r[11] || '0').replace(/[^0-9.-]/g, '')) || 0,
          items: items,
          updatedAt: ecClean_(r[15])
        });
      }
      continue;
    }

    if (recType === 'CONFIG') {
      const subDate = ecClean_(r[2]);
      const sigDate = ecClean_(r[3]);
      const periodMonth = ecClean_(r[4]);
      const billFrom = ecClean_(r[5]);
      const billTo = ecClean_(r[6]);
      const branch = ecClean_(r[7]);
      const name = ecClean_(r[8]);
      const desig = ecClean_(r[9]);
      const dept = ecClean_(r[10]);
      const cc = ecClean_(r[11]);
      if (/^\d{4}-\d{2}-\d{2}$/.test(subDate)) state.config.lastSubmissionDate = subDate;
      if (sigDate) state.config.signatureDate = sigDate;
      if (periodMonth) state.config.periodMonth = periodMonth;
      if (billFrom) state.config.billFrom = billFrom;
      if (billTo) state.config.billTo = billTo;
      if (branch) state.config.branch = branch;
      if (name) state.config.name = name;
      if (desig) state.config.designation = desig;
      if (dept) state.config.department = dept;
      if (cc) state.config.defaultCostCentre = cc;
    } else if (recType === 'HEAD') {
      const headName = ecClean_(r[14]);
      if (headName && !headSeen[headName.toLowerCase()]) {
        headSeen[headName.toLowerCase()] = true;
        state.customHeads.push(headName);
      }
    } else if (recType === 'CLAIM') {
      let items = [];
      const rawJson = String(r[16] || '').trim();
      if (rawJson) {
        try {
          const parsed = JSON.parse(rawJson);
          if (Array.isArray(parsed)) items = parsed;
        } catch (_) {}
      }
      state.claims.push({
        id: ecClean_(r[1]),
        submittedDate: ecClean_(r[2]),
        signatureDate: ecClean_(r[3]),
        periodMonth: ecClean_(r[4]),
        billFrom: ecClean_(r[5]),
        billTo: ecClean_(r[6]),
        branch: ecClean_(r[7]),
        name: ecClean_(r[8]),
        designation: ecClean_(r[9]),
        department: ecClean_(r[10]),
        defaultCostCentre: ecClean_(r[11]),
        totalAmount: Number(String(r[12] || '0').replace(/[^0-9.-]/g, '')) || 0,
        items: items,
        updatedAt: ecClean_(r[17])
      });
    }
  }
  return state;
}

function ecWriteState_(sh, state) {
  const colCount = EXPENSE_CLAIM_HEADERS_.length;
  const rows = [];
  const bgRows = [];
  const nowStr = Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm a');
  const cfg = state.config || {};

  if (!ecHeaderMatches_(sh)) {
    ecApplyHeader_(sh);
  }

  rows.push([
    'CONFIG',
    'CONFIG',
    ecSafe_(cfg.lastSubmissionDate || ''),
    ecSafe_(cfg.signatureDate || ''),
    ecSafe_(cfg.periodMonth || ''),
    ecSafe_(cfg.billFrom || ''),
    ecSafe_(cfg.billTo || ''),
    ecSafe_(cfg.branch || 'Cumilla Branch'),
    ecSafe_(cfg.name || 'Abdullahil Kuafi'),
    ecSafe_(cfg.designation || 'Operations Officer'),
    ecSafe_(cfg.department || 'MSD'),
    ecSafe_(cfg.defaultCostCentre || 'MSD'),
    '',
    '',
    '',
    '',
    '',
    ecSafe_(nowStr)
  ]);
  bgRows.push(new Array(colCount).fill('#f0fdf4'));

  const heads = Array.isArray(state.customHeads) ? state.customHeads : [];
  for (let i = 0; i < heads.length; i++) {
    const h = ecClean_(heads[i]);
    if (!h) continue;
    rows.push([
      'HEAD',
      'HEAD-' + String(i + 1).padStart(3, '0'),
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      ecSafe_(h),
      '',
      '',
      ecSafe_(nowStr)
    ]);
    bgRows.push(new Array(colCount).fill('#f8fafc'));
  }

  const claims = Array.isArray(state.claims) ? state.claims : [];
  for (let j = 0; j < claims.length; j++) {
    const c = claims[j];
    const items = Array.isArray(c.items) ? c.items : [];
    const summaryHead = items.length === 1
      ? ecClean_(items[0].description)
      : (items.length > 1 ? items.length + ' heads' : '');
    const singleHeadDate = items.length === 1
      ? ecClean_(items[0].itemDate || c.billTo || c.submittedDate)
      : '';
    const updatedAt = ecClean_(c.updatedAt || nowStr);

    rows.push([
      'CLAIM',
      ecSafe_(c.id),
      ecSafe_(c.submittedDate),
      ecSafe_(c.signatureDate),
      ecSafe_(c.periodMonth),
      ecSafe_(c.billFrom),
      ecSafe_(c.billTo),
      ecSafe_(c.branch),
      ecSafe_(c.name),
      ecSafe_(c.designation),
      ecSafe_(c.department),
      ecSafe_(c.defaultCostCentre),
      ecSafe_(String(Number(c.totalAmount || 0).toFixed(2))),
      ecSafe_(singleHeadDate),
      ecSafe_(summaryHead),
      ecSafe_(items.length === 1 ? String(Number(items[0].amount || 0).toFixed(2)) : ''),
      String(JSON.stringify(items)),
      ecSafe_(updatedAt)
    ]);
    bgRows.push(new Array(colCount).fill('#ecfdf5'));

    // Emit readable per-head rows so every Head Date, Head Name, CC, and Amount
    // is directly visible and filterable in Sheets without parsing JSON.
    for (let k = 0; k < items.length; k++) {
      const it = items[k] || {};
      const itemDate = ecClean_(it.itemDate || c.billTo || c.submittedDate);
      const itemCc = ecClean_(it.costCentre) || ecClean_(c.defaultCostCentre);
      rows.push([
        'CLAIM_ITEM',
        ecSafe_(c.id),
        ecSafe_(c.submittedDate),
        ecSafe_(c.signatureDate),
        ecSafe_(c.periodMonth),
        ecSafe_(c.billFrom),
        ecSafe_(c.billTo),
        ecSafe_(c.branch),
        ecSafe_(c.name),
        ecSafe_(c.designation),
        ecSafe_(c.department),
        ecSafe_(itemCc),
        '',
        ecSafe_(itemDate),
        ecSafe_(it.description),
        ecSafe_(String(Number(it.amount || 0).toFixed(2))),
        '',
        ecSafe_(updatedAt)
      ]);
      bgRows.push(new Array(colCount).fill('#ffffff'));
    }
  }

  const neededRows = Math.max(sh.getMaxRows(), rows.length + 2);
  ensureSheetGridCapacity_(sh, neededRows, colCount);

  const existingLastRow = sh.getLastRow();
  if (existingLastRow >= 2) {
    sh.getRange(2, 1, existingLastRow - 1, colCount)
      .clearContent()
      .setBackground('#ffffff');
  }

  if (rows.length > 0) {
    const range = sh.getRange(2, 1, rows.length, colCount);
    range.setNumberFormat('@');
    range.setValues(rows);
    range.setBackgrounds(bgRows);
    range.setFontFamily('Calibri')
      .setFontSize(10)
      .setVerticalAlignment('middle');
  }
}

function handleExpenseClaimState_() {
  const ss = getPfSpreadsheet_();
  const sh = getOrCreateExpenseClaimSheet_(ss);
  const state = ecReadState_(sh);
  return {
    ok: true,
    tabName: sh.getName(),
    config: state.config,
    customHeads: state.customHeads,
    claims: state.claims.slice(0, 30)
  };
}

function handleExpenseClaimHeadAdd_(payload) {
  const headName = ecClean_(payload && (payload.headName || payload.name));
  if (!headName) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Expense head name is required.'
    };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getPfSpreadsheet_();
    const sh = getOrCreateExpenseClaimSheet_(ss);
    const state = ecReadState_(sh);
    const exists = state.customHeads.some(function (h) {
      return h.toLowerCase() === headName.toLowerCase();
    });
    if (!exists) {
      state.customHeads.push(headName);
      ecWriteState_(sh, state);
    }
    return {
      ok: true,
      tabName: sh.getName(),
      customHeads: state.customHeads,
      message: exists
        ? 'Expense head already saved.'
        : 'Saved "' + headName + '" to ' + sh.getName() + '.'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function handleExpenseClaimSave_(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getPfSpreadsheet_();
    const sh = getOrCreateExpenseClaimSheet_(ss);
    const state = ecReadState_(sh);

    const now = new Date();
    const todayIso = Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'yyyy-MM-dd');
    const cfgIn = p.config && typeof p.config === 'object' ? p.config : p;
    const branch = ecClean_(cfgIn.branch);
    const name = ecClean_(cfgIn.name);
    const designation = ecClean_(cfgIn.designation);
    const department = ecClean_(cfgIn.department);
    const defaultCostCentre = ecClean_(cfgIn.defaultCostCentre);

    const rawSubmitted = ecClean_(p.submittedDate);
    const submittedDate = /^\d{4}-\d{2}-\d{2}$/.test(rawSubmitted) ? rawSubmitted : todayIso;
    const signatureDate = ecClean_(p.signatureDate || p.docDate);
    const periodMonth = ecClean_(p.periodMonth);
    const billFrom = ecClean_(p.billFrom);
    const billTo = ecClean_(p.billTo);
    const rawLastSubmit = ecClean_(p.lastSubmissionDate);

    if (branch) state.config.branch = branch;
    if (name) state.config.name = name;
    if (designation) state.config.designation = designation;
    if (department) state.config.department = department;
    if (defaultCostCentre) state.config.defaultCostCentre = defaultCostCentre;
    if (signatureDate) state.config.signatureDate = signatureDate;
    if (periodMonth) state.config.periodMonth = periodMonth;
    if (billFrom) state.config.billFrom = billFrom;
    if (billTo) state.config.billTo = billTo;

    const headSeen = {};
    state.customHeads.forEach(function (h) {
      headSeen[h.toLowerCase()] = true;
    });
    const newHeads = Array.isArray(p.customHeads) ? p.customHeads : [];
    newHeads.forEach(function (rawH) {
      const h = ecClean_(rawH);
      if (h && !headSeen[h.toLowerCase()]) {
        headSeen[h.toLowerCase()] = true;
        state.customHeads.push(h);
      }
    });

    const saveClaim = p.saveClaim !== false;
    let claimId = '';
    let savedClaimItems = false;
    if (saveClaim && Array.isArray(p.items)) {
      const cleanItems = [];
      let total = 0;
      for (let i = 0; i < p.items.length; i++) {
        const it = p.items[i] || {};
        const desc = ecClean_(it.description);
        const amt = Number(String(it.amount == null ? '' : it.amount).replace(/[^0-9.-]/g, '')) || 0;
        if (!desc || amt <= 0) continue;
        cleanItems.push({
          sl: cleanItems.length + 1,
          itemDate: ecClean_(it.itemDate) || billTo || submittedDate,
          description: desc,
          costCentre: ecClean_(it.costCentre) || state.config.defaultCostCentre || 'MSD',
          amount: Math.round(amt * 100) / 100
        });
        total += amt;
      }

      if (cleanItems.length > 0) {
        savedClaimItems = true;
        const nowStr = Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm a');
        const datePart = submittedDate.replace(/-/g, '');
        let seq = 1;
        state.claims.forEach(function (c) {
          if (String(c.id || '').indexOf('EC-' + datePart + '-') === 0) {
            const m = String(c.id).match(/(\d+)$/);
            if (m) {
              const n = parseInt(m[1], 10);
              if (isFinite(n) && n >= seq) seq = n + 1;
            }
          }
        });
        claimId = 'EC-' + datePart + '-' + String(seq).padStart(3, '0');
        state.claims.unshift({
          id: claimId,
          submittedDate: submittedDate,
          signatureDate: signatureDate || submittedDate,
          periodMonth: periodMonth,
          billFrom: billFrom,
          billTo: billTo,
          branch: state.config.branch,
          name: state.config.name,
          designation: state.config.designation,
          department: state.config.department,
          defaultCostCentre: state.config.defaultCostCentre,
          totalAmount: Math.round(total * 100) / 100,
          items: cleanItems,
          updatedAt: nowStr
        });
      }
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(rawLastSubmit)) {
      state.config.lastSubmissionDate = rawLastSubmit;
    } else if (savedClaimItems) {
      const nextLast = /^\d{4}-\d{2}-\d{2}$/.test(billTo) ? billTo : submittedDate;
      state.config.lastSubmissionDate = nextLast;
    }

    ecWriteState_(sh, state);
    return {
      ok: true,
      tabName: sh.getName(),
      claimId: claimId,
      config: state.config,
      customHeads: state.customHeads,
      claims: state.claims.slice(0, 30),
      message: claimId
        ? 'Saved claim ' + claimId + ' with dates to "' + sh.getName() + '".'
        : 'Saved defaults, dates, and expense heads to "' + sh.getName() + '".'
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

