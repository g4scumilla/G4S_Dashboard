import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

interface AndroidBlobBridge {
  saveBase64File?: (dataUrl: string, fileName: string, mimeType: string) => void;
  downloadBase64File?: (dataUrl: string, fileName: string, mimeType: string) => void;
  shareText?: (title: string, text: string) => void;
}

interface AndroidAppPrintBridge {
  printPage?: (jobName: string) => void;
}

export interface PdfProgressTask {
  signal?: AbortSignal;
  isCancelled(): boolean;
  throwIfCancelled(): void;
  update(pct: number, detail?: string): void;
  finish(finalDetail?: string): void;
}

interface GlobalPdfProgressApi {
  start(opts?: { title?: string; detail?: string; initialPct?: number }): PdfProgressTask;
  isCancelled?: () => boolean;
}

function getAndroidBlobBridge(): AndroidBlobBridge | null {
  const w = window as unknown as { AndroidBlobBridge?: AndroidBlobBridge };
  return w.AndroidBlobBridge || null;
}

function getAndroidAppBridge(): AndroidAppPrintBridge | null {
  const w = window as unknown as { AndroidAppBridge?: AndroidAppPrintBridge };
  return w.AndroidAppBridge || null;
}

export function isAndroidApkBridgeActive(): boolean {
  return Boolean(getAndroidBlobBridge());
}

export function startPdfTask(title: string, detail = 'Preparing A4 PDF...'): PdfProgressTask {
  const w = window as unknown as { G4SPdfProgress?: GlobalPdfProgressApi };
  if (w.G4SPdfProgress && typeof w.G4SPdfProgress.start === 'function') {
    return w.G4SPdfProgress.start({ title, detail, initialPct: 8 });
  }
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  return {
    signal: ctrl?.signal,
    isCancelled: () => Boolean(ctrl?.signal?.aborted),
    throwIfCancelled: () => {
      if (ctrl?.signal?.aborted) {
        throw createAbortError();
      }
    },
    update: () => {},
    finish: () => {},
  };
}

export function createAbortError(message = 'PDF export cancelled'): Error {
  try {
    return new DOMException(message, 'AbortError');
  } catch {
    const err = new Error(message);
    err.name = 'AbortError';
    return err;
  }
}

export function isAbortError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'name' in err &&
      (err as { name?: string }).name === 'AbortError'
  );
}

export function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function assertNotAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

// ==================== NATIVE FAST CANVAS A4 PDF ENGINE ====================
const A4_PX_W = 1240; // 150 DPI A4 Portrait
const A4_PX_H = 1754;
const PAGE_MARGIN_X = 64;
const CONTENT_W = A4_PX_W - PAGE_MARGIN_X * 2;
const FONT_SANS = "'Plus Jakarta Sans', 'Hind Siliguri', 'Noto Sans Bengali', sans-serif";
const FONT_MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

let cachedLogoSrc = '';
let cachedLogoImg: HTMLImageElement | null = null;

