/**
 * PF List Tab HR Export Module (pfExport.js)
 * Reads the merged "List" tab from AttendanceCode.gs and exports HR-ready
 * Excel (.xlsx), CSV (.csv), and PDF (.pdf) reports right from Android or Desktop.
 */

const PF_EXPORT_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbwBMnDoMwWe6hfbB-pCsxMgfk-TZDI1yXfxovpT9VSoF4gteW5HxNx0j_T30m7pxtisKA/exec';
const PF_EXPORT_CACHE_KEY = 'g4s_pf_list_export_cache_v1';

const state = {
  data: null,
  manager: null,
  managerLoading: false,
  managerBusy: false,
  expandedBatches: {},
  confirmingBatch: '',
  holdSelections: {},
  loading: false,
  exporting: false,
  selectedFormat: 'excel',
  deps: {
    isAdminLoggedIn: () => false,
    t: (key) => key,
    getLang: () => 'en'
  },
  els: {}
};

function $(id) {
  return document.getElementById(id);
}

function tr(key, fallback) {
  const fn = state.deps && state.deps.t;
  if (typeof fn === 'function') {
    const val = fn(key);
    if (val && val !== key) return val;
  }
  return fallback;
}

function defaultMonthLabel() {
  try {
    return new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  } catch (_) {
    return 'Monthly Report';
  }
}

function safeFileSlug(text) {
  return String(text || 'report')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'report';
}

function formatShortDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function showBanner(kind, message) {
  const banner = state.els.banner;
  const textEl = state.els.bannerText;
  if (!banner || !textEl) return;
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
}

function saveCache(payload) {
  try {
    localStorage.setItem(PF_EXPORT_CACHE_KEY, JSON.stringify({
      savedAt: Date.now(),
      payload
    }));
  } catch (_) {}
}

function loadCache() {
  try {
    const raw = localStorage.getItem(PF_EXPORT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.payload && parsed.payload.ok) {
      return parsed.payload;
    }
  } catch (_) {}
  return null;
}

function syncGateState() {
  const isAdmin = Boolean(state.deps.isAdminLoggedIn && state.deps.isAdminLoggedIn());
  if (state.els.gate) state.els.gate.classList.toggle('hidden', isAdmin);
  if (state.els.authContent) state.els.authContent.classList.toggle('hidden', !isAdmin);
  return isAdmin;
}

function colIndexToLetter(idx0) {
  let n = idx0 + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out || 'A';
}

function getVisibleRows() {
  const data = state.data;
  if (!data || !Array.isArray(data.rows)) return [];
  const includeEmpty = Boolean(state.els.includeEmpty && state.els.includeEmpty.checked);
  return data.rows.filter((r) => {
    if (!Array.isArray(r)) return false;
    const hasAnyCell = r.some((v) => String(v === null || v === undefined ? '' : v).trim() !== '');
    if (!hasAnyCell) return false;
    if (includeEmpty) return true;
    return String((r && r[1]) || '').trim() !== '';
  });
}

function getSanitizedExportData() {
  const data = state.data;
  if (!data) return { headers: [], rows: [] };
  const rawHeaders = Array.isArray(data.headers) ? data.headers : [];
  const rawRows = getVisibleRows();
  if (rawHeaders.length === 0) return { headers: [], rows: [] };

  const activeColIndices = [];
  for (let c = 0; c < rawHeaders.length; c++) {
    const hText = String(rawHeaders[c] || '').trim();
    const isPlaceholder = hText === '' || /^Column\s*\d+$/i.test(hText);
    const hasAnyVal = rawRows.some((r) => String((r && r[c]) ?? '').trim() !== '');
    if (c < 2) {
      if (rawRows.length === 0 || hasAnyVal || hText !== '') {
        activeColIndices.push(c);
      }
    } else if (!isPlaceholder && (rawRows.length === 0 || hasAnyVal)) {
      activeColIndices.push(c);
    }
  }

  const headers = activeColIndices.map((c) => {
    const h = String(rawHeaders[c] || '').trim();
    return h || (c === 0 ? 'SL' : 'Clock Number');
  });
  const rows = rawRows.map((r) =>
    activeColIndices.map((c) => String((r && r[c]) === null || (r && r[c]) === undefined ? '' : r[c]).trim())
  );
  return { headers, rows };
}

function updateButtonsDisabled() {
  const hasData = Boolean(state.data && Array.isArray(state.data.headers));
  const disabled = state.loading || !hasData;
  if (state.els.shareBtn) state.els.shareBtn.disabled = disabled;
  if (state.els.printBtn) state.els.printBtn.disabled = disabled;
  if (state.els.downloadBtn) state.els.downloadBtn.disabled = disabled;
  if (state.els.formatBtns && state.els.formatBtns.length) {
    state.els.formatBtns.forEach((btn) => {
      btn.disabled = state.loading;
    });
  }
  if (state.els.refreshBtn) state.els.refreshBtn.disabled = state.loading;
}

