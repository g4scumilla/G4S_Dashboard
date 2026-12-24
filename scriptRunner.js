/**
 * Admin Apps Script Runner Module (scriptRunner.js)
 * Lets signed-in Admins run allowlisted Apps Script tasks directly inside
 * Admin Controls — protected by a secret SCRIPT_RUNNER_KEY stored in Apps Script
 * Script Properties (never hardcoded in source code).
 */

const SCRIPT_RUNNER_URL =
  'https://script.google.com/macros/s/AKfycbwBMnDoMwWe6hfbB-pCsxMgfk-TZDI1yXfxovpT9VSoF4gteW5HxNx0j_T30m7pxtisKA/exec';
const SCRIPT_RUNNER_KEY_STORAGE = 'g4s_script_runner_key_v1';
const SCRIPT_RUNNER_EXTRA_SHEET_STORAGE = 'g4s_script_runner_extra_sheet_v1';
const SCRIPT_RUNNER_BANK_SHEET_STORAGE = 'g4s_script_runner_bank_sheet_v1';

const PERMANENT_TASK_IDS = new Set([
  'build_guards_master',
  'extract_bank_accounts',
  'email_sync_get_config',
  'email_sync_save_config',
  'email_sync_preview',
  'email_sync_run',
  'health_summary'
]);

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_UPLOAD_EXT = /\.(xlsx|xls|csv|ods)$/i;

const state = {
  tasks: [],
  keyConfigured: null,
  savedGuardsSheetConfigured: false,
  savedBankSheetConfigured: false,
  emailSyncScheduleEnabled: false,
  emailSyncScheduleHours: 0,
  emailSyncLastRunAt: '',
  uploadedGuardsFile: null, // { fileName, sheets: [{ name, rows }], totalRows }
  uploadedBankFile: null,   // { fileName, sheets: [{ name, rows }], totalRows }
  loadingTasks: false,
  runningTaskId: '',
  pendingConfirmTaskId: '',
  lastResult: null,
  deps: {
    isAdminLoggedIn: () => false,
    t: (key) => key
  },
  els: {}
};

function $(id) {
  return document.getElementById(id);
}

function tr(key, fallback) {
  const fn = state.deps && state.deps.t;
  if (typeof fn === 'function') {
    const val = fn(key);
    if (val && val !== key) return val;
  }
  return fallback;
}

function showBanner(kind, message) {
  const banner = state.els.banner;
  const textEl = state.els.bannerText;
  if (!banner || !textEl) return;
  if (!message) {
    banner.classList.add('hidden');
    textEl.textContent = '';
    return;
  }
  banner.classList.remove('hidden', 'is-error', 'is-success', 'is-info');
  if (kind === 'error') banner.classList.add('is-error');
  else if (kind === 'success') banner.classList.add('is-success');
  else banner.classList.add('is-info');
  textEl.textContent = message;
}

function syncGate() {
  const isAdmin = Boolean(state.deps.isAdminLoggedIn && state.deps.isAdminLoggedIn());
  if (state.els.gate) state.els.gate.classList.toggle('hidden', isAdmin);
  if (state.els.authContent) state.els.authContent.classList.toggle('hidden', !isAdmin);
  return isAdmin;
}

function loadSavedKey() {
  try {
    return localStorage.getItem(SCRIPT_RUNNER_KEY_STORAGE) || '';
  } catch (_) {
    return '';
  }
}

function saveKeyIfChecked() {
  const input = state.els.keyInput;
  const remember = state.els.rememberKey;
  if (!input || !remember) return;
  try {
    if (remember.checked && input.value.trim()) {
      localStorage.setItem(SCRIPT_RUNNER_KEY_STORAGE, input.value.trim());
    } else if (!remember.checked) {
      localStorage.removeItem(SCRIPT_RUNNER_KEY_STORAGE);
    }
  } catch (_) {}
}

function renderKeyStatus() {
  const pill = state.els.keyStatus;
  if (!pill) return;
  pill.classList.remove('is-ok', 'is-warn');
  if (state.keyConfigured === true) {
    pill.textContent = tr('srun.keyReady', 'Key configured');
    pill.classList.add('is-ok');
  } else if (state.keyConfigured === false) {
    pill.textContent = tr('srun.keyMissing', 'Key not set in Apps Script');
    pill.classList.add('is-warn');
  } else {
    pill.textContent = tr('srun.keyUnknown', 'Checking...');
  }
}

function renderSavedSheetBadges() {
  if (state.els.guardsSavedStatus) {
    const show = Boolean(state.savedGuardsSheetConfigured);
    state.els.guardsSavedStatus.classList.toggle('hidden', !show);
  }
  if (state.els.bankSavedStatus) {
    const show = Boolean(state.savedBankSheetConfigured);
    state.els.bankSavedStatus.classList.toggle('hidden', !show);
  }
}

