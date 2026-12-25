/**
 * Developer Sheet Tabs Architecture, Custom Rename & Data Editor Module (sheetTabs.js)
 * Features:
 *  - Empty visible "home" cover tab policy (all real data tabs hidden & warning-locked)
 *  - Custom tab renaming backed by permanent Google sheetId
 *  - In-app Sheet Data Preview, Search, Add Row, Edit Row (with formula safety), & Delete Row(s)
 */

const SCRIPT_RUNNER_URL =
  'https://script.google.com/macros/s/AKfycbwBMnDoMwWe6hfbB-pCsxMgfk-TZDI1yXfxovpT9VSoF4gteW5HxNx0j_T30m7pxtisKA/exec';
const SCRIPT_RUNNER_KEY_STORAGE = 'g4s_script_runner_key_v1';
const EDITOR_PAGE_SIZE = 40;

const DEFAULT_SHEET_CATALOG = [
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
    modules: 'Master Directory, Guard Info, ID Card, PF, Recruitment Bill, Nominal Roll',
    description: 'Master guard directory (EN/BN info, NID, phone, bank & PF status). Hidden behind the empty "home" tab.'
  },
  {
    key: 'active',
    shortName: 'Active',
    legacyNames: ['GuardMaster Active'],
    category: 'core',
    tabColor: '#16a34a',
    headerBg: '#064e3b',
    keepVisible: false,
    autoSynced: true,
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
    autoSynced: true,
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
    key: 'nr_client',
    shortName: 'NR-<Client>',
    legacyNames: ['NR - <Client>'],
    category: 'nr',
    tabColor: '#7c3aed',
    headerBg: '#0f172a',
    keepVisible: false,
    autoSynced: false,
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
  loadedOnce: false,
  editor: {
    open: false,
    sheetId: null,
    tabMeta: null,
    preview: null,
    offset: 0,
    search: '',
    loading: false,
    selectedRows: new Set()
  },
  renameTarget: null,
  rowModal: {
    mode: 'edit', // 'edit' | 'add'
    rowData: null
  },
  deletePending: []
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

function getRunnerKeyOrPrompt() {
  const runnerKey = String(state.els.keyInput?.value || '').trim();
  if (!runnerKey) {
    showBanner('error', tr('srun.enterKey', 'Enter your SCRIPT_RUNNER_KEY first to run tasks safely.'));
    state.els.keyInput?.focus();
    return '';
  }
  saveKeyIfChecked();
  return runnerKey;
}

async function callAdminTaskApi(taskId, extraPayload = {}) {
  const runnerKey = getRunnerKeyOrPrompt();
  if (!runnerKey) return null;

  const resp = await fetch(SCRIPT_RUNNER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'runadmintask',
      taskId,
      runnerKey,
      ...extraPayload
    })
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

function setBusyState(taskId) {
  state.runningTaskId = taskId || '';
  const busy = Boolean(state.runningTaskId);
  const btns = [
    { el: state.els.optimizeBtn, id: 'sheet_tabs_optimize_all', labelKey: 'stabs.btnOptimize', def: 'Optimize All' },
    { el: state.els.protectBtn, id: 'sheet_tabs_protect_hide', labelKey: 'stabs.btnProtect', def: 'Show "home" & Hide All' },
    { el: state.els.designBtn, id: 'sheet_tabs_design_trim', labelKey: 'stabs.btnDesign', def: 'Design & Trim' },
    { el: state.els.renameBtn, id: 'sheet_tabs_rename', labelKey: 'stabs.btnRename', def: 'Apply Short Names' },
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
  const coverName = (s && s.coverSheetName) || 'home';

  if (state.els.kpiTabsVal) {
    state.els.kpiTabsVal.textContent = s ? String(totalTabs) : `${totalTabs}+`;
  }
  if (state.els.kpiTabsMeta) {
    state.els.kpiTabsMeta.textContent = s
      ? `${coverName} ${tr('stabs.coverSuffix', '+ hidden tabs')}`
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
    state.els.kpiVisMeta.textContent = `${coverName} ${tr('stabs.visOnlyWord', 'only / Hidden')}`;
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
        ? tr('stabs.pillLiveLocked', 'Live · {cover} Visible + Data Hidden', { cover: coverName })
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
      sheetId: tab.sheetId,
      name: String(tab.name || ''),
      shortName: String(tab.shortName || tab.name || ''),
      legacyNames: Array.isArray(tab.legacyNames) ? tab.legacyNames : [],
      key: String(tab.key || 'other'),
      isCover: Boolean(tab.isCover),
      autoSynced: Boolean(tab.autoSynced),
      headerRow: Number(tab.headerRow || 0),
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
    sheetId: null,
    name: c.shortName,
    shortName: c.shortName,
    legacyNames: c.legacyNames || [],
    key: c.key,
    isCover: c.key === 'cover',
    autoSynced: Boolean(c.autoSynced),
    headerRow: 0,
    category: c.category || 'other',
    keepVisible: Boolean(c.keepVisible),
    tabColor: c.tabColor || '#64748b',
    expectedTabColor: c.tabColor || '#64748b',
    headerBg: c.headerBg || '#0f172a',
    modules: c.modules || '',
    description: c.description || '',
    hidden: !c.keepVisible,
    protected: !c.keepVisible,
    warningOnly: !c.keepVisible,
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

    if (item.shortName && item.shortName !== item.name && item.key !== 'nr_client') {
      const roleHint = document.createElement('span');
      roleHint.className = 'stabs-legacy-name';
      roleHint.textContent = `(${tr('stabs.roleWord', 'role')}: ${item.shortName})`;
      nameLine.appendChild(roleHint);
    } else if (item.legacyNames && item.legacyNames.length > 0) {
      const legacy = document.createElement('span');
      legacy.className = 'stabs-legacy-name';
      legacy.textContent = `${tr('stabs.was', 'was')}: ${item.legacyNames.join(', ')}`;
      nameLine.appendChild(legacy);
    }

    const catTextParts = [getCategoryLabel(item.category)];
    if (item.isCover) catTextParts.push(tr('stabs.coverTag', 'Cover Tab'));
    if (item.autoSynced) catTextParts.push(tr('stabs.autoSyncedTag', 'Auto-Synced'));
    if (item.live) {
      catTextParts.push(`${item.rows}r×${item.cols}c`);
    }

    const catLabel = document.createElement('span');
    catLabel.className = 'stabs-cat-label';
    catLabel.textContent = catTextParts.join(' · ');

    nameBlock.appendChild(nameLine);
    nameBlock.appendChild(catLabel);

    titleWrap.appendChild(colorDot);
    titleWrap.appendChild(nameBlock);

    const statusCol = document.createElement('div');
    statusCol.className = 'stabs-status-col';

    const visLabel = item.live
      ? (item.hidden ? tr('stabs.hidden', 'Hidden') : tr('stabs.visible', 'Visible'))
      : (item.keepVisible ? tr('stabs.visibleTarget', 'Visible Only') : tr('stabs.hiddenTarget', 'Auto-Hide'));
    const protLabel = item.isCover
      ? tr('stabs.freeEdit', 'Free Cover')
      : (item.live
          ? (item.protected
              ? (item.warningOnly ? tr('stabs.warnLocked', 'Warning Lock') : tr('stabs.locked', 'Protected'))
              : tr('stabs.unlocked', 'Unlocked'))
          : tr('stabs.warnLocked', 'Warning Lock'));

    const statusLine = document.createElement('span');
    statusLine.className = `stabs-state-line ${item.hidden ? 'is-hidden' : 'is-visible'}`;
    statusLine.textContent = `${visLabel} · ${protLabel}`;
    statusCol.appendChild(statusLine);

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
      dimSpan.textContent = `${formatNum(item.maxRows)}×${item.maxCols} (${formatNum(item.totalCells)} cells)`;
      metaRow.appendChild(dimSpan);
    }

    card.appendChild(metaRow);

    if (item.live && item.headers && item.headers.length > 0) {
      const hdrLine = document.createElement('p');
      hdrLine.className = 'stabs-headers-line';
      const maxShow = 8;
      const shown = item.headers.slice(0, maxShow).join(' · ');
      const extra = item.headers.length > maxShow ? ` · +${item.headers.length - maxShow}` : '';
      hdrLine.textContent = `${tr('stabs.colsWord', 'Columns')}: ${shown}${extra}`;
      card.appendChild(hdrLine);
    }

    // Card Actions: Preview & Edit Data + Custom Rename Tab
    const cardActions = document.createElement('div');
    cardActions.className = 'stabs-card-actions';

    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'btn btn-secondary btn-compact srun-mini-btn stabs-card-btn';
    previewBtn.textContent = tr('stabs.btnPreviewEdit', 'Preview & Edit Data');
    previewBtn.addEventListener('click', () => handleOpenTabEditorFromCard(item));

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'btn btn-secondary btn-compact srun-mini-btn stabs-card-btn';
    renameBtn.textContent = tr('stabs.btnRenameTab', 'Rename');
    renameBtn.addEventListener('click', () => handleOpenRenameFromCard(item));

    cardActions.appendChild(previewBtn);
    cardActions.appendChild(renameBtn);
    card.appendChild(cardActions);

    listEl.appendChild(card);
  });
}

