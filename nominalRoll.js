/**
 * Nominal Roll Builder Module (nominalRoll.js)
 * Opens first on "Client’s List For Nominal Roll" (saved in Google Sheet).
 * Tap any client name to load & update its Nominal Roll, or tap Edit to modify
 * Client Name / Address or delete the client.
 * Supports Master Clocks + User Saved Guards (Nominal Roll only), auto-sorts by
 * Rank (DAO → AAO → Inspector → Supervisor → Lady Security Guard → Guard) and
 * older Clock numbers first, syncs real-time to Google Sheets (and auto-saves
 * on Download/Share), and exports PDF (default, repeated header/logo per page)
 * or Excel (.xlsx) bounded to strictly 1 extra row & 1 extra column.
 */

const NR_DRAFT_KEY = 'g4s_nominal_roll_draft_v1';
const NR_USER_GUARDS_KEY = 'g4s_nominal_roll_user_guards_v1';
const EXCELJS_CDN_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF_MIME = 'application/pdf';
const NR_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const NR_MANDATORY_KEYS = ['sl', 'clock', 'name', 'rank'];
const NR_DEFAULT_OPTIONAL_KEYS = ['remarks'];

const NR_MANDATORY_DEFS = [
  { key: 'sl', label: 'Sl', mandatory: true, pdfWidth: 28, excelWidth: 6, cls: 'nr-col-sl' },
  { key: 'clock', label: 'Clock', mandatory: true, pdfWidth: 64, excelWidth: 14, isText: true, cls: 'nr-col-clock' },
  { key: 'name', label: 'Name', mandatory: true, pdfWidth: 142, excelWidth: 28, cls: 'nr-col-name' },
  { key: 'rank', label: 'Rank', mandatory: true, pdfWidth: 96, excelWidth: 20, cls: 'nr-col-rank' }
];

const NR_OPTIONAL_CATALOG = [
  // Primary requested options immediately after mandatory columns
  {
    key: 'mobile',
    label: 'Mobile#',
    primary: true,
    aliases: [
      'mobile#', 'mobile no', 'mobile no.', 'mobile number', 'mobile', 'mobile #',
      'mob no', 'mob', 'phone no', 'phone number', 'phone', 'contact no',
      'contact number', 'cell no', 'cell', 'id card mobile', 'personal mobile'
    ],
    pdfWidth: 82,
    excelWidth: 16,
    isText: true,
    cls: 'nr-col-mobile'
  },
  {
    key: 'dob',
    label: 'DOB',
    primary: true,
    aliases: ['dob', 'date of birth', 'birth date', 'date of birth (dob)'],
    pdfWidth: 72,
    excelWidth: 14,
    isText: true,
    cls: 'nr-col-dob'
  },
  // All other available fields (Remarks enabled by default for backward compatibility)
  {
    key: 'remarks',
    label: 'Remarks',
    defaultOn: true,
    aliases: ['remarks', 'remark', 'note', 'notes'],
    pdfWidth: 98,
    excelWidth: 22,
    cls: 'nr-col-remarks'
  },
  {
    key: 'joiningDate',
    label: 'Joining Date',
    aliases: ['joining date', 'join date', 'date of joining', 'id card joining date'],
    pdfWidth: 76,
    excelWidth: 15,
    isText: true
  },
  {
    key: 'bloodGroup',
    label: 'Blood Group',
    aliases: ['blood group', 'blood', 'blood gr', 'blood grp', 'blood type', 'id card blood group'],
    pdfWidth: 56,
    excelWidth: 12
  },
  {
    key: 'nidNumber',
    label: 'NID Number',
    aliases: ['nid number', 'nid', 'nid no', 'national id', 'id card nid'],
    pdfWidth: 92,
    excelWidth: 18,
    isText: true
  },
  {
    key: 'homeAddress',
    label: 'Home Address',
    aliases: ['home address', 'address', 'permanent address', 'id card address'],
    pdfWidth: 132,
    excelWidth: 28
  },
  {
    key: 'district',
    label: 'District',
    aliases: ['district', 'home district'],
    pdfWidth: 72,
    excelWidth: 15
  },
  {
    key: 'fathersName',
    label: "Father's Name",
    aliases: ["father's name", 'fathers name', 'father name'],
    pdfWidth: 108,
    excelWidth: 22
  },
  {
    key: 'mothersName',
    label: "Mother's Name",
    aliases: ["mother's name", 'mothers name', 'mother name'],
    pdfWidth: 108,
    excelWidth: 22
  },
  {
    key: 'serviceLength',
    label: 'Service Length',
    aliases: ['service length'],
    pdfWidth: 78,
    excelWidth: 16
  },
  {
    key: 'age',
    label: 'Age',
    aliases: ['age'],
    pdfWidth: 40,
    excelWidth: 8
  },
  {
    key: 'email',
    label: 'E-Mail',
    aliases: ['e-mail', 'email', 'mail'],
    pdfWidth: 112,
    excelWidth: 24
  },
  {
    key: 'maritalStatus',
    label: 'Marital Status',
    aliases: ['marital status'],
    pdfWidth: 70,
    excelWidth: 14
  },
  {
    key: 'education',
    label: 'Education',
    aliases: ['education', 'qualification'],
    pdfWidth: 74,
    excelWidth: 15
  },
  {
    key: 'heightFeet',
    label: 'Height (Feet)',
    aliases: ['height (feet)', 'height feet', 'feet'],
    pdfWidth: 56,
    excelWidth: 12
  },
  {
    key: 'heightInch',
    label: 'Height (Inch)',
    aliases: ['height (inch)', 'height inch', 'inch'],
    pdfWidth: 56,
    excelWidth: 12
  },
  {
    key: 'bcNumber',
    label: 'BC Number',
    aliases: ['bc number', 'bc no', 'birth certificate', 'bc'],
    pdfWidth: 92,
    excelWidth: 18,
    isText: true
  },
  {
    key: 'batchNo',
    label: 'Batch No',
    aliases: ['batch no', 'batch no.', 'batch number', 'batch', 'trg batch'],
    pdfWidth: 60,
    excelWidth: 12,
    isText: true
  },
  {
    key: 'refereeClock',
    label: 'Referee Clock',
    aliases: ['referee clock'],
    pdfWidth: 68,
    excelWidth: 14,
    isText: true
  },
  {
    key: 'refereeName',
    label: 'Referee Name',
    aliases: ['referee name'],
    pdfWidth: 102,
    excelWidth: 20
  },
  {
    key: 'refereeRank',
    label: 'Referee Rank',
    aliases: ['referee rank'],
    pdfWidth: 78,
    excelWidth: 16
  },
  {
    key: 'exG4sOldClock',
    label: 'Ex-G4S / Old Clock',
    aliases: ['ex-g4s / old clock', 'old clock', 'old clock no', 'ex-g4s clock'],
    pdfWidth: 74,
    excelWidth: 15,
    isText: true
  },
  {
    key: 'bankName',
    label: 'Bank Name',
    aliases: ['bank name', 'bank', 'name of bank'],
    pdfWidth: 108,
    excelWidth: 22
  },
  {
    key: 'accountNumber',
    label: 'Account No',
    aliases: [
      'bank account number', 'bank account no', 'account number', 'account no',
      'a/c number', 'a/c no', 'ac number', 'account no', 'dbbl a/c', 'salary a/c'
    ],
    pdfWidth: 102,
    excelWidth: 20,
    isText: true
  },
  {
    key: 'pfActivated',
    label: 'PF Status',
    aliases: ['pf activated', 'pf status'],
    pdfWidth: 58,
    excelWidth: 12
  }
];

const NR_SKIP_FIELD_NORMS = new Set([
  'sl', 'sl.', 'serial', 'serial no', 'clock', 'clock no', 'clock number',
  'name', 'employee name', 'designation', 'rank', 'designation / rank',
  'passing out date', 'submission id', 'submitted at', 'id card name',
  'id card rank', 'id card updated at'
]);

const nrState = {
  step: 'picker', // 'picker' | 'editor'
  exportFormat: 'pdf', // 'pdf' | 'excel' (automatically selected PDF)
  clientName: '',
  clientAddress: '',
  updateDate: '',
  rows: [],
  selectedOptionalCols: [...NR_DEFAULT_OPTIONAL_KEYS], // Ordered list of active optional column keys
  columnOrder: [...NR_MANDATORY_KEYS, ...NR_DEFAULT_OPTIONAL_KEYS], // Exact display/export order (Sl locked first)
  dragColKey: '',
  dynamicColumns: [], // Extra columns discovered from backend [{ key, label, pdfWidth, excelWidth, isText }]
  discoveredKeys: new Set(), // Optional keys confirmed present in backend schema/data
  guardFieldsCache: new Map(), // stripped/exact clock -> { [colKey]: value }
  fetchingFields: false,
  nrFieldsUnsupported: false,
  userSavedGuards: [],
  savedClients: [],
  selectedSheetName: '',
  loadingSaved: false,
  modifySheetName: '',
  modifyOriginalName: '',
  modifyBusy: false,
  newGuardBusy: false,
  activeRowIndex: -1,
  deleteArmed: false,
  deleteTimer: null,
  busy: false,
  syncInFlight: false,
  syncQueuedMsg: null,
  syncDebounceTimer: null,
  excelJsPromise: null,
  deps: {
    appState: null,
    loadDirectory: async () => {},
    loadLogoDataUrl: async () => '',
    getApiUrl: () => '',
    callApi: null,
    t: (key) => key,
    getLang: () => 'en',
    recordMasterlog: () => {}
  },
  els: {}
};

