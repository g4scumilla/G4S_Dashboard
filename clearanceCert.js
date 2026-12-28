/**
 * Clearance Certificate of Direct Staff Module (clearanceCert.js)
 * Replicates the official A4 G4S Secure Solutions Bangladesh (P) Ltd
 * "CLEARANCE CERTIFICATE OF DIRECT STAFF" form.
 * - Editable & auto-fillable: Region/Branch Part (with Clock No lookup + ticks).
 * - Static blank paper template: HR & Admin, Supply Chain, Roster & Payroll, Finance.
 * - Supports live A4 preview, single-page Print A4, and A4 PDF download (Web + Android APK).
 */

const CC_DRAFT_KEY = 'g4s_clearance_cert_draft_v2';
const CC_MAX_SUGGESTIONS = 8;
const CC_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const CC_TICK_SVG =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.8 8.4l3.3 3.3 7.1-7.4"/></svg>';

const CC_BRANCH_ITEMS = [
  { key: 'qtyShirt', label: 'Shirt', unit: 'pcs', id: 'cc-qty-shirt', defaultQty: 1 },
  { key: 'qtyTrouser', label: 'Trouser', unit: 'pcs', id: 'cc-qty-trouser', defaultQty: 1 },
  { key: 'qtyBoot', label: 'Boot', unit: 'pair', id: 'cc-qty-boot', defaultQty: 0 },
  { key: 'qtyCap', label: 'Cap', unit: 'pcs', id: 'cc-qty-cap', defaultQty: 0 },
  { key: 'qtyLanyard', label: 'Lanyard', unit: 'pcs', id: 'cc-qty-lanyard', defaultQty: 0 },
  { key: 'qtyWhistle', label: 'Whistle', unit: 'pcs', id: 'cc-qty-whistle', defaultQty: 0 },
  { key: 'qtyJacket', label: 'Jacket', unit: 'pcs', id: 'cc-qty-jacket', defaultQty: 0 },
  { key: 'qtySafetyVest', label: 'Safety Vest', unit: 'pcs', id: 'cc-qty-safety-vest', defaultQty: 0 },
  { key: 'qtyGpSim', label: 'GP SIM', unit: 'pcs', id: 'cc-qty-gp-sim', defaultQty: 0 }
];

const CC_ITEM_LETTERS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];

const ccState = {
  initialized: false,
  lookupBusy: false,
  pdfBusy: false,
  endpointUnsupported: false,
  recruitmentCache: null,
  lastLoadedClock: '',
  draft: {
    name: '',
    mobile: '',
    clock: '',
    designation: '',
    region: 'Cumilla',
    bankName: '',
    resignSubDate: '',
    lastDutyDate: '',
    reason: 'resignation', // 'resignation' | 'retirement' | 'termination' | 'dismissal' | ''
    writtenNotice: 'no', // 'yes' | 'no' | ''
    comment: '',
    noItemsDeposited: '', // '1' | ''
    qtyShirt: '',
    qtyTrouser: '',
    qtyBoot: '',
    qtyCap: '',
    qtyLanyard: '',
    qtyWhistle: '',
    qtyJacket: '',
    qtySafetyVest: '',
    qtyGpSim: ''
  },
  deps: {
    appState: null,
    getApiUrl: () => '',
    loadDirectory: async () => {},
    t: (k) => k,
    getLang: () => 'en',
    recordMasterlog: null
  },
  els: {}
};

function $(id) {
  return document.getElementById(id);
}

function cleanVal(v) {
  return String(v === null || v === undefined ? '' : v).trim();
}

function sanitizeSingleDigitQty(raw) {
  const digits = String(raw === null || raw === undefined ? '' : raw).replace(/\D/g, '');
  return digits ? digits.slice(-1) : '';
}

function normalizeClock(raw) {
  return cleanVal(raw).replace(/\s+/g, '');
}

function stripLeadingZeros(raw) {
  const s = normalizeClock(raw);
  if (!/^\d+$/.test(s)) return '';
  return s.replace(/^0+/, '') || '0';
}

function sameClock(a, b) {
  const ca = normalizeClock(a).toLowerCase();
  const cb = normalizeClock(b).toLowerCase();
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const sa = stripLeadingZeros(ca);
  const sb = stripLeadingZeros(cb);
  return Boolean(sa && sb && sa === sb);
}

function tr(key, fallback, vars) {
  const fn = ccState.deps && ccState.deps.t;
  let text = fallback;
  if (typeof fn === 'function') {
    const val = fn(key);
    if (val && val !== key) text = val;
  }
  if (vars && typeof text === 'string') {
    Object.keys(vars).forEach((k) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(vars[k]));
    });
  }
  return text;
}

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDateDMY(iso) {
  const s = cleanVal(iso);
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return s;
  const monIdx = Number(m[2]) - 1;
  const mon = CC_MONTHS[monIdx] || m[2];
  return `${m[3]}-${mon}-${m[1]}`;
}