async function ensureLiveSummaryLoaded() {
  if (state.liveSummary && Array.isArray(state.liveSummary.tabs)) {
    return state.liveSummary;
  }
  const key = getRunnerKeyOrPrompt();
  if (!key) return null;
  showBanner('info', tr('stabs.loadingLive', 'Loading live workbook tabs...'));
  try {
    const payload = await callAdminTaskApi('sheet_tabs_inspect');
    const inner = payload && payload.result;
    if (payload && payload.ok && inner && inner.ok !== false && Array.isArray(inner.tabs)) {
      state.liveSummary = inner;
      renderSummary();
      renderTabList();
      showBanner('', '');
      return inner;
    }
    showBanner('error', String((inner && inner.message) || (payload && payload.message) || tr('srun.runFailed', 'Task failed.')));
    return null;
  } catch (err) {
    showBanner('error', `Network error: ${String((err && err.message) || err || '')}`);
    return null;
  }
}

async function handleOpenTabEditorFromCard(item) {
  if (!syncGate()) return;
  let target = item;
  if (!target.live || target.sheetId == null) {
    const summary = await ensureLiveSummaryLoaded();
    if (!summary) return;
    target = (summary.tabs || []).find(
      (t) => (item.key && t.key === item.key) || t.name === item.name
    );
    if (!target) {
      showBanner('error', tr('stabs.tabNotCreated', 'This tab does not exist in your spreadsheet yet.'));
      return;
    }
  }
  openTabDataEditor(target);
}