function normFieldKey(raw) {
  return String(raw || '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019'`]/g, '')
    .replace(/\s+/g, ' ');
}

function getAllOptionalDefs() {
  return NR_OPTIONAL_CATALOG.concat(nrState.dynamicColumns || []);
}

function findOptionalDefByKey(key) {
  const k = String(key || '').trim();
  if (!k) return null;
  return getAllOptionalDefs().find((d) => d.key === k) || null;
}

function getColumnDefByKey(key) {
  const k = String(key || '').trim();
  if (!k) return null;
  const mand = NR_MANDATORY_DEFS.find((d) => d.key === k);
  if (mand) return mand;
  return findOptionalDefByKey(k);
}

function matchColumnDefByHeaderOrKey(rawHeaderOrKey, rawLabel = '') {
  const k = String(rawHeaderOrKey || '').trim();
  if (!k && !rawLabel) return null;

  const lowK = normFieldKey(k);
  const lowLbl = normFieldKey(rawLabel);

  // Check mandatory
  for (const m of NR_MANDATORY_DEFS) {
    if (m.key === k || normFieldKey(m.label) === lowK || (lowLbl && normFieldKey(m.label) === lowLbl)) {
      return m;
    }
  }
  if (lowK === 'clock number' || lowK === 'clock no') return NR_MANDATORY_DEFS[1];
  if (lowK === 'employee name') return NR_MANDATORY_DEFS[2];
  if (lowK === 'designation / rank' || lowK === 'designation') return NR_MANDATORY_DEFS[3];

  // Check catalog
  for (const def of NR_OPTIONAL_CATALOG) {
    if (def.key === k) return def;
    if (normFieldKey(def.label) === lowK || (lowLbl && normFieldKey(def.label) === lowLbl)) return def;
    if (Array.isArray(def.aliases)) {
      if (def.aliases.includes(lowK) || (lowLbl && def.aliases.includes(lowLbl))) {
        return def;
      }
    }
  }

  // Check already-added dynamic cols
  for (const d of nrState.dynamicColumns) {
    if (d.key === k || normFieldKey(d.label) === lowK || (lowLbl && normFieldKey(d.label) === lowLbl)) {
      return d;
    }
  }

  return null;
}

function ensureDynamicColumn(rawKey, rawLabel) {
  const existing = matchColumnDefByHeaderOrKey(rawKey, rawLabel);
  if (existing) return existing;

  const label = String(rawLabel || rawKey || '').replace(/^\[User Input\]\s*/i, '').trim();
  const norm = normFieldKey(label);
  if (!label || NR_SKIP_FIELD_NORMS.has(norm) || /^column\s*\d+$/i.test(label)) return null;

  const safeKey =
    'dyn_' +
    (norm
      .replace(/[^a-z0-9\u0980-\u09ff]+/g, '_')
      .replace(/^_+|_+$/g, '') || Math.random().toString(36).slice(2, 8));

  const dup = nrState.dynamicColumns.find((d) => d.key === safeKey || normFieldKey(d.label) === norm);
  if (dup) return dup;

  const def = {
    key: safeKey,
    label,
    dynamic: true,
    pdfWidth: Math.min(115, Math.max(66, label.length * 6.2)),
    excelWidth: Math.min(26, Math.max(14, label.length + 4)),
    isText: /phone|mobile|nid|bc|account|a\/c|clock|code|id/i.test(label),
    cls: 'nr-col-dynamic'
  };
  nrState.dynamicColumns.push(def);
  return def;
}

function normalizeColumnOrder(orderKeys, optionalSetKeys = null) {
  const source = Array.isArray(orderKeys) ? orderKeys : [];
  const allowedOptional = optionalSetKeys
    ? new Set(Array.from(optionalSetKeys).filter((k) => k && !NR_MANDATORY_KEYS.includes(k)))
    : null;

  const seen = new Set(['sl']);
  const result = ['sl'];

  source.forEach((rawKey) => {
    const k = String(rawKey || '').trim();
    if (!k || seen.has(k)) return;
    if (!getColumnDefByKey(k)) return;
    if (!NR_MANDATORY_KEYS.includes(k) && allowedOptional && !allowedOptional.has(k)) return;
    seen.add(k);
    result.push(k);
  });

  // Ensure mandatory columns (Clock, Name, Rank) are always present
  NR_MANDATORY_KEYS.forEach((k) => {
    if (!seen.has(k)) {
      seen.add(k);
      result.push(k);
    }
  });

  // Append any newly enabled optional columns not yet in source
  if (allowedOptional) {
    allowedOptional.forEach((k) => {
      if (seen.has(k) || !findOptionalDefByKey(k)) return;
      seen.add(k);
      // Keep Remarks at the end if it is currently the last column
      if (k !== 'remarks' && result[result.length - 1] === 'remarks') {
        result.splice(result.length - 1, 0, k);
      } else {
        result.push(k);
      }
    });
  }

  return result;
}

function getActiveColumnDefs() {
  const order = normalizeColumnOrder(nrState.columnOrder, nrState.selectedOptionalCols);
  nrState.columnOrder = order;
  return order.map((k) => getColumnDefByKey(k)).filter(Boolean);
}

function getOrderedOptionalSelection(keysList) {
  const set = new Set((Array.isArray(keysList) ? keysList : []).filter((k) => k && !NR_MANDATORY_KEYS.includes(k)));
  const ordered = [];
  // Keep primary columns (Mobile#, DOB) first, then remaining optional columns, then Remarks last if present
  getAllOptionalDefs().forEach((def) => {
    if (def.key === 'remarks') return;
    if (set.has(def.key)) {
      ordered.push(def.key);
      set.delete(def.key);
    }
  });
  if (set.has('remarks')) {
    ordered.push('remarks');
    set.delete('remarks');
  }
  set.forEach((k) => ordered.push(k));
  return ordered;
}

function normalizeRowObject(r) {
  const extra = {};
  if (r && r.extra && typeof r.extra === 'object') {
    Object.keys(r.extra).forEach((k) => {
      const v = String(r.extra[k] == null ? '' : r.extra[k]).trim();
      if (v) extra[k] = v;
    });
  }
  // Also absorb any flat optional keys passed directly on row (e.g. from Sheet get)
  if (r && typeof r === 'object') {
    Object.keys(r).forEach((k) => {
      if (k === 'clock' || k === 'name' || k === 'rank' || k === 'remarks' || k === 'extra' || k === 'sl') return;
      const v = String(r[k] == null ? '' : r[k]).trim();
      if (v && !extra[k]) extra[k] = v;
    });
  }
  return {
    clock: String(r?.clock || '').trim(),
    name: String(r?.name || '').trim(),
    rank: String(r?.rank || '').trim(),
    remarks: String(r?.remarks || ''),
    extra
  };
}

function getRowCellValue(row, colKey, rowIndex = 0) {
  if (!row) return '';
  if (colKey === 'sl') return String(rowIndex + 1);
  if (colKey === 'clock') return String(row.clock || '').trim();
  if (colKey === 'name') return String(row.name || '').trim();
  if (colKey === 'rank') return String(row.rank || '').trim();
  if (colKey === 'remarks') return String(row.remarks || '').trim();
  if (row.extra && row.extra[colKey] != null) return String(row.extra[colKey]).trim();
  return '';
}

function setRowCellValue(row, colKey, value) {
  if (!row) return;
  const val = String(value == null ? '' : value).trim();
  if (colKey === 'clock') { row.clock = val; return; }
  if (colKey === 'name') { row.name = val; return; }
  if (colKey === 'rank') { row.rank = val; return; }
  if (colKey === 'remarks') { row.remarks = String(value == null ? '' : value); return; }
  if (!row.extra || typeof row.extra !== 'object') row.extra = {};
  if (val) row.extra[colKey] = val;
  else delete row.extra[colKey];
}

function buildRowsPayload() {
  const activeCols = getActiveColumnDefs();
  return nrState.rows.map((r) => {
    const out = {
      clock: String(r.clock || '').trim(),
      name: String(r.name || '').trim(),
      rank: String(r.rank || '').trim(),
      remarks: String(r.remarks || ''),
      extra: { ...(r.extra || {}) }
    };
    activeCols.forEach((col) => {
      if (col.mandatory || col.key === 'remarks') return;
      const v = getRowCellValue(r, col.key);
      out[col.key] = v;
      if (v) out.extra[col.key] = v;
    });
    return out;
  });
}

function buildColumnsPayload() {
  return getActiveColumnDefs().map((c) => ({
    key: c.key,
    label: c.label
  }));
}

function $(id) {
  return document.getElementById(id);
}

function tr(key, fallback, vars) {
  const fn = nrState.deps && nrState.deps.t;
  if (typeof fn === 'function') {
    const val = fn(key, vars);
    if (val && val !== key) return val;
  }
  let text = fallback;
  if (vars && typeof vars === 'object') {
    Object.keys(vars).forEach((k) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(vars[k]));
    });
  }
  return text;
}

function todayIsoDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDisplayDate(isoOrRaw) {
  const raw = String(isoOrRaw || '').trim();
  if (!raw) return '';
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return raw;
  const monthIdx = Number(match[2]) - 1;
  const mon = NR_MONTHS[monthIdx] || match[2];
  return `${match[3]}-${mon}-${match[1]}`;
}

function ensureTodayDate() {
  nrState.updateDate = todayIsoDate();
  if (nrState.els.updateDate) {
    nrState.els.updateDate.value = nrState.updateDate;
  }
  return nrState.updateDate;
}

function safeFileSlug(text) {
  return (
    String(text || 'Nominal_Roll')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'Nominal_Roll'
  );
}

function showBanner(kind, message) {
  const banner = nrState.els.banner;
  const textEl = nrState.els.bannerText;
  if (!banner || !textEl) return;
  const clean = String(message || '').trim();
  if (!clean) {
    banner.classList.add('hidden');
    textEl.textContent = '';
    return;
  }
  banner.classList.remove('hidden', 'is-error', 'is-success', 'is-info');
  if (kind === 'error') banner.classList.add('is-error');
  else if (kind === 'success') banner.classList.add('is-success');
  else banner.classList.add('is-info');
  textEl.textContent = clean;
}

function saveDraft() {
  try {
    localStorage.setItem(
      NR_DRAFT_KEY,
      JSON.stringify({
        clientName: nrState.clientName,
        clientAddress: nrState.clientAddress,
        updateDate: ensureTodayDate(),
        selectedOptionalCols: nrState.selectedOptionalCols,
        columnOrder: nrState.columnOrder,
        dynamicColumns: nrState.dynamicColumns,
        rows: nrState.rows
      })
    );
  } catch (_) {
    // Ignore storage quota errors
  }
}

function getRankOrderScore(rankText, hasIdentity = true) {
  const r = String(rankText || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!r) return hasIdentity ? 7 : 99;
  if (/\bdao\b/.test(r) || /duty assignment officer|divisional assignment officer/.test(r)) return 1;
  if (/\baao\b/.test(r) || /assistant assignment officer|asst assignment officer/.test(r)) return 2;
  if (/\binspector\b|\binsp\b/.test(r)) return 3;
  if (/\bsupervisor\b|\bsupv\b/.test(r)) return 4;
  if (/\blady\b/.test(r) || /\blsg\b/.test(r) || /\bfemale\b/.test(r)) return 5;
  if (/\bguard\b|\bsg\b/.test(r)) return 6;
  return 7;
}

function compareClocksAsc(aClock, bClock) {
  const aStr = String(aClock || '').trim();
  const bStr = String(bClock || '').trim();
  if (!aStr && !bStr) return 0;
  if (!aStr) return 1;
  if (!bStr) return -1;

  const aDigits = aStr.replace(/\D+/g, '');
  const bDigits = bStr.replace(/\D+/g, '');
  if (aDigits && bDigits) {
    const aNum = Number(aDigits);
    const bNum = Number(bDigits);
    if (Number.isFinite(aNum) && Number.isFinite(bNum) && aNum !== bNum) {
      return aNum - bNum; // Smaller / older clock numbers first
    }
  }
  return aStr.localeCompare(bStr, undefined, { numeric: true, sensitivity: 'base' });
}

function arrangeNominalRollRows() {
  if (!Array.isArray(nrState.rows) || nrState.rows.length <= 1) return;
  nrState.rows = nrState.rows
    .map((row, idx) => ({ row, idx }))
    .sort((a, b) => {
      const aHasId = Boolean(String(a.row.clock || '').trim() || String(a.row.name || '').trim());
      const bHasId = Boolean(String(b.row.clock || '').trim() || String(b.row.name || '').trim());
      const rankDiff = getRankOrderScore(a.row.rank, aHasId) - getRankOrderScore(b.row.rank, bHasId);
      if (rankDiff !== 0) return rankDiff;
      const clockDiff = compareClocksAsc(a.row.clock, b.row.clock);
      if (clockDiff !== 0) return clockDiff;
      return a.idx - b.idx;
    })
    .map((entry) => entry.row);
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(NR_DRAFT_KEY);
    if (!raw) {
      ensureTodayDate();
      return;
    }
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      nrState.clientName = String(parsed.clientName || '');
      nrState.clientAddress = String(parsed.clientAddress || '');
      if (Array.isArray(parsed.dynamicColumns)) {
        nrState.dynamicColumns = [];
        parsed.dynamicColumns.forEach((d) => {
          if (d && d.label) ensureDynamicColumn(d.key, d.label);
        });
      }
      if (Array.isArray(parsed.selectedOptionalCols)) {
        nrState.selectedOptionalCols = getOrderedOptionalSelection(parsed.selectedOptionalCols);
      } else {
        nrState.selectedOptionalCols = [...NR_DEFAULT_OPTIONAL_KEYS];
      }
      if (Array.isArray(parsed.columnOrder)) {
        nrState.columnOrder = normalizeColumnOrder(parsed.columnOrder, nrState.selectedOptionalCols);
      } else {
        nrState.columnOrder = normalizeColumnOrder(
          [...NR_MANDATORY_KEYS, ...nrState.selectedOptionalCols],
          nrState.selectedOptionalCols
        );
      }
      ensureTodayDate();
      nrState.rows = Array.isArray(parsed.rows)
        ? parsed.rows.map((r) => normalizeRowObject(r))
        : [];
      arrangeNominalRollRows();
    }
  } catch (_) {
    ensureTodayDate();
  }
}

function setStep(step) {
  nrState.step = step === 'editor' ? 'editor' : 'picker';
  if (nrState.els.pickerStep) {
    nrState.els.pickerStep.classList.toggle('hidden', nrState.step !== 'picker');
  }
  if (nrState.els.editorStep) {
    nrState.els.editorStep.classList.toggle('hidden', nrState.step !== 'editor');
  }
  updateEditingLabel();
}

function updateEditingLabel() {
  const el = nrState.els.editingLabel;
  if (!el) return;
  const name = nrState.clientName.trim();
  el.textContent = name
    ? tr('nr.editingPrefix', 'Editing: {client}', { client: name })
    : tr('nr.newClientMode', 'New Nominal Roll');
}

function syncHeaderInputs() {
  if (nrState.els.clientName) nrState.els.clientName.value = nrState.clientName;
  if (nrState.els.clientAddress) nrState.els.clientAddress.value = nrState.clientAddress;
  ensureTodayDate();
}

function setHeaderFieldsOpen(open) {
  const fields = nrState.els.headerFields;
  const btn = nrState.els.headerToggleBtn;
  if (!fields) return;
  const isOpen = Boolean(open);
  fields.classList.toggle('hidden', !isOpen);
  if (btn) btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
}

function startNewClient() {
  if (nrState.syncDebounceTimer) {
    clearTimeout(nrState.syncDebounceTimer);
    nrState.syncDebounceTimer = null;
  }
  nrState.syncQueuedMsg = null;
  nrState.selectedSheetName = '';
  nrState.clientName = '';
  nrState.clientAddress = '';
  ensureTodayDate();
  nrState.rows = [];
  nrState.selectedOptionalCols = [...NR_DEFAULT_OPTIONAL_KEYS];
  nrState.columnOrder = [...NR_MANDATORY_KEYS, ...NR_DEFAULT_OPTIONAL_KEYS];
  syncHeaderInputs();
  saveDraft();
  renderColumnsPicker();
  renderRows();
  renderPreviewHeader();
  showBanner('', '');
  setHeaderFieldsOpen(true);
  setStep('editor');
  if (nrState.els.clientName) nrState.els.clientName.focus();
}

function normalizeClockKeyPair(rawClock) {
  const clk = String(rawClock || '').trim();
  if (!clk) return { exact: '', stripped: '' };
  const exact = clk.toLowerCase();
  const stripped = /^\d+$/.test(exact) ? (exact.replace(/^0+/, '') || '0') : exact;
  return { exact, stripped };
}

function getMasterClockLookupSets() {
  const exact = new Set();
  const stripped = new Set();
  getMasterEntries().forEach((item) => {
    const p = normalizeClockKeyPair(item && item.clock);
    if (!p.exact) return;
    exact.add(p.exact);
    stripped.add(p.stripped);
  });
  return { exact, stripped };
}

function isClockInMasterSets(sets, rawClock) {
  const p = normalizeClockKeyPair(rawClock);
  if (!p.exact) return false;
  return sets.exact.has(p.exact) || sets.stripped.has(p.stripped);
}

function saveUserSavedGuardsCache() {
  try {
    localStorage.setItem(NR_USER_GUARDS_KEY, JSON.stringify(nrState.userSavedGuards || []));
  } catch (_) {
    // Ignore storage errors
  }
}

function pruneAndNormalizeUserSavedGuards(rawList) {
  const masterSets = getMasterClockLookupSets();
  const seen = new Set();
  const out = [];
  (Array.isArray(rawList) ? rawList : []).forEach((g) => {
    const clock = String(g?.clock || '').trim();
    const p = normalizeClockKeyPair(clock);
    if (!p.exact || seen.has(p.exact) || isClockInMasterSets(masterSets, clock)) return;
    seen.add(p.exact);
    const desig = String(g?.designation || g?.rank || '').trim();
    out.push({
      clock,
      clockLower: p.exact,
      name: String(g?.name || '').trim(),
      nameLower: String(g?.name || '').trim().toLowerCase(),
      rank: desig,
      designation: desig,
      isUserSaved: true
    });
  });
  nrState.userSavedGuards = out;
  saveUserSavedGuardsCache();
}

function loadUserSavedGuardsCache() {
  try {
    const raw = localStorage.getItem(NR_USER_GUARDS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    pruneAndNormalizeUserSavedGuards(parsed);
  } catch (_) {
    nrState.userSavedGuards = [];
  }
}

async function loadUserSavedGuards() {
  const backend = getBackendConfig();
  if (!backend) {
    pruneAndNormalizeUserSavedGuards(nrState.userSavedGuards);
    return;
  }
  try {
    const res = await backend.callApi(backend.url, { action: 'nruserguardslist' });
    if (res && res.ok && Array.isArray(res.guards)) {
      pruneAndNormalizeUserSavedGuards(res.guards);
    } else {
      pruneAndNormalizeUserSavedGuards(nrState.userSavedGuards);
    }
  } catch (_) {
    pruneAndNormalizeUserSavedGuards(nrState.userSavedGuards);
  }
}

function getMasterEntries() {
  const appState = nrState.deps.appState;
  if (!appState || !Array.isArray(appState.directory)) return [];
  return appState.directory;
}

function getNominalRollSearchEntries() {
  const master = getMasterEntries().filter((g) => g && !g.isInactive);
  const masterSets = getMasterClockLookupSets();
  const extras = (nrState.userSavedGuards || []).filter(
    (g) => g && g.clock && !isClockInMasterSets(masterSets, g.clock)
  );
  return master.concat(extras);
}

function updateMasterStatus() {
  const el = nrState.els.masterStatus;
  if (!el) return;
  const count = getMasterEntries().filter((g) => g && !g.isInactive).length;
  if (count > 0) {
    el.textContent = tr('nr.masterReady', '{count} Master Clocks ready', { count });
    el.classList.remove('is-loading');
  } else {
    el.textContent = tr('nr.masterLoading', 'Loading Master Clocks...');
    el.classList.add('is-loading');
  }
}

function hideSuggestions() {
  if (nrState.els.suggestions) {
    nrState.els.suggestions.classList.add('hidden');
    nrState.els.suggestions.innerHTML = '';
  }
}

function renderSuggestions(query) {
  const box = nrState.els.suggestions;
  if (!box) return;
  const q = String(query || '').trim().toLowerCase();
  const entries = getNominalRollSearchEntries();

  if (!q || entries.length === 0) {
    hideSuggestions();
    return;
  }

  const existingClocks = new Set(
    nrState.rows.map((r) => String(r.clock || '').trim().toLowerCase()).filter(Boolean)
  );

  const matches = [];
  for (let i = 0; i < entries.length && matches.length < 10; i++) {
    const item = entries[i];
    if (!item) continue;
    const clk = String(item.clock || '').trim();
    const clkLow = item.clockLower || clk.toLowerCase();
    const nameLow = item.nameLower || String(item.name || '').toLowerCase();
    const rankLow = String(item.rank || item.designation || '').toLowerCase();
    if (clkLow.includes(q) || nameLow.includes(q) || rankLow.includes(q)) {
      matches.push(item);
    }
  }

  box.innerHTML = '';
  if (matches.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'nr-suggest-empty';
    empty.textContent = tr('nr.noMatch', 'No matching guard found.');
    box.appendChild(empty);
    box.classList.remove('hidden');
    return;
  }

  matches.forEach((item) => {
    const clk = String(item.clock || '').trim();
    const name = String(item.name || '').trim();
    const rank = String(item.rank || item.designation || '').trim();
    const isAdded = existingClocks.has(clk.toLowerCase());

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nr-suggest-item' + (isAdded ? ' is-added' : '');

    const main = document.createElement('div');
    main.className = 'nr-suggest-main';

    const clkSpan = document.createElement('span');
    clkSpan.className = 'nr-suggest-clock';
    clkSpan.textContent = clk;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'nr-suggest-name';
    nameSpan.textContent = name || '—';

    main.appendChild(clkSpan);
    main.appendChild(nameSpan);

    const meta = document.createElement('span');
    meta.className = 'nr-suggest-meta';
    if (item.isUserSaved && !isAdded) {
      const savedBadge = document.createElement('span');
      savedBadge.className = 'nr-suggest-badge';
      savedBadge.textContent = tr('nr.ngUserSavedBadge', 'Saved');
      meta.appendChild(savedBadge);
    }
    const rankTxt = document.createElement('span');
    rankTxt.textContent = isAdded ? tr('nr.alreadyAdded', 'Added') : rank || '—';
    meta.appendChild(rankTxt);

    btn.appendChild(main);
    btn.appendChild(meta);

    btn.addEventListener('click', () => {
      if (isAdded) {
        showBanner('info', tr('nr.dupWarn', 'Clock {clock} is already in the list.', { clock: clk }));
        return;
      }
      const newRow = normalizeRowObject({
        clock: clk,
        name: name,
        rank: rank,
        remarks: '',
        extra: getSeededExtraFieldsForClock(clk, item)
      });
      nrState.rows.push(newRow);
      arrangeNominalRollRows();
      if (nrState.els.clockSearch) {
        nrState.els.clockSearch.value = '';
      }
      hideSuggestions();
      saveDraft();
      renderColumnsPicker();
      renderRows();
      renderPreviewHeader();
      void ensureRichFieldsLoaded([clk], true);
      const addedLocalMsg = tr('nr.addedGuard', 'Added {clock} — {name}', { clock: clk, name: name || rank || '' });
      showBanner('success', addedLocalMsg);
      queueRealtimeSheetSync(
        tr('nr.addedGuardSynced', 'Added {clock} — {name} and saved to server.', { clock: clk, name: name || rank || '' }),
        false
      );
    });

    box.appendChild(btn);
  });

  box.classList.remove('hidden');
}

function setNewGuardError(msg) {
  const el = nrState.els.ngError;
  if (!el) return;
  const clean = String(msg || '').trim();
  if (!clean) {
    el.classList.add('hidden');
    el.textContent = '';
  } else {
    el.classList.remove('hidden');
    el.textContent = clean;
  }
}

function setNewGuardBusy(busy) {
  nrState.newGuardBusy = Boolean(busy);
  if (nrState.els.ngSaveBtn) nrState.els.ngSaveBtn.disabled = nrState.newGuardBusy;
  if (nrState.els.ngCancelBtn) nrState.els.ngCancelBtn.disabled = nrState.newGuardBusy;
  if (nrState.els.ngCloseBtn) nrState.els.ngCloseBtn.disabled = nrState.newGuardBusy;
  if (nrState.els.ngClock) nrState.els.ngClock.disabled = nrState.newGuardBusy;
  if (nrState.els.ngName) nrState.els.ngName.disabled = nrState.newGuardBusy;
  if (nrState.els.ngDesignation) nrState.els.ngDesignation.disabled = nrState.newGuardBusy;
}

function closeNewGuardModal() {
  setNewGuardError('');
  if (nrState.els.newGuardModal) {
    nrState.els.newGuardModal.classList.add('hidden');
  }
  syncModalBodyLock();
}

function openNewGuardModal() {
  setNewGuardError('');
  setNewGuardBusy(false);
  if (nrState.els.ngClock) nrState.els.ngClock.value = '';
  if (nrState.els.ngName) nrState.els.ngName.value = '';
  if (nrState.els.ngDesignation) {
    nrState.els.ngDesignation.value = '';
    if (nrState.els.ngDesignation.tagName === 'SELECT') {
      nrState.els.ngDesignation.selectedIndex = 0;
    }
  }
  if (nrState.els.newGuardModal) {
    nrState.els.newGuardModal.classList.remove('hidden');
    nrState.els.newGuardModal.scrollTop = 0;
  }
  syncModalBodyLock();
  if (nrState.els.ngClock) {
    try {
      nrState.els.ngClock.focus({ preventScroll: true });
    } catch (_) {
      nrState.els.ngClock.focus();
    }
  }
}

async function handleNewGuardSave() {
  const clock = String(nrState.els.ngClock ? nrState.els.ngClock.value : '').trim();
  const name = String(nrState.els.ngName ? nrState.els.ngName.value : '').trim();
  const designation = String(nrState.els.ngDesignation ? nrState.els.ngDesignation.value : '').trim();

  if (!clock || !name || !designation) {
    setNewGuardError(tr('nr.ngRequiredErr', 'Enter Clock, Name, and select Rank.'));
    if (!clock && nrState.els.ngClock) nrState.els.ngClock.focus();
    else if (!name && nrState.els.ngName) nrState.els.ngName.focus();
    else if (!designation && nrState.els.ngDesignation) nrState.els.ngDesignation.focus();
    return;
  }

  setNewGuardError('');
  setNewGuardBusy(true);

  const backend = getBackendConfig();
  let bannerMsg = tr('nr.ngSavedLocalOk', 'Added {clock} to list (saved locally for Nominal Roll).', { clock });
  let savedGuard = { clock, name, designation, rank: designation };

  if (backend) {
    try {
      showBanner('info', tr('nr.ngSaving', 'Saving to User Saved Guards...'));
      const res = await backend.callApi(backend.url, {
        action: 'nruserguardssave',
        clock,
        name,
        designation
      });
      if (res && res.ok) {
        if (res.guard) {
          savedGuard = {
            clock: String(res.guard.clock || clock).trim(),
            name: String(res.guard.name || name).trim(),
            designation: String(res.guard.designation || res.guard.rank || designation).trim(),
            rank: String(res.guard.rank || res.guard.designation || designation).trim()
          };
        }
        if (Array.isArray(res.guards)) {
          pruneAndNormalizeUserSavedGuards(res.guards);
        } else if (!res.alreadyInMaster) {
          pruneAndNormalizeUserSavedGuards(nrState.userSavedGuards.concat([savedGuard]));
        }
        bannerMsg = res.alreadyInMaster
          ? tr('nr.ngInMasterOk', '{clock} is already in Master Guards. Added to list.', { clock: savedGuard.clock })
          : tr('nr.ngSavedOk', 'Saved {clock} to User Saved Guards and added to list.', { clock: savedGuard.clock });
      } else if (res && res.code !== 'UNKNOWN_ACTION') {
        setNewGuardError((res && res.message) || 'Could not save guard.');
        setNewGuardBusy(false);
        return;
      } else {
        pruneAndNormalizeUserSavedGuards(nrState.userSavedGuards.concat([savedGuard]));
      }
    } catch (_) {
      pruneAndNormalizeUserSavedGuards(nrState.userSavedGuards.concat([savedGuard]));
    }
  } else {
    pruneAndNormalizeUserSavedGuards(nrState.userSavedGuards.concat([savedGuard]));
  }

  // Add to current Nominal Roll (update if same clock already present)
  const targetPair = normalizeClockKeyPair(savedGuard.clock);
  const existingIdx = nrState.rows.findIndex((r) => {
    const p = normalizeClockKeyPair(r.clock);
    return p.exact && (p.exact === targetPair.exact || p.stripped === targetPair.stripped);
  });

  if (existingIdx >= 0) {
    nrState.rows[existingIdx] = {
      clock: savedGuard.clock,
      name: savedGuard.name,
      rank: savedGuard.rank,
      remarks: nrState.rows[existingIdx].remarks || '',
      extra: { ...(nrState.rows[existingIdx].extra || {}) }
    };
  } else {
    nrState.rows.push({
      clock: savedGuard.clock,
      name: savedGuard.name,
      rank: savedGuard.rank,
      remarks: '',
      extra: {}
    });
  }

  arrangeNominalRollRows();
  saveDraft();
  renderRows();
  renderPreviewHeader();
  setNewGuardBusy(false);
  closeNewGuardModal();
  showBanner('success', bannerMsg);
  queueRealtimeSheetSync(bannerMsg, true);
}

function moveRow(index, delta) {
  const target = index + delta;
  if (target < 0 || target >= nrState.rows.length) return;
  const copy = nrState.rows[index];
  nrState.rows[index] = nrState.rows[target];
  nrState.rows[target] = copy;
  saveDraft();
  renderRows();
}

function deleteRow(index) {
  if (index < 0 || index >= nrState.rows.length) return;
  nrState.rows.splice(index, 1);
  saveDraft();
  renderRows();
  renderPreviewHeader();
}

function syncModalBodyLock() {
  const rowOpen = Boolean(nrState.els.rowModal && !nrState.els.rowModal.classList.contains('hidden'));
  const modifyOpen = Boolean(nrState.els.modifyModal && !nrState.els.modifyModal.classList.contains('hidden'));
  const newGuardOpen = Boolean(nrState.els.newGuardModal && !nrState.els.newGuardModal.classList.contains('hidden'));
  document.body.classList.toggle('nr-modal-open', rowOpen || modifyOpen || newGuardOpen);
}

function highlightActiveRow(index) {
  const tbody = nrState.els.tableBody;
  if (!tbody) return;
  Array.from(tbody.children).forEach((trEl, idx) => {
    trEl.classList.toggle('is-active', idx === index);
  });
}

function closeRowModal() {
  nrState.activeRowIndex = -1;
  highlightActiveRow(-1);
  if (nrState.els.rowModal) nrState.els.rowModal.classList.add('hidden');
  if (nrState.els.rowEditDetails) nrState.els.rowEditDetails.open = false;
  syncModalBodyLock();
}

function openRowModal(index) {
  if (index < 0 || index >= nrState.rows.length) return;
  nrState.activeRowIndex = index;
  highlightActiveRow(index);
  const row = nrState.rows[index];
  const sl = index + 1;

  if (nrState.els.rowSummary) {
    nrState.els.rowSummary.innerHTML = '';
    const line1 = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = `#${sl} · ${row.clock || '—'} — ${row.name || '—'}`;
    line1.appendChild(strong);
    const line2 = document.createElement('div');
    line2.style.fontSize = '0.74rem';
    line2.style.color = 'var(--text-muted)';
    line2.textContent = [row.rank || '—', row.remarks || ''].filter(Boolean).join(' · ');
    nrState.els.rowSummary.appendChild(line1);
    nrState.els.rowSummary.appendChild(line2);
  }

  if (nrState.els.rowEditClock) nrState.els.rowEditClock.value = row.clock || '';
  if (nrState.els.rowEditName) nrState.els.rowEditName.value = row.name || '';
  if (nrState.els.rowEditRank) nrState.els.rowEditRank.value = row.rank || '';
  if (nrState.els.rowEditRemarks) nrState.els.rowEditRemarks.value = row.remarks || '';

  // Dynamically render inputs for active optional columns (other than remarks)
  if (nrState.els.rowExtraFields) {
    nrState.els.rowExtraFields.innerHTML = '';
    const extraCols = getActiveColumnDefs().filter((c) => !c.mandatory && c.key !== 'remarks');
    extraCols.forEach((col) => {
      const lbl = document.createElement('label');
      lbl.className = 'nr-field';
      const span = document.createElement('span');
      span.className = 'nr-field-lbl';
      span.textContent = col.label;
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'nr-input' + (col.isText ? ' mono-input' : '');
      inp.setAttribute('data-nr-extra-key', col.key);
      inp.value = getRowCellValue(row, col.key, index);
      inp.placeholder = col.label;
      lbl.appendChild(span);
      lbl.appendChild(inp);
      nrState.els.rowExtraFields.appendChild(lbl);
    });
  }

  if (nrState.els.rowUpBtn) nrState.els.rowUpBtn.disabled = index === 0;
  if (nrState.els.rowDownBtn) nrState.els.rowDownBtn.disabled = index >= nrState.rows.length - 1;
  if (nrState.els.rowEditDetails) nrState.els.rowEditDetails.open = false;

  if (nrState.els.rowModal) {
    nrState.els.rowModal.classList.remove('hidden');
    nrState.els.rowModal.scrollTop = 0;
  }
  syncModalBodyLock();
}