function renderEmailSchedBadge() {
  const badge = state.els.emailSchedStatus;
  if (!badge) return;
  const hrs = Number(state.emailSyncScheduleHours || 0);
  if (state.emailSyncScheduleEnabled && hrs > 0) {
    badge.textContent = hrs === 24 ? 'Auto: Daily' : `Auto: Every ${hrs}h`;
  } else {
    badge.textContent = tr('srun.emailSchedOff', 'Auto: Off');
  }
}

function syncPermanentButtons() {
  const isBusy = Boolean(state.runningTaskId);
  if (state.els.guardsRunBtn) {
    state.els.guardsRunBtn.disabled = isBusy;
    state.els.guardsRunBtn.textContent = state.runningTaskId === 'build_guards_master'
      ? tr('srun.running', 'Running...')
      : tr('srun.runBtn', 'Run');
  }
  if (state.els.bankRunBtn) {
    state.els.bankRunBtn.disabled = isBusy;
    state.els.bankRunBtn.textContent = state.runningTaskId === 'extract_bank_accounts'
      ? tr('srun.running', 'Running...')
      : tr('srun.runBtn', 'Run');
  }
  if (state.els.guardsUploadBtn) state.els.guardsUploadBtn.disabled = isBusy;
  if (state.els.bankUploadBtn) state.els.bankUploadBtn.disabled = isBusy;
  if (state.els.emailLoadBtn) state.els.emailLoadBtn.disabled = isBusy;
  if (state.els.emailSaveBtn) state.els.emailSaveBtn.disabled = isBusy;
  if (state.els.emailPreviewBtn) {
    state.els.emailPreviewBtn.disabled = isBusy;
    state.els.emailPreviewBtn.textContent = state.runningTaskId === 'email_sync_preview'
      ? tr('srun.running', 'Running...')
      : tr('srun.emailPreviewBtn', 'Preview Emails');
  }
  if (state.els.emailRunBtn) {
    state.els.emailRunBtn.disabled = isBusy;
    state.els.emailRunBtn.textContent = state.runningTaskId === 'email_sync_run'
      ? tr('srun.running', 'Running...')
      : tr('srun.emailRunBtn', 'Sync Emails Now');
  }
  if (state.els.wagesSyncBtn) {
    state.els.wagesSyncBtn.disabled = isBusy;
    state.els.wagesSyncBtn.textContent = state.runningTaskId === 'wages_mail_sync'
      ? tr('srun.running', 'Running...')
      : tr('srun.wagesSyncBtn', 'Sync Wage Mail');
  }
  if (state.els.wagesRescanBtn) {
    state.els.wagesRescanBtn.disabled = isBusy;
    state.els.wagesRescanBtn.textContent = state.runningTaskId === 'wages_mail_rescan'
      ? tr('srun.running', 'Running...')
      : tr('srun.wagesRescanBtn', 'Re-scan All');
  }
  if (state.els.quotaCheckBtn) {
    state.els.quotaCheckBtn.disabled = isBusy;
    state.els.quotaCheckBtn.textContent = state.runningTaskId === 'health_summary'
      ? tr('srun.running', 'Running...')
      : tr('srun.quotaBtn', 'Check Now');
  }
}

function renderUploadedFilePill(kind) {
  const isGuards = kind === 'guards';
  const data = isGuards ? state.uploadedGuardsFile : state.uploadedBankFile;
  const pill = isGuards ? state.els.guardsFilePill : state.els.bankFilePill;
  const label = isGuards ? state.els.guardsFileLabel : state.els.bankFileLabel;
  if (!pill || !label) return;
  if (!data) {
    pill.classList.add('hidden');
    label.textContent = '';
    return;
  }
  label.textContent = `${data.fileName} (${data.sheets.length} tab${data.sheets.length === 1 ? '' : 's'}, ${data.totalRows} rows)`;
  pill.classList.remove('hidden');
}

async function parseSpreadsheetFile(file) {
  if (!file) return null;
  if (!ALLOWED_UPLOAD_EXT.test(file.name || '')) {
    throw new Error(tr('srun.uploadBadType', 'Please choose an Excel (.xlsx / .xls), CSV (.csv), or ODS file.'));
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(tr('srun.uploadTooBig', 'File is larger than 10 MB. Save only the required tabs and try again.'));
  }
  const XLSXLib = window.XLSX;
  if (!XLSXLib || typeof XLSXLib.read !== 'function') {
    throw new Error(tr('srun.uploadLibMissing', 'Spreadsheet reader is still loading. Wait a moment and try again.'));
  }

  const buf = await file.arrayBuffer();
  const wb = XLSXLib.read(buf, { type: 'array', cellDates: false });
  const sheetNames = Array.isArray(wb.SheetNames) ? wb.SheetNames.slice(0, 30) : [];
  const sheets = [];
  let totalRows = 0;

  for (let s = 0; s < sheetNames.length; s++) {
    const name = sheetNames[s];
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rawGrid = XLSXLib.utils.sheet_to_json(ws, {
      header: 1,
      defval: '',
      raw: false,
      blankrows: false
    });
    if (!Array.isArray(rawGrid) || rawGrid.length === 0) continue;

    const cleanRows = [];
    let maxCol = 0;
    const rowLimit = Math.min(rawGrid.length, 5000);
    for (let r = 0; r < rowLimit; r++) {
      const row = rawGrid[r];
      if (!Array.isArray(row)) continue;
      let lastNonEmpty = -1;
      const limit = Math.min(row.length, 60);
      const out = new Array(limit);
      for (let c = 0; c < limit; c++) {
        const val = row[c] === null || row[c] === undefined ? '' : String(row[c]).trim();
        out[c] = val;
        if (val !== '') lastNonEmpty = c;
      }
      if (lastNonEmpty < 0) continue;
      if (lastNonEmpty + 1 > maxCol) maxCol = lastNonEmpty + 1;
      cleanRows.push(out.slice(0, lastNonEmpty + 1));
    }

    if (cleanRows.length > 0 && maxCol >= 2) {
      sheets.push({ name: String(name || `Sheet${s + 1}`), rows: cleanRows });
      totalRows += cleanRows.length;
    }
  }

  if (sheets.length === 0) {
    throw new Error(tr('srun.uploadEmpty', 'No usable data rows were found in that file.'));
  }

  return {
    fileName: String(file.name || 'Uploaded File'),
    sheets,
    totalRows
  };
}

