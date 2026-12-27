/**
 * Developer Mushak Challan 6.6 (Withholding Certificate) Preparation Module
 * Features:
 *  - Official NBR Mushak-6.6 Withholding Certificate live A4 preview
 *  - Saves & manages Client Details in Google Sheet tab "Mushak Challan 6.6"
 *  - Local offline cache fallback (localStorage) if script is offline/pending redeploy
 *  - Auto VAT calculation (15%, 10%, 7.5%, 5%, or manual) & 4-day issue date helper
 *  - High-resolution A4 PDF download (Web + Android APK bridge) & Print support
 */

const DRAFT_STORAGE_KEY = 'g4s_mushak66_draft_v1';
const CLIENTS_CACHE_KEY = 'g4s_mushak66_clients_cache_v1';

const DEFAULT_SUPPLIER_NAME = 'G4S Secure Solutions Bangladesh (P) Ltd.';
const DEFAULT_SUPPLIER_BIN = '000000566-0001';

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function createDefaultDraft() {
  return {
    id: '',
    clientName: '',
    clientAddress: '',
    clientBin: '',
    certificateNo: '',
    dateOfIssue: '',
    supplierName: DEFAULT_SUPPLIER_NAME,
    supplierBin: DEFAULT_SUPPLIER_BIN,
    mushak63No: '',
    mushak63Date: '',
    serviceCharge: '',
    supplyAmount: '',
    vatRate: '15',
    vatAmount: '',
    vatWithheld: '',
    vatWithheldManual: false,
    officerName: '',
    officerDesignation: ''
  };
}

const mcState = {
  deps: {
    isDeveloperLoggedIn: () => false,
    getApiUrl: () => '',
    callApi: null,
    t: (k) => k,
    recordMasterlog: null
  },
  els: {},
  initialized: false,
  clients: [],
  clientSearch: '',
  pendingDeleteId: '',
  draft: createDefaultDraft(),
  loadingList: false,
  savingClient: false,
  deletingId: '',
  pdfBusy: false,
  bannerTimer: null,
  loadedOnce: false,
  lastSheetTabName: 'Mushak Challan 6.6',
  resizeObs: null
};

function tr(key, fallback, vars = null) {
  let text = fallback;
  if (typeof mcState.deps.t === 'function') {
    const res = mcState.deps.t(key);
    if (res && res !== key) text = res;
  }
  if (vars && typeof text === 'string') {
    Object.keys(vars).forEach((k) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(vars[k] ?? ''));
    });
  }
  return text;
}

function escapeHtml(raw) {
  return String(raw == null ? '' : raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadDraftFromStorage() {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return createDefaultDraft();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return createDefaultDraft();
    const merged = { ...createDefaultDraft(), ...parsed };
    if (!merged.serviceCharge && merged.supplyAmount) {
      const tot = parseNumeric(merged.supplyAmount);
      const vat = parseNumeric(merged.vatAmount);
      if (Number.isFinite(tot) && Number.isFinite(vat)) {
        merged.serviceCharge = (Math.round((tot - vat) * 100) / 100).toFixed(2);
      }
    }
    return merged;
  } catch (_) {
    return createDefaultDraft();
  }
}

function saveDraftToStorage() {
  try {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(mcState.draft));
  } catch (_) {}
}

