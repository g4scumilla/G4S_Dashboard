/**
 * Admin Apps Script Runner Module (scriptRunner.js)
 * Lets signed-in Admins run allowlisted Apps Script tasks directly inside
 * Admin Controls — protected by a secret SCRIPT_RUNNER_KEY stored in Apps Script
 * Script Properties (never hardcoded in source code).
 */

const SCRIPT_RUNNER_URL =
  'https://script.google.com/macros/s/AKfycbwBMnDoMwWe6hfbB-pCsxMgfk-TZDI1yXfxovpT9VSoF4gteW5HxNx0j_T30m7pxtisKA/exec';
const SCRIPT_RUNNER_KEY_STORAGE = 'g4s_script_runner_key_v1';

// Keep internal mail-sync backend tasks out of "Other / Maintenance Runs"
const PERMANENT_TASK_IDS = new Set([
  'build_guards_master',
  'extract_bank_accounts',
  'email_sync_get_config',
  'email_sync_save_config',
  'email_sync_preview',
  'email_sync_run',
  'health_summary'
]);

const state = {
  tasks: [],
  keyConfigured: null,
  emailSyncScheduleEnabled: false,
  emailSyncScheduleHours: 0,
  emailSyncLastRunAt: '',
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
    state.emailSyncScheduleEnabled = Boolean(payload.emailSyncScheduleEnabled);
    state.emailSyncScheduleHours = Number(payload.emailSyncScheduleHours || 0);
    state.emailSyncLastRunAt = String(payload.emailSyncLastRunAt || '');
    renderKeyStatus();
    renderEmailSchedBadge();
    if (state.els.emailMeta && state.emailSyncLastRunAt) {
      state.els.emailMeta.textContent = `Last email sync: ${state.emailSyncLastRunAt} · Optional Gmail label: G4S-Guards-Sync (processed emails get labeled Processed).`;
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

  const isEmailGetTask = task.id === 'email_sync_get_config';
  const isEmailSaveTask = task.id === 'email_sync_save_config';
  const isEmailPreviewTask = task.id === 'email_sync_preview';
  const isEmailRunTask = task.id === 'email_sync_run';

  saveKeyIfChecked();
  state.pendingConfirmTaskId = '';
  state.runningTaskId = task.id;
  syncPermanentButtons();
  renderTasks();
  showBanner('info', `${tr('srun.running', 'Running...')} ${task.title}`);

  try {
    const reqBody = {
      action: 'runadmintask',
      taskId: task.id,
      runnerKey
    };
    if (isEmailSaveTask) {
      reqBody.allowedSenders = String(state.els.emailSenders?.value || '').trim();
      reqBody.subjectKeyword = String(state.els.emailKeyword?.value || '').trim();
      reqBody.scheduleHours = Number(state.els.emailSchedule?.value || 0);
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
      if ((isEmailGetTask || isEmailSaveTask) && innerResult) {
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
            state.els.emailMeta.textContent = `Last email sync: ${state.emailSyncLastRunAt} · Optional Gmail label: G4S-Guards-Sync (processed emails get labeled Processed).`;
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
  const text =
    typeof state.lastResult.body === 'string'
      ? state.lastResult.body
      : JSON.stringify(state.lastResult.body ?? {}, null, 2);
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
        title: tr('srun.quotaTitle', '3. Email & Storage Space Check'),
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
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const ok = Boolean(data && data.ok);
    state.lastResult = {
      ok,
      taskTitle: force ? '4. Wages Mail Sync (Re-scan All)' : '4. Wages Mail Sync',
      timestamp: new Date().toLocaleTimeString('en-GB'),
      body: data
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