function handleRowDelete() {
  const idx = nrState.activeRowIndex;
  if (idx < 0 || idx >= nrState.rows.length) {
    closeRowModal();
    return;
  }
  const removed = nrState.rows[idx];
  closeRowModal();
  deleteRow(idx);
  const localMsg = tr('nr.rowDeletedOk', 'Deleted row #{sl} ({clock}) from list.', {
    sl: idx + 1,
    clock: removed.clock || removed.name || '—'
  });
  showBanner('info', localMsg);
  if (nrState.rows.length > 0) {
    queueRealtimeSheetSync(
      tr('nr.rowDeleteSyncedOk', 'Deleted row #{sl} and updated Google Sheet.', { sl: idx + 1 }),
      true
    );
  }
}

function handleRowSaveEdit() {
  const idx = nrState.activeRowIndex;
  if (idx < 0 || idx >= nrState.rows.length) {
    closeRowModal();
    return;
  }
  const prev = nrState.rows[idx];
  const updated = {
    clock: String(nrState.els.rowEditClock ? nrState.els.rowEditClock.value : '').trim(),
    name: String(nrState.els.rowEditName ? nrState.els.rowEditName.value : '').trim(),
    rank: String(nrState.els.rowEditRank ? nrState.els.rowEditRank.value : '').trim(),
    remarks: String(nrState.els.rowEditRemarks ? nrState.els.rowEditRemarks.value : ''),
    extra: { ...(prev && prev.extra ? prev.extra : {}) }
  };
  if (nrState.els.rowExtraFields) {
    nrState.els.rowExtraFields.querySelectorAll('[data-nr-extra-key]').forEach((inp) => {
      const k = inp.getAttribute('data-nr-extra-key');
      if (k) setRowCellValue(updated, k, inp.value);
    });
  }
  nrState.rows[idx] = updated;
  arrangeNominalRollRows();
  const sortedIdx = nrState.rows.indexOf(updated);
  const displaySl = sortedIdx >= 0 ? sortedIdx + 1 : idx + 1;
  saveDraft();
  renderColumnsPicker();
  renderRows();
  closeRowModal();
  showBanner('success', tr('nr.rowUpdatedOk', 'Updated row #{sl}.', { sl: displaySl }));
  queueRealtimeSheetSync(
    tr('nr.rowSyncedOk', 'Updated row #{sl} and saved to server.', { sl: displaySl }),
    true
  );
}

function handleRowMove(delta) {
  const idx = nrState.activeRowIndex;
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= nrState.rows.length) return;
  moveRow(idx, delta);
  openRowModal(target);
  queueRealtimeSheetSync(tr('nr.rowMovedSyncedOk', 'Updated row order in Google Sheet.'), false);
}

function resetDeleteArm() {
  nrState.deleteArmed = false;
  if (nrState.deleteTimer) clearTimeout(nrState.deleteTimer);
  if (nrState.els.modifyDeleteBtn) nrState.els.modifyDeleteBtn.classList.remove('is-armed');
  if (nrState.els.modifyDeleteLabel) {
    nrState.els.modifyDeleteLabel.textContent = tr('nr.deleteSaved', 'Delete');
  }
}

function setModifyError(msg) {
  const el = nrState.els.modifyError;
  if (!el) return;
  const clean = String(msg || '').trim();
  if (!clean) {
    el.classList.add('hidden');
    el.textContent = '';
  } else {
    el.classList.remove('hidden');
    el.textContent = clean;
  }
}

function setModifyBusy(busy) {
  nrState.modifyBusy = Boolean(busy);
  if (nrState.els.modifySaveBtn) nrState.els.modifySaveBtn.disabled = nrState.modifyBusy;
  if (nrState.els.modifyDeleteBtn) nrState.els.modifyDeleteBtn.disabled = nrState.modifyBusy;
  if (nrState.els.modifyCloseBtn) nrState.els.modifyCloseBtn.disabled = nrState.modifyBusy;
  if (nrState.els.modifyName) nrState.els.modifyName.disabled = nrState.modifyBusy;
  if (nrState.els.modifyAddress) nrState.els.modifyAddress.disabled = nrState.modifyBusy;
}

function closeModifyModal() {
  resetDeleteArm();
  setModifyError('');
  nrState.modifySheetName = '';
  nrState.modifyOriginalName = '';
  if (nrState.els.modifyModal) {
    nrState.els.modifyModal.classList.add('hidden');
  }
  syncModalBodyLock();
}

async function openModifyModal(item) {
  if (!item || !item.sheetName) return;
  resetDeleteArm();
  setModifyError('');
  nrState.modifySheetName = item.sheetName;
  nrState.modifyOriginalName = item.clientName || item.sheetName.replace(/^NR\s*-\s*/i, '').trim();

  if (nrState.els.modifyName) nrState.els.modifyName.value = nrState.modifyOriginalName;
  if (nrState.els.modifyAddress) nrState.els.modifyAddress.value = '';
  if (nrState.els.modifyModal) {
    nrState.els.modifyModal.classList.remove('hidden');
    nrState.els.modifyModal.scrollTop = 0;
  }
  syncModalBodyLock();

  const backend = getBackendConfig();
  if (!backend) return;

  setModifyBusy(true);
  try {
    const res = await backend.callApi(backend.url, {
      action: 'nominalrollget',
      sheetName: item.sheetName
    });
    if (res && res.ok && res.record && nrState.modifySheetName === item.sheetName) {
      if (nrState.els.modifyName) {
        nrState.els.modifyName.value = String(res.record.clientName || nrState.modifyOriginalName);
      }
      if (nrState.els.modifyAddress) {
        nrState.els.modifyAddress.value = String(res.record.clientAddress || '');
      }
    }
  } catch (_) {
    // Keep pre-filled name if offline
  } finally {
    setModifyBusy(false);
    if (nrState.els.modifyName) nrState.els.modifyName.focus();
  }
}