async function ensureFontsAndLogo(logoSrc: string): Promise<HTMLImageElement | null> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 160)),
      ]);
    } catch {
      // Offline fallback: proceed immediately with system fonts
    }
  }

  if (!logoSrc) return null;
  if (cachedLogoImg && cachedLogoSrc === logoSrc && cachedLogoImg.complete) {
    return cachedLogoImg;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      cachedLogoSrc = logoSrc;
      cachedLogoImg = img;
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = logoSrc;
  });
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  font: string
): string[] {
  const clean = String(text ?? '').replace(/\r\n/g, '\n');
  if (!clean.trim()) return ['-'];
  ctx.font = font;
  const paragraphs = clean.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          current = '';
        }
        if (ctx.measureText(word).width <= maxWidth) {
          current = word;
        } else {
          // Break extra-long tokens (URLs / long IDs)
          let chunk = '';
          for (const ch of word) {
            if (ctx.measureText(chunk + ch).width <= maxWidth) {
              chunk += ch;
            } else {
              if (chunk) lines.push(chunk);
              chunk = ch;
            }
          }
          current = chunk;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines.length > 0 ? lines : ['-'];
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawA4PageBase(
  ctx: CanvasRenderingContext2D,
  logoImg: HTMLImageElement | null,
  subtitleBanner: string,
  pageNumber: number,
  totalPages: number,
  footerLeft: string
): number {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, A4_PX_W, A4_PX_H);

  // Subtle centered G4S watermark
  if (logoImg && logoImg.naturalWidth > 0) {
    ctx.save();
    ctx.globalAlpha = 0.055;
    const wmW = 390;
    const wmH = (logoImg.naturalHeight / logoImg.naturalWidth) * wmW;
    ctx.drawImage(logoImg, (A4_PX_W - wmW) / 2, (A4_PX_H - wmH) / 2, wmW, wmH);
    ctx.restore();
  }

  let y = 52;
  if (logoImg && logoImg.naturalWidth > 0) {
    const logoH = 56;
    const logoW = Math.round((logoImg.naturalWidth / logoImg.naturalHeight) * logoH);
    ctx.drawImage(logoImg, PAGE_MARGIN_X, y, logoW, logoH);
  } else {
    ctx.fillStyle = '#d91b24';
    ctx.font = `800 30px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('G4S', PAGE_MARGIN_X, y + 6);
  }

  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 22px ${FONT_SANS}`;
  ctx.fillText('IMPREST ACCOUNT, G4S CUMILLA BRANCH', A4_PX_W - PAGE_MARGIN_X, y + 4);

  ctx.fillStyle = '#64748b';
  ctx.font = `700 14px ${FONT_SANS}`;
  ctx.fillText('44/A, Judge Court Road, Cumilla -3500', A4_PX_W - PAGE_MARGIN_X, y + 34);

  y += 74;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAGE_MARGIN_X, y);
  ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, y);
  ctx.stroke();

  y += 14;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#334155';
  ctx.font = `800 16px ${FONT_SANS}`;
  ctx.fillText(subtitleBanner.toUpperCase(), A4_PX_W / 2, y);

  y += 28;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAGE_MARGIN_X, y);
  ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, y);
  ctx.stroke();

  // Footer on every page
  const footerY = A4_PX_H - 42;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PAGE_MARGIN_X, footerY - 12);
  ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, footerY - 12);
  ctx.stroke();

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#64748b';
  ctx.font = `600 13px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(footerLeft, PAGE_MARGIN_X, footerY);
  ctx.textAlign = 'right';
  ctx.fillText(`Page ${pageNumber} of ${totalPages}`, A4_PX_W - PAGE_MARGIN_X, footerY);

  return y + 18;
}

interface TableColumnSpec {
  label: string;
  width: number;
  align: 'left' | 'right' | 'center';
  mono?: boolean;
}

interface PreparedCell {
  lines: string[];
  color?: string;
  bold?: boolean;
  mono?: boolean;
}

interface PreparedTableRow {
  cells: PreparedCell[];
  height: number;
  bg?: string;
}

function drawTableHeaderRow(
  ctx: CanvasRenderingContext2D,
  y: number,
  cols: TableColumnSpec[]
): number {
  const rowH = 38;
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(PAGE_MARGIN_X, y, CONTENT_W, rowH);
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.25;
  ctx.strokeRect(PAGE_MARGIN_X, y, CONTENT_W, rowH);

  let x = PAGE_MARGIN_X;
  ctx.font = `800 13px ${FONT_SANS}`;
  ctx.fillStyle = '#1e293b';
  ctx.textBaseline = 'middle';

  cols.forEach((col, idx) => {
    if (idx > 0) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + rowH);
      ctx.stroke();
    }
    const pad = 10;
    ctx.textAlign = col.align;
    const tx =
      col.align === 'right'
        ? x + col.width - pad
        : col.align === 'center'
        ? x + col.width / 2
        : x + pad;
    ctx.fillText(col.label, tx, y + rowH / 2);
    x += col.width;
  });

  return y + rowH;
}

function drawPreparedTableRow(
  ctx: CanvasRenderingContext2D,
  y: number,
  cols: TableColumnSpec[],
  row: PreparedTableRow
): number {
  const h = row.height;
  if (row.bg) {
    ctx.fillStyle = row.bg;
    ctx.fillRect(PAGE_MARGIN_X, y, CONTENT_W, h);
  }
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.strokeRect(PAGE_MARGIN_X, y, CONTENT_W, h);

  let x = PAGE_MARGIN_X;
  const padX = 10;
  const padY = 9;
  const lineH = 19;

  cols.forEach((col, idx) => {
    if (idx > 0) {
      ctx.strokeStyle = '#cbd5e1';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + h);
      ctx.stroke();
    }
    const cell = row.cells[idx];
    const weight = cell?.bold ? '700' : '500';
    const fam = cell?.mono || col.mono ? FONT_MONO : FONT_SANS;
    ctx.font = `${weight} 13.5px ${fam}`;
    ctx.fillStyle = cell?.color || '#1e293b';
    ctx.textBaseline = 'top';
    ctx.textAlign = col.align;

    const tx =
      col.align === 'right'
        ? x + col.width - padX
        : col.align === 'center'
        ? x + col.width / 2
        : x + padX;

    const lines = cell?.lines || ['-'];
    lines.forEach((line, li) => {
      ctx.fillText(line, tx, y + padY + li * lineH);
    });
    x += col.width;
  });

  return y + h;
}

export interface LedgerPdfRowInput {
  date: string;
  trxId: string;
  col3: string;
  col4: string;
  cashIn: string;
  cashOut: string;
  balance: string;
}

export interface LedgerPdfOptions {
  logoSrc: string;
  periodStart: string;
  periodEnd: string;
  isMaster: boolean;
  staffMeta?: {
    name: string;
    desig: string;
    phone: string;
    rightLabel?: string;
  } | null;
  openingBalStr: string;
  rows: LedgerPdfRowInput[];
  totalInStr: string;
  totalOutStr: string;
  closingBalStr: string;
  signal?: AbortSignal;
  onProgress?: (pct: number, detail: string) => void;
}

export async function generateLedgerA4Pdf(opts: LedgerPdfOptions): Promise<jsPDF> {
  const {
    logoSrc,
    periodStart,
    periodEnd,
    isMaster,
    staffMeta,
    openingBalStr,
    rows,
    totalInStr,
    totalOutStr,
    closingBalStr,
    signal,
    onProgress,
  } = opts;

  assertNotAborted(signal);
  onProgress?.(10, 'Loading G4S template & fonts...');
  const logoImg = await ensureFontsAndLogo(logoSrc);
  assertNotAborted(signal);

  const canvas = document.createElement('canvas');
  canvas.width = A4_PX_W;
  canvas.height = A4_PX_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  const cols: TableColumnSpec[] = [
    { label: 'DATE', width: 112, align: 'left' },
    { label: 'TRXID', width: 118, align: 'left', mono: true },
    { label: isMaster ? 'PERSONNEL' : 'PURPOSE & MODE', width: 196, align: 'left' },
    { label: isMaster ? 'PURPOSE & DETAILS' : 'DETAILS / COMMENT', width: 254, align: 'left' },
    { label: 'DEPOSIT', width: 142, align: 'right' },
    { label: 'WITHDRAW', width: 142, align: 'right' },
    { label: isMaster ? 'C. BALANCE' : 'BALANCE', width: CONTENT_W - (112 + 118 + 196 + 254 + 142 + 142), align: 'right' },
  ];

  const padX = 10;
  const padY = 9;
  const lineH = 19;

  onProgress?.(20, `Formatting ${rows.length} ledger rows...`);
  const preparedRows: PreparedTableRow[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && i % 40 === 0) {
      assertNotAborted(signal);
      await yieldToUi();
    }
    const r = rows[i];
    const col3Lines = wrapTextLines(ctx, r.col3 || '-', cols[2].width - padX * 2, `600 13.5px ${FONT_SANS}`);
    const col4Lines = wrapTextLines(ctx, r.col4 || '-', cols[3].width - padX * 2, `500 13.5px ${FONT_SANS}`);
    const maxLines = Math.max(1, col3Lines.length, col4Lines.length);
    const height = padY * 2 + maxLines * lineH;

    preparedRows.push({
      height,
      bg: i % 2 === 1 ? '#f8fafc' : '#ffffff',
      cells: [
        { lines: [r.date || '-'], color: '#334155' },
        { lines: [r.trxId || '-'], color: '#334155', mono: true },
        { lines: col3Lines, color: '#0f172a', bold: isMaster },
        { lines: col4Lines, color: '#334155' },
        { lines: [r.cashIn || '-'], color: r.cashIn && r.cashIn !== '-' ? '#0f766e' : '#94a3b8', bold: Boolean(r.cashIn && r.cashIn !== '-') },
        { lines: [r.cashOut || '-'], color: r.cashOut && r.cashOut !== '-' ? '#be123c' : '#94a3b8', bold: Boolean(r.cashOut && r.cashOut !== '-') },
        { lines: [r.balance || '-'], color: isMaster ? '#0f172a' : '#1d4ed8', bold: true },
      ],
    });
  }

  assertNotAborted(signal);

  const page1TopY = 200;
  const pageNTopY = 200;
  const tableHeaderH = 38;
  const bottomSafeY = A4_PX_H - 72;
  const staffMetaH = !isMaster && staffMeta ? 96 : 0;
  const openingRowH = 36;
  const summaryBlockH = 128;

  // Paginate rows cleanly so no row ever splits across pages
  interface LedgerPageChunk {
    rows: PreparedTableRow[];
    isFirst: boolean;
    includeSummary: boolean;
  }
  const pages: LedgerPageChunk[] = [];
  let cursor = 0;
  let isFirst = true;

  if (preparedRows.length === 0) {
    pages.push({ rows: [], isFirst: true, includeSummary: true });
  } else {
    while (cursor < preparedRows.length) {
      const startY =
        (isFirst ? page1TopY + staffMetaH : pageNTopY) +
        tableHeaderH +
        (isFirst ? openingRowH : 0);
      let avail = bottomSafeY - startY;
      const chunk: PreparedTableRow[] = [];

      while (cursor < preparedRows.length) {
        const nextRow = preparedRows[cursor];
        if (chunk.length > 0 && avail < nextRow.height) {
          break;
        }
        avail -= nextRow.height;
        chunk.push(nextRow);
        cursor += 1;
      }

      const isLastData = cursor >= preparedRows.length;
      const canFitSummary = isLastData && avail >= summaryBlockH;
      pages.push({ rows: chunk, isFirst, includeSummary: canFitSummary });
      isFirst = false;

      if (isLastData && !canFitSummary) {
        pages.push({ rows: [], isFirst: false, includeSummary: true });
      }
    }
  }

  const totalPages = pages.length;
  const pdf = new jsPDF({
    unit: 'mm',
    format: 'a4',
    orientation: 'portrait',
    compress: true,
  });

  const subtitle = `STATEMENT PERIOD: ${periodStart} TO ${periodEnd}`;
  const footerLeft = isMaster ? 'G4S Cumilla Branch · Master Imprest Ledger' : `G4S Cumilla Branch · ${staffMeta?.name || 'Personal Ledger'}`;

  for (let p = 0; p < pages.length; p++) {
    assertNotAborted(signal);
    const pct = 28 + Math.round(((p + 1) / totalPages) * 64);
    onProgress?.(pct, `Rendering A4 Page ${p + 1} of ${totalPages}...`);

    const chunk = pages[p];
    let y = drawA4PageBase(ctx, logoImg, subtitle, p + 1, totalPages, footerLeft);

    if (chunk.isFirst && !isMaster && staffMeta) {
      ctx.fillStyle = '#f8fafc';
      drawRoundedRect(ctx, PAGE_MARGIN_X, y, CONTENT_W, 82, 10);
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 18px ${FONT_SANS}`;
      ctx.fillText(staffMeta.name, PAGE_MARGIN_X + 18, y + 14);

      ctx.fillStyle = '#475569';
      ctx.font = `700 13.5px ${FONT_SANS}`;
      ctx.fillText(
        staffMeta.desig || 'Personnel',
        PAGE_MARGIN_X + 18,
        y + 42
      );

      ctx.textAlign = 'right';
      ctx.fillStyle = '#64748b';
      ctx.font = `700 12.5px ${FONT_SANS}`;
      ctx.fillText(staffMeta.rightLabel || 'CONTACT', A4_PX_W - PAGE_MARGIN_X - 18, y + 16);
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 14.5px ${FONT_SANS}`;
      ctx.fillText(staffMeta.phone || '-', A4_PX_W - PAGE_MARGIN_X - 18, y + 40);

      y += 96;
    }

    if (chunk.isFirst || chunk.rows.length > 0) {
      y = drawTableHeaderRow(ctx, y, cols);
    }

    if (chunk.isFirst) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(PAGE_MARGIN_X, y, CONTENT_W, openingRowH);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.strokeRect(PAGE_MARGIN_X, y, CONTENT_W, openingRowH);

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#334155';
      ctx.font = `700 13.5px ${FONT_SANS}`;
      ctx.fillText(`Opening Balance as on ${periodStart}`, PAGE_MARGIN_X + 10, y + openingRowH / 2);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#1d4ed8';
      ctx.font = `800 13.5px ${FONT_SANS}`;
      ctx.fillText(openingBalStr, A4_PX_W - PAGE_MARGIN_X - 10, y + openingRowH / 2);
      y += openingRowH;

      if (preparedRows.length === 0) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(PAGE_MARGIN_X, y, CONTENT_W, 44);
        ctx.strokeStyle = '#cbd5e1';
        ctx.strokeRect(PAGE_MARGIN_X, y, CONTENT_W, 44);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#64748b';
        ctx.font = `600 14px ${FONT_SANS}`;
        ctx.fillText('No transactions recorded within this date range.', A4_PX_W / 2, y + 22);
        y += 44;
      }
    }

    for (const row of chunk.rows) {
      y = drawPreparedTableRow(ctx, y, cols, row);
    }

    if (chunk.includeSummary) {
      y += 22;
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(PAGE_MARGIN_X, y);
      ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, y);
      ctx.stroke();

      y += 18;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';

      ctx.fillStyle = '#0f766e';
      ctx.font = `700 15px ${FONT_SANS}`;
      ctx.fillText(`TOTAL DEPOSIT: ${totalInStr}`, A4_PX_W - PAGE_MARGIN_X, y);
      y += 24;

      ctx.fillStyle = '#be123c';
      ctx.fillText(`TOTAL WITHDRAW: ${totalOutStr}`, A4_PX_W - PAGE_MARGIN_X, y);
      y += 28;

      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAGE_MARGIN_X + CONTENT_W * 0.45, y);
      ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, y);
      ctx.stroke();

      y += 12;
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 18px ${FONT_SANS}`;
      ctx.fillText(
        `CLOSING BALANCE AS ON ${periodEnd}: ${closingBalStr}`,
        A4_PX_W - PAGE_MARGIN_X,
        y
      );
    }

    if (p > 0) pdf.addPage('a4', 'portrait');
    const imgData = canvas.toDataURL('image/jpeg', 0.93);
    pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');

    await yieldToUi();
  }

  assertNotAborted(signal);
  onProgress?.(95, 'Finalizing A4 PDF file...');
  return pdf;
}