async function handleOpenRenameFromCard(item) {
  if (!syncGate()) return;
  let target = item;
  if (!target.live || target.sheetId == null) {
    const summary = await ensureLiveSummaryLoaded();
    if (!summary) return;
    target = (summary.tabs || []).find(
      (t) => (item.key && t.key === item.key) || t.name === item.name
    );
    if (!target) {
      showBanner('error', tr('stabs.tabNotCreated', 'This tab does not exist in your spreadsheet yet.'));
      return;
    }
  }
  openRenameModal(target);
}

function toggleDirectoryVsEditor(editorOpen) {
  state.editor.open = Boolean(editorOpen);
  if (state.els.dirSection) state.els.dirSection.classList.toggle('hidden', state.editor.open);
  if (state.els.editorPanel) state.els.editorPanel.classList.toggle('hidden', !state.editor.open);
}

function openTabDataEditor(tabMeta) {
  state.editor.sheetId = tabMeta.sheetId;
  state.editor.tabMeta = tabMeta;
  state.editor.offset = 0;
  state.editor.search = '';
  state.editor.selectedRows = new Set();
  if (state.els.edSearch) state.els.edSearch.value = '';
  if (state.els.edClearBtn) state.els.edClearBtn.classList.add('hidden');
  toggleDirectoryVsEditor(true);
  loadTabPreviewData();
}

function closeTabDataEditor() {
  toggleDirectoryVsEditor(false);
  state.editor.selectedRows.clear();
}

async function loadTabPreviewData() {
  if (!syncGate() || state.editor.sheetId == null) return;
  const key = getRunnerKeyOrPrompt();
  if (!key) return;

  state.editor.loading = true;
  if (state.els.edLoading) state.els.edLoading.classList.remove('hidden');
  if (state.els.edTableWrap) state.els.edTableWrap.classList.add('hidden');
  if (state.els.edEmpty) state.els.edEmpty.classList.add('hidden');

  try {
    const payload = await callAdminTaskApi('sheet_tabs_preview', {
      sheetId: state.editor.sheetId,
      offset: state.editor.offset,
      limit: EDITOR_PAGE_SIZE,
      search: state.editor.search
    });
    const inner = payload && payload.result;
    if (!payload || !payload.ok || !inner || inner.ok === false) {
      showBanner('error', String((inner && inner.message) || (payload && payload.message) || tr('srun.runFailed', 'Failed to load tab data.')));
      return;
    }

    state.editor.preview = inner;
    state.editor.selectedRows.clear();
    renderEditorView();
  } catch (err) {
    showBanner('error', `Network error: ${String((err && err.message) || err || '')}`);
  } finally {
    state.editor.loading = false;
    if (state.els.edLoading) state.els.edLoading.classList.add('hidden');
  }
}