async function handleModifySave() {
  const oldSheetName = nrState.modifySheetName;
  if (!oldSheetName) return;

  const newName = String(nrState.els.modifyName ? nrState.els.modifyName.value : '').trim();
  const newAddress = String(nrState.els.modifyAddress ? nrState.els.modifyAddress.value : '').trim();

  if (!newName) {
    setModifyError(tr('nr.clientRequired', 'Enter a Client Name before saving.'));
    if (nrState.els.modifyName) nrState.els.modifyName.focus();
    return;
  }

  const backend = getBackendConfig();
  if (!backend) {
    setModifyError(tr('nr.sheetNoUrl', 'Connect your Google Apps Script URL first.'));
    return;
  }

  setModifyError('');
  setModifyBusy(true);
  const todayIso = ensureTodayDate();

  try {
    // Fast rename/update action (updates A1:A3 and renames tab cleanly)
    let res = await backend.callApi(backend.url, {
      action: 'nominalrollmeta',
      sheetName: oldSheetName,
      clientName: newName,
      clientAddress: newAddress
    });

    // Seamless fallback if Apps Script hasn't been redeployed with nominalrollmeta yet
    if (res && !res.ok && res.code === 'UNKNOWN_ACTION') {
      const got = await backend.callApi(backend.url, {
        action: 'nominalrollget',
        sheetName: oldSheetName
      });
      if (!got || !got.ok || !got.record) {
        setModifyError((got && got.message) || tr('nr.modifyErr', 'Could not update client details.'));
        return;
      }
      const saved = await backend.callApi(backend.url, {
        action: 'nominalrollsave',
        clientName: newName,
        clientAddress: newAddress,
        updateDate: todayIso,
        ...(Array.isArray(got.record.columns) && got.record.columns.length
          ? { columns: got.record.columns }
          : {}),
        rows: got.record.rows || []
      });
      if (!saved || !saved.ok) {
        setModifyError((saved && saved.message) || tr('nr.modifyErr', 'Could not update client details.'));
        return;
      }
      if (saved.sheetName && saved.sheetName !== oldSheetName) {
        await backend.callApi(backend.url, {
          action: 'nominalrolldelete',
          sheetName: oldSheetName
        });
      }
      res = saved;
    }

    if (!res || !res.ok) {
      setModifyError((res && res.message) || tr('nr.modifyErr', 'Could not update client details.'));
      return;
    }

    if (nrState.selectedSheetName === oldSheetName) {
      nrState.selectedSheetName = res.sheetName || oldSheetName;
      nrState.clientName = newName;
      nrState.clientAddress = newAddress;
      syncHeaderInputs();
      saveDraft();
    }

    closeModifyModal();
    await loadSavedClients(true);
    showBanner('success', res.message || tr('nr.modifySavedOk', 'Updated client: {client}', { client: newName }));
    if (typeof nrState.deps.recordMasterlog === 'function') {
      nrState.deps.recordMasterlog({
        category: 'nominal_roll',
        module: 'Nominal Roll',
        action: 'Modify Nominal Roll Client',
        status: 'success',
        target: newName,
        details: `Updated client details for ${newName} (from ${oldSheetName}).`
      });
    }
  } catch (err) {
    setModifyError((err && err.message) || tr('nr.modifyErr', 'Could not update client details.'));
  } finally {
    setModifyBusy(false);
  }
}

async function handleModifyDelete() {
  const sheetName = nrState.modifySheetName;
  if (!sheetName) return;

  if (!nrState.deleteArmed) {
    nrState.deleteArmed = true;
    if (nrState.els.modifyDeleteBtn) nrState.els.modifyDeleteBtn.classList.add('is-armed');
    if (nrState.els.modifyDeleteLabel) {
      nrState.els.modifyDeleteLabel.textContent = tr('nr.deleteConfirm', 'Confirm');
    }
    if (nrState.deleteTimer) clearTimeout(nrState.deleteTimer);
    nrState.deleteTimer = setTimeout(resetDeleteArm, 3500);
    return;
  }

  resetDeleteArm();
  const backend = getBackendConfig();
  if (!backend) {
    setModifyError(tr('nr.sheetNoUrl', 'Connect your Google Apps Script URL first.'));
    return;
  }

  setModifyError('');
  setModifyBusy(true);
  try {
    const res = await backend.callApi(backend.url, {
      action: 'nominalrolldelete',
      sheetName
    });
    if (!res || !res.ok) {
      setModifyError((res && res.message) || tr('nr.deleteSheetErr', 'Could not delete saved Nominal Roll.'));
      return;
    }

    if (nrState.selectedSheetName === sheetName) {
      nrState.selectedSheetName = '';
    }
    closeModifyModal();
    await loadSavedClients(true);
    showBanner('info', res.message || tr('nr.deletedSheetOk', 'Deleted saved Nominal Roll.'));
    if (typeof nrState.deps.recordMasterlog === 'function') {
      nrState.deps.recordMasterlog({
        category: 'nominal_roll',
        module: 'Nominal Roll',
        action: 'Delete Saved Nominal Roll',
        status: 'success',
        target: sheetName,
        details: `Deleted tab ${sheetName}.`
      });
    }
  } catch (err) {
    setModifyError((err && err.message) || tr('nr.deleteSheetErr', 'Could not delete saved Nominal Roll.'));
  } finally {
    setModifyBusy(false);
  }
}

function renderSavedList() {
  const listEl = nrState.els.savedList;
  const refreshBtn = nrState.els.refreshSavedBtn;
  const newBtn = nrState.els.newClientBtn;

  if (refreshBtn) refreshBtn.disabled = nrState.busy || nrState.loadingSaved;
  if (newBtn) newBtn.disabled = nrState.busy;
  if (!listEl) return;

  listEl.innerHTML = '';

  if (nrState.loadingSaved && nrState.savedClients.length === 0) {
    const note = document.createElement('p');
    note.className = 'nr-empty-note';
    note.textContent = tr('nr.savedLoading', 'Loading saved clients...');
    listEl.appendChild(note);
    return;
  }

  if (nrState.savedClients.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'nr-empty-note';
    empty.textContent = tr('nr.savedEmptyList', 'No saved clients yet. Tap "New Client" to create your first Nominal Roll.');
    listEl.appendChild(empty);
    return;
  }

  nrState.savedClients.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'nr-client-row';
    row.setAttribute('role', 'listitem');

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'nr-client-open';
    openBtn.disabled = nrState.busy;

    const displayName = item.clientName || item.sheetName;
    const initials =
      displayName
        .replace(/^NR\s*-\s*/i, '')
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w.charAt(0).toUpperCase())
        .join('') || 'C';

    const badge = document.createElement('span');
    badge.className = 'nr-client-badge';
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = initials;

    const meta = document.createElement('div');
    meta.className = 'nr-client-meta';

    const title = document.createElement('span');
    title.className = 'nr-client-name';
    title.textContent = displayName;
    meta.appendChild(title);

    if (item.updateDate) {
      const sub = document.createElement('span');
      sub.className = 'nr-client-sub';
      sub.textContent = tr('nr.updatedLabel', 'Updated: {date}', { date: item.updateDate });
      meta.appendChild(sub);
    }

    const chev = document.createElement('span');
    chev.className = 'nr-client-chevron';
    chev.setAttribute('aria-hidden', 'true');
    chev.innerHTML =
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m9 18 6-6-6-6"/></svg>';

    openBtn.appendChild(badge);
    openBtn.appendChild(meta);
    openBtn.appendChild(chev);
    openBtn.addEventListener('click', () => void openSavedClient(item.sheetName));

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'nr-client-del';
    editBtn.disabled = nrState.busy;
    editBtn.title = tr('nr.modifyBtn', 'Modify');
    editBtn.setAttribute('aria-label', `${tr('nr.modifyBtn', 'Modify')} ${displayName}`);
    editBtn.innerHTML =
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
    editBtn.addEventListener('click', () => void openModifyModal(item));

    row.appendChild(openBtn);
    row.appendChild(editBtn);
    listEl.appendChild(row);
  });
}

function renderPreviewHeader() {
  const clientName = nrState.clientName.trim() || '—';
  const clientAddress = nrState.clientAddress.trim() || '—';
  const updateDate = formatDisplayDate(ensureTodayDate());
  if (nrState.els.previewClient) nrState.els.previewClient.textContent = clientName;
  if (nrState.els.previewAddress) nrState.els.previewAddress.textContent = clientAddress;
  if (nrState.els.previewDate) nrState.els.previewDate.textContent = updateDate;

  const hasRows = nrState.rows.length > 0;
  const hasClient = nrState.clientName.trim().length > 0;
  if (nrState.els.saveSheetBtn) nrState.els.saveSheetBtn.disabled = !hasRows || !hasClient || nrState.busy;
  if (nrState.els.shareBtn) nrState.els.shareBtn.disabled = !hasRows || nrState.busy;
  if (nrState.els.printBtn) nrState.els.printBtn.disabled = !hasRows || nrState.busy;
  if (nrState.els.downloadBtn) nrState.els.downloadBtn.disabled = !hasRows || nrState.busy;

  updateEditingLabel();
  renderSavedList();
}

function getSeededExtraFieldsForClock(rawClock, itemOverride = null) {
  const p = normalizeClockKeyPair(rawClock);
  const out = {};
  const cached = (p.exact && nrState.guardFieldsCache.get(p.exact)) || (p.stripped && nrState.guardFieldsCache.get(p.stripped));
  if (cached && typeof cached === 'object') {
    Object.assign(out, cached);
  }

  let dirItem = itemOverride;
  if (!dirItem && p.exact) {
    const appState = nrState.deps.appState;
    if (appState && appState.directoryByClock instanceof Map) {
      dirItem = appState.directoryByClock.get(p.exact) || appState.directoryByClock.get(p.stripped) || null;
    }
    if (!dirItem) {
      dirItem = getMasterEntries().find((e) => {
        const ep = normalizeClockKeyPair(e && e.clock);
        return ep.exact && (ep.exact === p.exact || ep.stripped === p.stripped);
      }) || null;
    }
  }
  if (dirItem) {
    if (dirItem.joiningDate && !out.joiningDate) out.joiningDate = String(dirItem.joiningDate).trim();
    if (typeof dirItem.pfActivated === 'boolean' && !out.pfActivated) {
      out.pfActivated = dirItem.pfActivated ? 'Yes' : 'No';
    }
    const appState = nrState.deps.appState;
    if (!out.pfActivated && appState && appState.pfActivatedSet instanceof Set) {
      if (appState.pfActivatedSet.has(rawClock) || (p.stripped && appState.pfActivatedSet.has(p.stripped))) {
        out.pfActivated = 'Yes';
      }
    }
  }
  return out;
}

function absorbGuardFieldEntries(rawClock, fieldPairs) {
  const p = normalizeClockKeyPair(rawClock);
  if (!p.exact || !Array.isArray(fieldPairs)) return;
  const map = { ...(nrState.guardFieldsCache.get(p.exact) || {}) };

  fieldPairs.forEach((fp) => {
    if (!fp) return;
    const val = String(fp.value == null ? '' : fp.value).trim();
    const def = ensureDynamicColumn(fp.key || fp.label, fp.label || fp.key);
    if (!def || def.mandatory) return;
    if (val) {
      nrState.discoveredKeys.add(def.key);
      if (!map[def.key] || fp.prefer) {
        map[def.key] = val;
      }
    }
  });

  nrState.guardFieldsCache.set(p.exact, map);
  if (p.stripped) nrState.guardFieldsCache.set(p.stripped, map);

  // Apply non-destructively to matching rows
  nrState.rows.forEach((row) => {
    const rp = normalizeClockKeyPair(row.clock);
    if (!rp.exact || (rp.exact !== p.exact && rp.stripped !== p.stripped)) return;
    if (!row.extra || typeof row.extra !== 'object') row.extra = {};
    Object.keys(map).forEach((k) => {
      if (k === 'remarks') {
        if (!String(row.remarks || '').trim() && map[k]) row.remarks = map[k];
      } else if (!String(row.extra[k] || '').trim() && map[k]) {
        row.extra[k] = map[k];
      }
    });
  });
}