function showBanner(kind, message, { autoMs = 0 } = {}) {
  const banner = ccState.els.banner;
  const textEl = ccState.els.bannerText;
  if (!banner || !textEl) return;
  if (ccState._bannerTimer) {
    clearTimeout(ccState._bannerTimer);
    ccState._bannerTimer = null;
  }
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
  if (autoMs > 0) {
    ccState._bannerTimer = setTimeout(() => {
      if (banner) banner.classList.add('hidden');
    }, autoMs);
  }
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(CC_DRAFT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    Object.keys(ccState.draft).forEach((k) => {
      if (typeof parsed[k] === 'string') {
        ccState.draft[k] = parsed[k];
      }
    });
    ccState.draft.bankName = '';
    CC_BRANCH_ITEMS.forEach((item) => {
      ccState.draft[item.key] = sanitizeSingleDigitQty(ccState.draft[item.key]);
    });
  } catch (_) {}
}

function saveDraft() {
  try {
    localStorage.setItem(CC_DRAFT_KEY, JSON.stringify(ccState.draft));
  } catch (_) {}
}

function syncFormFromDraft() {
  const d = ccState.draft;
  const e = ccState.els;
  if (e.name) e.name.value = d.name;
  if (e.mobile) e.mobile.value = d.mobile;
  if (e.clock) e.clock.value = d.clock;
  if (e.designation) e.designation.value = d.designation;
  if (e.region) e.region.value = d.region;
  if (e.bankName) e.bankName.value = d.bankName;
  if (e.resignSubDate) e.resignSubDate.value = d.resignSubDate;
  if (e.lastDutyDate) e.lastDutyDate.value = d.lastDutyDate;
  if (e.comment) e.comment.value = d.comment;
  CC_BRANCH_ITEMS.forEach((item) => {
    const input = e.branchInputs && e.branchInputs[item.key];
    if (input) input.value = d[item.key] || '';
  });

  syncQtyQuickButtons();

  const noItemsOn = d.noItemsDeposited === '1';
  if (e.noItemsBtn) {
    e.noItemsBtn.classList.toggle('is-active', noItemsOn);
    e.noItemsBtn.setAttribute('aria-pressed', noItemsOn ? 'true' : 'false');
  }
  if (e.branchGrid) {
    e.branchGrid.classList.toggle('is-muted', noItemsOn);
  }

  if (Array.isArray(e.reasonBtns)) {
    e.reasonBtns.forEach((btn) => {
      const val = btn.getAttribute('data-cc-reason') || '';
      const active = val === d.reason;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  if (Array.isArray(e.noticeBtns)) {
    e.noticeBtns.forEach((btn) => {
      const val = btn.getAttribute('data-cc-notice') || '';
      const active = val === d.writtenNotice;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  if (e.noticeGroup) {
    const isResign = d.reason === 'resignation';
    e.noticeGroup.classList.toggle('is-muted', !isResign);
    if (Array.isArray(e.noticeBtns)) {
      e.noticeBtns.forEach((btn) => {
        btn.disabled = !isResign;
      });
    }
  }

  if (e.moreSummaryMeta) {
    const parts = [];
    const branchTxt = cleanVal(d.region) || 'Cumilla';
    parts.push(branchTxt);
    if (d.reason) {
      const reasonMap = {
        resignation: tr('cc.reason.resignation', 'Resignation'),
        retirement: tr('cc.reason.retirement', 'Retirement'),
        termination: tr('cc.reason.termination', 'Termination'),
        dismissal: tr('cc.reason.dismissal', 'Dismissal')
      };
      parts.push(reasonMap[d.reason] || d.reason);
    }
    if ((!d.reason || d.reason === 'resignation') && d.writtenNotice) {
      const noticeVal = d.writtenNotice === 'yes' ? tr('cc.yes', 'YES') : tr('cc.no', 'NO');
      parts.push(`${tr('cc.noticeShort', 'Notice')}: ${noticeVal}`);
    }
    if (cleanVal(d.comment)) {
      parts.push(tr('cc.remarkAdded', 'Remark added'));
    }
    e.moreSummaryMeta.textContent = parts.join(' · ');
  }
}

function setTickBox(el, checked) {
  if (!el) return;
  el.classList.toggle('is-checked', Boolean(checked));
  el.setAttribute('data-checked', checked ? 'true' : 'false');
  el.innerHTML = checked ? CC_TICK_SVG : '';
}

function renderA4Sheet() {
  const d = ccState.draft;
  const e = ccState.els;

  if (e.pName) e.pName.textContent = cleanVal(d.name);
  if (e.pMobile) e.pMobile.textContent = cleanVal(d.mobile);
  if (e.pClock) e.pClock.textContent = cleanVal(d.clock);
  if (e.pDesignation) e.pDesignation.textContent = cleanVal(d.designation);
  if (e.pRegion) e.pRegion.textContent = cleanVal(d.region);
  if (e.pBankName) e.pBankName.textContent = '';
  if (e.pResignSubDate) e.pResignSubDate.textContent = formatDateDMY(d.resignSubDate);
  if (e.pLastDutyDate) e.pLastDutyDate.textContent = formatDateDMY(d.lastDutyDate);
  if (e.pComment) e.pComment.textContent = cleanVal(d.comment);

  renderBranchItemsP2();

  setTickBox(e.tResignation, d.reason === 'resignation');
  setTickBox(e.tRetirement, d.reason === 'retirement');
  setTickBox(e.tTermination, d.reason === 'termination');
  setTickBox(e.tDismissal, d.reason === 'dismissal');

  setTickBox(e.tNoticeYes, d.writtenNotice === 'yes');
  setTickBox(e.tNoticeNo, d.writtenNotice === 'no');
}

function renderBranchItemsP2() {
  const container = ccState.els.p2BranchItems;
  const group = ccState.els.p2BranchGroup;
  if (!container) return;

  const active = [];
  if (ccState.draft.noItemsDeposited === '1') {
    active.push({ text: 'No items are deposited to the branch.' });
  } else {
    CC_BRANCH_ITEMS.forEach((item) => {
      const raw = cleanVal(ccState.draft[item.key]);
      const num = raw === '' ? item.defaultQty : Number(raw);
      if (!Number.isFinite(num) || num <= 0) return;
      const qtyText = Number.isInteger(num) ? String(num) : String(num);
      active.push({ label: item.label, qty: `${qtyText} ${item.unit}` });
    });
  }

  const rowCount = Math.max(5, active.length);
  if (group) {
    group.classList.toggle('cc-p2-group-compact', rowCount > 5);
  }

  container.replaceChildren();
  for (let i = 0; i < rowCount; i++) {
    const row = document.createElement('div');
    row.className = 'cc-p2-item';

    const letter = document.createElement('span');
    letter.className = 'cc-p2-letter';
    letter.textContent = `${CC_ITEM_LETTERS[i] || i + 1})`;

    const val = document.createElement('span');
    val.className = 'cc-p2-item-val';

    const entry = active[i];
    if (entry && entry.label) {
      const kv = document.createElement('span');
      kv.className = 'cc-p2-item-kv';

      const nameEl = document.createElement('span');
      nameEl.className = 'cc-p2-item-name';
      nameEl.textContent = entry.label;

      const colonEl = document.createElement('span');
      colonEl.className = 'cc-p2-item-colon';
      colonEl.textContent = ':';

      const qtyEl = document.createElement('span');
      qtyEl.className = 'cc-p2-item-qty';
      qtyEl.textContent = entry.qty;

      kv.append(nameEl, colonEl, qtyEl);
      val.appendChild(kv);
    } else if (entry && entry.text) {
      val.textContent = entry.text;
    }

    row.append(letter, val);
    container.appendChild(row);
  }
}

function syncQtyQuickButtons() {
  const btns = ccState.els.qtyQuickBtns;
  if (!Array.isArray(btns)) return;
  btns.forEach((btn) => {
    const target = btn.getAttribute('data-cc-qty-target') || '';
    const val = btn.getAttribute('data-cc-qty-val') || '';
    const active = Boolean(target && val && ccState.draft[target] === val);
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function readFieldChange(key, value) {
  ccState.draft[key] = String(value ?? '');
  syncQtyQuickButtons();
  saveDraft();
  renderA4Sheet();
}

function getLocalDirectoryEntries() {
  const appState = ccState.deps.appState;
  return appState && Array.isArray(appState.directory) ? appState.directory : [];
}

function hideSuggestions() {
  if (ccState.els.suggestions) {
    ccState.els.suggestions.classList.add('hidden');
    ccState.els.suggestions.replaceChildren();
  }
}

function updateSuggestions() {
  const input = ccState.els.clock;
  const listEl = ccState.els.suggestions;
  if (!input || !listEl) return;

  const q = cleanVal(input.value).toLowerCase();
  const dir = getLocalDirectoryEntries();
  if (!q || !dir.length) {
    hideSuggestions();
    return;
  }

  const stripped = stripLeadingZeros(q);
  const matches = [];
  for (const item of dir) {
    const c = cleanVal(item.clock).toLowerCase();
    const n = cleanVal(item.name).toLowerCase();
    if (c.startsWith(q) || (stripped && stripLeadingZeros(c).startsWith(stripped)) || n.includes(q)) {
      matches.push(item);
      if (matches.length >= CC_MAX_SUGGESTIONS) break;
    }
  }

  listEl.replaceChildren();
  if (!matches.length) {
    listEl.classList.add('hidden');
    return;
  }

  matches.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cc-suggestion-item';
    btn.setAttribute('role', 'option');

    const clockSpan = document.createElement('span');
    clockSpan.className = 'cc-sug-clock';
    clockSpan.textContent = item.clock;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'cc-sug-name';
    nameSpan.textContent = [item.name, item.rank].filter(Boolean).join(' · ') || item.clock;

    btn.append(clockSpan, nameSpan);
    if (item && item.isInactive) {
      const inactiveTag = document.createElement('span');
      inactiveTag.className = 'cc-sug-inactive-tag';
      inactiveTag.textContent = tr('apps.inactiveTag', 'Inactive');
      btn.appendChild(inactiveTag);
    }
    btn.addEventListener('mousedown', (ev) => ev.preventDefault());
    btn.addEventListener('click', () => {
      ccState.draft.clock = cleanVal(item.clock);
      if (input) input.value = ccState.draft.clock;
      hideSuggestions();
      runAutoFill(ccState.draft.clock);
    });
    listEl.appendChild(btn);
  });

  listEl.classList.remove('hidden');
}

async function fetchJsonGet(apiUrl, paramsObj) {
  if (!apiUrl) return null;
  const sep = apiUrl.indexOf('?') === -1 ? '?' : '&';
  const qs = Object.keys(paramsObj)
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(paramsObj[k] ?? ''))}`)
    .join('&');
  const resp = await fetch(`${apiUrl}${sep}${qs}&_=${Date.now()}`, {
    method: 'GET',
    redirect: 'follow'
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

function findFieldValue(fields, candidateKeys) {
  if (!Array.isArray(fields)) return '';
  for (const k of candidateKeys) {
    const hit = fields.find((f) => cleanVal(f.key).toLowerCase() === k && cleanVal(f.value));
    if (hit) return cleanVal(hit.value);
  }
  return '';
}

async function runAutoFill(rawClock) {
  const clock = normalizeClock(rawClock !== undefined ? rawClock : ccState.els.clock?.value);
  if (!clock) {
    showBanner('error', tr('cc.enterClock', 'Please enter a Clock Number first.'), { autoMs: 2800 });
    if (ccState.els.clock) ccState.els.clock.focus();
    return;
  }

  hideSuggestions();
  if (ccState.lookupBusy) return;
  ccState.lookupBusy = true;
  if (ccState.els.lookupBtn) ccState.els.lookupBtn.disabled = true;
  showBanner('info', tr('cc.loadingGuard', 'Looking up guard details for CL# {clock}...', { clock }));

  const apiUrl = (ccState.deps.getApiUrl && ccState.deps.getApiUrl()) || '';
  let found = false;
  const fill = { clock, name: '', mobile: '', designation: '', bankName: '', region: '' };

  try {
    // 1. Unified guardinfo endpoint (if redeployed)
    if (apiUrl && !ccState.endpointUnsupported) {
      try {
        const res = await fetchJsonGet(apiUrl, { action: 'guardinfo', clock });
        if (res && res.ok && res.found && Array.isArray(res.fields)) {
          found = true;
          fill.clock = cleanVal(res.clock) || clock;
          fill.name = findFieldValue(res.fields, ['employee name', 'ui_name']);
          fill.designation = findFieldValue(res.fields, ['designation / rank', 'ui_rank']);
          fill.mobile = findFieldValue(res.fields, ['mobile no', 'phone', 'ui_phone']);
          fill.region = findFieldValue(res.fields, ['posting zone', 'region/branch']);
        } else if (res && res.code === 'UNKNOWN_ACTION') {
          ccState.endpointUnsupported = true;
        }
      } catch (_) {}
    }

    // 2. Fallback to existing live endpoints
    if (!found) {
      const dirItem = getLocalDirectoryEntries().find((d) => sameClock(d.clock, clock)) || null;
      const [idCardRes, pfRes, recRes] = await Promise.allSettled([
        apiUrl ? fetchJsonGet(apiUrl, { action: 'idcardlookup', clock }) : Promise.resolve(null),
        apiUrl ? fetchJsonGet(apiUrl, { action: 'lookup', clock }) : Promise.resolve(null),
        ccState.recruitmentCache
          ? Promise.resolve(ccState.recruitmentCache)
          : apiUrl
            ? fetchJsonGet(apiUrl, { action: 'recruitmentguardslist' })
            : Promise.resolve(null)
      ]);

      const idCard = idCardRes.status === 'fulfilled' ? idCardRes.value : null;
      const pf = pfRes.status === 'fulfilled' ? pfRes.value : null;
      const recVal = recRes.status === 'fulfilled' ? recRes.value : null;
      if (recVal && recVal.ok && Array.isArray(recVal.entries)) {
        ccState.recruitmentCache = recVal;
      }
      const recMatch = (ccState.recruitmentCache?.entries || []).find((e) => sameClock(e.clock, clock)) || null;
      const off = (idCard && idCard.ok && idCard.found && idCard.official) || {};
      const pfRec = (pf && pf.ok && pf.found && pf.record) || {};

      if ((idCard && idCard.found) || (pf && pf.found) || recMatch || dirItem) {
        found = true;
        fill.clock = cleanVal(idCard?.clock || pfRec?.clock || recMatch?.clock || dirItem?.clock || clock);
        fill.name = cleanVal(off.name || pfRec.name || recMatch?.name || dirItem?.name);
        fill.designation = cleanVal(off.rank || pfRec.rank || recMatch?.rank || dirItem?.rank);
        fill.mobile = cleanVal(off.phone || recMatch?.phone);
      }
    }

    if (found) {
      const hadPreviousGuard = Boolean(cleanVal(ccState.lastLoadedClock));
      const switchingGuard = hadPreviousGuard && !sameClock(ccState.lastLoadedClock, fill.clock);
      ccState.draft.clock = fill.clock;
      if (switchingGuard || fill.name) ccState.draft.name = fill.name;
      if (switchingGuard || fill.mobile) ccState.draft.mobile = fill.mobile;
      if (switchingGuard || fill.designation) ccState.draft.designation = fill.designation;
      ccState.draft.bankName = '';
      if (!ccState.draft.region) {
        ccState.draft.region = 'Cumilla';
      }
      if (switchingGuard) {
        ccState.draft.lastDutyDate = '';
        ccState.draft.reason = 'resignation';
        ccState.draft.writtenNotice = 'no';
        ccState.draft.comment = '';
      }
      ccState.lastLoadedClock = fill.clock;
      saveDraft();
      syncFormFromDraft();
      renderA4Sheet();
      showBanner('success', tr('cc.autoFilled', 'Filled guard details for CL# {clock}.', { clock: fill.clock }), { autoMs: 3000 });
    } else {
      showBanner('error', tr('cc.notFound', 'No guard found for CL# {clock}. You can still type details manually.', { clock }), { autoMs: 4000 });
    }
  } catch (_) {
    showBanner('error', tr('cc.lookupFailed', 'Could not look up guard right now. Please type details manually.'), { autoMs: 3800 });
  } finally {
    ccState.lookupBusy = false;
    if (ccState.els.lookupBtn) ccState.els.lookupBtn.disabled = false;
  }
}

function resetForm() {
  ccState.lastLoadedClock = '';
  ccState.draft = {
    name: '',
    mobile: '',
    clock: '',
    designation: '',
    region: 'Cumilla',
    bankName: '',
    resignSubDate: getTodayIso(),
    lastDutyDate: '',
    reason: 'resignation',
    writtenNotice: 'no',
    comment: '',
    noItemsDeposited: '',
    qtyShirt: '',
    qtyTrouser: '',
    qtyBoot: '',
    qtyCap: '',
    qtyLanyard: '',
    qtyWhistle: '',
    qtyJacket: '',
    qtySafetyVest: '',
    qtyGpSim: ''
  };
  if (ccState.els.moreOptions) ccState.els.moreOptions.open = false;
  saveDraft();
  syncFormFromDraft();
  renderA4Sheet();
  showBanner('info', tr('cc.cleared', 'Form cleared. Ready for a new certificate.'), { autoMs: 2200 });
}

function triggerPrint() {
  showBanner('', '');
  document.body.classList.add('print-clearance-cert');
  const cleanup = () => {
    document.body.classList.remove('print-clearance-cert');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => {
    window.print();
    // Fallback cleanup for browsers that don't reliably fire afterprint
    setTimeout(cleanup, 1200);
  }, 60);

  if (typeof ccState.deps.recordMasterlog === 'function') {
    ccState.deps.recordMasterlog({
      category: 'operations',
      module: 'Clearance Certificate',
      action: 'Print A4',
      status: 'info',
      target: ccState.draft.clock ? `CL# ${ccState.draft.clock}` : ccState.draft.name || 'Direct Staff',
      details: `Printed Clearance Certificate (${ccState.draft.reason || 'general'})`
    });
  }
}

function buildPdfFileName() {
  const slug = cleanVal(ccState.draft.clock || ccState.draft.name || 'direct_staff')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'direct_staff';
  return `G4S_Clearance_Certificate_${slug}.pdf`;
}

async function renderSheetToPdfPage(pdf, sourceEl, stage, addNewPage) {
  const clone = sourceEl.cloneNode(true);
  clone.removeAttribute('id');
  clone.classList.add('cc-a4-capture');
  stage.replaceChildren(clone);

  const imgs = Array.from(clone.querySelectorAll('img'));
  await Promise.all(
    imgs.map((img) => {
      if (img.complete) return Promise.resolve();
      return new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
        setTimeout(resolve, 1500);
      });
    })
  );
  await new Promise((r) => requestAnimationFrame(r));

  const canvas = await window.html2canvas(clone, {
    scale: 1.65,
    useCORS: true,
    backgroundColor: '#ffffff',
    logging: false,
    removeContainer: true,
    imageTimeout: 3000
  });

  if (addNewPage) pdf.addPage('a4', 'portrait');
  const imgData = canvas.toDataURL('image/jpeg', 0.92);
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const marginTop = 12;
  const marginBottom = 12;
  const marginLeft = 13.2;
  const marginRight = 13.2;
  const maxW = pageW - marginLeft - marginRight;
  const maxH = pageH - marginTop - marginBottom;
  let imgW = maxW;
  let imgH = (canvas.height * imgW) / canvas.width;
  if (imgH > maxH) {
    imgH = maxH;
    imgW = (canvas.width * imgH) / canvas.height;
  }
  const x = marginLeft + (maxW - imgW) / 2;
  const y = marginTop;
  pdf.addImage(imgData, 'JPEG', x, y, imgW, imgH, undefined, 'FAST');
}