export interface SummaryPdfStaffRow {
  sl: number;
  name: string;
  desig: string;
  phone: string;
  balanceStr: string;
  isPositive: boolean;
}

export async function generateSummaryA4Pdf(opts: {
  logoSrc: string;
  dateStr: string;
  rows: SummaryPdfStaffRow[];
  centralBalanceStr: string;
  signal?: AbortSignal;
  onProgress?: (pct: number, detail: string) => void;
}): Promise<jsPDF> {
  const { logoSrc, dateStr, rows, centralBalanceStr, signal, onProgress } = opts;

  assertNotAborted(signal);
  onProgress?.(12, 'Loading G4S template & fonts...');
  const logoImg = await ensureFontsAndLogo(logoSrc);
  assertNotAborted(signal);

  const canvas = document.createElement('canvas');
  canvas.width = A4_PX_W;
  canvas.height = A4_PX_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  const cols: TableColumnSpec[] = [
    { label: 'SL', width: 58, align: 'center' },
    { label: 'PERSONNEL NAME', width: 348, align: 'left' },
    { label: 'DESIGNATION', width: 250, align: 'left' },
    { label: 'CONTACT', width: 240, align: 'left' },
    { label: 'CURRENT BALANCE', width: CONTENT_W - (58 + 348 + 250 + 240), align: 'right' },
  ];

  const padX = 10;
  const padY = 9;
  const lineH = 19;

  onProgress?.(24, `Formatting ${rows.length} staff accounts...`);
  const preparedRows: PreparedTableRow[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && i % 40 === 0) {
      assertNotAborted(signal);
      await yieldToUi();
    }
    const r = rows[i];
    const nameLines = wrapTextLines(ctx, r.name || '-', cols[1].width - padX * 2, `700 13.5px ${FONT_SANS}`);
    const desigLines = wrapTextLines(ctx, r.desig || '-', cols[2].width - padX * 2, `500 13.5px ${FONT_SANS}`);
    const phoneLines = wrapTextLines(ctx, r.phone || '-', cols[3].width - padX * 2, `500 13.5px ${FONT_SANS}`);
    const maxLines = Math.max(1, nameLines.length, desigLines.length, phoneLines.length);
    const height = padY * 2 + maxLines * lineH;

    preparedRows.push({
      height,
      bg: i % 2 === 1 ? '#f8fafc' : '#ffffff',
      cells: [
        { lines: [String(r.sl)], color: '#334155' },
        { lines: nameLines, color: '#0f172a', bold: true },
        { lines: desigLines, color: '#334155' },
        { lines: phoneLines, color: '#334155' },
        { lines: [r.balanceStr], color: r.isPositive ? '#0f766e' : '#be123c', bold: true },
      ],
    });
  }

  assertNotAborted(signal);

  const pageTopY = 200;
  const tableHeaderH = 38;
  const bottomSafeY = A4_PX_H - 72;
  const summaryFooterH = 72;

  const pages: { rows: PreparedTableRow[]; includeTotal: boolean }[] = [];
  let cursor = 0;

  if (preparedRows.length === 0) {
    pages.push({ rows: [], includeTotal: true });
  } else {
    while (cursor < preparedRows.length) {
      let avail = bottomSafeY - (pageTopY + tableHeaderH);
      const chunk: PreparedTableRow[] = [];
      while (cursor < preparedRows.length) {
        const next = preparedRows[cursor];
        if (chunk.length > 0 && avail < next.height) break;
        avail -= next.height;
        chunk.push(next);
        cursor += 1;
      }
      const isLast = cursor >= preparedRows.length;
      const canFitTotal = isLast && avail >= summaryFooterH;
      pages.push({ rows: chunk, includeTotal: canFitTotal });
      if (isLast && !canFitTotal) {
        pages.push({ rows: [], includeTotal: true });
      }
    }
  }

  const totalPages = pages.length;
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const subtitle = `PERSONNEL & CENTRAL BALANCE SUMMARY AS ON ${dateStr}`;

  for (let p = 0; p < pages.length; p++) {
    assertNotAborted(signal);
    const pct = 30 + Math.round(((p + 1) / totalPages) * 62);
    onProgress?.(pct, `Rendering A4 Page ${p + 1} of ${totalPages}...`);

    const chunk = pages[p];
    let y = drawA4PageBase(ctx, logoImg, subtitle, p + 1, totalPages, 'G4S Cumilla Branch · Balance Summary');

    if (chunk.rows.length > 0 || p === 0) {
      y = drawTableHeaderRow(ctx, y, cols);
    }

    for (const row of chunk.rows) {
      y = drawPreparedTableRow(ctx, y, cols, row);
    }

    if (chunk.includeTotal) {
      y += 20;
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(PAGE_MARGIN_X, y);
      ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, y);
      ctx.stroke();

      y += 18;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 18px ${FONT_SANS}`;
      ctx.fillText(`TOTAL CENTRAL BALANCE: ${centralBalanceStr}`, A4_PX_W - PAGE_MARGIN_X, y);
    }

    if (p > 0) pdf.addPage('a4', 'portrait');
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    await yieldToUi();
  }

  assertNotAborted(signal);
  onProgress?.(95, 'Finalizing A4 PDF file...');
  return pdf;
}

export async function generateOfficerA4Pdf(opts: {
  logoSrc: string;
  dateStr: string;
  periodStart?: string;
  periodEnd?: string;
  staffName: string;
  desig: string;
  openingBalStr?: string;
  balanceStr: string;
  totalInStr: string;
  totalOutStr: string;
  rows: Array<{
    date: string;
    trxId: string;
    col3?: string;
    col4?: string;
    cat: string;
    note: string;
    cashIn: string;
    cashOut: string;
    balance: string;
  }>;
  signal?: AbortSignal;
  onProgress?: (pct: number, detail: string) => void;
}): Promise<jsPDF> {
  const {
    logoSrc,
    dateStr,
    periodStart,
    periodEnd,
    staffName,
    desig,
    openingBalStr,
    balanceStr,
    totalInStr,
    totalOutStr,
    rows,
    signal,
    onProgress,
  } = opts;

  return generateLedgerA4Pdf({
    logoSrc,
    periodStart: periodStart || (rows.length > 0 ? rows[0].date : dateStr),
    periodEnd: periodEnd || dateStr,
    isMaster: false,
    staffMeta: {
      name: staffName,
      desig: desig || 'Officer',
      phone: balanceStr,
      rightLabel: 'CURRENT BALANCE',
    },
    openingBalStr: openingBalStr || 'BDT 0.00',
    rows: rows.map((r) => ({
      date: r.date,
      trxId: r.trxId,
      col3: r.col3 ?? (r.cat || '-'),
      col4: r.col4 ?? (r.note || '-'),
      cashIn: r.cashIn,
      cashOut: r.cashOut,
      balance: r.balance,
    })),
    totalInStr,
    totalOutStr,
    closingBalStr: balanceStr,
    signal,
    onProgress,
  });
}

export interface MemoRenderOptions {
  logoSrc: string;
  isStaff: boolean;
  headerLeft: string;
  headerRight: string;
  rows: Array<{
    label: string;
    sublabel?: string;
    value: string;
    valueColor?: string;
    bold?: boolean;
    highlight?: boolean;
  }>;
  format: 'pdf' | 'png';
  signal?: AbortSignal;
  onProgress?: (pct: number, detail: string) => void;
}

export async function generateMemoCanvas(opts: MemoRenderOptions): Promise<HTMLCanvasElement> {
  const { logoSrc, headerLeft, headerRight, rows, format, signal, onProgress } = opts;

  assertNotAborted(signal);
  onProgress?.(20, 'Loading G4S memo layout...');
  const logoImg = await ensureFontsAndLogo(logoSrc);
  assertNotAborted(signal);

  const width = format === 'pdf' ? A4_PX_W : 960;
  const padX = format === 'pdf' ? 96 : 44;
  const cardW = width - padX * 2;
  const keyColW = Math.round(cardW * 0.31);
  const valColW = cardW - keyColW - 44;

  // Measure card content first using temporary context
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) throw new Error('Canvas 2D unavailable');

  const measuredRows = rows.map((r) => {
    const valLines = wrapTextLines(
      mCtx,
      r.value || '-',
      valColW,
      `${r.bold ? '800' : '600'} 20px ${FONT_SANS}`
    );
    const labelLines = wrapTextLines(mCtx, r.label, keyColW - 14, `700 18px ${FONT_SANS}`);
    const minSub = r.sublabel ? 24 : 0;
    const textH = Math.max(labelLines.length * 26 + minSub, valLines.length * 28);
    const rowH = Math.max(54, textH + 24);
    return { ...r, valLines, labelLines, rowH };
  });

  const cardBodyH = measuredRows.reduce((acc, r) => acc + r.rowH, 0);
  const cardHeaderH = 52;
  const headerAreaH = 260;
  const totalCardH = cardHeaderH + cardBodyH;

  const height =
    format === 'pdf'
      ? Math.max(A4_PX_H, headerAreaH + totalCardH + 140)
      : Math.max(760, headerAreaH + totalCardH + 90);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  onProgress?.(60, 'Rendering memo document...');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Subtle watermark
  if (logoImg && logoImg.naturalWidth > 0) {
    ctx.save();
    ctx.globalAlpha = 0.055;
    const wmW = format === 'pdf' ? 360 : 280;
    const wmH = (logoImg.naturalHeight / logoImg.naturalWidth) * wmW;
    ctx.drawImage(logoImg, (width - wmW) / 2, (height - wmH) / 2, wmW, wmH);
    ctx.restore();
  }

  // Center vertically inside A4 page
  const blockTotalH = 210 + totalCardH;
  let y = format === 'pdf' ? Math.max(72, Math.round((height - blockTotalH) / 2)) : 46;

  if (logoImg && logoImg.naturalWidth > 0) {
    const logoH = 58;
    const logoW = Math.round((logoImg.naturalWidth / logoImg.naturalHeight) * logoH);
    ctx.drawImage(logoImg, padX, y, logoW, logoH);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 22px ${FONT_SANS}`;
  ctx.fillText('IMPREST ACCOUNT, G4S CUMILLA BRANCH', width - padX, y + 4);
  ctx.fillStyle = '#64748b';
  ctx.font = `700 14px ${FONT_SANS}`;
  ctx.fillText('44/A, Judge Court Road, Cumilla -3500', width - padX, y + 34);

  y += 78;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(width - padX, y);
  ctx.stroke();

  y += 22;
  // Pill Title Badge
  const badgeW = 320;
  const badgeH = 44;
  ctx.fillStyle = '#f1f5f9';
  drawRoundedRect(ctx, (width - badgeW) / 2, y, badgeW, badgeH, 8);
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#334155';
  ctx.font = `800 16px ${FONT_SANS}`;
  ctx.fillText('LAST TRANSACTION UPDATE', width / 2, y + badgeH / 2);

  y += badgeH + 34;

  // Main Card
  ctx.fillStyle = '#ffffff';
  drawRoundedRect(ctx, padX, y, cardW, totalCardH, 14);
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Card header
  ctx.save();
  drawRoundedRect(ctx, padX, y, cardW, totalCardH, 14);
  ctx.clip();
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(padX, y, cardW, cardHeaderH);
  ctx.restore();

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(padX, y + cardHeaderH);
  ctx.lineTo(padX + cardW, y + cardHeaderH);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#2563eb';
  ctx.font = `700 17px ${FONT_MONO}`;
  ctx.fillText(headerLeft, padX + 20, y + cardHeaderH / 2);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#334155';
  ctx.fillText(headerRight, padX + cardW - 20, y + cardHeaderH / 2);

  let ry = y + cardHeaderH;
  measuredRows.forEach((row, idx) => {
    if (row.highlight) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(padX + 1, ry, cardW - 2, row.rowH);
    }
    if (idx < measuredRows.length - 1) {
      ctx.strokeStyle = '#f1f5f9';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(padX + 16, ry + row.rowH);
      ctx.lineTo(padX + cardW - 16, ry + row.rowH);
      ctx.stroke();
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = row.highlight ? '#2563eb' : '#64748b';
    ctx.font = `700 17.5px ${FONT_SANS}`;
    row.labelLines.forEach((l, li) => {
      ctx.fillText(l, padX + 20, ry + 13 + li * 25);
    });
    if (row.sublabel) {
      ctx.fillStyle = '#64748b';
      ctx.font = `600 13.5px ${FONT_SANS}`;
      ctx.fillText(row.sublabel, padX + 20, ry + 14 + row.labelLines.length * 24);
    }

    ctx.fillStyle = row.valueColor || '#0f172a';
    ctx.font = `${row.bold ? '800' : '600'} 19px ${FONT_SANS}`;
    row.valLines.forEach((l, li) => {
      ctx.fillText(l, padX + keyColW + 24, ry + 13 + li * 27);
    });

    ry += row.rowH;
  });

  await yieldToUi();
  assertNotAborted(signal);
  onProgress?.(90, 'Finalizing file...');
  return canvas;
}

