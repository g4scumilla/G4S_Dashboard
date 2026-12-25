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
const VIEW_MODE_STORAGE = 'g4s_stabs_view_mode_v1';
const EDITOR_PAGE_SIZE = 40;
const INVALID_TAB_CHAR_RE = /[:\\/?*\[\]]/g;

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
  loadedOnce: false,
  editor: {
    open: false,
    sheetId: null,
    tabMeta: null,
    preview: null,
    offset: 0,
    search: '',
    loading: false,
    selectedRows: new Set(),
    viewMode: loadPreferredViewMode()
  },
  renameTarget: null,
  rowModal: {
    mode: 'edit', // 'edit' | 'add'
    rowData: null,
    colFilter: '',
    changedOnly: false,
    focusCol: null
  },
  deletePending: [],
  modalBusy: false
};

function loadPreferredViewMode() {
  try {
    const saved = localStorage.getItem(VIEW_MODE_STORAGE);
    if (saved === 'cards' || saved === 'table') return saved;
  } catch (_) {}
  return (typeof window !== 'undefined' && window.innerWidth < 768) ? 'cards' : 'table';
}

function savePreferredViewMode(mode) {
  try {
    localStorage.setItem(VIEW_MODE_STORAGE, mode);
  } catch (_) {}
}

function setModalError(el, msg) {
  if (!el) return;
  const clean = String(msg || '').trim();
  el.textContent = clean;
  el.classList.toggle('hidden', !clean);
}

function isStatusHeaderLabel(label) {
  const s = String(label || '').trim().toLowerCase();
  return s === 'employment status' || s === 'guard status' || s === 'active status' || s === 'emp status';
}

function getRowIdentityText(rowObj) {
  if (!rowObj || !Array.isArray(rowObj.cells)) return '';
  const parts = rowObj.cells
    .map((c) => String(c && c.value || '').trim())
    .filter(Boolean)
    .slice(0, 2);
  return parts.join(' · ');
}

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

function saveKeyToStorage(val) {
  const clean = String(val || '').trim();
  if (!clean) return;
  try {
    localStorage.setItem(SCRIPT_RUNNER_KEY_STORAGE, clean);
  } catch (_) {}
}

