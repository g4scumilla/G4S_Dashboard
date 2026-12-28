/**
 * G4S Cumilla Branch — Branch Training & Refresher Manager
 * Integrates all resources from https://github.com/g4scumilla/Training
 * (Sanitized Roster, Training Records & Expiry Alerts, G4S Report Builder,
 *  Directory Manager, Training Pictures Gallery, and Apps Script Automation Templates).
 * Local-first storage now; ready for Google Apps Script connection later.
 */
import {
  DEFAULT_DRIVE_FOLDER_ID,
  DEFAULT_DRIVE_FOLDER_URL,
  DEFAULT_LOCAL_TABLES,
  buildTrainingAppsScriptPresets
} from './trainingData.js';

const LOCAL_DATA_KEY = 'g4s_training_workspace_v1';
const SCRIPT_CFG_KEY = 'g4s_training_apps_script_cfg_v1';
const LOGO_PRIMARY_URL = './assets/aistudio/images__1__44af763e.png';
const LOGO_FALLBACK_URL = './assets/aistudio/images__1__44af763e.png';

const REPORT_COLUMN_LABELS = {
  recordId: 'Record ID',
  date: 'Date',
  clock: 'Clock',
  guard: 'Guard Name',
  designation: 'Designation',
  client: 'Client / Site',
  trainer: 'Trainer',
  topic: 'Topic',
  durationHours: 'Hours',
  expiryDate: 'Expiry Date',
  photoUrl: 'Photo Link',
  notes: 'Remarks'
};

const ALL_EXPORT_COLUMNS = [
  'date',
  'clock',
  'guard',
  'designation',
  'client',
  'trainer',
  'topic',
  'durationHours',
  'expiryDate',
  'photoUrl',
  'notes',
  'recordId'
];

const trnState = {
  initialized: false,
  portalRef: null,
  activeTab: 'records',
  dirTab: 'guards',
  picFilter: 'all',
  search: '',
  clientFilter: '',
  topicFilter: '',
  dateFrom: '',
  dateTo: '',
  dirSearch: '',
  editingDirRowIdx: null,
  editingRecordRowIdx: null,
  previewRecordRowIdx: null,
  selectedLogGuardKeys: new Set(),
  selectedLogPhotoDataUrl: '',
  logGuardFilter: '',
  importTargetKey: 'records',
  selectedPresetId: 'sync-drive-photos',
  exportCols: new Set(['date', 'clock', 'guard', 'designation', 'client', 'trainer', 'topic']),
  reportFormat: 'pdf',
  recordsExportFormat: 'pdf',
  confirmCallback: null,
  g4s: {
    headerTitle: 'G4S Security Personnel Training',
    date: new Date().toISOString().slice(0, 10),
    client: '',
    location: '',
    footerNote: 'Prepared with G4S Cumilla Branch Training Operations.',
    trainers: [{ id: 'tr-1', name: '', designation: '', remarks: '' }],
    trainerSearch: '',
    topicSearch: '',
    selectedTopics: [],
    attendees: [],
    guardQuickSearch: ''
  },
  workspace: null,
  scriptCfg: {
    scriptUrl: '',
    spreadsheetId: '',
    driveFolderId: DEFAULT_DRIVE_FOLDER_ID
  }
};

const trnEls = {};

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showTrnBanner(message, isError = false) {
  if (!trnEls.banner || !trnEls.bannerText) return;
  trnEls.bannerText.textContent = message;
  trnEls.banner.classList.remove('hidden', 'is-error', 'is-ok');
  trnEls.banner.classList.add(isError ? 'is-error' : 'is-ok');
}

function hideTrnBanner() {
  if (trnEls.banner) trnEls.banner.classList.add('hidden');
}

function cloneDefaultWorkspace() {
  return {
    records: {
      headers: DEFAULT_LOCAL_TABLES.records.headers.slice(),
      rows: []
    },
    guards: {
      headers: DEFAULT_LOCAL_TABLES.guards.headers.slice(),
      rows: DEFAULT_LOCAL_TABLES.guards.rows.map((r) => r.slice())
    },
    clients: {
      headers: DEFAULT_LOCAL_TABLES.clients.headers.slice(),
      rows: DEFAULT_LOCAL_TABLES.clients.rows.map((r) => r.slice())
    },
    trainers: {
      headers: DEFAULT_LOCAL_TABLES.trainers.headers.slice(),
      rows: []
    },
    topics: {
      headers: DEFAULT_LOCAL_TABLES.topics.headers.slice(),
      rows: []
    },
    photos: []
  };
}

function loadWorkspace() {
  try {
    const raw = localStorage.getItem(LOCAL_DATA_KEY);
    if (!raw) {
      trnState.workspace = cloneDefaultWorkspace();
    } else {
      const parsed = JSON.parse(raw);
      const def = cloneDefaultWorkspace();
      trnState.workspace = {
        records: parsed.records?.headers?.length ? parsed.records : def.records,
        guards: parsed.guards?.headers?.length && parsed.guards?.rows?.length ? parsed.guards : def.guards,
        clients: parsed.clients?.headers?.length && parsed.clients?.rows?.length ? parsed.clients : def.clients,
        trainers: parsed.trainers?.headers?.length ? parsed.trainers : def.trainers,
        topics: parsed.topics?.headers?.length ? parsed.topics : def.topics,
        photos: Array.isArray(parsed.photos) ? parsed.photos : []
      };
    }
  } catch (_) {
    trnState.workspace = cloneDefaultWorkspace();
  }

  try {
    const rawCfg = localStorage.getItem(SCRIPT_CFG_KEY);
    if (rawCfg) {
      const parsedCfg = JSON.parse(rawCfg);
      trnState.scriptCfg = {
        scriptUrl: String(parsedCfg.scriptUrl || ''),
        spreadsheetId: String(parsedCfg.spreadsheetId || ''),
        driveFolderId: String(parsedCfg.driveFolderId || DEFAULT_DRIVE_FOLDER_ID)
      };
    }
  } catch (_) {
    // Ignore storage read errors
  }
}

function saveWorkspace() {
  try {
    localStorage.setItem(LOCAL_DATA_KEY, JSON.stringify(trnState.workspace));
  } catch (_) {
    showTrnBanner('Browser storage is full. Consider exporting or removing large photos.', true);
  }
}

function saveScriptCfg() {
  try {
    localStorage.setItem(SCRIPT_CFG_KEY, JSON.stringify(trnState.scriptCfg));
  } catch (_) {
    // Ignore
  }
}

function findColumnIndex(headers, keywords) {
  const lower = (headers || []).map((h) => String(h || '').toLowerCase().trim());
  for (const kw of keywords) {
    const exact = lower.findIndex((h) => h === kw);
    if (exact >= 0) return exact;
  }
  for (const kw of keywords) {
    const partial = lower.findIndex((h) => h.includes(kw));
    if (partial >= 0) return partial;
  }
  return -1;
}

function getNormalizedRecords() {
  const table = trnState.workspace.records;
  const headers = table.headers || [];
  const rows = table.rows || [];
  const idxId = findColumnIndex(headers, ['record id', 'id', 'ref']);
  const idxDate = findColumnIndex(headers, ['date', 'completed']);
  const idxClock = findColumnIndex(headers, ['clock', 'badge', 'emp id']);
  const idxGuard = findColumnIndex(headers, ['guard', 'officer', 'employee', 'trainee']);
  const idxDesig = findColumnIndex(headers, ['designation', 'rank', 'position', 'role']);
  const idxClient = findColumnIndex(headers, ['client', 'site', 'location', 'account']);
  const idxTrainer = findColumnIndex(headers, ['trainer', 'instructor', 'facilitator']);
  const idxTopic = findColumnIndex(headers, ['topic', 'course', 'module', 'subject']);
  const idxHours = findColumnIndex(headers, ['hours', 'duration', 'hrs']);
  const idxExpiry = findColumnIndex(headers, ['expiry', 'expires', 'renewal', 'valid until', 'due']);
  const idxPhoto = findColumnIndex(headers, ['photo', 'picture', 'image', 'drive', 'proof']);
  const idxNotes = findColumnIndex(headers, ['notes', 'remarks', 'comments', 'summary']);

  return rows.map((row, idx) => {
    const get = (col, fallback) => {
      if (col >= 0) return String(row[col] ?? '').trim();
      if (fallback !== undefined && fallback >= 0) return String(row[fallback] ?? '').trim();
      return '';
    };
    return {
      arrayIndex: idx,
      recordId: get(idxId) || `TR-${String(idx + 1).padStart(3, '0')}`,
      date: get(idxDate, 0),
      clock: get(idxClock),
      guard: get(idxGuard, 1),
      designation: get(idxDesig),
      client: get(idxClient, 2),
      trainer: get(idxTrainer, 3),
      topic: get(idxTopic, 4),
      durationHours: get(idxHours),
      expiryDate: get(idxExpiry),
      photoUrl: get(idxPhoto),
      notes: get(idxNotes),
      rawRow: row
    };
  });
}

function getGuardProfiles() {
  const table = trnState.workspace.guards;
  const headers = table.headers || [];
  const rows = table.rows || [];
  const idxClock = findColumnIndex(headers, ['clock', 'clock no', 'badge', 'emp id', 'id']);
  const idxName = findColumnIndex(headers, ['guard name', 'name', 'guard', 'officer']);
  const idxDesig = findColumnIndex(headers, ['designation', 'rank', 'role', 'position']);
  const idxClient = findColumnIndex(headers, ['client', 'site', 'location', 'post']);
  const idxZone = findColumnIndex(headers, ['zone / branch', 'zone', 'branch', 'phone', 'contact']);
  const idxStatus = findColumnIndex(headers, ['status', 'active', 'state']);

  return rows.map((row, idx) => {
    const get = (col, fb) => (col >= 0 ? String(row[col] ?? '').trim() : fb !== undefined ? String(row[fb] ?? '').trim() : '');
    return {
      arrayIndex: idx,
      clock: get(idxClock, 0),
      name: get(idxName, idxClock === 0 ? 1 : 0),
      designation: get(idxDesig) || 'Security Guard',
      client: get(idxClient),
      contact: get(idxZone),
      status: get(idxStatus) || 'Active'
    };
  });
}

function getTrainerProfiles() {
  const table = trnState.workspace.trainers;
  const headers = table.headers || [];
  const rows = table.rows || [];
  const idxName = findColumnIndex(headers, ['trainer name', 'name', 'trainer']);
  const idxDesig = findColumnIndex(headers, ['designation', 'credential', 'role', 'title']);
  const idxSpec = findColumnIndex(headers, ['specialty', 'topic', 'area']);
  const idxEmail = findColumnIndex(headers, ['email', 'phone', 'contact']);

  return rows.map((row, idx) => {
    const get = (col, fb) => (col >= 0 ? String(row[col] ?? '').trim() : fb !== undefined ? String(row[fb] ?? '').trim() : '');
    return {
      arrayIndex: idx,
      name: get(idxName, 0),
      designation: get(idxDesig, 1) || 'Trainer',
      specialty: get(idxSpec),
      contact: get(idxEmail)
    };
  });
}

function getTopicNames() {
  const table = trnState.workspace.topics;
  const idxName = findColumnIndex(table.headers, ['topic', 'name', 'title', 'course']);
  const col = idxName >= 0 ? idxName : 0;
  return (table.rows || [])
    .map((r) => String(r[col] ?? '').trim())
    .filter(Boolean);
}

function getClientNames() {
  const table = trnState.workspace.clients;
  const idxName = findColumnIndex(table.headers, ['client', 'name', 'site']);
  const col = idxName >= 0 ? idxName : 0;
  return (table.rows || [])
    .map((r) => String(r[col] ?? '').trim())
    .filter(Boolean);
}

function buildRecordRowFromFields(fields, existingRow) {
  const headers = trnState.workspace.records.headers || [];
  if (!headers.length) {
    return [
      fields.recordId || '',
      fields.date || '',
      fields.clock || '',
      fields.guard || '',
      fields.designation || '',
      fields.client || '',
      fields.trainer || '',
      fields.topic || '',
      fields.durationHours || '',
      fields.expiryDate || '',
      fields.photoUrl || '',
      fields.notes || ''
    ];
  }
  return headers.map((header, idx) => {
    const h = String(header || '').toLowerCase().trim();
    if (h.includes('id') && (h.includes('record') || h === 'id' || h.includes('ref'))) return fields.recordId || '';
    if (h.includes('clock') || h.includes('badge') || h.includes('emp id')) return fields.clock || '';
    if (h.includes('designation') || h.includes('rank') || h.includes('position') || h.includes('role')) return fields.designation || '';
    if (h.includes('expiry') || h.includes('expire') || h.includes('renewal') || h.includes('valid') || h.includes('due')) return fields.expiryDate || '';
    if (h.includes('date') || h.includes('completed')) return fields.date || '';
    if (h.includes('guard') || h.includes('officer') || h.includes('employee') || h.includes('trainee')) return fields.guard || '';
    if (h.includes('client') || h.includes('site') || h.includes('location') || h.includes('account')) return fields.client || '';
    if (h.includes('trainer') || h.includes('instructor') || h.includes('facilitator')) return fields.trainer || '';
    if (h.includes('topic') || h.includes('course') || h.includes('module') || h.includes('subject')) return fields.topic || '';
    if (h.includes('hour') || h.includes('duration')) return fields.durationHours || '';
    if (h.includes('photo') || h.includes('picture') || h.includes('image') || h.includes('drive') || h.includes('proof')) return fields.photoUrl || '';
    if (h.includes('note') || h.includes('remark') || h.includes('comment') || h.includes('summary')) return fields.notes || '';
    return existingRow?.[idx] ?? '';
  });
}

function parseCsvMatrix(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      row.push(field.replace(/\s+/g, ' ').trim());
      field = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.replace(/\s+/g, ' ').trim());
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\s+/g, ' ').trim());
    rows.push(row);
  }
  return rows;
}

function parsePastedSheetText(rawText) {
  if (!String(rawText || '').trim()) return [];
  const usesTabs = rawText.includes('\t');
  const parsedRows = usesTabs
    ? rawText.split(/\r?\n/).map((line) => line.split('\t').map((c) => c.replace(/\s+/g, ' ').trim()))
    : parseCsvMatrix(rawText);
  return parsedRows.filter((cells) => {
    if (!cells.some((c) => c.length > 0)) return false;
    return !cells.some((c) => c.toLowerCase() === 'grand total');
  });
}

function syncDatalists() {
  if (trnEls.clientsDatalist) {
    const frag = document.createDocumentFragment();
    getClientNames().forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      frag.appendChild(opt);
    });
    trnEls.clientsDatalist.replaceChildren(frag);
  }
  if (trnEls.trainersDatalist) {
    const frag = document.createDocumentFragment();
    getTrainerProfiles().forEach((t) => {
      if (!t.name) return;
      const opt = document.createElement('option');
      opt.value = t.name;
      frag.appendChild(opt);
    });
    trnEls.trainersDatalist.replaceChildren(frag);
  }
  if (trnEls.topicsDatalist) {
    const frag = document.createDocumentFragment();
    getTopicNames().forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      frag.appendChild(opt);
    });
    trnEls.topicsDatalist.replaceChildren(frag);
  }
}