export async function generateMemoA4Pdf(opts: Omit<MemoRenderOptions, 'format'>): Promise<jsPDF> {
  const canvas = await generateMemoCanvas({ ...opts, format: 'pdf' });
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const imgData = canvas.toDataURL('image/jpeg', 0.94);
  pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
  return pdf;
}

// ==================== LEGACY HTML2CANVAS HELPERS (PRESERVED) ====================
export function stripModernCssColors(cssText: string): string {
  const regex = /(oklch|oklab|color-mix)\(/g;
  let result = '';
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(cssText)) !== null) {
    const start = match.index;
    result += cssText.slice(lastIdx, start);
    let i = start + match[0].length;
    let depth = 1;
    while (i < cssText.length && depth > 0) {
      if (cssText[i] === '(') depth++;
      else if (cssText[i] === ')') depth--;
      i++;
    }
    const expr = cssText.slice(start, i);
    if (expr.includes('--color-white') && expr.includes('10%')) {
      result += 'rgba(255, 255, 255, 0.1)';
    } else if (expr.includes('--color-white') && expr.includes('90%')) {
      result += 'rgba(255, 255, 255, 0.9)';
    } else if (expr.includes('--color-yellow-300')) {
      result += 'rgba(253, 224, 71, 0.3)';
    } else if (expr.includes('--color-emerald-50')) {
      result += 'rgba(236, 253, 245, 0.4)';
    } else if (expr.includes('currentcolor')) {
      result += 'rgba(100, 116, 139, 0.5)';
    } else {
      result += '#334155';
    }
    lastIdx = i;
    regex.lastIndex = i;
  }

  result += cssText.slice(lastIdx);
  return result;
}