async function fetchJsonGetUrl(apiUrl, params) {
  const url = new URL(apiUrl);
  Object.keys(params || {}).forEach((k) => {
    const v = params[k];
    if (v !== undefined && v !== null && String(v) !== '') {
      url.searchParams.set(k, String(v));
    }
  });
  const res = await fetch(url.toString(), { method: 'GET', cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

async function ensureRichFieldsLoaded(targetClocks = null, silent = true) {
  const backend = getBackendConfig();
  if (!backend) return;

  const list = Array.isArray(targetClocks)
    ? targetClocks
    : nrState.rows.map((r) => String(r.clock || '').trim()).filter(Boolean);

  // Also seed directory fields immediately (joiningDate, pfActivated)
  nrState.rows.forEach((row) => {
    const seeded = getSeededExtraFieldsForClock(row.clock);
    if (!row.extra || typeof row.extra !== 'object') row.extra = {};
    Object.keys(seeded).forEach((k) => {
      if (seeded[k]) nrState.discoveredKeys.add(k);
      if (!row.extra[k] && seeded[k]) row.extra[k] = seeded[k];
    });
  });

  const uniqueClocks = [];
  const seen = new Set();
  list.forEach((c) => {
    const p = normalizeClockKeyPair(c);
    if (!p.exact || seen.has(p.exact) || nrState.guardFieldsCache.has(p.exact)) return;
    seen.add(p.exact);
    uniqueClocks.push(c);
  });

  if (uniqueClocks.length === 0) {
    renderColumnsPicker();
    return;
  }

  nrState.fetchingFields = true;
  renderColumnsPicker();

  try {
    let handled = false;
    if (!nrState.nrFieldsUnsupported) {
      try {
        const res = await backend.callApi(backend.url, {
          action: 'nrguardfields',
          clocks: uniqueClocks
        });
        if (res && res.ok && res.guards && typeof res.guards === 'object') {
          if (Array.isArray(res.availableColumns)) {
            res.availableColumns.forEach((col) => {
              const def = ensureDynamicColumn(col.key || col.label, col.label || col.key);
              if (def && !def.mandatory) nrState.discoveredKeys.add(def.key);
            });
          }
          Object.keys(res.guards).forEach((clk) => {
            const gObj = res.guards[clk];
            if (gObj && Array.isArray(gObj.fields)) {
              absorbGuardFieldEntries(clk, gObj.fields);
            } else if (gObj && typeof gObj === 'object') {
              const pairs = Object.keys(gObj).map((k) => ({ key: k, label: k, value: gObj[k] }));
              absorbGuardFieldEntries(clk, pairs);
            }
          });
          handled = true;
        } else if (res && res.code === 'UNKNOWN_ACTION') {
          nrState.nrFieldsUnsupported = true;
        }
      } catch (_) {
        // Fallback below
      }
    }

    // Fallback to already-deployed `guardinfo` endpoint in small concurrent batches
    if (!handled) {
      const BATCH_SIZE = 4;
      for (let i = 0; i < uniqueClocks.length; i += BATCH_SIZE) {
        const slice = uniqueClocks.slice(i, i + BATCH_SIZE);
        await Promise.allSettled(
          slice.map(async (clk) => {
            try {
              const info = await fetchJsonGetUrl(backend.url, { action: 'guardinfo', clock: clk });
              if (info && info.ok && Array.isArray(info.fields) && info.fields.length) {
                absorbGuardFieldEntries(info.clock || clk, info.fields);
              }
              const p = normalizeClockKeyPair(clk);
              if (p.exact && !nrState.guardFieldsCache.has(p.exact)) {
                nrState.guardFieldsCache.set(p.exact, {});
              }
            } catch (_) {
              // Mark empty cache so we don't retry endlessly in same session
              const p = normalizeClockKeyPair(clk);
              if (p.exact && !nrState.guardFieldsCache.has(p.exact)) {
                nrState.guardFieldsCache.set(p.exact, {});
              }
            }
          })
        );
      }
    }

    saveDraft();
    renderRows();
    if (!silent) {
      showBanner('success', tr('nr.colsReady', '{count} optional fields available', { count: getColumnAvailabilityCount() }));
    }
  } finally {
    nrState.fetchingFields = false;
    renderColumnsPicker();
  }
}

function getColumnDataCount(colKey) {
  let count = 0;
  nrState.rows.forEach((row, idx) => {
    const val = getRowCellValue(row, colKey, idx);
    if (val) count++;
  });
  return count;
}

function getColumnAvailabilityCount() {
  const allDefs = getAllOptionalDefs();
  let count = 0;
  allDefs.forEach((d) => {
    if (d.primary || d.defaultOn || nrState.discoveredKeys.has(d.key) || getColumnDataCount(d.key) > 0) {
      count++;
    }
  });
  return count;
}

function applyColumnOrderChange(newOrder, msg) {
  nrState.columnOrder = normalizeColumnOrder(newOrder, nrState.selectedOptionalCols);
  nrState.selectedOptionalCols = nrState.columnOrder.filter((k) => !NR_MANDATORY_KEYS.includes(k));
  saveDraft();
  renderColumnsPicker();
  renderRows();
  if (msg) showBanner('success', msg);
  if (nrState.rows.length > 0 && nrState.clientName.trim()) {
    queueRealtimeSheetSync(tr('nr.colsSyncedOk', 'Updated columns & saved to server.'), false);
  }
}

function moveColumnByKey(colKey, delta) {
  const order = normalizeColumnOrder(nrState.columnOrder, nrState.selectedOptionalCols);
  const idx = order.indexOf(colKey);
  if (idx <= 0) return; // Never move Sl (index 0)
  const target = idx + delta;
  if (target < 1 || target >= order.length) return;
  const copy = order.slice();
  const [item] = copy.splice(idx, 1);
  copy.splice(target, 0, item);
  applyColumnOrderChange(copy, tr('nr.colsOrderMovedOk', 'Column order updated.'));
}

function reorderColumnBeforeTarget(sourceKey, targetKey) {
  if (!sourceKey || !targetKey || sourceKey === targetKey || sourceKey === 'sl' || targetKey === 'sl') return;
  const order = normalizeColumnOrder(nrState.columnOrder, nrState.selectedOptionalCols);
  const fromIdx = order.indexOf(sourceKey);
  const toIdx = order.indexOf(targetKey);
  if (fromIdx <= 0 || toIdx <= 0) return;
  const copy = order.slice();
  const [item] = copy.splice(fromIdx, 1);
  copy.splice(toIdx, 0, item);
  applyColumnOrderChange(copy, tr('nr.colsOrderMovedOk', 'Column order updated.'));
}

function toggleOptionalColumn(colKey) {
  const def = findOptionalDefByKey(colKey);
  if (!def || def.mandatory) return;
  const active = new Set(nrState.selectedOptionalCols || []);
  const turningOn = !active.has(def.key);
  if (turningOn) active.add(def.key);
  else active.delete(def.key);

  const nextOptionalList = Array.from(active);
  const nextOrder = normalizeColumnOrder(nrState.columnOrder, nextOptionalList);
  nrState.columnOrder = nextOrder;
  nrState.selectedOptionalCols = nextOrder.filter((k) => !NR_MANDATORY_KEYS.includes(k));
  saveDraft();
  renderColumnsPicker();
  renderRows();
  if (turningOn) {
    void ensureRichFieldsLoaded(null, true);
  }
  showBanner('success', tr('nr.colsUpdatedOk', 'Column updated: {label}', { label: def.label }));
  if (nrState.rows.length > 0 && nrState.clientName.trim()) {
    queueRealtimeSheetSync(tr('nr.colsSyncedOk', 'Updated columns & saved to server.'), false);
  }
}

function resetColumnsToDefault() {
  nrState.selectedOptionalCols = [...NR_DEFAULT_OPTIONAL_KEYS];
  nrState.columnOrder = [...NR_MANDATORY_KEYS, ...NR_DEFAULT_OPTIONAL_KEYS];
  saveDraft();
  renderColumnsPicker();
  renderRows();
  showBanner('info', tr('nr.colsResetOk', 'Reset columns to default (Sl, Clock, Name, Rank, Remarks).'));
  if (nrState.rows.length > 0 && nrState.clientName.trim()) {
    queueRealtimeSheetSync(tr('nr.colsSyncedOk', 'Updated columns & saved to server.'), false);
  }
}

function renderColumnsOrderList() {
  const listEl = nrState.els.colsOrderList;
  if (!listEl) return;

  const activeCols = getActiveColumnDefs();
  listEl.innerHTML = '';

  activeCols.forEach((col, idx) => {
    const isSl = col.key === 'sl';
    const isMand = Boolean(col.mandatory);
    const item = document.createElement('div');
    item.className = 'nr-col-order-item' + (isSl ? ' is-fixed' : ' is-draggable');
    item.setAttribute('role', 'listitem');
    item.dataset.colKey = col.key;

    if (!isSl) {
      item.draggable = true;
      item.addEventListener('dragstart', (evt) => {
        nrState.dragColKey = col.key;
        item.classList.add('is-dragging');
        try {
          evt.dataTransfer.effectAllowed = 'move';
          evt.dataTransfer.setData('text/plain', col.key);
        } catch (_) {}
      });
      item.addEventListener('dragend', () => {
        nrState.dragColKey = '';
        item.classList.remove('is-dragging');
        listEl.querySelectorAll('.is-drag-over').forEach((n) => n.classList.remove('is-drag-over'));
      });
      item.addEventListener('dragover', (evt) => {
        if (!nrState.dragColKey || nrState.dragColKey === col.key) return;
        evt.preventDefault();
        item.classList.add('is-drag-over');
      });
      item.addEventListener('dragleave', () => {
        item.classList.remove('is-drag-over');
      });
      item.addEventListener('drop', (evt) => {
        evt.preventDefault();
        item.classList.remove('is-drag-over');
        const srcKey = nrState.dragColKey || (evt.dataTransfer && evt.dataTransfer.getData('text/plain')) || '';
        nrState.dragColKey = '';
        if (srcKey && srcKey !== col.key) {
          reorderColumnBeforeTarget(srcKey, col.key);
        }
      });
    }

    const pos = document.createElement('span');
    pos.className = 'nr-col-order-pos';
    pos.textContent = String(idx + 1);
    item.appendChild(pos);

    if (!isSl) {
      const grip = document.createElement('span');
      grip.className = 'nr-col-order-grip';
      grip.setAttribute('aria-hidden', 'true');
      grip.innerHTML =
        '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
      item.appendChild(grip);
    }

    const name = document.createElement('span');
    name.className = 'nr-col-order-name';
    name.textContent = col.label;
    item.appendChild(name);

    if (isSl) {
      const fixedTag = document.createElement('span');
      fixedTag.className = 'nr-col-order-tag';
      fixedTag.textContent = tr('nr.colsOrderFixed', 'Fixed');
      item.appendChild(fixedTag);
    } else {
      if (isMand) {
        const reqTag = document.createElement('span');
        reqTag.className = 'nr-col-order-tag';
        reqTag.textContent = tr('nr.colsMandatoryTag', 'Required');
        item.appendChild(reqTag);
      }

      const actions = document.createElement('div');
      actions.className = 'nr-col-order-actions';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'nr-col-order-btn';
      upBtn.disabled = idx <= 1;
      upBtn.title = tr('nr.colsOrderMoveUp', 'Move column earlier');
      upBtn.setAttribute('aria-label', `${col.label}: ${tr('nr.colsOrderMoveUp', 'Move column earlier')}`);
      upBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>';
      upBtn.addEventListener('click', () => moveColumnByKey(col.key, -1));

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'nr-col-order-btn';
      downBtn.disabled = idx >= activeCols.length - 1;
      downBtn.title = tr('nr.colsOrderMoveDown', 'Move column later');
      downBtn.setAttribute('aria-label', `${col.label}: ${tr('nr.colsOrderMoveDown', 'Move column later')}`);
      downBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
      downBtn.addEventListener('click', () => moveColumnByKey(col.key, 1));

      actions.appendChild(upBtn);
      actions.appendChild(downBtn);

      if (!isMand) {
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'nr-col-order-btn is-remove';
        rmBtn.title = tr('nr.remove', 'Remove');
        rmBtn.setAttribute('aria-label', `${tr('nr.remove', 'Remove')} ${col.label}`);
        rmBtn.innerHTML =
          '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
        rmBtn.addEventListener('click', () => toggleOptionalColumn(col.key));
        actions.appendChild(rmBtn);
      }

      item.appendChild(actions);
    }

    listEl.appendChild(item);
  });
}

function renderColumnsPicker() {
  const mandBox = nrState.els.colsMandatory;
  const optBox = nrState.els.colsOptional;
  const statusEl = nrState.els.colsStatus;
  if (!mandBox || !optBox) return;

  mandBox.innerHTML = '';
  NR_MANDATORY_DEFS.forEach((def) => {
    const chip = document.createElement('span');
    chip.className = 'nr-col-chip is-mandatory';
    chip.innerHTML =
      '<span class="nr-col-chip-icon" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>' +
      '</span>';
    const txt = document.createElement('span');
    txt.textContent = def.label;
    chip.appendChild(txt);
    mandBox.appendChild(chip);
  });

  const activeSet = new Set(nrState.selectedOptionalCols || []);
  const totalRows = nrState.rows.length;

  // Order: Primary (Mobile#, DOB) first, then fields with data / active / defaultOn, then remaining discovered/catalog fields
  const allDefs = getAllOptionalDefs();
  const primaryDefs = allDefs.filter((d) => d.primary);
  const restDefs = allDefs.filter((d) => !d.primary);

  const restSorted = restDefs
    .map((def, idx) => {
      const dataCount = totalRows > 0 ? getColumnDataCount(def.key) : 0;
      const isSelected = activeSet.has(def.key);
      const isDiscovered = nrState.discoveredKeys.has(def.key);
      const tier = isSelected ? 0 : dataCount > 0 ? 1 : isDiscovered ? 2 : def.defaultOn ? 2 : 3;
      return { def, idx, dataCount, isSelected, isDiscovered, tier };
    })
    .sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.dataCount !== b.dataCount) return b.dataCount - a.dataCount;
      return a.idx - b.idx;
    });

  optBox.innerHTML = '';
  const appendOptChip = (def, dataCount, isSelected, isDiscovered) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      'nr-col-chip' +
      (def.primary ? ' is-primary' : '') +
      (isSelected ? ' is-active' : '') +
      (totalRows > 0 && !isSelected && dataCount === 0 && !def.primary && !def.defaultOn && !isDiscovered ? ' is-empty' : '');
    btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    btn.innerHTML =
      '<span class="nr-col-chip-icon" aria-hidden="true">' +
      (isSelected
        ? '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.7"><path d="m5 12 5 5L20 7"/></svg>'
        : '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>') +
      '</span>';
    const lbl = document.createElement('span');
    lbl.textContent = def.label;
    btn.appendChild(lbl);

    if (totalRows > 0 && dataCount > 0) {
      const cnt = document.createElement('span');
      cnt.className = 'nr-col-chip-count';
      cnt.textContent = `${dataCount}/${totalRows}`;
      btn.appendChild(cnt);
    }

    btn.addEventListener('click', () => toggleOptionalColumn(def.key));
    optBox.appendChild(btn);
  };

  primaryDefs.forEach((def) => {
    const dataCount = totalRows > 0 ? getColumnDataCount(def.key) : 0;
    appendOptChip(def, dataCount, activeSet.has(def.key), nrState.discoveredKeys.has(def.key));
  });
  restSorted.forEach((entry) => {
    appendOptChip(entry.def, entry.dataCount, entry.isSelected, entry.isDiscovered);
  });

  if (statusEl) {
    if (nrState.fetchingFields) {
      statusEl.textContent = tr('nr.colsLoading', 'Checking available data...');
      statusEl.classList.add('is-loading');
    } else {
      const avail = getColumnAvailabilityCount();
      statusEl.textContent = tr('nr.colsReady', '{count} optional fields available', { count: avail });
      statusEl.classList.remove('is-loading');
    }
  }
  renderColumnsOrderList();
}

function renderRows() {
  const thead = nrState.els.tableHead;
  const tbody = nrState.els.tableBody;
  const emptyNote = nrState.els.emptyNote;
  const tableWrap = nrState.els.tableWrap;
  if (!tbody) return;

  const activeCols = getActiveColumnDefs();

  if (thead) {
    thead.innerHTML = '';
    const headTr = document.createElement('tr');
    activeCols.forEach((col) => {
      const th = document.createElement('th');
      th.className = col.cls || 'nr-col-dynamic';
      th.textContent = col.label;
      headTr.appendChild(th);
    });
    thead.appendChild(headTr);
  }

  tbody.innerHTML = '';
  if (nrState.rows.length === 0) {
    if (emptyNote) emptyNote.classList.remove('hidden');
    if (tableWrap) tableWrap.classList.add('hidden');
    renderPreviewHeader();
    return;
  }

  if (emptyNote) emptyNote.classList.add('hidden');
  if (tableWrap) tableWrap.classList.remove('hidden');

  nrState.rows.forEach((row, idx) => {
    const trEl = document.createElement('tr');
    trEl.tabIndex = 0;
    trEl.setAttribute(
      'aria-label',
      `${idx + 1} ${row.clock || ''} ${row.name || ''}`.trim()
    );

    activeCols.forEach((col) => {
      const td = document.createElement('td');
      td.className = col.cls || 'nr-col-dynamic';
      td.textContent = getRowCellValue(row, col.key, idx);
      trEl.appendChild(td);
    });

    trEl.addEventListener('click', () => openRowModal(idx));
    trEl.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter' || evt.key === ' ') {
        evt.preventDefault();
        openRowModal(idx);
      }
    });

    tbody.appendChild(trEl);
  });

  renderPreviewHeader();
}

function getBackendConfig() {
  const url = typeof nrState.deps.getApiUrl === 'function' ? String(nrState.deps.getApiUrl() || '').trim() : '';
  const callApi = typeof nrState.deps.callApi === 'function' ? nrState.deps.callApi : null;
  if (!url || !callApi) {
    return null;
  }
  return { url, callApi };
}

async function loadSavedClients(silent = true) {
  const backend = getBackendConfig();
  if (!backend) {
    if (!silent) {
      showBanner('error', tr('nr.sheetNoUrl', 'Server connection is not configured yet.'));
    }
    renderSavedList();
    return;
  }

  nrState.loadingSaved = true;
  renderSavedList();
  try {
    const res = await backend.callApi(backend.url, { action: 'nominalrolllist' });
    if (res && res.ok && Array.isArray(res.clients)) {
      nrState.savedClients = res.clients;
      if (!silent) {
        showBanner(
          'info',
          tr('nr.savedRefreshed', 'Loaded {count} saved client(s) from server.', {
            count: res.clients.length
          })
        );
      }
    } else if (!silent) {
      showBanner(
        'error',
        (res && res.message) || tr('nr.sheetErr', 'Could not connect to saved Nominal Rolls. Redeploy Apps Script if needed.')
      );
    }
  } catch (err) {
    if (!silent) {
      showBanner(
        'error',
        (err && err.message) || tr('nr.sheetErr', 'Could not connect to saved Nominal Rolls. Redeploy Apps Script if needed.')
      );
    }
  } finally {
    nrState.loadingSaved = false;
    renderSavedList();
  }
}