function switchTab(tabId) {
  trnState.activeTab = tabId;
  document.querySelectorAll('[data-trn-tab]').forEach((btn) => {
    const active = btn.getAttribute('data-trn-tab') === tabId;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  ['records', 'report', 'directory', 'pictures', 'scripts'].forEach((id) => {
    const panel = $(`trn-panel-${id}`);
    if (panel) panel.classList.toggle('hidden', id !== tabId);
  });

  if (tabId === 'records') renderRecordsView();
  if (tabId === 'report') renderG4SReportBuilder();
  if (tabId === 'directory') renderDirectoryView();
  if (tabId === 'pictures') renderPicturesView();
  if (tabId === 'scripts') renderAppsScriptView();
}

function getFilteredRecords() {
  const all = getNormalizedRecords();
  const q = trnState.search.toLowerCase().trim();
  return all.filter((r) => {
    if (trnState.clientFilter && r.client !== trnState.clientFilter) return false;
    if (trnState.topicFilter && r.topic !== trnState.topicFilter) return false;
    if (trnState.dateFrom && r.date && r.date < trnState.dateFrom) return false;
    if (trnState.dateTo && r.date && r.date > trnState.dateTo) return false;
    if (q) {
      const haystack = `${r.recordId} ${r.date} ${r.clock} ${r.guard} ${r.designation} ${r.client} ${r.trainer} ${r.topic} ${r.notes}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

function renderRecordsView() {
  const all = getNormalizedRecords();
  const guards = getGuardProfiles();
  const uniqueTrainedGuards = new Set(all.map((r) => r.clock || r.guard).filter(Boolean)).size;
  const uniqueClients = new Set(all.map((r) => r.client).filter(Boolean)).size;

  if (trnEls.kpiTotal) trnEls.kpiTotal.textContent = String(all.length);
  if (trnEls.kpiGuards) trnEls.kpiGuards.textContent = String(uniqueTrainedGuards);
  if (trnEls.kpiClients) trnEls.kpiClients.textContent = String(uniqueClients);
  if (trnEls.kpiRoster) trnEls.kpiRoster.textContent = String(guards.length);

  // Sync filter dropdowns
  const uniqueClientOptions = Array.from(new Set(all.map((r) => r.client).filter(Boolean))).sort();
  const uniqueTopicOptions = Array.from(new Set(all.map((r) => r.topic).filter(Boolean))).sort();

  if (trnEls.recClientFilter) {
    const prev = trnState.clientFilter;
    trnEls.recClientFilter.replaceChildren();
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = 'All Clients';
    trnEls.recClientFilter.appendChild(defOpt);
    uniqueClientOptions.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c;
      trnEls.recClientFilter.appendChild(opt);
    });
    trnEls.recClientFilter.value = uniqueClientOptions.includes(prev) ? prev : '';
  }

  if (trnEls.recTopicFilter) {
    const prev = trnState.topicFilter;
    trnEls.recTopicFilter.replaceChildren();
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = 'All Topics';
    trnEls.recTopicFilter.appendChild(defOpt);
    uniqueTopicOptions.forEach((tName) => {
      const opt = document.createElement('option');
      opt.value = tName;
      opt.textContent = tName;
      trnEls.recTopicFilter.appendChild(opt);
    });
    trnEls.recTopicFilter.value = uniqueTopicOptions.includes(prev) ? prev : '';
  }

  const filtered = getFilteredRecords().slice().reverse();
  if (trnEls.recCountLabel) {
    trnEls.recCountLabel.textContent = `Showing ${filtered.length} of ${all.length} record(s)`;
  }

  if (!trnEls.recTbody) return;
  trnEls.recTbody.replaceChildren();

  if (trnEls.recEmpty) {
    trnEls.recEmpty.classList.toggle('hidden', filtered.length > 0);
  }

  filtered.forEach((rec) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="trn-mono">${escapeHtml(rec.date || '--')}</td>
      <td class="trn-mono">${escapeHtml(rec.clock || '--')}</td>
      <td>
        <div class="trn-cell-strong">${escapeHtml(rec.guard || '--')}</div>
        <div class="trn-cell-sub">${escapeHtml(rec.designation || '')}</div>
      </td>
      <td>${escapeHtml(rec.client || '--')}</td>
      <td>
        <div class="trn-cell-strong">${escapeHtml(rec.topic || '--')}</div>
        <div class="trn-cell-sub">${escapeHtml(rec.trainer ? `Trainer: ${rec.trainer}` : '')}</div>
      </td>
      <td class="trn-mono">${escapeHtml(rec.durationHours ? `${rec.durationHours}h` : '--')}</td>
      <td class="trn-mono">${escapeHtml(rec.expiryDate || '--')}</td>
      <td class="trn-actions-cell">
        <button type="button" class="trn-icon-btn" data-trn-view="${rec.arrayIndex}" title="Inspect record">View</button>
        <button type="button" class="trn-icon-btn" data-trn-edit="${rec.arrayIndex}" title="Edit record">Edit</button>
        <button type="button" class="trn-icon-btn is-danger" data-trn-del="${rec.arrayIndex}" title="Delete record">Del</button>
      </td>
    `;
    trnEls.recTbody.appendChild(tr);
  });
}

function renderG4SReportBuilder() {
  const g = trnState.g4s;
  const trainers = getTrainerProfiles();
  const topics = getTopicNames();
  const guards = getGuardProfiles();

  if (trnEls.g4sTitle && trnEls.g4sTitle.value !== g.headerTitle) trnEls.g4sTitle.value = g.headerTitle;
  if (trnEls.g4sDate && trnEls.g4sDate.value !== g.date) trnEls.g4sDate.value = g.date;
  if (trnEls.g4sClient && trnEls.g4sClient.value !== g.client) trnEls.g4sClient.value = g.client;
  if (trnEls.g4sLocation && trnEls.g4sLocation.value !== g.location) trnEls.g4sLocation.value = g.location;
  if (trnEls.g4sFooter && trnEls.g4sFooter.value !== g.footerNote) trnEls.g4sFooter.value = g.footerNote;

  // Trainer directory quick pick
  if (trnEls.g4sTrainerPickList) {
    const q = g.trainerSearch.toLowerCase().trim();
    const list = trainers.filter((tr) => `${tr.name} ${tr.designation} ${tr.specialty}`.toLowerCase().includes(q));
    trnEls.g4sTrainerPickList.replaceChildren();
    if (!list.length) {
      const span = document.createElement('span');
      span.className = 'trn-muted-note';
      span.textContent = trainers.length ? 'No matching trainers.' : 'Add trainers in Directory tab or fill rows below.';
      trnEls.g4sTrainerPickList.appendChild(span);
    } else {
      list.slice(0, 12).forEach((tr) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'trn-pick-btn';
        btn.textContent = `+ ${tr.name}${tr.designation ? ` (${tr.designation})` : ''}`;
        btn.addEventListener('click', () => {
          const emptyIdx = g.trainers.findIndex((row) => !row.name.trim());
          if (emptyIdx >= 0) {
            g.trainers[emptyIdx].name = tr.name;
            g.trainers[emptyIdx].designation = tr.designation || 'Trainer';
          } else {
            g.trainers.push({
              id: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: tr.name,
              designation: tr.designation || 'Trainer',
              remarks: ''
            });
          }
          renderG4SReportBuilder();
        });
        trnEls.g4sTrainerPickList.appendChild(btn);
      });
    }
  }

  // Trainers table rows
  if (trnEls.g4sTrainersTbody) {
    trnEls.g4sTrainersTbody.replaceChildren();
    g.trainers.forEach((tr, idx) => {
      const rowEl = document.createElement('tr');
      rowEl.innerHTML = `
        <td class="trn-mono">${idx + 1}</td>
        <td><input type="text" class="trn-table-input" data-tr-field="name" data-tr-idx="${idx}" value="${escapeHtml(tr.name)}" placeholder="Trainer Name" /></td>
        <td><input type="text" class="trn-table-input" data-tr-field="designation" data-tr-idx="${idx}" value="${escapeHtml(tr.designation)}" placeholder="Designation" /></td>
        <td><input type="text" class="trn-table-input" data-tr-field="remarks" data-tr-idx="${idx}" value="${escapeHtml(tr.remarks)}" placeholder="Remarks" /></td>
        <td><button type="button" class="trn-icon-btn is-danger" data-tr-remove="${idx}" aria-label="Remove trainer">×</button></td>
      `;
      trnEls.g4sTrainersTbody.appendChild(rowEl);
    });
  }

  // Topics checklist
  if (trnEls.g4sTopicList) {
    const q = g.topicSearch.toLowerCase().trim();
    const combined = Array.from(new Set([...topics, ...g.selectedTopics]));
    const filtered = combined.filter((tp) => !q || tp.toLowerCase().includes(q));
    trnEls.g4sTopicList.replaceChildren();
    if (!filtered.length) {
      const span = document.createElement('span');
      span.className = 'trn-muted-note';
      span.textContent = 'No topics yet. Add a custom topic below or add topics in Directory.';
      trnEls.g4sTopicList.appendChild(span);
    } else {
      filtered.forEach((tp) => {
        const label = document.createElement('label');
        label.className = 'trn-check-item';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = g.selectedTopics.includes(tp);
        cb.addEventListener('change', () => {
          if (cb.checked) {
            if (!g.selectedTopics.includes(tp)) g.selectedTopics.push(tp);
          } else {
            g.selectedTopics = g.selectedTopics.filter((x) => x !== tp);
          }
          renderG4SPreviewSheet();
          if (trnEls.g4sSelectedTopicsSummary) {
            trnEls.g4sSelectedTopicsSummary.textContent = `${g.selectedTopics.length} topic(s) selected`;
          }
        });
        const textSpan = document.createElement('span');
        textSpan.textContent = tp;
        label.append(cb, textSpan);
        trnEls.g4sTopicList.appendChild(label);
      });
    }
  }
  if (trnEls.g4sSelectedTopicsSummary) {
    trnEls.g4sSelectedTopicsSummary.textContent = `${g.selectedTopics.length} topic(s) selected`;
  }

  // Guard quick pick list from sanitized Cumilla roster
  if (trnEls.g4sGuardPickList) {
    const q = g.guardQuickSearch.toLowerCase().trim();
    const matches = (q
      ? guards.filter((gp) => `${gp.clock} ${gp.name} ${gp.designation} ${gp.client}`.toLowerCase().includes(q))
      : guards
    ).slice(0, 12);
    trnEls.g4sGuardPickList.replaceChildren();
    matches.forEach((gp) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'trn-pick-btn';
      btn.textContent = `+ ${gp.clock ? `${gp.clock} · ` : ''}${gp.name}`;
      btn.addEventListener('click', () => {
        addAttendeeByProfile(gp);
        renderG4SReportBuilder();
      });
      trnEls.g4sGuardPickList.appendChild(btn);
    });
  }

  // Attendees table
  if (trnEls.g4sAttendeesTbody) {
    trnEls.g4sAttendeesTbody.replaceChildren();
    g.attendees.forEach((att, idx) => {
      const rowEl = document.createElement('tr');
      rowEl.innerHTML = `
        <td class="trn-mono">${idx + 1}</td>
        <td><input type="text" inputmode="numeric" pattern="[0-9]*" class="trn-table-input trn-mono" data-att-field="clock" data-att-idx="${idx}" value="${escapeHtml(att.clock)}" placeholder="Clock#" /></td>
        <td><input type="text" class="trn-table-input" data-att-field="name" data-att-idx="${idx}" value="${escapeHtml(att.name)}" placeholder="Guard Name" /></td>
        <td><input type="text" class="trn-table-input" data-att-field="designation" data-att-idx="${idx}" value="${escapeHtml(att.designation)}" placeholder="Designation" /></td>
        <td><input type="text" class="trn-table-input" data-att-field="remarks" data-att-idx="${idx}" value="${escapeHtml(att.remarks)}" placeholder="Remarks" /></td>
        <td><button type="button" class="trn-icon-btn is-danger" data-att-remove="${idx}" aria-label="Remove attendee">×</button></td>
      `;
      trnEls.g4sAttendeesTbody.appendChild(rowEl);
    });
  }
  if (trnEls.g4sAttendeesCount) {
    trnEls.g4sAttendeesCount.textContent = `${g.attendees.length} attendee(s)`;
  }

  renderG4SPreviewSheet();
}

function addAttendeeByProfile(gp) {
  const g = trnState.g4s;
  const dup = g.attendees.some(
    (a) => (gp.clock && a.clock === gp.clock) || (!gp.clock && a.name.toLowerCase() === gp.name.toLowerCase())
  );
  if (dup) return false;
  g.attendees.push({
    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    clock: gp.clock || '',
    name: gp.name || '',
    designation: gp.designation || 'Security Guard',
    remarks: ''
  });
  return true;
}

function handleLookupClocks() {
  const raw = (trnEls.g4sClockInput?.value || '').trim();
  if (!raw) return;
  const tokens = raw
    .split(/[\s,;|\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!tokens.length) return;

  const guards = getGuardProfiles();
  const byClock = new Map();
  guards.forEach((gp) => {
    if (gp.clock) byClock.set(gp.clock.toLowerCase(), gp);
  });

  let added = 0;
  let unmatched = 0;
  tokens.forEach((tok) => {
    const match = byClock.get(tok.toLowerCase());
    if (match) {
      if (addAttendeeByProfile(match)) added++;
    } else {
      const exists = trnState.g4s.attendees.some((a) => a.clock.toLowerCase() === tok.toLowerCase());
      if (!exists) {
        trnState.g4s.attendees.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          clock: tok,
          name: '',
          designation: 'Security Guard',
          remarks: ''
        });
        added++;
        unmatched++;
      }
    }
  });

  if (trnEls.g4sClockInput) trnEls.g4sClockInput.value = '';
  renderG4SReportBuilder();
  if (unmatched > 0) {
    showTrnBanner(`Added ${added} attendee(s). ${unmatched} Clock number(s) were not in the roster — please enter their names.`);
  } else {
    showTrnBanner(`Added ${added} attendee(s) from the Cumilla Branch roster.`);
  }
}