function setSelectedFormat(fmt) {
  const clean = fmt === 'pdf' || fmt === 'csv' ? fmt : 'excel';
  state.selectedFormat = clean;
  if (state.els.formatBtns && state.els.formatBtns.length) {
    state.els.formatBtns.forEach((btn) => {
      const active = btn.getAttribute('data-pfexp-format') === clean;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
}

function renderData() {
  const data = state.data;
  if (!data) {
    if (state.els.statSubmitted) state.els.statSubmitted.textContent = '--';
    if (state.els.statSlots) state.els.statSlots.textContent = '--';
    if (state.els.statMonth) state.els.statMonth.textContent = state.els.monthInput?.value.trim() || defaultMonthLabel();
    if (state.els.statSource) state.els.statSource.textContent = '--';
    if (state.els.tableWrap) state.els.tableWrap.innerHTML = '';
    if (state.els.emptyNote) {
      state.els.emptyNote.textContent = state.loading
        ? tr('pfexp.loading', 'Loading from server...')
        : tr('pfexp.empty', 'No rows loaded yet. Tap Refresh to fetch live data.');
      state.els.emptyNote.classList.remove('hidden');
    }
    updateButtonsDisabled();
    return;
  }

  const { headers, rows } = getSanitizedExportData();

  if (state.els.statSubmitted) state.els.statSubmitted.textContent = String(data.submittedCount ?? rows.length);
  if (state.els.statSlots) state.els.statSlots.textContent = String(data.totalSlots ?? 147);
  if (state.els.statMonth) state.els.statMonth.textContent = state.els.monthInput?.value.trim() || defaultMonthLabel();
  if (state.els.statSource) {
    state.els.statSource.textContent = data.pfSource === 'merged_workbook'
      ? tr('pfexp.srcMerged', 'Merged Sheet')
      : tr('pfexp.srcSeparate', 'PF Sheet');
  }
  if (state.els.updatedMeta) {
    state.els.updatedMeta.textContent = data.exportedAt
      ? `${tr('pfexp.lastSynced', 'Synced')}: ${data.exportedAt}`
      : '';
  }

  if (rows.length === 0) {
    if (state.els.tableWrap) state.els.tableWrap.innerHTML = '';
    if (state.els.emptyNote) {
      state.els.emptyNote.textContent = tr('pfexp.noSubmitted', 'No submitted entries found in the List tab.');
      state.els.emptyNote.classList.remove('hidden');
    }
    updateButtonsDisabled();
    return;
  }

  if (state.els.emptyNote) state.els.emptyNote.classList.add('hidden');

  if (state.els.tableWrap) {
    const table = document.createElement('table');
    table.className = 'pfexp-table';

    const thead = document.createElement('thead');
    const headTr = document.createElement('tr');
    headers.forEach((h) => {
      const th = document.createElement('th');
      th.textContent = String(h || '');
      headTr.appendChild(th);
    });
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    rows.forEach((row) => {
      const trEl = document.createElement('tr');
      const isEmptyRow = String((row && row[1]) || '').trim() === '';
      if (isEmptyRow) trEl.classList.add('is-empty-slot');
      headers.forEach((_, colIdx) => {
        const td = document.createElement('td');
        td.textContent = String((row && row[colIdx]) || '');
        trEl.appendChild(td);
      });
      tbody.appendChild(trEl);
    });
    table.appendChild(tbody);

    state.els.tableWrap.innerHTML = '';
    state.els.tableWrap.appendChild(table);
  }

  updateButtonsDisabled();
}

async function fetchLivePfList({ silentIfCached = false } = {}) {
  if (state.loading) return;
  const includeEmpty = Boolean(state.els.includeEmpty && state.els.includeEmpty.checked);
  state.loading = true;
  updateButtonsDisabled();
  if (!silentIfCached) {
    showBanner('info', tr('pfexp.loading', 'Loading from server...'));
  }

  try {
    const url = `${PF_EXPORT_SCRIPT_URL}?action=pfexportlist&includeEmpty=${includeEmpty ? 'true' : 'false'}&_=${Date.now()}`;
    const resp = await fetch(url, { method: 'GET', cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const payload = await resp.json();
    if (!payload || !payload.ok) {
      throw new Error(payload?.message || 'Failed to read List tab.');
    }
    state.data = payload;
    saveCache(payload);
    renderData();
    showBanner(
      'success',
      `${tr('pfexp.loadedOk', 'Loaded List tab')} — ${payload.submittedCount} / ${payload.totalSlots}`
    );
  } catch (err) {
    renderData();
    const rawMsg = String((err && err.message) || err || '');
    const hint = /UNKNOWN_ACTION/i.test(rawMsg)
      ? tr('pfexp.deployHint', 'Wait for the backend update to finish deploying, then tap Refresh.')
      : rawMsg || tr('pfexp.loadFailed', 'Could not load List tab. Check internet and try again.');
    showBanner('error', hint);
  } finally {
    state.loading = false;
    updateButtonsDisabled();
  }
}

async function deliverPfFile({ mode = 'download', blob, pdf, fileName, mimeType, title, text }) {
  const pdfProg = window.G4SPdfProgress;
  if (pdfProg && typeof pdfProg.deliverFile === 'function') {
    await pdfProg.deliverFile({
      mode,
      blob,
      pdf,
      fileName,
      mimeType,
      title: title || 'PF Inclusion List',
      text: text || title || fileName
    });
    return;
  }
  if (mode === 'share' && window.AndroidBlobBridge && typeof window.AndroidBlobBridge.saveBase64File === 'function') {
    const reader = new FileReader();
    await new Promise((resolve) => {
      reader.onloadend = () => {
        try {
          window.AndroidBlobBridge.saveBase64File(String(reader.result || ''), fileName, mimeType);
        } catch (_) {
          triggerBrowserDownload(blob, fileName);
        }
        resolve();
      };
      reader.onerror = () => {
        triggerBrowserDownload(blob, fileName);
        resolve();
      };
      reader.readAsDataURL(blob);
    });
    return;
  }
  if (window.AndroidBlobBridge && typeof window.AndroidBlobBridge.downloadBase64File === 'function') {
    const reader = new FileReader();
    await new Promise((resolve) => {
      reader.onloadend = () => {
        try {
          window.AndroidBlobBridge.downloadBase64File(String(reader.result || ''), fileName, mimeType);
        } catch (_) {
          triggerBrowserDownload(blob, fileName);
        }
        resolve();
      };
      reader.onerror = () => {
        triggerBrowserDownload(blob, fileName);
        resolve();
      };
      reader.readAsDataURL(blob);
    });
    return;
  }
  triggerBrowserDownload(blob, fileName);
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

function getReportMonth() {
  return String(state.els.monthInput?.value || '').trim() || defaultMonthLabel();
}

function escapeCsvCell(val) {
  let s = String(val === null || val === undefined ? '' : val);
  // Prevent CSV formula injection when opened in Excel
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function handleExportCsv(mode = 'download') {
  const data = state.data;
  if (!data) return;
  const { headers, rows } = getSanitizedExportData();
  if (rows.length === 0 || headers.length === 0) {
    showBanner('error', tr('pfexp.noSubmitted', 'No submitted entries found in the List tab.'));
    return;
  }

  const month = getReportMonth();
  const titleLine = 'PF Inclusion List - Cumilla Branch';
  const lines = [
    escapeCsvCell(titleLine),
    headers.map(escapeCsvCell).join(',')
  ];
  rows.forEach((r) => {
    lines.push(headers.map((_, i) => escapeCsvCell(r[i] || '')).join(','));
  });

  // UTF-8 BOM ensures Excel opens Bengali & symbols cleanly
  const csvContent = `\uFEFF${lines.join('\r\n')}`;
  const fileName = `G4S_PF_List_${safeFileSlug(month)}_${formatShortDate()}.csv`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  await deliverPfFile({
    mode,
    blob,
    fileName,
    mimeType: 'text/csv',
    title: `PF Inclusion List (${month})`
  });
  showBanner('success', `${mode === 'share' ? 'Ready to share CSV' : tr('pfexp.exportedCsv', 'Downloaded CSV')}: ${fileName}`);
}

let pfExcelJsPromise = null;
function loadPfExcelJs() {
  if (window.ExcelJS && typeof window.ExcelJS.Workbook === 'function') {
    return Promise.resolve(window.ExcelJS);
  }
  if (pfExcelJsPromise) return pfExcelJsPromise;
  pfExcelJsPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-exceljs-cdn="1"]');
    const timer = setTimeout(() => reject(new Error('ExcelJS load timeout')), 6500);
    const done = (ok, err) => {
      clearTimeout(timer);
      if (ok && window.ExcelJS && typeof window.ExcelJS.Workbook === 'function') {
        resolve(window.ExcelJS);
      } else {
        pfExcelJsPromise = null;
        reject(err || new Error('ExcelJS unavailable'));
      }
    };
    if (existing) {
      existing.addEventListener('load', () => done(true), { once: true });
      existing.addEventListener('error', () => done(false, new Error('ExcelJS load error')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
    script.async = true;
    script.dataset.exceljsCdn = '1';
    script.onload = () => done(true);
    script.onerror = () => done(false, new Error('ExcelJS network error'));
    document.head.appendChild(script);
  });
  return pfExcelJsPromise;
}

function getColumnAlignments(headers) {
  return headers.map((h, i) => {
    const label = String(h || '').toLowerCase();
    if (i === 0 || i === 1) return 'center';
    if (/date|month|year|sl|clock|id|length|service|status|code|number|no\b/.test(label)) {
      return 'center';
    }
    return 'left';
  });
}

function computeFittedWidths(headers, rows) {
  return headers.map((h, colIdx) => {
    let maxLen = String(h || '').length;
    rows.forEach((row) => {
      const len = String((row && row[colIdx]) || '').length;
      if (len > maxLen) maxLen = len;
    });
    const minW = colIdx === 0 ? 7 : 12;
    return Math.min(Math.max(maxLen + 4, minW), 40);
  });
}

async function buildPfExcelWithExcelJs({ data, headers, rows, month }) {
  const ExcelJS = await loadPfExcelJs();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'G4S Cumilla Dashboard';
  wb.created = new Date();

  const colCount = headers.length;
  const lastDataColLetter = colIndexToLetter(colCount - 1);
  const usedRows = 3 + rows.length; // Row 1: Title, Row 2: Header, Rows 3..2+N: Data, Row 3+N: Summary
  const extraRow1 = usedRows + 1;
  const extraRow2 = usedRows + 2; // Strictly 2 extra rows only

  const ws = wb.addWorksheet('List', {
    views: [{ state: 'frozen', ySplit: 2, topLeftCell: 'A3', activeCell: 'A3' }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printArea: `A1:${lastDataColLetter}${usedRows}`,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 }
    }
  });

  // Strictly active data columns + 1 extra compact blank column only
  const widths = computeFittedWidths(headers, rows);
  const wsCols = widths.map((w, idx) => ({ key: `c${idx}`, width: w }));
  wsCols.push({ key: 'extra_col', width: 4 });
  ws.columns = wsCols;

  const thinBorder = (argb) => ({
    top: { style: 'thin', color: { argb } },
    bottom: { style: 'thin', color: { argb } },
    left: { style: 'thin', color: { argb } },
    right: { style: 'thin', color: { argb } }
  });

  // Row 1: Single Top Title Banner
  if (colCount > 1) {
    ws.mergeCells(`A1:${lastDataColLetter}1`);
  }
  const titleCell = ws.getCell('A1');
  titleCell.value = 'PF Inclusion List - Cumilla Branch';
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  titleCell.border = thinBorder('FF0F172A');
  ws.getRow(1).height = 30;

  // Row 2: Styled Table Header
  const headerRow = ws.getRow(2);
  headers.forEach((h, c) => {
    const cell = headerRow.getCell(c + 1);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF065F46' } };
    cell.alignment = { horizontal: 'center', vertical: 'center', wrapText: true };
    cell.border = thinBorder('FF064E3B');
  });
  headerRow.height = 26;

  // Rows 3 .. 2+N: Data Rows
  const colAligns = getColumnAlignments(headers);
  rows.forEach((rowVals, rIdx) => {
    const excelRow = ws.getRow(3 + rIdx);
    const isEven = rIdx % 2 === 1;
    const isEmptySlot = String((rowVals && rowVals[1]) || '').trim() === '';
    const fillArgb = isEmptySlot ? 'FFF8FAFC' : isEven ? 'FFF1F5F9' : 'FFFFFFFF';
    const textArgb = isEmptySlot ? 'FF94A3B8' : 'FF1E293B';

    for (let c = 0; c < colCount; c++) {
      const val = String((rowVals && rowVals[c]) || '').trim();
      const cell = excelRow.getCell(c + 1);
      cell.value = val;
      if (c === 1 && val !== '') {
        cell.numFmt = '@';
      }
      cell.font = {
        name: 'Calibri',
        size: 9.5,
        bold: c === 0 && !isEmptySlot,
        color: { argb: textArgb }
      };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
      cell.alignment = {
        horizontal: colAligns[c] || 'left',
        vertical: 'center',
        wrapText: true
      };
      cell.border = thinBorder('FFCBD5E1');
    }
    excelRow.height = 20;
  });

  // Summary Footer Row
  const summaryRowNum = usedRows;
  const summaryRow = ws.getRow(summaryRowNum);
  const summaryRightCol = colCount >= 2 ? colCount : 1;
  summaryRow.getCell(1).value = `Total Submitted: ${data.submittedCount} / ${data.totalSlots}`;
  if (colCount >= 2) {
    summaryRow.getCell(summaryRightCol).value = `Month: ${month}`;
  }
  if (colCount >= 3) {
    const mergeEndLetter = colIndexToLetter(Math.max(1, colCount - 2));
    ws.mergeCells(`A${summaryRowNum}:${mergeEndLetter}${summaryRowNum}`);
  }
  for (let c = 0; c < colCount; c++) {
    const cell = summaryRow.getCell(c + 1);
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
    cell.alignment = {
      horizontal: c === colCount - 1 && colCount >= 2 ? 'right' : 'left',
      vertical: 'center'
    };
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF059669' } },
      bottom: { style: 'medium', color: { argb: 'FF059669' } },
      left: { style: 'thin', color: { argb: 'FFA7F3D0' } },
      right: { style: 'thin', color: { argb: 'FFA7F3D0' } }
    };
  }
  summaryRow.height = 22;

  // Strictly 2 extra blank rows & 1 extra compact blank column only (no extra styling/cells)
  ws.getRow(extraRow1).height = 18;
  ws.getRow(extraRow2).height = 18;
  ws.autoFilter = `A2:${lastDataColLetter}2`;

  const buffer = await wb.xlsx.writeBuffer();
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return new Blob([buffer], { type: mime });
}

function buildPfExcelFallbackWithSheetJs({ data, headers, rows, month }) {
  const XLSX = window.XLSX;
  if (!XLSX || !XLSX.utils || typeof XLSX.write !== 'function') {
    return null;
  }

  const colCount = headers.length;
  const headerRowIdx = 1; // 0-indexed row 2 in Excel
  const dataStartIdx = 2; // 0-indexed row 3 in Excel
  const summaryRowIdx = dataStartIdx + rows.length;
  const usedRows = summaryRowIdx + 1;
  const totalRows = usedRows + 2; // Strictly 2 extra rows only
  const lastDataColLetter = colIndexToLetter(Math.max(0, colCount - 1));
  const extraColLetter = colIndexToLetter(colCount); // Strictly 1 extra column only

  const titleRow = ['PF Inclusion List - Cumilla Branch'];
  const summaryRow = new Array(colCount).fill('');
  summaryRow[0] = `Total Submitted: ${data.submittedCount} / ${data.totalSlots}`;
  if (colCount >= 2) {
    summaryRow[colCount - 1] = `Month: ${month}`;
  }

  const extraBlankRow = new Array(colCount + 1).fill('');
  const aoa = [
    titleRow,
    headers,
    ...rows,
    summaryRow,
    extraBlankRow.slice(),
    extraBlankRow.slice()
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!ref'] = `A1:${extraColLetter}${totalRows}`;

  const thinBorder = (rgb) => ({
    top: { style: 'thin', color: { rgb } },
    bottom: { style: 'thin', color: { rgb } },
    left: { style: 'thin', color: { rgb } },
    right: { style: 'thin', color: { rgb } }
  });

  // Merge single top header and summary footer cleanly
  const merges = [];
  if (colCount > 1) {
    merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } });
    if (colCount >= 3) {
      merges.push(
        { s: { r: summaryRowIdx, c: 0 }, e: { r: summaryRowIdx, c: Math.max(1, colCount - 2) } }
      );
    }
  }

  // Row 1: Single Top Header Banner
  for (let c = 0; c < colCount; c++) {
    const addr = XLSX.utils.encode_cell({ r: 0, c });
    if (!ws[addr]) ws[addr] = { t: 's', v: '' };
    ws[addr].s = {
      font: { name: 'Calibri', sz: 14, bold: true, color: { rgb: 'FFFFFF' } },
      fill: { patternType: 'solid', fgColor: { rgb: '0F172A' } },
      alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
      border: thinBorder('0F172A')
    };
  }

  const colAligns = getColumnAlignments(headers);

  // Row 2: Bold Styled Header Row
  for (let c = 0; c < colCount; c++) {
    const addr = XLSX.utils.encode_cell({ r: headerRowIdx, c });
    if (!ws[addr]) ws[addr] = { t: 's', v: headers[c] || '' };
    ws[addr].s = {
      font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
      fill: { patternType: 'solid', fgColor: { rgb: '065F46' } },
      alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
      border: thinBorder('064E3B')
    };
  }

  // Data Rows: Zebra striping, crisp grid borders, leading-zero-safe Clock text
  for (let r = 0; r < rows.length; r++) {
    const excelR = dataStartIdx + r;
    const isEven = r % 2 === 1;
    const isEmptySlot = String((rows[r] && rows[r][1]) || '').trim() === '';
    const fillRgb = isEmptySlot ? 'F8FAFC' : isEven ? 'F1F5F9' : 'FFFFFF';
    const textRgb = isEmptySlot ? '94A3B8' : '1E293B';

    for (let c = 0; c < colCount; c++) {
      const addr = XLSX.utils.encode_cell({ r: excelR, c });
      if (!ws[addr]) ws[addr] = { t: 's', v: '' };

      if (c === 1 && ws[addr].v !== '') {
        ws[addr].t = 's';
        ws[addr].z = '@';
      }

      ws[addr].s = {
        font: {
          name: 'Calibri',
          sz: 9.5,
          bold: c === 0 && !isEmptySlot,
          color: { rgb: textRgb }
        },
        fill: { patternType: 'solid', fgColor: { rgb: fillRgb } },
        alignment: {
          horizontal: colAligns[c] || 'left',
          vertical: 'center',
          wrapText: true
        },
        border: thinBorder('CBD5E1')
      };
    }
  }

  // Summary Footer Row
  for (let c = 0; c < colCount; c++) {
    const addr = XLSX.utils.encode_cell({ r: summaryRowIdx, c });
    if (!ws[addr]) ws[addr] = { t: 's', v: '' };
    ws[addr].s = {
      font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: '065F46' } },
      fill: { patternType: 'solid', fgColor: { rgb: 'ECFDF5' } },
      alignment: {
        horizontal: c === colCount - 1 && colCount >= 2 ? 'right' : 'left',
        vertical: 'center'
      },
      border: {
        top: { style: 'medium', color: { rgb: '059669' } },
        bottom: { style: 'medium', color: { rgb: '059669' } },
        left: { style: 'thin', color: { rgb: 'A7F3D0' } },
        right: { style: 'thin', color: { rgb: 'A7F3D0' } }
      }
    };
  }

  ws['!merges'] = merges;

  // Strictly data rows + 2 extra blank rows
  const rowHeights = [
    { hpt: 30 },
    { hpt: 26 }
  ];
  for (let r = 0; r < rows.length; r++) rowHeights.push({ hpt: 20 });
  rowHeights.push({ hpt: 22 });
  rowHeights.push({ hpt: 18 });
  rowHeights.push({ hpt: 18 });
  ws['!rows'] = rowHeights;

  // Strictly data columns + 1 extra compact blank column
  const widths = computeFittedWidths(headers, rows);
  ws['!cols'] = [...widths.map((wch) => ({ wch })), { wch: 4 }];

  ws['!autofilter'] = { ref: `A2:${lastDataColLetter}2` };
  ws['!views'] = [{ state: 'frozen', ySplit: 2, topLeftCell: 'A3', activeCell: 'A3' }];
  ws['!pageSetup'] = { orientation: 'landscape', paperSize: 9, fitToWidth: 1, fitToHeight: 0 };
  ws['!margins'] = { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'List');
  wb.Workbook = {
    Names: [
      {
        Name: '_xlnm.Print_Area',
        Sheet: 0,
        Ref: `'List'!$A$1:$${lastDataColLetter}$${usedRows}`
      }
    ]
  };
  const wbOut = XLSX.write(wb, { bookType: 'xlsx', type: 'array', cellStyles: true });
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return new Blob([wbOut], { type: mime });
}

async function handleExportExcel(mode = 'download') {
  const data = state.data;
  if (!data || state.exporting) return;
  const { headers, rows } = getSanitizedExportData();
  if (rows.length === 0 || headers.length === 0) {
    showBanner('error', tr('pfexp.noSubmitted', 'No submitted entries found in the List tab.'));
    return;
  }

  const month = getReportMonth();
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const fileName = `G4S_PF_List_${safeFileSlug(month)}_${formatShortDate()}.xlsx`;

  state.exporting = true;
  try {
    let blob = null;
    try {
      blob = await buildPfExcelWithExcelJs({ data, headers, rows, month });
    } catch (_) {
      blob = buildPfExcelFallbackWithSheetJs({ data, headers, rows, month });
    }

    if (!blob) {
      showBanner('info', tr('pfexp.xlsxFallback', 'Excel library unavailable offline — exporting CSV instead.'));
      await handleExportCsv(mode);
      return;
    }

    await deliverPfFile({
      mode,
      blob,
      fileName,
      mimeType: mime,
      title: `PF Inclusion List (${month})`
    });
    showBanner('success', `${mode === 'share' ? 'Ready to share Excel' : tr('pfexp.exportedExcel', 'Downloaded Excel')}: ${fileName}`);
  } finally {
    state.exporting = false;
  }
}

async function handleExportPdf(mode = 'download') {
  const data = state.data;
  if (!data) return;
  const { headers, rows } = getSanitizedExportData();
  if (rows.length === 0 || headers.length === 0) {
    showBanner('error', tr('pfexp.noSubmitted', 'No submitted entries found in the List tab.'));
    return;
  }

  if (!window.jspdf || typeof window.jspdf.jsPDF !== 'function') {
    showBanner('error', tr('pfexp.pdfUnavailable', 'PDF library is still loading. Try again in a moment.'));
    return;
  }

  const pdfProg = window.G4SPdfProgress;
  const pdfTask = pdfProg && typeof pdfProg.start === 'function'
    ? pdfProg.start({ title: 'PF Inclusion List PDF', detail: 'Preparing A4 layout...', initialPct: 12 })
    : null;

  try {
    if (pdfTask) pdfTask.throwIfCancelled();

    const { jsPDF } = window.jspdf;
    const month = getReportMonth();
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4', compress: true });

    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const marginX = 32;
    const usableW = pageW - marginX * 2;
    const bottomLimit = pageH - 54;

    // Proportional column widths based on max text length
    const rawWeights = headers.map((h, i) => {
      let w = Math.max(String(h || '').length, 6);
      rows.slice(0, 60).forEach((r) => {
        w = Math.max(w, Math.min(String((r && r[i]) || '').length, 32));
      });
      if (i === 0) w = Math.min(w, 6); // SL compact
      return w;
    });
    const totalWeight = rawWeights.reduce((acc, n) => acc + n, 0) || 1;
    const colWidths = rawWeights.map((w) => (w / totalWeight) * usableW);

    const drawHeader = () => {
      doc.setFillColor(15, 23, 42);
      doc.rect(marginX, 24, usableW, 30, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.text('PF Inclusion List - Cumilla Branch', pageW / 2, 43, { align: 'center' });

      const y = 54;
      const headH = 22;
      doc.setFillColor(226, 232, 240);
      doc.rect(marginX, y, usableW, headH, 'F');
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.5);
      doc.rect(marginX, y, usableW, headH, 'S');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);

      let x = marginX;
      headers.forEach((h, i) => {
        if (i > 0) doc.line(x, y, x, y + headH);
        const clipped = doc.splitTextToSize(String(h || ''), Math.max(colWidths[i] - 8, 16))[0] || '';
        doc.text(clipped, x + 4, y + 14);
        x += colWidths[i];
      });
      return y + headH;
    };

    let y = drawHeader(true);
    const rowH = 18;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);

    const totalRows = rows.length;
    for (let idx = 0; idx < totalRows; idx += 1) {
      if (idx > 0 && idx % 50 === 0) {
        if (pdfTask) {
          pdfTask.throwIfCancelled();
          const pct = 18 + Math.round((idx / totalRows) * 66);
          pdfTask.update(pct, `Rendering entries (${idx}/${totalRows})...`);
        }
        if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
      }
      if (pdfTask) pdfTask.throwIfCancelled();

      const row = rows[idx];
      if (y + rowH > bottomLimit) {
        doc.addPage();
        y = drawHeader(false);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
      }

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, y, usableW, rowH, 'F');
      }
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.4);
      doc.rect(marginX, y, usableW, rowH, 'S');
      doc.setTextColor(30, 41, 59);

      let x = marginX;
      headers.forEach((_, i) => {
        if (i > 0) doc.line(x, y, x, y + rowH);
        const raw = String((row && row[i]) || '');
        const clipped = doc.splitTextToSize(raw, Math.max(colWidths[i] - 8, 14))[0] || '';
        doc.text(clipped, x + 4, y + 12);
        x += colWidths[i];
      });
      y += rowH;
    }

    if (pdfTask) {
      pdfTask.throwIfCancelled();
      pdfTask.update(90, 'Numbering A4 pages...');
    }

    // Page numbers
    const totalPages = doc.internal.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(`Page ${p} of ${totalPages}`, pageW - marginX, pageH - 18, { align: 'right' });
      doc.text('G4S Cumilla Branch · HR Report', marginX, pageH - 18);
    }

    const fileName = `G4S_PF_List_${safeFileSlug(month)}_${formatShortDate()}.pdf`;
    const pdfBlob = doc.output('blob');
    if (pdfTask) pdfTask.finish('PDF Ready!');
    await deliverPfFile({
      mode,
      blob: pdfBlob,
      pdf: doc,
      fileName,
      mimeType: 'application/pdf',
      title: `PF Inclusion List (${month})`
    });
    showBanner('success', `${mode === 'share' ? 'Ready to share PDF' : tr('pfexp.exportedPdf', 'Downloaded PDF')}: ${fileName}`);
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    showBanner('error', (err && err.message) || tr('pfexp.pdfFailed', 'Could not generate PDF.'));
  } finally {
    if (pdfTask && !pdfTask.isCancelled()) pdfTask.finish();
  }
}