async function openSavedClient(sheetName) {
  if (!sheetName) return;
  const backend = getBackendConfig();
  if (!backend) {
    showBanner('error', tr('nr.sheetNoUrl', 'Server connection is not configured yet.'));
    return;
  }

  if (nrState.syncDebounceTimer) {
    clearTimeout(nrState.syncDebounceTimer);
    nrState.syncDebounceTimer = null;
  }
  nrState.syncQueuedMsg = null;
  setBusy(true);
  showBanner('info', tr('nr.loadingClient', 'Loading saved Nominal Roll...'));
  try {
    const res = await backend.callApi(backend.url, {
      action: 'nominalrollget',
      sheetName
    });
    if (!res || !res.ok || !res.record) {
      showBanner('error', (res && res.message) || tr('nr.loadClientErr', 'Failed to load saved client Nominal Roll.'));
      return;
    }

    const rec = res.record;
    nrState.selectedSheetName = rec.sheetName || sheetName;
    nrState.clientName = String(rec.clientName || '');
    nrState.clientAddress = String(rec.clientAddress || '');
    // Update Date is always today's date
    ensureTodayDate();

    // Restore columns & exact saved order from sheet header if present
    if (Array.isArray(rec.columns) && rec.columns.length > 0) {
      const restoredOrder = [];
      const restoredOpt = [];
      rec.columns.forEach((col) => {
        const keyOrLabel = typeof col === 'string' ? col : (col.key || col.label || '');
        const lbl = typeof col === 'string' ? col : (col.label || col.key || '');
        const def = ensureDynamicColumn(keyOrLabel, lbl);
        if (def && !restoredOrder.includes(def.key)) {
          restoredOrder.push(def.key);
          if (!def.mandatory) {
            restoredOpt.push(def.key);
            nrState.discoveredKeys.add(def.key);
          }
        }
      });
      nrState.selectedOptionalCols = restoredOpt;
      nrState.columnOrder = normalizeColumnOrder(restoredOrder, restoredOpt);
    } else {
      nrState.selectedOptionalCols = [...NR_DEFAULT_OPTIONAL_KEYS];
      nrState.columnOrder = [...NR_MANDATORY_KEYS, ...NR_DEFAULT_OPTIONAL_KEYS];
    }

    nrState.rows = Array.isArray(rec.rows)
      ? rec.rows.map((r) => {
          const rowObj = normalizeRowObject(r);
          // Remap any sheet-header keys in extra to canonical keys
          const mappedExtra = {};
          Object.keys(rowObj.extra || {}).forEach((k) => {
            const def = ensureDynamicColumn(k, k);
            if (def && !def.mandatory && def.key !== 'remarks') {
              mappedExtra[def.key] = rowObj.extra[k];
              nrState.discoveredKeys.add(def.key);
            } else if (def && def.key === 'remarks' && !rowObj.remarks) {
              rowObj.remarks = rowObj.extra[k];
            } else {
              mappedExtra[k] = rowObj.extra[k];
            }
          });
          rowObj.extra = mappedExtra;
          return rowObj;
        })
      : [];
    arrangeNominalRollRows();

    syncHeaderInputs();
    saveDraft();
    renderColumnsPicker();
    renderRows();
    setHeaderFieldsOpen(false);
    setStep('editor');
    showBanner('success', tr('nr.loadedClientOk', 'Loaded Nominal Roll for {client}.', { client: nrState.clientName }));
    void ensureRichFieldsLoaded(null, true);
  } catch (err) {
    showBanner('error', (err && err.message) || tr('nr.loadClientErr', 'Failed to load saved client Nominal Roll.'));
  } finally {
    setBusy(false);
  }
}

async function flushRealtimeSheetSync() {
  if (nrState.syncInFlight || nrState.busy) return;
  const queuedMsg = nrState.syncQueuedMsg;
  if (!queuedMsg) return;

  const clientName = nrState.clientName.trim();
  const backend = getBackendConfig();
  if (!clientName || nrState.rows.length === 0 || !backend) {
    nrState.syncQueuedMsg = null;
    return;
  }

  nrState.syncQueuedMsg = null;
  nrState.syncInFlight = true;
  showBanner('info', tr('nr.syncingSheet', 'Updating server...'));

  arrangeNominalRollRows();

  try {
    const res = await backend.callApi(backend.url, {
      action: 'nominalrollsave',
      clientName,
      clientAddress: nrState.clientAddress.trim(),
      updateDate: ensureTodayDate(),
      columns: buildColumnsPayload(),
      rows: buildRowsPayload()
    });

    const stillSameClient = nrState.clientName.trim() === clientName;
    if (res && res.ok) {
      const targetSheet = res.sheetName || (stillSameClient ? nrState.selectedSheetName : '');
      if (stillSameClient && res.sheetName) nrState.selectedSheetName = res.sheetName;
      const existing = targetSheet
        ? nrState.savedClients.find((c) => c.sheetName === targetSheet)
        : null;
      if (existing) {
        existing.clientName = res.clientName || clientName;
        if (res.updateDate) existing.updateDate = res.updateDate;
      }
      if (stillSameClient && !nrState.syncQueuedMsg) {
        showBanner('success', queuedMsg);
      }
    } else if (stillSameClient && !nrState.syncQueuedMsg) {
      showBanner(
        'error',
        (res && res.message) || tr('nr.rowSyncErr', 'Updated locally, but could not sync to server.')
      );
    }
  } catch (err) {
    if (nrState.clientName.trim() === clientName && !nrState.syncQueuedMsg) {
      showBanner(
        'error',
        (err && err.message) || tr('nr.rowSyncErr', 'Updated locally, but could not sync to server.')
      );
    }
  } finally {
    nrState.syncInFlight = false;
    if (nrState.syncQueuedMsg && !nrState.busy) {
      void flushRealtimeSheetSync();
    }
  }
}

function queueRealtimeSheetSync(successMessage, immediate = true) {
  const clientName = nrState.clientName.trim();
  if (!clientName || nrState.rows.length === 0 || !getBackendConfig()) return;

  nrState.syncQueuedMsg = String(successMessage || tr('nr.savedSheetOk', 'Saved Nominal Roll to server: {client}', { client: clientName }));
  if (nrState.syncDebounceTimer) {
    clearTimeout(nrState.syncDebounceTimer);
    nrState.syncDebounceTimer = null;
  }

  if (immediate) {
    void flushRealtimeSheetSync();
  } else {
    nrState.syncDebounceTimer = setTimeout(() => {
      nrState.syncDebounceTimer = null;
      void flushRealtimeSheetSync();
    }, 350);
  }
}

async function handleSaveToSheet() {
  const clientName = nrState.clientName.trim();
  if (!clientName) {
    setHeaderFieldsOpen(true);
    showBanner('error', tr('nr.clientRequired', 'Enter a Client Name before saving to server.'));
    if (nrState.els.clientName) nrState.els.clientName.focus();
    return;
  }
  if (nrState.rows.length === 0) {
    showBanner('error', tr('nr.emptySaveErr', 'Add at least one guard before saving to server.'));
    return;
  }

  const backend = getBackendConfig();
  if (!backend) {
    showBanner('error', tr('nr.sheetNoUrl', 'Server connection is not configured yet.'));
    return;
  }

  if (nrState.syncDebounceTimer) {
    clearTimeout(nrState.syncDebounceTimer);
    nrState.syncDebounceTimer = null;
  }
  nrState.syncQueuedMsg = null;

  arrangeNominalRollRows();
  setBusy(true);
  showBanner('info', tr('nr.savingSheet', 'Saving Nominal Roll to server...'));
  try {
    const res = await backend.callApi(backend.url, {
      action: 'nominalrollsave',
      clientName,
      clientAddress: nrState.clientAddress.trim(),
      updateDate: ensureTodayDate(),
      columns: buildColumnsPayload(),
      rows: buildRowsPayload()
    });
    if (!res || !res.ok) {
      showBanner('error', (res && res.message) || tr('nr.saveSheetErr', 'Could not save Nominal Roll to server.'));
      return;
    }

    nrState.selectedSheetName = res.sheetName || '';
    await loadSavedClients(true);
    showBanner(
      'success',
      res.message || tr('nr.savedSheetOk', 'Saved Nominal Roll to server: {client}', { client: clientName })
    );
    if (typeof nrState.deps.recordMasterlog === 'function') {
      nrState.deps.recordMasterlog({
        category: 'nominal_roll',
        module: 'Nominal Roll',
        action: 'Save Nominal Roll to Sheet',
        status: 'success',
        target: clientName,
        details: `Saved ${res.sheetName || clientName} (${nrState.rows.length} rows).`
      });
    }
  } catch (err) {
    showBanner('error', (err && err.message) || tr('nr.saveSheetErr', 'Could not save Nominal Roll to server.'));
  } finally {
    setBusy(false);
    if (nrState.syncQueuedMsg) {
      void flushRealtimeSheetSync();
    }
  }
}

function loadExcelJs() {
  if (window.ExcelJS && typeof window.ExcelJS.Workbook === 'function') {
    return Promise.resolve(window.ExcelJS);
  }
  if (!nrState.excelJsPromise) {
    nrState.excelJsPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = EXCELJS_CDN_URL;
      script.async = true;
      script.crossOrigin = 'anonymous';
      const timer = setTimeout(() => {
        reject(new Error('ExcelJS load timeout'));
      }, 9000);
      script.onload = () => {
        clearTimeout(timer);
        if (window.ExcelJS && typeof window.ExcelJS.Workbook === 'function') {
          resolve(window.ExcelJS);
        } else {
          reject(new Error('ExcelJS unavailable'));
        }
      };
      script.onerror = () => {
        clearTimeout(timer);
        reject(new Error('ExcelJS network error'));
      };
      document.head.appendChild(script);
    });
  }
  return nrState.excelJsPromise.catch((err) => {
    nrState.excelJsPromise = null;
    throw err;
  });
}

function getLogoDimensions(dataUrl) {
  return new Promise((resolve) => {
    if (!dataUrl) {
      resolve({ width: 96, height: 42 });
      return;
    }
    const img = new Image();
    const timer = setTimeout(() => resolve({ width: 96, height: 42 }), 2500);
    img.onload = () => {
      clearTimeout(timer);
      const nw = img.naturalWidth || 96;
      const nh = img.naturalHeight || 42;
      const maxH = 44;
      const maxW = 104;
      const scale = Math.min(maxW / nw, maxH / nh, 1);
      resolve({
        width: Math.max(24, Math.round(nw * scale)),
        height: Math.max(18, Math.round(nh * scale))
      });
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve({ width: 96, height: 42 });
    };
    img.src = dataUrl;
  });
}

function getLogoExt(dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(png|jpe?g|gif)/i);
  if (!m) return 'png';
  const raw = m[1].toLowerCase();
  return raw === 'jpg' ? 'jpeg' : raw;
}

function nrColIndexToLetter(colIdx1Based) {
  let n = colIdx1Based;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s || 'A';
}

async function buildExcelWithExcelJs() {
  const ExcelJS = await loadExcelJs();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'G4S Cumilla Dashboard';
  wb.created = new Date();

  const activeCols = getActiveColumnDefs();
  const dataColCount = activeCols.length;
  const lastDataColLetter = nrColIndexToLetter(dataColCount);
  const metaEndColLetter = nrColIndexToLetter(Math.max(1, dataColCount - 1));
  const extraColLetter = nrColIndexToLetter(dataColCount + 1);
  const isLandscape = dataColCount > 6;

  const usedRows = 5 + nrState.rows.length;
  const extraRowIdx = usedRows + 1; // Strictly 1 extra row

  const ws = wb.addWorksheet('Nominal Roll', {
    views: [{ state: 'frozen', ySplit: 5, activeCell: 'A6' }],
    pageSetup: {
      paperSize: 9,
      orientation: isLandscape ? 'landscape' : 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printArea: `A1:${lastDataColLetter}${usedRows}`,
      margins: { left: 0.35, right: 0.35, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 }
    }
  });

  // Dynamic data columns + strictly 1 extra compact column
  ws.columns = activeCols
    .map((c) => ({ key: c.key, width: c.excelWidth || 16 }))
    .concat([{ key: 'extra', width: 4 }]);

  const clientName = nrState.clientName.trim() || '—';
  const clientAddress = nrState.clientAddress.trim() || '—';
  const updateDate = formatDisplayDate(ensureTodayDate());

  const thinBorder = {
    top: { style: 'thin', color: { argb: 'FF94A3B8' } },
    left: { style: 'thin', color: { argb: 'FF94A3B8' } },
    bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
    right: { style: 'thin', color: { argb: 'FF94A3B8' } }
  };

  ws.mergeCells(`A1:${metaEndColLetter}1`);
  ws.mergeCells(`A2:${metaEndColLetter}2`);
  ws.mergeCells(`A3:${metaEndColLetter}3`);
  ws.mergeCells(`${lastDataColLetter}1:${lastDataColLetter}3`);

  ws.getCell('A1').value = `Client Name: ${clientName}`;
  ws.getCell('A2').value = `Client Address: ${clientAddress}`;
  ws.getCell('A3').value = `Update Date: ${updateDate}`;

  [1, 2, 3].forEach((r) => {
    const cell = ws.getCell(`A${r}`);
    cell.font = { name: 'Calibri', size: r === 1 ? 12 : 10.5, bold: r === 1, color: { argb: 'FF0F172A' } };
    cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    ws.getRow(r).height = r === 2 ? 22 : 19;
  });

  const logoCell = ws.getCell(`${lastDataColLetter}1`);
  logoCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
  logoCell.alignment = { horizontal: 'right', vertical: 'middle' };

  let logoDataUrl = '';
  try {
    if (typeof nrState.deps.loadLogoDataUrl === 'function') {
      logoDataUrl = await nrState.deps.loadLogoDataUrl();
    }
  } catch (_) {
    logoDataUrl = '';
  }

  if (logoDataUrl && logoDataUrl.startsWith('data:image/')) {
    try {
      const dims = await getLogoDimensions(logoDataUrl);
      const imageId = wb.addImage({
        base64: logoDataUrl,
        extension: getLogoExt(logoDataUrl)
      });
      ws.addImage(imageId, {
        tl: { col: Math.max(0, dataColCount - 0.85), row: 0.22 },
        ext: { width: dims.width, height: dims.height },
        editAs: 'oneCell'
      });
    } catch (_) {
      logoCell.value = 'G4S';
      logoCell.font = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FFD91B24' } };
    }
  } else {
    logoCell.value = 'G4S';
    logoCell.font = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FFD91B24' } };
  }

  ws.mergeCells(`A4:${lastDataColLetter}4`);
  const titleCell = ws.getCell('A4');
  titleCell.value = 'NOMINAL ROLL';
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FF0F172A' } };
  titleCell.alignment = { horizontal: 'left', vertical: 'middle' };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
  titleCell.border = {
    top: { style: 'medium', color: { argb: 'FF0F172A' } },
    left: { style: 'thin', color: { argb: 'FF0F172A' } },
    bottom: { style: 'thin', color: { argb: 'FF0F172A' } },
    right: { style: 'thin', color: { argb: 'FF0F172A' } }
  };
  ws.getRow(4).height = 24;

  const headerRow = ws.getRow(5);
  activeCols.forEach((col, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = col.label;
    cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      right: { style: 'thin', color: { argb: 'FF334155' } }
    };
  });
  headerRow.height = 24;

  nrState.rows.forEach((r, idx) => {
    const row = ws.getRow(6 + idx);
    const fillHex = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
    activeCols.forEach((col, c) => {
      const cell = row.getCell(c + 1);
      cell.value = col.key === 'sl' ? idx + 1 : getRowCellValue(r, col.key, idx);
      if (col.isText) cell.numFmt = '@';
      cell.font = { name: 'Calibri', size: 10, bold: c === 0, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillHex } };
      cell.alignment = {
        horizontal: 'left',
        vertical: 'middle',
        wrapText: true
      };
      cell.border = thinBorder;
    });
    row.height = 20;
  });

  // Keep strictly 1 extra compact blank row (no extra rows/cols beyond A1:{extraCol}{usedRows+1})
  ws.getRow(extraRowIdx).height = 20;
  ws.autoFilter = `A5:${lastDataColLetter}5`;
  void extraColLetter;

  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], { type: XLSX_MIME });
}