function syncKeyCardVisibility() {
  const saved = loadSavedKey();
  if (state.els.keyInput && saved && !state.els.keyInput.value.trim()) {
    state.els.keyInput.value = saved;
  }
  if (state.els.keyCard) {
    state.els.keyCard.classList.toggle('hidden', Boolean(saved));
  }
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
  const typed = String(state.els.keyInput?.value || '').trim();
  const saved = loadSavedKey();
  const runnerKey = typed || saved;
  if (!runnerKey) {
    if (state.els.keyCard) state.els.keyCard.classList.remove('hidden');
    showBanner('error', tr('srun.enterKey', 'Enter your SCRIPT_RUNNER_KEY first to load & edit tabs.'));
    state.els.keyInput?.focus();
    return '';
  }
  if (typed && typed !== saved) {
    saveKeyToStorage(typed);
  }
  if (state.els.keyCard) state.els.keyCard.classList.add('hidden');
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
  if (state.els.inspectBtn) {
    state.els.inspectBtn.disabled = busy;
    state.els.inspectBtn.textContent = state.runningTaskId === 'sheet_tabs_inspect'
      ? tr('stabs.running', 'Running...')
      : tr('stabs.btnInspect', 'Refresh');
  }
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
    previewBtn.className = 'btn btn-primary btn-compact stabs-card-btn';
    previewBtn.textContent = tr('stabs.btnPreviewEdit', 'Preview & Edit Data');
    previewBtn.addEventListener('click', () => handleOpenTabEditorFromCard(item));

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'btn btn-secondary btn-compact stabs-card-btn';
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
  if (state.els.edCardsWrap) state.els.edCardsWrap.classList.add('hidden');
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
  const isCards = state.editor.viewMode === 'cards';

  if (state.els.viewCardsBtn) state.els.viewCardsBtn.classList.toggle('is-active', isCards);
  if (state.els.viewTableBtn) state.els.viewTableBtn.classList.toggle('is-active', !isCards);

  if (rows.length === 0) {
    if (state.els.edCardsWrap) state.els.edCardsWrap.classList.add('hidden');
    if (state.els.edTableWrap) state.els.edTableWrap.classList.add('hidden');
    if (state.els.edEmpty) state.els.edEmpty.classList.remove('hidden');
  } else {
    if (state.els.edEmpty) state.els.edEmpty.classList.add('hidden');
    if (isCards) {
      if (state.els.edTableWrap) state.els.edTableWrap.classList.add('hidden');
      if (state.els.edCardsWrap) state.els.edCardsWrap.classList.remove('hidden');
      renderEditorCardsView(cols, rows);
    } else {
      if (state.els.edCardsWrap) state.els.edCardsWrap.classList.add('hidden');
      if (state.els.edTableWrap) state.els.edTableWrap.classList.remove('hidden');
      renderEditorTableView(cols, rows);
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

function renderEditorCardsView(cols, rows) {
  const wrap = state.els.edCardsWrap;
  if (!wrap) return;
  wrap.innerHTML = '';

  rows.forEach((rowObj) => {
    const card = document.createElement('article');
    card.className = 'stabs-row-card';
    if (rowObj.isHeaderOrTitle) card.classList.add('is-protected-row');

    const head = document.createElement('div');
    head.className = 'stabs-row-card-head';

    const left = document.createElement('div');
    left.className = 'stabs-row-card-left';

    if (!rowObj.isHeaderOrTitle) {
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.className = 'stabs-row-chk';
      chk.checked = state.editor.selectedRows.has(rowObj.rowNum);
      chk.setAttribute('aria-label', `Select row ${rowObj.rowNum}`);
      chk.addEventListener('change', () => {
        if (chk.checked) state.editor.selectedRows.add(rowObj.rowNum);
        else state.editor.selectedRows.delete(rowObj.rowNum);
        card.classList.toggle('is-selected', chk.checked);
        updateBulkBar();
      });
      if (chk.checked) card.classList.add('is-selected');
      left.appendChild(chk);
    }

    const rn = document.createElement('span');
    rn.className = 'stabs-row-card-num';
    rn.textContent = rowObj.isHeaderOrTitle
      ? `${tr('stabs.rowWord', 'Row')} ${rowObj.rowNum} · ${tr('stabs.headerTag', 'Header')}`
      : `${tr('stabs.rowWord', 'Row')} #${rowObj.rowNum}`;
    left.appendChild(rn);

    const actions = document.createElement('div');
    actions.className = 'stabs-row-card-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'stabs-card-act-btn is-edit';
    editBtn.textContent = tr('stabs.edEditShort', 'Edit');
    editBtn.addEventListener('click', () => openRowModal('edit', rowObj, null));
    actions.appendChild(editBtn);

    if (!rowObj.isHeaderOrTitle) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'stabs-card-act-btn is-danger';
      delBtn.textContent = tr('stabs.edDelShort', 'Del');
      delBtn.addEventListener('click', () => openDeleteModal([rowObj]));
      actions.appendChild(delBtn);
    }

    head.appendChild(left);
    head.appendChild(actions);
    card.appendChild(head);

    const cells = Array.isArray(rowObj.cells) ? rowObj.cells : [];
    const filled = [];
    for (let i = 0; i < cols.length; i++) {
      const cObj = cells[i] || { col: cols[i].col, value: '', formula: '' };
      if (String(cObj.value || '').trim() || cObj.formula) {
        filled.push({ colInfo: cols[i], cellInfo: cObj });
      }
    }
    const maxPreview = 6;
    const shown = (filled.length > 0 ? filled : cols.slice(0, maxPreview).map((colInfo, i) => ({
      colInfo,
      cellInfo: cells[i] || { col: colInfo.col, value: '', formula: '' }
    }))).slice(0, maxPreview);

    const grid = document.createElement('div');
    grid.className = 'stabs-row-card-grid';

    shown.forEach(({ colInfo, cellInfo }) => {
      const itemBtn = document.createElement('button');
      itemBtn.type = 'button';
      itemBtn.className = 'stabs-row-kv';
      if (cellInfo.formula) itemBtn.classList.add('has-formula');
      itemBtn.addEventListener('click', () => openRowModal('edit', rowObj, colInfo.col));

      const k = document.createElement('span');
      k.className = 'stabs-row-kv-lbl';
      k.textContent = colInfo.label || colInfo.colLetter;
      if (cellInfo.formula) {
        const fx = document.createElement('span');
        fx.className = 'stabs-fx-tag';
        fx.textContent = 'fx';
        k.appendChild(fx);
      }

      const v = document.createElement('span');
      v.className = 'stabs-row-kv-val';
      const rawVal = String(cellInfo.value || '').trim();
      v.textContent = rawVal || '—';
      if (!rawVal) v.classList.add('is-empty');

      itemBtn.appendChild(k);
      itemBtn.appendChild(v);
      grid.appendChild(itemBtn);
    });

    card.appendChild(grid);

    if (cols.length > shown.length) {
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'stabs-row-card-more';
      moreBtn.textContent = tr('stabs.edMoreCols', '+{n} more columns — tap to view or edit all', { n: cols.length - shown.length });
      moreBtn.addEventListener('click', () => openRowModal('edit', rowObj, null));
      card.appendChild(moreBtn);
    }

    wrap.appendChild(card);
  });
}

function renderEditorTableView(cols, rows) {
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
      editBtn.addEventListener('click', () => openRowModal('edit', rowObj, null));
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
        const colInfo = cols[i];
        const cObj = cells[i] || { col: colInfo.col, value: '', formula: '' };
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

        td.addEventListener('click', () => openRowModal('edit', rowObj, colInfo.col));
        trEl.appendChild(td);
      }

      state.els.edTbody.appendChild(trEl);
    });
  }
}

function updateBulkBar() {
  const count = state.editor.selectedRows.size;
  if (state.els.edBulkBar) state.els.edBulkBar.classList.toggle('hidden', count === 0);
  if (state.els.edBulkCount) {
    state.els.edBulkCount.textContent = tr('stabs.edSelectedCount', '{n} selected', { n: count });
  }
}