export async function ensureHtml2CanvasSafeStyles(): Promise<void> {
  try {
    const styleEls = Array.from(document.querySelectorAll('style'));
    for (const styleEl of styleEls) {
      const txt = styleEl.textContent || '';
      if (txt.includes('oklch(') || txt.includes('oklab(') || txt.includes('color-mix(')) {
        styleEl.textContent = stripModernCssColors(txt);
      }
    }

    const linkEls = Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')
    );
    for (const linkEl of linkEls) {
      const href = linkEl.getAttribute('href') || '';
      if (!href || href.startsWith('https://fonts.googleapis.com')) continue;
      try {
        const res = await fetch(href);
        if (res.ok) {
          const cssText = await res.text();
          if (
            cssText.includes('oklch(') ||
            cssText.includes('oklab(') ||
            cssText.includes('color-mix(')
          ) {
            const safeCss = stripModernCssColors(cssText);
            const inlineStyle = document.createElement('style');
            inlineStyle.textContent = safeCss;
            linkEl.parentNode?.insertBefore(inlineStyle, linkEl);
            linkEl.remove();
          }
        }
      } catch {
        // Ignore fetch failure on file:// protocol
      }
    }
  } catch (e) {
    console.warn('Style sanitization warning:', e);
  }
}

export async function renderElementToCanvas(
  element: HTMLElement,
  windowWidth = 794
): Promise<HTMLCanvasElement> {
  await ensureHtml2CanvasSafeStyles();
  return html2canvas(element, {
    scale: 1.6,
    useCORS: true,
    allowTaint: true,
    backgroundColor: '#ffffff',
    windowWidth,
    logging: false,
    onclone: (clonedDoc) => {
      const brimpRoot = clonedDoc.getElementById('brimp-root');
      if (brimpRoot) {
        brimpRoot.setAttribute('data-theme', 'light');
      }
      const portalLayers = Array.from(
        clonedDoc.querySelectorAll<HTMLElement>('.brimp-portal-layer')
      );
      for (const layer of portalLayers) {
        layer.setAttribute('data-theme', 'light');
      }
      const stages = Array.from(
        clonedDoc.querySelectorAll<HTMLElement>('.summary-pdf-stage, .report-pdf-stage')
      );
      for (const stage of stages) {
        stage.style.left = '0';
        stage.style.top = '0';
        stage.style.position = 'static';
        stage.style.zIndex = 'auto';
      }
      const styles = Array.from(clonedDoc.querySelectorAll('style'));
      for (const s of styles) {
        if (s.textContent) {
          s.textContent = stripModernCssColors(s.textContent);
        }
      }
    },
  });
}