function renderG4SPreviewSheet() {
  if (!trnEls.g4sPrintSheet) return;
  const g = trnState.g4s;
  const validTrainers = g.trainers.filter((t) => t.name.trim() || t.designation.trim() || t.remarks.trim());
  const trainersRows = (validTrainers.length ? validTrainers : [{ name: '--', designation: '--', remarks: '--' }])
    .map(
      (tr, idx) => `
        <tr>
          <td class="trn-a4-mono">${idx + 1}</td>
          <td>${escapeHtml(tr.name || '--')}</td>
          <td>${escapeHtml(tr.designation || '--')}</td>
          <td>${escapeHtml(tr.remarks || '--')}</td>
        </tr>
      `
    )
    .join('');

  const topicsHtml = g.selectedTopics.length
    ? `<ol class="trn-a4-topic-ol">${g.selectedTopics.map((tp) => `<li>${escapeHtml(tp)}</li>`).join('')}</ol>`
    : '<p class="trn-a4-empty-note">-- No topics selected --</p>';

  const attendeesRows = (g.attendees.length ? g.attendees : [{ clock: '--', name: '--', designation: '--', remarks: '--' }])
    .map(
      (att, idx) => `
        <tr>
          <td class="trn-a4-mono">${idx + 1}</td>
          <td class="trn-a4-mono">${escapeHtml(att.clock || '--')}</td>
          <td>${escapeHtml(att.name || '--')}</td>
          <td>${escapeHtml(att.designation || '--')}</td>
          <td>${escapeHtml(att.remarks || '--')}</td>
        </tr>
      `
    )
    .join('');

  const metaParts = [
    g.date ? `Date: ${g.date}` : '',
    g.client ? `Client / Site: ${g.client}` : '',
    g.location ? `Location: ${g.location}` : ''
  ].filter(Boolean);

  trnEls.g4sPrintSheet.innerHTML = `
    <div class="trn-a4-head">
      <div class="trn-a4-head-copy">
        <p class="trn-a4-org">G4S Secure Solutions · Cumilla Branch</p>
        <h3 class="trn-a4-title">${escapeHtml(g.headerTitle || 'G4S Security Personnel Training')}</h3>
        <p class="trn-a4-meta">${escapeHtml(metaParts.join('  |  ') || 'Session Details')}</p>
      </div>
      <div class="trn-a4-logo-box">
        <img src="${LOGO_PRIMARY_URL}" alt="G4S Logo" class="trn-a4-logo" referrerpolicy="no-referrer" onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='${LOGO_FALLBACK_URL}';}" />
      </div>
    </div>

    <div class="trn-a4-section">
      <h4 class="trn-a4-sec-title">Trainers</h4>
      <table class="trn-a4-table">
        <thead>
          <tr><th style="width:36px;">SL</th><th>Trainer Name</th><th>Designation / Credential</th><th>Remarks</th></tr>
        </thead>
        <tbody>${trainersRows}</tbody>
      </table>
    </div>

    <div class="trn-a4-section">
      <h4 class="trn-a4-sec-title">Training Topics</h4>
      ${topicsHtml}
    </div>

    <div class="trn-a4-section">
      <h4 class="trn-a4-sec-title">Attendees List (${g.attendees.length})</h4>
      <table class="trn-a4-table">
        <thead>
          <tr><th style="width:36px;">SL</th><th style="width:74px;">Clock</th><th>Name</th><th>Designation</th><th>Remarks</th></tr>
        </thead>
        <tbody>${attendeesRows}</tbody>
      </table>
    </div>

    ${g.footerNote ? `<p class="trn-a4-foot">${escapeHtml(g.footerNote)}</p>` : ''}
  `;
}

function handleSaveG4SReportAttendeesToRecords() {
  const g = trnState.g4s;
  const validAttendees = g.attendees.filter((a) => a.clock.trim() || a.name.trim());
  if (!validAttendees.length) {
    showTrnBanner('Add at least one attendee before saving to Training Records.', true);
    return;
  }
  const primaryTrainer = g.trainers.map((t) => t.name.trim()).filter(Boolean).join(', ');
  const combinedTopics = g.selectedTopics.join(', ') || 'Security Training';

  openConfirmModal({
    title: 'Save Attendees to Training Records?',
    description: `This will create ${validAttendees.length} Training Record(s) locally in your browser.`,
    details: [
      `Date: ${g.date || '--'}`,
      `Client / Site: ${g.client || '--'}`,
      `Trainer(s): ${primaryTrainer || '--'}`,
      `Topic(s): ${combinedTopics}`
    ],
    confirmLabel: `Save ${validAttendees.length} Record(s)`,
    onConfirm: () => {
      const stamp = Date.now().toString().slice(-6);
      const newRows = validAttendees.map((att, idx) =>
        buildRecordRowFromFields({
          recordId: `TR-${stamp}-${idx + 1}`,
          date: g.date || new Date().toISOString().slice(0, 10),
          clock: att.clock.trim(),
          guard: att.name.trim() || att.clock.trim(),
          designation: att.designation.trim() || 'Security Guard',
          client: g.client.trim(),
          trainer: primaryTrainer,
          topic: combinedTopics,
          durationHours: '2',
          expiryDate: '',
          photoUrl: '',
          notes: att.remarks.trim() || (g.location ? `Location: ${g.location}` : '')
        })
      );
      trnState.workspace.records.rows.push(...newRows);
      saveWorkspace();
      renderRecordsView();
      window.g4sRecordMasterlog?.({
        category: 'training',
        module: 'Branch Training',
        action: 'Save Training Session Attendees',
        status: 'success',
        target: `${g.client || 'Branch'} · ${combinedTopics}`,
        details: `Logged ${newRows.length} guard training record(s) from G4S Training Report (${g.date || '--'}, Trainer: ${primaryTrainer || '--'}).`,
        meta: { client: g.client || '', count: String(newRows.length) }
      });
      showTrnBanner(`Saved ${newRows.length} attendee record(s) to Training Records.`);
    }
  });
}

let trnLogoDataUrlPromise = null;
const trnPhotoDataUrlCache = new Map();

function extractTrainingDriveFileId(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url || url.startsWith('data:image/')) return '';
  const match =
    url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    url.match(/[?&]id=([a-zA-Z0-9_-]+)/) ||
    url.match(/\/d\/([a-zA-Z0-9_-]+)/);
  return match && match[1] ? match[1] : '';
}

async function fetchImageAsDataUrl(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (ct && !ct.startsWith('image/')) return null;
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => {
        const val = typeof r.result === 'string' ? r.result : '';
        resolve(val.startsWith('data:image/') ? val : null);
      };
      r.onerror = () => resolve(null);
      r.readAsDataURL(blob);
    });
  } catch (_) {
    return null;
  }
}

async function loadTrainingLogoDataUrl() {
  if (!trnLogoDataUrlPromise) {
    trnLogoDataUrlPromise = (async () => {
      return (await fetchImageAsDataUrl(LOGO_PRIMARY_URL)) || (await fetchImageAsDataUrl(LOGO_FALLBACK_URL)) || '';
    })();
  }
  const res = await trnLogoDataUrlPromise;
  if (!res) trnLogoDataUrlPromise = null;
  return res;
}

async function resolveTrainingPhotoDataUrl(rawUrl, size = 240) {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl) return '';
  if (cleanUrl.startsWith('data:image/')) return cleanUrl;
  const fileId = extractTrainingDriveFileId(cleanUrl);
  const key = fileId ? `drive:${fileId}:w${size}` : `url:${cleanUrl}`;
  if (trnPhotoDataUrlCache.has(key)) return trnPhotoDataUrlCache.get(key);

  const fetchUrl = fileId
    ? `/api/drive-image?id=${encodeURIComponent(fileId)}&sz=${size}`
    : cleanUrl;
  const dataUrl = await fetchImageAsDataUrl(fetchUrl);
  if (dataUrl) {
    trnPhotoDataUrlCache.set(key, dataUrl);
    return dataUrl;
  }
  return '';
}

function getTrainingImgRenderSrc(rawUrl, size = 240) {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl) return '';
  if (cleanUrl.startsWith('data:image/')) return cleanUrl;
  const fileId = extractTrainingDriveFileId(cleanUrl);
  return fileId ? `https://drive.google.com/thumbnail?id=${fileId}&sz=w${size}` : cleanUrl;
}

function waitForTrainingImgReady(img, timeoutMs = 2500) {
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

async function prepareTrainingElementImages(rootEl) {
  if (!rootEl) return;
  const logoDataUrl = await loadTrainingLogoDataUrl();
  const imgs = Array.from(rootEl.querySelectorAll('img'));
  await Promise.all(
    imgs.map(async (img) => {
      img.loading = 'eager';
      img.decoding = 'sync';
      if (img.classList.contains('trn-a4-logo')) {
        if (logoDataUrl && img.src !== logoDataUrl) {
          img.src = logoDataUrl;
        } else if (!img.getAttribute('src')) {
          img.src = LOGO_PRIMARY_URL;
        }
        await waitForTrainingImgReady(img, 2000);
        return;
      }

      const rawUrl = img.dataset.rawUrl || img.getAttribute('src') || '';
      const resolved = await resolveTrainingPhotoDataUrl(rawUrl, 240);
      if (resolved) {
        img.src = resolved;
      }
      await waitForTrainingImgReady(img, 2500);
      if (!img.complete || img.naturalWidth === 0) {
        const fallbackSpan = document.createElement('span');
        fallbackSpan.textContent = 'Photo';
        img.replaceWith(fallbackSpan);
      }
    })
  );
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

async function deliverTrainingFile({ mode = 'download', blob, pdf, fileName, mimeType, title }) {
  const pdfProg = window.G4SPdfProgress;
  if (pdfProg && typeof pdfProg.deliverFile === 'function') {
    await pdfProg.deliverFile({
      mode,
      blob,
      pdf,
      fileName,
      mimeType,
      title: title || fileName,
      text: title || fileName
    });
    return;
  }
  if (mode === 'share' && window.AndroidBlobBridge && typeof window.AndroidBlobBridge.saveBase64File === 'function') {
    const dataUrl = await blobToDataUrl(blob);
    window.AndroidBlobBridge.saveBase64File(dataUrl, fileName, mimeType);
    return;
  }
  if (window.AndroidBlobBridge && typeof window.AndroidBlobBridge.downloadBase64File === 'function') {
    const dataUrl = await blobToDataUrl(blob);
    window.AndroidBlobBridge.downloadBase64File(dataUrl, fileName, mimeType);
    return;
  }
  downloadBlob(blob, fileName);
}

async function exportElementToPdf(element, filename, { mode = 'download', title = 'Training Report A4 PDF' } = {}) {
  if (typeof window.html2canvas !== 'function' || !window.jspdf || !window.jspdf.jsPDF) {
    throw new Error('PDF library is still loading. Please try Print Report or try again shortly.');
  }

  const pdfProg = window.G4SPdfProgress;
  const pdfTask = pdfProg && typeof pdfProg.start === 'function'
    ? pdfProg.start({ title: 'Training Report A4 PDF', detail: 'Preparing A4 layout...', initialPct: 16 })
    : null;

  const stage = document.createElement('div');
  stage.className = 'trn-pdf-stage';
  const clone = element.cloneNode(true);
  clone.removeAttribute('id');
  stage.appendChild(clone);
  document.body.appendChild(stage);

  try {
    if (pdfTask) pdfTask.throwIfCancelled();

    const fontRace = document.fonts && document.fonts.ready
      ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 150))])
      : Promise.resolve();
    await Promise.all([prepareTrainingElementImages(stage), fontRace]);
    await new Promise((r) => requestAnimationFrame(r));
    if (pdfTask) {
      pdfTask.throwIfCancelled();
      pdfTask.update(40, 'Rendering A4 sheet...');
    }

    const canvas = await window.html2canvas(stage, {
      scale: 1.65,
      useCORS: true,
      imageTimeout: 3000,
      backgroundColor: '#ffffff',
      logging: false,
      removeContainer: true,
      width: stage.offsetWidth,
      height: stage.offsetHeight,
      windowWidth: stage.offsetWidth,
      ignoreElements: (el) => el && el.parentElement === document.body && el !== stage
    });
    if (pdfTask) {
      pdfTask.throwIfCancelled();
      pdfTask.update(84, 'Creating A4 PDF...');
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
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
    doc.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', x, margin, renderW, renderH, undefined, 'FAST');

    const pdfBlob = doc.output('blob');
    if (pdfTask) pdfTask.finish('PDF Ready!');
    await deliverTrainingFile({
      mode,
      blob: pdfBlob,
      pdf: doc,
      fileName: filename,
      mimeType: 'application/pdf',
      title
    });
  } finally {
    if (pdfTask && !pdfTask.isCancelled()) pdfTask.finish();
    stage.remove();
  }
}

async function exportG4SWordDoc(mode = 'download') {
  const g = trnState.g4s;
  const logoDataUrl = await loadTrainingLogoDataUrl();
  const metaLine = [
    g.date ? `Date: ${escapeHtml(g.date)}` : '',
    g.client ? `Client / Site: ${escapeHtml(g.client)}` : '',
    g.location ? `Location: ${escapeHtml(g.location)}` : ''
  ]
    .filter(Boolean)
    .join(' &nbsp;|&nbsp; ');

  const validTrainers = g.trainers.filter((t) => t.name.trim() || t.designation.trim() || t.remarks.trim());
  const trainersHtml = (validTrainers.length ? validTrainers : [{ name: '--', designation: '--', remarks: '--' }])
    .map(
      (tr, idx) => `
        <tr>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;width:36px;">${idx + 1}</td>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(tr.name || '--')}</td>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(tr.designation || '--')}</td>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(tr.remarks || '--')}</td>
        </tr>
      `
    )
    .join('');

  const topicsHtml = g.selectedTopics.length
    ? `<ol style="margin:6px 0 14px 20px;padding:0;font-size:11pt;">${g.selectedTopics.map((tp) => `<li style="margin-bottom:3px;">${escapeHtml(tp)}</li>`).join('')}</ol>`
    : '<p style="font-size:10.5pt;color:#64748b;">-- No topics selected --</p>';

  const attendeesHtml = (g.attendees.length ? g.attendees : [{ clock: '--', name: '--', designation: '--', remarks: '--' }])
    .map(
      (att, idx) => `
        <tr>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;width:36px;">${idx + 1}</td>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(att.clock || '--')}</td>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(att.name || '--')}</td>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(att.designation || '--')}</td>
          <td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(att.remarks || '--')}</td>
        </tr>
      `
    )
    .join('');

  const html = `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${escapeHtml(g.headerTitle)}</title></head><body style="font-family:Calibri,Arial,sans-serif;color:#0f172a;margin:28px;">
    <table style="width:100%;border-collapse:collapse;border-bottom:2px solid #065f46;margin-bottom:16px;">
      <tr>
        <td style="vertical-align:top;padding-bottom:10px;">
          <div style="font-size:10pt;font-weight:bold;color:#047857;">G4S Secure Solutions · Cumilla Branch</div>
          <div style="font-size:18pt;font-weight:bold;color:#0f172a;margin-top:2px;">${escapeHtml(g.headerTitle || 'G4S Security Personnel Training')}</div>
          <div style="font-size:10pt;color:#475569;margin-top:4px;">${metaLine}</div>
        </td>
        <td style="text-align:right;vertical-align:top;padding-bottom:10px;width:120px;">
          ${logoDataUrl ? `<img src="${logoDataUrl}" width="96" height="72" alt="G4S Logo" />` : '<strong style="font-size:14pt;">G4S</strong>'}
        </td>
      </tr>
    </table>
    <h4 style="margin:14px 0 6px;">Trainers</h4>
    <table style="width:100%;border-collapse:collapse;font-size:10pt;">
      <thead><tr style="background:#f1f5f9;"><th style="border:1px solid #cbd5e1;padding:6px 8px;">SL</th><th style="border:1px solid #cbd5e1;padding:6px 8px;">Trainer Name</th><th style="border:1px solid #cbd5e1;padding:6px 8px;">Designation</th><th style="border:1px solid #cbd5e1;padding:6px 8px;">Remarks</th></tr></thead>
      <tbody>${trainersHtml}</tbody>
    </table>
    <h4 style="margin:14px 0 6px;">Training Topics</h4>
    ${topicsHtml}
    <h4 style="margin:14px 0 6px;">Attendees List</h4>
    <table style="width:100%;border-collapse:collapse;font-size:10pt;">
      <thead><tr style="background:#f1f5f9;"><th style="border:1px solid #cbd5e1;padding:6px 8px;">SL</th><th style="border:1px solid #cbd5e1;padding:6px 8px;">Clock</th><th style="border:1px solid #cbd5e1;padding:6px 8px;">Name</th><th style="border:1px solid #cbd5e1;padding:6px 8px;">Designation</th><th style="border:1px solid #cbd5e1;padding:6px 8px;">Remarks</th></tr></thead>
      <tbody>${attendeesHtml}</tbody>
    </table>
    ${g.footerNote ? `<p style="margin-top:18px;font-size:9pt;color:#64748b;">${escapeHtml(g.footerNote)}</p>` : ''}
  </body></html>`;

  const filename = `g4s-training-${g.date || 'report'}.doc`;
  const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
  await deliverTrainingFile({
    mode,
    blob,
    fileName: filename,
    mimeType: 'application/msword',
    title: g.headerTitle || 'G4S Security Personnel Training'
  });
  window.g4sRecordMasterlog?.({
    category: 'training',
    module: 'Branch Training Report',
    action: mode === 'share' ? 'Share Training Word (.doc)' : 'Export Training Word (.doc)',
    status: 'success',
    target: filename,
    details: `${mode === 'share' ? 'Shared' : 'Exported'} G4S Training Report Word doc (${g.client || 'Branch'}, ${g.attendees.length} attendees).`,
    meta: { client: g.client || '', count: String(g.attendees.length), method: 'doc' }
  });
}