async function downloadPdf(mode = 'download') {
  const sheet = ccState.els.sheet;
  const sheet2 = ccState.els.sheet2;
  if (!sheet || ccState.pdfBusy) return;

  if (typeof window.html2canvas !== 'function' || !window.jspdf || typeof window.jspdf.jsPDF !== 'function') {
    showBanner('info', tr('cc.pdfFallbackPrint', 'PDF library still loading — opening Print dialog instead.'), { autoMs: 3000 });
    triggerPrint();
    return;
  }

  ccState.pdfBusy = true;
  if (ccState.els.shareBtn) ccState.els.shareBtn.disabled = true;
  if (ccState.els.pdfBtn) ccState.els.pdfBtn.disabled = true;
  showBanner('info', tr('cc.generatingPdf', 'Generating A4 PDF...'));

  const pdfProg = window.G4SPdfProgress;
  const pdfTask = pdfProg && typeof pdfProg.start === 'function'
    ? pdfProg.start({
        title: 'Clearance Certificate A4',
        detail: mode === 'share' ? 'Rendering Page 1 to share...' : 'Rendering Page 1...',
        initialPct: 14
      })
    : null;

  let stage = null;
  try {
    if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
    if (pdfTask) pdfTask.throwIfCancelled();

    stage = document.createElement('div');
    stage.className = 'cc-pdf-stage';
    document.body.appendChild(stage);

    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    await renderSheetToPdfPage(pdf, sheet, stage, false);
    if (pdfTask) pdfTask.throwIfCancelled();

    if (sheet2) {
      if (pdfTask) pdfTask.update(55, 'Rendering Page 2...');
      await renderSheetToPdfPage(pdf, sheet2, stage, true);
      if (pdfTask) pdfTask.throwIfCancelled();
    }

    if (pdfTask) pdfTask.update(88, 'Creating A4 PDF...');
    const fileName = buildPdfFileName();
    if (pdfTask) pdfTask.finish(mode === 'share' ? 'Ready to Share!' : 'PDF Ready!');

    let deliveryOutcome = 'saved';
    if (pdfProg && typeof pdfProg.deliverFile === 'function') {
      deliveryOutcome = await pdfProg.deliverFile({
        mode,
        pdf,
        fileName,
        mimeType: 'application/pdf',
        title: 'Clearance Certificate',
        text: fileName
      });
    } else {
      pdf.save(fileName);
    }

    if (deliveryOutcome === 'cancelled') {
      showBanner('', '');
      return;
    }

    showBanner('success', tr('cc.pdfSaved', 'PDF ready: {file}', { file: fileName }), { autoMs: 3200 });

    if (typeof ccState.deps.recordMasterlog === 'function') {
      ccState.deps.recordMasterlog({
        category: 'operations',
        module: 'Clearance Certificate',
        action: mode === 'share' ? 'Share A4 PDF' : 'Download A4 PDF',
        status: 'success',
        target: ccState.draft.clock ? `CL# ${ccState.draft.clock}` : ccState.draft.name || 'Direct Staff',
        details: `${mode === 'share' ? 'Shared' : 'Downloaded'} ${fileName}`
      });
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      showBanner('', '');
      return;
    }
    showBanner('error', tr('cc.pdfFailed', 'Could not generate PDF. Try the Print button to save as PDF.'), { autoMs: 4000 });
  } finally {
    if (pdfTask && !pdfTask.isCancelled()) pdfTask.finish();
    if (stage && stage.parentNode) stage.parentNode.removeChild(stage);
    ccState.pdfBusy = false;
    if (ccState.els.shareBtn) ccState.els.shareBtn.disabled = false;
    if (ccState.els.pdfBtn) ccState.els.pdfBtn.disabled = false;
  }
}