function buildExcelFallbackWithSheetJs() {
  const XLSX = window.XLSX;
  if (!XLSX || !XLSX.utils) {
    throw new Error(tr('nr.libMissing', 'Excel export library is not loaded yet. Please retry in a moment.'));
  }

  const activeCols = getActiveColumnDefs();
  const dataColCount = activeCols.length;
  const lastDataColLetter = nrColIndexToLetter(dataColCount);
  const extraColLetter = nrColIndexToLetter(dataColCount + 1);

  const clientName = nrState.clientName.trim() || '—';
  const clientAddress = nrState.clientAddress.trim() || '—';
  const updateDate = formatDisplayDate(ensureTodayDate());

  const makeBlankRow = (n) => Array.from({ length: n }, () => '');
  const r1 = makeBlankRow(dataColCount);
  r1[0] = `Client Name: ${clientName}`;
  r1[dataColCount - 1] = 'G4S';
  const r2 = makeBlankRow(dataColCount);
  r2[0] = `Client Address: ${clientAddress}`;
  const r3 = makeBlankRow(dataColCount);
  r3[0] = `Update Date: ${updateDate}`;
  const r4 = makeBlankRow(dataColCount);
  r4[0] = 'NOMINAL ROLL';
  const r5 = activeCols.map((c) => c.label);

  const aoa = [r1, r2, r3, r4, r5];

  nrState.rows.forEach((r, idx) => {
    aoa.push(activeCols.map((col) => (col.key === 'sl' ? idx + 1 : getRowCellValue(r, col.key, idx))));
  });

  const usedRows = aoa.length;
  const extraRowIdx = usedRows + 1; // Strictly 1 extra row
  aoa.push(makeBlankRow(dataColCount + 1)); // Strictly 1 extra row & 1 extra column

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!ref'] = `A1:${extraColLetter}${extraRowIdx}`;
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(0, dataColCount - 2) } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: Math.max(0, dataColCount - 2) } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: Math.max(0, dataColCount - 2) } },
    { s: { r: 0, c: dataColCount - 1 }, e: { r: 2, c: dataColCount - 1 } },
    { s: { r: 3, c: 0 }, e: { r: 3, c: dataColCount - 1 } }
  ];
  ws['!cols'] = activeCols.map((c) => ({ wch: c.excelWidth || 16 })).concat([{ wch: 4 }]);
  const rowMeta = [{ hpt: 20 }, { hpt: 22 }, { hpt: 20 }, { hpt: 24 }, { hpt: 24 }];
  for (let i = 0; i < nrState.rows.length; i++) rowMeta.push({ hpt: 20 });
  rowMeta.push({ hpt: 20 });
  ws['!rows'] = rowMeta;
  ws['!autofilter'] = { ref: `A5:${lastDataColLetter}5` };
  ws['!views'] = [{ state: 'frozen', ySplit: 5, activeCell: 'A6' }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Nominal Roll');
  const wbOut = XLSX.write(wb, { bookType: 'xlsx', type: 'array', cellStyles: true });
  return new Blob([wbOut], { type: XLSX_MIME });
}

function getExportFileName(format = nrState.exportFormat) {
  const clientSlug = safeFileSlug(nrState.clientName || 'Client');
  const dateSlug = safeFileSlug(ensureTodayDate());
  const ext = format === 'excel' ? 'xlsx' : 'pdf';
  return `Nominal_Roll_${clientSlug}_${dateSlug}.${ext}`;
}

function triggerBrowserDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function downloadBlob(blob, fileName, mimeType = XLSX_MIME) {
  if (window.AndroidBlobBridge && typeof window.AndroidBlobBridge.saveBase64File === 'function') {
    const reader = new FileReader();
    reader.onloadend = () => {
      try {
        window.AndroidBlobBridge.saveBase64File(String(reader.result || ''), fileName, mimeType);
      } catch (_) {
        triggerBrowserDownload(blob, fileName);
      }
    };
    reader.onerror = () => triggerBrowserDownload(blob, fileName);
    reader.readAsDataURL(blob);
    return;
  }
  triggerBrowserDownload(blob, fileName);
}

async function generateExcelBlob() {
  try {
    return await buildExcelWithExcelJs();
  } catch (_) {
    return buildExcelFallbackWithSheetJs();
  }
}

async function buildPdfWithJsPdf(pdfTask = null) {
  if (!window.jspdf || typeof window.jspdf.jsPDF !== 'function') {
    throw new Error(tr('nr.pdfLibMissing', 'PDF export library is still loading. Please retry in a moment.'));
  }

  const pdfProg = window.G4SPdfProgress;
  if (pdfTask) {
    pdfTask.throwIfCancelled();
    pdfTask.update(14, 'Loading branch logo & columns...');
  }
  if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
  if (pdfTask) pdfTask.throwIfCancelled();

  const activeCols = getActiveColumnDefs();
  const isLandscape = activeCols.length > 6;

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({
    orientation: isLandscape ? 'landscape' : 'portrait',
    unit: 'pt',
    format: 'a4',
    compress: true
  });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 28;
  const usableW = pageW - marginX * 2;
  const bottomLimit = pageH - 36;

  const clientName = nrState.clientName.trim() || '—';
  const clientAddress = nrState.clientAddress.trim() || '—';
  const updateDate = formatDisplayDate(ensureTodayDate());

  let logoDataUrl = '';
  try {
    if (typeof nrState.deps.loadLogoDataUrl === 'function') {
      logoDataUrl = await nrState.deps.loadLogoDataUrl();
    }
  } catch (_) {
    logoDataUrl = '';
  }
  if (pdfTask) pdfTask.throwIfCancelled();

  let logoDims = { width: 76, height: 32 };
  if (logoDataUrl && logoDataUrl.startsWith('data:image/')) {
    const rawDims = await getLogoDimensions(logoDataUrl);
    const scale = Math.min(82 / rawDims.width, 36 / rawDims.height, 1);
    logoDims = {
      width: Math.max(24, Math.round(rawDims.width * scale)),
      height: Math.max(16, Math.round(rawDims.height * scale))
    };
  }
  if (pdfTask) pdfTask.throwIfCancelled();

  // Dynamic column widths scaled proportionally to fit usable page width
  const rawWidths = activeCols.map((c) => c.pdfWidth || 80);
  const rawTotal = rawWidths.reduce((s, w) => s + w, 0) || 1;
  const colWidths = rawWidths.map((w) => (w / rawTotal) * usableW);
  const headers = activeCols.map((c) => c.label);
  const headerFontSize = activeCols.length >= 9 ? 7.2 : activeCols.length >= 7 ? 7.8 : 8.6;
  const bodyFontSize = activeCols.length >= 9 ? 6.8 : activeCols.length >= 7 ? 7.5 : 8.3;

  const drawTableHeader = (y) => {
    const headH = 22;
    doc.setFillColor(15, 23, 42);
    doc.rect(marginX, y, usableW, headH, 'F');
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.5);
    doc.rect(marginX, y, usableW, headH, 'S');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(headerFontSize);
    doc.setTextColor(255, 255, 255);

    let x = marginX;
    headers.forEach((h, i) => {
      if (i > 0) {
        doc.setDrawColor(51, 65, 85);
        doc.line(x, y, x, y + headH);
      }
      const lines = doc.splitTextToSize(String(h), Math.max(colWidths[i] - 6, 12));
      doc.text(lines[0] || String(h), x + 4, y + 14);
      x += colWidths[i];
    });
    return y + headH;
  };

  const drawPageTop = () => {
    let y = 28;
    const logoReserve = 96;
    const metaMaxW = usableW - logoReserve;

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    const nameLines = doc.splitTextToSize(`Client Name: ${clientName}`, metaMaxW);
    doc.text(nameLines, marginX, y + 10);

    let metaY = y + 10 + nameLines.length * 13;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.2);
    const addrLines = doc.splitTextToSize(`Client Address: ${clientAddress}`, metaMaxW);
    doc.text(addrLines, marginX, metaY);
    metaY += addrLines.length * 12;

    doc.text(`Update Date: ${updateDate}`, marginX, metaY);
    metaY += 12;

    // Top-right G4S Logo on every page
    if (logoDataUrl && logoDataUrl.startsWith('data:image/')) {
      try {
        const fmt = getLogoExt(logoDataUrl).toUpperCase();
        doc.addImage(
          logoDataUrl,
          fmt === 'JPEG' ? 'JPEG' : 'PNG',
          marginX + usableW - logoDims.width,
          y,
          logoDims.width,
          logoDims.height
        );
      } catch (_) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(15);
        doc.setTextColor(217, 27, 36);
        doc.text('G4S', marginX + usableW, y + 16, { align: 'right' });
      }
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.setTextColor(217, 27, 36);
      doc.text('G4S', marginX + usableW, y + 16, { align: 'right' });
    }

    y = Math.max(metaY + 4, y + logoDims.height + 10);

    // NOMINAL ROLL banner
    const bannerH = 22;
    doc.setFillColor(226, 232, 240);
    doc.rect(marginX, y, usableW, bannerH, 'F');
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.8);
    doc.rect(marginX, y, usableW, bannerH, 'S');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('NOMINAL ROLL', marginX + 6, y + 15);
    y += bannerH + 4;

    return drawTableHeader(y);
  };

  let y = drawPageTop();
  const totalRows = nrState.rows.length;

  for (let idx = 0; idx < totalRows; idx += 1) {
    if (idx > 0 && idx % 15 === 0) {
      if (pdfTask) {
        pdfTask.throwIfCancelled();
        pdfTask.update(22 + Math.round((idx / totalRows) * 66), `Rendering guard ${idx}/${totalRows}...`);
      }
      if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
    }
    if (pdfTask) pdfTask.throwIfCancelled();

    const r = nrState.rows[idx];
    const cellValues = activeCols.map((col) => getRowCellValue(r, col.key, idx));

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(bodyFontSize);
    const wrappedCols = cellValues.map((val, c) => {
      if (!val) return [''];
      return doc.splitTextToSize(val, Math.max(colWidths[c] - 7, 12));
    });

    const maxLines = wrappedCols.reduce((m, lines) => Math.max(m, lines.length), 1);
    const lineH = Math.max(9.5, bodyFontSize + 2.4);
    const rowH = Math.max(17, maxLines * lineH + 6);

    if (y + rowH > bottomLimit) {
      doc.addPage();
      y = drawPageTop();
    }

    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX, y, usableW, rowH, 'F');
    }

    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.45);
    doc.rect(marginX, y, usableW, rowH, 'S');

    let x = marginX;
    wrappedCols.forEach((lines, c) => {
      if (c > 0) {
        doc.setDrawColor(148, 163, 184);
        doc.line(x, y, x, y + rowH);
      }
      doc.setFont('helvetica', c === 0 ? 'bold' : 'normal');
      doc.setFontSize(bodyFontSize);
      doc.setTextColor(15, 23, 42);
      lines.forEach((line, li) => {
        doc.text(String(line), x + 4, y + 11 + li * lineH);
      });
      x += colWidths[c];
    });

    y += rowH;
  }

  if (pdfTask) {
    pdfTask.throwIfCancelled();
    pdfTask.update(92, 'Finalizing A4 pages...');
  }
  if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();

  const totalPages = doc.internal.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text('G4S Nominal Roll', marginX, pageH - 16);
    doc.text(`Page ${p} of ${totalPages}`, marginX + usableW, pageH - 16, { align: 'right' });
  }

  return doc.output('blob');
}

function setBusy(busy) {
  nrState.busy = Boolean(busy);
  renderPreviewHeader();
}

function setExportFormat(format) {
  const next = format === 'excel' ? 'excel' : 'pdf';
  nrState.exportFormat = next;
  const group = nrState.els.formatGroup;
  if (group) {
    group.querySelectorAll('[data-format]').forEach((btn) => {
      const active = btn.getAttribute('data-format') === next;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });
  }
}

async function saveSheetOnExport(mode, clientName, clientAddress, updateDate, rowsSnapshot) {
  const backend = getBackendConfig();
  if (!clientName || !rowsSnapshot.length || !backend) {
    return { skipped: true };
  }

  try {
    const res = await backend.callApi(backend.url, {
      action: 'nominalrollsave',
      clientName,
      clientAddress,
      updateDate,
      columns: buildColumnsPayload(),
      rows: rowsSnapshot
    });
    if (res && res.ok) {
      if (res.sheetName) nrState.selectedSheetName = res.sheetName;
      await loadSavedClients(true);
      if (typeof nrState.deps.recordMasterlog === 'function') {
        nrState.deps.recordMasterlog({
          category: 'nominal_roll',
          module: 'Nominal Roll',
          action: 'Save Nominal Roll to Sheet',
          status: 'success',
          target: clientName,
          details: `Auto-saved ${res.sheetName || clientName} (${rowsSnapshot.length} rows) on ${mode}.`
        });
      }
      return { ok: true, res };
    }
    return { ok: false, message: (res && res.message) || '' };
  } catch (err) {
    return { ok: false, message: (err && err.message) || '' };
  }
}

async function handlePrintNominalRoll() {
  if (nrState.rows.length === 0) {
    showBanner('error', tr('nr.emptyErr', 'Add at least one guard before creating the file.'));
    return;
  }
  arrangeNominalRollRows();
  renderRows();

  const printSheet = nrState.els.printSheet;
  if (printSheet) {
    printSheet.replaceChildren();
    const doc = document.createElement('div');
    doc.className = 'nr-print-doc';

    const hdr = document.createElement('div');
    hdr.className = 'nr-print-header';
    const copy = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = 'NOMINAL ROLL';
    const cName = document.createElement('p');
    cName.textContent = `Client: ${nrState.clientName.trim() || '—'}`;
    const cAddr = document.createElement('p');
    cAddr.textContent = `Address: ${nrState.clientAddress.trim() || '—'}`;
    const cDate = document.createElement('p');
    cDate.textContent = `Update Date: ${formatDisplayDate(ensureTodayDate())} · Total Guards: ${nrState.rows.length}`;
    copy.append(title, cName, cAddr, cDate);

    const brand = document.createElement('div');
    brand.className = 'nr-print-brand';
    brand.textContent = 'G4S Cumilla Branch';
    hdr.append(copy, brand);

    const activeCols = getActiveColumnDefs();
    const tbl = document.createElement('table');
    tbl.className = 'nr-print-table';
    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    activeCols.forEach((c) => {
      const th = document.createElement('th');
      th.textContent = c.label;
      htr.appendChild(th);
    });
    thead.appendChild(htr);

    const tbody = document.createElement('tbody');
    nrState.rows.forEach((r, idx) => {
      const trEl = document.createElement('tr');
      activeCols.forEach((col) => {
        const td = document.createElement('td');
        td.textContent = getRowCellValue(r, col.key, idx) || '';
        trEl.appendChild(td);
      });
      tbody.appendChild(trEl);
    });
    tbl.append(thead, tbody);
    doc.append(hdr, tbl);
    printSheet.appendChild(doc);
  }

  const clientSlug = safeFileSlug(nrState.clientName || 'Client');
  const jobName = `Nominal_Roll_${clientSlug}_${safeFileSlug(ensureTodayDate())}`;

  if (typeof nrState.deps.recordMasterlog === 'function') {
    nrState.deps.recordMasterlog({
      category: 'nominal_roll',
      module: 'Nominal Roll',
      action: 'Print Nominal Roll',
      status: 'info',
      target: nrState.clientName.trim() || jobName,
      details: `Printed Nominal Roll (${nrState.rows.length} rows).`
    });
  }

  if (window.AndroidAppBridge && typeof window.AndroidAppBridge.printPage === 'function') {
    document.body.classList.add('print-nominal-roll');
    try {
      window.AndroidAppBridge.printPage(jobName);
      return;
    } catch (_) {
      // Fall through
    } finally {
      setTimeout(() => document.body.classList.remove('print-nominal-roll'), 1500);
    }
  }

  if (typeof window.print === 'function') {
    document.body.classList.add('print-nominal-roll');
    const cleanup = () => document.body.classList.remove('print-nominal-roll');
    window.addEventListener('afterprint', cleanup, { once: true });
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1200);
    }, 60);
    return;
  }

  await handleExport('download');
}

