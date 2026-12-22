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
  loading: false,
  exporting: false,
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
  if (state.els.excelBtn) state.els.excelBtn.disabled = disabled;
  if (state.els.csvBtn) state.els.csvBtn.disabled = disabled;
  if (state.els.pdfBtn) state.els.pdfBtn.disabled = disabled;
  if (state.els.refreshBtn) state.els.refreshBtn.disabled = state.loading;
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
        ? tr('pfexp.loading', 'Loading List tab from Google Sheet...')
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
    showBanner('info', tr('pfexp.loading', 'Loading List tab from Google Sheet...'));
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
      ? tr('pfexp.deployHint', 'Push this update to GitHub so Apps Script auto-deploys, then tap Refresh.')
      : rawMsg || tr('pfexp.loadFailed', 'Could not load List tab. Check internet and try again.');
    showBanner('error', hint);
  } finally {
    state.loading = false;
    updateButtonsDisabled();
  }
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

function handleExportCsv() {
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
  downloadBlob(blob, fileName, 'text/csv');
  showBanner('success', `${tr('pfexp.exportedCsv', 'Downloaded CSV')}: ${fileName}`);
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
  wb.creator = 'G4S Cumilla Portal';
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

async function handleExportExcel() {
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
      showBanner('info', tr('pfexp.xlsxFallback', 'Excel library unavailable offline — downloading CSV instead.'));
      handleExportCsv();
      return;
    }

    downloadBlob(blob, fileName, mime);
    showBanner('success', `${tr('pfexp.exportedExcel', 'Downloaded Excel')}: ${fileName}`);
  } finally {
    state.exporting = false;
  }
}

async function handleExportPdf() {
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
    ? pdfProg.start({ title: 'PF Inclusion List PDF', detail: 'Preparing A4 layout...', initialPct: 8 })
    : null;

  try {
    if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
    if (pdfTask) pdfTask.throwIfCancelled();

    const { jsPDF } = window.jspdf;
    const month = getReportMonth();
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });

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
      if (idx > 0 && idx % 20 === 0) {
        if (pdfTask) {
          pdfTask.throwIfCancelled();
          const pct = 14 + Math.round((idx / totalRows) * 70);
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
    if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();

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
    downloadBlob(pdfBlob, fileName, 'application/pdf');
    showBanner('success', `${tr('pfexp.exportedPdf', 'Downloaded PDF')}: ${fileName}`);
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    showBanner('error', (err && err.message) || tr('pfexp.pdfFailed', 'Could not generate PDF.'));
  } finally {
    if (pdfTask && !pdfTask.isCancelled()) pdfTask.finish();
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
    excelBtn: $('pfexp-excel-btn'),
    csvBtn: $('pfexp-csv-btn'),
    pdfBtn: $('pfexp-pdf-btn'),
    statSubmitted: $('pfexp-stat-submitted'),
    statSlots: $('pfexp-stat-slots'),
    statMonth: $('pfexp-stat-month'),
    statSource: $('pfexp-stat-source'),
    updatedMeta: $('pfexp-updated-meta'),
    tableWrap: $('pfexp-table-wrap'),
    emptyNote: $('pfexp-empty-note')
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
    });
  }
  if (state.els.excelBtn) state.els.excelBtn.addEventListener('click', handleExportExcel);
  if (state.els.csvBtn) state.els.csvBtn.addEventListener('click', handleExportCsv);
  if (state.els.pdfBtn) state.els.pdfBtn.addEventListener('click', handleExportPdf);

  window.addEventListener('g4s:open-pf-export', () => {
    openPfExportView();
  });

  updateButtonsDisabled();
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
}

export function refreshPfExportLanguage() {
  renderData();
}