export function refreshClearanceCertLanguage() {
  if (!ccState.initialized) return;
  syncFormFromDraft();
  renderA4Sheet();
}

export function initClearanceCertModule(deps = {}) {
  ccState.deps = { ...ccState.deps, ...deps };
  ccState.els = {
    view: $('tools-clearance-cert-view'),
    banner: $('cc-banner'),
    bannerText: $('cc-banner-text'),
    clock: $('cc-clock-input'),
    lookupBtn: $('cc-lookup-btn'),
    suggestions: $('cc-suggestions'),
    name: $('cc-name-input'),
    mobile: $('cc-mobile-input'),
    designation: $('cc-designation-input'),
    moreOptions: $('cc-more-options'),
    moreSummaryMeta: $('cc-more-summary-meta'),
    region: $('cc-region-input'),
    bankName: $('cc-bank-name-input'),
    resignSubDate: $('cc-resign-date-input'),
    lastDutyDate: $('cc-last-duty-input'),
    comment: $('cc-comment-input'),
    noItemsBtn: $('cc-no-items-btn'),
    branchGrid: $('cc-bitem-grid'),
    branchInputs: CC_BRANCH_ITEMS.reduce((acc, item) => {
      acc[item.key] = $(item.id);
      return acc;
    }, {}),
    qtyQuickBtns: Array.from(document.querySelectorAll('[data-cc-qty-target]')),
    noticeGroup: $('cc-notice-group'),
    reasonBtns: Array.from(document.querySelectorAll('[data-cc-reason]')),
    noticeBtns: Array.from(document.querySelectorAll('[data-cc-notice]')),
    clearBtn: $('cc-clear-btn'),
    shareBtn: $('cc-share-btn'),
    printBtn: $('cc-print-btn'),
    pdfBtn: $('cc-pdf-btn'),
    sheet: $('cc-a4-sheet'),
    sheet2: $('cc-a4-sheet-2'),
    // Preview slots
    pName: $('cc-p-name'),
    pMobile: $('cc-p-mobile'),
    pClock: $('cc-p-clock'),
    pDesignation: $('cc-p-designation'),
    pRegion: $('cc-p-region'),
    pBankName: $('cc-p-bank-name'),
    pResignSubDate: $('cc-p-resign-date'),
    pLastDutyDate: $('cc-p-last-duty'),
    pComment: $('cc-p-comment'),
    p2BranchGroup: $('cc-p2-branch-group'),
    p2BranchItems: $('cc-p2-branch-items'),
    tResignation: $('cc-t-resignation'),
    tRetirement: $('cc-t-retirement'),
    tTermination: $('cc-t-termination'),
    tDismissal: $('cc-t-dismissal'),
    tNoticeYes: $('cc-t-notice-yes'),
    tNoticeNo: $('cc-t-notice-no')
  };

  if (!ccState.els.view) return;
  ccState.initialized = true;
  loadDraft();
  ccState.lastLoadedClock = cleanVal(ccState.draft.clock);
  // Always start with today's date, clean default Branch/Leave/Notice, and empty Remarks on load
  ccState.draft.resignSubDate = getTodayIso();
  ccState.draft.region = 'Cumilla';
  ccState.draft.reason = 'resignation';
  ccState.draft.writtenNotice = 'no';
  ccState.draft.comment = '';
  syncFormFromDraft();
  renderA4Sheet();

  // Clear delayed browser autofill on Remarks if user hasn't opened/typed in it
  setTimeout(() => {
    if (!cleanVal(ccState.draft.comment) && ccState.els.comment && ccState.els.comment.value) {
      ccState.els.comment.value = '';
    }
  }, 180);

  // Bind text/date inputs
  const qtyKeySet = new Set(CC_BRANCH_ITEMS.map((item) => item.key));
  const bindings = [
    ['name', ccState.els.name],
    ['mobile', ccState.els.mobile],
    ['clock', ccState.els.clock],
    ['designation', ccState.els.designation],
    ['region', ccState.els.region],
    ['bankName', ccState.els.bankName],
    ['resignSubDate', ccState.els.resignSubDate],
    ['lastDutyDate', ccState.els.lastDutyDate],
    ['comment', ccState.els.comment],
    ...CC_BRANCH_ITEMS.map((item) => [item.key, ccState.els.branchInputs[item.key]])
  ];
  bindings.forEach(([key, input]) => {
    if (!input) return;
    if (qtyKeySet.has(key)) {
      input.addEventListener('beforeinput', (ev) => {
        if (ev.data === null || ev.data === undefined) return;
        const digits = String(ev.data).replace(/\D/g, '');
        if (!digits) {
          ev.preventDefault();
          return;
        }
        // Smooth single-digit replacement when a digit is already present
        if (input.value && digits.length >= 1) {
          ev.preventDefault();
          const nextDigit = digits.slice(-1);
          input.value = nextDigit;
          readFieldChange(key, nextDigit);
        }
      });
    }
    const handleUpdate = () => {
      if (key === 'comment' && (ccState.els.view?.classList.contains('hidden') || !ccState.els.moreOptions?.open)) {
        input.value = ccState.draft.comment || '';
        return;
      }
      if (qtyKeySet.has(key)) {
        const cleanQty = sanitizeSingleDigitQty(input.value);
        if (input.value !== cleanQty) input.value = cleanQty;
        readFieldChange(key, cleanQty);
        return;
      }
      readFieldChange(key, input.value);
    };
    input.addEventListener('input', () => {
      handleUpdate();
      if (key === 'clock') updateSuggestions();
    });
    input.addEventListener('change', handleUpdate);
  });

  if (ccState.els.clock) {
    ccState.els.clock.addEventListener('focus', () => {
      if (ccState.els.clock.value.trim()) updateSuggestions();
    });
    ccState.els.clock.addEventListener('blur', () => {
      setTimeout(hideSuggestions, 160);
    });
    ccState.els.clock.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        runAutoFill(ccState.els.clock.value);
      }
    });
  }

  if (ccState.els.lookupBtn) {
    ccState.els.lookupBtn.addEventListener('click', () => runAutoFill());
  }

  // Reason ticks (mutually exclusive toggle)
  ccState.els.reasonBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.getAttribute('data-cc-reason') || '';
      ccState.draft.reason = ccState.draft.reason === val ? '' : val;
      if (ccState.draft.reason === 'resignation' && !ccState.draft.writtenNotice) {
        ccState.draft.writtenNotice = 'no';
      } else if (ccState.draft.reason !== 'resignation') {
        ccState.draft.writtenNotice = '';
      }
      saveDraft();
      syncFormFromDraft();
      renderA4Sheet();
    });
  });

  // Written notice ticks (mutually exclusive toggle, only active for Resignation)
  ccState.els.noticeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (ccState.draft.reason !== 'resignation') return;
      const val = btn.getAttribute('data-cc-notice') || '';
      ccState.draft.writtenNotice = ccState.draft.writtenNotice === val ? '' : val;
      saveDraft();
      syncFormFromDraft();
      renderA4Sheet();
    });
  });

  // Quick Qty suggestion buttons (1 & 2) for Page 2 Branch Issued Items
  ccState.els.qtyQuickBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (ccState.draft.noItemsDeposited === '1') return;
      const target = btn.getAttribute('data-cc-qty-target') || '';
      const val = btn.getAttribute('data-cc-qty-val') || '';
      if (!target || !val) return;
      const nextVal = ccState.draft[target] === val ? '' : val;
      ccState.draft[target] = nextVal;
      const input = ccState.els.branchInputs && ccState.els.branchInputs[target];
      if (input) input.value = nextVal;
      saveDraft();
      syncFormFromDraft();
      renderA4Sheet();
    });
  });

  // No Items Deposited toggle (Page 2 Branch Issued Items)
  if (ccState.els.noItemsBtn) {
    ccState.els.noItemsBtn.addEventListener('click', () => {
      ccState.draft.noItemsDeposited = ccState.draft.noItemsDeposited === '1' ? '' : '1';
      saveDraft();
      syncFormFromDraft();
      renderA4Sheet();
    });
  }

  if (ccState.els.clearBtn) ccState.els.clearBtn.addEventListener('click', resetForm);
  if (ccState.els.shareBtn) ccState.els.shareBtn.addEventListener('click', () => downloadPdf('share'));
  if (ccState.els.printBtn) ccState.els.printBtn.addEventListener('click', triggerPrint);
  if (ccState.els.pdfBtn) ccState.els.pdfBtn.addEventListener('click', () => downloadPdf('download'));

  window.addEventListener('g4s:open-clearance-cert', () => {
    showBanner('', '');
    if (!cleanVal(ccState.draft.resignSubDate)) {
      ccState.draft.resignSubDate = getTodayIso();
    }
    if (!cleanVal(ccState.draft.region)) ccState.draft.region = 'Cumilla';
    if (!cleanVal(ccState.draft.reason)) ccState.draft.reason = 'resignation';
    if (ccState.draft.reason === 'resignation' && !cleanVal(ccState.draft.writtenNotice)) {
      ccState.draft.writtenNotice = 'no';
    }
    if (!cleanVal(ccState.draft.comment) && ccState.els.comment) {
      ccState.els.comment.value = '';
    }
    syncFormFromDraft();
    renderA4Sheet();
    if (!getLocalDirectoryEntries().length && typeof ccState.deps.loadDirectory === 'function') {
      ccState.deps.loadDirectory().catch(() => {});
    }
  });
}