async function handlePrintG4SReport() {
  renderG4SPreviewSheet();
  if (trnEls.g4sPrintBtn) trnEls.g4sPrintBtn.disabled = true;
  try {
    await prepareTrainingElementImages(trnEls.g4sPrintSheet);
  } finally {
    if (trnEls.g4sPrintBtn) trnEls.g4sPrintBtn.disabled = false;
  }
  window.g4sRecordMasterlog?.({
    category: 'training',
    module: 'Branch Training Report',
    action: 'Print G4S Training Report',
    status: 'info',
    target: trnState.g4s.client || trnState.g4s.date || 'Training Report',
    details: `Printed G4S Training Report (${trnState.g4s.attendees.length} attendees).`,
    meta: { client: trnState.g4s.client || '', count: String(trnState.g4s.attendees.length), method: 'print' }
  });
  document.body.classList.add('print-training-report');
  const cleanup = () => document.body.classList.remove('print-training-report');
  window.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(cleanup, 12000);
  if (window.AndroidAppBridge && typeof window.AndroidAppBridge.printPage === 'function') {
    window.AndroidAppBridge.printPage(`G4S_Training_${trnState.g4s.date || 'Report'}`);
  } else {
    window.print();
  }
}

function openMailtoDraft({ to, cc, subject, body }) {
  const safeTo = String(to || '')
    .split(',')
    .map((s) => encodeURIComponent(s.trim()))
    .filter(Boolean)
    .join(',');
  const query = new URLSearchParams();
  if (cc) query.set('cc', cc);
  if (subject) query.set('subject', subject);
  if (body) query.set('body', body);
  const href = `mailto:${safeTo}?${query.toString().replace(/\+/g, '%20')}`;
  const a = document.createElement('a');
  a.href = href;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function renderDirectoryView() {
  const tabKey = trnState.dirTab;
  document.querySelectorAll('[data-trn-dir-tab]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-trn-dir-tab') === tabKey);
  });

  const table = trnState.workspace[tabKey];
  const headers = table.headers || [];
  const allRows = table.rows || [];
  const q = trnState.dirSearch.toLowerCase().trim();
  const indexedRows = allRows
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) => !q || row.join(' ').toLowerCase().includes(q));

  if (trnEls.dirCountLabel) {
    trnEls.dirCountLabel.textContent = `Showing ${indexedRows.length} of ${allRows.length} entries`;
  }
  if (trnEls.dirResetBtn) {
    trnEls.dirResetBtn.classList.toggle('hidden', tabKey !== 'guards' && tabKey !== 'clients');
  }

  if (trnEls.dirThead) {
    const headRow = document.createElement('tr');
    headers.forEach((h) => {
      const th = document.createElement('th');
      th.textContent = h;
      headRow.appendChild(th);
    });
    const thAct = document.createElement('th');
    thAct.textContent = 'Actions';
    headRow.appendChild(thAct);
    trnEls.dirThead.replaceChildren(headRow);
  }

  if (trnEls.dirTbody) {
    trnEls.dirTbody.replaceChildren();
    const visible = indexedRows.slice(0, 120);
    if (trnEls.dirEmpty) {
      trnEls.dirEmpty.classList.toggle('hidden', indexedRows.length > 0);
    }

    visible.forEach(({ row, idx }) => {
      const tr = document.createElement('tr');
      headers.forEach((_, colIdx) => {
        const td = document.createElement('td');
        td.textContent = String(row[colIdx] ?? '') || '--';
        if (colIdx === 0 && tabKey === 'guards') td.className = 'trn-mono';
        tr.appendChild(td);
      });
      const tdAct = document.createElement('td');
      tdAct.className = 'trn-actions-cell';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'trn-icon-btn';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => openDirInlineForm(idx));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'trn-icon-btn is-danger';
      delBtn.textContent = 'Del';
      delBtn.addEventListener('click', () => {
        openConfirmModal({
          title: 'Delete Directory Entry?',
          description: 'Remove this entry from your local directory.',
          details: [row.filter(Boolean).slice(0, 3).join(' · ') || `Row #${idx + 1}`],
          confirmLabel: 'Delete',
          destructive: true,
          onConfirm: () => {
            trnState.workspace[tabKey].rows.splice(idx, 1);
            saveWorkspace();
            syncDatalists();
            renderDirectoryView();
            window.g4sRecordMasterlog?.({
              category: 'training',
              module: 'Training Directory',
              action: `Delete ${tabKey} Entry`,
              status: 'warning',
              target: row.filter(Boolean).slice(0, 2).join(' · ') || tabKey,
              details: `Deleted entry from Branch Training ${tabKey} directory.`
            });
            showTrnBanner('Directory entry removed.');
          }
        });
      });

      tdAct.append(editBtn, delBtn);
      tr.appendChild(tdAct);
      trnEls.dirTbody.appendChild(tr);
    });

    if (indexedRows.length > 120) {
      const trInfo = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = headers.length + 1;
      td.className = 'trn-muted-note';
      td.textContent = `Showing first 120 matches (${indexedRows.length} total). Narrow your search to view specific entries.`;
      trInfo.appendChild(td);
      trnEls.dirTbody.appendChild(trInfo);
    }
  }
}

function openDirInlineForm(rowIdx = null) {
  if (!trnEls.dirInlineForm || !trnEls.dirFormFields) return;
  const tabKey = trnState.dirTab;
  const table = trnState.workspace[tabKey];
  const headers = table.headers || [];
  const existing = rowIdx !== null ? table.rows[rowIdx] || [] : [];
  trnState.editingDirRowIdx = rowIdx;

  if (trnEls.dirFormTitle) {
    trnEls.dirFormTitle.textContent = rowIdx !== null ? `Edit ${tabKey} entry` : `Add ${tabKey} entry`;
  }

  trnEls.dirFormFields.replaceChildren();
  headers.forEach((h, i) => {
    const label = document.createElement('label');
    label.className = 'trn-field';
    const span = document.createElement('span');
    span.textContent = h;
    const input = document.createElement('input');
    input.type = 'text';
    input.value = existing[i] || '';
    input.dataset.dirColIdx = String(i);
    input.placeholder = h;
    label.append(span, input);
    trnEls.dirFormFields.appendChild(label);
  });

  trnEls.dirInlineForm.classList.remove('hidden');
}

function closeDirInlineForm() {
  trnState.editingDirRowIdx = null;
  if (trnEls.dirInlineForm) trnEls.dirInlineForm.classList.add('hidden');
}

function saveDirInlineForm(event) {
  event.preventDefault();
  if (!trnEls.dirFormFields) return;
  const tabKey = trnState.dirTab;
  const inputs = Array.from(trnEls.dirFormFields.querySelectorAll('input[data-dir-col-idx]'));
  const rowValues = inputs.map((inp) => inp.value.trim());
  if (!rowValues.some(Boolean)) return;

  if (trnState.editingDirRowIdx !== null) {
    trnState.workspace[tabKey].rows[trnState.editingDirRowIdx] = rowValues;
    showTrnBanner('Directory entry updated.');
  } else {
    trnState.workspace[tabKey].rows.unshift(rowValues);
    showTrnBanner('Directory entry added.');
  }
  window.g4sRecordMasterlog?.({
    category: 'training',
    module: 'Training Directory',
    action: trnState.editingDirRowIdx !== null ? `Update ${tabKey} Entry` : `Add ${tabKey} Entry`,
    status: 'success',
    target: rowValues.filter(Boolean).slice(0, 2).join(' · ') || tabKey,
    details: `${trnState.editingDirRowIdx !== null ? 'Updated' : 'Added'} entry in ${tabKey}: ${rowValues.filter(Boolean).join(', ')}.`
  });
  saveWorkspace();
  syncDatalists();
  closeDirInlineForm();
  renderDirectoryView();
}

function renderPicturesView() {
  const photos = trnState.workspace.photos || [];
  const records = getNormalizedRecords();
  const linkedUrls = new Set(records.map((r) => r.photoUrl).filter(Boolean));

  document.querySelectorAll('[data-trn-pic-filter]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-trn-pic-filter') === trnState.picFilter);
  });

  const filtered = photos.filter((p) => {
    const linked = linkedUrls.has(p.dataUrl);
    if (trnState.picFilter === 'linked') return linked;
    if (trnState.picFilter === 'unlinked') return !linked;
    return true;
  });

  if (!trnEls.picGrid) return;
  trnEls.picGrid.replaceChildren();
  if (trnEls.picEmpty) {
    trnEls.picEmpty.classList.toggle('hidden', filtered.length > 0);
  }

  filtered.forEach((p) => {
    const linked = linkedUrls.has(p.dataUrl);
    const card = document.createElement('div');
    card.className = 'trn-pic-card';
    card.innerHTML = `
      <div class="trn-pic-thumb-wrap">
        <img src="${escapeHtml(p.dataUrl)}" alt="${escapeHtml(p.name)}" class="trn-pic-thumb" referrerpolicy="no-referrer" />
      </div>
      <div class="trn-pic-body">
        <div class="trn-pic-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</div>
        <div class="trn-pic-meta">${linked ? 'Linked to Record' : 'Unlinked'} · ${escapeHtml(String(p.modifiedTime || '').slice(0, 10))}</div>
        <div class="trn-pic-actions">
          <button type="button" class="btn btn-mint-outline btn-compact" data-pic-log="${escapeHtml(p.id)}">Log Training</button>
          <button type="button" class="trn-icon-btn is-danger" data-pic-del="${escapeHtml(p.id)}">Del</button>
        </div>
      </div>
    `;
    trnEls.picGrid.appendChild(card);
  });
}

function renderAppsScriptView() {
  if (trnEls.asUrlInput) trnEls.asUrlInput.value = trnState.scriptCfg.scriptUrl || '';
  if (trnEls.asSheetId) trnEls.asSheetId.value = trnState.scriptCfg.spreadsheetId || '';
  if (trnEls.asFolderId) trnEls.asFolderId.value = trnState.scriptCfg.driveFolderId || DEFAULT_DRIVE_FOLDER_ID;

  const presets = buildTrainingAppsScriptPresets(
    trnState.scriptCfg.spreadsheetId,
    trnState.scriptCfg.driveFolderId
  );
  const active = presets.find((p) => p.id === trnState.selectedPresetId) || presets[0];

  if (trnEls.asPresetList) {
    trnEls.asPresetList.replaceChildren();
    presets.forEach((preset) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `trn-as-preset-btn ${preset.id === active.id ? 'is-active' : ''}`;
      btn.innerHTML = `
        <strong>${escapeHtml(preset.title)}</strong>
        <span class="trn-as-trigger">${escapeHtml(preset.trigger)}</span>
        <span class="trn-as-summary">${escapeHtml(preset.summary)}</span>
      `;
      btn.addEventListener('click', () => {
        trnState.selectedPresetId = preset.id;
        renderAppsScriptView();
      });
      trnEls.asPresetList.appendChild(btn);
    });
  }

  if (trnEls.asCodeTitle) trnEls.asCodeTitle.textContent = active.title;
  if (trnEls.asCodeTrigger) trnEls.asCodeTrigger.textContent = active.trigger;
  if (trnEls.asCodePre) trnEls.asCodePre.textContent = active.code;
}

function openLogTrainingModal({ editArrayIdx = null, initialPhotoDataUrl = '' } = {}) {
  if (!trnEls.logModal) return;
  trnState.editingRecordRowIdx = editArrayIdx;
  trnState.selectedLogGuardKeys = new Set();
  trnState.logGuardFilter = '';
  if (trnEls.logGuardSearch) trnEls.logGuardSearch.value = '';

  const photos = trnState.workspace.photos || [];
  if (trnEls.logPhotoSelect) {
    trnEls.logPhotoSelect.replaceChildren();
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = '-- No attached photo --';
    trnEls.logPhotoSelect.appendChild(emptyOpt);
    photos.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.dataUrl;
      opt.textContent = p.name;
      trnEls.logPhotoSelect.appendChild(opt);
    });
  }

  if (editArrayIdx !== null) {
    const rec = getNormalizedRecords()[editArrayIdx];
    if (!rec) return;
    if (trnEls.logTitle) trnEls.logTitle.textContent = `Edit Training Record (${rec.recordId})`;
    if (trnEls.logSubmitBtn) trnEls.logSubmitBtn.textContent = 'Save Changes';
    if (trnEls.logDate) trnEls.logDate.value = rec.date || new Date().toISOString().slice(0, 10);
    if (trnEls.logCustomGuard) trnEls.logCustomGuard.value = rec.clock ? `${rec.clock} - ${rec.guard}` : rec.guard;
    if (trnEls.logClient) trnEls.logClient.value = rec.client;
    if (trnEls.logTrainer) trnEls.logTrainer.value = rec.trainer;
    if (trnEls.logTopic) trnEls.logTopic.value = rec.topic;
    if (trnEls.logHours) trnEls.logHours.value = rec.durationHours || '2';
    if (trnEls.logExpiry) trnEls.logExpiry.value = rec.expiryDate || '';
    if (trnEls.logNotes) trnEls.logNotes.value = rec.notes || '';
    trnState.selectedLogPhotoDataUrl = rec.photoUrl || '';
  } else {
    if (trnEls.logTitle) trnEls.logTitle.textContent = 'Log Training Session';
    if (trnEls.logSubmitBtn) trnEls.logSubmitBtn.textContent = 'Save Training Record';
    if (trnEls.logDate) trnEls.logDate.value = new Date().toISOString().slice(0, 10);
    if (trnEls.logCustomGuard) trnEls.logCustomGuard.value = '';
    if (trnEls.logClient) trnEls.logClient.value = '';
    if (trnEls.logTrainer) trnEls.logTrainer.value = '';
    if (trnEls.logTopic) trnEls.logTopic.value = '';
    if (trnEls.logHours) trnEls.logHours.value = '2';
    if (trnEls.logExpiry) trnEls.logExpiry.value = '';
    if (trnEls.logNotes) trnEls.logNotes.value = '';
    trnState.selectedLogPhotoDataUrl = initialPhotoDataUrl || '';
  }

  if (trnEls.logPhotoSelect) trnEls.logPhotoSelect.value = trnState.selectedLogPhotoDataUrl;
  syncLogPhotoPreview();
  renderLogGuardChecklist();
  trnEls.logModal.classList.remove('hidden');
}

