/**
 * Developer Deadline Reminders Module (deadlineReminders.js)
 * Features:
 *  - Tracks recurring branch deadlines (Mushak-6.6, PF cycle, wages, backups, contracts)
 *  - Persists to Google Sheet tab "Deadline Reminders" via AttendanceCode.gs
 *  - Instant localStorage cache/fallback so it works even before Apps Script redeploy
 *  - One-tap Complete automatically advances recurring due dates to the next cycle
 *  - Updates live due-count badge on the Developer Controls menu card
 */

const REMINDERS_CACHE_KEY = 'g4s_deadlines_cache_v1';
const DUE_SOON_DAYS = 7;

const QUICK_TEMPLATES = [
  {
    key: 'mushak',
    label: 'Mushak-6.6 (4 Days)',
    title: 'Issue Mushak-6.6 Withholding Certificate',
    category: 'VAT / Tax',
    repeat: 'none',
    priority: 'high',
    offsetDays: 4,
    notes: 'Issue within 4 days after Mushak-6.3 tax invoice date.'
  },
  {
    key: 'pf',
    label: 'Monthly PF Cycle',
    title: 'Review & Close Monthly PF Inclusion Cycle',
    category: 'Provident Fund',
    repeat: 'monthly',
    priority: 'high',
    offsetDays: 7,
    notes: 'Verify pending PF applications and archive monthly batch.'
  },
  {
    key: 'wages',
    label: 'Wages Mail Import',
    title: 'Import Monthly Wages Summary Email',
    category: 'Wages / Payroll',
    repeat: 'monthly',
    priority: 'normal',
    offsetDays: 5,
    notes: 'Forward monthly wage summary email and refresh Active/Inactive split.'
  },
  {
    key: 'backup',
    label: 'Monthly Sheet Backup',
    title: 'Verify Sheet & GitHub Release Backup',
    category: 'Backup',
    repeat: 'monthly',
    priority: 'normal',
    offsetDays: 14,
    notes: 'Check Google Sheet tab health and confirm latest APK/PDF backups.'
  }
];

const dlState = {
  deps: {
    isDeveloperLoggedIn: () => false,
    getApiUrl: () => '',
    callApi: null,
    t: (k) => k,
    recordMasterlog: null
  },
  els: {},
  initialized: false,
  items: [],
  filter: 'all',
  search: '',
  editingId: '',
  pendingDeleteId: '',
  loading: false,
  saving: false,
  busyId: '',
  bannerTimer: null,
  loadedOnce: false,
  lastSheetTabName: 'Deadline Reminders'
};

function tr(key, fallback, vars = null) {
  let text = fallback;
  if (typeof dlState.deps.t === 'function') {
    const res = dlState.deps.t(key);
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

function todayYmd() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysYmd(ymd, days) {
  const parts = String(ymd || todayYmd()).split('-').map(Number);
  const dt = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
  dt.setDate(dt.getDate() + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function advanceRecurringDate(ymd, repeat) {
  const parts = String(ymd || todayYmd()).split('-').map(Number);
  const baseYear = parts[0] || new Date().getFullYear();
  const baseMonth = (parts[1] || 1) - 1;
  const baseDay = parts[2] || 1;

  const dt = new Date(baseYear, baseMonth, 1);
  if (repeat === 'monthly') dt.setMonth(dt.getMonth() + 1);
  else if (repeat === 'quarterly') dt.setMonth(dt.getMonth() + 3);
  else if (repeat === 'yearly') dt.setFullYear(dt.getFullYear() + 1);
  else return ymd;

  const maxDay = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
  dt.setDate(Math.min(baseDay, maxDay));
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function daysUntil(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ''))) return 9999;
  const todayParts = todayYmd().split('-').map(Number);
  const dueParts = ymd.split('-').map(Number);
  const todayUtc = Date.UTC(todayParts[0], todayParts[1] - 1, todayParts[2]);
  const dueUtc = Date.UTC(dueParts[0], dueParts[1] - 1, dueParts[2]);
  return Math.round((dueUtc - todayUtc) / 86400000);
}

function formatDateNice(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ''))) return ymd || '';
  const parts = ymd.split('-').map(Number);
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function classifyItem(item) {
  if (item.status === 'done') return 'done';
  const diff = daysUntil(item.dueDate);
  if (diff < 0) return 'overdue';
  if (diff <= DUE_SOON_DAYS) return 'soon';
  return 'upcoming';
}

