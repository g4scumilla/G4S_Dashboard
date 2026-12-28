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

const WAGES_WARN_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';

const WAGES_CHEVRON_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';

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
  monthsLoaded: false,
  months: [],
  latestMonth: '',
  totalRecords: 0,
  lastImport: null,
  endpointUnsupported: false,
  lastQueryClock: '',
  lastResult: null,
  lookupSeq: 0,
  lookupCache: new Map(),
  recent: [],
  deps: {
    isLoggedIn: () => false,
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
    return `${WAGES_MONTH_NAMES_BN[idx]}-${toBanglaDigits(year)}`;
  }
  return `${WAGES_MONTH_NAMES_EN[idx]}-${year}`;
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
  const { gate, authContent, myClockBtn } = wagesState.els;

  if (gate) gate.classList.toggle('hidden', loggedIn);
  if (authContent) authContent.classList.toggle('hidden', !loggedIn);

  if (!loggedIn) {
    wagesState.lookupSeq += 1;
    wagesState.loadingLookup = false;
    wagesState.lastQueryClock = '';
    wagesState.lastResult = null;
    if (wagesState.els.searchBtn) wagesState.els.searchBtn.disabled = false;
    if (wagesState.els.resultWrap) wagesState.els.resultWrap.innerHTML = '';
  }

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