/* ----- Modal 1: Custom Tab Rename ----- */
function validateRenameDraft(rawVal, target) {
  const val = String(rawVal || '').trim();
  if (!val) {
    return { ok: false, reason: 'empty', message: tr('stabs.renEmptyErr', 'Enter a valid tab name.') };
  }
  const badChars = Array.from(new Set(val.match(INVALID_TAB_CHAR_RE) || []));
  if (badChars.length > 0) {
    return {
      ok: false,
      reason: 'bad_chars',
      message: tr('stabs.renBadCharsErr', 'Remove invalid character(s): {chars}', { chars: badChars.join(' ') })
    };
  }
  if (val.length > 99) {
    return { ok: false, reason: 'too_long', message: tr('stabs.renTooLongErr', 'Tab name must be 99 characters or fewer.') };
  }
  const currentName = String((target && target.name) || '').trim();
  if (val === currentName) {
    return { ok: false, reason: 'unchanged', message: '' };
  }
  const liveTabs = (state.liveSummary && Array.isArray(state.liveSummary.tabs)) ? state.liveSummary.tabs : [];
  const conflict = liveTabs.find(
    (t) => t.sheetId !== target.sheetId && String(t.name || '').trim().toLowerCase() === val.toLowerCase()
  );
  if (conflict) {
    return {
      ok: false,
      reason: 'duplicate',
      message: tr('stabs.renDupErr', 'Another tab is already named "{name}". Choose a different name.', { name: conflict.name })
    };
  }
  return { ok: true, value: val, message: '' };
}

function updateRenameModalUI() {
  const target = state.renameTarget;
  if (!target || !state.els.renameInput) return;
  const raw = state.els.renameInput.value || '';
  const trimmed = raw.trim();
  const check = validateRenameDraft(raw, target);

  if (state.els.renameCounter) {
    state.els.renameCounter.textContent = `${raw.length} / 99`;
    state.els.renameCounter.classList.toggle('is-warn', raw.length >= 90);
  }
  if (state.els.renameClear) {
    state.els.renameClear.classList.toggle('hidden', raw.length === 0);
  }
  if (state.els.renamePreview) {
    if (check.ok) {
      state.els.renamePreview.textContent = `${target.name}  →  ${trimmed}`;
      state.els.renamePreview.classList.remove('hidden');
    } else {
      state.els.renamePreview.classList.add('hidden');
      state.els.renamePreview.textContent = '';
    }
  }
  if (state.els.renameErr) {
    if (raw.length > 0 && check.reason !== 'unchanged' && !check.ok) {
      setModalError(state.els.renameErr, check.message);
    } else {
      setModalError(state.els.renameErr, '');
    }
  }
  if (state.els.renameSaveBtn && !state.modalBusy) {
    state.els.renameSaveBtn.disabled = !check.ok;
    state.els.renameSaveBtn.textContent = tr('stabs.renSave', 'Save Name');
  }
}

function openRenameModal(tabMeta) {
  state.renameTarget = tabMeta;
  state.modalBusy = false;
  if (state.els.renameSwatch) {
    state.els.renameSwatch.style.backgroundColor = tabMeta.tabColor || tabMeta.expectedTabColor || '#64748b';
  }
  if (state.els.renameCurrent) {
    state.els.renameCurrent.textContent = tr('stabs.renCurrentLabel', 'Current: {name}', { name: tabMeta.name || '--' });
  }
  if (state.els.renameInput) {
    state.els.renameInput.value = tabMeta.name || '';
  }
  if (state.els.renameChips) {
    state.els.renameChips.innerHTML = '';
    const chips = [];
    if (
      tabMeta.shortName &&
      tabMeta.key !== 'nr_client' &&
      tabMeta.shortName !== tabMeta.name
    ) {
      chips.push({
        label: tr('stabs.renUseDefault', 'Reset to "{name}"', { name: tabMeta.shortName }),
        value: tabMeta.shortName
      });
    }
    if (chips.length > 0) {
      chips.forEach((chip) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'stabs-quick-chip';
        b.textContent = chip.label;
        b.addEventListener('click', () => {
          if (state.els.renameInput) {
            state.els.renameInput.value = chip.value;
            state.els.renameInput.focus();
            updateRenameModalUI();
          }
        });
        state.els.renameChips.appendChild(b);
      });
      state.els.renameChips.classList.remove('hidden');
    } else {
      state.els.renameChips.classList.add('hidden');
    }
  }
  setModalError(state.els.renameErr, '');
  if (state.els.renameModal) state.els.renameModal.classList.remove('hidden');
  updateRenameModalUI();
  setTimeout(() => {
    state.els.renameInput?.focus();
    state.els.renameInput?.select();
  }, 40);
}

function closeRenameModal(force = false) {
  if (state.modalBusy && !force) return;
  state.renameTarget = null;
  setModalError(state.els.renameErr, '');
  if (state.els.renameModal) state.els.renameModal.classList.add('hidden');
}