function handlePrintPfExport() {
  const data = state.data;
  if (!data) return;
  const { headers, rows } = getSanitizedExportData();
  if (rows.length === 0 || headers.length === 0) {
    showBanner('error', tr('pfexp.noSubmitted', 'No submitted entries found in the List tab.'));
    return;
  }

  const sheet = state.els.printSheet || $('pfexp-print-sheet');
  if (!sheet) return;

  const month = getReportMonth();
  const doc = document.createElement('div');
  doc.className = 'pfexp-print-doc';

  const head = document.createElement('div');
  head.className = 'pfexp-print-head';
  const titleEl = document.createElement('h2');
  titleEl.textContent = 'PF Inclusion List - Cumilla Branch';
  const metaEl = document.createElement('p');
  metaEl.textContent = `Month: ${month}  |  Submitted: ${data.submittedCount ?? rows.length} / ${data.totalSlots ?? 147}`;
  head.append(titleEl, metaEl);
  doc.appendChild(head);

  const table = document.createElement('table');
  table.className = 'pfexp-print-table';
  const thead = document.createElement('thead');
  const htr = document.createElement('tr');
  headers.forEach((h) => {
    const th = document.createElement('th');
    th.textContent = String(h || '');
    htr.appendChild(th);
  });
  thead.appendChild(htr);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  rows.forEach((r) => {
    const trEl = document.createElement('tr');
    headers.forEach((_, i) => {
      const td = document.createElement('td');
      td.textContent = String((r && r[i]) || '');
      trEl.appendChild(td);
    });
    tbody.appendChild(trEl);
  });
  table.appendChild(tbody);
  doc.appendChild(table);

  sheet.replaceChildren(doc);

  document.body.classList.add('print-pf-export');
  const cleanup = () => {
    document.body.classList.remove('print-pf-export');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup, { once: true });

  if (window.AndroidAppBridge && typeof window.AndroidAppBridge.printPage === 'function') {
    try {
      window.AndroidAppBridge.printPage(`G4S_PF_List_${safeFileSlug(month)}`);
      setTimeout(cleanup, 1200);
      return;
    } catch (_) {
      // Fall back to window.print
    }
  }
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1200);
  }, 60);
}