async function handleFileSelected(kind, fileInput) {
  const file = fileInput && fileInput.files && fileInput.files[0];
  if (!file) return;
  try {
    showBanner('info', tr('srun.uploadReading', 'Reading spreadsheet file...'));
    const parsed = await parseSpreadsheetFile(file);
    if (kind === 'guards') state.uploadedGuardsFile = parsed;
    else state.uploadedBankFile = parsed;
    renderUploadedFilePill(kind);
    showBanner('success', `${tr('srun.uploadReady', 'File ready')}: ${parsed.fileName} (${parsed.sheets.length} tab${parsed.sheets.length === 1 ? '' : 's'}, ${parsed.totalRows} rows). Tap Run.`);
  } catch (err) {
    if (kind === 'guards') state.uploadedGuardsFile = null;
    else state.uploadedBankFile = null;
    renderUploadedFilePill(kind);
    showBanner('error', String((err && err.message) || err || 'Could not read file.'));
  } finally {
    if (fileInput) fileInput.value = '';
  }
}

function renderResult() {
  const card = state.els.resultCard;
  const meta = state.els.resultMeta;
  const pre = state.els.resultPre;
  if (!card || !meta || !pre) return;
  if (!state.lastResult) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');
  const { ok, taskTitle, timestamp, body } = state.lastResult;
  meta.textContent = `${ok ? 'OK' : 'ERROR'} · ${taskTitle} · ${timestamp}`;
  meta.classList.toggle('is-err', !ok);
  meta.classList.toggle('is-ok', Boolean(ok));
  pre.textContent = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
}

function renderTasks() {
  const listEl = state.els.taskList;
  const emptyEl = state.els.emptyNote;
  const countEl = state.els.otherCount;
  if (!listEl) return;

  const utilityTasks = (state.tasks || []).filter(
    (task) => !task.permanent && !PERMANENT_TASK_IDS.has(task.id)
  );
  if (countEl) {
    countEl.textContent = utilityTasks.length > 0 ? String(utilityTasks.length) : '';
  }

  listEl.innerHTML = '';
  if (utilityTasks.length === 0) {
    if (emptyEl) {
      emptyEl.textContent = state.loadingTasks
        ? tr('srun.loadingTasks', 'Loading utility tasks...')
        : tr('srun.noTasks', 'No extra maintenance tasks loaded.');
      emptyEl.classList.remove('hidden');
    }
    return;
  }

  if (emptyEl) emptyEl.classList.add('hidden');

  utilityTasks.forEach((task) => {
    const row = document.createElement('div');
    row.className = 'srun-task-card';

    const top = document.createElement('div');
    top.className = 'srun-task-top';

    const copy = document.createElement('div');
    copy.className = 'srun-task-copy';

    const titleRow = document.createElement('div');
    titleRow.className = 'srun-task-title-row';

    const title = document.createElement('strong');
    title.className = 'srun-task-title';
    title.textContent = String(task.title || task.id);

    const badge = document.createElement('span');
    const risk = String(task.risk || 'safe').toLowerCase();
    badge.className = `srun-risk-badge is-${risk}`;
    badge.textContent =
      risk === 'high'
        ? tr('srun.riskHigh', 'Cleanup')
        : risk === 'write'
          ? tr('srun.riskWrite', 'Creates/Copies')
          : tr('srun.riskSafe', 'Read-Only');

    titleRow.appendChild(title);
    titleRow.appendChild(badge);

    const desc = document.createElement('p');
    desc.className = 'srun-task-desc';
    desc.textContent = String(task.description || '');

    copy.appendChild(titleRow);
    copy.appendChild(desc);

    const actions = document.createElement('div');
    actions.className = 'srun-task-actions';

    const isRunning = state.runningTaskId === task.id;
    const isBusy = Boolean(state.runningTaskId);
    const needsConfirm = risk === 'high';
    const isConfirming = state.pendingConfirmTaskId === task.id;

    if (needsConfirm && isConfirming) {
      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'btn btn-danger btn-compact srun-run-btn';
      confirmBtn.textContent = tr('srun.confirmRun', 'Confirm Run');
      confirmBtn.disabled = isBusy;
      confirmBtn.addEventListener('click', () => runTask(task));

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-secondary btn-compact srun-run-btn';
      cancelBtn.textContent = tr('srun.cancel', 'Cancel');
      cancelBtn.disabled = isBusy;
      cancelBtn.addEventListener('click', () => {
        state.pendingConfirmTaskId = '';
        renderTasks();
      });

      actions.appendChild(confirmBtn);
      actions.appendChild(cancelBtn);
    } else {
      const runBtn = document.createElement('button');
      runBtn.type = 'button';
      runBtn.className = risk === 'high'
        ? 'btn btn-secondary btn-compact srun-run-btn'
        : 'btn btn-primary btn-compact srun-run-btn';
      runBtn.disabled = isBusy;
      runBtn.textContent = isRunning
        ? tr('srun.running', 'Running...')
        : tr('srun.runBtn', 'Run');
      runBtn.addEventListener('click', () => {
        if (needsConfirm) {
          state.pendingConfirmTaskId = task.id;
          renderTasks();
          return;
        }
        runTask(task);
      });
      actions.appendChild(runBtn);
    }

    top.appendChild(copy);
    top.appendChild(actions);
    row.appendChild(top);
    listEl.appendChild(row);
  });
}