async function submitCustomRename() {
  const target = state.renameTarget;
  if (!target || state.modalBusy) return;
  const check = validateRenameDraft(state.els.renameInput?.value, target);
  if (!check.ok) {
    if (check.message) setModalError(state.els.renameErr, check.message);
    state.els.renameInput?.focus();
    return;
  }

  state.modalBusy = true;
  if (state.els.renameSaveBtn) {
    state.els.renameSaveBtn.disabled = true;
    state.els.renameSaveBtn.textContent = tr('stabs.saving', 'Saving...');
  }
  if (state.els.renameCancel) state.els.renameCancel.disabled = true;
  setModalError(state.els.renameErr, '');

  try {
    const payload = await callAdminTaskApi('sheet_tabs_custom_rename', {
      sheetId: target.sheetId,
      currentName: target.name,
      newName: check.value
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
      closeRenameModal(true);
      showBanner('success', String(inner.message || tr('stabs.doneMsg', 'Renamed cleanly.')));
    } else {
      setModalError(
        state.els.renameErr,
        String((inner && inner.message) || (payload && payload.message) || tr('srun.runFailed', 'Rename failed.'))
      );
    }
  } catch (err) {
    setModalError(state.els.renameErr, `Network error: ${String((err && err.message) || err || '')}`);
  } finally {
    state.modalBusy = false;
    if (state.els.renameCancel) state.els.renameCancel.disabled = false;
    if (state.renameTarget) updateRenameModalUI();
  }
}

/* ----- Modal 2: Add / Edit Row ----- */
function countRowChanges() {
  if (!state.els.rowFields) return 0;
  const inputs = Array.from(state.els.rowFields.querySelectorAll('.stabs-row-input'));
  if (state.rowModal.mode === 'add') {
    return inputs.filter((inp) => String(inp.value || '').trim() !== '').length;
  }
  let changed = 0;
  inputs.forEach((inp) => {
    const hasFormula = inp.dataset.hasFormula === '1';
    if (hasFormula && inp.disabled) return;
    if (hasFormula && !inp.disabled) {
      changed += 1;
      return;
    }
    if (inp.value !== (inp.dataset.origVal || '')) changed += 1;
  });
  return changed;
}

function updateRowModalSaveState() {
  const count = countRowChanges();
  if (state.els.rowChangedToggle) {
    state.els.rowChangedToggle.classList.toggle('hidden', state.rowModal.mode !== 'edit' || count === 0);
    state.els.rowChangedToggle.classList.toggle('is-active', state.rowModal.changedOnly && count > 0);
    if (count === 0) state.rowModal.changedOnly = false;
  }
  if (!state.modalBusy && state.els.rowSaveBtn) {
    if (state.rowModal.mode === 'add') {
      state.els.rowSaveBtn.disabled = count === 0;
      state.els.rowSaveBtn.textContent = count > 0
        ? tr('stabs.addRowConfirm', 'Add Row')
        : tr('stabs.addRowConfirm', 'Add Row');
    } else {
      state.els.rowSaveBtn.disabled = count === 0;
      state.els.rowSaveBtn.textContent = count === 0
        ? tr('stabs.noChangesBtn', 'No Changes')
        : (count === 1
            ? tr('stabs.saveRowOne', 'Save 1 Change')
            : tr('stabs.saveRowCount', 'Save {n} Changes', { n: count }));
    }
  }
}

function applyRowFieldFilter() {
  if (!state.els.rowFields) return;
  const q = String(state.rowModal.colFilter || '').trim().toLowerCase();
  const changedOnly = Boolean(state.rowModal.changedOnly && state.rowModal.mode === 'edit');
  const groups = Array.from(state.els.rowFields.querySelectorAll('.stabs-row-field'));
  let shown = 0;
  groups.forEach((g) => {
    const hay = g.dataset.search || '';
    const isMod = g.classList.contains('is-modified');
    const matchText = !q || hay.includes(q);
    const matchMod = !changedOnly || isMod;
    const vis = matchText && matchMod;
    g.classList.toggle('hidden', !vis);
    if (vis) shown += 1;
  });
  if (state.els.rowColCount) {
    state.els.rowColCount.textContent = `${shown}/${groups.length}`;
  }
  if (state.els.rowFilterEmpty) {
    state.els.rowFilterEmpty.classList.toggle('hidden', shown > 0);
  }
}

function syncFieldModifiedState(group, inp, resetBtn, statusChips) {
  const hasFormula = inp.dataset.hasFormula === '1';
  const origVal = inp.dataset.origVal || '';
  const origFormula = inp.dataset.origFormula || '';
  const isModified = hasFormula
    ? !inp.disabled
    : (inp.value !== origVal);

  group.classList.toggle('is-modified', state.rowModal.mode === 'edit' && isModified);
  if (resetBtn) {
    resetBtn.classList.toggle('hidden', !(state.rowModal.mode === 'edit' && isModified && !hasFormula));
  }
  if (Array.isArray(statusChips) && statusChips.length > 0) {
    const norm = String(inp.value || '').trim().toLowerCase();
    statusChips.forEach((chip) => {
      chip.classList.toggle('is-active', norm === chip.dataset.statusVal.toLowerCase());
    });
  }
  if (hasFormula && inp.disabled && origFormula) {
    inp.value = origFormula;
  }
  updateRowModalSaveState();
  if (state.rowModal.changedOnly) applyRowFieldFilter();
}

function openRowModal(mode, rowObj, focusCol = null) {
  const p = state.editor.preview;
  if (!p) return;
  state.modalBusy = false;
  state.rowModal.mode = mode;
  state.rowModal.rowData = rowObj || null;
  state.rowModal.colFilter = '';
  state.rowModal.changedOnly = false;
  state.rowModal.focusCol = focusCol || null;

  const cols = Array.isArray(p.columns) ? p.columns : [];
  if (state.els.rowModalTitle) {
    state.els.rowModalTitle.textContent = mode === 'add'
      ? tr('stabs.edAddTitle', 'Add Row')
      : `${tr('stabs.edEditTitle', 'Edit Row')} #${rowObj.rowNum}`;
  }
  if (state.els.rowModalSub) {
    if (mode === 'edit' && rowObj.isHeaderOrTitle) {
      state.els.rowModalSub.textContent = `${p.sheetName} · ${tr('stabs.edHeaderEditWarn', 'Header row — edit carefully.')}`;
    } else if (mode === 'edit') {
      const ident = getRowIdentityText(rowObj);
      state.els.rowModalSub.textContent = ident ? `${p.sheetName} · ${ident}` : p.sheetName;
    } else {
      state.els.rowModalSub.textContent = `${p.sheetName} · ${tr('stabs.edFormulaGuardNote', 'Formula cells stay locked unless you unlock them.')}`;
    }
  }

  if (state.els.rowFilter) state.els.rowFilter.value = '';
  if (state.els.rowFilterBar) {
    state.els.rowFilterBar.classList.toggle('hidden', cols.length <= 6);
  }
  setModalError(state.els.rowErr, '');

  const fieldsEl = state.els.rowFields;
  let focusEl = null;

  if (fieldsEl) {
    fieldsEl.innerHTML = '';
    const cells = mode === 'edit' && rowObj && Array.isArray(rowObj.cells) ? rowObj.cells : [];

    cols.forEach((colInfo, idx) => {
      const cellInfo = cells[idx] || { col: colInfo.col, colLetter: colInfo.colLetter, value: '', formula: '' };
      const hasFormula = Boolean(cellInfo.formula);
      const rawVal = hasFormula ? cellInfo.formula : (cellInfo.value || '');
      const useTextarea = !hasFormula && (String(rawVal).includes('\n') || String(rawVal).length > 90);

      const group = document.createElement('div');
      group.className = 'stabs-row-field';
      if (hasFormula) group.classList.add('is-formula');
      group.dataset.col = String(colInfo.col);
      group.dataset.search = `${colInfo.colLetter} ${colInfo.label || ''} ${cellInfo.value || ''}`.toLowerCase();

      const lblRow = document.createElement('div');
      lblRow.className = 'stabs-row-field-head';

      const lbl = document.createElement('label');
      lbl.className = 'stabs-field-lbl';
      lbl.setAttribute('for', `stabs-rf-${colInfo.col}`);
      lbl.textContent = `${colInfo.colLetter} · ${colInfo.label}`;
      lblRow.appendChild(lbl);

      const rightTags = document.createElement('div');
      rightTags.className = 'stabs-row-field-tags';

      let resetBtn = null;
      if (mode === 'edit' && !hasFormula) {
        resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'stabs-field-reset hidden';
        resetBtn.textContent = tr('stabs.edResetField', 'Reset');
        rightTags.appendChild(resetBtn);
      }

      if (hasFormula) {
        const fxBadge = document.createElement('span');
        fxBadge.className = 'stabs-fx-tag';
        fxBadge.textContent = 'fx';
        rightTags.appendChild(fxBadge);
      }

      lblRow.appendChild(rightTags);
      group.appendChild(lblRow);

      const inp = document.createElement(useTextarea ? 'textarea' : 'input');
      if (useTextarea) {
        inp.rows = 2;
      } else {
        inp.type = 'text';
      }
      inp.id = `stabs-rf-${colInfo.col}`;
      inp.className = useTextarea ? 'pfexp-input stabs-row-input stabs-row-textarea' : 'pfexp-input stabs-row-input';
      inp.dataset.col = String(colInfo.col);
      inp.dataset.origVal = cellInfo.value || '';
      inp.dataset.origFormula = cellInfo.formula || '';
      inp.dataset.hasFormula = hasFormula ? '1' : '0';
      inp.value = rawVal;
      inp.disabled = hasFormula;
      group.appendChild(inp);

      let statusChips = [];
      if (!hasFormula && isStatusHeaderLabel(colInfo.label)) {
        const chipRow = document.createElement('div');
        chipRow.className = 'stabs-quick-chips';
        ['Active', 'Inactive'].forEach((statusVal) => {
          const cb = document.createElement('button');
          cb.type = 'button';
          cb.className = 'stabs-quick-chip';
          cb.dataset.statusVal = statusVal;
          cb.textContent = statusVal;
          cb.addEventListener('click', () => {
            inp.value = statusVal;
            syncFieldModifiedState(group, inp, resetBtn, statusChips);
          });
          chipRow.appendChild(cb);
          statusChips.push(cb);
        });
        group.appendChild(chipRow);
      }

      inp.addEventListener('input', () => {
        setModalError(state.els.rowErr, '');
        syncFieldModifiedState(group, inp, resetBtn, statusChips);
      });

      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          inp.value = inp.dataset.origVal || '';
          syncFieldModifiedState(group, inp, resetBtn, statusChips);
        });
      }

      if (hasFormula) {
        const unlockWrap = document.createElement('label');
        unlockWrap.className = 'stabs-unlock-fx';
        const unlockChk = document.createElement('input');
        unlockChk.type = 'checkbox';
        unlockChk.className = 'stabs-unlock-fx-chk';
        unlockChk.addEventListener('change', () => {
          inp.disabled = !unlockChk.checked;
          if (unlockChk.checked) inp.focus();
          syncFieldModifiedState(group, inp, resetBtn, statusChips);
        });
        const unlockSpan = document.createElement('span');
        unlockSpan.textContent = `${tr('stabs.unlockFx', 'Unlock & overwrite formula')} (display: ${cellInfo.value || '--'})`;
        unlockWrap.appendChild(unlockChk);
        unlockWrap.appendChild(unlockSpan);
        group.appendChild(unlockWrap);
      }

      if (statusChips.length > 0) {
        syncFieldModifiedState(group, inp, resetBtn, statusChips);
      }

      if (focusCol && Number(colInfo.col) === Number(focusCol) && !hasFormula) {
        focusEl = inp;
      }

      fieldsEl.appendChild(group);
    });
  }

  applyRowFieldFilter();
  updateRowModalSaveState();
  if (state.els.rowModal) state.els.rowModal.classList.remove('hidden');

  if (focusEl) {
    setTimeout(() => {
      try {
        focusEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
        focusEl.focus();
        if (typeof focusEl.select === 'function') focusEl.select();
      } catch (_) {}
    }, 60);
  }
}