function dueBadgeLabel(item) {
  if (item.status === 'done') return tr('dlr.statusDone', 'Done');
  const diff = daysUntil(item.dueDate);
  if (diff < -1) return tr('dlr.overdueDays', '{n} days overdue', { n: Math.abs(diff) });
  if (diff === -1) return tr('dlr.overdueOne', '1 day overdue');
  if (diff === 0) return tr('dlr.dueToday', 'Due today');
  if (diff === 1) return tr('dlr.dueTomorrow', 'Due tomorrow');
  return tr('dlr.dueInDays', 'In {n} days', { n: diff });
}

function loadCache() {
  try {
    const raw = localStorage.getItem(REMINDERS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCache(items) {
  try {
    localStorage.setItem(REMINDERS_CACHE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

function nextLocalId() {
  let maxNum = 0;
  for (const item of dlState.items) {
    const m = String(item.id || '').match(/(\d+)$/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `DL-${String(maxNum + 1).padStart(3, '0')}`;
}

function showBanner(kind, message, autoHideMs = 0) {
  const banner = dlState.els.banner;
  const textEl = dlState.els.bannerText;
  if (!banner || !textEl) return;
  if (dlState.bannerTimer) {
    clearTimeout(dlState.bannerTimer);
    dlState.bannerTimer = null;
  }
  if (!message) {
    banner.classList.add('hidden');
    textEl.textContent = '';
    return;
  }
  banner.className = `dlr-banner dlr-banner-${kind}`;
  textEl.textContent = message;
  banner.classList.remove('hidden');
  if (autoHideMs > 0) {
    dlState.bannerTimer = setTimeout(() => {
      banner.classList.add('hidden');
      dlState.bannerTimer = null;
    }, autoHideMs);
  }
}

function updateMenuBadge() {
  const badge = document.getElementById('tools-deadlines-badge');
  if (!badge) return;
  const urgentCount = dlState.items.filter((it) => {
    const c = classifyItem(it);
    return c === 'overdue' || c === 'soon';
  }).length;
  if (urgentCount > 0) {
    badge.textContent = urgentCount > 99 ? '99+' : String(urgentCount);
    badge.classList.remove('hidden');
  } else {
    badge.textContent = '';
    badge.classList.add('hidden');
  }
}

function syncGate() {
  const devOn = Boolean(dlState.deps.isDeveloperLoggedIn && dlState.deps.isDeveloperLoggedIn());
  if (dlState.els.gate) dlState.els.gate.classList.toggle('hidden', devOn);
  if (dlState.els.workspace) dlState.els.workspace.classList.toggle('hidden', !devOn);
  return devOn;
}

function renderSummary() {
  let overdue = 0;
  let soon = 0;
  let upcoming = 0;
  let done = 0;
  for (const item of dlState.items) {
    const c = classifyItem(item);
    if (c === 'overdue') overdue += 1;
    else if (c === 'soon') soon += 1;
    else if (c === 'done') done += 1;
    else upcoming += 1;
  }
  if (dlState.els.statOverdue) dlState.els.statOverdue.textContent = String(overdue);
  if (dlState.els.statSoon) dlState.els.statSoon.textContent = String(soon);
  if (dlState.els.statUpcoming) dlState.els.statUpcoming.textContent = String(upcoming);
  if (dlState.els.statDone) dlState.els.statDone.textContent = String(done);
  updateMenuBadge();
}

function getFilteredItems() {
  const q = String(dlState.search || '').trim().toLowerCase();
  const filtered = dlState.items.filter((item) => {
    const cls = classifyItem(item);
    if (dlState.filter !== 'all' && cls !== dlState.filter) return false;
    if (q) {
      const hay = `${item.title} ${item.category} ${item.notes} ${item.dueDate}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const priRank = { high: 0, normal: 1, low: 2 };
  filtered.sort((a, b) => {
    const aDone = a.status === 'done' ? 1 : 0;
    const bDone = b.status === 'done' ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;
    if (a.dueDate !== b.dueDate) return String(a.dueDate).localeCompare(String(b.dueDate));
    return (priRank[a.priority] ?? 1) - (priRank[b.priority] ?? 1);
  });
  return filtered;
}

function renderList() {
  const listEl = dlState.els.list;
  if (!listEl) return;
  renderSummary();

  if (dlState.loading && dlState.items.length === 0) {
    listEl.innerHTML = `<div class="dlr-empty">${escapeHtml(tr('dlr.loading', 'Loading reminders...'))}</div>`;
    return;
  }

  const items = getFilteredItems();
  if (!items.length) {
    listEl.innerHTML = `<div class="dlr-empty">${escapeHtml(
      dlState.items.length === 0
        ? tr('dlr.emptyFirst', 'No reminders yet. Add one above or tap a quick template.')
        : tr('dlr.emptyFilter', 'No reminders match your filter.')
    )}</div>`;
    return;
  }

  const repeatLabel = {
    none: tr('dlr.repOnce', 'Once'),
    monthly: tr('dlr.repMonthly', 'Monthly'),
    quarterly: tr('dlr.repQuarterly', 'Quarterly'),
    yearly: tr('dlr.repYearly', 'Yearly')
  };

  listEl.innerHTML = items
    .map((item) => {
      const cls = classifyItem(item);
      const safeId = escapeHtml(item.id);
      const isConfirming = dlState.pendingDeleteId === item.id;
      const doneBtnLabel =
        item.status === 'done'
          ? tr('dlr.reopen', 'Reopen')
          : item.repeat && item.repeat !== 'none'
            ? tr('dlr.completeNext', 'Done → Next')
            : tr('dlr.markDone', 'Done');

      const actions = isConfirming
        ? `
          <button type="button" class="dlr-btn-danger-sm" data-dlr-confirm-del="${safeId}">${escapeHtml(tr('dlr.confirmDelete', 'Confirm'))}</button>
          <button type="button" class="dlr-btn-ghost-sm" data-dlr-cancel-del="${safeId}">${escapeHtml(tr('dlr.cancel', 'Cancel'))}</button>
        `
        : `
          <button type="button" class="dlr-btn-done-sm" data-dlr-toggle="${safeId}">${escapeHtml(doneBtnLabel)}</button>
          <button type="button" class="dlr-btn-ghost-sm" data-dlr-edit="${safeId}">${escapeHtml(tr('dlr.edit', 'Edit'))}</button>
          <button type="button" class="dlr-btn-del-outline-sm" data-dlr-ask-del="${safeId}">${escapeHtml(tr('dlr.delete', 'Delete'))}</button>
        `;

      return `
        <article class="dlr-item is-${cls}">
          <div class="dlr-item-top">
            <div class="dlr-item-title-wrap">
              <h4 class="dlr-item-title">${escapeHtml(item.title)}</h4>
              <div class="dlr-item-date">${escapeHtml(formatDateNice(item.dueDate))}</div>
            </div>
            <span class="dlr-due-tag is-${cls}">${escapeHtml(dueBadgeLabel(item))}</span>
          </div>
          <div class="dlr-meta-row">
            <span class="dlr-meta-tag">${escapeHtml(item.category || 'General')}</span>
            <span class="dlr-meta-tag">${escapeHtml(repeatLabel[item.repeat] || repeatLabel.none)}</span>
            <span class="dlr-meta-tag is-pri-${escapeHtml(item.priority || 'normal')}">${escapeHtml(String(item.priority || 'normal').toUpperCase())}</span>
          </div>
          ${item.notes ? `<p class="dlr-item-notes">${escapeHtml(item.notes)}</p>` : ''}
          <div class="dlr-item-actions">${actions}</div>
        </article>
      `;
    })
    .join('');
}

function fillForm(item = null) {
  dlState.editingId = item ? item.id : '';
  if (dlState.els.titleInput) dlState.els.titleInput.value = item ? item.title : '';
  if (dlState.els.dateInput) dlState.els.dateInput.value = item ? item.dueDate : addDaysYmd(todayYmd(), 4);
  if (dlState.els.categoryInput) dlState.els.categoryInput.value = item ? item.category : 'VAT / Tax';
  if (dlState.els.repeatInput) dlState.els.repeatInput.value = item ? item.repeat : 'none';
  if (dlState.els.priorityInput) dlState.els.priorityInput.value = item ? item.priority : 'normal';
  if (dlState.els.notesInput) dlState.els.notesInput.value = item ? item.notes : '';
  if (dlState.els.saveBtn) {
    dlState.els.saveBtn.textContent = item
      ? tr('dlr.updateBtn', 'Update Reminder')
      : tr('dlr.addBtn', 'Add Reminder');
  }
  if (dlState.els.cancelEditBtn) {
    dlState.els.cancelEditBtn.classList.toggle('hidden', !item);
  }
}

async function callSheetApi(action, payload = {}) {
  const apiUrl = typeof dlState.deps.getApiUrl === 'function' ? dlState.deps.getApiUrl() : '';
  if (!apiUrl || typeof dlState.deps.callApi !== 'function') {
    throw new Error('NO_SCRIPT_URL');
  }
  const resp = await dlState.deps.callApi(apiUrl, { action, ...payload });
  if (!resp || resp.ok === false) {
    const code = resp && resp.code ? resp.code : '';
    const msg = resp && resp.message ? resp.message : 'Sheet request failed.';
    const err = new Error(msg);
    err.code = code;
    throw err;
  }
  return resp;
}

async function syncFromSheet(showToast = false) {
  dlState.loading = true;
  renderList();
  try {
    const res = await callSheetApi('deadlinelist');
    if (Array.isArray(res.items)) {
      dlState.items = res.items;
      saveCache(dlState.items);
    }
    if (res.tabName) dlState.lastSheetTabName = res.tabName;
    dlState.loadedOnce = true;
    if (showToast) {
      showBanner('success', tr('dlr.synced', 'Synced with "{tab}" sheet tab.', { tab: dlState.lastSheetTabName }), 3500);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (err?.code === 'UNKNOWN_ACTION' || /unsupported action/i.test(msg)) {
      showBanner(
        'warn',
        tr('dlr.needRedeploy', 'Using local device storage. Redeploy AttendanceCode.gs to sync with the "Deadline Reminders" Google Sheet tab.')
      );
    } else if (msg && msg !== 'NO_SCRIPT_URL') {
      showBanner('warn', tr('dlr.offlineCache', 'Using saved local reminders ({msg}).', { msg }));
    }
  } finally {
    dlState.loading = false;
    renderList();
  }
}

async function saveItemToStore(item, successMsg) {
  const nowDisplay = new Date().toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

  const isNew = !item.id;
  // Optimistic local save first so UI never lags
  const localItem = {
    ...item,
    id: item.id || nextLocalId(),
    updatedAt: nowDisplay
  };
  const existingIdx = dlState.items.findIndex((it) => it.id === localItem.id);
  if (existingIdx >= 0) dlState.items[existingIdx] = localItem;
  else dlState.items.unshift(localItem);
  saveCache(dlState.items);
  renderList();

  try {
    // Let Google Sheet assign the authoritative unique ID for new reminders
    const sheetPayload = isNew ? { ...item, id: '' } : localItem;
    const res = await callSheetApi('deadlinesave', { item: sheetPayload });
    if (Array.isArray(res.items)) {
      dlState.items = res.items;
      saveCache(dlState.items);
      renderList();
    }
    showBanner('success', successMsg || res.message || tr('dlr.saved', 'Reminder saved to Google Sheet.'), 4000);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (err?.code === 'UNKNOWN_ACTION' || /unsupported action/i.test(msg)) {
      showBanner(
        'warn',
        tr('dlr.savedLocalRedeploy', 'Saved on this device. Redeploy AttendanceCode.gs to sync with the "Deadline Reminders" sheet tab.')
      );
    } else {
      showBanner('warn', tr('dlr.savedLocalOnly', 'Saved on this device (sheet sync unavailable right now).'));
    }
  }
}

async function handleSaveForm() {
  if (dlState.saving) return;
  const title = String(dlState.els.titleInput?.value || '').trim();
  const dueDate = String(dlState.els.dateInput?.value || '').trim();
  if (!title) {
    showBanner('error', tr('dlr.titleRequired', 'Please enter a reminder title.'));
    dlState.els.titleInput?.focus();
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    showBanner('error', tr('dlr.dateRequired', 'Please select a valid due date.'));
    dlState.els.dateInput?.focus();
    return;
  }

  const existing = dlState.editingId
    ? dlState.items.find((it) => it.id === dlState.editingId)
    : null;

  const item = {
    id: dlState.editingId || '',
    title,
    dueDate,
    category: String(dlState.els.categoryInput?.value || 'General'),
    repeat: String(dlState.els.repeatInput?.value || 'none'),
    priority: String(dlState.els.priorityInput?.value || 'normal'),
    status: existing ? existing.status : 'pending',
    notes: String(dlState.els.notesInput?.value || '').trim(),
    completedAt: existing ? existing.completedAt || '' : ''
  };

  dlState.saving = true;
  if (dlState.els.saveBtn) dlState.els.saveBtn.disabled = true;
  try {
    await saveItemToStore(item);
    if (typeof dlState.deps.recordMasterlog === 'function') {
      dlState.deps.recordMasterlog({
        category: 'system',
        module: 'Deadline Reminders',
        action: existing ? 'Updated Reminder' : 'Added Reminder',
        status: 'success',
        target: title,
        details: `Due: ${dueDate}`
      });
    }
    fillForm(null);
  } finally {
    dlState.saving = false;
    if (dlState.els.saveBtn) dlState.els.saveBtn.disabled = false;
  }
}

async function handleToggleComplete(id) {
  if (dlState.busyId) return;
  const item = dlState.items.find((it) => it.id === id);
  if (!item) return;

  dlState.busyId = id;
  try {
    const nowStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    if (item.status === 'done') {
      await saveItemToStore(
        { ...item, status: 'pending', completedAt: '' },
        tr('dlr.reopened', 'Reminder reopened.')
      );
      return;
    }

    if (item.repeat && item.repeat !== 'none') {
      const nextDue = advanceRecurringDate(item.dueDate, item.repeat);
      await saveItemToStore(
        { ...item, dueDate: nextDue, status: 'pending', completedAt: nowStr },
        tr('dlr.advanced', 'Marked done! Next due date moved to {date}.', { date: formatDateNice(nextDue) })
      );
      return;
    }

    await saveItemToStore(
      { ...item, status: 'done', completedAt: nowStr },
      tr('dlr.completed', 'Reminder marked as done.')
    );
  } finally {
    dlState.busyId = '';
  }
}

async function handleDelete(id) {
  const item = dlState.items.find((it) => it.id === id);
  if (!item) return;

  dlState.items = dlState.items.filter((it) => it.id !== id);
  dlState.pendingDeleteId = '';
  if (dlState.editingId === id) {
    fillForm(null);
  }
  saveCache(dlState.items);
  renderList();

  try {
    const res = await callSheetApi('deadlinedelete', { id });
    if (Array.isArray(res.items)) {
      dlState.items = res.items;
      saveCache(dlState.items);
      renderList();
    }
    showBanner('success', res.message || tr('dlr.deleted', 'Reminder deleted.'), 3500);
  } catch {
    showBanner('warn', tr('dlr.deletedLocal', 'Deleted locally (sheet sync unavailable right now).'), 4000);
  }
}

function renderTemplates() {
  const wrap = dlState.els.templates;
  if (!wrap) return;
  wrap.innerHTML = QUICK_TEMPLATES.map(
    (tpl) =>
      `<button type="button" class="dlr-tpl-btn" data-dlr-tpl="${escapeHtml(tpl.key)}">+ ${escapeHtml(tpl.label)}</button>`
  ).join('');
}

function bindEvents() {
  const { saveBtn, cancelEditBtn, syncBtn, searchInput, filterWrap, templates, list } = dlState.els;

  if (saveBtn) {
    saveBtn.addEventListener('click', () => {
      void handleSaveForm();
    });
  }

  if (cancelEditBtn) {
    cancelEditBtn.addEventListener('click', () => fillForm(null));
  }

  if (syncBtn) {
    syncBtn.addEventListener('click', () => {
      void syncFromSheet(true);
    });
  }

  if (searchInput) {
    searchInput.addEventListener('input', () => {
      dlState.search = searchInput.value;
      renderList();
    });
  }

  if (filterWrap) {
    filterWrap.addEventListener('click', (e) => {
      const btn = e.target instanceof Element ? e.target.closest('[data-dlr-filter]') : null;
      if (!btn) return;
      dlState.filter = btn.getAttribute('data-dlr-filter') || 'all';
      filterWrap.querySelectorAll('[data-dlr-filter]').forEach((el) => {
        el.classList.toggle('is-active', el === btn);
      });
      renderList();
    });
  }

  if (templates) {
    templates.addEventListener('click', (e) => {
      const btn = e.target instanceof Element ? e.target.closest('[data-dlr-tpl]') : null;
      if (!btn) return;
      const key = btn.getAttribute('data-dlr-tpl');
      const tpl = QUICK_TEMPLATES.find((t) => t.key === key);
      if (!tpl) return;
      fillForm({
        id: '',
        title: tpl.title,
        dueDate: addDaysYmd(todayYmd(), tpl.offsetDays),
        category: tpl.category,
        repeat: tpl.repeat,
        priority: tpl.priority,
        status: 'pending',
        notes: tpl.notes
      });
      dlState.els.titleInput?.focus();
    });
  }

  if (list) {
    list.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;

      const toggleBtn = target.closest('[data-dlr-toggle]');
      if (toggleBtn) {
        void handleToggleComplete(toggleBtn.getAttribute('data-dlr-toggle') || '');
        return;
      }

      const editBtn = target.closest('[data-dlr-edit]');
      if (editBtn) {
        const id = editBtn.getAttribute('data-dlr-edit') || '';
        const item = dlState.items.find((it) => it.id === id);
        if (item) {
          fillForm(item);
          dlState.els.titleInput?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }

      const askDelBtn = target.closest('[data-dlr-ask-del]');
      if (askDelBtn) {
        dlState.pendingDeleteId = askDelBtn.getAttribute('data-dlr-ask-del') || '';
        renderList();
        return;
      }

      const cancelDelBtn = target.closest('[data-dlr-cancel-del]');
      if (cancelDelBtn) {
        dlState.pendingDeleteId = '';
        renderList();
        return;
      }

      const confirmDelBtn = target.closest('[data-dlr-confirm-del]');
      if (confirmDelBtn) {
        void handleDelete(confirmDelBtn.getAttribute('data-dlr-confirm-del') || '');
      }
    });
  }

  window.addEventListener('g4s:open-deadlines', () => {
    const devOn = syncGate();
    if (!devOn) return;
    renderTemplates();
    if (!dlState.loadedOnce) {
      void syncFromSheet(false);
    } else {
      renderList();
    }
  });
}

export function initDeadlineRemindersModule(deps = {}) {
  dlState.deps = { ...dlState.deps, ...deps };
  dlState.items = loadCache();
  dlState.els = {
    view: document.getElementById('tools-deadlines-view'),
    gate: document.getElementById('dlr-gate'),
    workspace: document.getElementById('dlr-workspace'),
    banner: document.getElementById('dlr-banner'),
    bannerText: document.getElementById('dlr-banner-text'),
    statOverdue: document.getElementById('dlr-stat-overdue'),
    statSoon: document.getElementById('dlr-stat-soon'),
    statUpcoming: document.getElementById('dlr-stat-upcoming'),
    statDone: document.getElementById('dlr-stat-done'),
    templates: document.getElementById('dlr-templates'),
    titleInput: document.getElementById('dlr-title-input'),
    dateInput: document.getElementById('dlr-date-input'),
    categoryInput: document.getElementById('dlr-category-input'),
    repeatInput: document.getElementById('dlr-repeat-input'),
    priorityInput: document.getElementById('dlr-priority-input'),
    notesInput: document.getElementById('dlr-notes-input'),
    saveBtn: document.getElementById('dlr-save-btn'),
    cancelEditBtn: document.getElementById('dlr-cancel-edit-btn'),
    syncBtn: document.getElementById('dlr-sync-btn'),
    searchInput: document.getElementById('dlr-search-input'),
    filterWrap: document.getElementById('dlr-filter-wrap'),
    list: document.getElementById('dlr-list')
  };

  if (!dlState.initialized && dlState.els.view) {
    dlState.initialized = true;
    renderTemplates();
    fillForm(null);
    bindEvents();
  }

  updateMenuBadge();
}

export function refreshDeadlineRemindersLanguage() {
  renderTemplates();
  renderList();
}