function closeLogTrainingModal() {
  if (trnEls.logModal) trnEls.logModal.classList.add('hidden');
}

function syncLogPhotoPreview() {
  if (!trnEls.logPhotoPreview) return;
  if (trnState.selectedLogPhotoDataUrl) {
    trnEls.logPhotoPreview.src = trnState.selectedLogPhotoDataUrl;
    trnEls.logPhotoPreview.classList.remove('hidden');
  } else {
    trnEls.logPhotoPreview.src = '';
    trnEls.logPhotoPreview.classList.add('hidden');
  }
}

function renderLogGuardChecklist() {
  if (!trnEls.logGuardList) return;
  const guards = getGuardProfiles();
  const q = trnState.logGuardFilter.toLowerCase().trim();
  const selectedFirst = guards.filter((gp) => trnState.selectedLogGuardKeys.has(String(gp.arrayIndex)));
  const rest = guards.filter((gp) => !trnState.selectedLogGuardKeys.has(String(gp.arrayIndex)));
  const ordered = [...selectedFirst, ...rest];
  const filtered = (q
    ? ordered.filter((gp) => `${gp.clock} ${gp.name} ${gp.designation} ${gp.client}`.toLowerCase().includes(q))
    : ordered
  ).slice(0, 60);

  trnEls.logGuardList.replaceChildren();
  filtered.forEach((gp) => {
    const key = String(gp.arrayIndex);
    const label = document.createElement('label');
    label.className = 'trn-check-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = trnState.selectedLogGuardKeys.has(key);
    cb.addEventListener('change', () => {
      if (cb.checked) trnState.selectedLogGuardKeys.add(key);
      else trnState.selectedLogGuardKeys.delete(key);
      if (trnEls.logSelectedCount) {
        trnEls.logSelectedCount.textContent = `${trnState.selectedLogGuardKeys.size} selected`;
      }
      if (cb.checked && !trnEls.logClient?.value.trim() && gp.client && trnEls.logClient) {
        trnEls.logClient.value = gp.client;
      }
    });
    const textSpan = document.createElement('span');
    textSpan.textContent = `${gp.clock ? `${gp.clock} · ` : ''}${gp.name}${gp.designation ? ` (${gp.designation})` : ''}`;
    label.append(cb, textSpan);
    trnEls.logGuardList.appendChild(label);
  });

  if (trnEls.logSelectedCount) {
    trnEls.logSelectedCount.textContent = `${trnState.selectedLogGuardKeys.size} selected`;
  }
}

function handleLogFormSubmit(event) {
  event.preventDefault();
  const date = (trnEls.logDate?.value || '').trim() || new Date().toISOString().slice(0, 10);
  const client = (trnEls.logClient?.value || '').trim();
  const trainer = (trnEls.logTrainer?.value || '').trim();
  const topic = (trnEls.logTopic?.value || '').trim();
  const hours = (trnEls.logHours?.value || '').trim() || '2';
  const expiry = (trnEls.logExpiry?.value || '').trim();
  const notes = (trnEls.logNotes?.value || '').trim();
  const photoUrl = trnState.selectedLogPhotoDataUrl || '';
  const customGuardRaw = (trnEls.logCustomGuard?.value || '').trim();

  if (!topic) {
    showTrnBanner('Please enter a Training Topic.', true);
    return;
  }

  if (trnState.editingRecordRowIdx !== null) {
    const rec = getNormalizedRecords()[trnState.editingRecordRowIdx];
    if (!rec) return;
    let clock = rec.clock;
    let guardName = customGuardRaw || rec.guard;
    const matchDash = customGuardRaw.match(/^(?:(\d[\dA-Za-z_-]*)\s*[-·:]|([0-9A-Za-z_-]+)(?:\s+[-·]\s+|:\s*))\s*(.+)$/);
    if (matchDash) {
      clock = (matchDash[1] || matchDash[2] || '').trim();
      guardName = matchDash[3].trim();
    }
    const updatedRow = buildRecordRowFromFields(
      {
        recordId: rec.recordId,
        date,
        clock,
        guard: guardName,
        designation: rec.designation,
        client,
        trainer,
        topic,
        durationHours: hours,
        expiryDate: expiry,
        photoUrl,
        notes
      },
      rec.rawRow
    );
    trnState.workspace.records.rows[trnState.editingRecordRowIdx] = updatedRow;
    saveWorkspace();
    closeLogTrainingModal();
    renderRecordsView();
    window.g4sRecordMasterlog?.({
      category: 'training',
      module: 'Branch Training',
      action: 'Update Training Record',
      status: 'success',
      target: `${clock || '--'} · ${guardName}`,
      details: `Updated training record (${topic}, Date: ${date}, Client: ${client || '--'}, Hours: ${hours}).`,
      meta: { clockNumber: clock || '', client: client || '' }
    });
    showTrnBanner('Training record updated.');
    return;
  }

  const guards = getGuardProfiles();
  const targets = [];
  trnState.selectedLogGuardKeys.forEach((key) => {
    const gp = guards[Number(key)];
    if (gp) targets.push({ clock: gp.clock, name: gp.name, designation: gp.designation, client: gp.client });
  });
  if (customGuardRaw) {
    const matchDash = customGuardRaw.match(/^(?:(\d[\dA-Za-z_-]*)\s*[-·:]|([0-9A-Za-z_-]+)(?:\s+[-·]\s+|:\s*))\s*(.+)$/);
    if (matchDash) {
      targets.push({ clock: (matchDash[1] || matchDash[2] || '').trim(), name: matchDash[3].trim(), designation: 'Security Guard', client: '' });
    } else {
      targets.push({ clock: '', name: customGuardRaw, designation: 'Security Guard', client: '' });
    }
  }

  if (!targets.length) {
    showTrnBanner('Select at least one guard from the roster or enter a guard name.', true);
    return;
  }

  const stamp = Date.now().toString().slice(-6);
  const newRows = targets.map((tgt, idx) =>
    buildRecordRowFromFields({
      recordId: `TR-${stamp}-${idx + 1}`,
      date,
      clock: tgt.clock,
      guard: tgt.name,
      designation: tgt.designation || 'Security Guard',
      client: client || tgt.client || '',
      trainer,
      topic,
      durationHours: hours,
      expiryDate: expiry,
      photoUrl,
      notes
    })
  );

  trnState.workspace.records.rows.push(...newRows);
  saveWorkspace();
  closeLogTrainingModal();
  renderRecordsView();
  window.g4sRecordMasterlog?.({
    category: 'training',
    module: 'Branch Training',
    action: 'Log New Training Record',
    status: 'success',
    target: `${targets.map((t) => t.clock || t.name).slice(0, 3).join(', ')} (${topic})`,
    details: `Logged ${newRows.length} training record(s) for topic "${topic}" on ${date} (Trainer: ${trainer || '--'}).`,
    meta: { client: client || '', count: String(newRows.length) }
  });
  showTrnBanner(`Logged ${newRows.length} training record(s) locally.`);
}

function openImportModal(targetKey) {
  trnState.importTargetKey = targetKey;
  if (!trnEls.importModal) return;
  if (trnEls.importTitle) {
    trnEls.importTitle.textContent = `Paste or Import into ${targetKey === 'records' ? 'Training Records' : targetKey}`;
  }
  if (trnEls.importTextarea) trnEls.importTextarea.value = '';
  if (trnEls.importFirstHeader) trnEls.importFirstHeader.checked = false;
  if (trnEls.importPreview) trnEls.importPreview.textContent = 'Paste CSV or Excel/Sheets rows above to preview.';
  trnEls.importModal.classList.remove('hidden');
}

function closeImportModal() {
  if (trnEls.importModal) trnEls.importModal.classList.add('hidden');
}

function runImport(replace) {
  const rows = parsePastedSheetText(trnEls.importTextarea?.value || '');
  if (!rows.length) {
    showTrnBanner('No valid rows detected in pasted text.', true);
    return;
  }
  const key = trnState.importTargetKey;
  const firstAsHeaders = Boolean(trnEls.importFirstHeader?.checked);

  const commit = () => {
    const addedRows = firstAsHeaders && rows.length > 1 ? rows.slice(1) : rows;
    if (replace && firstAsHeaders && rows.length > 1) {
      trnState.workspace[key] = { headers: rows[0], rows: addedRows };
    } else if (replace) {
      trnState.workspace[key].rows = rows;
    } else {
      trnState.workspace[key].rows.push(...addedRows);
    }
    saveWorkspace();
    syncDatalists();
    closeImportModal();
    if (key === 'records') renderRecordsView();
    else renderDirectoryView();
    window.g4sRecordMasterlog?.({
      category: 'training',
      module: 'Branch Training',
      action: replace ? 'Replace Training Rows' : 'Import Training Rows',
      status: 'success',
      target: key === 'records' ? 'Training Records' : key,
      details: `${replace ? 'Replaced' : 'Imported'} ${addedRows.length} row(s) into "${key}".`,
      meta: { count: String(addedRows.length), mode: replace ? 'replace' : 'append' }
    });
    showTrnBanner(`Imported ${rows.length} row(s) into ${key}.`);
  };

  if (replace) {
    openConfirmModal({
      title: `Replace Existing ${key} Rows?`,
      description: 'Replacing will overwrite the current rows in this table.',
      details: [`Rows to import: ${rows.length}`],
      confirmLabel: 'Replace Rows',
      destructive: true,
      onConfirm: commit
    });
  } else {
    commit();
  }
}

function openExportModal() {
  if (!trnEls.exportModal) return;
  if (trnEls.exportColsWrap) {
    trnEls.exportColsWrap.replaceChildren();
    ALL_EXPORT_COLUMNS.forEach((colKey) => {
      const label = document.createElement('label');
      label.className = 'trn-check-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = trnState.exportCols.has(colKey);
      cb.addEventListener('change', () => {
        if (cb.checked) trnState.exportCols.add(colKey);
        else trnState.exportCols.delete(colKey);
      });
      const span = document.createElement('span');
      span.textContent = REPORT_COLUMN_LABELS[colKey];
      label.append(cb, span);
      trnEls.exportColsWrap.appendChild(label);
    });
  }
  trnEls.exportModal.classList.remove('hidden');
}

function closeExportModal() {
  if (trnEls.exportModal) trnEls.exportModal.classList.add('hidden');
}

function buildFilteredExportHtml(photoSrcMap = null) {
  const title = (trnEls.exportTitleInput?.value || 'G4S Security Personnel Training').trim();
  const sub = (trnEls.exportSubInput?.value || 'Cumilla Branch Training Records').trim();
  const cols = ALL_EXPORT_COLUMNS.filter((c) => trnState.exportCols.has(c));
  const records = getFilteredRecords();

  const headHtml = cols.map((c) => `<th style="border:1px solid #cbd5e1;padding:6px 8px;text-align:left;">${escapeHtml(REPORT_COLUMN_LABELS[c])}</th>`).join('');
  const bodyHtml = records
    .map(
      (r) =>
        `<tr>${cols
          .map((c) => {
            if (c === 'photoUrl') {
              const rawPhoto = String(r.photoUrl || '').trim();
              if (!rawPhoto) {
                return '<td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;">--</td>';
              }
              const resolvedSrc = (photoSrcMap && photoSrcMap.get(rawPhoto)) || getTrainingImgRenderSrc(rawPhoto, 240);
              return `<td style="border:1px solid #cbd5e1;padding:4px 6px;text-align:center;"><img src="${escapeHtml(resolvedSrc)}" data-raw-url="${escapeHtml(rawPhoto)}" width="44" height="44" alt="Training Photo" style="width:44px;height:44px;object-fit:cover;border-radius:4px;border:1px solid #cbd5e1;display:block;margin:0 auto;" /></td>`;
            }
            return `<td style="border:1px solid #cbd5e1;padding:6px 8px;">${escapeHtml(r[c] || '--')}</td>`;
          })
          .join('')}</tr>`
    )
    .join('');
  return { title, sub, cols, records, headHtml, bodyHtml };
}

async function handleExportRecordsPdf(mode = 'download') {
  const { title, sub, cols, headHtml, bodyHtml, records } = buildFilteredExportHtml();
  if (!cols.length) {
    showTrnBanner('Select at least one column to export.', true);
    return;
  }
  if (!records.length) {
    showTrnBanner('No records match your current filter to export.', true);
    return;
  }
  const logoDataUrl = await loadTrainingLogoDataUrl();
  const wrapper = document.createElement('div');
  wrapper.className = 'trn-a4-sheet';
  wrapper.innerHTML = `
    <div class="trn-a4-head">
      <div class="trn-a4-head-copy">
        <p class="trn-a4-org">G4S Secure Solutions · Cumilla Branch</p>
        <h3 class="trn-a4-title">${escapeHtml(title)}</h3>
        <p class="trn-a4-meta">${escapeHtml(sub)} (${records.length} record(s))</p>
      </div>
      <div class="trn-a4-logo-box">
        <img src="${escapeHtml(logoDataUrl || LOGO_PRIMARY_URL)}" alt="G4S Logo" class="trn-a4-logo" referrerpolicy="no-referrer" />
      </div>
    </div>
    <table class="trn-a4-table">
      <thead><tr>${headHtml}</tr></thead>
      <tbody>${bodyHtml}</tbody>
    </table>
  `;
  try {
    await exportElementToPdf(wrapper, `g4s-training-records-${new Date().toISOString().slice(0, 10)}.pdf`, {
      mode,
      title: `${title} (${records.length})`
    });
    window.g4sRecordMasterlog?.({
      category: 'training',
      module: 'Branch Training Report',
      action: mode === 'share' ? 'Share Training Records PDF' : 'Export Training Records PDF',
      status: 'success',
      target: `${records.length} records`,
      details: `${mode === 'share' ? 'Shared' : 'Exported'} ${records.length} filtered Training Record(s) to PDF.`,
      meta: { count: String(records.length), method: 'pdf' }
    });
    showTrnBanner(mode === 'share' ? 'Training Records PDF ready to share.' : 'Training Records PDF exported.');
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    showTrnBanner(err.message || 'Could not export PDF.', true);
  }
}

