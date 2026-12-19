/**
 * Nominal Roll Excel Builder Module (nominalRoll.js)
 * Lets any user create, permanently save to Google Sheet by Client Name,
 * reload/edit/delete saved client rolls, preview, download, and share a
 * left-aligned Excel (.xlsx) Nominal Roll with Client Name, Client Address,
 * Update Date, top-right G4S logo, and Sl / Clock / Name / Rank / Remarks.
 */

const NR_DRAFT_KEY = 'g4s_nominal_roll_draft_v1';
const EXCELJS_CDN_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const NR_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const nrState = {
  clientName: '',
  clientAddress: '',
  updateDate: '',
  rows: [],
  savedClients: [],
  selectedSheetName: '',
  loadingSaved: false,
  clearArmed: false,
  clearTimer: null,
  deleteArmed: false,
  deleteTimer: null,
  busy: false,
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

function parseDateToIso(raw) {
  const s = String(raw || '').trim();
  if (!s) return todayIsoDate();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[-/\s]([A-Za-z]{3,})[-/\s](\d{4})$/);
  if (dmy) {
    const day = String(dmy[1]).padStart(2, '0');
    const monShort = dmy[2].slice(0, 3).toLowerCase();
    const mIdx = NR_MONTHS.findIndex((m) => m.toLowerCase() === monShort);
    if (mIdx >= 0) {
      return `${dmy[3]}-${String(mIdx + 1).padStart(2, '0')}-${day}`;
    }
  }
  const numDmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (numDmy) {
    return `${numDmy[3]}-${String(numDmy[2]).padStart(2, '0')}-${String(numDmy[1]).padStart(2, '0')}`;
  }
  return todayIsoDate();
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
        updateDate: nrState.updateDate,
        rows: nrState.rows
      })
    );
  } catch (_) {
    // Ignore storage quota errors
  }
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(NR_DRAFT_KEY);
    if (!raw) {
      nrState.updateDate = todayIsoDate();
      return;
    }
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      nrState.clientName = String(parsed.clientName || '');
      nrState.clientAddress = String(parsed.clientAddress || '');
      nrState.updateDate = parseDateToIso(parsed.updateDate || todayIsoDate());
      nrState.rows = Array.isArray(parsed.rows)
        ? parsed.rows.map((r) => ({
            clock: String(r?.clock || '').trim(),
            name: String(r?.name || '').trim(),
            rank: String(r?.rank || '').trim(),
            remarks: String(r?.remarks || '')
          }))
        : [];
    }
  } catch (_) {
    nrState.updateDate = todayIsoDate();
  }
}

function getMasterEntries() {
  const appState = nrState.deps.appState;
  if (!appState || !Array.isArray(appState.directory)) return [];
  return appState.directory;
}

function updateMasterStatus() {
  const el = nrState.els.masterStatus;
  if (!el) return;
  const count = getMasterEntries().length;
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
  const entries = getMasterEntries();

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
    const rankLow = String(item.rank || '').toLowerCase();
    if (clkLow.includes(q) || nameLow.includes(q) || rankLow.includes(q)) {
      matches.push(item);
    }
  }

  box.innerHTML = '';
  if (matches.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'nr-suggest-empty';
    empty.textContent = tr('nr.noMatch', 'No matching Master Clock found.');
    box.appendChild(empty);
    box.classList.remove('hidden');
    return;
  }

  matches.forEach((item) => {
    const clk = String(item.clock || '').trim();
    const name = String(item.name || '').trim();
    const rank = String(item.rank || '').trim();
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
    meta.textContent = isAdded ? tr('nr.alreadyAdded', 'Added') : rank || '—';

    btn.appendChild(main);
    btn.appendChild(meta);

    btn.addEventListener('click', () => {
      if (isAdded) {
        showBanner('info', tr('nr.dupWarn', 'Clock {clock} is already in the list.', { clock: clk }));
        return;
      }
      nrState.rows.push({
        clock: clk,
        name: name,
        rank: rank,
        remarks: ''
      });
      if (nrState.els.clockSearch) {
        nrState.els.clockSearch.value = '';
      }
      hideSuggestions();
      saveDraft();
      renderRows();
      renderPreviewHeader();
      showBanner('success', tr('nr.addedGuard', 'Added {clock} — {name}', { clock: clk, name: name || rank || '' }));
    });

    box.appendChild(btn);
  });

  box.classList.remove('hidden');
}