async function handleExport(mode) {
  if (nrState.rows.length === 0) {
    showBanner('error', tr('nr.emptyErr', 'Add at least one guard before creating the file.'));
    return;
  }

  arrangeNominalRollRows();
  renderRows();
  const format = nrState.exportFormat === 'excel' ? 'excel' : 'pdf';
  const mimeType = format === 'excel' ? XLSX_MIME : PDF_MIME;

  const clientName = nrState.clientName.trim();
  const backend = getBackendConfig();
  if (nrState.syncDebounceTimer) {
    clearTimeout(nrState.syncDebounceTimer);
    nrState.syncDebounceTimer = null;
  }
  nrState.syncQueuedMsg = null;

  // Start Google Sheet save immediately in parallel so Download & Share always save automatically
  // without delaying navigator.share() user-gesture activation on Android.
  const sheetSavePromise =
    clientName && backend
      ? saveSheetOnExport(
          mode,
          clientName,
          nrState.clientAddress.trim(),
          ensureTodayDate(),
          buildRowsPayload()
        )
      : null;

  setBusy(true);
  showBanner(
    'info',
    format === 'excel'
      ? tr('nr.generating', 'Generating Nominal Roll Excel...')
      : tr('nr.generatingPdf', 'Generating Nominal Roll PDF...')
  );

  const reportFinalBanner = async (actionMsg) => {
    if (!sheetSavePromise) {
      showBanner('success', actionMsg);
      return;
    }
    const saveOutcome = await sheetSavePromise;
    if (saveOutcome && saveOutcome.ok) {
      showBanner('success', tr('nr.exportAndSavedOk', '{actionMsg} & saved to server.', { actionMsg }));
    } else if (saveOutcome && saveOutcome.skipped) {
      showBanner('success', actionMsg);
    } else {
      showBanner('error', tr('nr.exportSheetFail', '{actionMsg} (could not save to server).', { actionMsg }));
    }
  };

  const pdfProg = window.G4SPdfProgress;
  const pdfTask = format === 'pdf' && pdfProg && typeof pdfProg.start === 'function'
    ? pdfProg.start({
        title: 'Nominal Roll A4 PDF',
        detail: mode === 'share' ? 'Preparing A4 layout to share...' : 'Preparing A4 layout...',
        initialPct: 12
      })
    : null;

  try {
    const blob = format === 'excel' ? await generateExcelBlob() : await buildPdfWithJsPdf(pdfTask);
    if (pdfTask) pdfTask.throwIfCancelled();
    const fileName = getExportFileName(format);
    if (pdfTask) pdfTask.finish(mode === 'share' ? 'Ready to Share!' : 'PDF Ready!');

    if (pdfProg && typeof pdfProg.deliverFile === 'function') {
      const outcome = await pdfProg.deliverFile({
        mode: mode === 'share' ? 'share' : 'download',
        blob,
        fileName,
        mimeType,
        title: 'Nominal Roll',
        text: `Nominal Roll — ${clientName || 'G4S'}`
      });
      const msg =
        outcome === 'shared'
          ? (format === 'excel'
              ? tr('nr.sharedOk', 'Shared Excel: {file}', { file: fileName })
              : tr('nr.sharedPdfOk', 'Shared PDF: {file}', { file: fileName }))
          : (format === 'excel'
              ? tr('nr.downloadedOk', 'Downloaded Excel: {file}', { file: fileName })
              : tr('nr.downloadedPdfOk', 'Downloaded PDF: {file}', { file: fileName }));
      await reportFinalBanner(msg);
    } else {
      downloadBlob(blob, fileName, mimeType);
      const downloadedMsg =
        format === 'excel'
          ? tr('nr.downloadedOk', 'Downloaded Excel: {file}', { file: fileName })
          : tr('nr.downloadedPdfOk', 'Downloaded PDF: {file}', { file: fileName });
      await reportFinalBanner(downloadedMsg);
    }

    if (typeof nrState.deps.recordMasterlog === 'function') {
      nrState.deps.recordMasterlog({
        category: 'nominal_roll',
        module: 'Nominal Roll',
        action:
          format === 'excel'
            ? mode === 'share'
              ? 'Share Nominal Roll Excel'
              : 'Download Nominal Roll Excel'
            : mode === 'share'
              ? 'Share Nominal Roll PDF'
              : 'Download Nominal Roll PDF',
        status: 'success',
        target: clientName || fileName,
        details: `Exported Nominal Roll (${nrState.rows.length} rows) as ${fileName}.`
      });
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      if (sheetSavePromise) {
        const saveOutcome = await sheetSavePromise;
        if (saveOutcome && saveOutcome.ok) {
          showBanner('success', tr('nr.savedSheetOk', 'Saved Nominal Roll to server: {client}', { client: clientName }));
        } else {
          showBanner('', '');
        }
      } else {
        showBanner('', '');
      }
      return;
    }
    if (sheetSavePromise) await sheetSavePromise;
    showBanner(
      'error',
      (err && err.message) ||
        (format === 'excel'
          ? tr('nr.exportErr', 'Failed to generate Excel file.')
          : tr('nr.pdfExportErr', 'Failed to generate PDF file.'))
    );
  } finally {
    if (pdfTask && !pdfTask.isCancelled()) pdfTask.finish();
    setBusy(false);
    if (nrState.syncQueuedMsg) {
      void flushRealtimeSheetSync();
    }
  }
}

async function ensureMasterClocksLoaded() {
  updateMasterStatus();
  if (getMasterEntries().length === 0 && typeof nrState.deps.loadDirectory === 'function') {
    try {
      await nrState.deps.loadDirectory();
    } catch (_) {
      // Ignore offline error
    }
    updateMasterStatus();
  }
  await loadUserSavedGuards();
}

export function refreshNominalRollLanguage() {
  if (!nrState.els.root) return;
  updateMasterStatus();
  renderColumnsPicker();
  renderRows();
  renderSavedList();
  updateEditingLabel();
  if (nrState.els.modifyDeleteLabel && !nrState.deleteArmed) {
    nrState.els.modifyDeleteLabel.textContent = tr('nr.deleteSaved', 'Delete');
  }
}

export function initNominalRollModule(deps = {}) {
  nrState.deps = { ...nrState.deps, ...deps };
  const root = $('tools-nominal-roll-view');
  if (!root) return;

  nrState.els = {
    root,
    banner: $('nr-banner'),
    bannerText: $('nr-banner-text'),
    pickerStep: $('nr-picker-step'),
    editorStep: $('nr-editor-step'),
    savedList: $('nr-saved-list'),
    refreshSavedBtn: $('nr-refresh-saved-btn'),
    newClientBtn: $('nr-new-client-btn'),
    allClientsBtn: $('nr-all-clients-btn'),
    editingLabel: $('nr-editing-label'),
    modifyModal: $('nr-modify-modal'),
    modifyCloseBtn: $('nr-modify-close-btn'),
    modifyName: $('nr-modify-name'),
    modifyAddress: $('nr-modify-address'),
    modifyError: $('nr-modify-error'),
    modifySaveBtn: $('nr-modify-save-btn'),
    modifyDeleteBtn: $('nr-modify-delete-btn'),
    modifyDeleteLabel: $('nr-modify-delete-label'),
    clientName: $('nr-client-name'),
    clientAddress: $('nr-client-address'),
    updateDate: $('nr-update-date'),
    clockSearch: $('nr-clock-search'),
    suggestions: $('nr-clock-suggestions'),
    masterStatus: $('nr-master-status'),
    addManualBtn: $('nr-add-manual-btn'),
    previewClient: $('nr-preview-client'),
    previewAddress: $('nr-preview-address'),
    previewDate: $('nr-preview-date'),
    headerToggleBtn: $('nr-header-toggle-btn'),
    headerFields: $('nr-header-fields'),
    colsMandatory: $('nr-cols-mandatory'),
    colsOptional: $('nr-cols-optional'),
    colsOrderList: $('nr-cols-order-list'),
    colsStatus: $('nr-cols-status'),
    colsResetBtn: $('nr-cols-reset-btn'),
    tableWrap: $('nr-table-wrap'),
    tableHead: $('nr-table-head'),
    tableBody: $('nr-table-body'),
    emptyNote: $('nr-empty-note'),
    saveSheetBtn: $('nr-save-sheet-btn'),
    formatGroup: $('nr-format-group'),
    shareBtn: $('nr-share-excel-btn'),
    printBtn: $('nr-print-btn'),
    downloadBtn: $('nr-download-excel-btn'),
    printSheet: $('nr-print-sheet'),
    rowModal: $('nr-row-modal'),
    rowCloseBtn: $('nr-row-close-btn'),
    rowCancelBtn: $('nr-row-cancel-btn'),
    rowDeleteBtn: $('nr-row-delete-btn'),
    rowSummary: $('nr-row-summary'),
    rowEditDetails: $('nr-row-edit-details'),
    rowEditClock: $('nr-row-edit-clock'),
    rowEditName: $('nr-row-edit-name'),
    rowEditRank: $('nr-row-edit-rank'),
    rowEditRemarks: $('nr-row-edit-remarks'),
    rowExtraFields: $('nr-row-extra-fields'),
    rowUpBtn: $('nr-row-up-btn'),
    rowDownBtn: $('nr-row-down-btn'),
    rowSaveBtn: $('nr-row-save-btn'),
    newGuardModal: $('nr-new-guard-modal'),
    ngCloseBtn: $('nr-ng-close-btn'),
    ngCancelBtn: $('nr-ng-cancel-btn'),
    ngSaveBtn: $('nr-ng-save-btn'),
    ngError: $('nr-ng-error'),
    ngClock: $('nr-ng-clock'),
    ngName: $('nr-ng-name'),
    ngDesignation: $('nr-ng-designation')
  };

  // Guarantee modals always sit directly under <body> so fixed positioning anchors to viewport
  if (nrState.els.modifyModal && nrState.els.modifyModal.parentElement !== document.body) {
    document.body.appendChild(nrState.els.modifyModal);
  }
  if (nrState.els.rowModal && nrState.els.rowModal.parentElement !== document.body) {
    document.body.appendChild(nrState.els.rowModal);
  }
  if (nrState.els.newGuardModal && nrState.els.newGuardModal.parentElement !== document.body) {
    document.body.appendChild(nrState.els.newGuardModal);
  }

  loadUserSavedGuardsCache();
  loadDraft();
  syncHeaderInputs();

  if (nrState.els.headerToggleBtn && nrState.els.headerFields) {
    nrState.els.headerToggleBtn.addEventListener('click', () => {
      const nextOpen = nrState.els.headerFields.classList.contains('hidden');
      setHeaderFieldsOpen(nextOpen);
      if (nextOpen) {
        renderColumnsPicker();
        void ensureRichFieldsLoaded(null, true);
        if (nrState.els.clientName) nrState.els.clientName.focus();
      }
    });
  }
  if (nrState.els.colsResetBtn) {
    nrState.els.colsResetBtn.addEventListener('click', resetColumnsToDefault);
  }

  if (nrState.els.refreshSavedBtn) {
    nrState.els.refreshSavedBtn.addEventListener('click', () => void loadSavedClients(false));
  }
  if (nrState.els.newClientBtn) {
    nrState.els.newClientBtn.addEventListener('click', startNewClient);
  }
  if (nrState.els.allClientsBtn) {
    nrState.els.allClientsBtn.addEventListener('click', () => {
      if (nrState.syncDebounceTimer) {
        clearTimeout(nrState.syncDebounceTimer);
        nrState.syncDebounceTimer = null;
        void flushRealtimeSheetSync();
      }
      showBanner('', '');
      closeModifyModal();
      closeRowModal();
      closeNewGuardModal();
      setStep('picker');
      void loadSavedClients(true);
    });
  }

  if (nrState.els.rowCloseBtn) nrState.els.rowCloseBtn.addEventListener('click', closeRowModal);
  if (nrState.els.rowCancelBtn) nrState.els.rowCancelBtn.addEventListener('click', closeRowModal);
  if (nrState.els.rowModal) {
    nrState.els.rowModal.addEventListener('click', (evt) => {
      if (evt.target === nrState.els.rowModal) closeRowModal();
    });
  }
  if (nrState.els.rowDeleteBtn) nrState.els.rowDeleteBtn.addEventListener('click', handleRowDelete);
  if (nrState.els.rowSaveBtn) nrState.els.rowSaveBtn.addEventListener('click', handleRowSaveEdit);
  if (nrState.els.rowEditRemarks) {
    nrState.els.rowEditRemarks.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter') {
        evt.preventDefault();
        handleRowSaveEdit();
      }
    });
  }
  if (nrState.els.rowUpBtn) nrState.els.rowUpBtn.addEventListener('click', () => handleRowMove(-1));
  if (nrState.els.rowDownBtn) nrState.els.rowDownBtn.addEventListener('click', () => handleRowMove(1));

  if (nrState.els.ngCloseBtn) nrState.els.ngCloseBtn.addEventListener('click', closeNewGuardModal);
  if (nrState.els.ngCancelBtn) nrState.els.ngCancelBtn.addEventListener('click', closeNewGuardModal);
  if (nrState.els.newGuardModal) {
    nrState.els.newGuardModal.addEventListener('click', (evt) => {
      if (evt.target === nrState.els.newGuardModal && !nrState.newGuardBusy) {
        closeNewGuardModal();
      }
    });
  }
  if (nrState.els.ngSaveBtn) {
    nrState.els.ngSaveBtn.addEventListener('click', () => void handleNewGuardSave());
  }
  if (nrState.els.ngDesignation) {
    nrState.els.ngDesignation.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter') {
        evt.preventDefault();
        void handleNewGuardSave();
      }
    });
  }

  if (nrState.els.modifyCloseBtn) {
    nrState.els.modifyCloseBtn.addEventListener('click', closeModifyModal);
  }
  if (nrState.els.modifyModal) {
    nrState.els.modifyModal.addEventListener('click', (evt) => {
      if (evt.target === nrState.els.modifyModal && !nrState.modifyBusy) {
        closeModifyModal();
      }
    });
  }
  if (nrState.els.modifySaveBtn) {
    nrState.els.modifySaveBtn.addEventListener('click', () => void handleModifySave());
  }
  if (nrState.els.modifyDeleteBtn) {
    nrState.els.modifyDeleteBtn.addEventListener('click', () => void handleModifyDelete());
  }

  document.addEventListener('keydown', (evt) => {
    if (evt.key !== 'Escape') return;
    if (nrState.els.newGuardModal && !nrState.els.newGuardModal.classList.contains('hidden') && !nrState.newGuardBusy) {
      closeNewGuardModal();
    } else if (nrState.els.rowModal && !nrState.els.rowModal.classList.contains('hidden')) {
      closeRowModal();
    } else if (nrState.els.modifyModal && !nrState.els.modifyModal.classList.contains('hidden') && !nrState.modifyBusy) {
      closeModifyModal();
    }
  });

  if (nrState.els.clientName) {
    nrState.els.clientName.addEventListener('input', () => {
      nrState.clientName = nrState.els.clientName.value;
      saveDraft();
      renderPreviewHeader();
    });
  }

  if (nrState.els.clientAddress) {
    nrState.els.clientAddress.addEventListener('input', () => {
      nrState.clientAddress = nrState.els.clientAddress.value;
      saveDraft();
      renderPreviewHeader();
    });
  }

  if (nrState.els.clockSearch) {
    nrState.els.clockSearch.addEventListener('input', () => {
      renderSuggestions(nrState.els.clockSearch.value);
    });
    nrState.els.clockSearch.addEventListener('focus', () => {
      void ensureMasterClocksLoaded();
      if (nrState.els.clockSearch.value.trim()) {
        renderSuggestions(nrState.els.clockSearch.value);
      }
    });
    document.addEventListener('click', (evt) => {
      if (!nrState.els.suggestions || nrState.els.suggestions.classList.contains('hidden')) return;
      if (evt.target === nrState.els.clockSearch || nrState.els.suggestions.contains(evt.target)) return;
      hideSuggestions();
    });
  }

  if (nrState.els.addManualBtn) {
    nrState.els.addManualBtn.addEventListener('click', openNewGuardModal);
  }
  if (nrState.els.formatGroup) {
    nrState.els.formatGroup.querySelectorAll('[data-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setExportFormat(btn.getAttribute('data-format'));
      });
    });
  }
  if (nrState.els.saveSheetBtn) {
    nrState.els.saveSheetBtn.addEventListener('click', () => void handleSaveToSheet());
  }
  if (nrState.els.shareBtn) {
    nrState.els.shareBtn.addEventListener('click', () => void handleExport('share'));
  }
  if (nrState.els.printBtn) {
    nrState.els.printBtn.addEventListener('click', () => void handlePrintNominalRoll());
  }
  if (nrState.els.downloadBtn) {
    nrState.els.downloadBtn.addEventListener('click', () => void handleExport('download'));
  }

  window.addEventListener('g4s:open-nominal-roll', () => {
    showBanner('', '');
    closeModifyModal();
    closeRowModal();
    closeNewGuardModal();
    setExportFormat('pdf');
    ensureTodayDate();
    setStep('picker');
    void ensureMasterClocksLoaded();
    void loadSavedClients(true);
    renderRows();
    renderPreviewHeader();
  });

  setExportFormat('pdf');
  setStep('picker');
  renderColumnsPicker();
  renderRows();
  renderPreviewHeader();
  updateMasterStatus();
}