function renderEditorView() {
  const p = state.editor.preview;
  const meta = state.editor.tabMeta;
  if (!p) return;

  if (state.els.edTitle) state.els.edTitle.textContent = p.sheetName || (meta && meta.name) || '--';
  if (state.els.edSwatch) {
    state.els.edSwatch.style.backgroundColor = (meta && (meta.tabColor || meta.expectedTabColor)) || '#64748b';
  }
  if (state.els.edMeta) {
    const lockTxt = p.isCover ? tr('stabs.freeEdit', 'Free Cover') : tr('stabs.warnLocked', 'Warning Lock');
    state.els.edMeta.textContent = `${p.lastRow} ${tr('stabs.rowsWord', 'rows')} · ${p.lastCol} ${tr('stabs.colsLower', 'cols')} · ${lockTxt}`;
  }

  if (state.els.edNotice) {
    if (p.autoSynced) {
      state.els.edNotice.textContent = tr(
        'stabs.edAutoNotice',
        'Auto-synced tab: rebuilt automatically from Guards + Wages. Edit Guards for permanent changes.'
      );
      state.els.edNotice.classList.remove('hidden', 'is-cover');
      state.els.edNotice.classList.add('is-warn');
    } else if (p.isCover) {
      state.els.edNotice.textContent = tr(
        'stabs.edCoverNotice',
        'Empty cover tab: edits or renames here have zero impact on any web app feature.'
      );
      state.els.edNotice.classList.remove('hidden', 'is-warn');
      state.els.edNotice.classList.add('is-cover');
    } else {
      state.els.edNotice.classList.add('hidden');
    }
  }

  updateBulkBar();

  const cols = Array.isArray(p.columns) ? p.columns : [];
  const rows = Array.isArray(p.rows) ? p.rows : [];

  if (rows.length === 0) {
    if (state.els.edTableWrap) state.els.edTableWrap.classList.add('hidden');
    if (state.els.edEmpty) state.els.edEmpty.classList.remove('hidden');
  } else {
    if (state.els.edEmpty) state.els.edEmpty.classList.add('hidden');
    if (state.els.edTableWrap) state.els.edTableWrap.classList.remove('hidden');

    if (state.els.edThead) {
      state.els.edThead.innerHTML = '';
      const trEl = document.createElement('tr');

      const thAct = document.createElement('th');
      thAct.className = 'stabs-ed-sticky-col stabs-ed-th-act';
      thAct.textContent = '# / Actions';
      trEl.appendChild(thAct);

      cols.forEach((c) => {
        const th = document.createElement('th');
        const colWrap = document.createElement('div');
        colWrap.className = 'stabs-ed-col-hdr';
        const ltr = document.createElement('span');
        ltr.className = 'stabs-ed-col-ltr';
        ltr.textContent = c.colLetter;
        const lbl = document.createElement('span');
        lbl.className = 'stabs-ed-col-lbl';
        lbl.textContent = c.label;
        colWrap.appendChild(ltr);
        colWrap.appendChild(lbl);
        th.appendChild(colWrap);
        trEl.appendChild(th);
      });
      state.els.edThead.appendChild(trEl);
    }

    if (state.els.edTbody) {
      state.els.edTbody.innerHTML = '';
      rows.forEach((rowObj) => {
        const trEl = document.createElement('tr');
        if (rowObj.isHeaderOrTitle) trEl.classList.add('is-protected-row');

        const tdAct = document.createElement('td');
        tdAct.className = 'stabs-ed-sticky-col stabs-ed-td-act';

        const actWrap = document.createElement('div');
        actWrap.className = 'stabs-ed-row-controls';

        if (!rowObj.isHeaderOrTitle) {
          const chk = document.createElement('input');
          chk.type = 'checkbox';
          chk.className = 'stabs-row-chk';
          chk.checked = state.editor.selectedRows.has(rowObj.rowNum);
          chk.setAttribute('aria-label', `Select row ${rowObj.rowNum}`);
          chk.addEventListener('change', () => {
            if (chk.checked) state.editor.selectedRows.add(rowObj.rowNum);
            else state.editor.selectedRows.delete(rowObj.rowNum);
            updateBulkBar();
          });
          actWrap.appendChild(chk);
        }

        const rnSpan = document.createElement('span');
        rnSpan.className = 'stabs-ed-rn';
        rnSpan.textContent = String(rowObj.rowNum);
        actWrap.appendChild(rnSpan);

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'stabs-cell-btn';
        editBtn.textContent = tr('stabs.edEditShort', 'Edit');
        editBtn.addEventListener('click', () => openRowModal('edit', rowObj));
        actWrap.appendChild(editBtn);

        if (!rowObj.isHeaderOrTitle) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'stabs-cell-btn is-danger';
          delBtn.textContent = tr('stabs.edDelShort', 'Del');
          delBtn.addEventListener('click', () => openDeleteModal([rowObj]));
          actWrap.appendChild(delBtn);
        }

        tdAct.appendChild(actWrap);
        trEl.appendChild(tdAct);

        const cells = Array.isArray(rowObj.cells) ? rowObj.cells : [];
        for (let i = 0; i < cols.length; i++) {
          const cObj = cells[i] || { col: cols[i].col, value: '', formula: '' };
          const td = document.createElement('td');
          td.className = 'stabs-ed-td';
          if (cObj.formula) td.classList.add('has-formula');

          const valSpan = document.createElement('span');
          valSpan.className = 'stabs-ed-val';
          valSpan.textContent = cObj.value || '';
          td.appendChild(valSpan);

          if (cObj.formula) {
            const fxTag = document.createElement('span');
            fxTag.className = 'stabs-fx-tag';
            fxTag.textContent = 'fx';
            fxTag.title = cObj.formula;
            td.appendChild(fxTag);
          }

          td.addEventListener('click', () => openRowModal('edit', rowObj));
          trEl.appendChild(td);
        }

        state.els.edTbody.appendChild(trEl);
      });
    }
  }

  const total = Number(p.totalRows || 0);
  const startIdx = total === 0 ? 0 : p.offset + 1;
  const endIdx = Math.min(p.offset + rows.length, total);
  if (state.els.edPageInfo) {
    state.els.edPageInfo.textContent = total === 0
      ? tr('stabs.edZeroRows', '0 rows')
      : `${startIdx}–${endIdx} / ${total} ${tr('stabs.rowsWord', 'rows')}`;
  }
  if (state.els.edPrev) state.els.edPrev.disabled = p.offset <= 0 || state.editor.loading;
  if (state.els.edNext) state.els.edNext.disabled = p.offset + rows.length >= total || state.editor.loading;
}

