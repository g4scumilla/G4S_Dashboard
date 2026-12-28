/**
 * Admin Guard Info Lookup Module (guardInfo.js)
 * Displays all available information of a guard by Clock Number:
 * - Tries unified Apps Script `action=guardinfo` (all GuardsMaster columns dynamically).
 * - Automatically falls back to combining existing live endpoints (`idcardlookup`,
 *   `lookup`, `recruitmentguardslist`, `nruserguardslist`) when `guardinfo` is not yet deployed.
 * - Enriches with local Portal User account (excluding PIN/hash) and Attendance Logs.
 */

const GI_RECENT_STORAGE_KEY = 'g4s_guard_info_recent_v1';
const GI_MAX_RECENT = 6;
const GI_MAX_SUGGESTIONS = 8;

const GI_GROUP_META = {
  personal: { titleKey: 'gi.group.personal', fallback: 'Personal & Contact' },
  ops: { titleKey: 'gi.group.ops', fallback: 'Posting, Training & Referee' },
  pf: { titleKey: 'gi.group.pf', fallback: 'Provident Fund (PF)' },
  bank: { titleKey: 'gi.group.bank', fallback: 'Bank Account' },
  bn: { titleKey: 'gi.group.bn', fallback: 'Bangla Information' },
  userInput: { titleKey: 'gi.group.userInput', fallback: 'ID Card User Inputs' },
  portal: { titleKey: 'gi.group.portal', fallback: 'Dashboard Account' },
  extra: { titleKey: 'gi.group.extra', fallback: 'Additional Records' }
};

const GI_COPY_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

const GI_CHECK_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';

const GI_MONO_KEYS = new Set([
  'clock number',
  'joining date',
  'date of birth',
  'mobile no',
  'phone',
  'nid number',
  'nid',
  'bc number',
  'a/c number',
  'account number',
  'submission id',
  'submitted at',
  'trg id',
  'batch no',
  'referee clock',
  'ex-g4s / old clock',
  'list sl',
  'sl',
  'id card joining date',
  'id card mobile',
  'id card nid',
  'id card updated at'
]);

const giState = {
  initialized: false,
  loading: false,
  showEmpty: false,
  lastQuery: '',
  lastResult: null,
  guardInfoEndpointUnsupported: false,
  recent: [],
  recruitmentCache: null,
  nrUserGuardsCache: null,
  deps: {
    appState: null,
    isAdminLoggedIn: () => false,
    getApiUrl: () => '',
    loadDirectory: async () => {},
    getGuardLocalSnapshot: () => ({ portalUser: null, attendance: null }),
    t: (key) => key,
    getLang: () => 'en',
    recordMasterlog: null
  },
  els: {}
};

function $(id) {
  return document.getElementById(id);
}

function tr(key, fallback, vars) {
  const fn = giState.deps && giState.deps.t;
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

function normalizeClock(raw) {
  return String(raw || '').trim().replace(/\s+/g, '');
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

function cleanVal(v) {
  return String(v === null || v === undefined ? '' : v).trim();
}

function normalizeKey(label) {
  return cleanVal(label).toLowerCase().replace(/\s+/g, ' ');
}

function getInitials(name, clock) {
  const clean = cleanVal(name || clock || 'G');
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] || ''}${words[words.length - 1][0] || ''}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function loadRecent() {
  try {
    const raw = localStorage.getItem(GI_RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && r.clock)
      .slice(0, GI_MAX_RECENT);
  } catch (_) {
    return [];
  }
}

function saveRecent(entry) {
  if (!entry || !entry.clock) return;
  const filtered = giState.recent.filter((r) => !sameClock(r.clock, entry.clock));
  filtered.unshift({
    clock: cleanVal(entry.clock),
    name: cleanVal(entry.name),
    rank: cleanVal(entry.rank),
    ts: Date.now()
  });
  giState.recent = filtered.slice(0, GI_MAX_RECENT);
  try {
    localStorage.setItem(GI_RECENT_STORAGE_KEY, JSON.stringify(giState.recent));
  } catch (_) {}
  renderRecentStrip();
}

function clearRecent() {
  giState.recent = [];
  try {
    localStorage.removeItem(GI_RECENT_STORAGE_KEY);
  } catch (_) {}
  renderRecentStrip();
}

function showBanner(kind, message, { autoMs = 0 } = {}) {
  const banner = giState.els.banner;
  const textEl = giState.els.bannerText;
  if (!banner || !textEl) return;
  if (giState._bannerTimer) {
    clearTimeout(giState._bannerTimer);
    giState._bannerTimer = null;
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
    giState._bannerTimer = setTimeout(() => {
      if (banner) banner.classList.add('hidden');
    }, autoMs);
  }
}

async function copyText(text, label) {
  const clean = cleanVal(text);
  if (!clean) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(clean);
    } else {
      const ta = document.createElement('textarea');
      ta.value = clean;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showBanner('success', tr('gi.copied', 'Copied {label}.', { label: label || 'value' }), { autoMs: 2200 });
    return true;
  } catch (_) {
    showBanner('error', tr('gi.copyFailed', 'Could not copy to clipboard.'), { autoMs: 2500 });
    return false;
  }
}

