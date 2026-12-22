/**
 * Wages Lookup Module (wages.js)
 * Officer & Admin monthly wage lookup backed by the Google Sheet `Wages` tab
 * via the existing Google Apps Script Web App (`action=wagesmonths`, `action=wageslookup`,
 * and admin-only `action=importwagesmail`).
 *
 * Designed to stay completely dynamic: whatever columns are stored in the `Wages`
 * sheet tab (parsed from forwarded wage emails or pasted manually) are rendered
 * cleanly with hero summary stats and copy/share support.
 */

const WAGES_RECENT_KEY = 'g4s_wages_recent_v1';
const WAGES_MAX_RECENT = 6;

const WAGES_COPY_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

const WAGES_CHECK_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';

const WAGES_SHARE_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>';

const WAGES_MONTH_NAMES_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const WAGES_MONTH_NAMES_BN = [
  'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
  'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'
];

const wagesState = {
  initialized: false,
  loadingMonths: false,
  loadingLookup: false,
  syncingMail: false,
  monthsLoaded: false,
  months: [],
  latestMonth: '',
  selectedMonth: '',
  totalRecords: 0,
  lastImport: null,
  endpointUnsupported: false,
  lastQueryClock: '',
  lastResult: null,
  lookupCache: new Map(),
  recent: [],
  deps: {
    isLoggedIn: () => false,
    isAdminOrDev: () => false,
    getCurrentProfile: () => null,
    getApiUrl: () => '',
    t: (k) => k,
    getLang: () => 'en',
    recordMasterlog: null
  },
  els: {}
};

function $(id) {
  return document.getElementById(id);
}