function closeRowModal(force = false) {
  if (state.modalBusy && !force) return;
  setModalError(state.els.rowErr, '');
  if (state.els.rowModal) state.els.rowModal.classList.add('hidden');
}

async function submitRowModal() {
  const p = state.editor.preview;
  if (!p || !state.els.rowFields || state.modalBusy) return;
  const inputs = Array.from(state.els.rowFields.querySelectorAll('.stabs-row-input'));
  setModalError(state.els.rowErr, '');

  let taskId = '';
  let reqBody = null;

  if (state.rowModal.mode === 'add') {
    const values = inputs.map((inp) => inp.value);
    const hasAny = values.some((v) => String(v || '').trim() !== '');
    if (!hasAny) {
      setModalError(state.els.rowErr, tr('stabs.edAddEmpty', 'Enter at least one value before adding the row.'));
      return;
    }
    taskId = 'sheet_tabs_add_row';
    reqBody = { sheetId: p.sheetId, values, allowFormula: false };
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
      closeRowModal(true);
      showBanner('info', tr('stabs.noChanges', 'No changes to save.'));
      return;
    }
    taskId = 'sheet_tabs_update_cells';
    reqBody = { sheetId: p.sheetId, rowNum: rowObj.rowNum, updates };
  }

  state.modalBusy = true;
  if (state.els.rowSaveBtn) {
    state.els.rowSaveBtn.disabled = true;
    state.els.rowSaveBtn.textContent = tr('stabs.saving', 'Saving...');
  }
  if (state.els.rowCancel) state.els.rowCancel.disabled = true;

  try {
    const payload = await callAdminTaskApi(taskId, reqBody);
    const inner = payload && payload.result;
    if (payload && payload.ok && inner && inner.ok !== false) {
      if (inner.summary && Array.isArray(inner.summary.tabs)) {
        state.liveSummary = inner.summary;
        renderSummary();
        renderTabList();
      }
      closeRowModal(true);
      showBanner('success', String(inner.message || tr('stabs.doneMsg', 'Saved cleanly.')));
      await loadTabPreviewData();
    } else {
      setModalError(
        state.els.rowErr,
        String((inner && inner.message) || (payload && payload.message) || tr('srun.runFailed', 'Save failed.'))
      );
    }
  } catch (err) {
    setModalError(state.els.rowErr, `Network error: ${String((err && err.message) || err || '')}`);
  } finally {
    state.modalBusy = false;
    if (state.els.rowCancel) state.els.rowCancel.disabled = false;
    updateRowModalSaveState();
  }
}