function createCopyButton(value, label, extraClass = '') {
  const clean = cleanVal(value);
  if (!clean) return null;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `gi-kv-copy gi-nonprint${extraClass ? ' ' + extraClass : ''}`;
  const lblText = label || 'value';
  btn.setAttribute('aria-label', `Copy ${lblText}`);
  btn.setAttribute('title', `Copy ${lblText}`);
  btn.innerHTML = GI_COPY_ICON_SVG;
  let resetTimer = null;
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const ok = await copyText(clean, lblText);
    if (!ok) return;
    btn.classList.add('is-copied');
    btn.innerHTML = GI_CHECK_ICON_SVG;
    if (resetTimer) clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      btn.classList.remove('is-copied');
      btn.innerHTML = GI_COPY_ICON_SVG;
      resetTimer = null;
    }, 1500);
  });
  return btn;
}

function syncGate() {
  const isAdmin = Boolean(giState.deps.isAdminLoggedIn && giState.deps.isAdminLoggedIn());
  if (giState.els.gate) giState.els.gate.classList.toggle('hidden', isAdmin);
  if (giState.els.authContent) giState.els.authContent.classList.toggle('hidden', !isAdmin);
  return isAdmin;
}

function getLocalDirectoryEntries() {
  const appState = giState.deps.appState;
  return appState && Array.isArray(appState.directory) ? appState.directory : [];
}

function hideSuggestions() {
  if (giState.els.suggestions) {
    giState.els.suggestions.classList.add('hidden');
    giState.els.suggestions.replaceChildren();
  }
}

function updateSuggestions() {
  const input = giState.els.input;
  const listEl = giState.els.suggestions;
  if (!input || !listEl) return;

  const q = cleanVal(input.value).toLowerCase();
  if (!q) {
    hideSuggestions();
    return;
  }

  const dir = getLocalDirectoryEntries();
  if (!dir.length) {
    hideSuggestions();
    return;
  }

  const stripped = stripLeadingZeros(q);
  const matches = [];
  for (const item of dir) {
    if (item && item.isInactive) continue;
    const c = cleanVal(item.clock).toLowerCase();
    const n = cleanVal(item.name).toLowerCase();
    if (c.startsWith(q) || (stripped && stripLeadingZeros(c).startsWith(stripped)) || n.includes(q)) {
      matches.push(item);
      if (matches.length >= GI_MAX_SUGGESTIONS) break;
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
    btn.className = 'gi-suggestion-item';
    btn.setAttribute('role', 'option');

    const clockSpan = document.createElement('span');
    clockSpan.className = 'gi-sug-clock';
    clockSpan.textContent = item.clock;

    const copyWrap = document.createElement('span');
    copyWrap.className = 'gi-sug-copy';

    const nameSpan = document.createElement('strong');
    nameSpan.className = 'gi-sug-name';
    nameSpan.textContent = item.name || item.clock;

    copyWrap.appendChild(nameSpan);
    if (item.rank) {
      const rankSpan = document.createElement('span');
      rankSpan.className = 'gi-sug-rank';
      rankSpan.textContent = item.rank;
      copyWrap.appendChild(rankSpan);
    }

    btn.append(clockSpan, copyWrap);
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      input.value = item.clock;
      hideSuggestions();
      runLookup(item.clock);
    });
    listEl.appendChild(btn);
  });
  listEl.classList.remove('hidden');
}

function renderRecentStrip() {
  const wrap = giState.els.recentWrap;
  const list = giState.els.recentList;
  if (!wrap || !list) return;

  list.replaceChildren();
  if (!giState.recent.length) {
    wrap.classList.add('hidden');
    return;
  }

  wrap.classList.remove('hidden');
  giState.recent.forEach((r) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gi-recent-btn';
    const label = r.name ? `${r.clock} · ${r.name.split(/\s+/).slice(0, 2).join(' ')}` : r.clock;
    btn.textContent = label;
    btn.title = [r.clock, r.name, r.rank].filter(Boolean).join(' · ');
    btn.addEventListener('click', () => {
      if (giState.els.input) giState.els.input.value = r.clock;
      syncClearBtn();
      hideSuggestions();
      runLookup(r.clock);
    });
    list.appendChild(btn);
  });
}