function addManualRow() {
  nrState.rows.push({ clock: '', name: '', rank: '', remarks: '' });
  saveDraft();
  renderRows();
  renderPreviewHeader();
  showBanner('', '');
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

function syncSavedControls() {
  const select = nrState.els.savedSelect;
  const loadBtn = nrState.els.loadSavedBtn;
  const delBtn = nrState.els.deleteSavedBtn;
  const refreshBtn = nrState.els.refreshSavedBtn;

  if (select) {
    const current = nrState.selectedSheetName || select.value || '';
    select.innerHTML = '';

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = nrState.loadingSaved
      ? tr('nr.savedLoading', 'Loading saved clients...')
      : nrState.savedClients.length === 0
        ? tr('nr.savedNone', 'No saved clients yet')
        : tr('nr.savedSelectPh', 'Select a saved client...');
    select.appendChild(placeholder);

    nrState.savedClients.forEach((item) => {
      const opt = document.createElement('option');
      opt.value = item.sheetName;
      opt.textContent = item.updateDate ? `${item.clientName} (${item.updateDate})` : item.clientName;
      select.appendChild(opt);
    });

    const stillExists = nrState.savedClients.some((c) => c.sheetName === current);
    nrState.selectedSheetName = stillExists ? current : '';
    select.value = nrState.selectedSheetName;
    select.disabled = nrState.busy || nrState.loadingSaved || nrState.savedClients.length === 0;
  }

  const hasSelected = Boolean(nrState.selectedSheetName);
  if (loadBtn) loadBtn.disabled = nrState.busy || nrState.loadingSaved || !hasSelected;
  if (delBtn) delBtn.disabled = nrState.busy || nrState.loadingSaved || !hasSelected;
  if (refreshBtn) refreshBtn.disabled = nrState.busy || nrState.loadingSaved;
}

function renderPreviewHeader() {
  const clientName = nrState.clientName.trim() || '—';
  const clientAddress = nrState.clientAddress.trim() || '—';
  const updateDate = formatDisplayDate(nrState.updateDate) || '—';
  if (nrState.els.previewClient) nrState.els.previewClient.textContent = clientName;
  if (nrState.els.previewAddress) nrState.els.previewAddress.textContent = clientAddress;
  if (nrState.els.previewDate) nrState.els.previewDate.textContent = updateDate;

  const hasRows = nrState.rows.length > 0;
  const hasClient = nrState.clientName.trim().length > 0;
  if (nrState.els.saveSheetBtn) nrState.els.saveSheetBtn.disabled = !hasRows || !hasClient || nrState.busy;
  if (nrState.els.downloadBtn) nrState.els.downloadBtn.disabled = !hasRows || nrState.busy;
  if (nrState.els.shareBtn) nrState.els.shareBtn.disabled = !hasRows || nrState.busy;
  if (nrState.els.clearBtn) nrState.els.clearBtn.disabled = !hasRows || nrState.busy;

  syncSavedControls();
}

function renderRows() {
  const tbody = nrState.els.tableBody;
  const emptyNote = nrState.els.emptyNote;
  const tableWrap = nrState.els.tableWrap;
  if (!tbody) return;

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

    const tdSl = document.createElement('td');
    tdSl.className = 'nr-col-sl';
    tdSl.textContent = String(idx + 1);
    trEl.appendChild(tdSl);

    const makeInputCell = (cls, key, placeholder, mono) => {
      const td = document.createElement('td');
      td.className = cls;
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'nr-cell-input' + (mono ? ' mono-input' : '');
      inp.value = row[key] || '';
      inp.placeholder = placeholder;
      inp.addEventListener('input', () => {
        nrState.rows[idx][key] = inp.value;
        saveDraft();
      });
      td.appendChild(inp);
      return td;
    };

    trEl.appendChild(makeInputCell('nr-col-clock', 'clock', 'Clock', true));
    trEl.appendChild(makeInputCell('nr-col-name', 'name', 'Name', false));
    trEl.appendChild(makeInputCell('nr-col-rank', 'rank', 'Rank', false));
    trEl.appendChild(makeInputCell('nr-col-remarks', 'remarks', tr('nr.remarksPh', 'Remarks'), false));

    const tdAct = document.createElement('td');
    tdAct.className = 'nr-col-act';
    const actWrap = document.createElement('div');
    actWrap.className = 'nr-row-actions';

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'nr-row-btn';
    upBtn.disabled = idx === 0;
    upBtn.title = tr('nr.moveUp', 'Move up');
    upBtn.setAttribute('aria-label', tr('nr.moveUp', 'Move up'));
    upBtn.innerHTML =
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>';
    upBtn.addEventListener('click', () => moveRow(idx, -1));

    const dnBtn = document.createElement('button');
    dnBtn.type = 'button';
    dnBtn.className = 'nr-row-btn';
    dnBtn.disabled = idx === nrState.rows.length - 1;
    dnBtn.title = tr('nr.moveDown', 'Move down');
    dnBtn.setAttribute('aria-label', tr('nr.moveDown', 'Move down'));
    dnBtn.innerHTML =
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
    dnBtn.addEventListener('click', () => moveRow(idx, 1));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'nr-row-btn is-danger';
    delBtn.title = tr('nr.remove', 'Remove');
    delBtn.setAttribute('aria-label', tr('nr.remove', 'Remove'));
    delBtn.innerHTML =
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
    delBtn.addEventListener('click', () => deleteRow(idx));

    actWrap.appendChild(upBtn);
    actWrap.appendChild(dnBtn);
    actWrap.appendChild(delBtn);
    tdAct.appendChild(actWrap);
    trEl.appendChild(tdAct);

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
      showBanner('error', tr('nr.sheetNoUrl', 'Connect your Google Apps Script URL first.'));
    }
    return;
  }

  nrState.loadingSaved = true;
  syncSavedControls();
  try {
    const res = await backend.callApi(backend.url, { action: 'nominalrolllist' });
    if (res && res.ok && Array.isArray(res.clients)) {
      nrState.savedClients = res.clients;
      if (!silent) {
        showBanner(
          'info',
          tr('nr.savedRefreshed', 'Loaded {count} saved client(s) from Google Sheet.', {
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
    syncSavedControls();
  }
}

async function handleLoadSavedClient() {
  const sheetName = nrState.selectedSheetName || (nrState.els.savedSelect ? nrState.els.savedSelect.value : '');
  if (!sheetName) return;

  const backend = getBackendConfig();
  if (!backend) {
    showBanner('error', tr('nr.sheetNoUrl', 'Connect your Google Apps Script URL first.'));
    return;
  }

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
    nrState.clientName = String(rec.clientName || '');
    nrState.clientAddress = String(rec.clientAddress || '');
    nrState.updateDate = parseDateToIso(rec.updateDate || todayIsoDate());
    nrState.rows = Array.isArray(rec.rows)
      ? rec.rows.map((r) => ({
          clock: String(r?.clock || '').trim(),
          name: String(r?.name || '').trim(),
          rank: String(r?.rank || '').trim(),
          remarks: String(r?.remarks || '')
        }))
      : [];

    if (nrState.els.clientName) nrState.els.clientName.value = nrState.clientName;
    if (nrState.els.clientAddress) nrState.els.clientAddress.value = nrState.clientAddress;
    if (nrState.els.updateDate) nrState.els.updateDate.value = nrState.updateDate;

    saveDraft();
    renderRows();
    showBanner('success', tr('nr.loadedClientOk', 'Loaded Nominal Roll for {client}.', { client: nrState.clientName }));
  } catch (err) {
    showBanner('error', (err && err.message) || tr('nr.loadClientErr', 'Failed to load saved client Nominal Roll.'));
  } finally {
    setBusy(false);
  }
}

async function handleSaveToSheet() {
  const clientName = nrState.clientName.trim();
  if (!clientName) {
    showBanner('error', tr('nr.clientRequired', 'Enter a Client Name before saving to Google Sheet.'));
    if (nrState.els.clientName) nrState.els.clientName.focus();
    return;
  }
  if (nrState.rows.length === 0) {
    showBanner('error', tr('nr.emptySaveErr', 'Add at least one guard before saving to Google Sheet.'));
    return;
  }

  const backend = getBackendConfig();
  if (!backend) {
    showBanner('error', tr('nr.sheetNoUrl', 'Connect your Google Apps Script URL first.'));
    return;
  }

  setBusy(true);
  showBanner('info', tr('nr.savingSheet', 'Saving Nominal Roll to Google Sheet...'));
  try {
    const res = await backend.callApi(backend.url, {
      action: 'nominalrollsave',
      clientName,
      clientAddress: nrState.clientAddress.trim(),
      updateDate: nrState.updateDate || todayIsoDate(),
      rows: nrState.rows
    });
    if (!res || !res.ok) {
      showBanner('error', (res && res.message) || tr('nr.saveSheetErr', 'Could not save Nominal Roll to Google Sheet.'));
      return;
    }

    nrState.selectedSheetName = res.sheetName || '';
    await loadSavedClients(true);
    if (res.sheetName) {
      nrState.selectedSheetName = res.sheetName;
      syncSavedControls();
    }

    showBanner(
      'success',
      res.message || tr('nr.savedSheetOk', 'Saved Nominal Roll to Google Sheet: {client}', { client: clientName })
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
    showBanner('error', (err && err.message) || tr('nr.saveSheetErr', 'Could not save Nominal Roll to Google Sheet.'));
  } finally {
    setBusy(false);
  }
}

function resetDeleteArm() {
  nrState.deleteArmed = false;
  if (nrState.deleteTimer) clearTimeout(nrState.deleteTimer);
  if (nrState.els.deleteSavedBtn) nrState.els.deleteSavedBtn.classList.remove('is-armed');
  if (nrState.els.deleteSavedLabel) {
    nrState.els.deleteSavedLabel.textContent = tr('nr.deleteSaved', 'Delete');
  }
}

async function handleDeleteSavedClient() {
  const sheetName = nrState.selectedSheetName || (nrState.els.savedSelect ? nrState.els.savedSelect.value : '');
  if (!sheetName) return;

  if (!nrState.deleteArmed) {
    nrState.deleteArmed = true;
    if (nrState.els.deleteSavedBtn) nrState.els.deleteSavedBtn.classList.add('is-armed');
    if (nrState.els.deleteSavedLabel) {
      nrState.els.deleteSavedLabel.textContent = tr('nr.deleteConfirm', 'Confirm');
    }
    if (nrState.deleteTimer) clearTimeout(nrState.deleteTimer);
    nrState.deleteTimer = setTimeout(resetDeleteArm, 3500);
    return;
  }

  resetDeleteArm();
  const backend = getBackendConfig();
  if (!backend) {
    showBanner('error', tr('nr.sheetNoUrl', 'Connect your Google Apps Script URL first.'));
    return;
  }

  setBusy(true);
  showBanner('info', tr('nr.deletingSheet', 'Deleting saved Nominal Roll...'));
  try {
    const res = await backend.callApi(backend.url, {
      action: 'nominalrolldelete',
      sheetName
    });
    if (!res || !res.ok) {
      showBanner('error', (res && res.message) || tr('nr.deleteSheetErr', 'Could not delete saved Nominal Roll.'));
      return;
    }

    nrState.selectedSheetName = '';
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
    showBanner('error', (err && err.message) || tr('nr.deleteSheetErr', 'Could not delete saved Nominal Roll.'));
  } finally {
    setBusy(false);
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

async function buildExcelWithExcelJs() {
  const ExcelJS = await loadExcelJs();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'G4S Cumilla Portal';
  wb.created = new Date();

  const ws = wb.addWorksheet('Nominal Roll', {
    views: [{ state: 'frozen', ySplit: 5 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.35, right: 0.35, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 }
    }
  });

  // Strictly 5 columns (A:E): Sl, Clock, Name, Rank, Remarks
  ws.columns = [
    { key: 'sl', width: 7 },
    { key: 'clock', width: 15 },
    { key: 'name', width: 32 },
    { key: 'rank', width: 22 },
    { key: 'remarks', width: 24 }
  ];

  const clientName = nrState.clientName.trim() || '—';
  const clientAddress = nrState.clientAddress.trim() || '—';
  const updateDate = formatDisplayDate(nrState.updateDate) || '—';

  const thinBorder = {
    top: { style: 'thin', color: { argb: 'FF94A3B8' } },
    left: { style: 'thin', color: { argb: 'FF94A3B8' } },
    bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
    right: { style: 'thin', color: { argb: 'FF94A3B8' } }
  };

  // Header block rows 1-3 (left-aligned client info in A:D, top-right G4S logo in E1:E3)
  ws.mergeCells('A1:D1');
  ws.mergeCells('A2:D2');
  ws.mergeCells('A3:D3');
  ws.mergeCells('E1:E3');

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

  const logoCell = ws.getCell('E1');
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
        tl: { col: 4.18, row: 0.22 },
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

  // Row 4: Title banner (left-aligned)
  ws.mergeCells('A4:E4');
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

  // Row 5: Table column headers (ALL left-aligned)
  const headers = ['Sl', 'Clock', 'Name', 'Rank', 'Remarks'];
  const headerRow = ws.getRow(5);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    cell.alignment = { horizontal: 'left', vertical: 'middle' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      right: { style: 'thin', color: { argb: 'FF334155' } }
    };
  });
  headerRow.height = 24;

  // Data rows (ALL left-aligned, NO Total Personnel row)
  nrState.rows.forEach((r, idx) => {
    const row = ws.getRow(6 + idx);
    const fillHex = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
    const values = [
      idx + 1,
      String(r.clock || '').trim(),
      String(r.name || '').trim(),
      String(r.rank || '').trim(),
      String(r.remarks || '').trim()
    ];
    values.forEach((val, c) => {
      const cell = row.getCell(c + 1);
      cell.value = val;
      if (c === 1) cell.numFmt = '@';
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

  ws.autoFilter = 'A5:E5';

  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], { type: XLSX_MIME });
}

function buildExcelFallbackWithSheetJs() {
  const XLSX = window.XLSX;
  if (!XLSX || !XLSX.utils) {
    throw new Error(tr('nr.libMissing', 'Excel export library is not loaded yet. Please retry in a moment.'));
  }

  const clientName = nrState.clientName.trim() || '—';
  const clientAddress = nrState.clientAddress.trim() || '—';
  const updateDate = formatDisplayDate(nrState.updateDate) || '—';

  const aoa = [
    [`Client Name: ${clientName}`, '', '', '', 'G4S'],
    [`Client Address: ${clientAddress}`, '', '', '', ''],
    [`Update Date: ${updateDate}`, '', '', '', ''],
    ['NOMINAL ROLL', '', '', '', ''],
    ['Sl', 'Clock', 'Name', 'Rank', 'Remarks']
  ];

  nrState.rows.forEach((r, idx) => {
    aoa.push([
      idx + 1,
      String(r.clock || '').trim(),
      String(r.name || '').trim(),
      String(r.rank || '').trim(),
      String(r.remarks || '').trim()
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 3 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 3 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 3 } },
    { s: { r: 0, c: 4 }, e: { r: 2, c: 4 } },
    { s: { r: 3, c: 0 }, e: { r: 3, c: 4 } }
  ];
  ws['!cols'] = [{ wch: 7 }, { wch: 15 }, { wch: 32 }, { wch: 22 }, { wch: 24 }];
  ws['!rows'] = [{ hpt: 20 }, { hpt: 22 }, { hpt: 20 }, { hpt: 24 }, { hpt: 24 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Nominal Roll');
  const wbOut = XLSX.write(wb, { bookType: 'xlsx', type: 'array', cellStyles: true });
  return new Blob([wbOut], { type: XLSX_MIME });
}

function getExportFileName() {
  const clientSlug = safeFileSlug(nrState.clientName || 'Client');
  const dateSlug = safeFileSlug(nrState.updateDate || todayIsoDate());
  return `Nominal_Roll_${clientSlug}_${dateSlug}.xlsx`;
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

function downloadBlob(blob, fileName) {
  if (window.AndroidBlobBridge && typeof window.AndroidBlobBridge.saveBase64File === 'function') {
    const reader = new FileReader();
    reader.onloadend = () => {
      try {
        window.AndroidBlobBridge.saveBase64File(String(reader.result || ''), fileName, XLSX_MIME);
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

function setBusy(busy) {
  nrState.busy = Boolean(busy);
  renderPreviewHeader();
}

async function handleExportExcel(mode) {
  if (nrState.rows.length === 0) {
    showBanner('error', tr('nr.emptyErr', 'Add at least one guard before creating the Excel file.'));
    return;
  }
  setBusy(true);
  showBanner('info', tr('nr.generating', 'Generating Nominal Roll Excel...'));

  try {
    const blob = await generateExcelBlob();
    const fileName = getExportFileName();

    if (mode === 'share' && typeof navigator.share === 'function') {
      const file = new File([blob], fileName, { type: XLSX_MIME });
      const canShare = typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : true;
      if (canShare) {
        try {
          await navigator.share({
            files: [file],
            title: 'Nominal Roll',
            text: `Nominal Roll — ${nrState.clientName.trim() || 'G4S'}`
          });
          showBanner('success', tr('nr.sharedOk', 'Shared Excel: {file}', { file: fileName }));
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') {
            showBanner('', '');
            return;
          }
        }
      }
    }

    downloadBlob(blob, fileName);
    showBanner('success', tr('nr.downloadedOk', 'Downloaded Excel: {file}', { file: fileName }));
    if (typeof nrState.deps.recordMasterlog === 'function') {
      nrState.deps.recordMasterlog({
        category: 'nominal_roll',
        module: 'Nominal Roll',
        action: mode === 'share' ? 'Share Nominal Roll Excel' : 'Download Nominal Roll Excel',
        status: 'success',
        target: nrState.clientName.trim() || fileName,
        details: `Exported Nominal Roll (${nrState.rows.length} rows) as ${fileName}.`
      });
    }
  } catch (err) {
    showBanner('error', (err && err.message) || tr('nr.exportErr', 'Failed to generate Excel file.'));
  } finally {
    setBusy(false);
  }
}

function handleClearClick() {
  if (nrState.rows.length === 0) return;
  const btn = nrState.els.clearBtn;
  const label = nrState.els.clearBtnLabel;
  if (!nrState.clearArmed) {
    nrState.clearArmed = true;
    if (btn) btn.classList.add('is-armed');
    if (label) label.textContent = tr('nr.clearConfirm', 'Tap Again to Clear');
    if (nrState.clearTimer) clearTimeout(nrState.clearTimer);
    nrState.clearTimer = setTimeout(() => {
      nrState.clearArmed = false;
      if (btn) btn.classList.remove('is-armed');
      if (label) label.textContent = tr('nr.clearBtn', 'Clear List');
    }, 3500);
    return;
  }
  nrState.clearArmed = false;
  if (nrState.clearTimer) clearTimeout(nrState.clearTimer);
  if (btn) btn.classList.remove('is-armed');
  if (label) label.textContent = tr('nr.clearBtn', 'Clear List');
  nrState.rows = [];
  saveDraft();
  renderRows();
  showBanner('info', tr('nr.clearedInfo', 'Nominal Roll list cleared.'));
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
}

export function refreshNominalRollLanguage() {
  if (!nrState.els.root) return;
  updateMasterStatus();
  renderRows();
  if (nrState.els.clearBtnLabel && !nrState.clearArmed) {
    nrState.els.clearBtnLabel.textContent = tr('nr.clearBtn', 'Clear List');
  }
  if (nrState.els.deleteSavedLabel && !nrState.deleteArmed) {
    nrState.els.deleteSavedLabel.textContent = tr('nr.deleteSaved', 'Delete');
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
    savedSelect: $('nr-saved-select'),
    loadSavedBtn: $('nr-load-saved-btn'),
    refreshSavedBtn: $('nr-refresh-saved-btn'),
    deleteSavedBtn: $('nr-delete-saved-btn'),
    deleteSavedLabel: $('nr-delete-saved-label'),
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
    tableWrap: $('nr-table-wrap'),
    tableBody: $('nr-table-body'),
    emptyNote: $('nr-empty-note'),
    saveSheetBtn: $('nr-save-sheet-btn'),
    downloadBtn: $('nr-download-excel-btn'),
    shareBtn: $('nr-share-excel-btn'),
    clearBtn: $('nr-clear-btn'),
    clearBtnLabel: $('nr-clear-btn-label')
  };

  loadDraft();

  if (nrState.els.savedSelect) {
    nrState.els.savedSelect.addEventListener('change', () => {
      nrState.selectedSheetName = nrState.els.savedSelect.value;
      resetDeleteArm();
      syncSavedControls();
    });
  }
  if (nrState.els.loadSavedBtn) {
    nrState.els.loadSavedBtn.addEventListener('click', () => void handleLoadSavedClient());
  }
  if (nrState.els.refreshSavedBtn) {
    nrState.els.refreshSavedBtn.addEventListener('click', () => void loadSavedClients(false));
  }
  if (nrState.els.deleteSavedBtn) {
    nrState.els.deleteSavedBtn.addEventListener('click', () => void handleDeleteSavedClient());
  }

  if (nrState.els.clientName) {
    nrState.els.clientName.value = nrState.clientName;
    nrState.els.clientName.addEventListener('input', () => {
      nrState.clientName = nrState.els.clientName.value;
      saveDraft();
      renderPreviewHeader();
    });
  }

  if (nrState.els.clientAddress) {
    nrState.els.clientAddress.value = nrState.clientAddress;
    nrState.els.clientAddress.addEventListener('input', () => {
      nrState.clientAddress = nrState.els.clientAddress.value;
      saveDraft();
      renderPreviewHeader();
    });
  }

  if (nrState.els.updateDate) {
    nrState.els.updateDate.value = nrState.updateDate || todayIsoDate();
    nrState.els.updateDate.addEventListener('change', () => {
      nrState.updateDate = nrState.els.updateDate.value;
      saveDraft();
      renderPreviewHeader();
    });
    nrState.els.updateDate.addEventListener('input', () => {
      nrState.updateDate = nrState.els.updateDate.value;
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
    nrState.els.addManualBtn.addEventListener('click', addManualRow);
  }
  if (nrState.els.saveSheetBtn) {
    nrState.els.saveSheetBtn.addEventListener('click', () => void handleSaveToSheet());
  }
  if (nrState.els.downloadBtn) {
    nrState.els.downloadBtn.addEventListener('click', () => void handleExportExcel('download'));
  }
  if (nrState.els.shareBtn) {
    nrState.els.shareBtn.addEventListener('click', () => void handleExportExcel('share'));
  }
  if (nrState.els.clearBtn) {
    nrState.els.clearBtn.addEventListener('click', handleClearClick);
  }

  window.addEventListener('g4s:open-nominal-roll', () => {
    showBanner('', '');
    resetDeleteArm();
    void ensureMasterClocksLoaded();
    void loadSavedClients(true);
    renderRows();
    renderPreviewHeader();
  });

  renderRows();
  renderPreviewHeader();
  updateMasterStatus();
}
