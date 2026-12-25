/**
 * Developer Sheet Tabs Architecture & Protection Module (sheetTabs.js)
 * Displays the complete workbook tab directory (short names, legacy names, colors,
 * visibility, warning protection, live row/col counts, 10M cell usage & modules)
 * and lets Developers run short-rename, colorful styling, blank row/col trimming,
 * and Guards-only visibility + edit-warning lock from the app.
 */

const SCRIPT_RUNNER_URL =
  'https://script.google.com/macros/s/AKfycbwBMnDoMwWe6hfbB-pCsxMgfk-TZDI1yXfxovpT9VSoF4gteW5HxNx0j_T30m7pxtisKA/exec';
const SCRIPT_RUNNER_KEY_STORAGE = 'g4s_script_runner_key_v1';

const DEFAULT_SHEET_CATALOG = [
  {
    key: 'guards',
    shortName: 'Guards',
    legacyNames: ['GuardsMaster'],
    category: 'core',
    tabColor: '#0f172a',
    headerBg: '#0f172a',
    keepVisible: true,
    modules: 'Master Directory, Guard Info, ID Card, PF, Recruitment Bill, Nominal Roll',
    description: 'Master guard directory (EN/BN info, NID, phone, bank & PF status). Kept as the only visible tab.'
  },
  {
    key: 'active',
    shortName: 'Active',
    legacyNames: ['GuardMaster Active'],
    category: 'core',
    tabColor: '#16a34a',
    headerBg: '#064e3b',
    keepVisible: false,
    modules: 'Active Guard Directory, Payroll Sync',
    description: 'Auto-synced list of active guards (latest Wage Summary + newer clocks).'
  },
  {
    key: 'inactive',
    shortName: 'Inactive',
    legacyNames: ['GuardMaster Inactive'],
    category: 'core',
    tabColor: '#dc2626',
    headerBg: '#7f1d1d',
    keepVisible: false,
    modules: 'PF Eligibility Block, Resignation Records',
    description: 'Auto-synced list of inactive or resigned guards for records and PF blocking.'
  },
  {
    key: 'att',
    shortName: 'Att',
    legacyNames: ['Attendance'],
    category: 'ops',
    tabColor: '#059669',
    headerBg: '#064e3b',
    keepVisible: false,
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
    modules: 'Nominal Roll Custom Guards',
    description: 'Extra guards added from Nominal Roll that are not yet in Guards master.'
  },
  {
    key: 'nr_client',
    shortName: 'NR-<Client>',
    legacyNames: ['NR - <Client>'],
    category: 'nr',
    tabColor: '#7c3aed',
    headerBg: '#0f172a',
    keepVisible: false,
    modules: 'Nominal Roll Client Storage, PDF/Excel Export',
    description: 'Saved per-client Nominal Roll tabs (one hidden tab per client, auto-trimmed).'
  },
  {
    key: 'pfdata',
    shortName: 'PFData',
    legacyNames: ['Data'],
    category: 'pf',
    tabColor: '#334155',
    headerBg: '#1e293b',
    keepVisible: false,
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
    modules: 'PF Submission Receipts Audit',
    description: 'Timestamped submission receipt audit log for PF applications.'
  }
];

const state = {
  deps: {
    isDeveloperLoggedIn: () => false,
    t: (k) => k
  },
  els: {},
  filter: 'all',
  query: '',
  liveSummary: null,
  runningTaskId: '',
  lastResult: null,
  loadedOnce: false
};

function $(id) {
  return document.getElementById(id);
}

function tr(key, fallback, vars = {}) {
  const fn = state.deps && state.deps.t;
  let text = '';
  if (typeof fn === 'function') {
    const val = fn(key);
    if (val && val !== key) text = val;
  }
  if (!text) text = fallback || key;
  Object.keys(vars).forEach((k) => {
    text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(vars[k]));
  });
  return text;
}

function formatNum(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('en-US');
}

function loadSavedKey() {
  try {
    return localStorage.getItem(SCRIPT_RUNNER_KEY_STORAGE) || '';
  } catch (_) {
    return '';
  }
}

