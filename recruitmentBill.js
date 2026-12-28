/**
 * Recruitment Bill Admin Module (recruitmentBill.js)
 * Builds monthly Recruitment Conveyance Bills using employee details from GuardsMaster,
 * computes Total Amount & Amount in Words, and exports screenshot-matched Excel (.xlsx)
 * and PDF (.pdf) reports with G4S branding and 4-party signature lines.
 */

const RB_DRAFT_KEY = 'g4s_recruitment_bill_draft_v1';
const RB_GM_CACHE_KEY = 'g4s_recruitment_bill_gm_cache_v1';
const EXCELJS_CDN_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF_MIME = 'application/pdf';

const RB_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const DEFAULT_HEADER_CONFIG = {
  statementTitle: 'Statement of Employee A/C number, Name & Amount',
  billCategory: 'Recruitment - Direct - GS',
  branchName: 'CUMILLA',
  bankHeaderName: 'Dutch Bangla Bank Ltd.',
  defaultRowBankName: 'Dutch Bangla Bank Limited',
  sheetTabName: 'DBBL'
};

const rbState = {
  exportFormat: 'excel', // 'excel' | 'pdf'
  statementTitle: DEFAULT_HEADER_CONFIG.statementTitle,
  billCategory: DEFAULT_HEADER_CONFIG.billCategory,
  branchName: DEFAULT_HEADER_CONFIG.branchName,
  bankHeaderName: DEFAULT_HEADER_CONFIG.bankHeaderName,
  defaultRowBankName: DEFAULT_HEADER_CONFIG.defaultRowBankName,
  sheetTabName: DEFAULT_HEADER_CONFIG.sheetTabName,
  billMonth: RB_MONTHS[new Date().getMonth()] || 'November',
  billYear: String(new Date().getFullYear()),
  rows: [],
  guardsMasterEntries: [],
  guardsMasterSource: '',
  hasBankColumnsInMaster: false,
  loadingMaster: false,
  activeRowIndex: -1,
  clearArmed: false,
  clearTimer: null,
  busy: false,
  excelJsPromise: null,
  deps: {
    appState: null,
    isAdminLoggedIn: () => false,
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

function $(id) {
  return document.getElementById(id);
}

function tr(key, fallback, vars) {
  const fn = rbState.deps && rbState.deps.t;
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

function showBanner(kind, message) {
  const banner = rbState.els.banner;
  const textEl = rbState.els.bannerText;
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

function safeFileSlug(text) {
  return (
    String(text || 'Recruitment_Bill')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'Recruitment_Bill'
  );
}

function sanitizeSheetTabName(raw) {
  const cleaned = String(raw || 'DBBL')
    .replace(/[\\/?*[\]:]/g, '')
    .trim()
    .slice(0, 31);
  return cleaned || 'DBBL';
}

function parseAmountValue(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : 0;
  }
  const s = String(raw ?? '')
    .replace(/,/g, '')
    .trim();
  if (!s) return 0;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
}

function formatMoney(num) {
  const val = parseAmountValue(num);
  return val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function integerToWords(num) {
  const n = Math.floor(Math.max(0, Number(num) || 0));
  if (n === 0) return 'Zero';

  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen'
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function underThousand(val) {
    const parts = [];
    if (val >= 100) {
      parts.push(`${ones[Math.floor(val / 100)]} Hundred`);
      val %= 100;
    }
    if (val >= 20) {
      parts.push(tens[Math.floor(val / 10)]);
      if (val % 10 > 0) parts.push(ones[val % 10]);
    } else if (val > 0) {
      parts.push(ones[val]);
    }
    return parts.join(' ');
  }

  const scales = [
    { value: 1000000000, label: 'Billion' },
    { value: 1000000, label: 'Million' },
    { value: 1000, label: 'Thousand' }
  ];

  let rem = n;
  const chunks = [];
  for (let i = 0; i < scales.length; i++) {
    if (rem >= scales[i].value) {
      const q = Math.floor(rem / scales[i].value);
      chunks.push(`${underThousand(q)} ${scales[i].label}`);
      rem %= scales[i].value;
    }
  }
  if (rem > 0) {
    chunks.push(underThousand(rem));
  }
  return chunks.join(' ').trim();
}

function amountToTakaWords(amount) {
  const rounded = Math.round(parseAmountValue(amount) * 100) / 100;
  const taka = Math.floor(rounded);
  const paisa = Math.round((rounded - taka) * 100);
  if (taka === 0 && paisa === 0) {
    return 'Zero Taka only';
  }
  let words = `${integerToWords(taka)} Taka`;
  if (paisa > 0) {
    words += ` and ${integerToWords(paisa)} Paisa`;
  }
  return `${words} only`;
}

function getMonthYearBadge() {
  const m = String(rbState.billMonth || '').trim() || 'November';
  const y = String(rbState.billYear || '').trim() || String(new Date().getFullYear());
  return `${m}, ${y}`;
}

function getBillHeadline() {
  const m = String(rbState.billMonth || '').trim() || 'November';
  const y = String(rbState.billYear || '').trim() || String(new Date().getFullYear());
  return `Recruitment Bill for the month of ${m} - ${y}`;
}

function getTotalAmount() {
  let sum = 0;
  rbState.rows.forEach((r) => {
    sum += parseAmountValue(r.amount);
  });
  return Math.round(sum * 100) / 100;
}

function syncAdminGate() {
  const isAdmin = Boolean(rbState.deps.isAdminLoggedIn && rbState.deps.isAdminLoggedIn());
  if (rbState.els.gate) rbState.els.gate.classList.toggle('hidden', isAdmin);
  if (rbState.els.authContent) rbState.els.authContent.classList.toggle('hidden', !isAdmin);
  return isAdmin;
}

function saveDraft() {
  try {
    localStorage.setItem(
      RB_DRAFT_KEY,
      JSON.stringify({
        statementTitle: rbState.statementTitle,
        billCategory: rbState.billCategory,
        branchName: rbState.branchName,
        bankHeaderName: rbState.bankHeaderName,
        defaultRowBankName: rbState.defaultRowBankName,
        sheetTabName: rbState.sheetTabName,
        billMonth: rbState.billMonth,
        billYear: rbState.billYear,
        rows: rbState.rows
      })
    );
  } catch (_) {}
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(RB_DRAFT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    if (parsed.statementTitle) rbState.statementTitle = String(parsed.statementTitle);
    if (parsed.billCategory) rbState.billCategory = String(parsed.billCategory);
    if (parsed.branchName) rbState.branchName = String(parsed.branchName);
    if (parsed.bankHeaderName) rbState.bankHeaderName = String(parsed.bankHeaderName);
    if (parsed.defaultRowBankName) rbState.defaultRowBankName = String(parsed.defaultRowBankName);
    if (parsed.sheetTabName) rbState.sheetTabName = String(parsed.sheetTabName);
    if (parsed.billMonth) rbState.billMonth = String(parsed.billMonth);
    if (parsed.billYear) rbState.billYear = String(parsed.billYear);
    if (Array.isArray(parsed.rows)) {
      rbState.rows = parsed.rows.map((r) => ({
        clock: String(r?.clock || '').trim(),
        name: String(r?.name || '').trim(),
        bankName: String(r?.bankName || '').trim(),
        accountNumber: String(r?.accountNumber || '').trim(),
        amount: r?.amount === '' || r?.amount === null || r?.amount === undefined ? '' : String(r.amount)
      }));
    }
  } catch (_) {}
}

function saveGuardsMasterCache(payload) {
  try {
    localStorage.setItem(
      RB_GM_CACHE_KEY,
      JSON.stringify({
        savedAt: Date.now(),
        source: payload.source || 'GuardsMaster',
        hasBankColumns: Boolean(payload.hasBankColumns),
        entries: Array.isArray(payload.entries) ? payload.entries : []
      })
    );
  } catch (_) {}
}

function loadGuardsMasterCache() {
  try {
    const raw = localStorage.getItem(RB_GM_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.entries) && parsed.entries.length > 0) {
      return parsed;
    }
  } catch (_) {}
  return null;
}

function normalizeMasterEntries(rawList) {
  const seen = new Set();
  const out = [];
  (Array.isArray(rawList) ? rawList : []).forEach((item) => {
    const clock = String(item?.clock || '').trim();
    if (!clock) return;
    const key = clock.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const name = String(item?.name || '').trim();
    const rank = String(item?.rank || '').trim();
    const bankName = String(item?.bankName || '').trim();
    const accountNumber = String(item?.accountNumber || '').trim();
    out.push({
      clock,
      clockLower: key,
      name,
      nameLower: name.toLowerCase(),
      rank,
      rankLower: rank.toLowerCase(),
      bankName,
      accountNumber,
      postingZone: String(item?.postingZone || '').trim(),
      phone: String(item?.phone || '').trim(),
      isInactive: Boolean(item?.isInactive)
    });
  });
  return out;
}

function getEffectiveMasterEntries() {
  if (rbState.guardsMasterEntries.length > 0) {
    return rbState.guardsMasterEntries;
  }
  const appDir = rbState.deps.appState && Array.isArray(rbState.deps.appState.directory)
    ? rbState.deps.appState.directory
    : [];
  if (appDir.length > 0) {
    return normalizeMasterEntries(appDir);
  }
  return [];
}

function updateMasterStatus() {
  const el = rbState.els.masterStatus;
  if (!el) return;
  const entries = getEffectiveMasterEntries();
  if (rbState.loadingMaster && entries.length === 0) {
    el.textContent = tr('rb.masterLoading', 'Loading GuardsMaster...');
    el.classList.add('is-loading');
    return;
  }
  if (entries.length > 0) {
    const activeCount = entries.filter((e) => e && !e.isInactive).length;
    el.textContent = tr('rb.masterReady', '{count} Guards ready', { count: activeCount });
    el.classList.remove('is-loading');
  } else {
    el.textContent = tr('rb.masterEmpty', 'Tap Refresh to load GuardsMaster');
    el.classList.remove('is-loading');
  }

  if (rbState.els.bankPendingNote) {
    const showPending = entries.length > 0 && !rbState.hasBankColumnsInMaster;
    rbState.els.bankPendingNote.classList.toggle('hidden', !showPending);
  }
}

async function fetchGuardsMasterForBill({ silentIfCached = false } = {}) {
  const apiUrl = typeof rbState.deps.getApiUrl === 'function' ? rbState.deps.getApiUrl() : '';
  if (!apiUrl) {
    if (typeof rbState.deps.loadDirectory === 'function') {
      await rbState.deps.loadDirectory();
    }
    updateMasterStatus();
    return getEffectiveMasterEntries().length > 0;
  }

  rbState.loadingMaster = true;
  updateMasterStatus();

  try {
    const sep = apiUrl.indexOf('?') === -1 ? '?' : '&';
    const resp = await fetch(`${apiUrl}${sep}action=recruitmentguardslist&_=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'follow'
    });
    if (resp.ok) {
      const json = await resp.json();
      if (json && json.ok && Array.isArray(json.entries)) {
        rbState.guardsMasterEntries = normalizeMasterEntries(json.entries);
        rbState.guardsMasterSource = json.source || 'GuardsMaster';
        rbState.hasBankColumnsInMaster = Boolean(json.hasBankColumns);
        saveGuardsMasterCache({
          source: rbState.guardsMasterSource,
          hasBankColumns: rbState.hasBankColumnsInMaster,
          entries: rbState.guardsMasterEntries
        });
        backfillMissingBankDetailsFromMaster();
        updateMasterStatus();
        return true;
      }
    }
  } catch (_) {
    // Fall back to existing pfdirectory loader below
  } finally {
    rbState.loadingMaster = false;
  }

  try {
    if (typeof rbState.deps.loadDirectory === 'function') {
      await rbState.deps.loadDirectory();
    }
    const appDir = rbState.deps.appState && rbState.deps.appState.directory;
    if (Array.isArray(appDir) && appDir.length > 0 && rbState.guardsMasterEntries.length === 0) {
      rbState.guardsMasterEntries = normalizeMasterEntries(appDir);
      rbState.guardsMasterSource = 'GuardsMaster';
    }
  } catch (_) {}

  const hasFallback = rbState.guardsMasterEntries.length > 0;
  if (!silentIfCached && !hasFallback) {
    showBanner('error', tr('rb.masterLoadErr', 'Could not load GuardsMaster tab. Check connection and try Refresh.'));
  }
  updateMasterStatus();
  return hasFallback;
}

function backfillMissingBankDetailsFromMaster() {
  if (rbState.rows.length === 0 || rbState.guardsMasterEntries.length === 0) return;
  const byClock = new Map();
  rbState.guardsMasterEntries.forEach((m) => {
    byClock.set(m.clockLower, m);
    const stripped = m.clock.replace(/^0+/, '') || '0';
    if (!byClock.has(stripped)) byClock.set(stripped, m);
  });

  let changed = false;
  rbState.rows.forEach((row) => {
    const c = String(row.clock || '').trim().toLowerCase();
    const stripped = c.replace(/^0+/, '') || '0';
    const match = byClock.get(c) || byClock.get(stripped);
    if (!match) return;
    if (!row.name && match.name) {
      row.name = match.name;
      changed = true;
    }
    if (!row.accountNumber && match.accountNumber) {
      row.accountNumber = match.accountNumber;
      changed = true;
    }
    if ((!row.bankName || row.bankName === rbState.defaultRowBankName) && match.bankName) {
      row.bankName = match.bankName;
      changed = true;
    }
  });
  if (changed) {
    saveDraft();
    renderRows();
  }
}

function syncHeaderInputs() {
  if (rbState.els.statementInput) rbState.els.statementInput.value = rbState.statementTitle;
  if (rbState.els.categoryInput) rbState.els.categoryInput.value = rbState.billCategory;
  if (rbState.els.branchInput) rbState.els.branchInput.value = rbState.branchName;
  if (rbState.els.bankHeaderInput) rbState.els.bankHeaderInput.value = rbState.bankHeaderName;
  if (rbState.els.defaultBankInput) rbState.els.defaultBankInput.value = rbState.defaultRowBankName;
  if (rbState.els.sheetTabInput) rbState.els.sheetTabInput.value = rbState.sheetTabName;
  if (rbState.els.monthSelect) rbState.els.monthSelect.value = rbState.billMonth;
  if (rbState.els.yearInput) rbState.els.yearInput.value = rbState.billYear;
}

function renderHeaderPreview() {
  if (rbState.els.prevStatement) {
    rbState.els.prevStatement.textContent = rbState.statementTitle || DEFAULT_HEADER_CONFIG.statementTitle;
  }
  if (rbState.els.prevCategory) {
    rbState.els.prevCategory.textContent = rbState.billCategory || DEFAULT_HEADER_CONFIG.billCategory;
  }
  if (rbState.els.prevBranch) {
    rbState.els.prevBranch.textContent = `Branch Name: ${rbState.branchName || 'CUMILLA'}`;
  }
  if (rbState.els.prevBank) {
    rbState.els.prevBank.textContent = `Bank Name : ${rbState.bankHeaderName || DEFAULT_HEADER_CONFIG.bankHeaderName}`;
  }
  if (rbState.els.prevMonthBadge) {
    rbState.els.prevMonthBadge.textContent = getMonthYearBadge();
  }
  if (rbState.els.prevHeadline) {
    rbState.els.prevHeadline.textContent = getBillHeadline();
  }
}

function setHeaderFieldsOpen(open) {
  const fields = rbState.els.headerFields;
  const btn = rbState.els.headerToggleBtn;
  if (!fields) return;
  const isOpen = Boolean(open);
  fields.classList.toggle('hidden', !isOpen);
  if (btn) btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
}

function updateSummaryPreview() {
  const total = getTotalAmount();
  const formattedTotal = formatMoney(total);
  const words = amountToTakaWords(total);
  const count = rbState.rows.length;

  if (rbState.els.totalCell) {
    rbState.els.totalCell.textContent = formattedTotal;
  }
  if (rbState.els.inWordPreview) {
    rbState.els.inWordPreview.textContent = `(In Word: ${words})`;
  }
  if (rbState.els.statCount) {
    rbState.els.statCount.textContent = String(count);
  }
  if (rbState.els.statTotal) {
    rbState.els.statTotal.textContent = formattedTotal;
  }
  if (rbState.els.statMonth) {
    rbState.els.statMonth.textContent = getMonthYearBadge();
  }

  const hasRows = count > 0;
  if (rbState.els.shareBtn) rbState.els.shareBtn.disabled = rbState.busy || !hasRows;
  if (rbState.els.printBtn) rbState.els.printBtn.disabled = rbState.busy || !hasRows;
  if (rbState.els.downloadBtn) rbState.els.downloadBtn.disabled = rbState.busy || !hasRows;
  if (rbState.els.clearBtn) rbState.els.clearBtn.disabled = rbState.busy || !hasRows;
}

function renderRows() {
  const tbody = rbState.els.tableBody;
  const wrap = rbState.els.tableWrap;
  const emptyNote = rbState.els.emptyNote;
  const footerBox = rbState.els.sheetFooter;
  if (!tbody) return;

  tbody.innerHTML = '';
  const hasRows = rbState.rows.length > 0;

  if (wrap) wrap.classList.toggle('hidden', !hasRows);
  if (footerBox) footerBox.classList.toggle('hidden', !hasRows);
  if (emptyNote) emptyNote.classList.toggle('hidden', hasRows);

  rbState.rows.forEach((row, idx) => {
    const trEl = document.createElement('tr');
    if (idx === rbState.activeRowIndex) trEl.classList.add('is-active');

    const tdSl = document.createElement('td');
    tdSl.className = 'rb-col-sl';
    tdSl.textContent = String(idx + 1);

    const tdClock = document.createElement('td');
    tdClock.className = 'rb-col-clock';
    tdClock.textContent = row.clock || '—';

    const tdName = document.createElement('td');
    tdName.className = 'rb-col-name';
    tdName.textContent = row.name || '—';

    const tdBank = document.createElement('td');
    tdBank.className = 'rb-col-bank';
    tdBank.textContent = row.bankName || rbState.defaultRowBankName || '—';

    const tdAc = document.createElement('td');
    tdAc.className = 'rb-col-ac';
    if (row.accountNumber) {
      tdAc.textContent = row.accountNumber;
    } else {
      tdAc.textContent = tr('rb.acPending', 'Pending');
      tdAc.classList.add('is-pending-ac');
    }

    const tdAmount = document.createElement('td');
    tdAmount.className = 'rb-col-amount';

    const amtInput = document.createElement('input');
    amtInput.type = 'number';
    amtInput.step = '0.01';
    amtInput.min = '0';
    amtInput.inputMode = 'decimal';
    amtInput.className = 'rb-inline-amt-input';
    amtInput.placeholder = '0.00';
    amtInput.setAttribute('aria-label', `Conveyance amount for ${row.name || row.clock || `Row ${idx + 1}`}`);
    amtInput.value = row.amount === '' ? '' : String(row.amount);

    amtInput.addEventListener('click', (e) => {
      e.stopPropagation();
    });
    amtInput.addEventListener('input', () => {
      rbState.rows[idx].amount = amtInput.value;
      saveDraft();
      updateSummaryPreview();
    });
    amtInput.addEventListener('blur', () => {
      const val = String(amtInput.value || '').trim();
      if (val !== '') {
        const parsed = parseAmountValue(val);
        rbState.rows[idx].amount = parsed.toFixed(2);
        amtInput.value = rbState.rows[idx].amount;
        saveDraft();
        updateSummaryPreview();
      }
    });

    tdAmount.appendChild(amtInput);

    trEl.appendChild(tdSl);
    trEl.appendChild(tdClock);
    trEl.appendChild(tdName);
    trEl.appendChild(tdBank);
    trEl.appendChild(tdAc);
    trEl.appendChild(tdAmount);

    trEl.addEventListener('click', () => {
      openRowModal(idx);
    });

    tbody.appendChild(trEl);
  });

  updateSummaryPreview();
}

function hideSuggestions() {
  if (rbState.els.suggestions) {
    rbState.els.suggestions.classList.add('hidden');
    rbState.els.suggestions.innerHTML = '';
  }
}

function addGuardFromMaster(item) {
  const clk = String(item.clock || '').trim();
  const name = String(item.name || '').trim();
  const bankName = String(item.bankName || rbState.defaultRowBankName || DEFAULT_HEADER_CONFIG.defaultRowBankName).trim();
  const accountNumber = String(item.accountNumber || '').trim();

  const existingIdx = rbState.rows.findIndex(
    (r) => String(r.clock || '').trim().toLowerCase() === clk.toLowerCase()
  );
  if (existingIdx >= 0) {
    showBanner('info', tr('rb.dupWarn', 'Clock {clock} is already in the bill.', { clock: clk }));
    if (rbState.els.clockSearch) rbState.els.clockSearch.value = '';
    hideSuggestions();
    const tbody = rbState.els.tableBody;
    const rowEl = tbody && tbody.children[existingIdx];
    const amtEl = rowEl && rowEl.querySelector('.rb-inline-amt-input');
    if (amtEl) amtEl.focus();
    return;
  }

  rbState.rows.push({
    clock: clk,
    name,
    bankName,
    accountNumber,
    amount: ''
  });

  if (rbState.els.clockSearch) rbState.els.clockSearch.value = '';
  hideSuggestions();
  saveDraft();
  renderRows();
  showBanner('success', tr('rb.addedGuard', 'Added {clock} — {name}', { clock: clk, name: name || 'Guard' }));

  const tbody = rbState.els.tableBody;
  const addedRow = tbody && tbody.lastElementChild;
  const amtEl = addedRow && addedRow.querySelector('.rb-inline-amt-input');
  if (amtEl) amtEl.focus();
}

function renderSuggestions(query) {
  const box = rbState.els.suggestions;
  if (!box) return;
  const q = String(query || '').trim().toLowerCase();
  const entries = getEffectiveMasterEntries();

  if (!q || entries.length === 0) {
    hideSuggestions();
    return;
  }

  const existingClocks = new Set(
    rbState.rows.map((r) => String(r.clock || '').trim().toLowerCase()).filter(Boolean)
  );

  const matches = [];
  for (let i = 0; i < entries.length && matches.length < 12; i++) {
    const item = entries[i];
    if (!item || item.isInactive) continue;
    if (
      item.clockLower.includes(q) ||
      item.nameLower.includes(q) ||
      item.rankLower.includes(q) ||
      (item.accountNumber && item.accountNumber.toLowerCase().includes(q))
    ) {
      matches.push(item);
    }
  }

  box.innerHTML = '';
  if (matches.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'nr-suggest-empty';
    empty.textContent = tr('rb.noMatch', 'No matching guard found in GuardsMaster.');
    box.appendChild(empty);
    box.classList.remove('hidden');
    return;
  }

  matches.forEach((item) => {
    const isAdded = existingClocks.has(item.clockLower);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nr-suggest-item' + (isAdded ? ' is-added' : '');

    const main = document.createElement('div');
    main.className = 'nr-suggest-main';

    const clkSpan = document.createElement('span');
    clkSpan.className = 'nr-suggest-clock';
    clkSpan.textContent = item.clock;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'nr-suggest-name';
    nameSpan.textContent = item.name || '—';

    main.appendChild(clkSpan);
    main.appendChild(nameSpan);

    const meta = document.createElement('span');
    meta.className = 'nr-suggest-meta';
    const metaLabel = isAdded
      ? tr('rb.alreadyAdded', 'Added')
      : (item.accountNumber ? item.accountNumber : (item.rank || 'Guard'));
    meta.textContent = metaLabel;

    btn.appendChild(main);
    btn.appendChild(meta);

    btn.addEventListener('click', () => {
      addGuardFromMaster(item);
    });

    box.appendChild(btn);
  });

  box.classList.remove('hidden');
}

function syncModalBodyLock() {
  const rowOpen = Boolean(rbState.els.rowModal && !rbState.els.rowModal.classList.contains('hidden'));
  document.body.classList.toggle('nr-modal-open', rowOpen);
}

function closeRowModal() {
  rbState.activeRowIndex = -1;
  if (rbState.els.rowModal) rbState.els.rowModal.classList.add('hidden');
  syncModalBodyLock();
  renderRows();
}

function openRowModal(index) {
  const isNew = index === -1;
  if (!isNew && (index < 0 || index >= rbState.rows.length)) return;
  rbState.activeRowIndex = index;

  const row = isNew
    ? {
        clock: '',
        name: '',
        bankName: rbState.defaultRowBankName || DEFAULT_HEADER_CONFIG.defaultRowBankName,
        accountNumber: '',
        amount: ''
      }
    : rbState.rows[index];

  if (rbState.els.rowModalTitle) {
    rbState.els.rowModalTitle.textContent = isNew
      ? tr('rb.modalAddTitle', 'Add Employee Row')
      : tr('rb.modalEditTitle', 'Edit Employee #{sl}', { sl: index + 1 });
  }
  if (rbState.els.rowClock) rbState.els.rowClock.value = row.clock || '';
  if (rbState.els.rowName) rbState.els.rowName.value = row.name || '';
  if (rbState.els.rowBank) rbState.els.rowBank.value = row.bankName || '';
  if (rbState.els.rowAc) rbState.els.rowAc.value = row.accountNumber || '';
  if (rbState.els.rowAmt) rbState.els.rowAmt.value = row.amount === '' ? '' : String(row.amount);

  if (rbState.els.rowUpBtn) rbState.els.rowUpBtn.classList.toggle('hidden', isNew);
  if (rbState.els.rowDownBtn) rbState.els.rowDownBtn.classList.toggle('hidden', isNew);
  if (rbState.els.rowDeleteBtn) rbState.els.rowDeleteBtn.classList.toggle('hidden', isNew);
  if (rbState.els.rowUpBtn) rbState.els.rowUpBtn.disabled = index <= 0;
  if (rbState.els.rowDownBtn) rbState.els.rowDownBtn.disabled = index >= rbState.rows.length - 1;

  if (rbState.els.rowModal) {
    rbState.els.rowModal.classList.remove('hidden');
    rbState.els.rowModal.scrollTop = 0;
  }
  syncModalBodyLock();
}

function handleRowModalSave() {
  const clock = String(rbState.els.rowClock?.value || '').trim();
  const name = String(rbState.els.rowName?.value || '').trim();
  const bankName = String(rbState.els.rowBank?.value || '').trim() || rbState.defaultRowBankName;
  const accountNumber = String(rbState.els.rowAc?.value || '').trim();
  const rawAmt = String(rbState.els.rowAmt?.value || '').trim();
  const amount = rawAmt === '' ? '' : parseAmountValue(rawAmt).toFixed(2);

  if (!clock && !name) {
    showBanner('error', tr('rb.rowReqErr', 'Enter at least Clock Number or Employee Name.'));
    return;
  }

  const entry = { clock, name, bankName, accountNumber, amount };
  if (rbState.activeRowIndex === -1) {
    rbState.rows.push(entry);
    showBanner('success', tr('rb.addedGuard', 'Added {clock} — {name}', { clock: clock || '—', name: name || 'Guard' }));
  } else if (rbState.activeRowIndex >= 0 && rbState.activeRowIndex < rbState.rows.length) {
    rbState.rows[rbState.activeRowIndex] = entry;
    showBanner('success', tr('rb.rowUpdated', 'Updated row #{sl}.', { sl: rbState.activeRowIndex + 1 }));
  }

  saveDraft();
  closeRowModal();
}

function handleRowModalMove(delta) {
  const idx = rbState.activeRowIndex;
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= rbState.rows.length) return;
  const copy = rbState.rows[idx];
  rbState.rows[idx] = rbState.rows[target];
  rbState.rows[target] = copy;
  rbState.activeRowIndex = target;
  saveDraft();
  openRowModal(target);
}

function handleRowModalDelete() {
  const idx = rbState.activeRowIndex;
  if (idx < 0 || idx >= rbState.rows.length) {
    closeRowModal();
    return;
  }
  const removed = rbState.rows.splice(idx, 1)[0];
  saveDraft();
  closeRowModal();
  showBanner('info', tr('rb.rowDeleted', 'Removed {clock} from bill.', { clock: removed?.clock || removed?.name || 'row' }));
}

function handleClearBill() {
  if (rbState.rows.length === 0) return;
  if (!rbState.clearArmed) {
    rbState.clearArmed = true;
    if (rbState.els.clearBtnLabel) {
      rbState.els.clearBtnLabel.textContent = tr('rb.confirmClearBtn', 'Tap Again to Clear');
    }
    if (rbState.clearTimer) clearTimeout(rbState.clearTimer);
    rbState.clearTimer = setTimeout(() => {
      rbState.clearArmed = false;
      if (rbState.els.clearBtnLabel) {
        rbState.els.clearBtnLabel.textContent = tr('rb.clearBtn', 'Clear List');
      }
    }, 4000);
    return;
  }

  rbState.clearArmed = false;
  if (rbState.clearTimer) clearTimeout(rbState.clearTimer);
  if (rbState.els.clearBtnLabel) {
    rbState.els.clearBtnLabel.textContent = tr('rb.clearBtn', 'Clear List');
  }
  rbState.rows = [];
  saveDraft();
  renderRows();
  showBanner('info', tr('rb.clearedOk', 'Cleared all rows from the Recruitment Bill.'));
}

function loadExcelJs() {
  if (window.ExcelJS && typeof window.ExcelJS.Workbook === 'function') {
    return Promise.resolve(window.ExcelJS);
  }
  if (rbState.excelJsPromise) return rbState.excelJsPromise;
  rbState.excelJsPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-exceljs-cdn="1"]');
    const timer = setTimeout(() => reject(new Error('ExcelJS load timeout')), 6500);
    const done = (ok, err) => {
      clearTimeout(timer);
      if (ok && window.ExcelJS && typeof window.ExcelJS.Workbook === 'function') {
        resolve(window.ExcelJS);
      } else {
        rbState.excelJsPromise = null;
        reject(err || new Error('ExcelJS unavailable'));
      }
    };
    if (existing) {
      existing.addEventListener('load', () => done(true), { once: true });
      existing.addEventListener('error', () => done(false, new Error('ExcelJS load error')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = EXCELJS_CDN_URL;
    script.async = true;
    script.dataset.exceljsCdn = '1';
    script.onload = () => done(true);
    script.onerror = () => done(false, new Error('ExcelJS network error'));
    document.head.appendChild(script);
  });
  return rbState.excelJsPromise;
}

function getLogoDimensions(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth || 160;
      const natH = img.naturalHeight || 80;
      const targetH = 38;
      const targetW = Math.max(40, Math.min(115, Math.round((natW / natH) * targetH)));
      resolve({ width: targetW, height: targetH });
    };
    img.onerror = () => resolve({ width: 78, height: 38 });
    img.src = dataUrl;
  });
}

function getLogoExt(dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(png|jpe?g|gif)/i);
  if (!m) return 'png';
  const raw = m[1].toLowerCase();
  return raw === 'jpg' ? 'jpeg' : raw;
}

async function buildRecruitmentExcelWithExcelJs() {
  const ExcelJS = await loadExcelJs();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'G4S Cumilla Dashboard';
  wb.created = new Date();

  const tabName = sanitizeSheetTabName(rbState.sheetTabName);
  const dataCount = rbState.rows.length;
  const headerRowNum = 7;
  const dataStartRow = 8;
  const dataEndRow = dataStartRow + dataCount - 1;
  const totalRowNum = dataEndRow + 1;
  const inWordRowNum = totalRowNum + 3;
  const sigTopLineRow = inWordRowNum + 5;
  const sigTopLabelRow = sigTopLineRow + 1;
  const sigBotLineRow = sigTopLabelRow + 4;
  const sigBotLabelRow = sigBotLineRow + 1;
  const sigBotSubRow = sigBotLabelRow + 1; // Last used content row
  const extraRow1 = sigBotSubRow + 1;
  const extraRow2 = sigBotSubRow + 2;

  const ws = wb.addWorksheet(tabName, {
    views: [{ state: 'frozen', ySplit: 7, activeCell: 'A8' }],
    pageSetup: {
      paperSize: 9,
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
      printArea: `A1:F${sigBotSubRow}`,
      margins: { left: 0.35, right: 0.35, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 }
    }
  });

  // Columns A:F matching screenshot + 1 extra compact column (Col G)
  ws.columns = [
    { key: 'sl', width: 6.5 },
    { key: 'clock', width: 11.5 },
    { key: 'name', width: 28 },
    { key: 'bank', width: 27 },
    { key: 'ac', width: 22 },
    { key: 'amount', width: 19 },
    { key: 'extra', width: 4 }
  ];

  const thinBlack = { style: 'thin', color: { argb: 'FF1E293B' } };
  const boxBorder = { top: thinBlack, left: thinBlack, bottom: thinBlack, right: thinBlack };

  // Row 1: Top logo area (F1)
  ws.getRow(1).height = 38;
  let logoDataUrl = '';
  try {
    if (typeof rbState.deps.loadLogoDataUrl === 'function') {
      logoDataUrl = await rbState.deps.loadLogoDataUrl();
    }
  } catch (_) {}

  if (logoDataUrl && logoDataUrl.startsWith('data:image/')) {
    try {
      const dims = await getLogoDimensions(logoDataUrl);
      const imageId = wb.addImage({
        base64: logoDataUrl,
        extension: getLogoExt(logoDataUrl)
      });
      ws.addImage(imageId, {
        tl: { col: 5.2, row: 0.1 },
        ext: { width: dims.width, height: dims.height },
        editAs: 'oneCell'
      });
    } catch (_) {
      const c = ws.getCell('F1');
      c.value = 'G4S';
      c.font = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FFD91B24' } };
      c.alignment = { horizontal: 'right', vertical: 'middle' };
    }
  } else {
    const c = ws.getCell('F1');
    c.value = 'G4S';
    c.font = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FFD91B24' } };
    c.alignment = { horizontal: 'right', vertical: 'middle' };
  }

  // Row 2: Statement Title
  ws.mergeCells('A2:F2');
  const r2 = ws.getCell('A2');
  r2.value = rbState.statementTitle || DEFAULT_HEADER_CONFIG.statementTitle;
  r2.font = { name: 'Calibri', size: 10.5, bold: false, color: { argb: 'FF0F172A' } };
  r2.alignment = { horizontal: 'left', vertical: 'middle' };
  for (let col = 1; col <= 6; col++) {
    ws.getRow(2).getCell(col).border = { top: thinBlack, bottom: thinBlack };
  }
  ws.getRow(2).height = 20;

  // Rows 3-5 Left: Category, Branch, Bank Name
  ws.mergeCells('A3:E3');
  ws.mergeCells('A4:E4');
  ws.mergeCells('A5:E5');

  const r3 = ws.getCell('A3');
  r3.value = rbState.billCategory || DEFAULT_HEADER_CONFIG.billCategory;
  r3.font = { name: 'Calibri', size: 10, bold: false, color: { argb: 'FF0F172A' } };
  r3.alignment = { horizontal: 'left', vertical: 'middle' };

  const r4 = ws.getCell('A4');
  r4.value = `Branch Name: ${rbState.branchName || 'CUMILLA'}`;
  r4.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
  r4.alignment = { horizontal: 'left', vertical: 'middle' };

  const r5 = ws.getCell('A5');
  r5.value = `Bank Name : ${rbState.bankHeaderName || DEFAULT_HEADER_CONFIG.bankHeaderName}`;
  r5.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
  r5.alignment = { horizontal: 'left', vertical: 'middle' };

  [3, 4, 5].forEach((rNum) => {
    for (let col = 1; col <= 5; col++) {
      ws.getRow(rNum).getCell(col).border = {
        top: thinBlack,
        bottom: thinBlack,
        left: col === 1 ? thinBlack : undefined,
        right: col === 5 ? thinBlack : undefined
      };
    }
    ws.getRow(rNum).height = 20;
  });

  // F3:F5 Merged Sage Green Month, Year block
  ws.mergeCells('F3:F5');
  const monthCell = ws.getCell('F3');
  monthCell.value = getMonthYearBadge();
  monthCell.font = { name: 'Calibri', size: 10.5, bold: false, color: { argb: 'FF0F172A' } };
  monthCell.alignment = { horizontal: 'center', vertical: 'middle' };
  monthCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
  ['F3', 'F4', 'F5'].forEach((addr) => {
    ws.getCell(addr).border = boxBorder;
  });

  // Row 6: Centered Bold Bill Headline
  ws.mergeCells('A6:F6');
  const r6 = ws.getCell('A6');
  r6.value = getBillHeadline();
  r6.font = { name: 'Calibri', size: 11.5, bold: true, color: { argb: 'FF0F172A' } };
  r6.alignment = { horizontal: 'center', vertical: 'middle' };
  for (let col = 1; col <= 6; col++) {
    ws.getRow(6).getCell(col).border = boxBorder;
  }
  ws.getRow(6).height = 24;

  // Row 7: Table Headers (Sage green fill)
  const headers = [
    'SL',
    'Clock',
    'Name of the Employee',
    'Bank Name',
    'A/C Number',
    'Conveyance Amount (TK.)'
  ];
  const headerRow = ws.getRow(headerRowNum);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = boxBorder;
  });
  headerRow.height = 30;

  // Data rows (8 .. dataEndRow)
  rbState.rows.forEach((row, idx) => {
    const r = ws.getRow(dataStartRow + idx);
    const amountNum = parseAmountValue(row.amount);

    const cSl = r.getCell(1);
    cSl.value = idx + 1;
    cSl.alignment = { horizontal: 'center', vertical: 'middle' };

    const cClock = r.getCell(2);
    cClock.value = String(row.clock || '').trim();
    cClock.numFmt = '@';
    cClock.alignment = { horizontal: 'center', vertical: 'middle' };

    const cName = r.getCell(3);
    cName.value = String(row.name || '').trim();
    cName.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

    const cBank = r.getCell(4);
    cBank.value = String(row.bankName || rbState.defaultRowBankName || '').trim();
    cBank.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

    const cAc = r.getCell(5);
    cAc.value = String(row.accountNumber || '').trim();
    cAc.numFmt = '@';
    cAc.alignment = { horizontal: 'center', vertical: 'middle' };

    const cAmt = r.getCell(6);
    cAmt.value = amountNum;
    cAmt.numFmt = '#,##0.00';
    cAmt.alignment = { horizontal: 'right', vertical: 'middle' };

    for (let col = 1; col <= 6; col++) {
      const cell = r.getCell(col);
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
      cell.border = boxBorder;
    }
    r.height = 20;
  });

  // Total Amount row
  const totalAmount = getTotalAmount();
  ws.mergeCells(`A${totalRowNum}:E${totalRowNum}`);
  const totalLabelCell = ws.getCell(`A${totalRowNum}`);
  totalLabelCell.value = 'Total Amount';
  totalLabelCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
  totalLabelCell.alignment = { horizontal: 'left', vertical: 'middle' };

  const totalValCell = ws.getCell(`F${totalRowNum}`);
  totalValCell.value = dataCount > 0
    ? { formula: `SUM(F${dataStartRow}:F${dataEndRow})`, result: totalAmount }
    : 0;
  totalValCell.numFmt = '#,##0.00';
  totalValCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
  totalValCell.alignment = { horizontal: 'right', vertical: 'middle' };

  for (let col = 1; col <= 6; col++) {
    ws.getRow(totalRowNum).getCell(col).border = {
      top: thinBlack,
      left: col === 1 || col === 6 ? thinBlack : undefined,
      right: col === 5 || col === 6 ? thinBlack : undefined,
      bottom: { style: 'medium', color: { argb: 'FF1E293B' } }
    };
  }
  ws.getRow(totalRowNum).height = 22;

  // Amount in Words
  ws.mergeCells(`A${inWordRowNum}:F${inWordRowNum}`);
  const wordCell = ws.getCell(`A${inWordRowNum}`);
  wordCell.value = `(In Word: ${amountToTakaWords(totalAmount)})`;
  wordCell.font = { name: 'Calibri', size: 10, bold: false, color: { argb: 'FF0F172A' } };
  wordCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  ws.getRow(inWordRowNum).height = 20;

  // 4-Party Signature Footer (matching screenshot exact positions)
  for (let col = 1; col <= 3; col++) {
    ws.getRow(sigTopLineRow).getCell(col).border = { bottom: thinBlack };
    ws.getRow(sigBotLineRow).getCell(col).border = { bottom: thinBlack };
  }
  for (let col = 5; col <= 6; col++) {
    ws.getRow(sigTopLineRow).getCell(col).border = { bottom: thinBlack };
    ws.getRow(sigBotLineRow).getCell(col).border = { bottom: thinBlack };
  }

  ws.mergeCells(`A${sigTopLabelRow}:C${sigTopLabelRow}`);
  const mdCell = ws.getCell(`A${sigTopLabelRow}`);
  mdCell.value = 'Managing Director';
  mdCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };

  ws.mergeCells(`E${sigTopLabelRow}:F${sigTopLabelRow}`);
  const cfoCell = ws.getCell(`E${sigTopLabelRow}`);
  cfoCell.value = 'CFO & Company Secretary';
  cfoCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };

  ws.mergeCells(`A${sigBotLabelRow}:C${sigBotLabelRow}`);
  const srMgrCell = ws.getCell(`A${sigBotLabelRow}`);
  srMgrCell.value = 'Sr. Manager';
  srMgrCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };

  ws.mergeCells(`A${sigBotSubRow}:C${sigBotSubRow}`);
  const branchSigCell = ws.getCell(`A${sigBotSubRow}`);
  branchSigCell.value = 'Cumilla Branch';
  branchSigCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };

  ws.mergeCells(`E${sigBotLabelRow}:F${sigBotLabelRow}`);
  const prepCell = ws.getCell(`E${sigBotLabelRow}`);
  prepCell.value = 'Prepared By';
  prepCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };

  ws.mergeCells(`E${sigBotSubRow}:F${sigBotSubRow}`);
  const execCell = ws.getCell(`E${sigBotSubRow}`);
  execCell.value = 'Executive, Cumilla';
  execCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };

  ws.getRow(extraRow1).height = 18;
  ws.getRow(extraRow2).height = 18;

  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], { type: XLSX_MIME });
}

function buildRecruitmentExcelFallbackWithSheetJs() {
  const XLSX = window.XLSX;
  if (!XLSX || !XLSX.utils || typeof XLSX.write !== 'function') {
    throw new Error(tr('rb.libMissing', 'Excel export library is not loaded yet. Please retry.'));
  }

  const totalAmount = getTotalAmount();
  const tabName = sanitizeSheetTabName(rbState.sheetTabName);
  const aoa = [
    ['', '', '', '', '', 'G4S'],
    [rbState.statementTitle || DEFAULT_HEADER_CONFIG.statementTitle, '', '', '', '', ''],
    [rbState.billCategory || DEFAULT_HEADER_CONFIG.billCategory, '', '', '', '', getMonthYearBadge()],
    [`Branch Name: ${rbState.branchName || 'CUMILLA'}`, '', '', '', '', ''],
    [`Bank Name : ${rbState.bankHeaderName || DEFAULT_HEADER_CONFIG.bankHeaderName}`, '', '', '', '', ''],
    [getBillHeadline(), '', '', '', '', ''],
    ['SL', 'Clock', 'Name of the Employee', 'Bank Name', 'A/C Number', 'Conveyance Amount (TK.)']
  ];

  rbState.rows.forEach((r, idx) => {
    aoa.push([
      idx + 1,
      String(r.clock || '').trim(),
      String(r.name || '').trim(),
      String(r.bankName || rbState.defaultRowBankName || '').trim(),
      String(r.accountNumber || '').trim(),
      parseAmountValue(r.amount)
    ]);
  });

  const totalRowIdx = aoa.length;
  aoa.push(['Total Amount', '', '', '', '', totalAmount]);
  aoa.push(['']);
  aoa.push(['']);
  const inWordIdx = aoa.length;
  aoa.push([`(In Word: ${amountToTakaWords(totalAmount)})`, '', '', '', '', '']);
  aoa.push(['']);
  aoa.push(['']);
  aoa.push(['']);
  aoa.push(['']);
  aoa.push(['']);
  aoa.push(['Managing Director', '', '', '', 'CFO & Company Secretary', '']);
  aoa.push(['']);
  aoa.push(['']);
  aoa.push(['']);
  aoa.push(['Sr. Manager', '', '', '', 'Prepared By', '']);
  aoa.push(['Cumilla Branch', '', '', '', 'Executive, Cumilla', '']);
  const usedRows = aoa.length;
  aoa.push(['', '', '', '', '', '', '']);
  aoa.push(['', '', '', '', '', '', '']);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!ref'] = `A1:G${usedRows + 2}`;
  ws['!merges'] = [
    { s: { r: 1, c: 0 }, e: { r: 1, c: 5 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 4 } },
    { s: { r: 3, c: 0 }, e: { r: 3, c: 4 } },
    { s: { r: 4, c: 0 }, e: { r: 4, c: 4 } },
    { s: { r: 2, c: 5 }, e: { r: 4, c: 5 } },
    { s: { r: 5, c: 0 }, e: { r: 5, c: 5 } },
    { s: { r: totalRowIdx, c: 0 }, e: { r: totalRowIdx, c: 4 } },
    { s: { r: inWordIdx, c: 0 }, e: { r: inWordIdx, c: 5 } }
  ];
  ws['!cols'] = [
    { wch: 6.5 },
    { wch: 11.5 },
    { wch: 28 },
    { wch: 27 },
    { wch: 22 },
    { wch: 19 },
    { wch: 4 }
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, tabName);
  wb.Workbook = {
    Names: [{ Name: '_xlnm.Print_Area', Sheet: 0, Ref: `'${tabName}'!$A$1:$F$${usedRows}` }]
  };
  const wbOut = XLSX.write(wb, { bookType: 'xlsx', type: 'array', cellStyles: true });
  return new Blob([wbOut], { type: XLSX_MIME });
}

async function buildRecruitmentPdfWithJsPdf(pdfTask = null) {
  if (!window.jspdf || typeof window.jspdf.jsPDF !== 'function') {
    throw new Error(tr('rb.pdfUnavailable', 'PDF library is still loading. Try again in a moment.'));
  }

  const pdfProg = window.G4SPdfProgress;
  if (pdfTask) {
    pdfTask.throwIfCancelled();
    pdfTask.update(14, 'Loading branch logo & headers...');
  }
  if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
  if (pdfTask) pdfTask.throwIfCancelled();

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4', compress: true });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 32;
  const usableW = pageW - marginX * 2;
  const bottomLimit = pageH - 48;

  let logoDataUrl = '';
  try {
    if (typeof rbState.deps.loadLogoDataUrl === 'function') {
      logoDataUrl = await rbState.deps.loadLogoDataUrl();
    }
  } catch (_) {}
  if (pdfTask) pdfTask.throwIfCancelled();

  let logoDims = { width: 52, height: 26 };
  if (logoDataUrl && logoDataUrl.startsWith('data:image/')) {
    const rawDims = await getLogoDimensions(logoDataUrl);
    const h = 28;
    const w = Math.max(32, Math.min(76, Math.round((rawDims.width / rawDims.height) * h)));
    logoDims = { width: w, height: h };
  }
  if (pdfTask) pdfTask.throwIfCancelled();

  // Exact proportional column widths matching A:F
  const colWidths = [28, 52, 138, 128, 102, usableW - (28 + 52 + 138 + 128 + 102)];
  const colX = [];
  let accX = marginX;
  colWidths.forEach((w) => {
    colX.push(accX);
    accX += w;
  });

  const drawReportHeader = (includeMetaRows) => {
    let y = 26;
    if (logoDataUrl && logoDataUrl.startsWith('data:image/')) {
      try {
        doc.addImage(
          logoDataUrl,
          getLogoExt(logoDataUrl).toUpperCase(),
          pageW - marginX - logoDims.width,
          y,
          logoDims.width,
          logoDims.height
        );
      } catch (_) {}
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.setTextColor(217, 27, 36);
      doc.text('G4S', pageW - marginX, y + 18, { align: 'right' });
    }
    y += 32;

    if (includeMetaRows) {
      doc.setDrawColor(51, 65, 85);
      doc.setLineWidth(0.5);
      doc.setTextColor(15, 23, 42);

      // Row 2: Statement Title
      doc.line(marginX, y, pageW - marginX, y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.text(rbState.statementTitle || DEFAULT_HEADER_CONFIG.statementTitle, marginX + 4, y + 13);
      y += 18;
      doc.line(marginX, y, pageW - marginX, y);

      // Rows 3-5: Category, Branch, Bank + right green Month box
      const metaLeftW = usableW - colWidths[5];
      const monthBoxW = colWidths[5];
      const rowH = 18;

      doc.setFillColor(217, 234, 211);
      doc.rect(marginX + metaLeftW, y, monthBoxW, rowH * 3, 'FD');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text(getMonthYearBadge(), marginX + metaLeftW + monthBoxW / 2, y + rowH * 1.5 + 3, { align: 'center' });

      const metaLines = [
        { text: rbState.billCategory || DEFAULT_HEADER_CONFIG.billCategory, bold: false },
        { text: `Branch Name: ${rbState.branchName || 'CUMILLA'}`, bold: true },
        { text: `Bank Name : ${rbState.bankHeaderName || DEFAULT_HEADER_CONFIG.bankHeaderName}`, bold: true }
      ];
      metaLines.forEach((mLine, mIdx) => {
        const my = y + mIdx * rowH;
        doc.rect(marginX, my, metaLeftW, rowH, 'S');
        doc.setFont('helvetica', mLine.bold ? 'bold' : 'normal');
        doc.setFontSize(9.2);
        doc.text(mLine.text, marginX + 4, my + 12.5);
      });
      y += rowH * 3;
    }

    // Row 6: Headline
    doc.setDrawColor(51, 65, 85);
    doc.rect(marginX, y, usableW, 22, 'S');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(getBillHeadline(), pageW / 2, y + 14.5, { align: 'center' });
    y += 22;

    // Row 7: Table Headers
    const headH = 26;
    doc.setFillColor(217, 234, 211);
    doc.rect(marginX, y, usableW, headH, 'FD');
    const headers = ['SL', 'Clock', 'Name of the Employee', 'Bank Name', 'A/C Number', 'Conveyance Amount (TK.)'];
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    headers.forEach((h, i) => {
      if (i > 0) doc.line(colX[i], y, colX[i], y + headH);
      const lines = doc.splitTextToSize(h, colWidths[i] - 6);
      const startY = lines.length > 1 ? y + 10.5 : y + 15.5;
      doc.text(lines.slice(0, 2), colX[i] + colWidths[i] / 2, startY, { align: 'center' });
    });

    return y + headH;
  };

  let y = drawReportHeader(true);
  const rowH = 18;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.3);

  const totalRows = rbState.rows.length;
  for (let idx = 0; idx < totalRows; idx += 1) {
    if (idx > 0 && idx % 15 === 0) {
      if (pdfTask) {
        pdfTask.throwIfCancelled();
        pdfTask.update(22 + Math.round((idx / totalRows) * 62), `Rendering rows (${idx}/${totalRows})...`);
      }
      if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
    }
    if (pdfTask) pdfTask.throwIfCancelled();

    const row = rbState.rows[idx];
    if (y + rowH > bottomLimit) {
      doc.addPage();
      y = drawReportHeader(false);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.3);
    }

    doc.setDrawColor(51, 65, 85);
    doc.setLineWidth(0.45);
    doc.rect(marginX, y, usableW, rowH, 'S');
    for (let c = 1; c < colWidths.length; c++) {
      doc.line(colX[c], y, colX[c], y + rowH);
    }

    doc.setTextColor(15, 23, 42);
    doc.text(String(idx + 1), colX[0] + colWidths[0] / 2, y + 12.2, { align: 'center' });
    doc.text(String(row.clock || '').trim(), colX[1] + colWidths[1] / 2, y + 12.2, { align: 'center' });

    const nameClip = doc.splitTextToSize(String(row.name || '').trim(), colWidths[2] - 8)[0] || '';
    doc.text(nameClip, colX[2] + 4, y + 12.2);

    const bankClip = doc.splitTextToSize(String(row.bankName || rbState.defaultRowBankName || '').trim(), colWidths[3] - 8)[0] || '';
    doc.text(bankClip, colX[3] + 4, y + 12.2);

    doc.text(String(row.accountNumber || '').trim(), colX[4] + colWidths[4] / 2, y + 12.2, { align: 'center' });
    doc.text(formatMoney(row.amount), colX[5] + colWidths[5] - 5, y + 12.2, { align: 'right' });
    y += rowH;
  }

  if (pdfTask) {
    pdfTask.throwIfCancelled();
    pdfTask.update(90, 'Adding totals & signatures...');
  }
  if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();

  // Total Row + In Word + Signatures
  if (y + 150 > pageH - 28) {
    doc.addPage();
    y = 44;
  }

  const totalAmount = getTotalAmount();
  const totalH = 20;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.8);
  doc.rect(marginX, y, usableW, totalH, 'S');
  doc.line(colX[5], y, colX[5], y + totalH);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Total Amount', colX[0] + 4, y + 13.5);
  doc.text(formatMoney(totalAmount), colX[5] + colWidths[5] - 5, y + 13.5, { align: 'right' });
  y += totalH + 22;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  const inWordLines = doc.splitTextToSize(`(In Word: ${amountToTakaWords(totalAmount)})`, usableW);
  doc.text(inWordLines, marginX, y);
  y += inWordLines.length * 13 + 48;

  // 4 Signature Lines
  const leftSigW = 165;
  const rightSigX = pageW - marginX - 165;
  const rightSigW = 165;

  doc.setLineWidth(0.6);
  doc.setDrawColor(30, 41, 59);
  doc.line(marginX, y, marginX + leftSigW, y);
  doc.line(rightSigX, y, rightSigX + rightSigW, y);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Managing Director', marginX, y + 13);
  doc.text('CFO & Company Secretary', rightSigX, y + 13);

  y += 58;
  doc.line(marginX, y, marginX + leftSigW, y);
  doc.line(rightSigX, y, rightSigX + rightSigW, y);
  doc.text('Sr. Manager', marginX, y + 13);
  doc.text('Cumilla Branch', marginX, y + 25);
  doc.text('Prepared By', rightSigX, y + 13);
  doc.text('Executive, Cumilla', rightSigX, y + 25);

  const totalPages = doc.internal.getNumberOfPages();
  if (totalPages > 1) {
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(`Page ${p} of ${totalPages}`, pageW - marginX, pageH - 18, { align: 'right' });
    }
  }

  return doc.output('blob');
}

function getExportFileName(format = rbState.exportFormat) {
  const tabSlug = safeFileSlug(rbState.sheetTabName || 'DBBL');
  const monthSlug = safeFileSlug(`${rbState.billMonth}_${rbState.billYear}`);
  const ext = format === 'pdf' ? 'pdf' : 'xlsx';
  return `G4S_Recruitment_Bill_${tabSlug}_${monthSlug}.${ext}`;
}

function setExportFormat(format) {
  const next = format === 'pdf' ? 'pdf' : 'excel';
  rbState.exportFormat = next;
  if (rbState.els.formatGroup) {
    rbState.els.formatGroup.querySelectorAll('[data-format]').forEach((btn) => {
      const active = btn.dataset.format === next;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });
  }
}

function triggerBrowserDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try { document.body.removeChild(a); } catch (_) {}
    try { URL.revokeObjectURL(url); } catch (_) {}
  }, 1500);
}

function downloadBlob(blob, fileName, mimeType) {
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

async function handlePrintRecruitmentBill() {
  if (rbState.rows.length === 0) {
    showBanner('error', tr('rb.emptyExportErr', 'Add at least one employee before exporting.'));
    return;
  }

  const printSheet = rbState.els.printSheet;
  if (printSheet) {
    printSheet.replaceChildren();
    const doc = document.createElement('div');
    doc.className = 'rb-print-doc';

    const hdr = document.createElement('div');
    hdr.className = 'rb-print-header';
    const copy = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = rbState.statementTitle || DEFAULT_HEADER_CONFIG.statementTitle;
    const cat = document.createElement('p');
    cat.textContent = rbState.billCategory || DEFAULT_HEADER_CONFIG.billCategory;
    const br = document.createElement('p');
    br.textContent = `Branch: ${rbState.branchName || 'CUMILLA'} · Bank: ${rbState.bankHeaderName || DEFAULT_HEADER_CONFIG.bankHeaderName} · Month: ${getMonthYearBadge()}`;
    const hl = document.createElement('p');
    hl.className = 'rb-print-headline';
    hl.textContent = getBillHeadline();
    copy.append(title, cat, br, hl);

    const brand = document.createElement('div');
    brand.className = 'rb-print-brand';
    brand.textContent = 'G4S Secure Solutions';
    hdr.append(copy, brand);

    const tbl = document.createElement('table');
    tbl.className = 'rb-print-table';
    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    ['SL', 'Clock', 'Name of the Employee', 'Bank Name', 'A/C Number', 'Amount (TK.)'].forEach((lbl) => {
      const th = document.createElement('th');
      th.textContent = lbl;
      htr.appendChild(th);
    });
    thead.appendChild(htr);

    const tbody = document.createElement('tbody');
    rbState.rows.forEach((r, idx) => {
      const trEl = document.createElement('tr');
      [
        String(idx + 1),
        String(r.clock || '').trim(),
        String(r.name || '').trim(),
        String(r.bankName || rbState.defaultRowBankName || '').trim(),
        String(r.accountNumber || '').trim(),
        formatMoney(r.amount)
      ].forEach((val, ci) => {
        const td = document.createElement('td');
        td.textContent = val;
        if (ci === 0 || ci === 1) td.style.textAlign = 'center';
        if (ci === 5) td.style.textAlign = 'right';
        trEl.appendChild(td);
      });
      tbody.appendChild(trEl);
    });

    const tfoot = document.createElement('tfoot');
    const ftr = document.createElement('tr');
    const fLbl = document.createElement('td');
    fLbl.colSpan = 5;
    fLbl.textContent = 'Total Amount';
    fLbl.style.fontWeight = '700';
    const fVal = document.createElement('td');
    const totalAmt = getTotalAmount();
    fVal.textContent = formatMoney(totalAmt);
    fVal.style.textAlign = 'right';
    fVal.style.fontWeight = '700';
    ftr.append(fLbl, fVal);
    tfoot.appendChild(ftr);

    tbl.append(thead, tbody, tfoot);

    const inWord = document.createElement('p');
    inWord.className = 'rb-print-inword';
    inWord.textContent = `(In Word: ${amountToTakaWords(totalAmt)})`;

    const sigs = document.createElement('div');
    sigs.className = 'rb-print-sigs';
    [
      ['Managing Director', ''],
      ['CFO & Company Secretary', ''],
      ['Sr. Manager', 'Cumilla Branch'],
      ['Prepared By', 'Executive, Cumilla']
    ].forEach(([r1, r2]) => {
      const box = document.createElement('div');
      box.className = 'rb-print-sig-box';
      const line = document.createElement('div');
      line.className = 'rb-print-sig-line';
      const s1 = document.createElement('strong');
      s1.textContent = r1;
      box.append(line, s1);
      if (r2) {
        const s2 = document.createElement('span');
        s2.textContent = r2;
        box.appendChild(s2);
      }
      sigs.appendChild(box);
    });

    doc.append(hdr, tbl, inWord, sigs);
    printSheet.appendChild(doc);
  }

  const jobName = `G4S_Recruitment_Bill_${safeFileSlug(rbState.sheetTabName || 'DBBL')}_${safeFileSlug(getMonthYearBadge())}`;
  if (typeof rbState.deps.recordMasterlog === 'function') {
    rbState.deps.recordMasterlog({
      category: 'recruitment_bill',
      module: 'Recruitment Bill',
      action: 'Print Recruitment Bill',
      status: 'info',
      target: `${rbState.sheetTabName} (${getMonthYearBadge()})`,
      details: `Printed Recruitment Bill (${rbState.rows.length} rows · Total ${formatMoney(getTotalAmount())} TK.)`
    });
  }

  if (window.AndroidAppBridge && typeof window.AndroidAppBridge.printPage === 'function') {
    document.body.classList.add('print-recruitment-bill');
    try {
      window.AndroidAppBridge.printPage(jobName);
      return;
    } catch (_) {
      // Fall through
    } finally {
      setTimeout(() => document.body.classList.remove('print-recruitment-bill'), 1500);
    }
  }

  if (typeof window.print === 'function') {
    document.body.classList.add('print-recruitment-bill');
    const cleanup = () => document.body.classList.remove('print-recruitment-bill');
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
  if (rbState.busy) return;
  if (rbState.rows.length === 0) {
    showBanner('error', tr('rb.emptyExportErr', 'Add at least one employee before exporting.'));
    return;
  }

  const format = rbState.exportFormat === 'pdf' ? 'pdf' : 'excel';
  const fileName = getExportFileName(format);
  const mimeType = format === 'pdf' ? PDF_MIME : XLSX_MIME;

  rbState.busy = true;
  updateSummaryPreview();
  showBanner('info', format === 'pdf'
    ? tr('rb.generatingPdf', 'Generating Recruitment Bill PDF...')
    : tr('rb.generatingExcel', 'Generating Recruitment Bill Excel...'));

  const pdfProg = window.G4SPdfProgress;
  const pdfTask = format === 'pdf' && pdfProg && typeof pdfProg.start === 'function'
    ? pdfProg.start({
        title: 'Recruitment Bill A4 PDF',
        detail: mode === 'share' ? 'Preparing A4 layout to share...' : 'Preparing A4 layout...',
        initialPct: 12
      })
    : null;

  try {
    let blob;
    if (format === 'pdf') {
      blob = await buildRecruitmentPdfWithJsPdf(pdfTask);
    } else {
      try {
        blob = await buildRecruitmentExcelWithExcelJs();
      } catch (_) {
        blob = buildRecruitmentExcelFallbackWithSheetJs();
      }
    }
    if (pdfTask) pdfTask.throwIfCancelled();
    if (pdfTask) pdfTask.finish(mode === 'share' ? 'Ready to Share!' : 'PDF Ready!');

    if (pdfProg && typeof pdfProg.deliverFile === 'function') {
      const outcome = await pdfProg.deliverFile({
        mode: mode === 'share' ? 'share' : 'download',
        blob,
        fileName,
        mimeType,
        title: getBillHeadline(),
        text: `${getBillHeadline()} (${formatMoney(getTotalAmount())} TK.)`
      });
      showBanner('success', `${outcome === 'shared' ? tr('rb.sharedOk', 'Shared') : tr('rb.downloadedOk', 'Downloaded')}: ${fileName}`);
    } else {
      downloadBlob(blob, fileName, mimeType);
      showBanner('success', `${tr('rb.downloadedOk', 'Downloaded')}: ${fileName}`);
    }

    if (typeof rbState.deps.recordMasterlog === 'function') {
      rbState.deps.recordMasterlog({
        category: 'recruitment_bill',
        module: 'Recruitment Bill',
        action: `${mode === 'share' ? 'Share' : 'Export'} ${format.toUpperCase()}`,
        status: 'success',
        target: `${rbState.sheetTabName} (${getMonthYearBadge()})`,
        details: `${rbState.rows.length} rows · Total ${formatMoney(getTotalAmount())} TK.`
      });
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      showBanner('', '');
      return;
    }
    showBanner('error', (err && err.message) || tr('rb.exportErr', 'Could not export Recruitment Bill.'));
  } finally {
    if (pdfTask && !pdfTask.isCancelled()) pdfTask.finish();
    rbState.busy = false;
    updateSummaryPreview();
  }
}

export function initRecruitmentBillModule(deps) {
  if (deps) {
    rbState.deps = { ...rbState.deps, ...deps };
  }

  rbState.els = {
    banner: $('rb-banner'),
    bannerText: $('rb-banner-text'),
    gate: $('rb-gate'),
    authContent: $('rb-auth-content'),
    prevStatement: $('rb-prev-statement'),
    prevCategory: $('rb-prev-category'),
    prevBranch: $('rb-prev-branch'),
    prevBank: $('rb-prev-bank'),
    prevMonthBadge: $('rb-prev-month-badge'),
    prevHeadline: $('rb-prev-headline'),
    headerToggleBtn: $('rb-header-toggle-btn'),
    headerFields: $('rb-header-fields'),
    statementInput: $('rb-statement-input'),
    categoryInput: $('rb-category-input'),
    branchInput: $('rb-branch-input'),
    bankHeaderInput: $('rb-bank-header-input'),
    defaultBankInput: $('rb-default-bank-input'),
    sheetTabInput: $('rb-sheet-tab-input'),
    monthSelect: $('rb-month-select'),
    yearInput: $('rb-year-input'),
    masterStatus: $('rb-master-status'),
    refreshMasterBtn: $('rb-refresh-master-btn'),
    bankPendingNote: $('rb-bank-pending-note'),
    clockSearch: $('rb-clock-search'),
    suggestions: $('rb-clock-suggestions'),
    addManualBtn: $('rb-add-manual-btn'),
    statCount: $('rb-stat-count'),
    statTotal: $('rb-stat-total'),
    statMonth: $('rb-stat-month'),
    formatGroup: $('rb-format-group'),
    shareBtn: $('rb-share-btn'),
    printBtn: $('rb-print-btn'),
    downloadBtn: $('rb-download-btn'),
    printSheet: $('rb-print-sheet'),
    clearBtn: $('rb-clear-btn'),
    clearBtnLabel: $('rb-clear-btn-label'),
    emptyNote: $('rb-empty-note'),
    tableWrap: $('rb-table-wrap'),
    tableBody: $('rb-table-body'),
    totalCell: $('rb-total-cell'),
    sheetFooter: $('rb-sheet-footer'),
    inWordPreview: $('rb-in-word-preview'),
    rowModal: $('rb-row-modal'),
    rowModalTitle: $('rb-row-modal-title'),
    rowCloseBtn: $('rb-row-close-btn'),
    rowClock: $('rb-row-clock'),
    rowName: $('rb-row-name'),
    rowBank: $('rb-row-bank'),
    rowAc: $('rb-row-ac'),
    rowAmt: $('rb-row-amt'),
    rowUpBtn: $('rb-row-up-btn'),
    rowDownBtn: $('rb-row-down-btn'),
    rowDeleteBtn: $('rb-row-delete-btn'),
    rowSaveBtn: $('rb-row-save-btn')
  };

  loadDraft();
  const cachedMaster = loadGuardsMasterCache();
  if (cachedMaster) {
    rbState.guardsMasterEntries = normalizeMasterEntries(cachedMaster.entries);
    rbState.guardsMasterSource = cachedMaster.source || 'GuardsMaster';
    rbState.hasBankColumnsInMaster = Boolean(cachedMaster.hasBankColumns);
  }

  syncHeaderInputs();
  renderHeaderPreview();
  setExportFormat(rbState.exportFormat);
  renderRows();
  updateMasterStatus();

  if (rbState.els.headerToggleBtn) {
    rbState.els.headerToggleBtn.addEventListener('click', () => {
      const isHidden = rbState.els.headerFields && rbState.els.headerFields.classList.contains('hidden');
      setHeaderFieldsOpen(isHidden);
    });
  }

  const bindHeaderInput = (el, key) => {
    if (!el) return;
    const eventName = el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(eventName, () => {
      rbState[key] = el.value;
      saveDraft();
      renderHeaderPreview();
      updateSummaryPreview();
    });
  };
  bindHeaderInput(rbState.els.statementInput, 'statementTitle');
  bindHeaderInput(rbState.els.categoryInput, 'billCategory');
  bindHeaderInput(rbState.els.branchInput, 'branchName');
  bindHeaderInput(rbState.els.bankHeaderInput, 'bankHeaderName');
  bindHeaderInput(rbState.els.defaultBankInput, 'defaultRowBankName');
  bindHeaderInput(rbState.els.sheetTabInput, 'sheetTabName');
  bindHeaderInput(rbState.els.monthSelect, 'billMonth');
  bindHeaderInput(rbState.els.yearInput, 'billYear');

  if (rbState.els.refreshMasterBtn) {
    rbState.els.refreshMasterBtn.addEventListener('click', async () => {
      if (!syncAdminGate() || rbState.loadingMaster) return;
      rbState.els.refreshMasterBtn.disabled = true;
      try {
        const ok = await fetchGuardsMasterForBill({ silentIfCached: false });
        if (ok) {
          const activeCount = getEffectiveMasterEntries().filter((e) => e && !e.isInactive).length;
          showBanner('success', tr('rb.masterRefreshed', 'Refreshed GuardsMaster directory ({count} guards).', {
            count: activeCount
          }));
        }
      } finally {
        rbState.els.refreshMasterBtn.disabled = false;
      }
    });
  }

  if (rbState.els.clockSearch) {
    rbState.els.clockSearch.addEventListener('input', (e) => {
      renderSuggestions(e.target.value);
    });
    rbState.els.clockSearch.addEventListener('focus', (e) => {
      if (String(e.target.value || '').trim()) {
        renderSuggestions(e.target.value);
      }
    });
    rbState.els.clockSearch.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hideSuggestions();
    });
  }

  document.addEventListener('click', (e) => {
    const searchEl = rbState.els.clockSearch;
    const suggEl = rbState.els.suggestions;
    if (!searchEl || !suggEl) return;
    if (!searchEl.contains(e.target) && !suggEl.contains(e.target)) {
      hideSuggestions();
    }
  });

  if (rbState.els.addManualBtn) {
    rbState.els.addManualBtn.addEventListener('click', () => {
      openRowModal(-1);
    });
  }

  if (rbState.els.formatGroup) {
    rbState.els.formatGroup.querySelectorAll('[data-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setExportFormat(btn.dataset.format);
      });
    });
  }

  if (rbState.els.shareBtn) {
    rbState.els.shareBtn.addEventListener('click', () => handleExport('share'));
  }
  if (rbState.els.printBtn) {
    rbState.els.printBtn.addEventListener('click', () => handlePrintRecruitmentBill());
  }
  if (rbState.els.downloadBtn) {
    rbState.els.downloadBtn.addEventListener('click', () => handleExport('download'));
  }
  if (rbState.els.clearBtn) {
    rbState.els.clearBtn.addEventListener('click', handleClearBill);
  }

  if (rbState.els.rowCloseBtn) rbState.els.rowCloseBtn.addEventListener('click', closeRowModal);
  if (rbState.els.rowSaveBtn) rbState.els.rowSaveBtn.addEventListener('click', handleRowModalSave);
  if (rbState.els.rowUpBtn) rbState.els.rowUpBtn.addEventListener('click', () => handleRowModalMove(-1));
  if (rbState.els.rowDownBtn) rbState.els.rowDownBtn.addEventListener('click', () => handleRowModalMove(1));
  if (rbState.els.rowDeleteBtn) rbState.els.rowDeleteBtn.addEventListener('click', handleRowModalDelete);
  if (rbState.els.rowModal) {
    rbState.els.rowModal.addEventListener('click', (e) => {
      if (e.target === rbState.els.rowModal) closeRowModal();
    });
  }

  window.addEventListener('g4s:open-recruitment-bill', () => {
    openRecruitmentBillView();
  });
}

export function openRecruitmentBillView() {
  const isAdmin = syncAdminGate();
  if (!isAdmin) return;
  syncHeaderInputs();
  renderHeaderPreview();
  renderRows();
  updateMasterStatus();
  void fetchGuardsMasterForBill({ silentIfCached: getEffectiveMasterEntries().length > 0 });
}

export function refreshRecruitmentBillLanguage() {
  renderHeaderPreview();
  renderRows();
  updateMasterStatus();
}
