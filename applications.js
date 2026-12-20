/**
 * Officer Applications Module (applications.js)
 * Currently handles:
 * - Regular Resign: Formal Bangla Resignation Application rendered on an A4 sheet
 *   with Clock No auto-fill, live A4 preview, single-page A4 Print, and A4 PDF download.
 */

const APP_REG_DRAFT_KEY = 'g4s_app_regular_resign_draft_v1';
const APP_REG_MAX_SUGGESTIONS = 8;

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const BN_MONTHS = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর'
];

const BN_RANK_MAP = {
  'security guard': 'সিকিউরিটি গার্ড',
  guard: 'সিকিউরিটি গার্ড',
  sg: 'সিকিউরিটি গার্ড',
  'senior security guard': 'সিনিয়র সিকিউরিটি গার্ড',
  'sr. security guard': 'সিনিয়র সিকিউরিটি গার্ড',
  supervisor: 'সুপারভাইজার',
  inspector: 'ইন্সপেক্টর',
  'lady security guard': 'লেডি সিকিউরিটি গার্ড',
  'lady guard': 'লেডি সিকিউরিটি গার্ড',
  lsg: 'লেডি সিকিউরিটি গার্ড',
  aao: 'এ এ ও',
  'a.a.o': 'এ এ ও',
  dao: 'ডি এ ও',
  'd.a.o': 'ডি এ ও'
};

const appRegState = {
  initialized: false,
  lookupBusy: false,
  pdfBusy: false,
  endpointUnsupported: false,
  recruitmentCache: null,
  draft: {
    clock: '',
    name: '',
    designation: 'সিকিউরিটি গার্ড',
    mobile: '',
    applicationDate: '',
    reason: 'ব্যক্তিগত ও পারিবারিক সমস্যার কারণে'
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

function toBanglaDigits(raw) {
  return String(raw === null || raw === undefined ? '' : raw).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)] || d);
}

function formatBanglaRank(rawRank) {
  const raw = cleanVal(rawRank);
  if (!raw) return 'সিকিউরিটি গার্ড';
  const key = raw.normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
  if (Object.prototype.hasOwnProperty.call(BN_RANK_MAP, key)) {
    return BN_RANK_MAP[key];
  }
  const noDots = key.replace(/\./g, '').replace(/\s+/g, ' ').trim();
  if (Object.prototype.hasOwnProperty.call(BN_RANK_MAP, noDots)) {
    return BN_RANK_MAP[noDots];
  }
  return raw;
}