function syncClearBtn() {
  if (!giState.els.clearBtn || !giState.els.input) return;
  giState.els.clearBtn.classList.toggle('hidden', !giState.els.input.value.trim());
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

function addField(fieldMap, order, group, label, value, customKey) {
  const cleanLabel = cleanVal(label);
  const cleanValue = cleanVal(value);
  const key = customKey || normalizeKey(cleanLabel);
  if (!cleanLabel) return;
  if (fieldMap.has(key)) {
    const prev = fieldMap.get(key);
    if (!prev.value && cleanValue) {
      prev.value = cleanValue;
    }
    if (group && !prev.group) prev.group = group;
    return;
  }
  const entry = { key, label: cleanLabel, value: cleanValue, group: group || 'extra' };
  fieldMap.set(key, entry);
  order.push(entry);
}

function buildFallbackResult(clock, parts) {
  const { idCard, pf, recruitmentList, nrList, dirItem } = parts;
  const fieldMap = new Map();
  const order = [];
  const sources = [];

  const hasIdCard = Boolean(idCard && idCard.ok && idCard.found);
  const hasPf = Boolean(pf && pf.ok && pf.found);
  const recMatch = Array.isArray(recruitmentList)
    ? recruitmentList.find((e) => sameClock(e.clock, clock))
    : null;
  const nrMatch = Array.isArray(nrList)
    ? nrList.find((e) => sameClock(e.clock, clock))
    : null;

  if (hasIdCard) sources.push(idCard.source || 'GuardsMaster');
  if (hasPf && !sources.includes('Data')) sources.push('PF Lookup');
  if (recMatch && !sources.includes('GuardsMaster')) sources.push('GuardsMaster');
  if (nrMatch) sources.push('User Saved Guards');
  if (dirItem && !sources.length) sources.push('Directory');

  const resolvedClock =
    (hasIdCard && idCard.clock) ||
    (hasPf && pf.record && pf.record.clock) ||
    (recMatch && recMatch.clock) ||
    (nrMatch && nrMatch.clock) ||
    (dirItem && dirItem.clock) ||
    clock;

  const off = (hasIdCard && idCard.official) || {};
  const pfRec = (hasPf && pf.record) || {};
  const ui = (hasIdCard && idCard.userInput) || {};

  // Core
  addField(fieldMap, order, 'core', 'Clock Number', resolvedClock, 'clock number');
  addField(fieldMap, order, 'core', 'Employee Name', off.name || pfRec.name || recMatch?.name || nrMatch?.name || dirItem?.name || '', 'employee name');
  addField(fieldMap, order, 'core', 'Designation / Rank', off.rank || pfRec.rank || recMatch?.rank || nrMatch?.rank || dirItem?.rank || '', 'designation / rank');
  addField(fieldMap, order, 'core', 'Joining Date', off.joiningDate || pfRec.joiningDate || '', 'joining date');
  addField(fieldMap, order, 'core', 'Service Length', pfRec.serviceLength || '', 'service length');

  // PF
  if (hasPf) {
    const pfStatusText = pf.alreadySubmitted
      ? 'Already Submitted'
      : pf.canSubmit
        ? 'Eligible'
        : pf.eligibilityMessage || 'Not Eligible';
    addField(fieldMap, order, 'pf', 'PF Status', pfStatusText, 'pf status');
    if (pf.existingSl) addField(fieldMap, order, 'pf', 'List SL', String(pf.existingSl), 'list sl');
    if (pfRec.effectiveDate) addField(fieldMap, order, 'pf', 'Effective Date', pfRec.effectiveDate, 'effective date');
    if (pf.serviceEndDate) addField(fieldMap, order, 'pf', 'Counted Up To', pf.serviceEndDate, 'counted up to');
  }
  if (dirItem && giState.deps.appState?.pfActivatedLoaded) {
    const pfSet = giState.deps.appState.pfActivatedSet;
    const stripped = stripLeadingZeros(resolvedClock);
    const isAct = Boolean(pfSet && (pfSet.has(resolvedClock) || (stripped && pfSet.has(stripped))));
    addField(fieldMap, order, 'pf', 'PF Activated', isAct ? 'Yes' : 'No', 'pf activated');
  }

  // Personal & Contact
  addField(fieldMap, order, 'personal', 'Mobile No', off.phone || recMatch?.phone || nrMatch?.phone || '', 'mobile no');
  addField(fieldMap, order, 'personal', 'Blood Group', off.blood || '', 'blood group');
  addField(fieldMap, order, 'personal', 'NID Number', off.nid || '', 'nid number');
  addField(fieldMap, order, 'personal', 'BC Number', off.bcNumber || '', 'bc number');
  addField(fieldMap, order, 'personal', 'Home Address', off.homeAddress || '', 'home address');

  // Posting / Ops
  addField(fieldMap, order, 'ops', 'Posting Zone', recMatch?.postingZone || nrMatch?.postingZone || '', 'posting zone');

  // Bank
  addField(fieldMap, order, 'bank', 'Bank Name', recMatch?.bankName || '', 'bank name');
  addField(fieldMap, order, 'bank', 'Account Number', recMatch?.accountNumber || '', 'a/c number');

  // Bangla
  addField(fieldMap, order, 'bn', 'নাম', off.bnName || '', 'নাম');
  addField(fieldMap, order, 'bn', 'স্থায়ী জেলা', off.bnDistrict || '', 'স্থায়ী জেলা');
  addField(fieldMap, order, 'bn', 'স্থায়ী ঠিকানা', off.bnAddress || '', 'স্থায়ী ঠিকানা');

  // User Input ID Card fields
  const uiLabels = [
    ['name', 'ID Card Name'],
    ['rank', 'ID Card Rank'],
    ['joining', 'ID Card Joining Date'],
    ['phone', 'ID Card Mobile'],
    ['blood', 'ID Card Blood Group'],
    ['nid', 'ID Card NID'],
    ['address', 'ID Card Address'],
    ['type', 'ID Card Type'],
    ['division', 'ID Card Division'],
    ['updatedAt', 'ID Card Updated At']
  ];
  uiLabels.forEach(([k, lbl]) => {
    if (ui[k]) addField(fieldMap, order, 'userInput', lbl, ui[k], `ui_${k}`);
  });

  const found = Boolean(hasIdCard || hasPf || recMatch || nrMatch || dirItem);
  return {
    found,
    clock: resolvedClock,
    sources,
    fields: order,
    pfLookup: hasPf ? pf : null,
    isPartialFallback: !giState.guardInfoEndpointUnsupported ? false : true
  };
}

function enrichWithLocalAdminData(result, clock) {
  const snap =
    typeof giState.deps.getGuardLocalSnapshot === 'function'
      ? giState.deps.getGuardLocalSnapshot(clock)
      : { portalUser: null, attendance: null };

  const portalUser = snap && snap.portalUser ? snap.portalUser : null;
  const attendance = snap && snap.attendance ? snap.attendance : null;

  if (portalUser) {
    result.portalUser = portalUser;
    if (!result.sources.includes('Dashboard User')) result.sources.push('Dashboard User');
    const existingKeys = new Set(result.fields.map((f) => f.key));
    const pushIfNew = (group, label, value, key) => {
      if (!value) return;
      if (existingKeys.has(key)) {
        const hit = result.fields.find((f) => f.key === key);
        if (hit && !hit.value) hit.value = value;
        return;
      }
      result.fields.push({ key, label, value, group });
      existingKeys.add(key);
    };
    pushIfNew('core', 'Employee Name', portalUser.fullName || '', 'employee name');
    pushIfNew('core', 'Designation / Rank', portalUser.designation || '', 'designation / rank');
    pushIfNew('personal', 'Mobile No', portalUser.phone || '', 'mobile no');
    pushIfNew('ops', 'Posting Zone', portalUser.dutyPost || '', 'posting zone');
    pushIfNew('portal', 'Dashboard Role', portalUser.role === 'admin' ? 'Admin' : 'Patrol Officer', 'portal role');
    pushIfNew('portal', 'Branch', portalUser.branchUnit || 'Cumilla', 'portal unit');
    if (!result.found) result.found = true;
  }

  if (attendance && attendance.totalLogs > 0) {
    result.attendance = attendance;
    if (!result.sources.includes('Attendance')) result.sources.push('Attendance');
    if (!result.found) result.found = true;
  }

  return result;
}

function getFieldValue(result, keys) {
  if (!result || !Array.isArray(result.fields)) return '';
  for (const k of keys) {
    const found = result.fields.find((f) => f.key === k && cleanVal(f.value));
    if (found) return cleanVal(found.value);
  }
  return '';
}

function formatCopyAllText(result) {
  const name = getFieldValue(result, ['employee name', 'ui_name']) || result.clock;
  const lines = [`G4S Cumilla — Guard Info`, `Clock: ${result.clock}`, `Name: ${name}`];
  const groupsOrder = ['core', 'personal', 'ops', 'pf', 'bank', 'bn', 'userInput', 'portal', 'extra'];
  groupsOrder.forEach((g) => {
    const items = result.fields.filter((f) => f.group === g && cleanVal(f.value));
    if (!items.length) return;
    if (g !== 'core') {
      const meta = GI_GROUP_META[g];
      lines.push('', `[${meta ? meta.fallback : g}]`);
    }
    items.forEach((f) => {
      if (g === 'core' && (f.key === 'clock number' || f.key === 'employee name')) return;
      lines.push(`${f.label}: ${f.value}`);
    });
  });
  if (result.attendance && result.attendance.totalLogs > 0) {
    lines.push('', `[Attendance]`);
    lines.push(`Total Logs: ${result.attendance.totalLogs}`);
    if (result.attendance.latestDuty) {
      const d = result.attendance.latestDuty;
      lines.push(`Latest Duty: ${d.dateKey || ''} ${d.dutyPost ? '· ' + d.dutyPost : ''}`.trim());
    }
  }
  return lines.join('\n');
}

function renderLoadingState() {
  const body = giState.els.resultWrap;
  if (!body) return;
  body.classList.remove('hidden');
  body.replaceChildren();

  const card = document.createElement('div');
  card.className = 'ata-card gi-state-card';
  card.setAttribute('aria-busy', 'true');
  card.innerHTML =
    '<div class="gi-skeleton-head">' +
    '  <div class="gi-skel gi-skel-avatar"></div>' +
    '  <div class="gi-skel-lines">' +
    '    <div class="gi-skel gi-skel-lg"></div>' +
    '    <div class="gi-skel gi-skel-sm"></div>' +
    '  </div>' +
    '</div>' +
    '<div class="gi-skel-grid">' +
    '  <div class="gi-skel gi-skel-row"></div>' +
    '  <div class="gi-skel gi-skel-row"></div>' +
    '  <div class="gi-skel gi-skel-row"></div>' +
    '  <div class="gi-skel gi-skel-row"></div>' +
    '</div>';
  body.appendChild(card);
}

function renderEmptyState() {
  const body = giState.els.resultWrap;
  if (!body) return;
  body.classList.remove('hidden');
  body.replaceChildren();

  const card = document.createElement('div');
  card.className = 'ata-card gi-empty-card';

  const icon = document.createElement('div');
  icon.className = 'gi-empty-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
    '  <rect x="3" y="4" width="18" height="16" rx="2"></rect>' +
    '  <circle cx="9" cy="10" r="2.2"></circle>' +
    '  <path d="M5.5 16.5c.6-1.8 2-2.8 3.5-2.8s2.9 1 3.5 2.8"></path>' +
    '  <line x1="15" y1="9" x2="18.5" y2="9"></line>' +
    '  <line x1="15" y1="13" x2="18.5" y2="13"></line>' +
    '</svg>';

  const title = document.createElement('h3');
  title.className = 'gi-empty-title';
  title.textContent = tr('gi.emptyTitle', 'Look up any guard by Clock Number');

  const sub = document.createElement('p');
  sub.className = 'gi-empty-sub';
  sub.textContent = tr(
    'gi.emptySub',
    'Enter a Clock Number or type a guard name to view personal details, posting zone, PF status, bank info, ID card inputs, and recent duty logs.'
  );

  card.append(icon, title, sub);
  body.appendChild(card);
}

function renderNotFoundState(clock) {
  const body = giState.els.resultWrap;
  if (!body) return;
  body.classList.remove('hidden');
  body.replaceChildren();

  const card = document.createElement('div');
  card.className = 'ata-card gi-empty-card';

  const icon = document.createElement('div');
  icon.className = 'gi-empty-icon is-warn';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '  <circle cx="11" cy="11" r="8"></circle>' +
    '  <path d="m21 21-4.3-4.3"></path>' +
    '  <line x1="8" y1="11" x2="14" y2="11"></line>' +
    '</svg>';

  const title = document.createElement('h3');
  title.className = 'gi-empty-title';
  title.textContent = tr('gi.notFoundTitle', 'No guard found for "{clock}"', { clock });

  const sub = document.createElement('p');
  sub.className = 'gi-empty-sub';
  sub.textContent = tr(
    'gi.notFoundSub',
    'Check the Clock Number and try again, or refresh the master directory from Script Runner.'
  );

  card.append(icon, title, sub);
  body.appendChild(card);
}

function renderResult(result) {
  const body = giState.els.resultWrap;
  if (!body) return;
  body.classList.remove('hidden');
  body.replaceChildren();

  if (!result || !result.found) {
    renderNotFoundState(giState.lastQuery);
    return;
  }

  const name = getFieldValue(result, ['employee name', 'ui_name']) || result.clock;
  const bnName = getFieldValue(result, ['নাম']);
  const rank = getFieldValue(result, ['designation / rank', 'ui_rank']);
  const zone = getFieldValue(result, ['posting zone']);
  const joining = getFieldValue(result, ['joining date', 'ui_joining']);
  const serviceLen = getFieldValue(result, ['service length']);
  const phone = getFieldValue(result, ['mobile no', 'phone', 'ui_phone']).replace(/[^0-9+]/g, '');
  const blood = getFieldValue(result, ['blood group', 'ui_blood']);
  const pfStatus = getFieldValue(result, ['pf status']);
  const pfActivated = getFieldValue(result, ['pf activated']);

  // 1. Primary Identity Summary Card (single-elevation hairline)
  const hero = document.createElement('section');
  hero.className = 'ata-card gi-hero-card';
  hero.setAttribute('aria-label', 'Guard Summary');

  const heroTop = document.createElement('div');
  heroTop.className = 'gi-hero-top';

  const avatar = document.createElement('div');
  avatar.className = 'gi-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.textContent = getInitials(name, result.clock);

  const heroCopy = document.createElement('div');
  heroCopy.className = 'gi-hero-copy';

  const nameLine = document.createElement('div');
  nameLine.className = 'gi-hero-line';
  const nameRow = document.createElement('h3');
  nameRow.className = 'gi-hero-name';
  nameRow.textContent = name;
  nameLine.appendChild(nameRow);
  const nameCp = createCopyButton(name, tr('gi.label.name', 'Name'), 'is-inline');
  if (nameCp) nameLine.appendChild(nameCp);
  heroCopy.appendChild(nameLine);

  if (bnName && bnName !== name) {
    const bnLine = document.createElement('div');
    bnLine.className = 'gi-hero-line';
    const bnEl = document.createElement('p');
    bnEl.className = 'gi-hero-bn';
    bnEl.textContent = bnName;
    bnLine.appendChild(bnEl);
    const bnCp = createCopyButton(bnName, 'নাম', 'is-inline');
    if (bnCp) bnLine.appendChild(bnCp);
    heroCopy.appendChild(bnLine);
  }

  // Unboxed typographic metadata (no pill clutter)
  const metaLine = document.createElement('div');
  metaLine.className = 'gi-hero-line gi-hero-meta-line';
  const metaText = document.createElement('p');
  metaText.className = 'gi-hero-meta';
  const metaParts = [`CL# ${result.clock}`, rank, zone, blood ? `Blood ${blood}` : ''].filter(Boolean);
  metaText.textContent = metaParts.join(' · ');
  metaLine.appendChild(metaText);
  const clockCp = createCopyButton(result.clock, tr('gi.label.clock', 'Clock Number'), 'is-inline');
  if (clockCp) metaLine.appendChild(clockCp);
  heroCopy.appendChild(metaLine);

  heroTop.append(avatar, heroCopy);
  hero.appendChild(heroTop);

  // Quick Key Facts Strip (clean hairline grid)
  const keyFacts = [];
  if (joining) keyFacts.push({ label: tr('gi.fact.joined', 'Joined'), value: joining });
  if (serviceLen) keyFacts.push({ label: tr('gi.fact.service', 'Service'), value: serviceLen });
  if (pfStatus || pfActivated) {
    keyFacts.push({
      label: tr('gi.fact.pf', 'PF Status'),
      value: pfStatus || (pfActivated.toLowerCase() === 'yes' ? 'Activated' : 'Not Activated')
    });
  }
  if (result.attendance && result.attendance.totalLogs > 0) {
    keyFacts.push({
      label: tr('gi.fact.duties', 'Duty Logs'),
      value: result.attendance.activeNow ? `${result.attendance.totalLogs} (On Duty)` : String(result.attendance.totalLogs)
    });
  }
  if (keyFacts.length > 0) {
    const strip = document.createElement('div');
    strip.className = 'gi-facts-strip';
    keyFacts.forEach((kf) => {
      const cell = document.createElement('div');
      cell.className = 'gi-fact-cell';
      const lbl = document.createElement('span');
      lbl.className = 'gi-fact-lbl';
      lbl.textContent = kf.label;
      const valRow = document.createElement('div');
      valRow.className = 'gi-fact-val-row';
      const val = document.createElement('strong');
      val.className = 'gi-fact-val';
      val.textContent = kf.value;
      valRow.appendChild(val);
      const cp = createCopyButton(kf.value, kf.label, 'is-compact');
      if (cp) valRow.appendChild(cp);
      cell.append(lbl, valRow);
      strip.appendChild(cell);
    });
    hero.appendChild(strip);
  }

  // Action bar
  const actions = document.createElement('div');
  actions.className = 'gi-hero-actions gi-nonprint';

  if (phone) {
    const callA = document.createElement('a');
    callA.href = `tel:${phone}`;
    callA.className = 'gi-action-btn is-primary';
    callA.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>' +
      `<span>${tr('gi.call', 'Call')}</span>`;
    actions.appendChild(callA);

    const smsA = document.createElement('a');
    smsA.href = `sms:${phone}`;
    smsA.className = 'gi-action-btn';
    smsA.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' +
      `<span>${tr('gi.sms', 'SMS')}</span>`;
    actions.appendChild(smsA);
  }

  const copyAllBtn = document.createElement('button');
  copyAllBtn.type = 'button';
  copyAllBtn.className = 'gi-action-btn';
  copyAllBtn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>' +
    `<span>${tr('gi.copyAll', 'Copy All')}</span>`;
  copyAllBtn.addEventListener('click', () => copyText(formatCopyAllText(result), tr('gi.profile', 'guard info')));
  actions.appendChild(copyAllBtn);

  const printBtn = document.createElement('button');
  printBtn.type = 'button';
  printBtn.className = 'gi-action-btn';
  printBtn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>' +
    `<span>${tr('gi.print', 'Print')}</span>`;
  printBtn.addEventListener('click', () => window.print());
  actions.appendChild(printBtn);

  hero.appendChild(actions);

  // Quiet source footer line inside summary card
  const sourceFoot = document.createElement('div');
  sourceFoot.className = 'gi-source-foot';

  const sourceText = document.createElement('span');
  sourceText.className = 'gi-source-text';
  const filledCount = result.fields.filter((f) => cleanVal(f.value)).length;
  const totalCount = result.fields.length;
  const srcJoined = (result.sources || []).join(', ') || 'Records';
  sourceText.textContent = tr('gi.sourceSummary', '{filled} of {total} fields available · Source: {src}', {
    filled: filledCount,
    total: totalCount,
    src: srcJoined
  });

  const emptyToggle = document.createElement('button');
  emptyToggle.type = 'button';
  emptyToggle.className = 'gi-inline-link gi-nonprint';
  emptyToggle.textContent = giState.showEmpty
    ? tr('gi.hideEmpty', 'Hide empty')
    : tr('gi.showEmpty', 'Show empty ({count})', { count: Math.max(0, totalCount - filledCount) });
  emptyToggle.classList.toggle('hidden', totalCount - filledCount <= 0 && !giState.showEmpty);
  emptyToggle.addEventListener('click', () => {
    giState.showEmpty = !giState.showEmpty;
    renderResult(result);
  });

  sourceFoot.append(sourceText, emptyToggle);
  hero.appendChild(sourceFoot);

  body.appendChild(hero);

  // 2. Grouped Detail Sections (divided hairline tables — zero nested boxes)
  const groupsOrder = ['personal', 'ops', 'pf', 'bank', 'bn', 'userInput', 'portal', 'extra'];
  const coreExtras = result.fields.filter(
    (f) => f.group === 'core' && !['clock number', 'employee name'].includes(f.key) && (giState.showEmpty || cleanVal(f.value))
  );

  const renderGroupSection = (titleText, items) => {
    if (!items.length) return;
    const sec = document.createElement('section');
    sec.className = 'ata-card gi-group-card';

    const head = document.createElement('div');
    head.className = 'gi-group-head';
    const h = document.createElement('h4');
    h.className = 'gi-group-title';
    h.textContent = titleText;
    const cnt = document.createElement('span');
    cnt.className = 'gi-group-count';
    cnt.textContent = String(items.length);
    head.append(h, cnt);
    sec.appendChild(head);

    const grid = document.createElement('dl');
    grid.className = 'gi-kv-grid';
    items.forEach((f) => {
      const row = document.createElement('div');
      row.className = `gi-kv-row${cleanVal(f.value) ? '' : ' is-empty'}`;

      const dt = document.createElement('dt');
      dt.className = 'gi-kv-label';
      dt.textContent = f.label;

      const dd = document.createElement('dd');
      const valClean = cleanVal(f.value);
      dd.className = `gi-kv-val${GI_MONO_KEYS.has(f.key) ? ' is-mono' : ''}`;

      const valSpan = document.createElement('span');
      valSpan.className = 'gi-kv-text';
      valSpan.textContent = valClean || '—';
      dd.appendChild(valSpan);

      if (valClean) {
        const cpBtn = createCopyButton(valClean, f.label);
        if (cpBtn) dd.appendChild(cpBtn);
      }

      row.append(dt, dd);
      grid.appendChild(row);
    });

    sec.appendChild(grid);
    body.appendChild(sec);
  };

  if (coreExtras.length && giState.showEmpty) {
    renderGroupSection(tr('gi.group.core', 'Service Summary'), coreExtras);
  }

  groupsOrder.forEach((g) => {
    const items = result.fields.filter((f) => f.group === g && (giState.showEmpty || cleanVal(f.value)));
    if (!items.length) return;
    const meta = GI_GROUP_META[g] || { titleKey: `gi.group.${g}`, fallback: g };
    renderGroupSection(tr(meta.titleKey, meta.fallback), items);
  });

  // 3. Recent Attendance Logs (if any officer logs match this Clock Number)
  if (result.attendance && Array.isArray(result.attendance.recentLogs) && result.attendance.recentLogs.length > 0) {
    const sec = document.createElement('section');
    sec.className = 'ata-card gi-group-card';

    const head = document.createElement('div');
    head.className = 'gi-group-head';
    const h = document.createElement('h4');
    h.className = 'gi-group-title';
    h.textContent = tr('gi.group.attendance', 'Recent Attendance Logs');
    const cnt = document.createElement('span');
    cnt.className = 'gi-group-count';
    cnt.textContent = String(result.attendance.totalLogs);
    head.append(h, cnt);
    sec.appendChild(head);

    const list = document.createElement('div');
    list.className = 'gi-att-list';
    result.attendance.recentLogs.forEach((log) => {
      const row = document.createElement('div');
      row.className = 'gi-att-row';

      const main = document.createElement('div');
      main.className = 'gi-att-main';

      const topText = [log.dateKey, log.dutyPost].filter(Boolean).join(' · ');
      const top = document.createElement('strong');
      top.className = 'gi-att-date';
      top.textContent = topText;

      const subText = [log.checkInLabel, log.checkOutLabel, log.remark].filter(Boolean).join(' · ');
      const sub = document.createElement('span');
      sub.className = 'gi-att-sub';
      sub.textContent = subText;

      main.append(top, sub);
      row.appendChild(main);
      const attCp = createCopyButton([topText, subText].filter(Boolean).join(' | '), log.dateKey || 'attendance log');
      if (attCp) row.appendChild(attCp);
      list.appendChild(row);
    });
    sec.appendChild(list);
    body.appendChild(sec);
  }
}

async function runLookup(rawClock) {
  if (!syncGate()) return;
  const clock = normalizeClock(rawClock !== undefined ? rawClock : giState.els.input?.value);
  if (!clock) {
    showBanner('error', tr('gi.enterClock', 'Please enter a valid Clock Number.'), { autoMs: 3000 });
    if (giState.els.input) giState.els.input.focus();
    return;
  }

  hideSuggestions();
  showBanner('', '');
  const reqId = (giState.lookupSeq || 0) + 1;
  giState.lookupSeq = reqId;
  giState.lastQuery = clock;
  giState.loading = true;
  if (giState.els.searchBtn) giState.els.searchBtn.disabled = true;
  renderLoadingState();

  const apiUrl = (giState.deps.getApiUrl && giState.deps.getApiUrl()) || '';
  let result = null;

  try {
    // 1. Try unified backend `guardinfo` endpoint (returns all GuardsMaster columns dynamically)
    if (apiUrl && !giState.guardInfoEndpointUnsupported) {
      try {
        const res = await fetchJsonGet(apiUrl, { action: 'guardinfo', clock });
        if (reqId !== giState.lookupSeq) return;
        if (res && res.ok) {
          result = {
            found: Boolean(res.found),
            clock: cleanVal(res.clock) || clock,
            sources: res.source ? [res.source] : [],
            fields: Array.isArray(res.fields)
              ? res.fields.map((f) => ({
                  key: cleanVal(f.key) || normalizeKey(f.label),
                  label: cleanVal(f.label),
                  value: cleanVal(f.value),
                  group: cleanVal(f.group) || 'extra'
                }))
              : [],
            pfLookup: res.pfLookup || null
          };
        } else if (res && res.code === 'UNKNOWN_ACTION') {
          giState.guardInfoEndpointUnsupported = true;
        }
      } catch (_) {
        // Fall through to parallel legacy endpoints below
      }
    }

    if (reqId !== giState.lookupSeq) return;

    // 2. Seamless parallel fallback using already-deployed endpoints
    if (!result) {
      const dirList = getLocalDirectoryEntries();
      const dirItem = dirList.find((d) => sameClock(d.clock, clock)) || null;

      const [idCardRes, pfRes, recRes, nrRes] = await Promise.allSettled([
        apiUrl ? fetchJsonGet(apiUrl, { action: 'idcardlookup', clock }) : Promise.resolve(null),
        apiUrl ? fetchJsonGet(apiUrl, { action: 'lookup', clock }) : Promise.resolve(null),
        giState.recruitmentCache
          ? Promise.resolve(giState.recruitmentCache)
          : apiUrl
            ? fetchJsonGet(apiUrl, { action: 'recruitmentguardslist' })
            : Promise.resolve(null),
        giState.nrUserGuardsCache
          ? Promise.resolve(giState.nrUserGuardsCache)
          : apiUrl
            ? fetchJsonGet(apiUrl, { action: 'nruserguardslist' })
            : Promise.resolve(null)
      ]);

      if (reqId !== giState.lookupSeq) return;

      const idCard = idCardRes.status === 'fulfilled' ? idCardRes.value : null;
      const pf = pfRes.status === 'fulfilled' ? pfRes.value : null;
      const recVal = recRes.status === 'fulfilled' ? recRes.value : null;
      const nrVal = nrRes.status === 'fulfilled' ? nrRes.value : null;

      if (recVal && recVal.ok && Array.isArray(recVal.entries)) {
        giState.recruitmentCache = recVal;
      }
      if (nrVal && nrVal.ok && Array.isArray(nrVal.entries)) {
        giState.nrUserGuardsCache = nrVal;
      }

      result = buildFallbackResult(clock, {
        idCard,
        pf,
        recruitmentList: giState.recruitmentCache?.entries || [],
        nrList: giState.nrUserGuardsCache?.entries || [],
        dirItem
      });
    }

    if (reqId !== giState.lookupSeq) return;

    // 3. Always enrich with local portal user account & attendance logs
    result = enrichWithLocalAdminData(result, result.clock || clock);

    giState.lastResult = result;
    renderResult(result);

    if (result.found) {
      const displayName = getFieldValue(result, ['employee name', 'ui_name']);
      const displayRank = getFieldValue(result, ['designation / rank', 'ui_rank']);
      saveRecent({ clock: result.clock, name: displayName, rank: displayRank });

      if (typeof giState.deps.recordMasterlog === 'function') {
        giState.deps.recordMasterlog({
          category: 'attendance_admin',
          module: 'Guard Info',
          action: 'Guard Info Lookup',
          status: 'info',
          target: `CL# ${result.clock}${displayName ? ' — ' + displayName : ''}`,
          details: `Viewed guard details for ${result.clock} (${(result.sources || []).join(', ')})`
        });
      }
    }
  } catch (err) {
    if (reqId !== giState.lookupSeq) return;
    showBanner(
      'error',
      tr('gi.lookupErr', 'Could not load guard information right now. Check connection and try again.')
    );
    renderEmptyState();
  } finally {
    if (reqId === giState.lookupSeq) {
      giState.loading = false;
      if (giState.els.searchBtn) giState.els.searchBtn.disabled = false;
    }
  }
}

export function refreshGuardInfoLanguage() {
  if (!giState.initialized) return;
  if (giState.lastResult) {
    renderResult(giState.lastResult);
  } else {
    renderEmptyState();
  }
}

export function initGuardInfoModule(deps = {}) {
  giState.deps = { ...giState.deps, ...deps };
  giState.els = {
    view: $('tools-guard-info-view'),
    banner: $('gi-banner'),
    bannerText: $('gi-banner-text'),
    gate: $('gi-gate'),
    authContent: $('gi-auth-content'),
    form: $('gi-search-form'),
    input: $('gi-clock-input'),
    clearBtn: $('gi-clear-btn'),
    searchBtn: $('gi-search-btn'),
    suggestions: $('gi-suggestions'),
    recentWrap: $('gi-recent-wrap'),
    recentList: $('gi-recent-list'),
    recentClearBtn: $('gi-recent-clear-btn'),
    resultWrap: $('gi-result-wrap')
  };

  if (!giState.els.view) return;
  giState.initialized = true;
  giState.recent = loadRecent();
  renderRecentStrip();
  renderEmptyState();

  if (giState.els.form) {
    giState.els.form.addEventListener('submit', (e) => {
      e.preventDefault();
      runLookup();
    });
  }

  if (giState.els.input) {
    giState.els.input.addEventListener('input', () => {
      syncClearBtn();
      updateSuggestions();
    });
    giState.els.input.addEventListener('focus', () => {
      if (giState.els.input.value.trim()) updateSuggestions();
    });
    giState.els.input.addEventListener('blur', () => {
      setTimeout(hideSuggestions, 160);
    });
  }

  if (giState.els.clearBtn && giState.els.input) {
    giState.els.clearBtn.addEventListener('click', () => {
      giState.els.input.value = '';
      syncClearBtn();
      hideSuggestions();
      showBanner('', '');
      giState.lastResult = null;
      giState.lastQuery = '';
      renderEmptyState();
      giState.els.input.focus();
    });
  }

  if (giState.els.recentClearBtn) {
    giState.els.recentClearBtn.addEventListener('click', clearRecent);
  }

  window.addEventListener('g4s:open-guard-info', () => {
    const isAdmin = syncGate();
    showBanner('', '');
    if (isAdmin) {
      renderRecentStrip();
      if (!getLocalDirectoryEntries().length && typeof giState.deps.loadDirectory === 'function') {
        giState.deps.loadDirectory().catch(() => {});
      }
      if (!giState.lastResult) {
        renderEmptyState();
      }
    }
  });
}