/* ----- Modal 3: Confirm Delete Rows ----- */
function openDeleteModal(rowObjs) {
  const rows = Array.isArray(rowObjs) ? rowObjs.filter((r) => r && !r.isHeaderOrTitle) : [];
  if (rows.length === 0) return;
  state.modalBusy = false;
  state.deletePending = rows;
  setModalError(state.els.delErr, '');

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
  if (state.els.delConfirmBtn) {
    state.els.delConfirmBtn.disabled = false;
    state.els.delConfirmBtn.textContent = tr('stabs.delConfirm', 'Yes, Delete');
  }

  if (state.els.delModal) state.els.delModal.classList.remove('hidden');
}

function closeDeleteModal(force = false) {
  if (state.modalBusy && !force) return;
  state.deletePending = [];
  setModalError(state.els.delErr, '');
  if (state.els.delModal) state.els.delModal.classList.add('hidden');
}

async function submitDeleteRows() {
  const p = state.editor.preview;
  if (!p || state.deletePending.length === 0 || state.modalBusy) return;
  const rowNums = state.deletePending.map((r) => r.rowNum);

  state.modalBusy = true;
  setModalError(state.els.delErr, '');
  if (state.els.delConfirmBtn) {
    state.els.delConfirmBtn.disabled = true;
    state.els.delConfirmBtn.textContent = tr('stabs.deleting', 'Deleting...');
  }
  if (state.els.delCancel) state.els.delCancel.disabled = true;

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
      closeDeleteModal(true);
      showBanner('success', String(inner.message || tr('stabs.doneMsg', 'Deleted cleanly.')));
      await loadTabPreviewData();
    } else {
      setModalError(
        state.els.delErr,
        String((inner && inner.message) || (payload && payload.message) || tr('srun.runFailed', 'Delete failed.'))
      );
    }
  } catch (err) {
    setModalError(state.els.delErr, `Network error: ${String((err && err.message) || err || '')}`);
  } finally {
    state.modalBusy = false;
    if (state.els.delCancel) state.els.delCancel.disabled = false;
    if (state.els.delConfirmBtn) {
      state.els.delConfirmBtn.disabled = false;
      state.els.delConfirmBtn.textContent = tr('stabs.delConfirm', 'Yes, Delete');
    }
  }
}