function tr(key, fallback, vars) {
  const fn = appRegState.deps && appRegState.deps.t;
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

function formatDateBanglaLong(iso) {
  const s = cleanVal(iso);
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return toBanglaDigits(s);
  const day = toBanglaDigits(String(Number(m[3])));
  const mon = BN_MONTHS[Number(m[2]) - 1] || toBanglaDigits(m[2]);
  const year = toBanglaDigits(m[1]);
  return `${day} ${mon}, ${year} খ্রিঃ`;
}

function formatDateBanglaNumeric(iso) {
  const s = cleanVal(iso);
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return toBanglaDigits(s);
  return toBanglaDigits(`${m[3]}/${m[2]}/${m[1]} ইং`);
}

function showBanner(kind, message, { autoMs = 0 } = {}) {
  const banner = appRegState.els.banner;
  const textEl = appRegState.els.bannerText;
  if (!banner || !textEl) return;
  if (appRegState._bannerTimer) {
    clearTimeout(appRegState._bannerTimer);
    appRegState._bannerTimer = null;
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
    appRegState._bannerTimer = setTimeout(() => {
      if (banner) banner.classList.add('hidden');
    }, autoMs);
  }
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(APP_REG_DRAFT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    Object.keys(appRegState.draft).forEach((k) => {
      if (typeof parsed[k] === 'string') {
        appRegState.draft[k] = parsed[k];
      }
    });
  } catch (_) {}
}

function saveDraft() {
  try {
    localStorage.setItem(APP_REG_DRAFT_KEY, JSON.stringify(appRegState.draft));
  } catch (_) {}
}

function syncFormFromDraft() {
  const d = appRegState.draft;
  const e = appRegState.els;
  if (e.clock) e.clock.value = d.clock;
  if (e.name) e.name.value = d.name;
  if (e.designation) e.designation.value = d.designation;
  if (e.mobile) e.mobile.value = d.mobile;
  if (e.applicationDate) e.applicationDate.value = d.applicationDate;
  if (e.reason) e.reason.value = d.reason;

  if (Array.isArray(e.reasonPresets)) {
    const curReason = cleanVal(d.reason);
    e.reasonPresets.forEach((btn) => {
      const val = cleanVal(btn.getAttribute('data-reg-reason-preset'));
      const active = Boolean(val && val === curReason);
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
}

function normalizeBanglaReasonPhrase(rawReason) {
  const r = cleanVal(rawReason);
  if (!r) return 'ব্যক্তিগত ও পারিবারিক সমস্যার কারণে';
  return r.replace(/[।.]+$/g, '');
}

function renderSheet() {
  const d = appRegState.draft;
  const e = appRegState.els;

  const appDateText = formatDateBanglaLong(d.applicationDate || getTodayIso());
  const appDateShort = formatDateBanglaNumeric(d.applicationDate || getTodayIso());
  const guardName = cleanVal(d.name) || '................................................';
  const guardClock = cleanVal(d.clock) ? toBanglaDigits(cleanVal(d.clock)) : '..................';
  const guardDesig = cleanVal(d.designation) || 'সিকিউরিটি গার্ড';
  const guardMobile = cleanVal(d.mobile) ? toBanglaDigits(cleanVal(d.mobile)) : '.................................';
  const reasonPhrase = normalizeBanglaReasonPhrase(d.reason);

  if (e.pDate) e.pDate.textContent = appDateText;

  if (e.pBody1) {
    e.pBody1.textContent =
      `বিনীত নিবেদন এই যে, আমি ${guardName} (ক্লক নং- ${guardClock}), পদবি- ${guardDesig}, ` +
      'জি৪এস সিকিউর সলিউশনস বাংলাদেশ (প্রাঃ) লিঃ-এর কুমিল্লা ব্রাঞ্চ-এর অধীনে নিষ্ঠার সাথে দায়িত্ব পালন করে আসছি। ' +
      `বর্তমানে ${reasonPhrase} আমার পক্ষে উক্ত চাকরিতে দায়িত্ব পালন করা সম্ভব হচ্ছে না। ` +
      'আমি উক্ত পদ হতে স্বেচ্ছায় অব্যাহতি (পদত্যাগ) গ্রহণ করতে ইচ্ছুক।';
  }

  if (e.pBody2) {
    e.pBody2.textContent =
      'এমতাবস্থায়, কোম্পানির নিয়ম অনুযায়ী ব্রাঞ্চ হতে প্রদত্ত সকল ইউনিফর্ম, আইডি কার্ড ও অন্যান্য সরঞ্জামাদি ' +
      'যথাযথভাবে জমা প্রদান সাপেক্ষে আমার পদত্যাগপত্রটি গ্রহণ করে চাকরির যাবতীয় পাওনাদি চূড়ান্ত নিষ্পত্তির ' +
      'বিনীত অনুরোধ জানাচ্ছি।';
  }

  if (e.pSigName) e.pSigName.textContent = cleanVal(d.name) || '........................................';
  if (e.pSigDesignation) e.pSigDesignation.textContent = guardDesig;
  if (e.pSigClock) e.pSigClock.textContent = guardClock;
  if (e.pSigMobile) e.pSigMobile.textContent = guardMobile;
  if (e.pSigDate) e.pSigDate.textContent = appDateShort;
}

function readFieldChange(key, value) {
  appRegState.draft[key] = String(value ?? '');
  saveDraft();
  renderSheet();
}

function getLocalDirectoryEntries() {
  const appState = appRegState.deps.appState;
  return appState && Array.isArray(appState.directory) ? appState.directory : [];
}

function hideSuggestions() {
  if (appRegState.els.suggestions) {
    appRegState.els.suggestions.classList.add('hidden');
    appRegState.els.suggestions.replaceChildren();
  }
}

function updateSuggestions() {
  const input = appRegState.els.clock;
  const listEl = appRegState.els.suggestions;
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
      if (matches.length >= APP_REG_MAX_SUGGESTIONS) break;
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
    btn.addEventListener('mousedown', (ev) => ev.preventDefault());
    btn.addEventListener('click', () => {
      appRegState.draft.clock = cleanVal(item.clock);
      if (input) input.value = appRegState.draft.clock;
      hideSuggestions();
      runAutoFill(appRegState.draft.clock);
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
  const clock = normalizeClock(rawClock !== undefined ? rawClock : appRegState.els.clock?.value);
  if (!clock) {
    showBanner('error', tr('cc.enterClock', 'Please enter a Clock Number first.'), { autoMs: 2800 });
    if (appRegState.els.clock) appRegState.els.clock.focus();
    return;
  }

  hideSuggestions();
  if (appRegState.lookupBusy) return;
  appRegState.lookupBusy = true;
  if (appRegState.els.lookupBtn) appRegState.els.lookupBtn.disabled = true;
  showBanner('info', tr('cc.loadingGuard', 'Looking up guard details for CL# {clock}...', { clock }));

  const apiUrl = (appRegState.deps.getApiUrl && appRegState.deps.getApiUrl()) || '';
  let found = false;
  const fill = { clock, name: '', designation: '', mobile: '' };

  try {
    // 1. Unified guardinfo endpoint (if redeployed)
    if (apiUrl && !appRegState.endpointUnsupported) {
      try {
        const res = await fetchJsonGet(apiUrl, { action: 'guardinfo', clock });
        if (res && res.ok && res.found && Array.isArray(res.fields)) {
          found = true;
          fill.clock = cleanVal(res.clock) || clock;
          const bnName = findFieldValue(res.fields, ['নাম', 'ui_name']);
          const enName = findFieldValue(res.fields, ['employee name']);
          fill.name = bnName || enName;
          const rawRank = findFieldValue(res.fields, ['designation / rank', 'ui_rank']);
          fill.designation = rawRank ? formatBanglaRank(rawRank) : '';
          fill.mobile = findFieldValue(res.fields, ['mobile no', 'phone', 'ui_phone']);
        } else if (res && res.code === 'UNKNOWN_ACTION') {
          appRegState.endpointUnsupported = true;
        }
      } catch (_) {}
    }

    // 2. Parallel fallback using existing endpoints (prefers Bangla name from idcardlookup when present)
    if (!found) {
      const dirItem = getLocalDirectoryEntries().find((d) => sameClock(d.clock, clock)) || null;
      const [idCardRes, pfRes, recRes] = await Promise.allSettled([
        apiUrl ? fetchJsonGet(apiUrl, { action: 'idcardlookup', clock }) : Promise.resolve(null),
        apiUrl ? fetchJsonGet(apiUrl, { action: 'lookup', clock }) : Promise.resolve(null),
        appRegState.recruitmentCache
          ? Promise.resolve(appRegState.recruitmentCache)
          : apiUrl
            ? fetchJsonGet(apiUrl, { action: 'recruitmentguardslist' })
            : Promise.resolve(null)
      ]);

      const idCard = idCardRes.status === 'fulfilled' ? idCardRes.value : null;
      const pf = pfRes.status === 'fulfilled' ? pfRes.value : null;
      const recVal = recRes.status === 'fulfilled' ? recRes.value : null;
      if (recVal && recVal.ok && Array.isArray(recVal.entries)) {
        appRegState.recruitmentCache = recVal;
      }
      const recMatch = (appRegState.recruitmentCache?.entries || []).find((e) => sameClock(e.clock, clock)) || null;
      const off = (idCard && idCard.ok && idCard.found && idCard.official) || {};
      const ui = (idCard && idCard.ok && idCard.found && idCard.userInput) || {};
      const pfRec = (pf && pf.ok && pf.found && pf.record) || {};

      if ((idCard && idCard.found) || (pf && pf.found) || recMatch || dirItem) {
        found = true;
        fill.clock = cleanVal(idCard?.clock || pfRec?.clock || recMatch?.clock || dirItem?.clock || clock);
        fill.name = cleanVal(ui.name || off.bnName || off.name || pfRec.name || recMatch?.name || dirItem?.name);
        const rawRank = cleanVal(ui.rank || off.rank || pfRec.rank || recMatch?.rank || dirItem?.rank);
        fill.designation = rawRank ? formatBanglaRank(rawRank) : '';
        fill.mobile = cleanVal(ui.phone || off.phone || recMatch?.phone);
      }
    }

    if (found) {
      appRegState.draft.clock = fill.clock;
      if (fill.name) appRegState.draft.name = fill.name;
      if (fill.designation) appRegState.draft.designation = fill.designation;
      if (fill.mobile) appRegState.draft.mobile = fill.mobile;
      saveDraft();
      syncFormFromDraft();
      renderSheet();
      showBanner('success', tr('cc.autoFilled', 'Filled guard details for CL# {clock}.', { clock: fill.clock }), {
        autoMs: 3000
      });
    } else {
      showBanner('error', tr('cc.notFound', 'No guard found for CL# {clock}. You can still type details manually.', { clock }), {
        autoMs: 4000
      });
    }
  } catch (_) {
    showBanner('error', tr('cc.lookupFailed', 'Could not look up guard right now. Please type details manually.'), {
      autoMs: 3800
    });
  } finally {
    appRegState.lookupBusy = false;
    if (appRegState.els.lookupBtn) appRegState.els.lookupBtn.disabled = false;
  }
}

function resetForm() {
  appRegState.draft = {
    clock: '',
    name: '',
    designation: 'সিকিউরিটি গার্ড',
    mobile: '',
    applicationDate: getTodayIso(),
    reason: 'ব্যক্তিগত ও পারিবারিক সমস্যার কারণে'
  };
  saveDraft();
  syncFormFromDraft();
  renderSheet();
  showBanner('info', tr('apps.reg.cleared', 'Application cleared. Ready for a new entry.'), { autoMs: 2200 });
}

function triggerPrint() {
  showBanner('', '');
  document.body.classList.add('print-regular-resign');
  const cleanup = () => {
    document.body.classList.remove('print-regular-resign');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1200);
  }, 60);

  if (typeof appRegState.deps.recordMasterlog === 'function') {
    appRegState.deps.recordMasterlog({
      category: 'operations',
      module: 'Applications · Regular Resign',
      action: 'Print A4',
      status: 'info',
      target: appRegState.draft.clock ? `CL# ${appRegState.draft.clock}` : appRegState.draft.name || 'Direct Staff',
      details: 'Printed Bangla Regular Resign Application (A4)'
    });
  }
}

function buildPdfFileName() {
  const slug =
    cleanVal(appRegState.draft.clock || appRegState.draft.name || 'guard')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'guard';
  return `G4S_Regular_Resign_${slug}.pdf`;
}

async function downloadPdf() {
  const sheet = appRegState.els.sheet;
  if (!sheet || appRegState.pdfBusy) return;

  if (typeof window.html2canvas !== 'function' || !window.jspdf || typeof window.jspdf.jsPDF !== 'function') {
    showBanner('info', tr('cc.pdfFallbackPrint', 'PDF library still loading — opening Print dialog instead.'), { autoMs: 3000 });
    triggerPrint();
    return;
  }

  appRegState.pdfBusy = true;
  if (appRegState.els.pdfBtn) appRegState.els.pdfBtn.disabled = true;
  showBanner('info', tr('cc.generatingPdf', 'Generating A4 PDF...'));

  let stage = null;
  try {
    stage = document.createElement('div');
    stage.className = 'cc-pdf-stage';
    const clone = sheet.cloneNode(true);
    clone.removeAttribute('id');
    clone.classList.add('app-reg-a4-capture');
    stage.appendChild(clone);
    document.body.appendChild(stage);

    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1000))]);
    }
    await new Promise((r) => setTimeout(r, 80));

    const canvas = await window.html2canvas(clone, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false
    });

    const imgData = canvas.toDataURL('image/jpeg', 0.96);
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const marginX = 14;
    const marginY = 14;
    const maxW = pageW - marginX * 2;
    const maxH = pageH - marginY * 2;
    let imgW = maxW;
    let imgH = (canvas.height * imgW) / canvas.width;
    if (imgH > maxH) {
      imgH = maxH;
      imgW = (canvas.width * imgH) / canvas.height;
    }
    const x = (pageW - imgW) / 2;
    const y = marginY;
    pdf.addImage(imgData, 'JPEG', x, y, imgW, imgH);

    const fileName = buildPdfFileName();
    if (window.AndroidBlobBridge && typeof window.AndroidBlobBridge.saveBase64File === 'function') {
      const dataUrl = pdf.output('datauristring');
      window.AndroidBlobBridge.saveBase64File(dataUrl, fileName, 'application/pdf');
    } else {
      pdf.save(fileName);
    }

    showBanner('success', tr('cc.pdfSaved', 'PDF ready: {file}', { file: fileName }), { autoMs: 3200 });

    if (typeof appRegState.deps.recordMasterlog === 'function') {
      appRegState.deps.recordMasterlog({
        category: 'operations',
        module: 'Applications · Regular Resign',
        action: 'Download A4 PDF',
        status: 'success',
        target: appRegState.draft.clock ? `CL# ${appRegState.draft.clock}` : appRegState.draft.name || 'Direct Staff',
        details: `Downloaded ${fileName}`
      });
    }
  } catch (_) {
    showBanner('error', tr('cc.pdfFailed', 'Could not generate PDF. Try the Print button to save as PDF.'), { autoMs: 4000 });
  } finally {
    if (stage && stage.parentNode) stage.parentNode.removeChild(stage);
    appRegState.pdfBusy = false;
    if (appRegState.els.pdfBtn) appRegState.els.pdfBtn.disabled = false;
  }
}