export function canvasToPdf(canvas: HTMLCanvasElement, marginMm = 0): jsPDF {
  const imgData = canvas.toDataURL('image/jpeg', 0.94);
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const pageWidth = pdf.internal.pageSize.getWidth() - marginMm * 2;
  const pageHeight = (canvas.height * pageWidth) / canvas.width;
  pdf.addImage(imgData, 'JPEG', marginMm, marginMm, pageWidth, pageHeight, undefined, 'FAST');
  return pdf;
}

export function canvasToA4Pdf(canvas: HTMLCanvasElement, marginMm = 10): jsPDF {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const contentWidthMm = pdf.internal.pageSize.getWidth() - marginMm * 2;
  const contentHeightMm = pdf.internal.pageSize.getHeight() - marginMm * 2;
  const scaledHeightMm = (canvas.height * contentWidthMm) / canvas.width;

  if (scaledHeightMm <= contentHeightMm + 0.5) {
    const imgData = canvas.toDataURL('image/jpeg', 0.94);
    pdf.addImage(imgData, 'JPEG', marginMm, marginMm, contentWidthMm, scaledHeightMm, undefined, 'FAST');
    return pdf;
  }

  const pageSlicePx = Math.max(
    1,
    Math.floor((contentHeightMm * canvas.width) / contentWidthMm)
  );
  let yOffsetPx = 0;
  let pageIndex = 0;

  while (yOffsetPx < canvas.height) {
    const sliceHeightPx = Math.min(pageSlicePx, canvas.height - yOffsetPx);
    const sliceCanvas = document.createElement('canvas');
    sliceCanvas.width = canvas.width;
    sliceCanvas.height = sliceHeightPx;
    const ctx = sliceCanvas.getContext('2d');
    if (!ctx) break;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
    ctx.drawImage(
      canvas,
      0,
      yOffsetPx,
      canvas.width,
      sliceHeightPx,
      0,
      0,
      canvas.width,
      sliceHeightPx
    );

    if (pageIndex > 0) pdf.addPage('a4', 'portrait');
    const sliceHeightMm = (sliceHeightPx * contentWidthMm) / canvas.width;
    pdf.addImage(
      sliceCanvas.toDataURL('image/jpeg', 0.94),
      'JPEG',
      marginMm,
      marginMm,
      contentWidthMm,
      sliceHeightMm,
      undefined,
      'FAST'
    );

    yOffsetPx += sliceHeightPx;
    pageIndex += 1;
  }

  return pdf;
}