function renderActiveMonth() {
  const { activeMonth, metaLine } = wagesState.els;
  if (activeMonth) {
    if (wagesState.loadingMonths && !wagesState.latestMonth) {
      activeMonth.textContent = tr('wages.loadingMonth', 'Loading...');
    } else if (wagesState.latestMonth) {
      activeMonth.textContent = formatMonthLabel(wagesState.latestMonth);
    } else {
      activeMonth.textContent = tr('wages.noMonthsYet', 'Not available yet');
    }
  }

  if (metaLine) {
    if (wagesState.lastImport && wagesState.lastImport.at) {
      metaLine.textContent = tr(
        'wages.lastImportMeta',
        'Last updated: {at}',
        { at: wagesState.lastImport.at }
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

function isExcludedWageField(keyNorm) {
  if (!keyNorm) return true;
  if (keyNorm === 'source mail date') return true;
  if (/^(sl|serial|sr|s\s*n|s\s*no)(\s*(no|num|number))?$/.test(keyNorm)) return true;
  if (/^(branch|branch name|br|br name|g4s branch)$/.test(keyNorm)) return true;
  if (/\bdeduct(ed|ion)?\b/.test(keyNorm) && /\b(hour|hours|hr|hrs)\b/.test(keyNorm)) return true;
  return false;
}

function isBankFieldKey(keyNorm) {
  return /\b(bank|account|acct|a c|ac no|ac num|ac number|routing|iban|swift|bkash|nagad|rocket|mfs|mobile bank|mobile banking)\b/.test(
    keyNorm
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
      if (isExcludedWageField(norm)) continue;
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
  const statusHit = findFieldValue(record, headers, [
    (k) => k === 'payment status' || k === 'pay status' || k === 'wage status' || k === 'salary status',
    (k) => k.includes('payment') && k.includes('status'),
    (k) => k === 'status'
  ]);

  return {
    name: nameHit ? nameHit.value : '',
    nameHeader: nameHit ? nameHit.header : '',
    clock: cleanVal(record && record.clock) || (clockHit ? clockHit.value : ''),
    clockHeader: clockHit ? clockHit.header : '',
    month: cleanVal(record && record.month) || (monthHit ? monthHit.value : ''),
    monthHeader: monthHit ? monthHit.header : '',
    rank: rankHit ? rankHit.value : '',
    rankHeader: rankHit ? rankHit.header : '',
    site: siteHit ? siteHit.value : '',
    siteHeader: siteHit ? siteHit.header : '',
    net: netHit ? netHit.value : '',
    netHeader: netHit ? netHit.header : '',
    gross: grossHit ? grossHit.value : '',
    grossHeader: grossHit ? grossHit.header : '',
    deduction: dedHit ? dedHit.value : '',
    deductionHeader: dedHit ? dedHit.header : '',
    duty: dutyHit ? dutyHit.value : '',
    dutyHeader: dutyHit ? dutyHit.header : '',
    paymentStatus: statusHit ? statusHit.value : '',
    paymentStatusHeader: statusHit ? statusHit.header : ''
  };
}

function renderLoadingCard() {
  const { resultWrap } = wagesState.els;
  if (!resultWrap) return;
  resultWrap.innerHTML = `
    <div class="ata-card wages-state-card">
      <div class="wages-spinner" aria-hidden="true"></div>
      <p class="wages-state-title">${escapeHtml(tr('wages.searching', 'Searching wage records...'))}</p>
      <p class="wages-state-sub">${escapeHtml(tr('wages.searchingSub', 'Please wait a moment.'))}</p>
    </div>
  `;
}

function renderEmptyCard(clock, monthKey) {
  const { resultWrap } = wagesState.els;
  if (!resultWrap) return;
  const msg = monthKey
    ? tr('wages.notFoundMonth', 'No wage record found for Clock {clock} in {month}.', {
        clock,
        month: formatMonthLabel(monthKey)
      })
    : tr('wages.notFoundAny', 'No wage record found for Clock {clock}.', { clock });

  resultWrap.innerHTML = `
    <div class="ata-card wages-state-card">
      <p class="wages-state-title">${escapeHtml(tr('wages.noRecordTitle', 'No Wage Record Found'))}</p>
      <p class="wages-state-sub">${escapeHtml(msg)}</p>
    </div>
  `;
}

function renderInitialHint() {
  const { resultWrap } = wagesState.els;
  if (!resultWrap) return;
  resultWrap.innerHTML = `
    <div class="ata-card wages-state-card wages-hint-card">
      <p class="wages-state-title">${escapeHtml(tr('wages.hintTitle', 'Search Monthly Wage Slip'))}</p>
      <p class="wages-state-sub">${escapeHtml(tr('wages.hintSub', 'Enter a Clock Number to view wage details for the current month.'))}</p>
    </div>
  `;
}

function renderRecordCardHtml(record, headers, idx) {
  const s = extractCardSummary(record, headers);
  const fields = record && record.fields ? record.fields : {};
  const list = Array.isArray(headers) && headers.length ? headers : Object.keys(fields);

  const heroSkip = new Set(
    [
      s.nameHeader,
      s.clockHeader,
      s.monthHeader,
      s.rankHeader,
      s.siteHeader,
      s.netHeader,
      s.grossHeader,
      s.deductionHeader,
      s.dutyHeader
    ]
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
  const bankRows = [];
  list.forEach((h) => {
    const hLow = h.toLowerCase();
    if (heroSkip.has(hLow)) return;
    const norm = normalizeHeaderKey(h);
    if (isExcludedWageField(norm)) return;
    const rawVal = cleanVal(fields[h]);
    if (!rawVal) return;
    const displayVal = isMoneyKey(norm) ? formatAmountDisplay(rawVal) : rawVal;
    const monoCls = isMonoKey(norm) ? ' is-mono' : '';
    const labelText = cleanVal(h).replace(/\s*:+\s*$/, '');
    const rowHtml = `
      <div class="wages-kv-row">
        <span class="wages-kv-k">${escapeHtml(labelText)}</span>
        <span class="wages-kv-sep" aria-hidden="true">:</span>
        <span class="wages-kv-v${monoCls}">${escapeHtml(displayVal)}</span>
      </div>
    `;
    if (isBankFieldKey(norm)) {
      bankRows.push(rowHtml);
    } else {
      kvRows.push(rowHtml);
    }
  });

  const isAbsconded = /\babscond/i.test(s.paymentStatus);
  const missingText = s.rank
    ? tr('wages.missingRank', 'Missing ({rank})', { rank: s.rank })
    : tr('wages.missing', 'Missing');

  const subtitleParts = [];
  if (s.clock) subtitleParts.push(s.clock);
  if (s.rank) subtitleParts.push(s.rank);
  if (s.site) subtitleParts.push(s.site);

  const statsCount = Math.max(1, stats.length);

  return `
    <article class="ata-card wages-result-card${isAbsconded ? ' is-absconded' : ''}" data-wages-card-idx="${idx}">
      ${
        isAbsconded
          ? `<div class="wages-absconded-alert" role="alert">
              ${WAGES_WARN_ICON_SVG}
              <span>${escapeHtml(missingText)}</span>
            </div>`
          : ''
      }

      <div class="wages-hero">
        <div class="wages-hero-copy">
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

      ${stats.length ? `<div class="wages-stats-grid is-cols-${statsCount}">${stats.join('')}</div>` : ''}

      ${
        kvRows.length
          ? `<div class="wages-kv-section">
              <div class="wages-kv-list">${kvRows.join('')}</div>
            </div>`
          : ''
      }

      ${
        bankRows.length
          ? `<details class="wages-bank-details">
              <summary class="wages-bank-summary">
                <span>${escapeHtml(tr('wages.bankAccount', 'Bank Account'))}</span>
                ${WAGES_CHEVRON_ICON_SVG}
              </summary>
              <div class="wages-kv-list wages-bank-list">${bankRows.join('')}</div>
            </details>`
          : ''
      }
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
    renderEmptyCard(wagesState.lastQueryClock, wagesState.latestMonth);
    return;
  }

  resultWrap.innerHTML = records.map((rec, i) => renderRecordCardHtml(rec, headers, i)).join('');
}

async function fetchMonths({ force = false } = {}) {
  if (wagesState.loadingMonths) return;
  if (wagesState.monthsLoaded && !force) {
    renderActiveMonth();
    return;
  }
  const apiUrl = wagesState.deps.getApiUrl();
  if (!apiUrl) {
    setBanner('error', tr('wages.noApiUrl', 'Wages service is temporarily unavailable.'));
    return;
  }

  wagesState.loadingMonths = true;
  renderActiveMonth();
  try {
    const sep = apiUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${apiUrl}${sep}action=wagesmonths&_ts=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store'
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !data.ok) {
      if (data && data.code === 'UNKNOWN_ACTION') {
        wagesState.endpointUnsupported = true;
        setBanner(
          'warn',
          tr(
            'wages.redeployHint',
            'Monthly wage records are not ready yet. Please try again shortly.'
          )
        );
      } else {
        setBanner(
          'error',
          tr('wages.loadMonthsErr', 'Could not load wage months right now.')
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
    if (!wagesState.latestMonth) {
      setBanner(
        'info',
        tr('wages.emptySheet', 'No monthly wage records are available yet.')
      );
    } else {
      setBanner('', '');
    }
  } catch (err) {
    setBanner(
      'error',
      tr('wages.networkErr', 'Could not connect. Check your internet and try again.')
    );
  } finally {
    wagesState.loadingMonths = false;
    renderActiveMonth();
  }
}

async function performLookup(rawClock, { force = false } = {}) {
  const clock = normalizeClock(rawClock);
  if (!clock) {
    setBanner('warn', tr('wages.enterClock', 'Please enter a Clock Number first.'));
    if (wagesState.els.clockInput) wagesState.els.clockInput.focus();
    return;
  }

  const apiUrl = wagesState.deps.getApiUrl();
  if (!apiUrl) {
    setBanner('error', tr('wages.noApiUrl', 'Wages service is temporarily unavailable.'));
    return;
  }

  const cacheKey = `${wagesState.latestMonth || 'LATEST'}::${clock.toLowerCase()}`;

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

  const reqSeq = ++wagesState.lookupSeq;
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

    const sep = apiUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${apiUrl}${sep}${params.toString()}`, {
      method: 'GET',
      cache: 'no-store'
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (reqSeq !== wagesState.lookupSeq) return;

    if (!data || !data.ok) {
      if (data && data.code === 'UNKNOWN_ACTION') {
        wagesState.endpointUnsupported = true;
        setBanner(
          'warn',
          tr(
            'wages.redeployHint',
            'Monthly wage records are not ready yet. Please try again shortly.'
          )
        );
        renderInitialHint();
      } else {
        setBanner(
          'error',
          tr('wages.lookupErr', 'Could not load wage records right now.')
        );
        renderEmptyCard(clock, wagesState.latestMonth);
      }
      return;
    }

    wagesState.endpointUnsupported = false;
    if (Array.isArray(data.months) && data.months.length) {
      wagesState.months = data.months;
      wagesState.latestMonth = cleanVal(data.latestMonth || data.months[0]);
      wagesState.monthsLoaded = true;
      renderActiveMonth();
    }

    const resolvedCacheKey = `${wagesState.latestMonth || 'LATEST'}::${clock.toLowerCase()}`;
    wagesState.lookupCache.set(resolvedCacheKey, data);
    wagesState.lastResult = data;
    renderResults(data);

    const records = Array.isArray(data.records) ? data.records : data.record ? [data.record] : [];
    if (records.length > 0) {
      const summary = extractCardSummary(records[0], data.headers || []);
      const loggedClock = summary.clock || clock;
      saveRecentClock(loggedClock, summary.name || '');
      if (typeof wagesState.deps.recordMasterlog === 'function') {
        try {
          wagesState.deps.recordMasterlog({
            category: 'system',
            module: 'Wages',
            action: 'Wage Lookup',
            status: 'info',
            target: summary.name ? `CL# ${loggedClock} · ${summary.name}` : `CL# ${loggedClock}`,
            details: `Looked up wage details for CL# ${loggedClock}${wagesState.latestMonth ? ` (${wagesState.latestMonth})` : ''}.`,
            meta: { clockNumber: loggedClock }
          });
        } catch (_) {}
      }
    }
  } catch (err) {
    if (reqSeq !== wagesState.lookupSeq) return;
    setBanner(
      'error',
      tr('wages.networkErr', 'Could not connect. Check your internet and try again.')
    );
    renderEmptyCard(clock, wagesState.latestMonth);
  } finally {
    if (reqSeq === wagesState.lookupSeq) {
      wagesState.loadingLookup = false;
      if (wagesState.els.searchBtn) wagesState.els.searchBtn.disabled = false;
    }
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
  renderActiveMonth();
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
    activeMonth: $('wages-active-month'),
    metaLine: $('wages-meta-line'),
    searchForm: $('wages-search-form'),
    clockInput: $('wages-clock-input'),
    clearBtn: $('wages-clear-btn'),
    searchBtn: $('wages-search-btn'),
    myClockBtn: $('wages-my-clock-btn'),
    recentWrap: $('wages-recent-wrap'),
    recentList: $('wages-recent-list'),
    recentClearBtn: $('wages-recent-clear-btn'),
    resultWrap: $('wages-result-wrap')
  };

  if (wagesState.initialized) return;
  wagesState.initialized = true;

  const {
    searchForm,
    clockInput,
    clearBtn,
    myClockBtn,
    recentList,
    recentClearBtn,
    resultWrap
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
      wagesState.lookupSeq += 1;
      wagesState.loadingLookup = false;
      if (wagesState.els.searchBtn) wagesState.els.searchBtn.disabled = false;
      wagesState.lastQueryClock = '';
      wagesState.lastResult = null;
      syncClearBtn();
      setBanner('', '');
      renderInitialHint();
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

  window.addEventListener('g4s:open-wages', handleOpenView);
  window.addEventListener('g4s:wages-updated', () => {
    wagesState.lookupCache.clear();
    wagesState.monthsLoaded = false;
  });
  syncAccessUI();
  renderRecentChips();
  renderActiveMonth();
}

export function refreshWagesLanguage() {
  if (!wagesState.initialized) return;
  syncAccessUI();
  renderActiveMonth();
  renderRecentChips();
  if (wagesState.lastResult) {
    renderResults(wagesState.lastResult);
  } else if (!wagesState.loadingLookup && wagesState.deps.isLoggedIn()) {
    renderInitialHint();
  }
}