export function refreshApplicationsLanguage() {
  if (!appRegState.initialized) return;
  renderSheet();
}

export function initApplicationsModule(deps = {}) {
  appRegState.deps = { ...appRegState.deps, ...deps };
  appRegState.els = {
    panel: $('apps-regular-resign-panel'),
    banner: $('app-reg-banner'),
    bannerText: $('app-reg-banner-text'),
    clock: $('app-reg-clock-input'),
    lookupBtn: $('app-reg-lookup-btn'),
    suggestions: $('app-reg-suggestions'),
    name: $('app-reg-name-input'),
    designation: $('app-reg-designation-input'),
    mobile: $('app-reg-mobile-input'),
    applicationDate: $('app-reg-date-input'),
    reason: $('app-reg-reason-input'),
    reasonPresets: Array.from(document.querySelectorAll('[data-reg-reason-preset]')),
    clearBtn: $('app-reg-clear-btn'),
    pdfBtn: $('app-reg-pdf-btn'),
    printBtn: $('app-reg-print-btn'),
    sheet: $('app-reg-a4-sheet'),
    // Preview slots
    pDate: $('app-reg-p-date'),
    pBody1: $('app-reg-p-body-1'),
    pBody2: $('app-reg-p-body-2'),
    pSigName: $('app-reg-p-sig-name'),
    pSigDesignation: $('app-reg-p-sig-desig'),
    pSigClock: $('app-reg-p-sig-clock'),
    pSigMobile: $('app-reg-p-sig-mobile'),
    pSigDate: $('app-reg-p-sig-date')
  };

  if (!appRegState.els.panel) return;
  appRegState.initialized = true;

  loadDraft();
  if (!cleanVal(appRegState.draft.applicationDate)) {
    appRegState.draft.applicationDate = getTodayIso();
  }
  syncFormFromDraft();
  renderSheet();

  const bindings = [
    ['clock', appRegState.els.clock],
    ['name', appRegState.els.name],
    ['designation', appRegState.els.designation],
    ['mobile', appRegState.els.mobile],
    ['applicationDate', appRegState.els.applicationDate],
    ['reason', appRegState.els.reason]
  ];
  bindings.forEach(([key, input]) => {
    if (!input) return;
    input.addEventListener('input', () => {
      readFieldChange(key, input.value);
      if (key === 'clock') updateSuggestions();
      if (key === 'reason') syncFormFromDraft();
    });
    input.addEventListener('change', () => {
      readFieldChange(key, input.value);
      if (key === 'reason') syncFormFromDraft();
    });
  });

  if (appRegState.els.clock) {
    appRegState.els.clock.addEventListener('focus', () => {
      if (appRegState.els.clock.value.trim()) updateSuggestions();
    });
    appRegState.els.clock.addEventListener('blur', () => {
      setTimeout(hideSuggestions, 160);
    });
    appRegState.els.clock.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        runAutoFill(appRegState.els.clock.value);
      }
    });
  }

  if (appRegState.els.lookupBtn) {
    appRegState.els.lookupBtn.addEventListener('click', () => runAutoFill());
  }

  appRegState.els.reasonPresets.forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = cleanVal(btn.getAttribute('data-reg-reason-preset'));
      if (!val) return;
      appRegState.draft.reason = val;
      saveDraft();
      syncFormFromDraft();
      renderSheet();
    });
  });

  if (appRegState.els.clearBtn) appRegState.els.clearBtn.addEventListener('click', resetForm);
  if (appRegState.els.printBtn) appRegState.els.printBtn.addEventListener('click', triggerPrint);
  if (appRegState.els.pdfBtn) appRegState.els.pdfBtn.addEventListener('click', downloadPdf);

  window.addEventListener('g4s:open-regular-resign', () => {
    showBanner('', '');
    if (!cleanVal(appRegState.draft.applicationDate)) {
      appRegState.draft.applicationDate = getTodayIso();
      syncFormFromDraft();
    }
    renderSheet();
    if (!getLocalDirectoryEntries().length && typeof appRegState.deps.loadDirectory === 'function') {
      appRegState.deps.loadDirectory().catch(() => {});
    }
  });
}