async function runPfExportAction(mode) {
  if (state.selectedFormat === 'pdf') {
    await handleExportPdf(mode);
  } else if (state.selectedFormat === 'csv') {
    await handleExportCsv(mode);
  } else {
    await handleExportExcel(mode);
  }
}

async function postPfManagerAction(body) {
  const resp = await fetch(PF_EXPORT_SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body)
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const payload = await resp.json();
  if (!payload || !payload.ok) {
    throw new Error((payload && payload.message) || 'Request failed.');
  }
  return payload;
}

function computeClientNextMonth(effectiveIso) {
  const m = String(effectiveIso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const base = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(2027, 0, 1);
  const cutoff = new Date(base.getFullYear(), base.getMonth() + 1, 0);
  const eff = new Date(base.getFullYear(), base.getMonth() + 1, 1);
  const fmt = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { cutoffIso: fmt(cutoff), effectiveIso: fmt(eff) };
}

function renderManagerState() {
  const mgr = state.manager;
  const cycle = (mgr && mgr.cycle) || null;
  if (state.els.portalBadge) {
    const isOpen = cycle ? Boolean(cycle.portalOpen) : true;
    state.els.portalBadge.textContent = isOpen
      ? tr('pfm.badgeOpen', 'Open')
      : tr('pfm.badgeClosed', 'Closed');
    state.els.portalBadge.classList.toggle('is-open', isOpen);
    state.els.portalBadge.classList.toggle('is-closed', !isOpen);
  }
  if (cycle) {
    if (state.els.cutoffInput && document.activeElement !== state.els.cutoffInput) {
      state.els.cutoffInput.value = cycle.cutoffDateIso || '2027-01-31';
    }
    if (state.els.effectiveInput && document.activeElement !== state.els.effectiveInput) {
      state.els.effectiveInput.value = cycle.effectiveDateIso || '2027-02-01';
    }
    if (state.els.openCheckbox) {
      state.els.openCheckbox.checked = Boolean(cycle.portalOpen);
    }
    if (state.els.cycleMeta) {
      const archived = cycle.lastArchivedBatch ? ` · Last: ${cycle.lastArchivedBatch}` : '';
      const updated = cycle.updatedAt ? ` · ${cycle.updatedAt}` : '';
      state.els.cycleMeta.textContent =
        `${cycle.cutoffDateLabel} → ${cycle.effectiveDateLabel} · List: ${mgr.listSubmittedCount ?? 0}${archived}${updated}`;
    }
  }

  const busy = state.managerBusy || state.managerLoading;
  if (state.els.saveCycleBtn) state.els.saveCycleBtn.disabled = busy;
  if (state.els.startNextBtn) state.els.startNextBtn.disabled = busy || !mgr;
  if (state.els.mgrRefreshBtn) state.els.mgrRefreshBtn.disabled = busy;
  if (state.els.archiveConfirmBtn) state.els.archiveConfirmBtn.disabled = busy;

  renderPendingBatches();
}

function renderPendingBatches() {
  const container = state.els.batchesContainer;
  const approvedEl = state.els.approvedSummary;
  if (!container) return;
  const mgr = state.manager;
  if (!mgr) {
    container.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'pfexp-empty-note';
    p.textContent = state.managerLoading
      ? tr('pfexp.loading', 'Loading from server...')
      : tr('pfm.mgrEmptyHint', 'Tap Refresh to load pending HO approval batches.');
    container.appendChild(p);
    if (approvedEl) approvedEl.classList.add('hidden');
    return;
  }

  const pendingBatches = Array.isArray(mgr.pendingBatches) ? mgr.pendingBatches : [];
  const approvedBatches = Array.isArray(mgr.approvedBatches) ? mgr.approvedBatches : [];
  container.innerHTML = '';

  if (pendingBatches.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'pfexp-empty-note';
    empty.textContent = tr(
      'pfm.noPending',
      'No pending batches. Archive the list above when sent to HO.'
    );
    container.appendChild(empty);
  } else {
    pendingBatches.forEach((batch) => {
      const card = document.createElement('div');
      card.className = 'pfm-batch-card';
      const batchKey = String(batch.batchDate || 'Unknown');
      const members = Array.isArray(batch.members) ? batch.members : [];
      if (!state.holdSelections[batchKey]) {
        state.holdSelections[batchKey] = {};
        members.forEach((m) => {
          if (String(m.status || '').toLowerCase() === 'held') {
            state.holdSelections[batchKey][m.clock] = true;
          }
        });
      }
      const holdMap = state.holdSelections[batchKey];
      const approvableCount = members.filter((m) => {
        const st = String(m.status || '').toLowerCase();
        return (st === 'pending' || st === 'held') && !holdMap[m.clock];
      }).length;
      const heldCountSelected = members.filter((m) => {
        const st = String(m.status || '').toLowerCase();
        return (st === 'pending' || st === 'held') && holdMap[m.clock];
      }).length;

      const head = document.createElement('div');
      head.className = 'pfm-batch-head';

      const info = document.createElement('div');
      const title = document.createElement('h4');
      title.className = 'pfm-batch-title';
      title.textContent = `Batch ${batchKey}`;
      const meta = document.createElement('div');
      meta.className = 'pfm-batch-meta';
      meta.textContent = `${batch.pendingCount} Pending` +
        (batch.heldCount > 0 ? ` · ${batch.heldCount} Held` : '') +
        (batch.approvedCount > 0 ? ` · ${batch.approvedCount} Approved` : '') +
        (batch.cutoffDate ? ` · Cutoff ${batch.cutoffDate}` : '');
      info.appendChild(title);
      info.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'pfm-batch-actions';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn btn-secondary btn-compact ata-touch-btn';
      const isExpanded = Boolean(state.expandedBatches[batchKey]);
      toggleBtn.textContent = isExpanded ? tr('pfm.hideList', 'Hide') : `${tr('pfm.viewList', 'View')} (${members.length})`;
      toggleBtn.addEventListener('click', () => {
        state.expandedBatches[batchKey] = !isExpanded;
        renderPendingBatches();
      });

      const approveBtn = document.createElement('button');
      approveBtn.type = 'button';
      approveBtn.className = 'btn btn-primary btn-compact ata-touch-btn';
      approveBtn.disabled = state.managerBusy || approvableCount === 0;
      approveBtn.textContent = `${tr('pfm.approveBtn', 'Approve Batch')} (${approvableCount})`;
      approveBtn.addEventListener('click', () => {
        state.confirmingBatch = batchKey;
        renderPendingBatches();
      });

      actions.appendChild(toggleBtn);
      actions.appendChild(approveBtn);
      head.appendChild(info);
      head.appendChild(actions);
      card.appendChild(head);

      if (state.confirmingBatch === batchKey) {
        const cbox = document.createElement('div');
        cbox.className = 'pfm-confirm-box';
        const ctext = document.createElement('p');
        ctext.className = 'pfm-confirm-text';
        ctext.textContent =
          `Approve ${approvableCount} guard(s) in Batch ${batchKey}? ` +
          (heldCountSelected > 0 ? `(${heldCountSelected} unchecked guard(s) will stay Held.) ` : '') +
          'This updates PFactivated, GuardsMaster, and Active/Inactive tabs.';
        const cbtns = document.createElement('div');
        cbtns.className = 'pfm-confirm-btns';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn btn-secondary btn-compact ata-touch-btn';
        cancelBtn.textContent = tr('pfm.cancelBtn', 'Cancel');
        cancelBtn.addEventListener('click', () => {
          state.confirmingBatch = '';
          renderPendingBatches();
        });

        const goBtn = document.createElement('button');
        goBtn.type = 'button';
        goBtn.className = 'btn btn-primary btn-compact ata-touch-btn';
        goBtn.disabled = state.managerBusy;
        goBtn.textContent = tr('pfm.confirmApproveNow', 'Yes, Approve Now');
        goBtn.addEventListener('click', () => {
          handleConfirmApproveBatch(batchKey);
        });

        cbtns.appendChild(cancelBtn);
        cbtns.appendChild(goBtn);
        cbox.appendChild(ctext);
        cbox.appendChild(cbtns);
        card.appendChild(cbox);
      }

      if (isExpanded) {
        const wrap = document.createElement('div');
        wrap.className = 'pfm-members-wrap';
        const table = document.createElement('table');
        table.className = 'pfm-member-table';
        const thead = document.createElement('thead');
        thead.innerHTML = '<tr><th>Approve</th><th>SL</th><th>Clock</th><th>Name</th><th>Rank</th><th>Status</th></tr>';
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        members.forEach((m) => {
          const rowEl = document.createElement('tr');
          const stLow = String(m.status || '').toLowerCase();
          const isApproved = stLow === 'approved';
          if (!isApproved && holdMap[m.clock]) rowEl.classList.add('pfm-member-row-held');

          const tdCheck = document.createElement('td');
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = isApproved ? true : !holdMap[m.clock];
          cb.disabled = isApproved || state.managerBusy;
          cb.addEventListener('change', () => {
            if (cb.checked) delete holdMap[m.clock];
            else holdMap[m.clock] = true;
            renderPendingBatches();
          });
          tdCheck.appendChild(cb);

          const tdSl = document.createElement('td');
          tdSl.textContent = m.sl || '';
          const tdClk = document.createElement('td');
          tdClk.textContent = m.clock || '';
          const tdName = document.createElement('td');
          tdName.textContent = m.name || '';
          const tdRank = document.createElement('td');
          tdRank.textContent = m.rank || '';
          const tdStatus = document.createElement('td');
          tdStatus.textContent = (!isApproved && holdMap[m.clock]) ? 'Held' : (m.status || 'Pending');

          rowEl.appendChild(tdCheck);
          rowEl.appendChild(tdSl);
          rowEl.appendChild(tdClk);
          rowEl.appendChild(tdName);
          rowEl.appendChild(tdRank);
          rowEl.appendChild(tdStatus);
          tbody.appendChild(rowEl);
        });
        table.appendChild(tbody);
        wrap.appendChild(table);
        card.appendChild(wrap);
      }

      container.appendChild(card);
    });
  }

  if (approvedEl) {
    if (approvedBatches.length > 0) {
      approvedEl.textContent =
        `${tr('pfm.approvedHistory', 'Approved Batches')}: ` +
        approvedBatches
          .slice(0, 6)
          .map((b) => `${b.batchDate} (${b.approvedCount})`)
          .join(' · ');
      approvedEl.classList.remove('hidden');
    } else {
      approvedEl.classList.add('hidden');
    }
  }
}

async function fetchPfManagerState({ silent = false } = {}) {
  if (state.managerLoading) return;
  state.managerLoading = true;
  renderManagerState();
  try {
    const url = `${PF_EXPORT_SCRIPT_URL}?action=pfmanagerstate&_=${Date.now()}`;
    const resp = await fetch(url, { method: 'GET', cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const payload = await resp.json();
    if (!payload || !payload.ok) {
      throw new Error((payload && payload.message) || 'Could not load PF Management state.');
    }
    state.manager = payload;
    state.holdSelections = {};
    renderManagerState();
  } catch (err) {
    if (!silent) {
      const msg = String((err && err.message) || err || '');
      showBanner(
        'error',
        /UNKNOWN_ACTION/i.test(msg)
          ? tr('pfexp.deployHint', 'Wait for the backend update to finish deploying, then tap Refresh.')
          : msg
      );
    }
    renderManagerState();
  } finally {
    state.managerLoading = false;
    renderManagerState();
  }
}

async function handleSavePfCycle() {
  if (state.managerBusy) return;
  const cutoffDateIso = String(state.els.cutoffInput?.value || '').trim();
  const effectiveDateIso = String(state.els.effectiveInput?.value || '').trim();
  const portalOpen = Boolean(state.els.openCheckbox?.checked);
  if (!cutoffDateIso || !effectiveDateIso) {
    showBanner('error', 'Select both Cutoff Date and Effective Date.');
    return;
  }
  state.managerBusy = true;
  renderManagerState();
  showBanner('info', 'Saving PF cycle settings...');
  try {
    const res = await postPfManagerAction({
      action: 'pfcyclesave',
      cutoffDateIso,
      effectiveDateIso,
      portalOpen
    });
    state.manager = res;
    renderManagerState();
    showBanner('success', res.message || 'PF cycle settings saved.');
  } catch (err) {
    showBanner('error', String((err && err.message) || err || 'Could not save PF cycle.'));
  } finally {
    state.managerBusy = false;
    renderManagerState();
  }
}

function openArchiveConfirmBox() {
  const mgr = state.manager;
  const cycle = (mgr && mgr.cycle) || {
    cutoffDateIso: '2027-01-31',
    effectiveDateIso: '2027-02-01',
    effectiveDateLabel: '01-Feb-2027'
  };
  const count = (mgr && mgr.listSubmittedCount) ?? (state.data && state.data.submittedCount) ?? 0;
  const isFirstArchive = !(mgr && mgr.hasArchivedBatches);

  if (state.els.closingBatchInput) {
    state.els.closingBatchInput.value = isFirstArchive ? '01-Jan-2027' : cycle.effectiveDateLabel;
  }
  if (isFirstArchive) {
    if (state.els.nextCutoffInput) state.els.nextCutoffInput.value = '2027-01-31';
    if (state.els.nextEffectiveInput) state.els.nextEffectiveInput.value = '2027-02-01';
  } else {
    const nextDates = computeClientNextMonth(cycle.effectiveDateIso);
    if (state.els.nextCutoffInput) state.els.nextCutoffInput.value = nextDates.cutoffIso;
    if (state.els.nextEffectiveInput) state.els.nextEffectiveInput.value = nextDates.effectiveIso;
  }
  if (state.els.archiveConfirmText) {
    state.els.archiveConfirmText.textContent =
      `This moves all ${count} current List row(s) into PF_Batches as "PF Pending", clears List Column B (keeping formulas intact), and opens the next cycle.`;
  }
  if (state.els.archiveConfirmBox) state.els.archiveConfirmBox.classList.remove('hidden');
}

async function handleConfirmArchiveAndNext() {
  if (state.managerBusy) return;
  const closingBatchLabel = String(state.els.closingBatchInput?.value || '').trim();
  const nextCutoffDateIso = String(state.els.nextCutoffInput?.value || '').trim();
  const nextEffectiveDateIso = String(state.els.nextEffectiveInput?.value || '').trim();
  if (!closingBatchLabel || !nextCutoffDateIso || !nextEffectiveDateIso) {
    showBanner('error', 'Fill Closing Batch Label, New Cutoff Date, and New Effective Date.');
    return;
  }
  state.managerBusy = true;
  renderManagerState();
  showBanner('info', 'Archiving current List as PF Pending & opening next cycle...');
  try {
    const res = await postPfManagerAction({
      action: 'pfarchiveandnext',
      closingBatchLabel,
      nextCutoffDateIso,
      nextEffectiveDateIso,
      openPortal: true
    });
    state.manager = res;
    state.holdSelections = {};
    if (state.els.archiveConfirmBox) state.els.archiveConfirmBox.classList.add('hidden');
    if (res.cycle) {
      if (state.els.cutoffInput && res.cycle.cutoffDateIso) state.els.cutoffInput.value = res.cycle.cutoffDateIso;
      if (state.els.effectiveInput && res.cycle.effectiveDateIso) state.els.effectiveInput.value = res.cycle.effectiveDateIso;
    }
    renderManagerState();
    await fetchLivePfList({ silentIfCached: true });
    showBanner('success', res.message || 'Archived batch and started next PF cycle.');
  } catch (err) {
    showBanner('error', String((err && err.message) || err || 'Could not archive List tab.'));
  } finally {
    state.managerBusy = false;
    renderManagerState();
  }
}

async function handleConfirmApproveBatch(batchDate) {
  if (state.managerBusy) return;
  const holdMap = state.holdSelections[batchDate] || {};
  const holdClocks = Object.keys(holdMap).filter((c) => holdMap[c]);
  state.managerBusy = true;
  renderManagerState();
  showBanner('info', `Approving Batch ${batchDate}...`);
  try {
    const res = await postPfManagerAction({
      action: 'pfapprovebatch',
      batchDate,
      holdClocks
    });
    state.manager = res;
    state.confirmingBatch = '';
    state.holdSelections = {};
    renderManagerState();
    showBanner('success', res.message || `Approved Batch ${batchDate}.`);
  } catch (err) {
    showBanner('error', String((err && err.message) || err || 'Could not approve batch.'));
  } finally {
    state.managerBusy = false;
    renderManagerState();
  }
}

export function initPfExportModule(deps) {
  if (deps) {
    state.deps = { ...state.deps, ...deps };
  }

  state.els = {
    banner: $('pfexp-banner'),
    bannerText: $('pfexp-banner-text'),
    gate: $('pfexp-gate'),
    authContent: $('pfexp-auth-content'),
    monthInput: $('pfexp-month-input'),
    includeEmpty: $('pfexp-include-empty'),
    refreshBtn: $('pfexp-refresh-btn'),
    formatBtns: Array.from(document.querySelectorAll('#tools-pf-export-view [data-pfexp-format]')),
    shareBtn: $('pfexp-share-btn'),
    printBtn: $('pfexp-print-btn'),
    downloadBtn: $('pfexp-download-btn'),
    printSheet: $('pfexp-print-sheet'),
    statSubmitted: $('pfexp-stat-submitted'),
    statSlots: $('pfexp-stat-slots'),
    statMonth: $('pfexp-stat-month'),
    statSource: $('pfexp-stat-source'),
    updatedMeta: $('pfexp-updated-meta'),
    tableWrap: $('pfexp-table-wrap'),
    emptyNote: $('pfexp-empty-note'),
    // PF Management cycle & approvals
    portalBadge: $('pfm-portal-badge'),
    cutoffInput: $('pfm-cutoff-input'),
    effectiveInput: $('pfm-effective-input'),
    openCheckbox: $('pfm-open-checkbox'),
    saveCycleBtn: $('pfm-save-cycle-btn'),
    startNextBtn: $('pfm-start-next-btn'),
    archiveConfirmBox: $('pfm-archive-confirm'),
    archiveConfirmText: $('pfm-archive-confirm-text'),
    closingBatchInput: $('pfm-closing-batch-input'),
    nextCutoffInput: $('pfm-next-cutoff-input'),
    nextEffectiveInput: $('pfm-next-effective-input'),
    archiveCancelBtn: $('pfm-archive-cancel-btn'),
    archiveConfirmBtn: $('pfm-archive-confirm-btn'),
    cycleMeta: $('pfm-cycle-meta'),
    mgrRefreshBtn: $('pfm-mgr-refresh-btn'),
    batchesContainer: $('pfm-batches-container'),
    approvedSummary: $('pfm-approved-summary')
  };

  if (state.els.monthInput && !state.els.monthInput.value) {
    state.els.monthInput.value = defaultMonthLabel();
  }

  if (state.els.monthInput) {
    state.els.monthInput.addEventListener('input', () => {
      if (state.els.statMonth) {
        state.els.statMonth.textContent = getReportMonth();
      }
    });
  }

  if (state.els.includeEmpty) {
    state.els.includeEmpty.addEventListener('change', () => {
      if (!syncGateState()) return;
      if (state.els.includeEmpty.checked && (!state.data || !state.data.includeEmpty)) {
        fetchLivePfList({ silentIfCached: false });
      } else {
        renderData();
      }
    });
  }

  if (state.els.refreshBtn) {
    state.els.refreshBtn.addEventListener('click', () => {
      if (!syncGateState()) return;
      fetchLivePfList({ silentIfCached: false });
      fetchPfManagerState({ silent: true });
    });
  }
  state.els.formatBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      setSelectedFormat(btn.getAttribute('data-pfexp-format') || 'excel');
    });
  });
  setSelectedFormat(state.selectedFormat);

  if (state.els.shareBtn) {
    state.els.shareBtn.addEventListener('click', () => {
      void runPfExportAction('share');
    });
  }
  if (state.els.printBtn) {
    state.els.printBtn.addEventListener('click', handlePrintPfExport);
  }
  if (state.els.downloadBtn) {
    state.els.downloadBtn.addEventListener('click', () => {
      void runPfExportAction('download');
    });
  }

  if (state.els.saveCycleBtn) {
    state.els.saveCycleBtn.addEventListener('click', () => {
      if (!syncGateState()) return;
      handleSavePfCycle();
    });
  }
  if (state.els.startNextBtn) {
    state.els.startNextBtn.addEventListener('click', () => {
      if (!syncGateState()) return;
      openArchiveConfirmBox();
    });
  }
  if (state.els.archiveCancelBtn) {
    state.els.archiveCancelBtn.addEventListener('click', () => {
      if (state.els.archiveConfirmBox) state.els.archiveConfirmBox.classList.add('hidden');
    });
  }
  if (state.els.archiveConfirmBtn) {
    state.els.archiveConfirmBtn.addEventListener('click', () => {
      if (!syncGateState()) return;
      handleConfirmArchiveAndNext();
    });
  }
  if (state.els.mgrRefreshBtn) {
    state.els.mgrRefreshBtn.addEventListener('click', () => {
      if (!syncGateState()) return;
      fetchPfManagerState({ silent: false });
    });
  }

  window.addEventListener('g4s:open-pf-export', () => {
    openPfExportView();
  });

  updateButtonsDisabled();
  renderManagerState();
}

export function openPfExportView() {
  const isAdmin = syncGateState();
  if (!isAdmin) return;

  if (state.els.monthInput && !state.els.monthInput.value) {
    state.els.monthInput.value = defaultMonthLabel();
  }

  const cached = state.data || loadCache();
  if (cached) {
    state.data = cached;
    renderData();
    fetchLivePfList({ silentIfCached: true });
  } else {
    renderData();
    fetchLivePfList({ silentIfCached: false });
  }
  fetchPfManagerState({ silent: true });
}

export function refreshPfExportLanguage() {
  renderData();
  renderManagerState();
}