async function loadLiveStats(options = {}) {
  const silent = Boolean(options && options.silent);
  if (!syncGate() || state.runningTaskId) return;
  const runnerKey = getRunnerKeyOrPrompt();
  if (!runnerKey) return;

  setBusyState('sheet_tabs_inspect');
  if (!silent) {
    showBanner('info', tr('stabs.loadingLive', 'Loading live workbook tabs...'));
  }

  try {
    const payload = await callAdminTaskApi('sheet_tabs_inspect');
    const inner = payload && payload.result;
    const innerOk = Boolean(payload && payload.ok && inner && inner.ok !== false && Array.isArray(inner.tabs));

    if (innerOk) {
      state.liveSummary = inner;
      renderSummary();
      renderTabList();
      if (state.editor.open && state.editor.sheetId != null) {
        const updatedMeta = (state.liveSummary.tabs || []).find((t) => t.sheetId === state.editor.sheetId);
        if (updatedMeta) {
          state.editor.tabMeta = updatedMeta;
          loadTabPreviewData();
        }
      }
      if (silent) {
        showBanner('', '');
      } else {
        showBanner('success', tr('stabs.doneMsg', 'Live tabs refreshed.'));
      }
    } else {
      const code = String((payload && payload.code) || (inner && inner.code) || '');
      if (code === 'INVALID_RUNNER_KEY' || code === 'UNAUTHORIZED') {
        if (state.els.keyCard) state.els.keyCard.classList.remove('hidden');
      }
      const msg = code === 'TASK_NOT_FOUND'
        ? tr('stabs.redeployHint', 'Push your updated AttendanceCode.gs and wait for sync, then tap Refresh again.')
        : String((inner && inner.message) || (payload && payload.message) || tr('srun.runFailed', 'Failed to load tabs.'));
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
  syncKeyCardVisibility();
  renderSummary();
  renderTabList();
  if (!state.loadedOnce && loadSavedKey()) {
    state.loadedOnce = true;
    loadLiveStats({ silent: true });
  }
}

export function refreshSheetTabsLanguage() {
  renderSummary();
  renderTabList();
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
    keyCard: $('stabs-key-card'),
    keyInput: $('stabs-key-input'),
    keyToggle: $('stabs-key-toggle'),
    keySaveBtn: $('stabs-key-save-btn'),
    dirSection: $('stabs-dir-section'),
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
    viewCardsBtn: $('stabs-view-cards-btn'),
    viewTableBtn: $('stabs-view-table-btn'),
    edBulkBar: $('stabs-ed-bulk-bar'),
    edBulkCount: $('stabs-ed-bulk-count'),
    edBulkClear: $('stabs-ed-bulk-clear'),
    edBulkDel: $('stabs-ed-bulk-del'),
    edLoading: $('stabs-ed-loading'),
    edEmpty: $('stabs-ed-empty'),
    edCardsWrap: $('stabs-ed-cards-wrap'),
    edTableWrap: $('stabs-ed-table-wrap'),
    edThead: $('stabs-ed-thead'),
    edTbody: $('stabs-ed-tbody'),
    edPageInfo: $('stabs-ed-page-info'),
    edPrev: $('stabs-ed-prev'),
    edNext: $('stabs-ed-next'),
    // Modals
    renameModal: $('stabs-rename-modal'),
    renameSwatch: $('stabs-rename-swatch'),
    renameCurrent: $('stabs-rename-current'),
    renameX: $('stabs-rename-x'),
    renameCancel: $('stabs-rename-cancel'),
    renameSaveBtn: $('stabs-rename-save'),
    renameInput: $('stabs-rename-input'),
    renameClear: $('stabs-rename-clear'),
    renameCounter: $('stabs-rename-counter'),
    renameChips: $('stabs-rename-chips'),
    renamePreview: $('stabs-rename-preview'),
    renameErr: $('stabs-rename-err'),
    rowModal: $('stabs-row-modal'),
    rowX: $('stabs-row-x'),
    rowCancel: $('stabs-row-cancel'),
    rowSaveBtn: $('stabs-row-save'),
    rowModalTitle: $('stabs-row-modal-title'),
    rowModalSub: $('stabs-row-modal-sub'),
    rowFilterBar: $('stabs-row-filter-bar'),
    rowFilter: $('stabs-row-filter'),
    rowChangedToggle: $('stabs-row-changed-toggle'),
    rowColCount: $('stabs-row-col-count'),
    rowFilterEmpty: $('stabs-row-filter-empty'),
    rowFields: $('stabs-row-fields'),
    rowErr: $('stabs-row-err'),
    delModal: $('stabs-delete-modal'),
    delX: $('stabs-del-x'),
    delCancel: $('stabs-del-cancel'),
    delConfirmBtn: $('stabs-del-confirm'),
    delMsg: $('stabs-del-msg'),
    delPreview: $('stabs-del-preview'),
    delErr: $('stabs-del-err')
  };

  syncKeyCardVisibility();

  if (state.els.keyToggle && state.els.keyInput) {
    state.els.keyToggle.addEventListener('click', () => {
      const hidden = state.els.keyInput.type === 'password';
      state.els.keyInput.type = hidden ? 'text' : 'password';
      state.els.keyToggle.textContent = hidden ? tr('srun.hide', 'Hide') : tr('srun.show', 'Show');
    });
  }

  const handleUnlockWithKey = () => {
    const val = String(state.els.keyInput?.value || '').trim();
    if (!val) {
      showBanner('error', tr('srun.enterKey', 'Enter your SCRIPT_RUNNER_KEY first.'));
      state.els.keyInput?.focus();
      return;
    }
    saveKeyToStorage(val);
    syncKeyCardVisibility();
    state.loadedOnce = true;
    loadLiveStats();
  };

  if (state.els.keySaveBtn) {
    state.els.keySaveBtn.addEventListener('click', handleUnlockWithKey);
  }
  if (state.els.keyInput) {
    state.els.keyInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleUnlockWithKey();
      }
    });
  }

  if (state.els.inspectBtn) {
    state.els.inspectBtn.addEventListener('click', () => {
      state.loadedOnce = true;
      loadLiveStats();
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

  // Cards / Table view switch
  const setEditorViewMode = (mode) => {
    state.editor.viewMode = mode === 'cards' ? 'cards' : 'table';
    savePreferredViewMode(state.editor.viewMode);
    if (state.editor.preview) renderEditorView();
  };
  if (state.els.viewCardsBtn) state.els.viewCardsBtn.addEventListener('click', () => setEditorViewMode('cards'));
  if (state.els.viewTableBtn) state.els.viewTableBtn.addEventListener('click', () => setEditorViewMode('table'));

  // Modals close & submit
  if (state.els.renameX) state.els.renameX.addEventListener('click', () => closeRenameModal());
  if (state.els.renameCancel) state.els.renameCancel.addEventListener('click', () => closeRenameModal());
  if (state.els.renameSaveBtn) state.els.renameSaveBtn.addEventListener('click', submitCustomRename);
  if (state.els.renameInput) {
    state.els.renameInput.addEventListener('input', updateRenameModalUI);
    state.els.renameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitCustomRename();
      }
    });
  }
  if (state.els.renameClear) {
    state.els.renameClear.addEventListener('click', () => {
      if (state.els.renameInput) {
        state.els.renameInput.value = '';
        state.els.renameInput.focus();
        updateRenameModalUI();
      }
    });
  }

  if (state.els.rowX) state.els.rowX.addEventListener('click', () => closeRowModal());
  if (state.els.rowCancel) state.els.rowCancel.addEventListener('click', () => closeRowModal());
  if (state.els.rowSaveBtn) state.els.rowSaveBtn.addEventListener('click', submitRowModal);
  if (state.els.rowFilter) {
    state.els.rowFilter.addEventListener('input', () => {
      state.rowModal.colFilter = state.els.rowFilter.value || '';
      applyRowFieldFilter();
    });
  }
  if (state.els.rowChangedToggle) {
    state.els.rowChangedToggle.addEventListener('click', () => {
      state.rowModal.changedOnly = !state.rowModal.changedOnly;
      state.els.rowChangedToggle.classList.toggle('is-active', state.rowModal.changedOnly);
      applyRowFieldFilter();
    });
  }

  if (state.els.delX) state.els.delX.addEventListener('click', () => closeDeleteModal());
  if (state.els.delCancel) state.els.delCancel.addEventListener('click', () => closeDeleteModal());
  if (state.els.delConfirmBtn) state.els.delConfirmBtn.addEventListener('click', submitDeleteRows);

  // Close modals on backdrop click or Escape key (only when not busy saving/deleting)
  [
    { el: state.els.renameModal, close: () => closeRenameModal() },
    { el: state.els.rowModal, close: () => closeRowModal() },
    { el: state.els.delModal, close: () => closeDeleteModal() }
  ].forEach(({ el, close }) => {
    if (!el) return;
    el.addEventListener('click', (e) => {
      if (e.target === el) close();
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (state.els.delModal && !state.els.delModal.classList.contains('hidden')) closeDeleteModal();
    else if (state.els.rowModal && !state.els.rowModal.classList.contains('hidden')) closeRowModal();
    else if (state.els.renameModal && !state.els.renameModal.classList.contains('hidden')) closeRenameModal();
  });

  window.addEventListener('g4s:open-sheet-tabs', () => {
    openSheetTabsView();
  });

  renderSummary();
  renderTabList();
}