function loadClientsCache() {
  try {
    const raw = localStorage.getItem(CLIENTS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function saveClientsCache(list) {
  try {
    localStorage.setItem(CLIENTS_CACHE_KEY, JSON.stringify(Array.isArray(list) ? list : []));
  } catch (_) {}
}

function showBanner(type, message, opts = {}) {
  const box = mcState.els.banner;
  const txt = mcState.els.bannerText;
  if (!box || !txt) return;
  if (mcState.bannerTimer) {
    clearTimeout(mcState.bannerTimer);
    mcState.bannerTimer = null;
  }
  if (!message) {
    box.classList.add('hidden');
    txt.textContent = '';
    box.className = 'ata-banner hidden';
    return;
  }
  box.className = `ata-banner${type ? ` is-${type}` : ''}`;
  txt.textContent = message;
  box.classList.remove('hidden');
  if (opts.autoMs && opts.autoMs > 0) {
    mcState.bannerTimer = setTimeout(() => {
      box.classList.add('hidden');
    }, opts.autoMs);
  }
}

function parseNumeric(raw) {
  const cleaned = String(raw == null ? '' : raw).replace(/[^0-9.\-]/g, '');
  if (!cleaned) return NaN;
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

function formatMoney(raw) {
  const n = parseNumeric(raw);
  if (!Number.isFinite(n)) return '';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function parseIsoDate(str) {
  const m = String(str || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

function toIsoDate(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return '';
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDisplayDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const d = parseIsoDate(s);
  if (!d) return s;
  return `${String(d.getDate()).padStart(2, '0')}-${MONTH_ABBR[d.getMonth()]}-${d.getFullYear()}`;
}

function addDays(dateObj, days) {
  const copy = new Date(dateObj.getTime());
  copy.setDate(copy.getDate() + days);
  return copy;
}

function computeIssueDateRuleHint() {
  const challanDate = parseIsoDate(mcState.draft.mushak63Date);
  const issueDate = parseIsoDate(mcState.draft.dateOfIssue);
  if (!challanDate) {
    return {
      cls: '',
      text: tr('mc.issueHintDefault', 'Tip: Issue within 4 days after the Mushak-6.3 invoice date.')
    };
  }
  const deadline = addDays(challanDate, 4);
  const rangeStr = `${formatDisplayDate(toIsoDate(challanDate))} – ${formatDisplayDate(toIsoDate(deadline))}`;
  if (!issueDate) {
    return {
      cls: '',
      text: tr('mc.issueHintWindow', 'Recommended window (within 4 days): {range}', { range: rangeStr })
    };
  }
  const diffDays = Math.round((issueDate.getTime() - challanDate.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    return {
      cls: 'is-warn',
      text: tr('mc.issueHintBefore', 'Issue date is before the Mushak-6.3 date. Window: {range}', { range: rangeStr })
    };
  }
  if (diffDays > 4) {
    return {
      cls: 'is-warn',
      text: tr('mc.issueHintLate', 'Notice: {days} days after Mushak-6.3 (rule: within 4 days, {range}).', {
        days: diffDays,
        range: rangeStr
      })
    };
  }
  return {
    cls: 'is-ok',
    text: tr('mc.issueHintOk', 'Within 4-day rule ({days} day(s) after Mushak-6.3).', { days: diffDays })
  };
}

function syncSupplyTotalFromServiceAndVat() {
  const sc = parseNumeric(mcState.draft.serviceCharge);
  const vat = parseNumeric(mcState.draft.vatAmount);
  if (Number.isFinite(sc)) {
    const safeVat = Number.isFinite(vat) ? vat : 0;
    mcState.draft.supplyAmount = (Math.round((sc + safeVat) * 100) / 100).toFixed(2);
  } else if (String(mcState.draft.serviceCharge || '').trim() === '') {
    mcState.draft.supplyAmount = '';
  }
}

function recalculateVatFromServiceCharge(forceWithheld = false) {
  const rateStr = String(mcState.draft.vatRate || '').trim();
  const sc = parseNumeric(mcState.draft.serviceCharge);
  if (rateStr !== 'manual') {
    const rate = parseNumeric(rateStr);
    if (!Number.isFinite(sc) || !Number.isFinite(rate)) {
      if (String(mcState.draft.serviceCharge || '').trim() === '') {
        mcState.draft.vatAmount = '';
        if (forceWithheld || !mcState.draft.vatWithheldManual) mcState.draft.vatWithheld = '';
        mcState.draft.supplyAmount = '';
      }
      return;
    }
    const vat = Math.round(sc * (rate / 100) * 100) / 100;
    mcState.draft.vatAmount = vat.toFixed(2);
    if (forceWithheld || !mcState.draft.vatWithheldManual) {
      mcState.draft.vatWithheld = mcState.draft.vatAmount;
    }
  }
  syncSupplyTotalFromServiceAndVat();
}

function backCalculateFromInclusiveTotal(forceWithheld = false) {
  const rateStr = String(mcState.draft.vatRate || '').trim();
  const total = parseNumeric(mcState.draft.supplyAmount);
  if (!Number.isFinite(total)) {
    if (String(mcState.draft.supplyAmount || '').trim() === '') {
      mcState.draft.serviceCharge = '';
      if (rateStr !== 'manual') {
        mcState.draft.vatAmount = '';
        if (forceWithheld || !mcState.draft.vatWithheldManual) mcState.draft.vatWithheld = '';
      }
    }
    return;
  }
  if (rateStr !== 'manual') {
    const rate = parseNumeric(rateStr);
    if (Number.isFinite(rate) && rate >= 0) {
      const sc = Math.round((total / (1 + rate / 100)) * 100) / 100;
      const vat = Math.round((total - sc) * 100) / 100;
      mcState.draft.serviceCharge = sc.toFixed(2);
      mcState.draft.vatAmount = vat.toFixed(2);
      if (forceWithheld || !mcState.draft.vatWithheldManual) {
        mcState.draft.vatWithheld = mcState.draft.vatAmount;
      }
    }
  } else {
    const vat = parseNumeric(mcState.draft.vatAmount);
    if (Number.isFinite(vat)) {
      mcState.draft.serviceCharge = (Math.round((total - vat) * 100) / 100).toFixed(2);
    }
  }
}

function syncGateUi() {
  const isDev = Boolean(mcState.deps.isDeveloperLoggedIn && mcState.deps.isDeveloperLoggedIn());
  if (mcState.els.gate) {
    mcState.els.gate.classList.toggle('hidden', isDev);
  }
  if (mcState.els.content) {
    mcState.els.content.classList.toggle('hidden', !isDev);
  }
  return isDev;
}

function getApiUrl() {
  try {
    return String((mcState.deps.getApiUrl && mcState.deps.getApiUrl()) || '').trim();
  } catch (_) {
    return '';
  }
}

async function callBackend(payload) {
  const apiUrl = getApiUrl();
  if (!apiUrl) {
    const err = new Error('Google Sheet Web App URL is not configured yet.');
    err.code = 'NO_URL';
    throw err;
  }
  if (typeof mcState.deps.callApi === 'function') {
    return mcState.deps.callApi(apiUrl, payload);
  }
  const resp = await fetch(apiUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload)
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

function updateSheetBadge(status, text) {
  const el = mcState.els.sheetStatus;
  if (!el) return;
  el.textContent = text;
  el.className = `mc-sheet-status${status ? ` is-${status}` : ''}`;
}

function getFilteredClients() {
  const q = String(mcState.clientSearch || '').trim().toLowerCase();
  if (!q) return mcState.clients;
  return mcState.clients.filter((c) => {
    const blob = `${c.id || ''} ${c.clientName || ''} ${c.clientBin || ''} ${c.certificateNo || ''} ${c.clientAddress || ''}`.toLowerCase();
    return blob.includes(q);
  });
}

function renderClientList() {
  const wrap = mcState.els.clientList;
  const countEl = mcState.els.clientCount;
  if (countEl) {
    countEl.textContent = String(mcState.clients.length);
  }
  if (!wrap) return;

  if (mcState.loadingList && mcState.clients.length === 0) {
    wrap.innerHTML = `<div class="mc-empty-clients">${escapeHtml(tr('mc.loadingClients', 'Loading saved clients from Google Sheet...'))}</div>`;
    return;
  }

  const filtered = getFilteredClients();
  if (filtered.length === 0) {
    const msg = mcState.clients.length === 0
      ? tr('mc.noClients', 'No saved clients yet. Fill Client Details below and tap "Save Client".')
      : tr('mc.noMatchingClients', 'No clients match your search.');
    wrap.innerHTML = `<div class="mc-empty-clients">${escapeHtml(msg)}</div>`;
    return;
  }

  const activeId = String(mcState.draft.id || '').toLowerCase();
  wrap.innerHTML = filtered.map((c) => {
    const isActive = activeId && String(c.id || '').toLowerCase() === activeId;
    const isDeleting = mcState.deletingId === c.id;
    const isPendingDelete = mcState.pendingDeleteId === c.id;
    const subParts = [];
    if (c.clientBin) subParts.push(`BIN: ${c.clientBin}`);
    if (c.certificateNo) subParts.push(`Cert: ${c.certificateNo}`);
    if (!subParts.length && c.clientAddress) subParts.push(c.clientAddress);
    const subText = subParts.join(' · ') || tr('mc.clientNoMeta', 'Saved client');

    return `
      <div class="mc-client-row${isActive ? ' is-active' : ''}" data-mc-client-id="${escapeHtml(c.id)}">
        <button type="button" class="mc-client-select" data-mc-action="load" data-mc-id="${escapeHtml(c.id)}">
          <span class="mc-client-name">${escapeHtml(c.clientName)}</span>
          <span class="mc-client-meta">${escapeHtml(subText)}</span>
        </button>
        <div class="mc-client-row-actions">
          ${isPendingDelete ? `
            <button type="button" class="mc-row-btn is-danger-solid" data-mc-action="confirm-delete" data-mc-id="${escapeHtml(c.id)}" ${isDeleting ? 'disabled' : ''}>
              ${escapeHtml(isDeleting ? '...' : tr('mc.confirmYes', 'Yes'))}
            </button>
            <button type="button" class="mc-row-btn" data-mc-action="cancel-delete" data-mc-id="${escapeHtml(c.id)}" ${isDeleting ? 'disabled' : ''}>
              ${escapeHtml(tr('mc.cancel', 'No'))}
            </button>
          ` : `
            <button type="button" class="mc-row-btn" data-mc-action="load" data-mc-id="${escapeHtml(c.id)}" title="${escapeHtml(tr('mc.loadClient', 'Load'))}">
              ${escapeHtml(isActive ? tr('mc.loaded', 'Loaded') : tr('mc.loadClient', 'Load'))}
            </button>
            <button type="button" class="mc-row-btn is-danger" data-mc-action="ask-delete" data-mc-id="${escapeHtml(c.id)}" aria-label="Delete ${escapeHtml(c.clientName)}" title="Delete">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                <path d="M10 11v6"></path>
                <path d="M14 11v6"></path>
                <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
              </svg>
            </button>
          `}
        </div>
      </div>
    `;
  }).join('');
}

function renderActiveClientBadge() {
  const el = mcState.els.activeClientBadge;
  if (!el) return;
  if (mcState.draft.id) {
    el.textContent = `${mcState.draft.id} · ${tr('mc.editingSaved', 'Updating saved client')}`;
    el.classList.remove('hidden');
  } else {
    el.textContent = '';
    el.classList.add('hidden');
  }
}

function renderFormFromDraft() {
  const d = mcState.draft;
  const e = mcState.els;
  if (e.clientName) e.clientName.value = d.clientName;
  if (e.clientAddress) e.clientAddress.value = d.clientAddress;
  if (e.clientBin) e.clientBin.value = d.clientBin;
  if (e.certificateNo) e.certificateNo.value = d.certificateNo;
  if (e.dateOfIssue) e.dateOfIssue.value = d.dateOfIssue;
  if (e.supplierName) e.supplierName.value = d.supplierName;
  if (e.supplierBin) e.supplierBin.value = d.supplierBin;
  if (e.mushak63No) e.mushak63No.value = d.mushak63No;
  if (e.mushak63Date) e.mushak63Date.value = d.mushak63Date;
  if (e.serviceCharge) e.serviceCharge.value = d.serviceCharge;
  if (e.supplyAmount) e.supplyAmount.value = d.supplyAmount;
  if (e.vatAmount) e.vatAmount.value = d.vatAmount;
  if (e.vatWithheld) e.vatWithheld.value = d.vatWithheld;
  if (e.officerName) e.officerName.value = d.officerName;
  if (e.officerDesignation) e.officerDesignation.value = d.officerDesignation;
  syncRateButtons();
  renderActiveClientBadge();
  renderIssueDateHint();
}

function syncRateButtons() {
  if (!mcState.els.rateGroup) return;
  const current = String(mcState.draft.vatRate || '15');
  mcState.els.rateGroup.querySelectorAll('[data-mc-rate]').forEach((btn) => {
    const active = btn.getAttribute('data-mc-rate') === current;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function renderIssueDateHint() {
  const el = mcState.els.issueHint;
  if (!el) return;
  const info = computeIssueDateRuleHint();
  el.textContent = info.text;
  el.className = `mc-field-hint${info.cls ? ` ${info.cls}` : ''}`;
}

function getDisplayVal(val, placeholder) {
  const clean = String(val || '').trim();
  if (clean) return { text: clean, empty: false };
  return { text: placeholder, empty: true };
}

function renderA4Sheet() {
  const sheet = mcState.els.sheet;
  if (!sheet) return;
  const d = mcState.draft;

  const clientName = getDisplayVal(d.clientName, 'Client Name');
  const clientAddress = getDisplayVal(d.clientAddress, 'Client Address');
  const clientBin = getDisplayVal(d.clientBin, 'Client BIN No');
  const certNo = getDisplayVal(d.certificateNo, 'Client Certificate No');
  const issueDateDisp = d.dateOfIssue
    ? { text: formatDisplayDate(d.dateOfIssue), empty: false }
    : { text: 'Within 4 days after issued challan date', empty: true };

  const supplierName = getDisplayVal(d.supplierName || DEFAULT_SUPPLIER_NAME, DEFAULT_SUPPLIER_NAME);
  const supplierBin = getDisplayVal(d.supplierBin || DEFAULT_SUPPLIER_BIN, DEFAULT_SUPPLIER_BIN);
  const invNo = getDisplayVal(d.mushak63No, 'Mushak-6.3 No');
  const invDate = d.mushak63Date
    ? { text: formatDisplayDate(d.mushak63Date), empty: false }
    : { text: 'Mushak-6.3 Issued date', empty: true };

  const supplyFmt = formatMoney(d.supplyAmount);
  const supplyDisp = supplyFmt ? { text: supplyFmt, empty: false } : { text: 'Amount', empty: true };
  const vatFmt = formatMoney(d.vatAmount);
  const vatDisp = vatFmt ? { text: vatFmt, empty: false } : { text: 'Vat Amount', empty: true };
  const withheldRaw = d.vatWithheld !== '' ? d.vatWithheld : d.vatAmount;
  const withheldFmt = formatMoney(withheldRaw);
  const withheldDisp = withheldFmt ? { text: withheldFmt, empty: false } : { text: 'Vat Amount', empty: true };

  const valSpan = (obj, extraClass = '') =>
    `<span class="${obj.empty ? 'mc-ph' : 'mc-val'}${extraClass ? ` ${extraClass}` : ''}">${escapeHtml(obj.text)}</span>`;

  const officerName = String(d.officerName || '').trim();
  const officerDesig = String(d.officerDesignation || '').trim();

  sheet.innerHTML = `
    <div class="mc-doc-inner">
      <div class="mc-doc-top-box-row">
        <div class="mc-doc-mushak-box">Mushuk-6.6</div>
      </div>

      <div class="mc-doc-header">
        <div class="mc-doc-gov">Government of the People's Republic of Bangladesh</div>
        <div class="mc-doc-nbr">National Board of Revenue</div>
        <div class="mc-doc-title">Withholding Certificate</div>
        <div class="mc-doc-rule">[See Clauses (Cha) of Sub -Rule (1) of Rule 40]</div>
      </div>

      <div class="mc-doc-meta">
        <div class="mc-doc-meta-row">
          <div class="mc-doc-meta-label">Name of Withholding Entity</div>
          <div class="mc-doc-meta-colon">:</div>
          <div class="mc-doc-meta-value mc-doc-meta-value-wide">${valSpan(clientName)}</div>
        </div>
        <div class="mc-doc-meta-row">
          <div class="mc-doc-meta-label">Address of Withholding Entity</div>
          <div class="mc-doc-meta-colon">:</div>
          <div class="mc-doc-meta-value mc-doc-meta-value-wide">${valSpan(clientAddress)}</div>
        </div>
        <div class="mc-doc-meta-row">
          <div class="mc-doc-meta-label">BIN of Withholding Entity (If applicable)</div>
          <div class="mc-doc-meta-colon">:</div>
          <div class="mc-doc-meta-value mc-doc-meta-value-wide">${valSpan(clientBin)}</div>
        </div>
        <div class="mc-doc-meta-row mc-doc-meta-split">
          <div class="mc-doc-meta-left">
            <div class="mc-doc-meta-label">Certificate No.</div>
            <div class="mc-doc-meta-colon">:</div>
            <div class="mc-doc-meta-value">${valSpan(certNo)}</div>
          </div>
          <div class="mc-doc-meta-right">
            <span class="mc-doc-issue-label">Date of Issue:</span>
            ${valSpan(issueDateDisp)}
          </div>
        </div>
      </div>

      <p class="mc-doc-para">
        This is to certify that VAT has been deducted at source from the supplier having VAT deductible at Source in accordance with section 49 of the Act. The VAT so deducted has been deposited in the government treasury by book transfer/treasury challan/increasing adjustment in the return. A copy has been attached (If Applicable).
      </p>

      <table class="mc-doc-table">
        <thead>
          <tr>
            <th rowspan="2" class="mc-col-sl">SL</th>
            <th colspan="2" class="mc-col-supplier">Supplier</th>
            <th colspan="2" class="mc-col-invoice">Concerned tax Invoice</th>
            <th rowspan="2" class="mc-col-amount">Total Value of Supply<br>1(Taka)</th>
            <th rowspan="2" class="mc-col-vat">Amount of VAT<br>(Taka)</th>
            <th rowspan="2" class="mc-col-withheld">Amount of VAT<br>withheld at source</th>
          </tr>
          <tr>
            <th class="mc-col-sup-name">Name</th>
            <th class="mc-col-sup-bin">BIN</th>
            <th class="mc-col-inv-no">Number</th>
            <th class="mc-col-inv-date">Issue Date</th>
          </tr>
        </thead>
        <tbody>
          <tr class="mc-doc-body-row">
            <td class="mc-center">1</td>
            <td class="mc-left mc-sup-name-cell">${valSpan(supplierName)}</td>
            <td class="mc-center mc-nowrap">${valSpan(supplierBin)}</td>
            <td class="mc-center">${valSpan(invNo)}</td>
            <td class="mc-center">${valSpan(invDate)}</td>
            <td class="mc-right">${valSpan(supplyDisp)}</td>
            <td class="mc-right">${valSpan(vatDisp)}</td>
            <td class="mc-right">${valSpan(withheldDisp)}</td>
          </tr>
        </tbody>
        <tfoot>
          <tr class="mc-doc-total-row">
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td class="mc-total-lbl">Total=</td>
            <td class="mc-right mc-total-val">${valSpan(withheldDisp)}</td>
          </tr>
        </tfoot>
      </table>

      <div class="mc-doc-sign-block">
        <div class="mc-doc-sign-heading">Officer-in-charge:</div>
        <div class="mc-doc-sign-row">
          <span class="mc-doc-sign-lbl">Signature</span>
          <span class="mc-doc-sign-colon">:</span>
          <span class="mc-doc-sign-line"></span>
        </div>
        <div class="mc-doc-sign-row">
          <span class="mc-doc-sign-lbl">Name</span>
          <span class="mc-doc-sign-colon">:</span>
          <span class="mc-doc-sign-fill">${escapeHtml(officerName)}</span>
        </div>
        <div class="mc-doc-sign-row">
          <span class="mc-doc-sign-lbl">Designation</span>
          <span class="mc-doc-sign-colon">:</span>
          <span class="mc-doc-sign-fill">${escapeHtml(officerDesig)}</span>
        </div>
      </div>

      <div class="mc-doc-footnote">(1) Price inclusive of VAT and VAT (if any).</div>
    </div>
  `;

  updatePreviewZoom();
}

function updatePreviewZoom() {
  const scrollWrap = mcState.els.previewScroll;
  const sheet = mcState.els.sheet;
  if (!scrollWrap || !sheet) return;
  const avail = scrollWrap.clientWidth - 16;
  const targetWidth = 794;
  if (avail > 100 && avail < targetWidth) {
    const scale = Math.max(0.32, Math.min(1, avail / targetWidth));
    sheet.style.setProperty('--g4s-a4-zoom', scale.toFixed(4));
  } else {
    sheet.style.setProperty('--g4s-a4-zoom', '1');
  }
}

async function fetchClientsFromSheet(silent = false) {
  if (mcState.loadingList) return;
  const apiUrl = getApiUrl();
  if (!apiUrl) {
    updateSheetBadge('warn', tr('mc.sheetNoUrl', 'Sheet URL not configured'));
    return;
  }

  mcState.loadingList = true;
  if (mcState.els.refreshBtn) mcState.els.refreshBtn.disabled = true;
  updateSheetBadge('busy', tr('mc.syncingSheet', 'Syncing...'));
  renderClientList();

  try {
    const data = await callBackend({ action: 'mushaklist' });
    if (data && data.ok) {
      mcState.clients = Array.isArray(data.clients) ? data.clients : [];
      mcState.lastSheetTabName = data.tabName || 'Mushak Challan 6.6';
      mcState.loadedOnce = true;
      saveClientsCache(mcState.clients);
      updateSheetBadge('ok', `${mcState.lastSheetTabName} · ${mcState.clients.length}`);
      if (!silent) {
        showBanner('success', tr('mc.syncedOk', 'Synced {count} client(s) from "{tab}".', {
          count: mcState.clients.length,
          tab: mcState.lastSheetTabName
        }), { autoMs: 2800 });
      }
    } else if (data && data.code === 'UNKNOWN_ACTION') {
      updateSheetBadge('warn', tr('mc.redeployNeeded', 'Redeploy Apps Script'));
      if (!silent) {
        showBanner('info', tr('mc.redeployMsg', 'Update & redeploy AttendanceCode.gs in Apps Script to create the "Mushak Challan 6.6" tab. Local cache is active meanwhile.'));
      }
    } else {
      updateSheetBadge('error', tr('mc.syncFailedShort', 'Sync failed'));
      if (!silent) {
        showBanner('error', (data && data.message) || tr('mc.syncFailed', 'Could not load clients from Google Sheet.'));
      }
    }
  } catch (err) {
    updateSheetBadge('warn', tr('mc.offlineCache', 'Using local cache'));
    if (!silent) {
      showBanner('error', tr('mc.networkError', 'Could not reach Google Sheet. Showing cached clients.'));
    }
  } finally {
    mcState.loadingList = false;
    if (mcState.els.refreshBtn) mcState.els.refreshBtn.disabled = false;
    renderClientList();
  }
}

async function saveClientToSheet() {
  if (mcState.savingClient) return;
  const name = String(mcState.draft.clientName || '').trim();
  if (!name) {
    showBanner('error', tr('mc.clientNameRequired', 'Enter Client Name before saving.'));
    mcState.els.clientName?.focus();
    return;
  }

  mcState.savingClient = true;
  if (mcState.els.saveBtn) mcState.els.saveBtn.disabled = true;
  const origLabel = mcState.els.saveBtnLabel ? mcState.els.saveBtnLabel.textContent : '';
  if (mcState.els.saveBtnLabel) mcState.els.saveBtnLabel.textContent = tr('mc.saving', 'Saving...');

  const payload = {
    action: 'mushaksave',
    id: mcState.draft.id || '',
    clientName: name,
    clientAddress: String(mcState.draft.clientAddress || '').trim(),
    clientBin: String(mcState.draft.clientBin || '').trim(),
    certificateNo: String(mcState.draft.certificateNo || '').trim(),
    dateOfIssue: String(mcState.draft.dateOfIssue || '').trim(),
    mushak63No: String(mcState.draft.mushak63No || '').trim(),
    mushak63Date: String(mcState.draft.mushak63Date || '').trim(),
    supplyAmount: String(mcState.draft.supplyAmount || '').trim(),
    vatAmount: String(mcState.draft.vatAmount || '').trim(),
    vatWithheld: String(mcState.draft.vatWithheld !== '' ? mcState.draft.vatWithheld : mcState.draft.vatAmount).trim(),
    officerName: String(mcState.draft.officerName || '').trim(),
    officerDesignation: String(mcState.draft.officerDesignation || '').trim()
  };

  try {
    const data = await callBackend(payload);
    if (data && data.ok) {
      mcState.clients = Array.isArray(data.clients) ? data.clients : mcState.clients;
      mcState.lastSheetTabName = data.tabName || 'Mushak Challan 6.6';
      if (data.client && data.client.id) {
        mcState.draft.id = data.client.id;
      }
      saveDraftToStorage();
      saveClientsCache(mcState.clients);
      updateSheetBadge('ok', `${mcState.lastSheetTabName} · ${mcState.clients.length}`);
      renderActiveClientBadge();
      renderClientList();
      showBanner('success', data.message || tr('mc.savedOk', 'Client saved to "Mushak Challan 6.6".'), { autoMs: 3600 });

      if (typeof mcState.deps.recordMasterlog === 'function') {
        mcState.deps.recordMasterlog({
          category: 'developer',
          module: 'Mushak Challan 6.6',
          action: 'Save Client',
          status: 'success',
          target: name,
          details: `Saved client ${mcState.draft.id || ''} in ${mcState.lastSheetTabName}`
        });
      }
    } else if (data && data.code === 'UNKNOWN_ACTION') {
      saveLocalClientFallback(payload);
      updateSheetBadge('warn', tr('mc.redeployNeeded', 'Redeploy Apps Script'));
      showBanner('info', tr('mc.savedLocalRedeploy', 'Saved locally for now. Redeploy AttendanceCode.gs in Apps Script to sync into the "Mushak Challan 6.6" sheet tab.'));
    } else {
      showBanner('error', (data && data.message) || tr('mc.saveFailed', 'Could not save client to Google Sheet.'));
    }
  } catch (err) {
    saveLocalClientFallback(payload);
    updateSheetBadge('warn', tr('mc.offlineCache', 'Using local cache'));
    showBanner('info', tr('mc.savedLocalOffline', 'Could not reach Google Sheet — saved locally on this device.'));
  } finally {
    mcState.savingClient = false;
    if (mcState.els.saveBtn) mcState.els.saveBtn.disabled = false;
    if (mcState.els.saveBtnLabel) mcState.els.saveBtnLabel.textContent = origLabel || tr('mc.saveClient', 'Save Client to Sheet');
  }
}

function saveLocalClientFallback(payload) {
  const id = payload.id || `LOCAL-${Date.now().toString(36).toUpperCase()}`;
  const entry = {
    id,
    clientName: payload.clientName,
    clientAddress: payload.clientAddress,
    clientBin: payload.clientBin,
    certificateNo: payload.certificateNo,
    dateOfIssue: payload.dateOfIssue,
    mushak63No: payload.mushak63No,
    mushak63Date: payload.mushak63Date,
    supplyAmount: payload.supplyAmount,
    vatAmount: payload.vatAmount,
    vatWithheld: payload.vatWithheld,
    officerName: payload.officerName,
    officerDesignation: payload.officerDesignation,
    updatedAt: 'Local'
  };
  const idx = mcState.clients.findIndex((c) => c.id === id || (!payload.id && c.clientName.toLowerCase() === payload.clientName.toLowerCase()));
  if (idx >= 0) mcState.clients[idx] = entry;
  else mcState.clients.unshift(entry);
  mcState.draft.id = id;
  saveDraftToStorage();
  saveClientsCache(mcState.clients);
  renderActiveClientBadge();
  renderClientList();
}

async function deleteClientFromSheet(id) {
  if (!id || mcState.deletingId) return;
  mcState.deletingId = id;
  renderClientList();

  if (String(id).startsWith('LOCAL-')) {
    mcState.clients = mcState.clients.filter((c) => c.id !== id);
    saveClientsCache(mcState.clients);
    if (mcState.draft.id === id) {
      mcState.draft.id = '';
      saveDraftToStorage();
      renderActiveClientBadge();
    }
    mcState.deletingId = '';
    mcState.pendingDeleteId = '';
    renderClientList();
    showBanner('success', tr('mc.deletedLocal', 'Removed local client.'), { autoMs: 2600 });
    return;
  }

  try {
    const data = await callBackend({ action: 'mushakdelete', id });
    if (data && data.ok) {
      mcState.clients = Array.isArray(data.clients)
        ? data.clients
        : mcState.clients.filter((c) => c.id !== id);
      saveClientsCache(mcState.clients);
      if (mcState.draft.id === id) {
        mcState.draft.id = '';
        saveDraftToStorage();
        renderActiveClientBadge();
      }
      updateSheetBadge('ok', `${mcState.lastSheetTabName} · ${mcState.clients.length}`);
      showBanner('success', data.message || tr('mc.deletedOk', 'Client deleted from sheet.'), { autoMs: 2800 });
    } else {
      showBanner('error', (data && data.message) || tr('mc.deleteFailed', 'Could not delete client.'));
    }
  } catch (_) {
    showBanner('error', tr('mc.deleteNetworkError', 'Could not reach Google Sheet to delete client.'));
  } finally {
    mcState.deletingId = '';
    mcState.pendingDeleteId = '';
    renderClientList();
  }
}

function loadClientIntoDraft(id) {
  const found = mcState.clients.find((c) => c.id === id);
  if (!found) return;
  mcState.draft = {
    ...createDefaultDraft(),
    id: found.id || '',
    clientName: found.clientName || '',
    clientAddress: found.clientAddress || '',
    clientBin: found.clientBin || '',
    certificateNo: found.certificateNo || '',
    dateOfIssue: found.dateOfIssue || '',
    supplierName: mcState.draft.supplierName || DEFAULT_SUPPLIER_NAME,
    supplierBin: mcState.draft.supplierBin || DEFAULT_SUPPLIER_BIN,
    mushak63No: found.mushak63No || '',
    mushak63Date: found.mushak63Date || '',
    serviceCharge: (() => {
      const tot = parseNumeric(found.supplyAmount);
      const vat = parseNumeric(found.vatAmount);
      if (Number.isFinite(tot) && Number.isFinite(vat)) {
        return (Math.round((tot - vat) * 100) / 100).toFixed(2);
      }
      return '';
    })(),
    supplyAmount: found.supplyAmount || '',
    vatRate: 'manual',
    vatAmount: found.vatAmount || '',
    vatWithheld: found.vatWithheld !== '' ? found.vatWithheld : (found.vatAmount || ''),
    vatWithheldManual: Boolean(found.vatWithheld && found.vatAmount && found.vatWithheld !== found.vatAmount),
    officerName: found.officerName || '',
    officerDesignation: found.officerDesignation || ''
  };
  saveDraftToStorage();
  renderFormFromDraft();
  renderA4Sheet();
  renderClientList();
  showBanner('success', tr('mc.clientLoaded', 'Loaded "{name}".', { name: found.clientName }), { autoMs: 2200 });
}

function resetFormForNew(keepSupplier = true) {
  const next = createDefaultDraft();
  if (keepSupplier) {
    next.supplierName = mcState.draft.supplierName || DEFAULT_SUPPLIER_NAME;
    next.supplierBin = mcState.draft.supplierBin || DEFAULT_SUPPLIER_BIN;
  }
  mcState.draft = next;
  saveDraftToStorage();
  renderFormFromDraft();
  renderA4Sheet();
  renderClientList();
  showBanner('info', tr('mc.newReady', 'Cleared form for a new Mushak-6.6 certificate.'), { autoMs: 2000 });
}

function buildPdfFileName() {
  const safe = (str) => String(str || '').trim().replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  const client = safe(mcState.draft.clientName) || 'Client';
  const cert = safe(mcState.draft.certificateNo || mcState.draft.mushak63No) || toIsoDate(new Date()) || 'Draft';
  return `Mushak_6_6_${client}_${cert}.pdf`;
}

function triggerPrint() {
  if (!mcState.els.sheet) return;
  document.body.classList.add('print-mushak-challan');
  const cleanup = () => {
    document.body.classList.remove('print-mushak-challan');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1200);
  }, 80);
}

async function downloadPdf() {
  const sheet = mcState.els.sheet;
  if (!sheet || mcState.pdfBusy) return;

  if (typeof window.html2canvas !== 'function' || !window.jspdf || typeof window.jspdf.jsPDF !== 'function') {
    showBanner('info', tr('mc.pdfFallbackPrint', 'PDF library still loading — opening Print dialog instead.'), { autoMs: 3000 });
    triggerPrint();
    return;
  }

  mcState.pdfBusy = true;
  if (mcState.els.pdfBtn) mcState.els.pdfBtn.disabled = true;
  showBanner('info', tr('mc.generatingPdf', 'Generating Mushak-6.6 A4 PDF...'));

  const pdfProg = window.G4SPdfProgress;
  const pdfTask = pdfProg && typeof pdfProg.start === 'function'
    ? pdfProg.start({ title: 'Mushak Challan 6.6', detail: 'Rendering A4 certificate...', initialPct: 18 })
    : null;

  let stage = null;
  try {
    if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
    if (pdfTask) pdfTask.throwIfCancelled();

    stage = document.createElement('div');
    stage.className = 'mc-pdf-stage';
    const clone = sheet.cloneNode(true);
    clone.classList.add('mc-a4-capture');
    clone.style.removeProperty('--g4s-a4-zoom');
    stage.appendChild(clone);
    document.body.appendChild(stage);

    const canvas = await window.html2canvas(clone, {
      scale: 2.2,
      useCORS: true,
      backgroundColor: '#ffffff',
      width: 794,
      windowWidth: 794
    });
    if (pdfTask) pdfTask.throwIfCancelled();
    if (pdfTask) pdfTask.update(82, 'Creating A4 PDF...');

    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const imgData = canvas.toDataURL('image/jpeg', 0.96);
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const marginX = 10;
    const marginY = 10;
    const maxW = pageW - marginX * 2;
    const maxH = pageH - marginY * 2;
    let imgW = maxW;
    let imgH = (canvas.height * imgW) / canvas.width;
    if (imgH > maxH) {
      imgH = maxH;
      imgW = (canvas.width * imgH) / canvas.height;
    }
    const x = marginX + (maxW - imgW) / 2;
    pdf.addImage(imgData, 'JPEG', x, marginY, imgW, imgH);

    const fileName = buildPdfFileName();
    if (window.AndroidBlobBridge && typeof window.AndroidBlobBridge.saveBase64File === 'function') {
      const dataUrl = pdf.output('datauristring');
      if (pdfTask) pdfTask.finish('PDF Ready!');
      window.AndroidBlobBridge.saveBase64File(dataUrl, fileName, 'application/pdf');
    } else {
      if (pdfTask) pdfTask.finish('PDF Ready!');
      pdf.save(fileName);
    }

    showBanner('success', tr('mc.pdfSaved', 'PDF ready: {file}', { file: fileName }), { autoMs: 3200 });

    if (typeof mcState.deps.recordMasterlog === 'function') {
      mcState.deps.recordMasterlog({
        category: 'developer',
        module: 'Mushak Challan 6.6',
        action: 'Download A4 PDF',
        status: 'success',
        target: mcState.draft.clientName || 'Draft',
        details: `Downloaded ${fileName}`
      });
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      showBanner('', '');
      return;
    }
    showBanner('error', tr('mc.pdfFailed', 'Could not generate PDF. Try Print to save as PDF.'), { autoMs: 4000 });
  } finally {
    if (pdfTask && !pdfTask.isCancelled()) pdfTask.finish();
    if (stage && stage.parentNode) stage.parentNode.removeChild(stage);
    mcState.pdfBusy = false;
    if (mcState.els.pdfBtn) mcState.els.pdfBtn.disabled = false;
  }
}

function bindEvents() {
  const e = mcState.els;
  const fieldMap = [
    ['clientName', 'clientName'],
    ['clientAddress', 'clientAddress'],
    ['clientBin', 'clientBin'],
    ['certificateNo', 'certificateNo'],
    ['dateOfIssue', 'dateOfIssue'],
    ['supplierName', 'supplierName'],
    ['supplierBin', 'supplierBin'],
    ['mushak63No', 'mushak63No'],
    ['mushak63Date', 'mushak63Date'],
    ['serviceCharge', 'serviceCharge'],
    ['supplyAmount', 'supplyAmount'],
    ['vatAmount', 'vatAmount'],
    ['vatWithheld', 'vatWithheld'],
    ['officerName', 'officerName'],
    ['officerDesignation', 'officerDesignation']
  ];

  fieldMap.forEach(([elKey, draftKey]) => {
    const input = e[elKey];
    if (!input) return;
    input.addEventListener('input', () => {
      mcState.draft[draftKey] = input.value;
      if (draftKey === 'serviceCharge') {
        recalculateVatFromServiceCharge(false);
        if (e.vatAmount) e.vatAmount.value = mcState.draft.vatAmount;
        if (e.vatWithheld && !mcState.draft.vatWithheldManual) e.vatWithheld.value = mcState.draft.vatWithheld;
        if (e.supplyAmount) e.supplyAmount.value = mcState.draft.supplyAmount;
      } else if (draftKey === 'supplyAmount') {
        backCalculateFromInclusiveTotal(false);
        if (e.serviceCharge) e.serviceCharge.value = mcState.draft.serviceCharge;
        if (mcState.draft.vatRate !== 'manual') {
          if (e.vatAmount) e.vatAmount.value = mcState.draft.vatAmount;
          if (e.vatWithheld && !mcState.draft.vatWithheldManual) e.vatWithheld.value = mcState.draft.vatWithheld;
        }
      } else if (draftKey === 'vatAmount') {
        mcState.draft.vatRate = 'manual';
        syncRateButtons();
        if (!mcState.draft.vatWithheldManual) {
          mcState.draft.vatWithheld = input.value;
          if (e.vatWithheld) e.vatWithheld.value = input.value;
        }
        if (String(mcState.draft.serviceCharge || '').trim() !== '') {
          syncSupplyTotalFromServiceAndVat();
          if (e.supplyAmount) e.supplyAmount.value = mcState.draft.supplyAmount;
        }
      } else if (draftKey === 'vatWithheld') {
        mcState.draft.vatWithheldManual = input.value !== '' && input.value !== mcState.draft.vatAmount;
      } else if (draftKey === 'mushak63Date' || draftKey === 'dateOfIssue') {
        renderIssueDateHint();
      }
      saveDraftToStorage();
      renderA4Sheet();
    });
  });

  if (e.rateGroup) {
    e.rateGroup.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-mc-rate]');
      if (!btn) return;
      const rate = btn.getAttribute('data-mc-rate') || '15';
      mcState.draft.vatRate = rate;
      if (rate !== 'manual') {
        mcState.draft.vatWithheldManual = false;
        if (String(mcState.draft.serviceCharge || '').trim() !== '') {
          recalculateVatFromServiceCharge(true);
        } else if (String(mcState.draft.supplyAmount || '').trim() !== '') {
          backCalculateFromInclusiveTotal(true);
        }
        if (e.serviceCharge) e.serviceCharge.value = mcState.draft.serviceCharge;
        if (e.vatAmount) e.vatAmount.value = mcState.draft.vatAmount;
        if (e.vatWithheld) e.vatWithheld.value = mcState.draft.vatWithheld;
        if (e.supplyAmount) e.supplyAmount.value = mcState.draft.supplyAmount;
      }
      syncRateButtons();
      saveDraftToStorage();
      renderA4Sheet();
    });
  }

  if (e.issueTodayBtn) {
    e.issueTodayBtn.addEventListener('click', () => {
      mcState.draft.dateOfIssue = toIsoDate(new Date());
      if (e.dateOfIssue) e.dateOfIssue.value = mcState.draft.dateOfIssue;
      saveDraftToStorage();
      renderIssueDateHint();
      renderA4Sheet();
    });
  }

  if (e.issuePlus4Btn) {
    e.issuePlus4Btn.addEventListener('click', () => {
      const base = parseIsoDate(mcState.draft.mushak63Date) || new Date();
      mcState.draft.dateOfIssue = toIsoDate(addDays(base, 4));
      if (e.dateOfIssue) e.dateOfIssue.value = mcState.draft.dateOfIssue;
      saveDraftToStorage();
      renderIssueDateHint();
      renderA4Sheet();
    });
  }

  if (e.clientSearch) {
    e.clientSearch.addEventListener('input', () => {
      mcState.clientSearch = e.clientSearch.value;
      renderClientList();
    });
  }

  if (e.clientList) {
    e.clientList.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-mc-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-mc-action');
      const id = btn.getAttribute('data-mc-id') || '';
      if (action === 'load') {
        loadClientIntoDraft(id);
      } else if (action === 'ask-delete') {
        mcState.pendingDeleteId = id;
        renderClientList();
      } else if (action === 'cancel-delete') {
        mcState.pendingDeleteId = '';
        renderClientList();
      } else if (action === 'confirm-delete') {
        deleteClientFromSheet(id);
      }
    });
  }

  if (e.refreshBtn) e.refreshBtn.addEventListener('click', () => fetchClientsFromSheet(false));
  if (e.newClientBtn) e.newClientBtn.addEventListener('click', () => resetFormForNew(true));
  if (e.resetBtn) e.resetBtn.addEventListener('click', () => resetFormForNew(true));
  if (e.saveBtn) e.saveBtn.addEventListener('click', saveClientToSheet);
  if (e.pdfBtn) e.pdfBtn.addEventListener('click', downloadPdf);
  if (e.printBtn) e.printBtn.addEventListener('click', triggerPrint);

  window.addEventListener('resize', updatePreviewZoom);
  if (typeof ResizeObserver === 'function' && e.previewScroll) {
    mcState.resizeObs = new ResizeObserver(() => updatePreviewZoom());
    mcState.resizeObs.observe(e.previewScroll);
  }

  window.addEventListener('g4s:open-mushak-challan', () => {
    const allowed = syncGateUi();
    renderFormFromDraft();
    renderA4Sheet();
    renderClientList();
    if (allowed && !mcState.loadedOnce) {
      fetchClientsFromSheet(true);
    }
    setTimeout(updatePreviewZoom, 60);
  });
}

function cacheElements() {
  mcState.els = {
    view: document.getElementById('tools-mushak-challan-view'),
    gate: document.getElementById('mc-gate'),
    content: document.getElementById('mc-content'),
    banner: document.getElementById('mc-banner'),
    bannerText: document.getElementById('mc-banner-text'),
    sheetStatus: document.getElementById('mc-sheet-status'),
    clientCount: document.getElementById('mc-client-count'),
    clientSearch: document.getElementById('mc-client-search'),
    clientList: document.getElementById('mc-client-list'),
    refreshBtn: document.getElementById('mc-refresh-btn'),
    newClientBtn: document.getElementById('mc-new-client-btn'),
    activeClientBadge: document.getElementById('mc-active-client-badge'),
    clientName: document.getElementById('mc-client-name'),
    clientAddress: document.getElementById('mc-client-address'),
    clientBin: document.getElementById('mc-client-bin'),
    certificateNo: document.getElementById('mc-certificate-no'),
    dateOfIssue: document.getElementById('mc-date-of-issue'),
    issueTodayBtn: document.getElementById('mc-issue-today-btn'),
    issuePlus4Btn: document.getElementById('mc-issue-plus4-btn'),
    issueHint: document.getElementById('mc-issue-hint'),
    supplierName: document.getElementById('mc-supplier-name'),
    supplierBin: document.getElementById('mc-supplier-bin'),
    mushak63No: document.getElementById('mc-mushak63-no'),
    mushak63Date: document.getElementById('mc-mushak63-date'),
    serviceCharge: document.getElementById('mc-service-charge'),
    supplyAmount: document.getElementById('mc-supply-amount'),
    rateGroup: document.getElementById('mc-vat-rate-group'),
    vatAmount: document.getElementById('mc-vat-amount'),
    vatWithheld: document.getElementById('mc-vat-withheld'),
    officerName: document.getElementById('mc-officer-name'),
    officerDesignation: document.getElementById('mc-officer-designation'),
    saveBtn: document.getElementById('mc-save-btn'),
    saveBtnLabel: document.getElementById('mc-save-btn-label'),
    pdfBtn: document.getElementById('mc-pdf-btn'),
    printBtn: document.getElementById('mc-print-btn'),
    resetBtn: document.getElementById('mc-reset-btn'),
    previewScroll: document.getElementById('mc-preview-scroll'),
    sheet: document.getElementById('mc-a4-sheet')
  };
}

export function refreshMushakChallanLanguage() {
  if (!mcState.initialized) return;
  renderIssueDateHint();
  renderActiveClientBadge();
  renderClientList();
  renderA4Sheet();
}

export function initMushakChallanModule(deps = {}) {
  mcState.deps = { ...mcState.deps, ...deps };
  if (mcState.initialized) return;
  cacheElements();
  if (!mcState.els.view) return;
  mcState.draft = loadDraftFromStorage();
  mcState.clients = loadClientsCache();
  bindEvents();
  syncGateUi();
  renderFormFromDraft();
  renderClientList();
  renderA4Sheet();
  mcState.initialized = true;
}