async function fetchTasks() {
  if (state.loadingTasks) return;
  state.loadingTasks = true;
  if (state.els.refreshBtn) state.els.refreshBtn.disabled = true;
  renderTasks();

  try {
    const resp = await fetch(`${SCRIPT_RUNNER_URL}?action=listadmintasks&_=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store'
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const payload = await resp.json();
    if (!payload || !payload.ok) {
      throw new Error(payload?.message || 'Could not load script tasks.');
    }
    state.tasks = Array.isArray(payload.tasks) ? payload.tasks : [];
    state.keyConfigured = Boolean(payload.keyConfigured);
    state.savedGuardsSheetConfigured = Boolean(payload.savedGuardsSheetConfigured);
    state.savedBankSheetConfigured = Boolean(payload.savedBankSheetConfigured);
    state.emailSyncScheduleEnabled = Boolean(payload.emailSyncScheduleEnabled);
    state.emailSyncScheduleHours = Number(payload.emailSyncScheduleHours || 0);
    state.emailSyncLastRunAt = String(payload.emailSyncLastRunAt || '');
    renderKeyStatus();
    renderSavedSheetBadges();
    renderEmailSchedBadge();
    if (state.els.emailMeta && state.emailSyncLastRunAt) {
      state.els.emailMeta.textContent = `Last email sync: ${state.emailSyncLastRunAt} · Optional Gmail label: G4S-Guards-Sync (processed emails get labeled G4S-Guards-Synced).`;
    }
    if (!payload.keyConfigured) {
      showBanner(
        'info',
        tr(
          'srun.setupHint',
          'One-time security setup: add SCRIPT_RUNNER_KEY in Apps Script → Project Settings → Script Properties.'
        )
      );
    } else {
      showBanner('', '');
    }
  } catch (err) {
    state.keyConfigured = null;
    renderKeyStatus();
    const rawMsg = String((err && err.message) || err || '');
    const msg = /UNKNOWN_ACTION/i.test(rawMsg)
      ? tr('srun.deployHint', 'Wait for the backend update to finish deploying, then tap Refresh.')
      : rawMsg;
    showBanner('error', msg);
  } finally {
    state.loadingTasks = false;
    if (state.els.refreshBtn) state.els.refreshBtn.disabled = false;
    renderTasks();
  }
}

async function runTask(task) {
  if (!syncGate() || state.runningTaskId) return;

  const runnerKey = String(state.els.keyInput?.value || '').trim();
  if (!runnerKey) {
    showBanner('error', tr('srun.enterKey', 'Enter your SCRIPT_RUNNER_KEY first to run tasks safely.'));
    state.els.keyInput?.focus();
    return;
  }

  const isBankTask = task.id === 'extract_bank_accounts';
  const isGuardsTask = task.id === 'build_guards_master';
  const isEmailGetTask = task.id === 'email_sync_get_config';
  const isEmailSaveTask = task.id === 'email_sync_save_config';
  const isEmailPreviewTask = task.id === 'email_sync_preview';
  const isEmailRunTask = task.id === 'email_sync_run';
  const bankSheetUrl = String(state.els.bankSheetInput?.value || '').trim();
  const extraSheetUrl = String(state.els.extraSheetInput?.value || '').trim();
  const overwriteExisting = Boolean(state.els.bankOverwrite?.checked);
  const addMissingGuards = state.els.bankAddMissing ? Boolean(state.els.bankAddMissing.checked) : true;
  const cumillaOnly = state.els.guardsCumillaOnly ? Boolean(state.els.guardsCumillaOnly.checked) : true;
  const activeUpload = isBankTask
    ? state.uploadedBankFile
    : (isGuardsTask ? state.uploadedGuardsFile : null);

  if (isBankTask && !activeUpload && !bankSheetUrl && !state.savedBankSheetConfigured) {
    showBanner('error', tr('srun.bankMissingUrl', 'Upload an Excel/CSV file or paste a Google Sheet link containing bank account numbers first.'));
    state.els.bankSheetInput?.focus();
    return;
  }

  saveKeyIfChecked();
  state.pendingConfirmTaskId = '';
  state.runningTaskId = task.id;
  syncPermanentButtons();
  renderTasks();
  showBanner('info', `${tr('srun.running', 'Running...')} ${task.title}`);

  try {
    try {
      if (extraSheetUrl) localStorage.setItem(SCRIPT_RUNNER_EXTRA_SHEET_STORAGE, extraSheetUrl);
      if (bankSheetUrl) localStorage.setItem(SCRIPT_RUNNER_BANK_SHEET_STORAGE, bankSheetUrl);
    } catch (_) {}

    const reqBody = {
      action: 'runadmintask',
      taskId: task.id,
      runnerKey,
      extraSheetUrl: isGuardsTask && !activeUpload ? extraSheetUrl : ''
    };
    if (isGuardsTask) {
      reqBody.cumillaOnly = cumillaOnly;
    }
    if (isBankTask) {
      reqBody.bankSheetUrl = activeUpload ? '' : bankSheetUrl;
      reqBody.overwriteExisting = overwriteExisting;
      reqBody.addMissingGuards = addMissingGuards;
    }
    if (isEmailSaveTask) {
      reqBody.allowedSenders = String(state.els.emailSenders?.value || '').trim();
      reqBody.subjectKeyword = String(state.els.emailKeyword?.value || '').trim();
      reqBody.scheduleHours = Number(state.els.emailSchedule?.value || 0);
    }
    if (activeUpload) {
      reqBody.uploadedFileName = activeUpload.fileName;
      reqBody.uploadedSheets = activeUpload.sheets;
    }

    // Use text/plain to avoid CORS preflight OPTIONS on Google Apps Script Web Apps
    const resp = await fetch(SCRIPT_RUNNER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(reqBody)
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const payload = await resp.json();
    const innerResult = payload && payload.result;
    const innerOk = Boolean(payload && payload.ok && (!innerResult || innerResult.ok !== false));
    const ts = new Date().toLocaleTimeString('en-GB');
    state.lastResult = {
      ok: innerOk,
      taskTitle: task.title || task.id,
      timestamp: ts,
      body: payload
    };
    renderResult();

    if (innerOk) {
      if (isBankTask && innerResult) {
        if (innerResult.sourceSheetSaved) state.savedBankSheetConfigured = true;
        renderSavedSheetBadges();
        const updated = Number(innerResult.updatedAccountCount || 0);
        const totalNow = Number(innerResult.totalWithAccountNow || 0);
        const missing = Number(innerResult.stillMissingAccount || 0);
        const addedGuards = Number(innerResult.newGuardsAdded || 0);
        const addedPart = addedGuards > 0 ? ` · ${addedGuards} new guard${addedGuards === 1 ? '' : 's'} added` : '';
        const msg = `${tr('srun.runSuccess', 'Completed')}: ${updated} bank A/C updated${addedPart} · ${totalNow} filled · ${missing} missing.`;
        showBanner('success', msg);
      } else if (isGuardsTask && innerResult && innerResult.summary) {
        const s = innerResult.summary;
        const ext = s.extraSheet || {};
        if (ext.sourceSheetSaved) state.savedGuardsSheetConfigured = true;
        renderSavedSheetBadges();
        const skippedPart = ext.cumillaOnly ? ` · ${ext.skippedNonCumillaRows || 0} non-Cumilla skipped` : '';
        const msg = ext.error
          ? `${tr('srun.runSuccess', 'Completed')}: ${s.totalGuards} guards synced (source sheet note: ${ext.error})`
          : `${tr('srun.runSuccess', 'Completed')}: ${s.totalGuards} guards total · ${ext.newGuardsAdded || 0} new${skippedPart} · ${ext.fieldsPopulated || 0} details pulled.`;
        showBanner(ext.error ? 'info' : 'success', msg);
      } else if ((isEmailGetTask || isEmailSaveTask) && innerResult) {
        if (state.els.emailSenders && Array.isArray(innerResult.allowedSenders)) {
          state.els.emailSenders.value = innerResult.allowedSenders.join(', ');
        }
        if (state.els.emailKeyword && innerResult.subjectKeyword !== undefined) {
          state.els.emailKeyword.value = String(innerResult.subjectKeyword || '');
        }
        if (state.els.emailSchedule && innerResult.scheduleHours !== undefined) {
          state.els.emailSchedule.value = String(innerResult.scheduleHours || 0);
        }
        state.emailSyncScheduleEnabled = Boolean(innerResult.scheduleEnabled);
        state.emailSyncScheduleHours = Number(innerResult.scheduleHours || 0);
        renderEmailSchedBadge();
        if (innerResult.lastRun && innerResult.lastRun.ranAt && state.els.emailMeta) {
          state.els.emailMeta.textContent = `Last email sync: ${innerResult.lastRun.ranAt} · Owner always allowed: ${innerResult.ownerEmail || 'this Gmail'}`;
        }
        if (innerResult.triggerWarning) {
          showBanner('info', innerResult.triggerWarning);
        } else {
          showBanner('success', isEmailSaveTask ? 'Email sync settings saved.' : 'Email sync settings loaded.');
        }
      } else if ((isEmailPreviewTask || isEmailRunTask) && innerResult) {
        const count = Number(innerResult.attachmentsProcessed || 0);
        const errCount = Array.isArray(innerResult.errors) ? innerResult.errors.length : 0;
        const unauth = Number(innerResult.skippedUnauthorizedSenders || 0);
        const unauthNote = unauth > 0 ? ` (${unauth} unapproved sender msg skipped)` : '';
        if (isEmailPreviewTask) {
          showBanner(
            errCount > 0 ? 'info' : 'success',
            `Preview complete: ${count} spreadsheet attachment${count === 1 ? '' : 's'} matched${unauthNote}. No changes written.`
          );
        } else {
          state.emailSyncLastRunAt = String(innerResult.ranAt || '');
          if (state.els.emailMeta && state.emailSyncLastRunAt) {
            state.els.emailMeta.textContent = `Last email sync: ${state.emailSyncLastRunAt} · Optional Gmail label: G4S-Guards-Sync (processed emails get labeled G4S-Guards-Synced).`;
          }
          showBanner(
            errCount > 0 ? 'info' : 'success',
            `Email sync done: ${count} attachment${count === 1 ? '' : 's'} processed${errCount > 0 ? `, ${errCount} note(s)` : ''}${unauthNote}.`
          );
        }
      } else if (task.id === 'health_summary' && innerResult) {
        const mailLeft = innerResult.remainingMailQuota;
        const drive = innerResult.driveStorage || {};
        const freeGb = drive.freeBytes > 0 ? `${(drive.freeBytes / (1024 ** 3)).toFixed(2)} GB free` : '';
        const parts = [];
        if (mailLeft !== undefined && mailLeft !== null) parts.push(`Emails left today: ${mailLeft}`);
        if (freeGb) parts.push(`Drive: ${freeGb}`);
        if (innerResult.pfTabsMerged !== undefined) {
          parts.push(innerResult.pfTabsMerged ? 'PF: inside this sheet' : 'PF: separate sheet');
        }
        showBanner('success', parts.length > 0 ? parts.join(' · ') : `${tr('srun.runSuccess', 'Completed')}: ${task.title}`);
      } else {
        showBanner('success', `${tr('srun.runSuccess', 'Completed')}: ${task.title}`);
      }
    } else {
      const errCode = String((payload && payload.code) || (innerResult && innerResult.code) || '');
      const errMsg = errCode === 'TASK_NOT_FOUND'
        ? tr('srun.bankDeployHint', 'Update and redeploy AttendanceCode.gs in Apps Script first, then tap Run again.')
        : ((innerResult && innerResult.message) || payload?.message || tr('srun.runFailed', 'Task failed.'));
      showBanner('error', errMsg);
    }
  } catch (err) {
    const ts = new Date().toLocaleTimeString('en-GB');
    const rawMsg = String((err && err.message) || err || 'Network error');
    const isLongWriteTimeout = task.risk === 'write' && /failed to fetch|load failed|networkerror|aborted|timeout/i.test(rawMsg);
    const displayMsg = isLongWriteTimeout
      ? 'Connection timed out while waiting for Google Apps Script (your sheet update often still finishes in the background). Check your Google Sheet or tap Load Settings in ~20 seconds.'
      : rawMsg;
    state.lastResult = {
      ok: false,
      taskTitle: task.title || task.id,
      timestamp: ts,
      body: { ok: false, message: displayMsg, rawError: rawMsg }
    };
    renderResult();
    showBanner(isLongWriteTimeout ? 'info' : 'error', displayMsg);
  } finally {
    state.runningTaskId = '';
    syncPermanentButtons();
    renderTasks();
  }
}

async function copyLastResult() {
  if (!state.lastResult) return;
  const text = JSON.stringify(state.lastResult.body, null, 2);
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    showBanner('success', tr('srun.copied', 'Result copied.'));
  } catch (_) {
    showBanner('error', tr('srun.copyFailed', 'Could not copy result.'));
  }
}

export function initScriptRunnerModule(deps) {
  if (deps) {
    state.deps = { ...state.deps, ...deps };
  }

  state.els = {
    banner: $('srun-banner'),
    bannerText: $('srun-banner-text'),
    gate: $('srun-gate'),
    authContent: $('srun-auth-content'),
    keyInput: $('srun-key-input'),
    keyToggle: $('srun-key-toggle'),
    rememberKey: $('srun-remember-key'),
    clearKeyBtn: $('srun-clear-key-btn'),
    extraSheetInput: $('srun-extra-sheet-input'),
    guardsCumillaOnly: $('srun-guards-cumilla-only'),
    guardsRunBtn: $('srun-guards-run-btn'),
    guardsSavedStatus: $('srun-guards-saved-status'),
    guardsFileInput: $('srun-guards-file-input'),
    guardsUploadBtn: $('srun-guards-upload-btn'),
    guardsFilePill: $('srun-guards-file-pill'),
    guardsFileLabel: $('srun-guards-file-label'),
    guardsFileClear: $('srun-guards-file-clear'),
    bankSheetInput: $('srun-bank-sheet-input'),
    bankAddMissing: $('srun-bank-add-missing'),
    bankOverwrite: $('srun-bank-overwrite'),
    bankRunBtn: $('srun-bank-run-btn'),
    bankSavedStatus: $('srun-bank-saved-status'),
    bankFileInput: $('srun-bank-file-input'),
    bankUploadBtn: $('srun-bank-upload-btn'),
    bankFilePill: $('srun-bank-file-pill'),
    bankFileLabel: $('srun-bank-file-label'),
    bankFileClear: $('srun-bank-file-clear'),
    emailSchedStatus: $('srun-email-sched-status'),
    emailSenders: $('srun-email-senders'),
    emailKeyword: $('srun-email-keyword'),
    emailSchedule: $('srun-email-schedule'),
    emailLoadBtn: $('srun-email-load-btn'),
    emailSaveBtn: $('srun-email-save-btn'),
    emailPreviewBtn: $('srun-email-preview-btn'),
    emailRunBtn: $('srun-email-run-btn'),
    emailMeta: $('srun-email-meta'),
    wagesSyncBtn: $('srun-wages-sync-btn'),
    wagesRescanBtn: $('srun-wages-rescan-btn'),
    wagesMeta: $('srun-wages-meta'),
    quotaCheckBtn: $('srun-quota-check-btn'),
    otherCount: $('srun-other-count'),
    keyStatus: $('srun-key-status'),
    refreshBtn: $('srun-refresh-btn'),
    taskList: $('srun-task-list'),
    emptyNote: $('srun-empty-note'),
    resultCard: $('srun-result-card'),
    resultMeta: $('srun-result-meta'),
    resultPre: $('srun-result-pre'),
    copyBtn: $('srun-copy-result-btn')
  };

  const saved = loadSavedKey();
  if (saved && state.els.keyInput) {
    state.els.keyInput.value = saved;
    if (state.els.rememberKey) state.els.rememberKey.checked = true;
  }
  try {
    const savedSheet = localStorage.getItem(SCRIPT_RUNNER_EXTRA_SHEET_STORAGE) || '';
    if (savedSheet && state.els.extraSheetInput) {
      state.els.extraSheetInput.value = savedSheet;
    }
    const savedBankSheet = localStorage.getItem(SCRIPT_RUNNER_BANK_SHEET_STORAGE) || '';
    if (savedBankSheet && state.els.bankSheetInput) {
      state.els.bankSheetInput.value = savedBankSheet;
    }
  } catch (_) {}

  if (state.els.guardsUploadBtn && state.els.guardsFileInput) {
    state.els.guardsUploadBtn.addEventListener('click', () => state.els.guardsFileInput.click());
    state.els.guardsFileInput.addEventListener('change', () => handleFileSelected('guards', state.els.guardsFileInput));
  }
  if (state.els.guardsFileClear) {
    state.els.guardsFileClear.addEventListener('click', () => {
      state.uploadedGuardsFile = null;
      renderUploadedFilePill('guards');
    });
  }

  if (state.els.bankUploadBtn && state.els.bankFileInput) {
    state.els.bankUploadBtn.addEventListener('click', () => state.els.bankFileInput.click());
    state.els.bankFileInput.addEventListener('change', () => handleFileSelected('bank', state.els.bankFileInput));
  }
  if (state.els.bankFileClear) {
    state.els.bankFileClear.addEventListener('click', () => {
      state.uploadedBankFile = null;
      renderUploadedFilePill('bank');
    });
  }

  if (state.els.guardsRunBtn) {
    state.els.guardsRunBtn.addEventListener('click', () => {
      runTask({
        id: 'build_guards_master',
        title: tr('srun.guardsTitle', '1. New Guards Details Sync'),
        risk: 'write'
      });
    });
  }

  if (state.els.bankRunBtn) {
    state.els.bankRunBtn.addEventListener('click', () => {
      runTask({
        id: 'extract_bank_accounts',
        title: tr('srun.bankTitle', '2. Bank Account Update'),
        risk: 'write'
      });
    });
  }

  if (state.els.emailLoadBtn) {
    state.els.emailLoadBtn.addEventListener('click', () => {
      runTask({
        id: 'email_sync_get_config',
        title: tr('srun.emailLoadBtn', 'Load Saved'),
        risk: 'safe'
      });
    });
  }

  if (state.els.emailSaveBtn) {
    state.els.emailSaveBtn.addEventListener('click', () => {
      runTask({
        id: 'email_sync_save_config',
        title: tr('srun.emailSaveBtn', 'Save Settings'),
        risk: 'write'
      });
    });
  }

  if (state.els.emailPreviewBtn) {
    state.els.emailPreviewBtn.addEventListener('click', () => {
      runTask({
        id: 'email_sync_preview',
        title: tr('srun.emailPreviewBtn', 'Preview Emails'),
        risk: 'safe'
      });
    });
  }

  if (state.els.emailRunBtn) {
    state.els.emailRunBtn.addEventListener('click', () => {
      runTask({
        id: 'email_sync_run',
        title: tr('srun.emailRunBtn', 'Sync Emails Now'),
        risk: 'write'
      });
    });
  }

  if (state.els.wagesSyncBtn) {
    state.els.wagesSyncBtn.addEventListener('click', () => runWagesMailSync({ force: false }));
  }

  if (state.els.wagesRescanBtn) {
    state.els.wagesRescanBtn.addEventListener('click', () => runWagesMailSync({ force: true }));
  }

  if (state.els.quotaCheckBtn) {
    state.els.quotaCheckBtn.addEventListener('click', () => {
      runTask({
        id: 'health_summary',
        title: tr('srun.quotaTitle', '5. Email & Storage Space Check'),
        risk: 'safe'
      });
    });
  }

  if (state.els.keyToggle && state.els.keyInput) {
    state.els.keyToggle.addEventListener('click', () => {
      const hidden = state.els.keyInput.type === 'password';
      state.els.keyInput.type = hidden ? 'text' : 'password';
      state.els.keyToggle.textContent = hidden
        ? tr('srun.hide', 'Hide')
        : tr('srun.show', 'Show');
    });
  }

  if (state.els.rememberKey) {
    state.els.rememberKey.addEventListener('change', saveKeyIfChecked);
  }

  if (state.els.clearKeyBtn && state.els.keyInput) {
    state.els.clearKeyBtn.addEventListener('click', () => {
      state.els.keyInput.value = '';
      if (state.els.rememberKey) state.els.rememberKey.checked = false;
      try { localStorage.removeItem(SCRIPT_RUNNER_KEY_STORAGE); } catch (_) {}
      showBanner('info', tr('srun.keyCleared', 'Saved key cleared from this device.'));
    });
  }

  if (state.els.refreshBtn) {
    state.els.refreshBtn.addEventListener('click', () => {
      if (!syncGate()) return;
      fetchTasks();
    });
  }

  if (state.els.copyBtn) {
    state.els.copyBtn.addEventListener('click', copyLastResult);
  }

  window.addEventListener('g4s:open-script-runner', () => {
    openScriptRunnerView();
  });
}

async function runWagesMailSync({ force = false } = {}) {
  if (!syncGate()) return;
  if (state.runningTaskId) return;
  const taskId = force ? 'wages_mail_rescan' : 'wages_mail_sync';
  state.runningTaskId = taskId;
  syncPermanentButtons();
  showBanner(
    'info',
    force
      ? 'Re-scanning Wage Summary / Salary emails in Gmail...'
      : 'Checking Gmail for new Wage Summary / Salary emails...'
  );

  try {
    const res = await fetch(SCRIPT_RUNNER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'importwagesmail', force: Boolean(force) })
    });
    const data = await res.json();
    const ok = Boolean(data && data.ok);
    state.lastResult = {
      ok,
      title: force ? '4. Wages Mail Sync (Re-scan All)' : '4. Wages Mail Sync',
      ranAt: new Date().toLocaleString(),
      data
    };
    renderResult();

    if (!ok) {
      const code = String((data && data.code) || '');
      const msg =
        code === 'UNKNOWN_ACTION'
          ? tr(
              'srun.wagesRedeployHint',
              'Wages endpoint is not live in Apps Script yet. Wait for auto-deploy to finish or deploy a New Version.'
            )
          : (data && data.message) || tr('srun.runFailed', 'Task failed.');
      showBanner('error', msg);
      return;
    }

    if (state.els.wagesMeta && data.lastImport && data.lastImport.at) {
      state.els.wagesMeta.textContent = `Last wages sync: ${data.lastImport.at} · Total records: ${data.totalRecords || 0} · Months: ${(data.monthsTouched || []).join(', ') || 'none touched'}`;
    }
    showBanner('success', data.message || 'Wages mail sync complete.');
    window.dispatchEvent(new CustomEvent('g4s:wages-updated'));
  } catch (err) {
    showBanner('error', `Network error: ${String((err && err.message) || err)}`);
  } finally {
    state.runningTaskId = '';
    syncPermanentButtons();
  }
}

export function openScriptRunnerView() {
  if (!syncGate()) return;
  renderKeyStatus();
  renderResult();
  fetchTasks();
}

export function refreshScriptRunnerLanguage() {
  renderKeyStatus();
  renderEmailSchedBadge();
  renderTasks();
  renderResult();
}