export function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode file data URI'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

export function downloadDataUri(dataUri: string, filename: string): void {
  try {
    const link = document.createElement('a');
    link.href = dataUri;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } catch (e) {
    console.warn('Data URI download fallback failed:', e);
  }
}

export function downloadBlobInBrowser(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}

export async function shareFileSmart(options: {
  blob?: Blob;
  dataUri?: string;
  filename: string;
  mimeType: string;
  title?: string;
  text?: string;
}): Promise<'shared' | 'saved' | 'cancelled'> {
  const { blob, dataUri, filename, mimeType, title, text } = options;
  const androidBridge = getAndroidBlobBridge();

  if (androidBridge && typeof androidBridge.saveBase64File === 'function') {
    const encoded = dataUri || (blob ? await blobToDataUri(blob) : '');
    if (encoded) {
      androidBridge.saveBase64File(encoded, filename, mimeType);
      return 'shared';
    }
  }

  let fileBlob = blob;
  if (!fileBlob && dataUri) {
    const res = await fetch(dataUri);
    fileBlob = await res.blob();
  }

  if (fileBlob) {
    try {
      const file = new File([fileBlob], filename, { type: mimeType });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: title || filename,
          text: text || title || filename,
        });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
    }
    downloadBlobInBrowser(fileBlob, filename);
    return 'saved';
  }

  if (dataUri) {
    downloadDataUri(dataUri, filename);
    return 'saved';
  }
  return 'cancelled';
}