function tr(key, fallback, vars) {
  const fn = wagesState.deps && wagesState.deps.t;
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

function isBangla() {
  return wagesState.deps && typeof wagesState.deps.getLang === 'function'
    ? wagesState.deps.getLang() === 'bn'
    : false;
}

function escapeHtml(raw) {
  return String(raw === null || raw === undefined ? '' : raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeClock(raw) {
  return String(raw || '').trim().replace(/\s+/g, '');
}

function stripLeadingZeros(raw) {
  const s = normalizeClock(raw);
  if (!/^\d+$/.test(s)) return '';
  return s.replace(/^0+/, '') || '0';
}

function cleanVal(v) {
  return String(v === null || v === undefined ? '' : v).trim();
}

function normalizeHeaderKey(h) {
  return cleanVal(h).toLowerCase().replace(/[\s_./:-]+/g, ' ').trim();
}

function toBanglaDigits(str) {
  const map = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(str).replace(/\d/g, (d) => map[Number(d)]);
}

function formatMonthLabel(monthKey) {
  const s = cleanVal(monthKey);
  if (!s) return tr('wages.unknownMonth', 'Unknown Month');
  if (s.toUpperCase() === 'ALL') return tr('wages.allMonths', 'All Months');
  const m = s.match(/^(\d{4})-(\d{2})$/);
  if (!m) return s;
  const year = m[1];
  const idx = parseInt(m[2], 10) - 1;
  if (idx < 0 || idx > 11) return s;
  if (isBangla()) {
    return `${WAGES_MONTH_NAMES_BN[idx]} ${toBanglaDigits(year)}`;
  }
  return `${WAGES_MONTH_NAMES_EN[idx]} ${year}`;
}

function loadRecentClocks() {
  try {
    const raw = localStorage.getItem(WAGES_RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => ({
        clock: normalizeClock(item && item.clock),
        name: cleanVal(item && item.name)
      }))
      .filter((item) => Boolean(item.clock))
      .slice(0, WAGES_MAX_RECENT);
  } catch (_) {
    return [];
  }
}

function saveRecentClock(clock, name) {
  const cleanClock = normalizeClock(clock);
  if (!cleanClock) return;
  const stripped = stripLeadingZeros(cleanClock);
  const next = [
    { clock: cleanClock, name: cleanVal(name) },
    ...wagesState.recent.filter((item) => {
      if (item.clock.toLowerCase() === cleanClock.toLowerCase()) return false;
      const itemStripped = stripLeadingZeros(item.clock);
      if (stripped && itemStripped && stripped === itemStripped) return false;
      return true;
    })
  ].slice(0, WAGES_MAX_RECENT);
  wagesState.recent = next;
  try {
    localStorage.setItem(WAGES_RECENT_KEY, JSON.stringify(next));
  } catch (_) {}
  renderRecentChips();
}

function clearRecentClocks() {
  wagesState.recent = [];
  try {
    localStorage.removeItem(WAGES_RECENT_KEY);
  } catch (_) {}
  renderRecentChips();
}

function setBanner(type, message) {
  const { banner, bannerText } = wagesState.els;
  if (!banner || !bannerText) return;
  if (!message) {
    banner.classList.add('hidden');
    banner.classList.remove('is-ok', 'is-error', 'is-warn', 'is-info');
    bannerText.textContent = '';
    return;
  }
  banner.classList.remove('hidden', 'is-ok', 'is-error', 'is-warn', 'is-info');
  const cls =
    type === 'ok'
      ? 'is-ok'
      : type === 'error'
        ? 'is-error'
        : type === 'warn'
          ? 'is-warn'
          : 'is-info';
  banner.classList.add(cls);
  bannerText.textContent = message;
}

function getProfileClock() {
  try {
    const profile =
      wagesState.deps && typeof wagesState.deps.getCurrentProfile === 'function'
        ? wagesState.deps.getCurrentProfile()
        : null;
    return normalizeClock(profile && profile.clock);
  } catch (_) {
    return '';
  }
}

function syncAccessUI() {
  const loggedIn =
    wagesState.deps && typeof wagesState.deps.isLoggedIn === 'function'
      ? Boolean(wagesState.deps.isLoggedIn())
      : false;
  const adminOrDev =
    wagesState.deps && typeof wagesState.deps.isAdminOrDev === 'function'
      ? Boolean(wagesState.deps.isAdminOrDev())
      : false;
  const { gate, authContent, adminCard, myClockBtn } = wagesState.els;

  if (gate) gate.classList.toggle('hidden', loggedIn);
  if (authContent) authContent.classList.toggle('hidden', !loggedIn);
  if (adminCard) adminCard.classList.toggle('hidden', !loggedIn || !adminOrDev);

  const myClock = getProfileClock();
  if (myClockBtn) {
    if (myClock && /^\d+[a-z0-9-]*$/i.test(myClock)) {
      myClockBtn.classList.remove('hidden');
      myClockBtn.textContent = `${tr('wages.myClock', 'My Clock')}: ${myClock}`;
    } else {
      myClockBtn.classList.add('hidden');
    }
  }
}

function renderMonthOptions() {
  const { monthSelect, metaLine } = wagesState.els;
  if (!monthSelect) return;
  const currentVal = wagesState.selectedMonth || wagesState.latestMonth || '';
  const options = [];
  if (wagesState.months.length > 0) {
    wagesState.months.forEach((m) => {
      options.push(
        `<option value="${escapeHtml(m)}">${escapeHtml(formatMonthLabel(m))}</option>`
      );
    });
    options.push(
      `<option value="ALL">${escapeHtml(tr('wages.allMonths', 'All Months'))}</option>`
    );
  } else {
    options.push(
      `<option value="">${escapeHtml(tr('wages.noMonthsYet', 'No wage months yet'))}</option>`
    );
  }
  monthSelect.innerHTML = options.join('');
  if (currentVal && (currentVal === 'ALL' || wagesState.months.includes(currentVal))) {
    monthSelect.value = currentVal;
  } else if (wagesState.latestMonth) {
    monthSelect.value = wagesState.latestMonth;
    wagesState.selectedMonth = wagesState.latestMonth;
  }
  monthSelect.disabled = wagesState.loadingMonths || wagesState.months.length === 0;

  if (metaLine) {
    if (wagesState.lastImport && wagesState.lastImport.at) {
      metaLine.textContent = tr(
        'wages.lastImportMeta',
        'Last synced: {at} ({rows} records)',
        {
          at: wagesState.lastImport.at,
          rows: wagesState.totalRecords || wagesState.lastImport.rows || 0
        }
      );
      metaLine.classList.remove('hidden');
    } else if (wagesState.totalRecords > 0) {
      metaLine.textContent = tr(
        'wages.recordsMeta',
        '{rows} records available across {months} month(s)',
        {
          rows: wagesState.totalRecords,
          months: wagesState.months.length
        }
      );
      metaLine.classList.remove('hidden');
    } else {
      metaLine.textContent = '';
      metaLine.classList.add('hidden');
    }
  }
}

function renderRecentChips() {
  const { recentWrap, recentList } = wagesState.els;
  if (!recentWrap || !recentList) return;
  if (!wagesState.recent.length) {
    recentWrap.classList.add('hidden');
    recentList.innerHTML = '';
    return;
  }
  recentWrap.classList.remove('hidden');
  recentList.innerHTML = wagesState.recent
    .map((item) => {
      const label = item.name ? `${item.clock} · ${item.name}` : item.clock;
      return `<button type="button" class="wages-recent-chip" data-wages-clock="${escapeHtml(item.clock)}">${escapeHtml(label)}</button>`;
    })
    .join('');
}

function isMoneyKey(keyNorm) {
  return /\b(salary|wage|wages|payable|net|gross|basic|allowance|overtime|ot|bonus|deduction|deductions|advance|pf|tax|amount|total pay|take home|taka|bdt)\b/.test(
    keyNorm
  );
}

function isMonoKey(keyNorm) {
  return (
    /\b(clock|id|account|a c|ac|bank|bkash|nagad|rocket|mobile|phone|nid|date|month|sl|serial|ref|code|batch)\b/.test(
      keyNorm
    ) || isMoneyKey(keyNorm)
  );
}

function findFieldValue(record, headers, matchers) {
  const fields = record && record.fields ? record.fields : {};
  const list = Array.isArray(headers) && headers.length ? headers : Object.keys(fields);
  for (let mIdx = 0; mIdx < matchers.length; mIdx++) {
    const matcher = matchers[mIdx];
    for (let i = 0; i < list.length; i++) {
      const h = list[i];
      const norm = normalizeHeaderKey(h);
      const val = cleanVal(fields[h]);
      if (!val) continue;
      if (matcher(norm)) {
        return { header: h, value: val };
      }
    }
  }
  return null;
}

function formatAmountDisplay(raw) {
  const s = cleanVal(raw);
  if (!s) return '';
  const cleaned = s.replace(/,/g, '').replace(/৳|bdt|tk\.?/gi, '').trim();
  if (/^-?\d+(\.\d+)?$/.test(cleaned)) {
    const num = Number(cleaned);
    if (Number.isFinite(num)) {
      const formatted = num.toLocaleString('en-US', {
        minimumFractionDigits: cleaned.includes('.') && num % 1 !== 0 ? 2 : 0,
        maximumFractionDigits: 2
      });
      return `৳ ${formatted}`;
    }
  }
  return s;
}

function extractCardSummary(record, headers) {
  const nameHit = findFieldValue(record, headers, [
    (k) => k === 'name' || k === 'guard name' || k === 'employee name' || k === 'emp name',
    (k) => k.includes('name') && !k.includes('bank') && !k.includes('site') && !k.includes('client') && !k.includes('father')
  ]);
  const clockHit = findFieldValue(record, headers, [
    (k) => k === 'clock number' || k === 'clock no' || k === 'clock',
    (k) => k.includes('clock') || k === 'emp id' || k === 'employee id'
  ]);
  const monthHit = findFieldValue(record, headers, [
    (k) => k === 'month' || k === 'wage month' || k === 'salary month' || k === 'payroll month' || k === 'period',
    (k) => k.includes('month')
  ]);
  const rankHit = findFieldValue(record, headers, [
    (k) => k === 'designation' || k === 'rank' || k === 'post',
    (k) => k.includes('designation') || k.includes('rank')
  ]);
  const siteHit = findFieldValue(record, headers, [
    (k) => k === 'site' || k === 'site name' || k === 'location' || k === 'client' || k === 'duty post',
    (k) => k.includes('site') || k.includes('client') || k.includes('location')
  ]);
  const netHit = findFieldValue(record, headers, [
    (k) =>
      k === 'net payable' ||
      k === 'net pay' ||
      k === 'net salary' ||
      k === 'net wages' ||
      k === 'net wage' ||
      k === 'total payable' ||
      k === 'take home' ||
      k === 'net amount',
    (k) => k.includes('net') && (k.includes('pay') || k.includes('sal') || k.includes('wage') || k.includes('amt')),
    (k) => k === 'payable' || k === 'net'
  ]);
  const grossHit = findFieldValue(record, headers, [
    (k) => k === 'gross salary' || k === 'gross pay' || k === 'gross wages' || k === 'gross amount' || k === 'gross',
    (k) => k.includes('gross') || k === 'total earned' || k === 'total salary'
  ]);
  const dedHit = findFieldValue(record, headers, [
    (k) => k === 'total deduction' || k === 'total deductions' || k === 'deduction' || k === 'deductions',
    (k) => k.includes('deduct')
  ]);
  const dutyHit = findFieldValue(record, headers, [
    (k) => k === 'duty days' || k === 'total duty' || k === 'present days' || k === 'working days' || k === 'duties' || k === 'days',
    (k) => k.includes('duty') || k.includes('present') || k.includes('days')
  ]);

  return {
    name: nameHit ? nameHit.value : '',
    nameHeader: nameHit ? nameHit.header : '',
    clock: cleanVal(record && record.clock) || (clockHit ? clockHit.value : ''),
    clockHeader: clockHit ? clockHit.header : '',
    month: cleanVal(record && record.month) || (monthHit ? monthHit.value : ''),
    monthHeader: monthHit ? monthHit.header : '',
    rank: rankHit ? rankHit.value : '',
    site: siteHit ? siteHit.value : '',
    net: netHit ? netHit.value : '',
    netHeader: netHit ? netHit.header : '',
    gross: grossHit ? grossHit.value : '',
    grossHeader: grossHit ? grossHit.header : '',
    deduction: dedHit ? dedHit.value : '',
    deductionHeader: dedHit ? dedHit.header : '',
    duty: dutyHit ? dutyHit.value : '',
    dutyHeader: dutyHit ? dutyHit.header : ''
  };
}

function buildShareText(record, headers) {
  const s = extractCardSummary(record, headers);
  const lines = [];
  lines.push(`G4S Monthly Wage Record`);
  if (s.month) lines.push(`Month: ${formatMonthLabel(s.month)}`);
  if (s.clock) lines.push(`Clock No: ${s.clock}`);
  if (s.name) lines.push(`Name: ${s.name}`);
  if (s.rank) lines.push(`Rank: ${s.rank}`);
  if (s.site) lines.push(`Site: ${s.site}`);
  if (s.net) lines.push(`Net Payable: ${formatAmountDisplay(s.net)}`);
  if (s.gross) lines.push(`Gross: ${formatAmountDisplay(s.gross)}`);
  if (s.deduction) lines.push(`Deduction: ${formatAmountDisplay(s.deduction)}`);
  if (s.duty) lines.push(`Duty Days: ${s.duty}`);
  const fields = record && record.fields ? record.fields : {};
  const list = Array.isArray(headers) && headers.length ? headers : Object.keys(fields);
  const shown = new Set(
    [s.nameHeader, s.clockHeader, s.monthHeader, s.netHeader, s.grossHeader, s.deductionHeader, s.dutyHeader]
      .filter(Boolean)
      .map((h) => h.toLowerCase())
  );
  list.forEach((h) => {
    if (shown.has(h.toLowerCase())) return;
    const val = cleanVal(fields[h]);
    if (!val) return;
    lines.push(`${h}: ${val}`);
  });
  return lines.join('\n');
}

function renderLoadingCard() {
  const { resultWrap } = wagesState.els;
  if (!resultWrap) return;
  resultWrap.innerHTML = `
    <div class="ata-card wages-state-card">
      <div class="wages-spinner" aria-hidden="true"></div>
      <p class="wages-state-title">${escapeHtml(tr('wages.searching', 'Searching wage records...'))}</p>
      <p class="wages-state-sub">${escapeHtml(tr('wages.searchingSub', 'Fetching data from Google Sheet.'))}</p>
    </div>
  `;
}

function renderEmptyCard(clock, monthKey) {
  const { resultWrap } = wagesState.els;
  if (!resultWrap) return;
  const msg =
    monthKey && monthKey !== 'ALL'
      ? tr('wages.notFoundMonth', 'No wage record found for Clock {clock} in {month}.', {
          clock,
          month: formatMonthLabel(monthKey)
        })
      : tr('wages.notFoundAny', 'No wage record found for Clock {clock}.', { clock });

  const tryAllBtn =
    monthKey && monthKey !== 'ALL' && wagesState.months.length > 1
      ? `<button type="button" class="btn btn-secondary btn-compact wages-try-all-btn" data-wages-try-all="${escapeHtml(clock)}">${escapeHtml(tr('wages.searchAllMonths', 'Search All Months'))}</button>`
      : '';

  resultWrap.innerHTML = `
    <div class="ata-card wages-state-card">
      <p class="wages-state-title">${escapeHtml(tr('wages.noRecordTitle', 'No Wage Record Found'))}</p>
      <p class="wages-state-sub">${escapeHtml(msg)}</p>
      ${tryAllBtn}
    </div>
  `;
}

function renderInitialHint() {
  const { resultWrap } = wagesState.els;
  if (!resultWrap) return;
  resultWrap.innerHTML = `
    <div class="ata-card wages-state-card wages-hint-card">
      <p class="wages-state-title">${escapeHtml(tr('wages.hintTitle', 'Search Monthly Wage Slip'))}</p>
      <p class="wages-state-sub">${escapeHtml(tr('wages.hintSub', 'Select a month above and enter a Clock Number to view stored wage details.'))}</p>
    </div>
  `;
}

function renderRecordCardHtml(record, headers, idx) {
  const s = extractCardSummary(record, headers);
  const fields = record && record.fields ? record.fields : {};
  const list = Array.isArray(headers) && headers.length ? headers : Object.keys(fields);

  const heroSkip = new Set(
    [s.nameHeader, s.clockHeader, s.monthHeader, s.netHeader, s.grossHeader, s.deductionHeader, s.dutyHeader]
      .filter(Boolean)
      .map((h) => h.toLowerCase())
  );

  const stats = [];
  if (s.gross) {
    stats.push(
      `<div class="wages-stat"><span class="wages-stat-lbl">${escapeHtml(s.grossHeader || tr('wages.gross', 'Gross'))}</span><span class="wages-stat-val">${escapeHtml(formatAmountDisplay(s.gross))}</span></div>`
    );
  }
  if (s.deduction) {
    stats.push(
      `<div class="wages-stat is-ded"><span class="wages-stat-lbl">${escapeHtml(s.deductionHeader || tr('wages.deduction', 'Deduction'))}</span><span class="wages-stat-val">${escapeHtml(formatAmountDisplay(s.deduction))}</span></div>`
    );
  }
  if (s.duty) {
    stats.push(
      `<div class="wages-stat"><span class="wages-stat-lbl">${escapeHtml(s.dutyHeader || tr('wages.dutyDays', 'Duty Days'))}</span><span class="wages-stat-val">${escapeHtml(s.duty)}</span></div>`
    );
  }

  const kvRows = [];
  list.forEach((h) => {
    if (heroSkip.has(h.toLowerCase())) return;
    const rawVal = cleanVal(fields[h]);
    if (!rawVal) return;
    const norm = normalizeHeaderKey(h);
    const displayVal = isMoneyKey(norm) ? formatAmountDisplay(rawVal) : rawVal;
    const monoCls = isMonoKey(norm) ? ' is-mono' : '';
    kvRows.push(`
      <div class="wages-kv-row">
        <span class="wages-kv-k">${escapeHtml(h)}</span>
        <div class="wages-kv-v-wrap">
          <span class="wages-kv-v${monoCls}">${escapeHtml(displayVal)}</span>
          <button type="button" class="wages-copy-mini" data-wages-copy="${escapeHtml(rawVal)}" aria-label="Copy ${escapeHtml(h)}" title="Copy">
            ${WAGES_COPY_ICON_SVG}
          </button>
        </div>
      </div>
    `);
  });

  const subtitleParts = [];
  if (s.clock) subtitleParts.push(`${tr('wages.clockShort', 'Clock')}: ${s.clock}`);
  if (s.rank) subtitleParts.push(s.rank);
  if (s.site) subtitleParts.push(s.site);

  const shareText = buildShareText(record, headers);

  return `
    <article class="ata-card wages-result-card" data-wages-card-idx="${idx}">
      <div class="wages-hero">
        <div class="wages-hero-copy">
          <div class="wages-month-tag">${escapeHtml(formatMonthLabel(s.month))}</div>
          <h3 class="wages-hero-name">${escapeHtml(s.name || (s.clock ? `Clock ${s.clock}` : tr('wages.unknownEmployee', 'Employee Record')))}</h3>
          ${subtitleParts.length ? `<p class="wages-hero-sub">${escapeHtml(subtitleParts.join(' · '))}</p>` : ''}
        </div>
        ${
          s.net
            ? `<div class="wages-net-box">
                <span class="wages-net-lbl">${escapeHtml(tr('wages.netPayable', 'Net Payable'))}</span>
                <span class="wages-net-val">${escapeHtml(formatAmountDisplay(s.net))}</span>
              </div>`
            : ''
        }
      </div>

      ${stats.length ? `<div class="wages-stats-grid">${stats.join('')}</div>` : ''}

      ${
        kvRows.length
          ? `<div class="wages-kv-section">
              <div class="wages-kv-head">${escapeHtml(tr('wages.detailsTitle', 'Wage Details'))}</div>
              <div class="wages-kv-grid">${kvRows.join('')}</div>
            </div>`
          : ''
      }

      <div class="wages-card-actions">
        <button type="button" class="btn btn-secondary btn-compact wages-action-btn" data-wages-copy="${escapeHtml(shareText)}">
          ${WAGES_COPY_ICON_SVG}
          <span>${escapeHtml(tr('wages.copySlip', 'Copy Summary'))}</span>
        </button>
        <button type="button" class="btn btn-primary btn-compact wages-action-btn" data-wages-share-idx="${idx}">
          ${WAGES_SHARE_ICON_SVG}
          <span>${escapeHtml(tr('wages.shareSlip', 'Share'))}</span>
        </button>
      </div>
    </article>
  `;
}

function renderResults(payload) {
  const { resultWrap } = wagesState.els;
  if (!resultWrap) return;
  const records = Array.isArray(payload && payload.records)
    ? payload.records
    : payload && payload.record
      ? [payload.record]
      : [];
  const headers = Array.isArray(payload && payload.headers) ? payload.headers : [];

  if (!records.length) {
    renderEmptyCard(wagesState.lastQueryClock, wagesState.selectedMonth);
    return;
  }

  resultWrap.innerHTML = records.map((rec, i) => renderRecordCardHtml(rec, headers, i)).join('');
}

async function copyToClipboard(text, btn) {
  const value = cleanVal(text);
  if (!value) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(value);
    } else {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    if (btn) {
      const orig = btn.innerHTML;
      btn.classList.add('is-copied');
      if (btn.classList.contains('wages-copy-mini')) {
        btn.innerHTML = WAGES_CHECK_ICON_SVG;
      } else {
        const span = btn.querySelector('span');
        if (span) span.textContent = tr('wages.copied', 'Copied');
      }
      setTimeout(() => {
        btn.classList.remove('is-copied');
        btn.innerHTML = orig;
      }, 1400);
    }
  } catch (_) {
    setBanner('warn', tr('wages.copyFailed', 'Could not copy text. Please select and copy manually.'));
  }
}

async function shareSlip(idx) {
  const payload = wagesState.lastResult;
  if (!payload) return;
  const records = Array.isArray(payload.records) ? payload.records : payload.record ? [payload.record] : [];
  const rec = records[idx];
  if (!rec) return;
  const text = buildShareText(rec, payload.headers || []);
  if (navigator.share) {
    try {
      await navigator.share({
        title: `G4S Wage Slip - ${rec.clock || ''}`.trim(),
        text
      });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  await copyToClipboard(text, null);
  setBanner('ok', tr('wages.copiedShareFallback', 'Wage summary copied. Paste it into WhatsApp or SMS.'));
}

async function fetchMonths({ force = false } = {}) {
  if (wagesState.loadingMonths) return;
  if (wagesState.monthsLoaded && !force) {
    renderMonthOptions();
    return;
  }
  const apiUrl = wagesState.deps.getApiUrl();
  if (!apiUrl) {
    setBanner('error', tr('wages.noApiUrl', 'Google Sheet API URL is not configured.'));
    return;
  }

  wagesState.loadingMonths = true;
  renderMonthOptions();
  try {
    const sep = apiUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${apiUrl}${sep}action=wagesmonths&_ts=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store'
    });
    const data = await res.json();
    if (!data || !data.ok) {
      if (data && data.code === 'UNKNOWN_ACTION') {
        wagesState.endpointUnsupported = true;
        setBanner(
          'warn',
          tr(
            'wages.redeployHint',
            'Wages endpoint is not live on Google Apps Script yet. Update AttendanceCode.gs and deploy a New Version.'
          )
        );
      } else {
        setBanner(
          'error',
          (data && data.message) || tr('wages.loadMonthsErr', 'Could not load wage months from Google Sheet.')
        );
      }
      return;
    }

    wagesState.endpointUnsupported = false;
    wagesState.monthsLoaded = true;
    wagesState.months = Array.isArray(data.months) ? data.months : [];
    wagesState.latestMonth = cleanVal(data.latestMonth || wagesState.months[0] || '');
    wagesState.totalRecords = Number(data.totalRecords || 0);
    wagesState.lastImport = data.lastImport || null;
    if (!wagesState.selectedMonth || (wagesState.selectedMonth !== 'ALL' && !wagesState.months.includes(wagesState.selectedMonth))) {
      wagesState.selectedMonth = wagesState.latestMonth;
    }
    if (!wagesState.months.length) {
      setBanner(
        'info',
        tr(
          'wages.emptySheet',
          'No wage records found in the Wages sheet tab yet. Forward a wage email and sync it to start.'
        )
      );
    } else {
      setBanner('', '');
    }
  } catch (err) {
    setBanner(
      'error',
      tr('wages.networkErr', 'Could not connect to Google Sheet. Check your internet and try again.')
    );
  } finally {
    wagesState.loadingMonths = false;
    renderMonthOptions();
  }
}

async function performLookup(rawClock, { monthOverride = null, force = false } = {}) {
  const clock = normalizeClock(rawClock);
  if (!clock) {
    setBanner('warn', tr('wages.enterClock', 'Please enter a Clock Number first.'));
    if (wagesState.els.clockInput) wagesState.els.clockInput.focus();
    return;
  }

  const apiUrl = wagesState.deps.getApiUrl();
  if (!apiUrl) {
    setBanner('error', tr('wages.noApiUrl', 'Google Sheet API URL is not configured.'));
    return;
  }

  if (monthOverride !== null) {
    wagesState.selectedMonth = monthOverride;
    if (wagesState.els.monthSelect) wagesState.els.monthSelect.value = monthOverride;
  }

  const month = cleanVal(wagesState.selectedMonth);
  const cacheKey = `${month || 'LATEST'}::${clock.toLowerCase()}`;

  wagesState.lastQueryClock = clock;
  if (wagesState.els.clockInput) wagesState.els.clockInput.value = clock;
  syncClearBtn();

  if (!force && wagesState.lookupCache.has(cacheKey)) {
    const cached = wagesState.lookupCache.get(cacheKey);
    wagesState.lastResult = cached;
    setBanner('', '');
    renderResults(cached);
    return;
  }

  wagesState.loadingLookup = true;
  if (wagesState.els.searchBtn) wagesState.els.searchBtn.disabled = true;
  setBanner('', '');
  renderLoadingCard();

  try {
    const params = new URLSearchParams({
      action: 'wageslookup',
      clock,
      _ts: String(Date.now())
    });
    if (month) params.set('month', month);

    const sep = apiUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${apiUrl}${sep}${params.toString()}`, {
      method: 'GET',
      cache: 'no-store'
    });
    const data = await res.json();

    if (!data || !data.ok) {
      if (data && data.code === 'UNKNOWN_ACTION') {
        wagesState.endpointUnsupported = true;
        setBanner(
          'warn',
          tr(
            'wages.redeployHint',
            'Wages endpoint is not live on Google Apps Script yet. Update AttendanceCode.gs and deploy a New Version.'
          )
        );
        renderInitialHint();
      } else {
        setBanner(
          'error',
          (data && data.message) || tr('wages.lookupErr', 'Could not search wage records.')
        );
        renderEmptyCard(clock, month);
      }
      return;
    }

    wagesState.endpointUnsupported = false;
    if (Array.isArray(data.months) && data.months.length) {
      wagesState.months = data.months;
      wagesState.latestMonth = cleanVal(data.latestMonth || data.months[0]);
      wagesState.monthsLoaded = true;
      if (!wagesState.selectedMonth) wagesState.selectedMonth = wagesState.latestMonth;
      renderMonthOptions();
    }

    wagesState.lookupCache.set(cacheKey, data);
    wagesState.lastResult = data;
    renderResults(data);

    const records = Array.isArray(data.records) ? data.records : data.record ? [data.record] : [];
    if (records.length > 0) {
      const summary = extractCardSummary(records[0], data.headers || []);
      saveRecentClock(summary.clock || clock, summary.name || '');
      if (typeof wagesState.deps.recordMasterlog === 'function') {
        try {
          wagesState.deps.recordMasterlog('wages_lookup', `Wage lookup for ${clock} (${month || 'latest'})`);
        } catch (_) {}
      }
    }
  } catch (err) {
    setBanner(
      'error',
      tr('wages.networkErr', 'Could not connect to Google Sheet. Check your internet and try again.')
    );
    renderEmptyCard(clock, month);
  } finally {
    wagesState.loadingLookup = false;
    if (wagesState.els.searchBtn) wagesState.els.searchBtn.disabled = false;
  }
}

async function handleSyncMailClick() {
  if (wagesState.syncingMail) return;
  const apiUrl = wagesState.deps.getApiUrl();
  if (!apiUrl) {
    setBanner('error', tr('wages.noApiUrl', 'Google Sheet API URL is not configured.'));
    return;
  }
  const { syncMailBtn, syncMailStatus } = wagesState.els;
  wagesState.syncingMail = true;
  if (syncMailBtn) syncMailBtn.disabled = true;
  if (syncMailStatus) {
    syncMailStatus.textContent = tr('wages.syncingMail', 'Checking forwarded wage emails in Gmail...');
    syncMailStatus.classList.remove('hidden');
  }

  try {
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'importwagesmail' })
    });
    const data = await res.json();
    if (!data || !data.ok) {
      const errMsg =
        data && data.code === 'UNKNOWN_ACTION'
          ? tr(
              'wages.redeployHint',
              'Wages endpoint is not live on Google Apps Script yet. Update AttendanceCode.gs and deploy a New Version.'
            )
          : (data && data.message) || tr('wages.syncMailErr', 'Could not import wage emails.');
      setBanner('warn', errMsg);
      if (syncMailStatus) syncMailStatus.textContent = errMsg;
      return;
    }

    wagesState.lookupCache.clear();
    wagesState.monthsLoaded = false;
    await fetchMonths({ force: true });

    const summaryMsg =
      data.message ||
      tr('wages.syncMailDone', 'Imported {imported} new, updated {updated} records from {emails} email(s).', {
        imported: data.importedRows || 0,
        updated: data.updatedRows || 0,
        emails: data.processedEmails || 0
      });
    setBanner('ok', summaryMsg);
    if (syncMailStatus) syncMailStatus.textContent = summaryMsg;

    if (wagesState.lastQueryClock) {
      await performLookup(wagesState.lastQueryClock, { force: true });
    }
  } catch (_) {
    const msg = tr('wages.networkErr', 'Could not connect to Google Sheet. Check your internet and try again.');
    setBanner('error', msg);
    if (syncMailStatus) syncMailStatus.textContent = msg;
  } finally {
    wagesState.syncingMail = false;
    if (syncMailBtn) syncMailBtn.disabled = false;
  }
}

function syncClearBtn() {
  const { clockInput, clearBtn } = wagesState.els;
  if (!clockInput || !clearBtn) return;
  clearBtn.classList.toggle('hidden', !cleanVal(clockInput.value));
}

function handleOpenView() {
  syncAccessUI();
  renderRecentChips();
  renderMonthOptions();
  if (!wagesState.deps.isLoggedIn()) {
    setBanner('', '');
    return;
  }
  if (!wagesState.lastResult) {
    renderInitialHint();
  }
  fetchMonths({ force: false });
}

export function initWagesModule(deps = {}) {
  wagesState.deps = { ...wagesState.deps, ...deps };
  wagesState.recent = loadRecentClocks();

  wagesState.els = {
    view: $('tools-wages-view'),
    banner: $('wages-banner'),
    bannerText: $('wages-banner-text'),
    gate: $('wages-gate'),
    authContent: $('wages-auth-content'),
    monthSelect: $('wages-month-select'),
    refreshBtn: $('wages-refresh-btn'),
    metaLine: $('wages-meta-line'),
    searchForm: $('wages-search-form'),
    clockInput: $('wages-clock-input'),
    clearBtn: $('wages-clear-btn'),
    searchBtn: $('wages-search-btn'),
    myClockBtn: $('wages-my-clock-btn'),
    recentWrap: $('wages-recent-wrap'),
    recentList: $('wages-recent-list'),
    recentClearBtn: $('wages-recent-clear-btn'),
    resultWrap: $('wages-result-wrap'),
    adminCard: $('wages-admin-card'),
    syncMailBtn: $('wages-sync-mail-btn'),
    syncMailStatus: $('wages-sync-mail-status')
  };

  if (wagesState.initialized) return;
  wagesState.initialized = true;

  const {
    searchForm,
    clockInput,
    clearBtn,
    monthSelect,
    refreshBtn,
    myClockBtn,
    recentList,
    recentClearBtn,
    resultWrap,
    syncMailBtn
  } = wagesState.els;

  if (searchForm) {
    searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      performLookup(clockInput ? clockInput.value : '');
    });
  }

  if (clockInput) {
    clockInput.addEventListener('input', syncClearBtn);
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      if (clockInput) {
        clockInput.value = '';
        clockInput.focus();
      }
      wagesState.lastQueryClock = '';
      wagesState.lastResult = null;
      syncClearBtn();
      setBanner('', '');
      renderInitialHint();
    });
  }

  if (monthSelect) {
    monthSelect.addEventListener('change', () => {
      wagesState.selectedMonth = monthSelect.value;
      if (wagesState.lastQueryClock) {
        performLookup(wagesState.lastQueryClock);
      }
    });
  }

  if (refreshBtn) {
    refreshBtn.addEventListener('click', async () => {
      wagesState.lookupCache.clear();
      wagesState.monthsLoaded = false;
      await fetchMonths({ force: true });
      if (wagesState.lastQueryClock) {
        await performLookup(wagesState.lastQueryClock, { force: true });
      }
    });
  }

  if (myClockBtn) {
    myClockBtn.addEventListener('click', () => {
      const myClock = getProfileClock();
      if (!myClock) return;
      performLookup(myClock);
    });
  }

  if (recentList) {
    recentList.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-wages-clock]');
      if (!chip) return;
      performLookup(chip.getAttribute('data-wages-clock') || '');
    });
  }

  if (recentClearBtn) {
    recentClearBtn.addEventListener('click', clearRecentClocks);
  }

  if (resultWrap) {
    resultWrap.addEventListener('click', (e) => {
      const copyBtn = e.target.closest('[data-wages-copy]');
      if (copyBtn) {
        copyToClipboard(copyBtn.getAttribute('data-wages-copy') || '', copyBtn);
        return;
      }
      const shareBtn = e.target.closest('[data-wages-share-idx]');
      if (shareBtn) {
        const idx = parseInt(shareBtn.getAttribute('data-wages-share-idx') || '0', 10);
        shareSlip(Number.isFinite(idx) ? idx : 0);
        return;
      }
      const tryAllBtn = e.target.closest('[data-wages-try-all]');
      if (tryAllBtn) {
        performLookup(tryAllBtn.getAttribute('data-wages-try-all') || '', { monthOverride: 'ALL' });
      }
    });
  }

  if (syncMailBtn) {
    syncMailBtn.addEventListener('click', handleSyncMailClick);
  }

  window.addEventListener('g4s:open-wages', handleOpenView);
  syncAccessUI();
  renderRecentChips();
  renderMonthOptions();
}

export function refreshWagesLanguage() {
  if (!wagesState.initialized) return;
  syncAccessUI();
  renderMonthOptions();
  renderRecentChips();
  if (wagesState.lastResult) {
    renderResults(wagesState.lastResult);
  } else if (!wagesState.loadingLookup && wagesState.deps.isLoggedIn()) {
    renderInitialHint();
  }
}