function updateBulkBar() {
  const count = state.editor.selectedRows.size;
  if (state.els.edBulkBar) state.els.edBulkBar.classList.toggle('hidden', count === 0);
  if (state.els.edBulkCount) {
    state.els.edBulkCount.textContent = tr('stabs.edSelectedCount', '{n} selected', { n: count });
  }
}

/* ----- Modal 1: Custom Tab Rename ----- */
function openRenameModal(tabMeta) {
  state.renameTarget = tabMeta;
  if (state.els.renameInput) {
    state.els.renameInput.value = tabMeta.name || '';
  }
  if (state.els.renameModal) state.els.renameModal.classList.remove('hidden');
  setTimeout(() => {
    state.els.renameInput?.focus();
    state.els.renameInput?.select();
  }, 30);
}

function closeRenameModal() {
  state.renameTarget = null;
  if (state.els.renameModal) state.els.renameModal.classList.add('hidden');
}

async function submitCustomRename() {
  const target = state.renameTarget;
  if (!target) return;
  const newName = String(state.els.renameInput?.value || '').trim();
  if (!newName) {
    showBanner('error', tr('stabs.renEmptyErr', 'Enter a valid tab name.'));
    state.els.renameInput?.focus();
    return;
  }
  if (/[:\\/?*\[\]]/.test(newName)) {
    showBanner('error', tr('stabs.renHint', 'Cannot contain : \\ / ? * [ ]'));
    state.els.renameInput?.focus();
    return;
  }

  const saveBtn = state.els.renameSaveBtn;
  if (saveBtn) saveBtn.disabled = true;
  try {
    const payload = await callAdminTaskApi('sheet_tabs_custom_rename', {
      sheetId: target.sheetId,
      currentName: target.name,
      newName
    });
    const inner = payload && payload.result;
    if (payload && payload.ok && inner && inner.ok !== false) {
      if (inner.summary && Array.isArray(inner.summary.tabs)) {
        state.liveSummary = inner.summary;
        const updated = inner.summary.tabs.find((t) => t.sheetId === target.sheetId);
        if (updated && state.editor.sheetId === target.sheetId) {
          state.editor.tabMeta = updated;
          if (state.editor.preview) state.editor.preview.sheetName = updated.name;
          renderEditorView();
        }
      }
      renderSummary();
      renderTabList();
      closeRenameModal();
      showBanner('success', String(inner.message || tr('stabs.doneMsg', 'Renamed cleanly.')));
    } else {
      showBanner('error', String((inner && inner.message) || (payload && payload.message) || tr('srun.runFailed', 'Rename failed.')));
    }
  } catch (err) {
    showBanner('error', `Network error: ${String((err && err.message) || err || '')}`);
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

/* ----- Modal 2: Add / Edit Row ----- */
function openRowModal(mode, rowObj) {
  const p = state.editor.preview;
  if (!p) return;
  state.rowModal.mode = mode;
  state.rowModal.rowData = rowObj || null;

  const cols = Array.isArray(p.columns) ? p.columns : [];
  if (state.els.rowModalTitle) {
    state.els.rowModalTitle.textContent = mode === 'add'
      ? `${tr('stabs.edAddTitle', 'Add Row')} — ${p.sheetName}`
      : `${tr('stabs.edEditTitle', 'Edit Row')} #${rowObj.rowNum} — ${p.sheetName}`;
  }
  if (state.els.rowModalSub) {
    state.els.rowModalSub.textContent = mode === 'edit' && rowObj.isHeaderOrTitle
      ? tr('stabs.edHeaderEditWarn', 'This is a title/header row. Edit carefully.')
      : tr('stabs.edFormulaGuardNote', 'Formula cells stay locked unless you unlock them.');
  }
  if (state.els.rowSaveBtn) {
    state.els.rowSaveBtn.textContent = mode === 'add'
      ? tr('stabs.addRowConfirm', 'Add Row')
      : tr('stabs.saveRow', 'Save Changes');
  }

  const fieldsEl = state.els.rowFields;
  if (fieldsEl) {
    fieldsEl.innerHTML = '';
    const cells = mode === 'edit' && rowObj && Array.isArray(rowObj.cells) ? rowObj.cells : [];

    cols.forEach((colInfo, idx) => {
      const cellInfo = cells[idx] || { col: colInfo.col, colLetter: colInfo.colLetter, value: '', formula: '' };
      const hasFormula = Boolean(cellInfo.formula);

      const group = document.createElement('div');
      group.className = 'stabs-row-field';

      const lblRow = document.createElement('div');
      lblRow.className = 'stabs-row-field-head';

      const lbl = document.createElement('label');
      lbl.className = 'stabs-field-lbl';
      lbl.setAttribute('for', `stabs-rf-${colInfo.col}`);
      lbl.textContent = `${colInfo.colLetter} · ${colInfo.label}`;
      lblRow.appendChild(lbl);

      if (hasFormula) {
        const fxBadge = document.createElement('span');
        fxBadge.className = 'stabs-fx-tag';
        fxBadge.textContent = 'fx';
        lblRow.appendChild(fxBadge);
      }

      group.appendChild(lblRow);

      const inp = document.createElement('input');
      inp.type = 'text';
      inp.id = `stabs-rf-${colInfo.col}`;
      inp.className = 'pfexp-input stabs-row-input';
      inp.dataset.col = String(colInfo.col);
      inp.dataset.origVal = cellInfo.value || '';
      inp.dataset.hasFormula = hasFormula ? '1' : '0';
      inp.value = hasFormula ? cellInfo.formula : (cellInfo.value || '');
      inp.disabled = hasFormula;
      group.appendChild(inp);

      if (hasFormula) {
        const unlockWrap = document.createElement('label');
        unlockWrap.className = 'stabs-unlock-fx';
        const unlockChk = document.createElement('input');
        unlockChk.type = 'checkbox';
        unlockChk.className = 'stabs-unlock-fx-chk';
        unlockChk.addEventListener('change', () => {
          inp.disabled = !unlockChk.checked;
        });
        const unlockSpan = document.createElement('span');
        unlockSpan.textContent = `${tr('stabs.unlockFx', 'Unlock & overwrite formula')} (display: ${cellInfo.value || '--'})`;
        unlockWrap.appendChild(unlockChk);
        unlockWrap.appendChild(unlockSpan);
        group.appendChild(unlockWrap);
      }

      fieldsEl.appendChild(group);
    });
  }

  if (state.els.rowModal) state.els.rowModal.classList.remove('hidden');
}

function closeRowModal() {
  if (state.els.rowModal) state.els.rowModal.classList.add('hidden');
}

async function submitRowModal() {
  const p = state.editor.preview;
  if (!p || !state.els.rowFields) return;
  const inputs = Array.from(state.els.rowFields.querySelectorAll('.stabs-row-input'));
  const saveBtn = state.els.rowSaveBtn;
  if (saveBtn) saveBtn.disabled = true;

  try {
    let payload;
    if (state.rowModal.mode === 'add') {
      const values = inputs.map((inp) => inp.value);
      const hasAny = values.some((v) => String(v || '').trim() !== '');
      if (!hasAny) {
        showBanner('error', tr('stabs.edAddEmpty', 'Enter at least one value before adding the row.'));
        return;
      }
      payload = await callAdminTaskApi('sheet_tabs_add_row', {
        sheetId: p.sheetId,
        values,
        allowFormula: false
      });
    } else {
      const rowObj = state.rowModal.rowData;
      const updates = [];
      inputs.forEach((inp) => {
        const col = Number(inp.dataset.col || 0);
        const hasFormula = inp.dataset.hasFormula === '1';
        if (hasFormula && inp.disabled) return;
        const origVal = inp.dataset.origVal || '';
        const newVal = inp.value;
        if (!hasFormula && newVal === origVal) return;
        updates.push({
          col,
          value: newVal,
          forceFormulaOverwrite: !inp.disabled && hasFormula
        });
      });

      if (updates.length === 0) {
        closeRowModal();
        showBanner('info', tr('stabs.noChanges', 'No changes to save.'));
        return;
      }

      payload = await callAdminTaskApi('sheet_tabs_update_cells', {
        sheetId: p.sheetId,
        rowNum: rowObj.rowNum,
        updates
      });
    }

    const inner = payload && payload.result;
    if (payload && payload.ok && inner && inner.ok !== false) {
      if (inner.summary && Array.isArray(inner.summary.tabs)) {
        state.liveSummary = inner.summary;
        renderSummary();
        renderTabList();
      }
      closeRowModal();
      showBanner('success', String(inner.message || tr('stabs.doneMsg', 'Saved cleanly.')));
      await loadTabPreviewData();
    } else {
      showBanner('error', String((inner && inner.message) || (payload && payload.message) || tr('srun.runFailed', 'Save failed.')));
    }
  } catch (err) {
    showBanner('error', `Network error: ${String((err && err.message) || err || '')}`);
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

/* ----- Modal 3: Confirm Delete Rows ----- */
function openDeleteModal(rowObjs) {
  const rows = Array.isArray(rowObjs) ? rowObjs.filter((r) => r && !r.isHeaderOrTitle) : [];
  if (rows.length === 0) return;
  state.deletePending = rows;

  const p = state.editor.preview;
  if (state.els.delMsg) {
    state.els.delMsg.textContent = tr(
      'stabs.delConfirmMsg',
      'Delete {n} row(s) permanently from "{tab}"? Formula/lookup references to these rows may be affected.',
      { n: rows.length, tab: (p && p.sheetName) || 'tab' }
    );
  }
  if (state.els.delPreview) {
    state.els.delPreview.innerHTML = '';
    rows.slice(0, 6).forEach((r) => {
      const line = document.createElement('div');
      line.className = 'stabs-del-item';
      const vals = (r.cells || [])
        .map((c) => String(c.value || '').trim())
        .filter(Boolean)
        .slice(0, 4)
        .join(' · ');
      line.textContent = `Row ${r.rowNum}${vals ? ` — ${vals}` : ''}`;
      state.els.delPreview.appendChild(line);
    });
    if (rows.length > 6) {
      const more = document.createElement('div');
      more.className = 'stabs-del-item';
      more.textContent = `+${rows.length - 6} more row(s)`;
      state.els.delPreview.appendChild(more);
    }
  }

  if (state.els.delModal) state.els.delModal.classList.remove('hidden');
}

function closeDeleteModal() {
  state.deletePending = [];
  if (state.els.delModal) state.els.delModal.classList.add('hidden');
}

async function submitDeleteRows() {
  const p = state.editor.preview;
  if (!p || state.deletePending.length === 0) return;
  const rowNums = state.deletePending.map((r) => r.rowNum);
  const confirmBtn = state.els.delConfirmBtn;
  if (confirmBtn) confirmBtn.disabled = true;

  try {
    const payload = await callAdminTaskApi('sheet_tabs_delete_rows', {
      sheetId: p.sheetId,
      rowNums
    });
    const inner = payload && payload.result;
    if (payload && payload.ok && inner && inner.ok !== false) {
      if (inner.summary && Array.isArray(inner.summary.tabs)) {
        state.liveSummary = inner.summary;
        renderSummary();
        renderTabList();
      }
      closeDeleteModal();
      showBanner('success', String(inner.message || tr('stabs.doneMsg', 'Deleted cleanly.')));
      await loadTabPreviewData();
    } else {
      showBanner('error', String((inner && inner.message) || (payload && payload.message) || tr('srun.runFailed', 'Delete failed.')));
    }
  } catch (err) {
    showBanner('error', `Network error: ${String((err && err.message) || err || '')}`);
  } finally {
    if (confirmBtn) confirmBtn.disabled = false;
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
  const { ok, title, timestamp, body } = state.lastResult;
  meta.textContent = `${ok ? 'OK' : 'ERROR'} · ${title} · ${timestamp}`;
  meta.classList.toggle('is-ok', Boolean(ok));
  meta.classList.toggle('is-err', !ok);
  pre.textContent = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
}

async function runSheetTabTask(taskId, label) {
  if (!syncGate() || state.runningTaskId) return;
  const runnerKey = getRunnerKeyOrPrompt();
  if (!runnerKey) return;

  setBusyState(taskId);
  showBanner('info', `${tr('stabs.running', 'Running...')} ${label}`);

  try {
    const payload = await callAdminTaskApi(taskId);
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
      if (state.editor.open && state.editor.sheetId != null) {
        const updatedMeta = (state.liveSummary?.tabs || []).find((t) => t.sheetId === state.editor.sheetId);
        if (updatedMeta) {
          state.editor.tabMeta = updatedMeta;
          loadTabPreviewData();
        }
      }
      showBanner('success', String(inner.message || tr('stabs.doneMsg', 'Completed cleanly.')));
    } else {
      const code = String((payload && payload.code) || (inner && inner.code) || '');
      const msg = code === 'TASK_NOT_FOUND'
        ? tr('stabs.redeployHint', 'Push your updated AttendanceCode.gs and wait for sync, then tap Load Live Stats again.')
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
  if (state.editor.open) renderEditorView();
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
    dirSection: $('stabs-dir-section'),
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
    copyResultBtn: $('stabs-copy-result-btn'),
    // Editor panel
    editorPanel: $('stabs-editor-panel'),
    edClose: $('stabs-ed-close'),
    edSwatch: $('stabs-ed-swatch'),
    edTitle: $('stabs-ed-title'),
    edMeta: $('stabs-ed-meta'),
    edRenameBtn: $('stabs-ed-rename-btn'),
    edRefreshBtn: $('stabs-ed-refresh-btn'),
    edAddBtn: $('stabs-ed-add-btn'),
    edNotice: $('stabs-ed-notice'),
    edSearch: $('stabs-ed-search'),
    edSearchBtn: $('stabs-ed-search-btn'),
    edClearBtn: $('stabs-ed-clear-btn'),
    edBulkBar: $('stabs-ed-bulk-bar'),
    edBulkCount: $('stabs-ed-bulk-count'),
    edBulkClear: $('stabs-ed-bulk-clear'),
    edBulkDel: $('stabs-ed-bulk-del'),
    edLoading: $('stabs-ed-loading'),
    edEmpty: $('stabs-ed-empty'),
    edTableWrap: $('stabs-ed-table-wrap'),
    edThead: $('stabs-ed-thead'),
    edTbody: $('stabs-ed-tbody'),
    edPageInfo: $('stabs-ed-page-info'),
    edPrev: $('stabs-ed-prev'),
    edNext: $('stabs-ed-next'),
    // Modals
    renameModal: $('stabs-rename-modal'),
    renameX: $('stabs-rename-x'),
    renameCancel: $('stabs-rename-cancel'),
    renameSaveBtn: $('stabs-rename-save'),
    renameInput: $('stabs-rename-input'),
    rowModal: $('stabs-row-modal'),
    rowX: $('stabs-row-x'),
    rowCancel: $('stabs-row-cancel'),
    rowSaveBtn: $('stabs-row-save'),
    rowModalTitle: $('stabs-row-modal-title'),
    rowModalSub: $('stabs-row-modal-sub'),
    rowFields: $('stabs-row-fields'),
    delModal: $('stabs-delete-modal'),
    delX: $('stabs-del-x'),
    delCancel: $('stabs-del-cancel'),
    delConfirmBtn: $('stabs-del-confirm'),
    delMsg: $('stabs-del-msg'),
    delPreview: $('stabs-del-preview')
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
      runSheetTabTask('sheet_tabs_rename', tr('stabs.btnRename', 'Apply Short Names'));
    });
  }
  if (state.els.designBtn) {
    state.els.designBtn.addEventListener('click', () => {
      runSheetTabTask('sheet_tabs_design_trim', tr('stabs.btnDesign', 'Design & Trim'));
    });
  }
  if (state.els.protectBtn) {
    state.els.protectBtn.addEventListener('click', () => {
      runSheetTabTask('sheet_tabs_protect_hide', tr('stabs.btnProtect', 'Show "home" & Hide All'));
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

  // Editor events
  if (state.els.edClose) state.els.edClose.addEventListener('click', closeTabDataEditor);
  if (state.els.edRefreshBtn) state.els.edRefreshBtn.addEventListener('click', loadTabPreviewData);
  if (state.els.edAddBtn) state.els.edAddBtn.addEventListener('click', () => openRowModal('add', null));
  if (state.els.edRenameBtn) {
    state.els.edRenameBtn.addEventListener('click', () => {
      if (state.editor.tabMeta) openRenameModal(state.editor.tabMeta);
    });
  }

  const runEdSearch = () => {
    state.editor.search = String(state.els.edSearch?.value || '').trim();
    state.editor.offset = 0;
    if (state.els.edClearBtn) state.els.edClearBtn.classList.toggle('hidden', !state.editor.search);
    loadTabPreviewData();
  };
  if (state.els.edSearchBtn) state.els.edSearchBtn.addEventListener('click', runEdSearch);
  if (state.els.edSearch) {
    state.els.edSearch.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runEdSearch();
      }
    });
  }
  if (state.els.edClearBtn) {
    state.els.edClearBtn.addEventListener('click', () => {
      if (state.els.edSearch) state.els.edSearch.value = '';
      state.editor.search = '';
      state.editor.offset = 0;
      state.els.edClearBtn.classList.add('hidden');
      loadTabPreviewData();
    });
  }

  if (state.els.edPrev) {
    state.els.edPrev.addEventListener('click', () => {
      state.editor.offset = Math.max(0, state.editor.offset - EDITOR_PAGE_SIZE);
      loadTabPreviewData();
    });
  }
  if (state.els.edNext) {
    state.els.edNext.addEventListener('click', () => {
      state.editor.offset += EDITOR_PAGE_SIZE;
      loadTabPreviewData();
    });
  }

  if (state.els.edBulkClear) {
    state.els.edBulkClear.addEventListener('click', () => {
      state.editor.selectedRows.clear();
      renderEditorView();
    });
  }
  if (state.els.edBulkDel) {
    state.els.edBulkDel.addEventListener('click', () => {
      const p = state.editor.preview;
      if (!p || state.editor.selectedRows.size === 0) return;
      const selectedObjs = (p.rows || []).filter((r) => state.editor.selectedRows.has(r.rowNum));
      openDeleteModal(selectedObjs);
    });
  }

  // Modals close & submit
  if (state.els.renameX) state.els.renameX.addEventListener('click', closeRenameModal);
  if (state.els.renameCancel) state.els.renameCancel.addEventListener('click', closeRenameModal);
  if (state.els.renameSaveBtn) state.els.renameSaveBtn.addEventListener('click', submitCustomRename);
  if (state.els.renameInput) {
    state.els.renameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitCustomRename();
      }
    });
  }

  if (state.els.rowX) state.els.rowX.addEventListener('click', closeRowModal);
  if (state.els.rowCancel) state.els.rowCancel.addEventListener('click', closeRowModal);
  if (state.els.rowSaveBtn) state.els.rowSaveBtn.addEventListener('click', submitRowModal);

  if (state.els.delX) state.els.delX.addEventListener('click', closeDeleteModal);
  if (state.els.delCancel) state.els.delCancel.addEventListener('click', closeDeleteModal);
  if (state.els.delConfirmBtn) state.els.delConfirmBtn.addEventListener('click', submitDeleteRows);

  window.addEventListener('g4s:open-sheet-tabs', () => {
    openSheetTabsView();
  });

  renderSummary();
  renderTabList();
}