async function handleExportRecordsWord(mode = 'download') {
  const baseData = buildFilteredExportHtml();
  if (!baseData.cols.length) {
    showTrnBanner('Select at least one column to export.', true);
    return;
  }
  if (!baseData.records.length) {
    showTrnBanner('No records match your current filter to export.', true);
    return;
  }
  const logoDataUrl = await loadTrainingLogoDataUrl();
  const photoSrcMap = new Map();
  if (baseData.cols.includes('photoUrl')) {
    const uniquePhotos = Array.from(new Set(baseData.records.map((r) => String(r.photoUrl || '').trim()).filter(Boolean)));
    await Promise.all(
      uniquePhotos.map(async (rawUrl) => {
        const resolved = await resolveTrainingPhotoDataUrl(rawUrl, 200);
        if (resolved) photoSrcMap.set(rawUrl, resolved);
      })
    );
  }
  const { title, sub, headHtml, bodyHtml, records } = buildFilteredExportHtml(photoSrcMap);
  const html = `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body style="font-family:Calibri,Arial,sans-serif;color:#0f172a;margin:28px;">
    <table style="width:100%;border-collapse:collapse;border-bottom:2px solid #065f46;margin-bottom:16px;">
      <tr>
        <td style="vertical-align:top;padding-bottom:10px;">
          <div style="font-size:10pt;font-weight:bold;color:#047857;">G4S Secure Solutions · Cumilla Branch</div>
          <div style="font-size:18pt;font-weight:bold;color:#0f172a;margin-top:2px;">${escapeHtml(title)}</div>
          <div style="font-size:10pt;color:#475569;margin-top:4px;">${escapeHtml(sub)} (${records.length} record(s))</div>
        </td>
        <td style="text-align:right;vertical-align:top;padding-bottom:10px;width:120px;">
          ${logoDataUrl ? `<img src="${logoDataUrl}" width="96" height="72" alt="G4S Logo" />` : '<strong style="font-size:14pt;">G4S</strong>'}
        </td>
      </tr>
    </table>
    <table style="width:100%;border-collapse:collapse;font-size:10pt;"><thead><tr style="background:#f1f5f9;">${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>
  </body></html>`;
  const filename = `g4s-training-records-${new Date().toISOString().slice(0, 10)}.doc`;
  const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
  await deliverTrainingFile({
    mode,
    blob,
    fileName: filename,
    mimeType: 'application/msword',
    title
  });
  window.g4sRecordMasterlog?.({
    category: 'training',
    module: 'Branch Training Report',
    action: mode === 'share' ? 'Share Training Records Word (.doc)' : 'Export Training Records Word (.doc)',
    status: 'success',
    target: filename,
    details: `${mode === 'share' ? 'Shared' : 'Exported'} ${records.length} filtered Training Record(s) to Word.`,
    meta: { count: String(records.length), method: 'doc' }
  });
}