export async function downloadFileSmart(options: {
  blob?: Blob;
  dataUri?: string;
  filename: string;
  mimeType: string;
}): Promise<'downloaded' | 'shared'> {
  const { blob, dataUri, filename, mimeType } = options;
  const androidBridge = getAndroidBlobBridge();

  if (androidBridge) {
    const encoded = dataUri || (blob ? await blobToDataUri(blob) : '');
    if (encoded) {
      if (typeof androidBridge.downloadBase64File === 'function') {
        androidBridge.downloadBase64File(encoded, filename, mimeType);
        return 'downloaded';
      }
      if (typeof androidBridge.saveBase64File === 'function') {
        androidBridge.saveBase64File(encoded, filename, mimeType);
        return 'shared';
      }
    }
  }

  if (blob) {
    downloadBlobInBrowser(blob, filename);
    return 'downloaded';
  }
  if (dataUri) {
    downloadDataUri(dataUri, filename);
    return 'downloaded';
  }
  return 'downloaded';
}

export async function shareTextSmart(
  title: string,
  text: string
): Promise<'shared' | 'copied' | 'cancelled'> {
  const cleanText = text.trim();
  if (!cleanText) return 'cancelled';

  const androidBridge = getAndroidBlobBridge();
  if (androidBridge && typeof androidBridge.shareText === 'function') {
    androidBridge.shareText(title, cleanText);
    return 'shared';
  }

  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text: cleanText });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }

  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    await navigator.clipboard.writeText(cleanText);
    return 'copied';
  }

  const ta = document.createElement('textarea');
  ta.value = cleanText;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
  return 'copied';
}

export function triggerAndroidPrint(
  mode: 'printing-memo' | 'printing-report' | 'printing-summary',
  jobName?: string
) {
  document.body.classList.add(mode);
  const appBridge = getAndroidAppBridge();
  setTimeout(() => {
    if (appBridge && typeof appBridge.printPage === 'function') {
      appBridge.printPage(jobName || 'G4S_BRIMP_Document');
    } else {
      window.print();
    }
    setTimeout(() => {
      document.body.classList.remove(mode);
    }, 1500);
  }, 150);
}