function syncKeyFromStorage() {
  const val = loadSavedKey();
  if (state.els.keyInput && val && !state.els.keyInput.value.trim()) {
    state.els.keyInput.value = val;
    if (state.els.rememberKey) state.els.rememberKey.checked = true;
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

function syncGate() {
  const isDev = Boolean(state.deps.isDeveloperLoggedIn && state.deps.isDeveloperLoggedIn());
  if (state.els.gate) state.els.gate.classList.toggle('hidden', isDev);
  if (state.els.authContent) state.els.authContent.classList.toggle('hidden', !isDev);
  return isDev;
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

function setBusyState(taskId) {
  state.runningTaskId = taskId || '';
  const busy = Boolean(state.runningTaskId);
  const btns = [
    { el: state.els.optimizeBtn, id: 'sheet_tabs_optimize_all', labelKey: 'stabs.btnOptimize', def: 'Optimize All' },
    { el: state.els.renameBtn, id: 'sheet_tabs_rename', labelKey: 'stabs.btnRename', def: 'Rename Short' },
    { el: state.els.designBtn, id: 'sheet_tabs_design_trim', labelKey: 'stabs.btnDesign', def: 'Design & Trim' },
    { el: state.els.protectBtn, id: 'sheet_tabs_protect_hide', labelKey: 'stabs.btnProtect', def: 'Hide & Protect' },
    { el: state.els.inspectBtn, id: 'sheet_tabs_inspect', labelKey: 'stabs.btnInspect', def: 'Load Live Stats' }
  ];
  btns.forEach((b) => {
    if (!b.el) return;
    b.el.disabled = busy;
    if (state.runningTaskId === b.id) {
      b.el.textContent = tr('stabs.running', 'Running...');
    } else {
      b.el.textContent = tr(b.labelKey, b.def);
    }
  });
}

function renderSummary() {
  const s = state.liveSummary;
  const totalTabs = s ? Number(s.tabCount || 0) : DEFAULT_SHEET_CATALOG.length;
  const visibleCount = s ? Number(s.visibleCount || 0) : 1;
  const hiddenCount = s ? Number(s.hiddenCount || 0) : DEFAULT_SHEET_CATALOG.length - 1;
  const protCount = s ? Number(s.protectedCount || 0) : 0;
  const totalCells = s ? Number(s.totalGridCells || 0) : 0;
  const usedPct = s ? Number(s.usedPct || 0) : 0;

  if (state.els.kpiTabsVal) {
    state.els.kpiTabsVal.textContent = s ? String(totalTabs) : `${totalTabs}+`;
  }
  if (state.els.kpiTabsMeta) {
    state.els.kpiTabsMeta.textContent = s
      ? `${s.renamedReadyCount || 0}/${totalTabs} ${tr('stabs.shortReady', 'short')}`
      : tr('stabs.blueprintMode', 'Blueprint');
  }

  if (state.els.kpiCellsVal) {
    state.els.kpiCellsVal.textContent = s ? formatNum(totalCells) : '--';
  }
  if (state.els.kpiCellsMeta) {
    state.els.kpiCellsMeta.textContent = s
      ? `${usedPct}% / 10M`
      : tr('stabs.tapLive', 'Tap Load Live Stats');
  }

  if (state.els.kpiVisVal) {
    state.els.kpiVisVal.textContent = `${visibleCount} / ${hiddenCount}`;
  }
  if (state.els.kpiVisMeta) {
    state.els.kpiVisMeta.textContent = tr('stabs.visMeta', 'Guards only / Hidden');
  }

  if (state.els.kpiProtVal) {
    state.els.kpiProtVal.textContent = s ? `${protCount}/${totalTabs}` : '--';
  }
  if (state.els.kpiProtMeta) {
    state.els.kpiProtMeta.textContent = s
      ? (s.protectHideModeEnabled
          ? tr('stabs.autoOn', 'Auto-Lock: On')
          : tr('stabs.autoOff', 'Auto-Lock: Off'))
      : tr('stabs.warnLock', 'Edit Warning');
  }

  if (state.els.modePill) {
    state.els.modePill.classList.remove('is-ok', 'is-warn');
    if (s) {
      state.els.modePill.textContent = s.protectHideModeEnabled
        ? tr('stabs.pillLiveLocked', 'Live · Guards Visible + Protected')
        : tr('stabs.pillLive', 'Live Spreadsheet');
      state.els.modePill.classList.add(s.protectHideModeEnabled ? 'is-ok' : 'is-warn');
    } else {
      state.els.modePill.textContent = tr('stabs.pillBlueprint', 'Blueprint (Offline)');
    }
  }
}

function getMergedTabRows() {
  const s = state.liveSummary;
  if (s && Array.isArray(s.tabs) && s.tabs.length > 0) {
    return s.tabs.map((tab) => ({
      live: true,
      name: String(tab.name || ''),
      shortName: String(tab.shortName || tab.name || ''),
      legacyNames: Array.isArray(tab.legacyNames) ? tab.legacyNames : [],
      category: String(tab.category || 'other'),
      keepVisible: Boolean(tab.keepVisible),
      tabColor: String(tab.tabColor || tab.expectedTabColor || '#64748b'),
      expectedTabColor: String(tab.expectedTabColor || '#64748b'),
      headerBg: String(tab.expectedHeaderBg || '#0f172a'),
      modules: String(tab.modules || 'Custom / Workbook Tab'),
      description: String(tab.description || ''),
      hidden: Boolean(tab.hidden),
      protected: Boolean(tab.protected),
      warningOnly: Boolean(tab.warningOnly),
      rows: Number(tab.rows || 0),
      cols: Number(tab.cols || 0),
      maxRows: Number(tab.maxRows || 0),
      maxCols: Number(tab.maxCols || 0),
      totalCells: Number(tab.totalCells || 0),
      excessCells: Number(tab.excessCells || 0),
      isShortName: tab.isShortName !== false,
      headers: Array.isArray(tab.headers) ? tab.headers : []
    }));
  }

  return DEFAULT_SHEET_CATALOG.map((c) => ({
    live: false,
    name: c.shortName,
    shortName: c.shortName,
    legacyNames: c.legacyNames || [],
    category: c.category || 'other',
    keepVisible: Boolean(c.keepVisible),
    tabColor: c.tabColor || '#64748b',
    expectedTabColor: c.tabColor || '#64748b',
    headerBg: c.headerBg || '#0f172a',
    modules: c.modules || '',
    description: c.description || '',
    hidden: !c.keepVisible,
    protected: true,
    warningOnly: true,
    rows: 0,
    cols: 0,
    maxRows: 0,
    maxCols: 0,
    totalCells: 0,
    excessCells: 0,
    isShortName: true,
    headers: []
  }));
}

function getCategoryLabel(cat) {
  switch (cat) {
    case 'core': return tr('stabs.catCore', 'Core');
    case 'ops': return tr('stabs.catOps', 'Operations');
    case 'nr': return tr('stabs.catNr', 'Nominal Roll');
    case 'pf': return tr('stabs.catPf', 'PF');
    default: return tr('stabs.catOther', 'Other');
  }
}

function renderTabList() {
  const listEl = state.els.list;
  const emptyEl = state.els.empty;
  if (!listEl) return;

  const allRows = getMergedTabRows();
  const q = String(state.query || '').trim().toLowerCase();
  const filtered = allRows.filter((item) => {
    if (state.filter !== 'all' && item.category !== state.filter) return false;
    if (!q) return true;
    const hay = [
      item.name,
      item.shortName,
      (item.legacyNames || []).join(' '),
      item.modules,
      item.description,
      (item.headers || []).join(' ')
    ].join(' ').toLowerCase();
    return hay.includes(q);
  });

  if (state.els.filterCount) {
    state.els.filterCount.textContent = `${filtered.length}/${allRows.length}`;
  }

  listEl.innerHTML = '';
  if (filtered.length === 0) {
    if (emptyEl) emptyEl.classList.remove('hidden');
    return;
  }
  if (emptyEl) emptyEl.classList.add('hidden');

  filtered.forEach((item) => {
    const card = document.createElement('article');
    card.className = 'stabs-item-card';

    const head = document.createElement('div');
    head.className = 'stabs-item-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'stabs-item-title-wrap';

    const colorDot = document.createElement('span');
    colorDot.className = 'stabs-color-dot';
    colorDot.style.backgroundColor = item.tabColor || item.expectedTabColor || '#64748b';
    colorDot.title = `Tab Color: ${item.tabColor || item.expectedTabColor}`;

    const nameBlock = document.createElement('div');
    nameBlock.className = 'stabs-name-block';

    const nameLine = document.createElement('div');
    nameLine.className = 'stabs-name-line';

    const title = document.createElement('strong');
    title.className = 'stabs-item-name';
    title.textContent = item.name;
    nameLine.appendChild(title);

    if (item.live && !item.isShortName && item.shortName && item.shortName !== item.name) {
      const targetHint = document.createElement('span');
      targetHint.className = 'stabs-meta-tag is-warn';
      targetHint.textContent = `→ ${item.shortName}`;
      nameLine.appendChild(targetHint);
    } else if (item.legacyNames && item.legacyNames.length > 0) {
      const legacy = document.createElement('span');
      legacy.className = 'stabs-legacy-name';
      legacy.textContent = `${tr('stabs.was', 'was')}: ${item.legacyNames.join(', ')}`;
      nameLine.appendChild(legacy);
    }

    const catLabel = document.createElement('span');
    catLabel.className = 'stabs-cat-label';
    catLabel.textContent = getCategoryLabel(item.category);

    nameBlock.appendChild(nameLine);
    nameBlock.appendChild(catLabel);

    titleWrap.appendChild(colorDot);
    titleWrap.appendChild(nameBlock);

    const statusCol = document.createElement('div');
    statusCol.className = 'stabs-status-col';

    const visBadge = document.createElement('span');
    visBadge.className = `stabs-state-tag ${item.hidden ? 'is-hidden' : 'is-visible'}`;
    visBadge.textContent = item.live
      ? (item.hidden ? tr('stabs.hidden', 'Hidden') : tr('stabs.visible', 'Visible'))
      : (item.keepVisible ? tr('stabs.visibleTarget', 'Visible Only') : tr('stabs.hiddenTarget', 'Auto-Hide'));
    statusCol.appendChild(visBadge);

    if (item.live) {
      const lockBadge = document.createElement('span');
      lockBadge.className = `stabs-state-tag ${item.protected ? 'is-locked' : 'is-unlocked'}`;
      lockBadge.textContent = item.protected
        ? (item.warningOnly ? tr('stabs.warnLocked', 'Warning Lock') : tr('stabs.locked', 'Protected'))
        : tr('stabs.unlocked', 'Unlocked');
      statusCol.appendChild(lockBadge);
    } else {
      const policyLock = document.createElement('span');
      policyLock.className = 'stabs-state-tag is-locked';
      policyLock.textContent = tr('stabs.warnLocked', 'Warning Lock');
      statusCol.appendChild(policyLock);
    }

    head.appendChild(titleWrap);
    head.appendChild(statusCol);
    card.appendChild(head);

    const desc = document.createElement('p');
    desc.className = 'stabs-item-desc';
    desc.textContent = item.description || '';
    card.appendChild(desc);

    const metaRow = document.createElement('div');
    metaRow.className = 'stabs-item-meta';

    const modSpan = document.createElement('span');
    modSpan.className = 'stabs-modules';
    modSpan.textContent = `${tr('stabs.usedIn', 'Modules')}: ${item.modules}`;
    metaRow.appendChild(modSpan);

    if (item.live) {
      const dimSpan = document.createElement('span');
      dimSpan.className = 'stabs-dims';
      dimSpan.textContent = `${item.rows}r×${item.cols}c · ${formatNum(item.maxRows)}×${item.maxCols} grid (${formatNum(item.totalCells)} cells)`;
      metaRow.appendChild(dimSpan);
    }

    card.appendChild(metaRow);

    if (item.live && item.headers && item.headers.length > 0) {
      const hdrWrap = document.createElement('div');
      hdrWrap.className = 'stabs-headers-wrap';
      const maxShow = 10;
      item.headers.slice(0, maxShow).forEach((h) => {
        const chip = document.createElement('span');
        chip.className = 'stabs-hdr-chip';
        chip.textContent = h;
        hdrWrap.appendChild(chip);
      });
      if (item.headers.length > maxShow) {
        const more = document.createElement('span');
        more.className = 'stabs-hdr-chip is-more';
        more.textContent = `+${item.headers.length - maxShow}`;
        hdrWrap.appendChild(more);
      }
      card.appendChild(hdrWrap);
    }

    listEl.appendChild(card);
  });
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
  const { ok, title, timestamp, body } = state.lastResult;
  meta.textContent = `${ok ? 'OK' : 'ERROR'} · ${title} · ${timestamp}`;
  meta.classList.toggle('is-ok', Boolean(ok));
  meta.classList.toggle('is-err', !ok);
  pre.textContent = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
}

async function runSheetTabTask(taskId, label) {
  if (!syncGate() || state.runningTaskId) return;

  const runnerKey = String(state.els.keyInput?.value || '').trim();
  if (!runnerKey) {
    showBanner('error', tr('srun.enterKey', 'Enter your SCRIPT_RUNNER_KEY first to run tasks safely.'));
    state.els.keyInput?.focus();
    return;
  }

  saveKeyIfChecked();
  setBusyState(taskId);
  showBanner('info', `${tr('stabs.running', 'Running...')} ${label}`);

  try {
    const resp = await fetch(SCRIPT_RUNNER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'runadmintask',
        taskId,
        runnerKey
      })
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const payload = await resp.json();
    const inner = payload && payload.result;
    const innerOk = Boolean(payload && payload.ok && (!inner || inner.ok !== false));

    state.lastResult = {
      ok: innerOk,
      title: label,
      timestamp: new Date().toLocaleTimeString('en-GB'),
      body: payload
    };
    renderResult();

    if (innerOk && inner) {
      if (taskId === 'sheet_tabs_inspect' && Array.isArray(inner.tabs)) {
        state.liveSummary = inner;
      } else if (inner.summary && Array.isArray(inner.summary.tabs)) {
        state.liveSummary = inner.summary;
      }
      renderSummary();
      renderTabList();
      showBanner('success', String(inner.message || tr('stabs.doneMsg', 'Completed cleanly.')));
    } else {
      const code = String((payload && payload.code) || (inner && inner.code) || '');
      const msg = code === 'TASK_NOT_FOUND'
        ? tr('stabs.redeployHint', 'Deploy the updated AttendanceCode.gs in Apps Script first, then tap Load Live Stats again.')
        : String((inner && inner.message) || (payload && payload.message) || tr('srun.runFailed', 'Task failed.'));
      showBanner('error', msg);
    }
  } catch (err) {
    showBanner('error', `Network error: ${String((err && err.message) || err || '')}`);
  } finally {
    setBusyState('');
  }
}

export function openSheetTabsView() {
  if (!syncGate()) return;
  syncKeyFromStorage();
  renderSummary();
  renderTabList();
  renderResult();
  if (!state.loadedOnce && state.els.keyInput && state.els.keyInput.value.trim()) {
    state.loadedOnce = true;
    runSheetTabTask('sheet_tabs_inspect', tr('stabs.btnInspect', 'Load Live Stats'));
  }
}

export function refreshSheetTabsLanguage() {
  renderSummary();
  renderTabList();
  renderResult();
  setBusyState(state.runningTaskId);
}

export function initSheetTabsModule(deps = {}) {
  state.deps = { ...state.deps, ...deps };
  state.els = {
    gate: $('stabs-gate'),
    authContent: $('stabs-auth-content'),
    banner: $('stabs-banner'),
    bannerText: $('stabs-banner-text'),
    modePill: $('stabs-mode-pill'),
    keyInput: $('stabs-key-input'),
    keyToggle: $('stabs-key-toggle'),
    rememberKey: $('stabs-remember-key'),
    optimizeBtn: $('stabs-optimize-btn'),
    renameBtn: $('stabs-rename-btn'),
    designBtn: $('stabs-design-btn'),
    protectBtn: $('stabs-protect-btn'),
    inspectBtn: $('stabs-inspect-btn'),
    kpiTabsVal: $('stabs-kpi-tabs-val'),
    kpiTabsMeta: $('stabs-kpi-tabs-meta'),
    kpiCellsVal: $('stabs-kpi-cells-val'),
    kpiCellsMeta: $('stabs-kpi-cells-meta'),
    kpiVisVal: $('stabs-kpi-vis-val'),
    kpiVisMeta: $('stabs-kpi-vis-meta'),
    kpiProtVal: $('stabs-kpi-prot-val'),
    kpiProtMeta: $('stabs-kpi-prot-meta'),
    searchInput: $('stabs-search'),
    filterCount: $('stabs-filter-count'),
    list: $('stabs-list'),
    empty: $('stabs-empty'),
    resultCard: $('stabs-result-card'),
    resultMeta: $('stabs-result-meta'),
    resultPre: $('stabs-result-pre'),
    copyResultBtn: $('stabs-copy-result-btn')
  };

  syncKeyFromStorage();

  if (state.els.keyToggle && state.els.keyInput) {
    state.els.keyToggle.addEventListener('click', () => {
      const hidden = state.els.keyInput.type === 'password';
      state.els.keyInput.type = hidden ? 'text' : 'password';
      state.els.keyToggle.textContent = hidden ? tr('srun.hide', 'Hide') : tr('srun.show', 'Show');
    });
  }

  if (state.els.rememberKey) {
    state.els.rememberKey.addEventListener('change', saveKeyIfChecked);
  }

  if (state.els.keyInput) {
    state.els.keyInput.addEventListener('input', saveKeyIfChecked);
  }

  if (state.els.optimizeBtn) {
    state.els.optimizeBtn.addEventListener('click', () => {
      runSheetTabTask('sheet_tabs_optimize_all', tr('stabs.btnOptimize', 'Optimize All'));
    });
  }
  if (state.els.renameBtn) {
    state.els.renameBtn.addEventListener('click', () => {
      runSheetTabTask('sheet_tabs_rename', tr('stabs.btnRename', 'Rename Short'));
    });
  }
  if (state.els.designBtn) {
    state.els.designBtn.addEventListener('click', () => {
      runSheetTabTask('sheet_tabs_design_trim', tr('stabs.btnDesign', 'Design & Trim'));
    });
  }
  if (state.els.protectBtn) {
    state.els.protectBtn.addEventListener('click', () => {
      runSheetTabTask('sheet_tabs_protect_hide', tr('stabs.btnProtect', 'Hide & Protect'));
    });
  }
  if (state.els.inspectBtn) {
    state.els.inspectBtn.addEventListener('click', () => {
      state.loadedOnce = true;
      runSheetTabTask('sheet_tabs_inspect', tr('stabs.btnInspect', 'Load Live Stats'));
    });
  }

  document.querySelectorAll('.stabs-filter-btn[data-stabs-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filter = String(btn.dataset.stabsFilter || 'all');
      document.querySelectorAll('.stabs-filter-btn[data-stabs-filter]').forEach((other) => {
        other.classList.toggle('is-active', other === btn);
      });
      renderTabList();
    });
  });

  if (state.els.searchInput) {
    state.els.searchInput.addEventListener('input', () => {
      state.query = state.els.searchInput.value || '';
      renderTabList();
    });
  }

  if (state.els.copyResultBtn && state.els.resultPre) {
    state.els.copyResultBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(state.els.resultPre.textContent || '');
        showBanner('success', tr('srun.copied', 'Result copied.'));
      } catch (_) {
        showBanner('error', tr('srun.copyFailed', 'Could not copy result.'));
      }
    });
  }

  window.addEventListener('g4s:open-sheet-tabs', () => {
    openSheetTabsView();
  });

  renderSummary();
  renderTabList();
}