async function handleExportRecordsCsv(mode = 'download') {
  const { cols, records } = buildFilteredExportHtml();
  if (!cols.length) {
    showTrnBanner('Select at least one column to export.', true);
    return;
  }
  if (!records.length) {
    showTrnBanner('No records match your current filter to export.', true);
    return;
  }
  const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    cols.map((c) => csvEsc(REPORT_COLUMN_LABELS[c])).join(','),
    ...records.map((r) => cols.map((c) => csvEsc(r[c] || '')).join(','))
  ];
  const fileName = `g4s-training-records-${new Date().toISOString().slice(0, 10)}.csv`;
  await deliverTrainingFile({
    mode,
    blob: new Blob(['\ufeff', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
    fileName,
    mimeType: 'text/csv',
    title: 'Training Records CSV'
  });
  window.g4sRecordMasterlog?.({
    category: 'training',
    module: 'Branch Training Report',
    action: mode === 'share' ? 'Share Training Records CSV' : 'Export Training Records CSV',
    status: 'success',
    target: `${records.length} records`,
    details: `${mode === 'share' ? 'Shared' : 'Exported'} ${records.length} filtered Training Record(s) to CSV.`,
    meta: { count: String(records.length), method: 'csv' }
  });
}

async function handlePrintFilteredRecords() {
  const { title, sub, cols, headHtml, bodyHtml, records } = buildFilteredExportHtml();
  if (!cols.length) {
    showTrnBanner('Select at least one column to export.', true);
    return;
  }
  if (!records.length) {
    showTrnBanner('No records match your current filter to export.', true);
    return;
  }
  const sheet = trnEls.recordsPrintSheet || $('trn-records-print-sheet');
  if (!sheet) return;
  const logoDataUrl = await loadTrainingLogoDataUrl();
  sheet.innerHTML = `
    <div class="trn-a4-sheet">
      <div class="trn-a4-head">
        <div class="trn-a4-head-copy">
          <p class="trn-a4-org">G4S Secure Solutions · Cumilla Branch</p>
          <h3 class="trn-a4-title">${escapeHtml(title)}</h3>
          <p class="trn-a4-meta">${escapeHtml(sub)} (${records.length} record(s))</p>
        </div>
        <div class="trn-a4-logo-box">
          <img src="${escapeHtml(logoDataUrl || LOGO_PRIMARY_URL)}" alt="G4S Logo" class="trn-a4-logo" referrerpolicy="no-referrer" />
        </div>
      </div>
      <table class="trn-a4-table">
        <thead><tr>${headHtml}</tr></thead>
        <tbody>${bodyHtml}</tbody>
      </table>
    </div>
  `;
  await prepareTrainingElementImages(sheet);
  closeExportModal();
  document.body.classList.add('print-training-records');
  const cleanup = () => document.body.classList.remove('print-training-records');
  window.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(cleanup, 12000);
  if (window.AndroidAppBridge && typeof window.AndroidAppBridge.printPage === 'function') {
    window.AndroidAppBridge.printPage(`G4S_Training_Records_${new Date().toISOString().slice(0, 10)}`);
  } else {
    window.print();
  }
}

function openPreviewModal(arrayIdx) {
  const rec = getNormalizedRecords()[arrayIdx];
  if (!rec || !trnEls.previewModal || !trnEls.previewBody) return;
  trnState.previewRecordRowIdx = arrayIdx;

  trnEls.previewBody.innerHTML = `
    <div class="trn-preview-grid">
      <div><span>Record ID</span><strong class="trn-mono">${escapeHtml(rec.recordId)}</strong></div>
      <div><span>Date</span><strong class="trn-mono">${escapeHtml(rec.date || '--')}</strong></div>
      <div><span>Clock#</span><strong class="trn-mono">${escapeHtml(rec.clock || '--')}</strong></div>
      <div><span>Guard</span><strong>${escapeHtml(rec.guard || '--')}</strong></div>
      <div><span>Designation</span><strong>${escapeHtml(rec.designation || '--')}</strong></div>
      <div><span>Client / Site</span><strong>${escapeHtml(rec.client || '--')}</strong></div>
      <div><span>Trainer</span><strong>${escapeHtml(rec.trainer || '--')}</strong></div>
      <div><span>Topic</span><strong>${escapeHtml(rec.topic || '--')}</strong></div>
      <div><span>Hours</span><strong class="trn-mono">${escapeHtml(rec.durationHours || '--')}</strong></div>
      <div><span>Expiry Date</span><strong class="trn-mono">${escapeHtml(rec.expiryDate || '--')}</strong></div>
      <div><span>Notes</span><strong>${escapeHtml(rec.notes || '--')}</strong></div>
    </div>
    ${rec.photoUrl ? `<div class="trn-preview-img-wrap"><img src="${escapeHtml(getTrainingImgRenderSrc(rec.photoUrl, 480))}" alt="Training Proof" referrerpolicy="no-referrer" /></div>` : ''}
  `;
  trnEls.previewModal.classList.remove('hidden');
}

function closePreviewModal() {
  trnState.previewRecordRowIdx = null;
  if (trnEls.previewModal) trnEls.previewModal.classList.add('hidden');
}

function openConfirmModal({ title, description, details = [], confirmLabel = 'Confirm', destructive = false, onConfirm }) {
  if (!trnEls.confirmModal) {
    onConfirm?.();
    return;
  }
  trnState.confirmCallback = onConfirm;
  if (trnEls.confirmTitle) trnEls.confirmTitle.textContent = title;
  if (trnEls.confirmDesc) trnEls.confirmDesc.textContent = description;
  if (trnEls.confirmDetails) {
    trnEls.confirmDetails.replaceChildren();
    details.forEach((d) => {
      const li = document.createElement('li');
      li.textContent = d;
      trnEls.confirmDetails.appendChild(li);
    });
    trnEls.confirmDetails.classList.toggle('hidden', details.length === 0);
  }
  if (trnEls.confirmOkBtn) {
    trnEls.confirmOkBtn.textContent = confirmLabel;
    trnEls.confirmOkBtn.classList.toggle('is-danger', Boolean(destructive));
  }
  trnEls.confirmModal.classList.remove('hidden');
}

function closeConfirmModal() {
  trnState.confirmCallback = null;
  if (trnEls.confirmModal) trnEls.confirmModal.classList.add('hidden');
}

function readPhotoFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 960;
          let w = img.naturalWidth || maxDim;
          let h = img.naturalHeight || maxDim;
          if (w > maxDim || h > maxDim) {
            const ratio = Math.min(maxDim / w, maxDim / h);
            w = Math.max(1, Math.round(w * ratio));
            h = Math.max(1, Math.round(h * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, w, h);
            const compressed = canvas.toDataURL('image/jpeg', 0.76);
            resolve({
              id: `photo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: file.name || 'Training_Photo.jpg',
              mimeType: 'image/jpeg',
              modifiedTime: new Date().toISOString(),
              dataUrl: compressed.length <= 290000 ? compressed : canvas.toDataURL('image/jpeg', 0.55)
            });
            return;
          }
        } catch (_) {
          // Fallback to raw data URL
        }
        resolve({
          id: `photo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: file.name || 'Training_Photo.jpg',
          mimeType: file.type || 'image/jpeg',
          modifiedTime: new Date().toISOString(),
          dataUrl: rawDataUrl
        });
      };
      img.onerror = () => resolve({
        id: `photo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: file.name || 'Training_Photo.jpg',
        mimeType: file.type || 'image/jpeg',
        modifiedTime: new Date().toISOString(),
        dataUrl: rawDataUrl
      });
      img.src = rawDataUrl;
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

function addDaysIso(baseDateStr, days) {
  const base = baseDateStr ? new Date(baseDateStr) : new Date();
  if (Number.isNaN(base.getTime())) return '';
  base.setDate(base.getDate() + days);
  return base.toISOString().slice(0, 10);
}

export function initTrainingModule(portalRef) {
  if (trnState.initialized) return;
  trnState.portalRef = portalRef;
  trnEls.root = $('tools-training-view');
  if (!trnEls.root) return;

  loadWorkspace();

  trnEls.banner = $('trn-banner');
  trnEls.bannerText = $('trn-banner-text');
  trnEls.openLogBtn = $('trn-open-log-btn');
  trnEls.driveFolderLink = $('trn-drive-folder-link');
  if (trnEls.driveFolderLink) trnEls.driveFolderLink.href = DEFAULT_DRIVE_FOLDER_URL;

  trnEls.clientsDatalist = $('trn-clients-datalist');
  trnEls.trainersDatalist = $('trn-trainers-datalist');
  trnEls.topicsDatalist = $('trn-topics-datalist');

  // Records
  trnEls.kpiTotal = $('trn-kpi-total');
  trnEls.kpiGuards = $('trn-kpi-guards');
  trnEls.kpiClients = $('trn-kpi-clients');
  trnEls.kpiRoster = $('trn-kpi-roster');
  trnEls.recSearch = $('trn-rec-search');
  trnEls.recClientFilter = $('trn-rec-client-filter');
  trnEls.recTopicFilter = $('trn-rec-topic-filter');
  trnEls.recDateFrom = $('trn-rec-date-from');
  trnEls.recDateTo = $('trn-rec-date-to');
  trnEls.recClearFilters = $('trn-rec-clear-filters');
  trnEls.recImportBtn = $('trn-rec-import-btn');
  trnEls.recExportBtn = $('trn-rec-export-btn');
  trnEls.recTbody = $('trn-rec-tbody');
  trnEls.recEmpty = $('trn-rec-empty');
  trnEls.recCountLabel = $('trn-rec-count-label');

  // G4S Report Builder
  trnEls.g4sTitle = $('trn-g4s-title');
  trnEls.g4sDate = $('trn-g4s-date');
  trnEls.g4sClient = $('trn-g4s-client');
  trnEls.g4sLocation = $('trn-g4s-location');
  trnEls.g4sFooter = $('trn-g4s-footer');
  trnEls.g4sTrainerSearch = $('trn-g4s-trainer-search');
  trnEls.g4sTrainerPickList = $('trn-g4s-trainer-pick-list');
  trnEls.g4sAddTrainerBtn = $('trn-g4s-add-trainer-btn');
  trnEls.g4sTrainersTbody = $('trn-g4s-trainers-tbody');
  trnEls.g4sTopicSearch = $('trn-g4s-topic-search');
  trnEls.g4sTopicList = $('trn-g4s-topic-list');
  trnEls.g4sCustomTopic = $('trn-g4s-custom-topic');
  trnEls.g4sAddTopicBtn = $('trn-g4s-add-topic-btn');
  trnEls.g4sSelectedTopicsSummary = $('trn-g4s-selected-topics-summary');
  trnEls.g4sClockInput = $('trn-g4s-clock-input');
  trnEls.g4sLookupClocksBtn = $('trn-g4s-lookup-clocks-btn');
  trnEls.g4sGuardSearch = $('trn-g4s-guard-search');
  trnEls.g4sGuardPickList = $('trn-g4s-guard-pick-list');
  trnEls.g4sAttendeesTbody = $('trn-g4s-attendees-tbody');
  trnEls.g4sAttendeesCount = $('trn-g4s-attendees-count');
  trnEls.g4sSaveRecordsBtn = $('trn-g4s-save-records-btn');
  trnEls.g4sFormatBtns = Array.from(document.querySelectorAll('#trn-panel-report [data-trn-report-format]'));
  trnEls.g4sShareBtn = $('trn-g4s-share-btn');
  trnEls.g4sPrintBtn = $('trn-g4s-print-btn');
  trnEls.g4sDownloadBtn = $('trn-g4s-download-btn');
  trnEls.g4sEmailTo = $('trn-g4s-email-to');
  trnEls.g4sEmailCc = $('trn-g4s-email-cc');
  trnEls.g4sEmailSubject = $('trn-g4s-email-subject');
  trnEls.g4sEmailBody = $('trn-g4s-email-body');
  trnEls.g4sEmailBtn = $('trn-g4s-email-btn');
  trnEls.g4sPrintSheet = $('trn-g4s-print-sheet');
  trnEls.recordsPrintSheet = $('trn-records-print-sheet');

  // Directory
  trnEls.dirSearch = $('trn-dir-search');
  trnEls.dirAddBtn = $('trn-dir-add-btn');
  trnEls.dirPasteBtn = $('trn-dir-paste-btn');
  trnEls.dirResetBtn = $('trn-dir-reset-btn');
  trnEls.dirCountLabel = $('trn-dir-count-label');
  trnEls.dirInlineForm = $('trn-dir-inline-form');
  trnEls.dirFormTitle = $('trn-dir-form-title');
  trnEls.dirFormFields = $('trn-dir-form-fields');
  trnEls.dirFormCancel = $('trn-dir-form-cancel');
  trnEls.dirThead = $('trn-dir-thead');
  trnEls.dirTbody = $('trn-dir-tbody');
  trnEls.dirEmpty = $('trn-dir-empty');

  // Pictures
  trnEls.picUploadInput = $('trn-pic-upload-input');
  trnEls.picUploadBtn = $('trn-pic-upload-btn');
  trnEls.picGrid = $('trn-pic-grid');
  trnEls.picEmpty = $('trn-pic-empty');

  // Apps Script
  trnEls.asUrlInput = $('trn-as-url-input');
  trnEls.asSheetId = $('trn-as-sheet-id');
  trnEls.asFolderId = $('trn-as-folder-id');
  trnEls.asSaveCfgBtn = $('trn-as-save-cfg-btn');
  trnEls.asPresetList = $('trn-as-preset-list');
  trnEls.asCodeTitle = $('trn-as-code-title');
  trnEls.asCodeTrigger = $('trn-as-code-trigger');
  trnEls.asCodePre = $('trn-as-code-pre');
  trnEls.asCopyBtn = $('trn-as-copy-btn');

  // Modals
  trnEls.logModal = $('trn-log-modal');
  trnEls.logTitle = $('trn-log-title');
  trnEls.logCloseX = $('trn-log-close-x');
  trnEls.logCancelBtn = $('trn-log-cancel-btn');
  trnEls.logForm = $('trn-log-form');
  trnEls.logDate = $('trn-log-date');
  trnEls.logGuardSearch = $('trn-log-guard-search');
  trnEls.logGuardList = $('trn-log-guard-list');
  trnEls.logSelectedCount = $('trn-log-selected-count');
  trnEls.logCustomGuard = $('trn-log-custom-guard');
  trnEls.logClient = $('trn-log-client');
  trnEls.logTrainer = $('trn-log-trainer');
  trnEls.logTopic = $('trn-log-topic');
  trnEls.logHours = $('trn-log-hours');
  trnEls.logExpiry = $('trn-log-expiry');
  trnEls.logNotes = $('trn-log-notes');
  trnEls.logPhotoSelect = $('trn-log-photo-select');
  trnEls.logPhotoUpload = $('trn-log-photo-upload');
  trnEls.logPhotoPreview = $('trn-log-photo-preview');
  trnEls.logSubmitBtn = $('trn-log-submit-btn');

  trnEls.importModal = $('trn-import-modal');
  trnEls.importTitle = $('trn-import-title');
  trnEls.importCloseX = $('trn-import-close-x');
  trnEls.importTextarea = $('trn-import-textarea');
  trnEls.importFirstHeader = $('trn-import-first-header');
  trnEls.importPreview = $('trn-import-preview');
  trnEls.importAppendBtn = $('trn-import-append-btn');
  trnEls.importReplaceBtn = $('trn-import-replace-btn');
  trnEls.importCancelBtn = $('trn-import-cancel-btn');

  trnEls.exportModal = $('trn-export-modal');
  trnEls.exportCloseX = $('trn-export-close-x');
  trnEls.exportTitleInput = $('trn-export-title-input');
  trnEls.exportSubInput = $('trn-export-sub-input');
  trnEls.exportColsWrap = $('trn-export-cols-wrap');
  trnEls.exportFormatBtns = Array.from(document.querySelectorAll('#trn-export-modal [data-trn-rec-format]'));
  trnEls.exportShareBtn = $('trn-export-share-btn');
  trnEls.exportPrintBtn = $('trn-export-print-btn');
  trnEls.exportDownloadBtn = $('trn-export-download-btn');
  trnEls.exportEmailTo = $('trn-export-email-to');
  trnEls.exportEmailBtn = $('trn-export-email-btn');
  trnEls.exportCancelBtn = $('trn-export-cancel-btn');

  trnEls.previewModal = $('trn-preview-modal');
  trnEls.previewCloseX = $('trn-preview-close-x');
  trnEls.previewBody = $('trn-preview-body');
  trnEls.previewEditBtn = $('trn-preview-edit-btn');
  trnEls.previewDeleteBtn = $('trn-preview-delete-btn');
  trnEls.previewCloseBtn = $('trn-preview-close-btn');

  trnEls.confirmModal = $('trn-confirm-modal');
  trnEls.confirmTitle = $('trn-confirm-title');
  trnEls.confirmDesc = $('trn-confirm-desc');
  trnEls.confirmDetails = $('trn-confirm-details');
  trnEls.confirmCancelBtn = $('trn-confirm-cancel-btn');
  trnEls.confirmOkBtn = $('trn-confirm-ok-btn');
  trnEls.confirmCloseX = $('trn-confirm-close-x');

  // Tab navigation
  document.querySelectorAll('[data-trn-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      hideTrnBanner();
      switchTab(btn.getAttribute('data-trn-tab') || 'records');
    });
  });

  if (trnEls.openLogBtn) {
    trnEls.openLogBtn.addEventListener('click', () => openLogTrainingModal());
  }

  // Records listeners
  if (trnEls.recSearch) {
    trnEls.recSearch.addEventListener('input', () => {
      trnState.search = trnEls.recSearch.value;
      renderRecordsView();
    });
  }
  if (trnEls.recClientFilter) {
    trnEls.recClientFilter.addEventListener('change', () => {
      trnState.clientFilter = trnEls.recClientFilter.value;
      renderRecordsView();
    });
  }
  if (trnEls.recTopicFilter) {
    trnEls.recTopicFilter.addEventListener('change', () => {
      trnState.topicFilter = trnEls.recTopicFilter.value;
      renderRecordsView();
    });
  }
  if (trnEls.recDateFrom) {
    trnEls.recDateFrom.addEventListener('change', () => {
      trnState.dateFrom = trnEls.recDateFrom.value;
      renderRecordsView();
    });
  }
  if (trnEls.recDateTo) {
    trnEls.recDateTo.addEventListener('change', () => {
      trnState.dateTo = trnEls.recDateTo.value;
      renderRecordsView();
    });
  }
  if (trnEls.recClearFilters) {
    trnEls.recClearFilters.addEventListener('click', () => {
      trnState.search = '';
      trnState.clientFilter = '';
      trnState.topicFilter = '';
      trnState.dateFrom = '';
      trnState.dateTo = '';
      if (trnEls.recSearch) trnEls.recSearch.value = '';
      if (trnEls.recDateFrom) trnEls.recDateFrom.value = '';
      if (trnEls.recDateTo) trnEls.recDateTo.value = '';
      renderRecordsView();
    });
  }
  if (trnEls.recImportBtn) {
    trnEls.recImportBtn.addEventListener('click', () => openImportModal('records'));
  }
  if (trnEls.recExportBtn) {
    trnEls.recExportBtn.addEventListener('click', openExportModal);
  }
  if (trnEls.recTbody) {
    trnEls.recTbody.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.hasAttribute('data-trn-view')) {
        openPreviewModal(Number(btn.getAttribute('data-trn-view')));
      } else if (btn.hasAttribute('data-trn-edit')) {
        openLogTrainingModal({ editArrayIdx: Number(btn.getAttribute('data-trn-edit')) });
      } else if (btn.hasAttribute('data-trn-del')) {
        const idx = Number(btn.getAttribute('data-trn-del'));
        const rec = getNormalizedRecords()[idx];
        openConfirmModal({
          title: 'Delete Training Record?',
          description: 'This will remove the selected training record from local storage.',
          details: rec ? [`${rec.guard || rec.clock} · ${rec.topic} (${rec.date})`] : [],
          confirmLabel: 'Delete Record',
          destructive: true,
          onConfirm: () => {
            trnState.workspace.records.rows.splice(idx, 1);
            saveWorkspace();
            renderRecordsView();
            window.g4sRecordMasterlog?.({
              category: 'training',
              module: 'Branch Training',
              action: 'Delete Training Record',
              status: 'warning',
              target: rec ? (rec.guard || rec.clock || rec.topic) : `Row #${idx + 1}`,
              details: rec
                ? `Deleted training record: ${rec.guard || rec.clock} · ${rec.topic} (${rec.date}).`
                : `Deleted training record at row #${idx + 1}.`
            });
            showTrnBanner('Training record deleted.');
          }
        });
      }
    });
  }

  // G4S Report Builder listeners
  [
    [trnEls.g4sTitle, 'headerTitle'],
    [trnEls.g4sDate, 'date'],
    [trnEls.g4sClient, 'client'],
    [trnEls.g4sLocation, 'location'],
    [trnEls.g4sFooter, 'footerNote']
  ].forEach(([el, prop]) => {
    if (!el) return;
    el.addEventListener('input', () => {
      trnState.g4s[prop] = el.value;
      renderG4SPreviewSheet();
    });
  });

  if (trnEls.g4sTrainerSearch) {
    trnEls.g4sTrainerSearch.addEventListener('input', () => {
      trnState.g4s.trainerSearch = trnEls.g4sTrainerSearch.value;
      renderG4SReportBuilder();
    });
  }
  if (trnEls.g4sAddTrainerBtn) {
    trnEls.g4sAddTrainerBtn.addEventListener('click', () => {
      trnState.g4s.trainers.push({
        id: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: '',
        designation: '',
        remarks: ''
      });
      renderG4SReportBuilder();
    });
  }
  if (trnEls.g4sTrainersTbody) {
    trnEls.g4sTrainersTbody.addEventListener('input', (e) => {
      const inp = e.target;
      if (!(inp instanceof HTMLInputElement)) return;
      const idx = Number(inp.getAttribute('data-tr-idx'));
      const field = inp.getAttribute('data-tr-field');
      if (trnState.g4s.trainers[idx] && field) {
        trnState.g4s.trainers[idx][field] = inp.value;
        renderG4SPreviewSheet();
      }
    });
    trnEls.g4sTrainersTbody.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-tr-remove]');
      if (!btn) return;
      const idx = Number(btn.getAttribute('data-tr-remove'));
      trnState.g4s.trainers.splice(idx, 1);
      if (!trnState.g4s.trainers.length) {
        trnState.g4s.trainers.push({ id: `tr-${Date.now()}`, name: '', designation: '', remarks: '' });
      }
      renderG4SReportBuilder();
    });
  }

  if (trnEls.g4sTopicSearch) {
    trnEls.g4sTopicSearch.addEventListener('input', () => {
      trnState.g4s.topicSearch = trnEls.g4sTopicSearch.value;
      renderG4SReportBuilder();
    });
  }
  if (trnEls.g4sAddTopicBtn) {
    trnEls.g4sAddTopicBtn.addEventListener('click', () => {
      const clean = (trnEls.g4sCustomTopic?.value || '').trim();
      if (!clean) return;
      if (!trnState.g4s.selectedTopics.includes(clean)) {
        trnState.g4s.selectedTopics.push(clean);
      }
      if (trnEls.g4sCustomTopic) trnEls.g4sCustomTopic.value = '';
      renderG4SReportBuilder();
    });
  }

  if (trnEls.g4sLookupClocksBtn) {
    trnEls.g4sLookupClocksBtn.addEventListener('click', handleLookupClocks);
  }
  if (trnEls.g4sGuardSearch) {
    trnEls.g4sGuardSearch.addEventListener('input', () => {
      trnState.g4s.guardQuickSearch = trnEls.g4sGuardSearch.value;
      renderG4SReportBuilder();
    });
  }
  if (trnEls.g4sAttendeesTbody) {
    trnEls.g4sAttendeesTbody.addEventListener('input', (e) => {
      const inp = e.target;
      if (!(inp instanceof HTMLInputElement)) return;
      const idx = Number(inp.getAttribute('data-att-idx'));
      const field = inp.getAttribute('data-att-field');
      if (trnState.g4s.attendees[idx] && field) {
        trnState.g4s.attendees[idx][field] = inp.value;
        renderG4SPreviewSheet();
      }
    });
    trnEls.g4sAttendeesTbody.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-att-remove]');
      if (!btn) return;
      const idx = Number(btn.getAttribute('data-att-remove'));
      trnState.g4s.attendees.splice(idx, 1);
      renderG4SReportBuilder();
    });
  }

  if (trnEls.g4sSaveRecordsBtn) {
    trnEls.g4sSaveRecordsBtn.addEventListener('click', handleSaveG4SReportAttendeesToRecords);
  }
  const setG4SReportFormat = (fmt) => {
    trnState.reportFormat = fmt === 'doc' ? 'doc' : 'pdf';
    (trnEls.g4sFormatBtns || []).forEach((btn) => {
      const active = btn.getAttribute('data-trn-report-format') === trnState.reportFormat;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  };
  (trnEls.g4sFormatBtns || []).forEach((btn) => {
    btn.addEventListener('click', () => {
      setG4SReportFormat(btn.getAttribute('data-trn-report-format') || 'pdf');
    });
  });
  setG4SReportFormat(trnState.reportFormat);

  const runG4SReportExport = async (mode) => {
    if (!trnState.g4s.attendees.length) {
      showTrnBanner(
        `Add at least one attendee before ${mode === 'share' ? 'sharing' : 'downloading'} the report.`,
        true
      );
      return;
    }
    if (trnState.reportFormat === 'doc') {
      await exportG4SWordDoc(mode);
      showTrnBanner(
        mode === 'share'
          ? 'G4S Training Word Document (.doc) ready to share.'
          : 'Downloaded G4S Security Personnel Training Word Document (.doc).'
      );
      return;
    }
    try {
      await exportElementToPdf(trnEls.g4sPrintSheet, `g4s-training-${trnState.g4s.date || 'report'}.pdf`, {
        mode,
        title: trnState.g4s.headerTitle || 'G4S Security Personnel Training'
      });
      window.g4sRecordMasterlog?.({
        category: 'training',
        module: 'Branch Training Report',
        action: mode === 'share' ? 'Share G4S Training PDF' : 'Export G4S Training PDF',
        status: 'success',
        target: trnState.g4s.client || trnState.g4s.date || 'G4S Training PDF',
        details: `${mode === 'share' ? 'Shared' : 'Exported'} G4S Training Report PDF (${trnState.g4s.attendees.length} attendees).`,
        meta: { client: trnState.g4s.client || '', count: String(trnState.g4s.attendees.length), method: 'pdf' }
      });
      showTrnBanner(
        mode === 'share'
          ? 'G4S Security Personnel Training PDF ready to share.'
          : 'Downloaded G4S Security Personnel Training PDF.'
      );
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showTrnBanner(err.message || 'Could not generate PDF.', true);
    }
  };

  if (trnEls.g4sShareBtn) {
    trnEls.g4sShareBtn.addEventListener('click', () => {
      void runG4SReportExport('share');
    });
  }
  if (trnEls.g4sPrintBtn) {
    trnEls.g4sPrintBtn.addEventListener('click', handlePrintG4SReport);
  }
  if (trnEls.g4sDownloadBtn) {
    trnEls.g4sDownloadBtn.addEventListener('click', () => {
      void runG4SReportExport('download');
    });
  }
  if (trnEls.g4sEmailBtn) {
    trnEls.g4sEmailBtn.addEventListener('click', async () => {
      const to = (trnEls.g4sEmailTo?.value || '').trim();
      if (!to) {
        showTrnBanner('Enter a recipient email address first.', true);
        return;
      }
      const slug = `g4s-training-${trnState.g4s.date || 'report'}`;
      if (trnState.g4s.attendees.length) {
        try {
          await exportElementToPdf(trnEls.g4sPrintSheet, `${slug}.pdf`);
        } catch (err) {
          if (err && err.name === 'AbortError') return;
          // Proceed with draft even if PDF fails
        }
      }
      openMailtoDraft({
        to,
        cc: (trnEls.g4sEmailCc?.value || '').trim(),
        subject: (trnEls.g4sEmailSubject?.value || trnState.g4s.headerTitle).trim(),
        body: `${(trnEls.g4sEmailBody?.value || '').trim()}\n\n(Attach ${slug}.pdf before sending.)`
      });
      window.g4sRecordMasterlog?.({
        category: 'mail_reports',
        module: 'Branch Training Email',
        action: 'Open Training Report Email Draft',
        status: 'info',
        target: to,
        details: `Prepared training report email draft to ${to}.`,
        meta: { client: trnState.g4s.client || '', method: 'mailto' }
      });
      showTrnBanner('Opened your email draft with the report ready to attach.');
    });
  }

  // Directory listeners
  document.querySelectorAll('[data-trn-dir-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      trnState.dirTab = btn.getAttribute('data-trn-dir-tab') || 'guards';
      trnState.dirSearch = '';
      if (trnEls.dirSearch) trnEls.dirSearch.value = '';
      closeDirInlineForm();
      renderDirectoryView();
    });
  });
  if (trnEls.dirSearch) {
    trnEls.dirSearch.addEventListener('input', () => {
      trnState.dirSearch = trnEls.dirSearch.value;
      renderDirectoryView();
    });
  }
  if (trnEls.dirAddBtn) {
    trnEls.dirAddBtn.addEventListener('click', () => openDirInlineForm(null));
  }
  if (trnEls.dirInlineForm) {
    trnEls.dirInlineForm.addEventListener('submit', saveDirInlineForm);
  }
  if (trnEls.dirFormCancel) {
    trnEls.dirFormCancel.addEventListener('click', closeDirInlineForm);
  }
  if (trnEls.dirPasteBtn) {
    trnEls.dirPasteBtn.addEventListener('click', () => openImportModal(trnState.dirTab));
  }
  if (trnEls.dirResetBtn) {
    trnEls.dirResetBtn.addEventListener('click', () => {
      const key = trnState.dirTab;
      openConfirmModal({
        title: `Restore Default ${key === 'guards' ? 'Guards' : 'Clients'} Roster?`,
        description: `This restores the original sanitized G4S Cumilla Branch ${key} list.`,
        confirmLabel: 'Restore Roster',
        onConfirm: () => {
          trnState.workspace[key] = {
            headers: DEFAULT_LOCAL_TABLES[key].headers.slice(),
            rows: DEFAULT_LOCAL_TABLES[key].rows.map((r) => r.slice())
          };
          saveWorkspace();
          syncDatalists();
          renderDirectoryView();
          window.g4sRecordMasterlog?.({
            category: 'training',
            module: 'Training Directory',
            action: `Restore Default ${key} Roster`,
            status: 'warning',
            target: key,
            details: `Restored default ${key} roster in Branch Training.`
          });
          showTrnBanner(`Restored default ${key} roster.`);
        }
      });
    });
  }

  // Pictures listeners
  if (trnEls.picUploadBtn && trnEls.picUploadInput) {
    trnEls.picUploadBtn.addEventListener('click', () => trnEls.picUploadInput.click());
    trnEls.picUploadInput.addEventListener('change', async () => {
      const file = trnEls.picUploadInput.files?.[0];
      trnEls.picUploadInput.value = '';
      if (!file) return;
      try {
        const photo = await readPhotoFile(file);
        trnState.workspace.photos.unshift(photo);
        saveWorkspace();
        renderPicturesView();
        window.g4sRecordMasterlog?.({
          category: 'training',
          module: 'Training Pictures',
          action: 'Upload Training Photo',
          status: 'success',
          target: photo.name,
          details: `Uploaded training photo "${photo.name}" to local gallery.`
        });
        showTrnBanner(`Saved "${photo.name}" to local Training Pictures.`);
      } catch (err) {
        showTrnBanner(err.message || 'Could not upload photo.', true);
      }
    });
  }
  document.querySelectorAll('[data-trn-pic-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      trnState.picFilter = btn.getAttribute('data-trn-pic-filter') || 'all';
      renderPicturesView();
    });
  });
  if (trnEls.picGrid) {
    trnEls.picGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.hasAttribute('data-pic-log')) {
        const pid = btn.getAttribute('data-pic-log');
        const photo = trnState.workspace.photos.find((p) => p.id === pid);
        if (photo) openLogTrainingModal({ initialPhotoDataUrl: photo.dataUrl });
      } else if (btn.hasAttribute('data-pic-del')) {
        const pid = btn.getAttribute('data-pic-del');
        openConfirmModal({
          title: 'Delete Training Picture?',
          description: 'Remove this picture from local gallery storage.',
          confirmLabel: 'Delete Picture',
          destructive: true,
          onConfirm: () => {
            trnState.workspace.photos = trnState.workspace.photos.filter((p) => p.id !== pid);
            saveWorkspace();
            renderPicturesView();
            window.g4sRecordMasterlog?.({
              category: 'training',
              module: 'Training Pictures',
              action: 'Delete Training Photo',
              status: 'warning',
              target: pid || 'Training Photo',
              details: 'Deleted a training picture from local gallery.'
            });
            showTrnBanner('Picture removed.');
          }
        });
      }
    });
  }

  // Apps Script listeners
  if (trnEls.asSaveCfgBtn) {
    trnEls.asSaveCfgBtn.addEventListener('click', () => {
      trnState.scriptCfg = {
        scriptUrl: (trnEls.asUrlInput?.value || '').trim(),
        spreadsheetId: (trnEls.asSheetId?.value || '').trim(),
        driveFolderId: (trnEls.asFolderId?.value || '').trim() || DEFAULT_DRIVE_FOLDER_ID
      };
      saveScriptCfg();
      renderAppsScriptView();
      window.g4sRecordMasterlog?.({
        category: 'settings',
        module: 'Branch Training',
        action: 'Save Training Apps Script Settings',
        status: 'info',
        target: trnState.scriptCfg.spreadsheetId || 'Apps Script Config',
        details: `Updated Training Apps Script configuration (Sheet: ${trnState.scriptCfg.spreadsheetId || '--'}).`
      });
      showTrnBanner('Saved Apps Script settings locally. Script code updated.');
    });
  }
  if (trnEls.asCopyBtn) {
    trnEls.asCopyBtn.addEventListener('click', async () => {
      const code = trnEls.asCodePre?.textContent || '';
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        showTrnBanner('Apps Script code copied to clipboard.');
      } catch (_) {
        showTrnBanner('Select and copy the script code from the box below.', true);
      }
    });
  }

  // Log Training Modal listeners
  if (trnEls.logCloseX) trnEls.logCloseX.addEventListener('click', closeLogTrainingModal);
  if (trnEls.logCancelBtn) trnEls.logCancelBtn.addEventListener('click', closeLogTrainingModal);
  if (trnEls.logModal) {
    trnEls.logModal.addEventListener('click', (e) => {
      if (e.target === trnEls.logModal) closeLogTrainingModal();
    });
  }
  if (trnEls.logGuardSearch) {
    trnEls.logGuardSearch.addEventListener('input', () => {
      trnState.logGuardFilter = trnEls.logGuardSearch.value;
      renderLogGuardChecklist();
    });
  }
  document.querySelectorAll('[data-trn-exp-days]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const days = Number(btn.getAttribute('data-trn-exp-days'));
      if (trnEls.logExpiry) {
        trnEls.logExpiry.value = addDaysIso(trnEls.logDate?.value, days);
      }
    });
  });
  if (trnEls.logPhotoSelect) {
    trnEls.logPhotoSelect.addEventListener('change', () => {
      trnState.selectedLogPhotoDataUrl = trnEls.logPhotoSelect.value;
      syncLogPhotoPreview();
    });
  }
  if (trnEls.logPhotoUpload) {
    trnEls.logPhotoUpload.addEventListener('change', async () => {
      const file = trnEls.logPhotoUpload.files?.[0];
      trnEls.logPhotoUpload.value = '';
      if (!file) return;
      try {
        const photo = await readPhotoFile(file);
        trnState.workspace.photos.unshift(photo);
        saveWorkspace();
        if (trnEls.logPhotoSelect) {
          const opt = document.createElement('option');
          opt.value = photo.dataUrl;
          opt.textContent = photo.name;
          trnEls.logPhotoSelect.appendChild(opt);
          trnEls.logPhotoSelect.value = photo.dataUrl;
        }
        trnState.selectedLogPhotoDataUrl = photo.dataUrl;
        syncLogPhotoPreview();
      } catch (err) {
        showTrnBanner(err.message || 'Could not load image.', true);
      }
    });
  }
  if (trnEls.logForm) {
    trnEls.logForm.addEventListener('submit', handleLogFormSubmit);
  }

  // Import Modal listeners
  if (trnEls.importCloseX) trnEls.importCloseX.addEventListener('click', closeImportModal);
  if (trnEls.importCancelBtn) trnEls.importCancelBtn.addEventListener('click', closeImportModal);
  if (trnEls.importModal) {
    trnEls.importModal.addEventListener('click', (e) => {
      if (e.target === trnEls.importModal) closeImportModal();
    });
  }
  if (trnEls.importTextarea) {
    trnEls.importTextarea.addEventListener('input', () => {
      const rows = parsePastedSheetText(trnEls.importTextarea.value);
      if (trnEls.importPreview) {
        trnEls.importPreview.textContent = rows.length
          ? `Detected ${rows.length} row(s), ${rows[0].length} column(s).`
          : 'Paste CSV or Excel/Sheets rows above to preview.';
      }
    });
  }
  if (trnEls.importAppendBtn) trnEls.importAppendBtn.addEventListener('click', () => runImport(false));
  if (trnEls.importReplaceBtn) trnEls.importReplaceBtn.addEventListener('click', () => runImport(true));

  // Export Modal listeners
  if (trnEls.exportCloseX) trnEls.exportCloseX.addEventListener('click', closeExportModal);
  if (trnEls.exportCancelBtn) trnEls.exportCancelBtn.addEventListener('click', closeExportModal);
  if (trnEls.exportModal) {
    trnEls.exportModal.addEventListener('click', (e) => {
      if (e.target === trnEls.exportModal) closeExportModal();
    });
  }
  const setRecExportFormat = (fmt) => {
    trnState.recordsExportFormat = fmt === 'doc' || fmt === 'csv' ? fmt : 'pdf';
    (trnEls.exportFormatBtns || []).forEach((btn) => {
      const active = btn.getAttribute('data-trn-rec-format') === trnState.recordsExportFormat;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  };
  (trnEls.exportFormatBtns || []).forEach((btn) => {
    btn.addEventListener('click', () => {
      setRecExportFormat(btn.getAttribute('data-trn-rec-format') || 'pdf');
    });
  });
  setRecExportFormat(trnState.recordsExportFormat);

  const runFilteredRecordsExport = async (mode) => {
    if (trnState.recordsExportFormat === 'doc') {
      await handleExportRecordsWord(mode);
    } else if (trnState.recordsExportFormat === 'csv') {
      await handleExportRecordsCsv(mode);
    } else {
      await handleExportRecordsPdf(mode);
    }
  };

  if (trnEls.exportShareBtn) {
    trnEls.exportShareBtn.addEventListener('click', () => {
      void runFilteredRecordsExport('share');
    });
  }
  if (trnEls.exportPrintBtn) {
    trnEls.exportPrintBtn.addEventListener('click', () => {
      void handlePrintFilteredRecords();
    });
  }
  if (trnEls.exportDownloadBtn) {
    trnEls.exportDownloadBtn.addEventListener('click', () => {
      void runFilteredRecordsExport('download');
    });
  }
  if (trnEls.exportEmailBtn) {
    trnEls.exportEmailBtn.addEventListener('click', () => {
      const to = (trnEls.exportEmailTo?.value || '').trim();
      const { title, records } = buildFilteredExportHtml();
      openMailtoDraft({
        to,
        subject: title,
        body: `Hello,\n\nSharing ${records.length} training record(s) from G4S Cumilla Branch.\n\nRegards,`
      });
    });
  }

  // Preview Modal listeners
  if (trnEls.previewCloseX) trnEls.previewCloseX.addEventListener('click', closePreviewModal);
  if (trnEls.previewCloseBtn) trnEls.previewCloseBtn.addEventListener('click', closePreviewModal);
  if (trnEls.previewModal) {
    trnEls.previewModal.addEventListener('click', (e) => {
      if (e.target === trnEls.previewModal) closePreviewModal();
    });
  }
  if (trnEls.previewEditBtn) {
    trnEls.previewEditBtn.addEventListener('click', () => {
      const idx = trnState.previewRecordRowIdx;
      closePreviewModal();
      if (idx !== null) openLogTrainingModal({ editArrayIdx: idx });
    });
  }
  if (trnEls.previewDeleteBtn) {
    trnEls.previewDeleteBtn.addEventListener('click', () => {
      const idx = trnState.previewRecordRowIdx;
      closePreviewModal();
      if (idx === null) return;
      const rec = getNormalizedRecords()[idx];
      openConfirmModal({
        title: 'Delete Training Record?',
        description: 'Remove this record from local Training logs.',
        confirmLabel: 'Delete Record',
        destructive: true,
        onConfirm: () => {
          trnState.workspace.records.rows.splice(idx, 1);
          saveWorkspace();
          renderRecordsView();
          window.g4sRecordMasterlog?.({
            category: 'training',
            module: 'Branch Training',
            action: 'Delete Training Record',
            status: 'warning',
            target: rec ? (rec.guard || rec.clock || rec.topic) : `Row #${idx + 1}`,
            details: rec
              ? `Deleted training record from preview: ${rec.guard || rec.clock} · ${rec.topic} (${rec.date}).`
              : `Deleted training record at row #${idx + 1}.`
          });
          showTrnBanner('Training record deleted.');
        }
      });
    });
  }

  // Confirm Modal listeners
  if (trnEls.confirmCloseX) trnEls.confirmCloseX.addEventListener('click', closeConfirmModal);
  if (trnEls.confirmCancelBtn) trnEls.confirmCancelBtn.addEventListener('click', closeConfirmModal);
  if (trnEls.confirmModal) {
    trnEls.confirmModal.addEventListener('click', (e) => {
      if (e.target === trnEls.confirmModal) closeConfirmModal();
    });
  }
  if (trnEls.confirmOkBtn) {
    trnEls.confirmOkBtn.addEventListener('click', () => {
      const fn = trnState.confirmCallback;
      closeConfirmModal();
      if (typeof fn === 'function') fn();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (trnEls.confirmModal && !trnEls.confirmModal.classList.contains('hidden')) closeConfirmModal();
    else if (trnEls.previewModal && !trnEls.previewModal.classList.contains('hidden')) closePreviewModal();
    else if (trnEls.exportModal && !trnEls.exportModal.classList.contains('hidden')) closeExportModal();
    else if (trnEls.importModal && !trnEls.importModal.classList.contains('hidden')) closeImportModal();
    else if (trnEls.logModal && !trnEls.logModal.classList.contains('hidden')) closeLogTrainingModal();
  });

  syncDatalists();
  switchTab('records');
  trnState.initialized = true;
}

export function refreshTrainingLanguage() {
  if (!trnState.initialized) return;
  renderRecordsView();
  renderG4SPreviewSheet();
}
