import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { toBanglaDigits } from './brimpMatch';

export const DASHBOARD_LIVE_URL = 'https://g4scumilla.vercel.app';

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
const FONT_SANS = "'Plus Jakarta Sans', 'Noto Sans Bengali', 'Hind Siliguri', sans-serif";
const FONT_MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

let cachedLogoSrc = '';
let cachedLogoImg: HTMLImageElement | null = null;
let cachedQrDataUrl = '';
let cachedQrImg: HTMLImageElement | null = null;

export async function getDashboardQrDataUrl(): Promise<string> {
  if (cachedQrDataUrl) return cachedQrDataUrl;
  cachedQrDataUrl = await QRCode.toDataURL(DASHBOARD_LIVE_URL, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 256,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
  return cachedQrDataUrl;
}

async function ensureDashboardQrImage(): Promise<HTMLImageElement | null> {
  if (cachedQrImg && cachedQrImg.complete && cachedQrImg.naturalWidth > 0) {
    return cachedQrImg;
  }
  try {
    const dataUrl = await getDashboardQrDataUrl();
    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        cachedQrImg = img;
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    });
  } catch {
    return null;
  }
}

async function ensureFontsAndLogo(logoSrc: string): Promise<HTMLImageElement | null> {
  if (typeof document !== 'undefined' && document.fonts) {
    try {
      await Promise.race([
        Promise.allSettled([
          document.fonts.ready,
          document.fonts.load("400 16px 'Noto Sans Bengali'", 'বাংলা'),
          document.fonts.load("500 16px 'Noto Sans Bengali'", 'বাংলা'),
          document.fonts.load("600 16px 'Noto Sans Bengali'", 'বাংলা'),
          document.fonts.load("700 16px 'Noto Sans Bengali'", 'বাংলা'),
          document.fonts.load("800 16px 'Noto Sans Bengali'", 'বাংলা'),
          document.fonts.load("600 16px 'Plus Jakarta Sans'", 'G4S'),
          document.fonts.load("800 16px 'Plus Jakarta Sans'", 'G4S'),
        ]),
        new Promise((resolve) => setTimeout(resolve, 1500)),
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
  qrImg: HTMLImageElement | null,
  docTitle: string,
  subtitleBanner: string,
  pageNumber: number,
  totalPages: number,
  printDateLabel: string,
  bangla = false
): number {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, A4_PX_W, A4_PX_H);

  // Subtle centered G4S watermark
  if (logoImg && logoImg.naturalWidth > 0) {
    ctx.save();
    ctx.globalAlpha = 0.035;
    const wmW = 390;
    const wmH = (logoImg.naturalHeight / logoImg.naturalWidth) * wmW;
    ctx.drawImage(logoImg, (A4_PX_W - wmW) / 2, (A4_PX_H - wmH) / 2, wmW, wmH);
    ctx.restore();
  }

  // Memo-style centered Top Header: Logo + Branch Name & Address side-by-side centered
  const centerX = A4_PX_W / 2;
  const branchName = bangla
    ? 'জি৪এস কুমিল্লা শাখা · ইমপ্রেস্ট'
    : 'G4S CUMILLA BRANCH · IMPREST';
  const branchAddr = bangla
    ? '৪৪/এ, জজ কোর্ট রোড, কুমিল্লা -৩৫০০'
    : '44/A, Judge Court Road, Cumilla -3500';

  let y = 46;
  if (logoImg && logoImg.naturalWidth > 0) {
    const logoH = 52;
    const logoW = Math.round((logoImg.naturalWidth / logoImg.naturalHeight) * logoH);
    ctx.font = `800 22px ${FONT_SANS}`;
    const titleW = ctx.measureText(branchName).width;
    ctx.font = `600 14px ${FONT_SANS}`;
    const addrW = ctx.measureText(branchAddr).width;
    const textBlockW = Math.max(titleW, addrW);
    const gap = 16;
    const groupW = logoW + gap + textBlockW;
    const groupX = Math.max(PAGE_MARGIN_X, Math.round(centerX - groupW / 2));

    ctx.drawImage(logoImg, groupX, y, logoW, logoH);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 22px ${FONT_SANS}`;
    ctx.fillText(branchName, groupX + logoW + gap, y + 2);

    ctx.fillStyle = '#334155';
    ctx.font = `600 14px ${FONT_SANS}`;
    ctx.fillText(branchAddr, groupX + logoW + gap, y + 30);
  } else {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 22px ${FONT_SANS}`;
    ctx.fillText(branchName, centerX, y);
    ctx.fillStyle = '#334155';
    ctx.font = `600 14px ${FONT_SANS}`;
    ctx.fillText(branchAddr, centerX, y + 28);
  }

  y += 66;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 19px ${FONT_SANS}`;
  ctx.fillText(docTitle, centerX, y);

  y += 28;
  ctx.fillStyle = '#1e293b';
  ctx.font = `600 14.5px ${FONT_SANS}`;
  ctx.fillText(subtitleBanner, centerX, y);

  y += 26;
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAGE_MARGIN_X, y);
  ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, y);
  ctx.stroke();

  // Bottom Footer: QR Code + Web Note + System Note + Print Date (old footer removed, adequate top spacing)
  const footerDividerY = A4_PX_H - 138;
  const footerContentY = A4_PX_H - 120;

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(PAGE_MARGIN_X, footerDividerY);
  ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, footerDividerY);
  ctx.stroke();

  drawA4QrFooterBlock(ctx, qrImg, PAGE_MARGIN_X, footerContentY, printDateLabel, bangla);

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#475569';
  ctx.font = `600 12px ${FONT_SANS}`;
  ctx.textAlign = 'right';
  ctx.fillText(
    bangla
      ? `পৃষ্ঠা ${toBanglaDigits(pageNumber)} / ${toBanglaDigits(totalPages)}`
      : `Page ${pageNumber} of ${totalPages}`,
    A4_PX_W - PAGE_MARGIN_X,
    footerContentY + 61
  );

  return y + 18;
}

function drawA4QrFooterBlock(
  ctx: CanvasRenderingContext2D,
  qrImg: HTMLImageElement | null,
  x: number,
  y: number,
  printDateLabel: string,
  bangla: boolean
) {
  const qrSize = 72;
  const qrPad = 5;
  const qrBoxSize = qrSize + qrPad * 2;

  if (qrImg && qrImg.naturalWidth > 0) {
    ctx.fillStyle = '#ffffff';
    drawRoundedRect(ctx, x, y, qrBoxSize, qrBoxSize, 6);
    ctx.fill();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.drawImage(qrImg, x + qrPad, y + qrPad, qrSize, qrSize);
  }

  const textX = qrImg && qrImg.naturalWidth > 0 ? x + qrBoxSize + 16 : x;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  ctx.fillStyle = '#0f172a';
  ctx.font = `700 13px ${FONT_SANS}`;
  ctx.fillText(
    bangla
      ? 'লাইভ বিস্তারিত দেখতে স্ক্যান বা ভিজিট করুন:'
      : 'Scan or visit for live account details:',
    textX,
    y + 2
  );

  ctx.fillStyle = '#1d4ed8';
  ctx.font = `700 13px ${FONT_SANS}`;
  ctx.fillText(DASHBOARD_LIVE_URL, textX, y + 22);

  ctx.fillStyle = '#1e293b';
  ctx.font = `600 12px ${FONT_SANS}`;
  ctx.fillText(
    bangla
      ? 'এই রসিদটি জি৪এস কুমিল্লা ইমপ্রেস্ট সিস্টেম থেকে তৈরি।'
      : 'Generated automatically by G4S Cumilla Imprest System.',
    textX,
    y + 42
  );

  if (printDateLabel) {
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.fillText(printDateLabel, textX, y + 61);
  }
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
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(PAGE_MARGIN_X, y, CONTENT_W, rowH);
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.25;
  ctx.strokeRect(PAGE_MARGIN_X, y, CONTENT_W, rowH);

  let x = PAGE_MARGIN_X;
  ctx.font = `800 13px ${FONT_SANS}`;
  ctx.fillStyle = '#0f172a';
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
  ctx.strokeStyle = '#94a3b8';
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
    const weight = cell?.bold ? '700' : '600';
    const fam = cell?.mono || col.mono ? FONT_MONO : FONT_SANS;
    ctx.font = `${weight} 13.5px ${fam}`;
    ctx.fillStyle = cell?.color || '#0f172a';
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
  bangla?: boolean;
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
  printDateStr?: string;
  signal?: AbortSignal;
  onProgress?: (pct: number, detail: string) => void;
}

export async function generateLedgerA4Pdf(opts: LedgerPdfOptions): Promise<jsPDF> {
  const {
    logoSrc,
    periodStart,
    periodEnd,
    isMaster,
    bangla = false,
    staffMeta,
    openingBalStr,
    rows,
    totalInStr,
    totalOutStr,
    closingBalStr,
    printDateStr,
    signal,
    onProgress,
  } = opts;

  assertNotAborted(signal);
  onProgress?.(10, bangla ? 'জি৪এস টেমপ্লেট প্রস্তুত হচ্ছে...' : 'Loading G4S template & fonts...');
  const [logoImg, qrImg] = await Promise.all([
    ensureFontsAndLogo(logoSrc),
    ensureDashboardQrImage(),
  ]);
  assertNotAborted(signal);

  const canvas = document.createElement('canvas');
  canvas.width = A4_PX_W;
  canvas.height = A4_PX_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  const cols: TableColumnSpec[] = [
    { label: bangla ? 'তারিখ' : 'DATE', width: 112, align: 'left' },
    { label: bangla ? 'আইডি' : 'TRXID', width: 116, align: 'left', mono: true },
    {
      label: bangla
        ? isMaster
          ? 'ব্যক্তি'
          : 'উদ্দেশ্য ও মাধ্যম'
        : isMaster
        ? 'PERSONNEL'
        : 'PURPOSE & MODE',
      width: 202,
      align: 'left',
    },
    {
      label: bangla
        ? isMaster
          ? 'উদ্দেশ্য ও বিবরণ'
          : 'খাত ও মন্তব্য'
        : isMaster
        ? 'PURPOSE & DETAILS'
        : 'DETAILS / COMMENT',
      width: 256,
      align: 'left',
    },
    { label: bangla ? 'অফিসে জমা' : 'DEPOSIT', width: 138, align: 'right' },
    { label: bangla ? 'উত্তোলন' : 'WITHDRAW', width: 138, align: 'right' },
    {
      label: bangla ? 'ব্যালেন্স' : isMaster ? 'C. BALANCE' : 'BALANCE',
      width: CONTENT_W - (112 + 116 + 202 + 256 + 138 + 138),
      align: 'right',
    },
  ];

  const padX = 10;
  const padY = 9;
  const lineH = 19;

  onProgress?.(
    20,
    bangla
      ? `${toBanglaDigits(rows.length)}টি লেনদেন সাজানো হচ্ছে...`
      : `Formatting ${rows.length} ledger rows...`
  );
  const preparedRows: PreparedTableRow[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && i % 40 === 0) {
      assertNotAborted(signal);
      await yieldToUi();
    }
    const r = rows[i];
    const col3Lines = wrapTextLines(ctx, r.col3 || '-', cols[2].width - padX * 2, `600 13.5px ${FONT_SANS}`);
    const col4Lines = wrapTextLines(ctx, r.col4 || '-', cols[3].width - padX * 2, `600 13.5px ${FONT_SANS}`);
    const maxLines = Math.max(1, col3Lines.length, col4Lines.length);
    const height = padY * 2 + maxLines * lineH;

    preparedRows.push({
      height,
      bg: i % 2 === 1 ? '#f8fafc' : '#ffffff',
      cells: [
        { lines: [r.date || '-'], color: '#1e293b' },
        { lines: [r.trxId || '-'], color: '#1e293b', mono: true },
        { lines: col3Lines, color: '#0f172a', bold: isMaster },
        { lines: col4Lines, color: '#1e293b' },
        {
          lines: [r.cashIn || '-'],
          color: r.cashIn && r.cashIn !== '-' ? '#0f766e' : '#64748b',
          bold: Boolean(r.cashIn && r.cashIn !== '-'),
        },
        {
          lines: [r.cashOut || '-'],
          color: r.cashOut && r.cashOut !== '-' ? '#be123c' : '#64748b',
          bold: Boolean(r.cashOut && r.cashOut !== '-'),
        },
        { lines: [r.balance || '-'], color: isMaster ? '#0f172a' : '#1d4ed8', bold: true },
      ],
    });
  }

  assertNotAborted(signal);

  const page1TopY = 184;
  const pageNTopY = 184;
  const tableHeaderH = 38;
  const bottomSafeY = A4_PX_H - 166;
  const topMetaH = (!isMaster && staffMeta) ? 96 : isMaster ? 78 : 0;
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
        (isFirst ? page1TopY + topMetaH : pageNTopY) +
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

  const docTitle = bangla
    ? 'হিসাব ও লেনদেনের বিবরণী'
    : isMaster
    ? 'Master Imprest Ledger'
    : 'Personal Imprest Ledger';
  const subtitle = bangla
    ? `হিসাবের সময়কাল: ${toBanglaDigits(periodStart)} থেকে ${toBanglaDigits(periodEnd)}`
    : `Period: ${periodStart} to ${periodEnd}`;
  const resolvedPrintDateLabel = bangla
    ? `প্রিন্টের তারিখ: ${printDateStr || toBanglaDigits(new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka' }))}`
    : `Print Date: ${printDateStr || new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka' })}`;

  for (let p = 0; p < pages.length; p++) {
    assertNotAborted(signal);
    const pct = 28 + Math.round(((p + 1) / totalPages) * 64);
    onProgress?.(
      pct,
      bangla
        ? `পৃষ্ঠা ${toBanglaDigits(p + 1)} / ${toBanglaDigits(totalPages)} তৈরি হচ্ছে...`
        : `Rendering A4 Page ${p + 1} of ${totalPages}...`
    );

    const chunk = pages[p];
    let y = drawA4PageBase(
      ctx,
      logoImg,
      qrImg,
      docTitle,
      subtitle,
      p + 1,
      totalPages,
      resolvedPrintDateLabel,
      bangla
    );

    if (chunk.isFirst && !isMaster && staffMeta) {
      ctx.fillStyle = '#f8fafc';
      drawRoundedRect(ctx, PAGE_MARGIN_X, y, CONTENT_W, 82, 10);
      ctx.fill();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 18px ${FONT_SANS}`;
      ctx.fillText(staffMeta.name, PAGE_MARGIN_X + 18, y + 14);

      ctx.fillStyle = '#334155';
      ctx.font = `700 13.5px ${FONT_SANS}`;
      ctx.fillText(
        `${staffMeta.desig || (bangla ? 'কর্মী' : 'Personnel')}  ·  ${
          bangla ? `মোট লেনদেন: ${toBanglaDigits(rows.length)}টি` : `${rows.length} Entries`
        }`,
        PAGE_MARGIN_X + 18,
        y + 44
      );

      ctx.textAlign = 'right';
      ctx.fillStyle = '#334155';
      ctx.font = `700 12.5px ${FONT_SANS}`;
      ctx.fillText(
        staffMeta.rightLabel || (bangla ? 'যোগাযোগ' : 'CONTACT'),
        A4_PX_W - PAGE_MARGIN_X - 18,
        y + 16
      );
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 15px ${FONT_SANS}`;
      ctx.fillText(staffMeta.phone || '-', A4_PX_W - PAGE_MARGIN_X - 18, y + 40);

      y += 96;
    } else if (chunk.isFirst && isMaster) {
      const cardGap = 12;
      const cardW = (CONTENT_W - cardGap * 3) / 4;
      const cardH = 64;
      const summaryCards = [
        { label: 'ENTRIES', val: String(rows.length), color: '#0f172a' },
        { label: 'OPENING BALANCE', val: openingBalStr, color: '#1e293b' },
        { label: 'TOTAL DEPOSIT', val: `+${totalInStr}`, color: '#0f766e' },
        { label: 'TOTAL WITHDRAW', val: `-${totalOutStr}`, color: '#be123c' },
      ];
      summaryCards.forEach((sc, sci) => {
        const cx = PAGE_MARGIN_X + sci * (cardW + cardGap);
        ctx.fillStyle = '#f8fafc';
        drawRoundedRect(ctx, cx, y, cardW, cardH, 8);
        ctx.fill();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#334155';
        ctx.font = `700 11.5px ${FONT_SANS}`;
        ctx.fillText(sc.label, cx + 14, y + 11);

        ctx.fillStyle = sc.color;
        ctx.font = `800 15px ${FONT_SANS}`;
        ctx.fillText(sc.val, cx + 14, y + 32);
      });
      y += 78;
    }

    if (chunk.isFirst || chunk.rows.length > 0) {
      y = drawTableHeaderRow(ctx, y, cols);
    }

    if (chunk.isFirst) {
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(PAGE_MARGIN_X, y, CONTENT_W, openingRowH);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1;
      ctx.strokeRect(PAGE_MARGIN_X, y, CONTENT_W, openingRowH);

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 13.5px ${FONT_SANS}`;
      ctx.fillText(
        bangla
          ? `প্রারম্ভিক ব্যালেন্স (${toBanglaDigits(periodStart)} অনুযায়ী)`
          : `Opening Balance as on ${periodStart}`,
        PAGE_MARGIN_X + 10,
        y + openingRowH / 2
      );

      ctx.textAlign = 'right';
      ctx.fillStyle = '#1d4ed8';
      ctx.font = `800 14px ${FONT_SANS}`;
      ctx.fillText(openingBalStr, A4_PX_W - PAGE_MARGIN_X - 10, y + openingRowH / 2);
      y += openingRowH;

      if (preparedRows.length === 0) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(PAGE_MARGIN_X, y, CONTENT_W, 44);
        ctx.strokeStyle = '#94a3b8';
        ctx.strokeRect(PAGE_MARGIN_X, y, CONTENT_W, 44);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#334155';
        ctx.font = `600 14px ${FONT_SANS}`;
        ctx.fillText(
          bangla
            ? 'এই সময়ের মধ্যে কোনো লেনদেন পাওয়া যায়নি।'
            : 'No transactions recorded within this date range.',
          A4_PX_W / 2,
          y + 22
        );
        y += 44;
      }
    }

    for (const row of chunk.rows) {
      y = drawPreparedTableRow(ctx, y, cols, row);
    }

    if (chunk.includeSummary) {
      y += 18;
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(PAGE_MARGIN_X, y);
      ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, y);
      ctx.stroke();

      y += 16;

      // Crisp Closing Summary Totals with aligned ':' colons & Highlighted Closing Balance Bar
      const rightEdge = A4_PX_W - PAGE_MARGIN_X;
      const summaryLeft = PAGE_MARGIN_X + 560;
      const summaryColonX = summaryLeft + 290;

      ctx.textBaseline = 'top';

      ctx.textAlign = 'left';
      ctx.fillStyle = '#1e293b';
      ctx.font = `700 14.5px ${FONT_SANS}`;
      ctx.fillText(bangla ? 'মোট অফিসে জমা' : 'Total Deposit', summaryLeft, y + 2);
      ctx.textAlign = 'center';
      ctx.fillText(':', summaryColonX, y + 2);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#0f766e';
      ctx.font = `800 15px ${FONT_SANS}`;
      ctx.fillText(totalInStr, rightEdge, y + 2);

      y += 26;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#1e293b';
      ctx.font = `700 14.5px ${FONT_SANS}`;
      ctx.fillText(bangla ? 'মোট অফিস থেকে উত্তোলন' : 'Total Withdraw', summaryLeft, y + 2);
      ctx.textAlign = 'center';
      ctx.fillText(':', summaryColonX, y + 2);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#be123c';
      ctx.font = `800 15px ${FONT_SANS}`;
      ctx.fillText(totalOutStr, rightEdge, y + 2);

      y += 30;
      ctx.fillStyle = '#e2e8f0';
      drawRoundedRect(ctx, summaryLeft - 12, y, rightEdge - (summaryLeft - 12) + 4, 38, 6);
      ctx.fill();

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 15px ${FONT_SANS}`;
      ctx.fillText(
        bangla
          ? `সমাপনী ব্যালেন্স (${toBanglaDigits(periodEnd)})`
          : `Closing Balance (${periodEnd})`,
        summaryLeft,
        y + 19
      );
      ctx.textAlign = 'center';
      ctx.fillText(':', summaryColonX, y + 19);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#1d4ed8';
      ctx.font = `800 17px ${FONT_SANS}`;
      ctx.fillText(closingBalStr, rightEdge - 2, y + 19);
    }

    if (p > 0) pdf.addPage('a4', 'portrait');
    const imgData = canvas.toDataURL('image/jpeg', 0.97);
    pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');

    await yieldToUi();
  }

  assertNotAborted(signal);
  onProgress?.(95, bangla ? 'A4 PDF তৈরি সম্পন্ন...' : 'Finalizing A4 PDF file...');
  return pdf;
}

export async function generateLedgerImageCanvas(
  opts: LedgerPdfOptions
): Promise<HTMLCanvasElement> {
  const {
    logoSrc,
    periodStart,
    periodEnd,
    isMaster,
    bangla = false,
    staffMeta,
    openingBalStr,
    rows,
    totalInStr,
    totalOutStr,
    closingBalStr,
    printDateStr,
    signal,
    onProgress,
  } = opts;

  assertNotAborted(signal);
  onProgress?.(12, bangla ? 'জি৪এস টেমপ্লেট প্রস্তুত হচ্ছে...' : 'Loading G4S template & fonts...');
  const [logoImg, qrImg] = await Promise.all([
    ensureFontsAndLogo(logoSrc),
    ensureDashboardQrImage(),
  ]);
  assertNotAborted(signal);

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) throw new Error('Canvas 2D unavailable');

  const cols: TableColumnSpec[] = [
    { label: bangla ? 'তারিখ' : 'DATE', width: 112, align: 'left' },
    { label: bangla ? 'আইডি' : 'TRXID', width: 116, align: 'left', mono: true },
    {
      label: bangla
        ? isMaster
          ? 'ব্যক্তি'
          : 'উদ্দেশ্য ও মাধ্যম'
        : isMaster
        ? 'PERSONNEL'
        : 'PURPOSE & MODE',
      width: 202,
      align: 'left',
    },
    {
      label: bangla
        ? isMaster
          ? 'উদ্দেশ্য ও বিবরণ'
          : 'খাত ও মন্তব্য'
        : isMaster
        ? 'PURPOSE & DETAILS'
        : 'DETAILS / COMMENT',
      width: 256,
      align: 'left',
    },
    { label: bangla ? 'অফিসে জমা' : 'DEPOSIT', width: 138, align: 'right' },
    { label: bangla ? 'উত্তোলন' : 'WITHDRAW', width: 138, align: 'right' },
    {
      label: bangla ? 'ব্যালেন্স' : isMaster ? 'C. BALANCE' : 'BALANCE',
      width: CONTENT_W - (112 + 116 + 202 + 256 + 138 + 138),
      align: 'right',
    },
  ];

  const padX = 10;
  const padY = 9;
  const lineH = 19;

  onProgress?.(
    28,
    bangla
      ? `${toBanglaDigits(rows.length)}টি লেনদেন সাজানো হচ্ছে...`
      : `Formatting ${rows.length} ledger rows...`
  );
  const preparedRows: PreparedTableRow[] = [];
  let rowsTotalH = 0;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && i % 40 === 0) {
      assertNotAborted(signal);
      await yieldToUi();
    }
    const r = rows[i];
    const col3Lines = wrapTextLines(
      mCtx,
      r.col3 || '-',
      cols[2].width - padX * 2,
      `600 13.5px ${FONT_SANS}`
    );
    const col4Lines = wrapTextLines(
      mCtx,
      r.col4 || '-',
      cols[3].width - padX * 2,
      `600 13.5px ${FONT_SANS}`
    );
    const maxLines = Math.max(1, col3Lines.length, col4Lines.length);
    const height = padY * 2 + maxLines * lineH;
    rowsTotalH += height;

    preparedRows.push({
      height,
      bg: i % 2 === 1 ? '#f8fafc' : '#ffffff',
      cells: [
        { lines: [r.date || '-'], color: '#1e293b' },
        { lines: [r.trxId || '-'], color: '#1e293b', mono: true },
        { lines: col3Lines, color: '#0f172a', bold: isMaster },
        { lines: col4Lines, color: '#1e293b' },
        {
          lines: [r.cashIn || '-'],
          color: r.cashIn && r.cashIn !== '-' ? '#0f766e' : '#64748b',
          bold: Boolean(r.cashIn && r.cashIn !== '-'),
        },
        {
          lines: [r.cashOut || '-'],
          color: r.cashOut && r.cashOut !== '-' ? '#be123c' : '#64748b',
          bold: Boolean(r.cashOut && r.cashOut !== '-'),
        },
        { lines: [r.balance || '-'], color: isMaster ? '#0f172a' : '#1d4ed8', bold: true },
      ],
    });
  }

  assertNotAborted(signal);

  const headerBlockH = 184;
  const topMetaH = !isMaster && staffMeta ? 96 : isMaster ? 78 : 0;
  const tableHeaderH = 38;
  const openingRowH = 36;
  const emptyRowH = preparedRows.length === 0 ? 44 : 0;
  const summaryBlockH = 128;
  const footerBlockH = 148;

  const rawTotalH =
    headerBlockH +
    topMetaH +
    tableHeaderH +
    openingRowH +
    emptyRowH +
    rowsTotalH +
    summaryBlockH +
    footerBlockH;
  const maxCanvasH = 15000;
  const canvasH = Math.min(maxCanvasH, Math.max(820, rawTotalH));
  const scale = rawTotalH > maxCanvasH ? maxCanvasH / rawTotalH : 1;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(A4_PX_W * scale);
  canvas.height = Math.round(canvasH * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  if (scale !== 1) {
    ctx.scale(scale, scale);
  }
  const logicalH = canvasH / scale;

  onProgress?.(60, bangla ? 'লেজার ছবি তৈরি হচ্ছে...' : 'Rendering ledger image...');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, A4_PX_W, logicalH);

  // Subtle centered G4S watermark
  if (logoImg && logoImg.naturalWidth > 0) {
    ctx.save();
    ctx.globalAlpha = 0.035;
    const wmW = 390;
    const wmH = (logoImg.naturalHeight / logoImg.naturalWidth) * wmW;
    ctx.drawImage(logoImg, (A4_PX_W - wmW) / 2, Math.max(160, (logicalH - wmH) / 2), wmW, wmH);
    ctx.restore();
  }

  // Top Header
  const centerX = A4_PX_W / 2;
  const branchName = bangla
    ? 'জি৪এস কুমিল্লা শাখা · ইমপ্রেস্ট'
    : 'G4S CUMILLA BRANCH · IMPREST';
  const branchAddr = bangla
    ? '৪৪/এ, জজ কোর্ট রোড, কুমিল্লা -৩৫০০'
    : '44/A, Judge Court Road, Cumilla -3500';
  const docTitle = bangla
    ? 'হিসাব ও লেনদেনের বিবরণী'
    : isMaster
    ? 'Master Imprest Ledger'
    : 'Personal Imprest Ledger';
  const subtitle = bangla
    ? `হিসাবের সময়কাল: ${toBanglaDigits(periodStart)} থেকে ${toBanglaDigits(periodEnd)}`
    : `Period: ${periodStart} to ${periodEnd}`;
  const resolvedPrintDateLabel = bangla
    ? `প্রিন্টের তারিখ: ${printDateStr || toBanglaDigits(new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka' }))}`
    : `Print Date: ${printDateStr || new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka' })}`;

  let y = 46;
  if (logoImg && logoImg.naturalWidth > 0) {
    const logoH = 52;
    const logoW = Math.round((logoImg.naturalWidth / logoImg.naturalHeight) * logoH);
    ctx.font = `800 22px ${FONT_SANS}`;
    const titleW = ctx.measureText(branchName).width;
    ctx.font = `600 14px ${FONT_SANS}`;
    const addrW = ctx.measureText(branchAddr).width;
    const textBlockW = Math.max(titleW, addrW);
    const gap = 16;
    const groupW = logoW + gap + textBlockW;
    const groupX = Math.max(PAGE_MARGIN_X, Math.round(centerX - groupW / 2));

    ctx.drawImage(logoImg, groupX, y, logoW, logoH);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 22px ${FONT_SANS}`;
    ctx.fillText(branchName, groupX + logoW + gap, y + 2);

    ctx.fillStyle = '#334155';
    ctx.font = `600 14px ${FONT_SANS}`;
    ctx.fillText(branchAddr, groupX + logoW + gap, y + 30);
  } else {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 22px ${FONT_SANS}`;
    ctx.fillText(branchName, centerX, y);
    ctx.fillStyle = '#334155';
    ctx.font = `600 14px ${FONT_SANS}`;
    ctx.fillText(branchAddr, centerX, y + 28);
  }

  y += 66;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 19px ${FONT_SANS}`;
  ctx.fillText(docTitle, centerX, y);

  y += 28;
  ctx.fillStyle = '#1e293b';
  ctx.font = `600 14.5px ${FONT_SANS}`;
  ctx.fillText(subtitle, centerX, y);

  y += 26;
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAGE_MARGIN_X, y);
  ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, y);
  ctx.stroke();

  y += 18;

  if (!isMaster && staffMeta) {
    ctx.fillStyle = '#f8fafc';
    drawRoundedRect(ctx, PAGE_MARGIN_X, y, CONTENT_W, 82, 10);
    ctx.fill();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 18px ${FONT_SANS}`;
    ctx.fillText(staffMeta.name, PAGE_MARGIN_X + 18, y + 14);

    ctx.fillStyle = '#334155';
    ctx.font = `700 13.5px ${FONT_SANS}`;
    ctx.fillText(
      `${staffMeta.desig || (bangla ? 'কর্মী' : 'Personnel')}  ·  ${
        bangla ? `মোট লেনদেন: ${toBanglaDigits(rows.length)}টি` : `${rows.length} Entries`
      }`,
      PAGE_MARGIN_X + 18,
      y + 44
    );

    ctx.textAlign = 'right';
    ctx.fillStyle = '#334155';
    ctx.font = `700 12.5px ${FONT_SANS}`;
    ctx.fillText(
      staffMeta.rightLabel || (bangla ? 'যোগাযোগ' : 'CONTACT'),
      A4_PX_W - PAGE_MARGIN_X - 18,
      y + 16
    );
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 15px ${FONT_SANS}`;
    ctx.fillText(staffMeta.phone || '-', A4_PX_W - PAGE_MARGIN_X - 18, y + 40);

    y += 96;
  } else if (isMaster) {
    const cardGap = 12;
    const cardW = (CONTENT_W - cardGap * 3) / 4;
    const cardH = 64;
    const summaryCards = [
      { label: 'ENTRIES', val: String(rows.length), color: '#0f172a' },
      { label: 'OPENING BALANCE', val: openingBalStr, color: '#1e293b' },
      { label: 'TOTAL DEPOSIT', val: `+${totalInStr}`, color: '#0f766e' },
      { label: 'TOTAL WITHDRAW', val: `-${totalOutStr}`, color: '#be123c' },
    ];
    summaryCards.forEach((sc, sci) => {
      const cx = PAGE_MARGIN_X + sci * (cardW + cardGap);
      ctx.fillStyle = '#f8fafc';
      drawRoundedRect(ctx, cx, y, cardW, cardH, 8);
      ctx.fill();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#334155';
      ctx.font = `700 11.5px ${FONT_SANS}`;
      ctx.fillText(sc.label, cx + 14, y + 11);

      ctx.fillStyle = sc.color;
      ctx.font = `800 15px ${FONT_SANS}`;
      ctx.fillText(sc.val, cx + 14, y + 32);
    });
    y += 78;
  }

  y = drawTableHeaderRow(ctx, y, cols);

  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(PAGE_MARGIN_X, y, CONTENT_W, openingRowH);
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1;
  ctx.strokeRect(PAGE_MARGIN_X, y, CONTENT_W, openingRowH);

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 13.5px ${FONT_SANS}`;
  ctx.fillText(
    bangla
      ? `প্রারম্ভিক ব্যালেন্স (${toBanglaDigits(periodStart)} অনুযায়ী)`
      : `Opening Balance as on ${periodStart}`,
    PAGE_MARGIN_X + 10,
    y + openingRowH / 2
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = '#1d4ed8';
  ctx.font = `800 14px ${FONT_SANS}`;
  ctx.fillText(openingBalStr, A4_PX_W - PAGE_MARGIN_X - 10, y + openingRowH / 2);
  y += openingRowH;

  if (preparedRows.length === 0) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(PAGE_MARGIN_X, y, CONTENT_W, 44);
    ctx.strokeStyle = '#94a3b8';
    ctx.strokeRect(PAGE_MARGIN_X, y, CONTENT_W, 44);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#334155';
    ctx.font = `600 14px ${FONT_SANS}`;
    ctx.fillText(
      bangla
        ? 'এই সময়ের মধ্যে কোনো লেনদেন পাওয়া যায়নি।'
        : 'No transactions recorded within this date range.',
      A4_PX_W / 2,
      y + 22
    );
    y += 44;
  } else {
    for (const row of preparedRows) {
      y = drawPreparedTableRow(ctx, y, cols, row);
    }
  }

  y += 18;
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(PAGE_MARGIN_X, y);
  ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, y);
  ctx.stroke();

  y += 16;
  const rightEdge = A4_PX_W - PAGE_MARGIN_X;
  const summaryLeft = PAGE_MARGIN_X + 560;
  const summaryColonX = summaryLeft + 290;

  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1e293b';
  ctx.font = `700 14.5px ${FONT_SANS}`;
  ctx.fillText(bangla ? 'মোট অফিসে জমা' : 'Total Deposit', summaryLeft, y + 2);
  ctx.textAlign = 'center';
  ctx.fillText(':', summaryColonX, y + 2);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#0f766e';
  ctx.font = `800 15px ${FONT_SANS}`;
  ctx.fillText(totalInStr, rightEdge, y + 2);

  y += 26;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1e293b';
  ctx.font = `700 14.5px ${FONT_SANS}`;
  ctx.fillText(bangla ? 'মোট অফিস থেকে উত্তোলন' : 'Total Withdraw', summaryLeft, y + 2);
  ctx.textAlign = 'center';
  ctx.fillText(':', summaryColonX, y + 2);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#be123c';
  ctx.font = `800 15px ${FONT_SANS}`;
  ctx.fillText(totalOutStr, rightEdge, y + 2);

  y += 30;
  ctx.fillStyle = '#e2e8f0';
  drawRoundedRect(ctx, summaryLeft - 12, y, rightEdge - (summaryLeft - 12) + 4, 38, 6);
  ctx.fill();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 15px ${FONT_SANS}`;
  ctx.fillText(
    bangla
      ? `সমাপনী ব্যালেন্স (${toBanglaDigits(periodEnd)})`
      : `Closing Balance (${periodEnd})`,
    summaryLeft,
    y + 19
  );
  ctx.textAlign = 'center';
  ctx.fillText(':', summaryColonX, y + 19);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#1d4ed8';
  ctx.font = `800 17px ${FONT_SANS}`;
  ctx.fillText(closingBalStr, rightEdge - 2, y + 19);

  // Footer
  const footerDividerY = logicalH - 126;
  const footerContentY = logicalH - 108;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(PAGE_MARGIN_X, footerDividerY);
  ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, footerDividerY);
  ctx.stroke();
  drawA4QrFooterBlock(ctx, qrImg, PAGE_MARGIN_X, footerContentY, resolvedPrintDateLabel, bangla);

  await yieldToUi();
  assertNotAborted(signal);
  onProgress?.(94, bangla ? 'ছবি তৈরি সম্পন্ন...' : 'Finalizing ledger image...');
  return canvas;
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
  const [logoImg, qrImg] = await Promise.all([
    ensureFontsAndLogo(logoSrc),
    ensureDashboardQrImage(),
  ]);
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
    const desigLines = wrapTextLines(ctx, r.desig || '-', cols[2].width - padX * 2, `600 13.5px ${FONT_SANS}`);
    const phoneLines = wrapTextLines(ctx, r.phone || '-', cols[3].width - padX * 2, `600 13.5px ${FONT_SANS}`);
    const maxLines = Math.max(1, nameLines.length, desigLines.length, phoneLines.length);
    const height = padY * 2 + maxLines * lineH;

    preparedRows.push({
      height,
      bg: i % 2 === 1 ? '#f8fafc' : '#ffffff',
      cells: [
        { lines: [String(r.sl)], color: '#1e293b' },
        { lines: nameLines, color: '#0f172a', bold: true },
        { lines: desigLines, color: '#1e293b' },
        { lines: phoneLines, color: '#1e293b' },
        { lines: [r.balanceStr], color: r.isPositive ? '#0f766e' : '#be123c', bold: true },
      ],
    });
  }

  assertNotAborted(signal);

  const pageTopY = 184;
  const tableHeaderH = 38;
  const bottomSafeY = A4_PX_H - 166;
  const summaryFooterH = 74;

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
  const docTitle = 'Personnel & Central Balance Summary';
  const subtitle = `As on ${dateStr}`;
  const summaryPrintDate = `Print Date: ${dateStr}`;

  for (let p = 0; p < pages.length; p++) {
    assertNotAborted(signal);
    const pct = 30 + Math.round(((p + 1) / totalPages) * 62);
    onProgress?.(pct, `Rendering A4 Page ${p + 1} of ${totalPages}...`);

    const chunk = pages[p];
    let y = drawA4PageBase(
      ctx,
      logoImg,
      qrImg,
      docTitle,
      subtitle,
      p + 1,
      totalPages,
      summaryPrintDate,
      false
    );

    if (chunk.rows.length > 0 || p === 0) {
      y = drawTableHeaderRow(ctx, y, cols);
    }

    for (const row of chunk.rows) {
      y = drawPreparedTableRow(ctx, y, cols, row);
    }

    if (chunk.includeTotal) {
      y += 20;
      ctx.fillStyle = '#e2e8f0';
      drawRoundedRect(ctx, PAGE_MARGIN_X, y, CONTENT_W, 42, 6);
      ctx.fill();

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 16px ${FONT_SANS}`;
      ctx.fillText('TOTAL CENTRAL BALANCE', PAGE_MARGIN_X + 16, y + 21);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#1d4ed8';
      ctx.font = `800 18px ${FONT_SANS}`;
      ctx.fillText(centralBalanceStr, A4_PX_W - PAGE_MARGIN_X - 16, y + 21);
    }

    if (p > 0) pdf.addPage('a4', 'portrait');
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.97), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    await yieldToUi();
  }

  assertNotAborted(signal);
  onProgress?.(95, 'Finalizing A4 PDF file...');
  return pdf;
}

export async function generateSummaryImageCanvas(opts: {
  logoSrc: string;
  dateStr: string;
  rows: SummaryPdfStaffRow[];
  centralBalanceStr: string;
  signal?: AbortSignal;
  onProgress?: (pct: number, detail: string) => void;
}): Promise<HTMLCanvasElement> {
  const { logoSrc, dateStr, rows, centralBalanceStr, signal, onProgress } = opts;

  assertNotAborted(signal);
  onProgress?.(12, 'Loading G4S template & fonts...');
  const [logoImg, qrImg] = await Promise.all([
    ensureFontsAndLogo(logoSrc),
    ensureDashboardQrImage(),
  ]);
  assertNotAborted(signal);

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) throw new Error('Canvas 2D unavailable');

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

  onProgress?.(28, `Formatting ${rows.length} staff accounts...`);
  const preparedRows: PreparedTableRow[] = [];
  let rowsTotalH = 0;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && i % 40 === 0) {
      assertNotAborted(signal);
      await yieldToUi();
    }
    const r = rows[i];
    const nameLines = wrapTextLines(
      mCtx,
      r.name || '-',
      cols[1].width - padX * 2,
      `700 13.5px ${FONT_SANS}`
    );
    const desigLines = wrapTextLines(
      mCtx,
      r.desig || '-',
      cols[2].width - padX * 2,
      `600 13.5px ${FONT_SANS}`
    );
    const phoneLines = wrapTextLines(
      mCtx,
      r.phone || '-',
      cols[3].width - padX * 2,
      `600 13.5px ${FONT_SANS}`
    );
    const maxLines = Math.max(1, nameLines.length, desigLines.length, phoneLines.length);
    const height = padY * 2 + maxLines * lineH;
    rowsTotalH += height;

    preparedRows.push({
      height,
      bg: i % 2 === 1 ? '#f8fafc' : '#ffffff',
      cells: [
        { lines: [String(r.sl)], color: '#1e293b' },
        { lines: nameLines, color: '#0f172a', bold: true },
        { lines: desigLines, color: '#1e293b' },
        { lines: phoneLines, color: '#1e293b' },
        { lines: [r.balanceStr], color: r.isPositive ? '#0f766e' : '#be123c', bold: true },
      ],
    });
  }

  assertNotAborted(signal);

  const headerBlockH = 184;
  const tableHeaderH = 38;
  const emptyRowH = preparedRows.length === 0 ? 44 : 0;
  const totalBarBlockH = 92;
  const footerBlockH = 148;

  const rawTotalH = headerBlockH + tableHeaderH + emptyRowH + rowsTotalH + totalBarBlockH + footerBlockH;
  const maxCanvasH = 15000;
  const canvasH = Math.min(maxCanvasH, Math.max(760, rawTotalH));
  const scale = rawTotalH > maxCanvasH ? maxCanvasH / rawTotalH : 1;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(A4_PX_W * scale);
  canvas.height = Math.round(canvasH * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  if (scale !== 1) {
    ctx.scale(scale, scale);
  }
  const logicalH = canvasH / scale;

  onProgress?.(60, 'Rendering staff balance image...');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, A4_PX_W, logicalH);

  // Subtle centered G4S watermark
  if (logoImg && logoImg.naturalWidth > 0) {
    ctx.save();
    ctx.globalAlpha = 0.035;
    const wmW = 390;
    const wmH = (logoImg.naturalHeight / logoImg.naturalWidth) * wmW;
    ctx.drawImage(logoImg, (A4_PX_W - wmW) / 2, Math.max(160, (logicalH - wmH) / 2), wmW, wmH);
    ctx.restore();
  }

  // Same header as Imprest Ledger
  const centerX = A4_PX_W / 2;
  const branchName = 'G4S CUMILLA BRANCH · IMPREST';
  const branchAddr = '44/A, Judge Court Road, Cumilla -3500';
  const docTitle = 'Personnel & Central Balance Summary';
  const subtitle = `As on ${dateStr}`;
  const summaryPrintDate = `Print Date: ${dateStr}`;

  let y = 46;
  if (logoImg && logoImg.naturalWidth > 0) {
    const logoH = 52;
    const logoW = Math.round((logoImg.naturalWidth / logoImg.naturalHeight) * logoH);
    ctx.font = `800 22px ${FONT_SANS}`;
    const titleW = ctx.measureText(branchName).width;
    ctx.font = `600 14px ${FONT_SANS}`;
    const addrW = ctx.measureText(branchAddr).width;
    const textBlockW = Math.max(titleW, addrW);
    const gap = 16;
    const groupW = logoW + gap + textBlockW;
    const groupX = Math.max(PAGE_MARGIN_X, Math.round(centerX - groupW / 2));

    ctx.drawImage(logoImg, groupX, y, logoW, logoH);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 22px ${FONT_SANS}`;
    ctx.fillText(branchName, groupX + logoW + gap, y + 2);

    ctx.fillStyle = '#334155';
    ctx.font = `600 14px ${FONT_SANS}`;
    ctx.fillText(branchAddr, groupX + logoW + gap, y + 30);
  } else {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 22px ${FONT_SANS}`;
    ctx.fillText(branchName, centerX, y);
    ctx.fillStyle = '#334155';
    ctx.font = `600 14px ${FONT_SANS}`;
    ctx.fillText(branchAddr, centerX, y + 28);
  }

  y += 66;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 19px ${FONT_SANS}`;
  ctx.fillText(docTitle, centerX, y);

  y += 28;
  ctx.fillStyle = '#1e293b';
  ctx.font = `600 14.5px ${FONT_SANS}`;
  ctx.fillText(subtitle, centerX, y);

  y += 26;
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAGE_MARGIN_X, y);
  ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, y);
  ctx.stroke();

  y += 18;
  y = drawTableHeaderRow(ctx, y, cols);

  if (preparedRows.length === 0) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(PAGE_MARGIN_X, y, CONTENT_W, 44);
    ctx.strokeStyle = '#94a3b8';
    ctx.strokeRect(PAGE_MARGIN_X, y, CONTENT_W, 44);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#334155';
    ctx.font = `600 14px ${FONT_SANS}`;
    ctx.fillText('No staff accounts found.', A4_PX_W / 2, y + 22);
    y += 44;
  } else {
    for (const row of preparedRows) {
      y = drawPreparedTableRow(ctx, y, cols, row);
    }
  }

  y += 20;
  ctx.fillStyle = '#e2e8f0';
  drawRoundedRect(ctx, PAGE_MARGIN_X, y, CONTENT_W, 42, 6);
  ctx.fill();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 16px ${FONT_SANS}`;
  ctx.fillText('TOTAL CENTRAL BALANCE', PAGE_MARGIN_X + 16, y + 21);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#1d4ed8';
  ctx.font = `800 18px ${FONT_SANS}`;
  ctx.fillText(centralBalanceStr, A4_PX_W - PAGE_MARGIN_X - 16, y + 21);

  // Same QR footer as Imprest Ledger
  const footerDividerY = logicalH - 126;
  const footerContentY = logicalH - 108;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(PAGE_MARGIN_X, footerDividerY);
  ctx.lineTo(A4_PX_W - PAGE_MARGIN_X, footerDividerY);
  ctx.stroke();
  drawA4QrFooterBlock(ctx, qrImg, PAGE_MARGIN_X, footerContentY, summaryPrintDate, false);

  await yieldToUi();
  assertNotAborted(signal);
  onProgress?.(94, 'Finalizing staff balance image...');
  return canvas;
}

export async function generateOfficerA4Pdf(opts: {
  logoSrc: string;
  dateStr: string;
  periodStart?: string;
  periodEnd?: string;
  printDateStr?: string;
  staffName: string;
  desig: string;
  openingBalStr?: string;
  balanceStr: string;
  totalInStr: string;
  totalOutStr: string;
  bangla?: boolean;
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
    printDateStr,
    staffName,
    desig,
    openingBalStr,
    balanceStr,
    totalInStr,
    totalOutStr,
    bangla = true,
    rows,
    signal,
    onProgress,
  } = opts;

  return generateLedgerA4Pdf({
    logoSrc,
    periodStart: periodStart || (rows.length > 0 ? rows[0].date : dateStr),
    periodEnd: periodEnd || dateStr,
    isMaster: false,
    bangla,
    staffMeta: {
      name: staffName,
      desig: desig || (bangla ? 'অফিসার' : 'Officer'),
      phone: balanceStr,
      rightLabel: bangla ? 'বর্তমান ব্যালেন্স' : 'CURRENT BALANCE',
    },
    openingBalStr: openingBalStr || (bangla ? '৳০' : 'BDT 0.00'),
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
    printDateStr,
    signal,
    onProgress,
  });
}

export interface MemoRowSpec {
  label: string;
  sublabel?: string;
  value: string;
  valueColor?: string;
  bold?: boolean;
  highlight?: boolean;
}

export interface MemoSectionSpec {
  title: string;
  badge?: string;
  rows: MemoRowSpec[];
  emptyMessage?: string;
}

export interface MemoRenderOptions {
  logoSrc: string;
  isStaff: boolean;
  bangla?: boolean;
  titleBadge?: string;
  headerLeft: string;
  headerRight?: string;
  footerPrintDate?: string;
  rows?: MemoRowSpec[];
  sections?: MemoSectionSpec[];
  format: 'pdf' | 'png';
  signal?: AbortSignal;
  onProgress?: (pct: number, detail: string) => void;
}

export async function generateMemoCanvas(opts: MemoRenderOptions): Promise<HTMLCanvasElement> {
  const {
    logoSrc,
    isStaff,
    bangla = true,
    titleBadge,
    headerLeft,
    headerRight,
    footerPrintDate,
    rows = [],
    sections,
    format,
    signal,
    onProgress,
  } = opts;

  assertNotAborted(signal);
  onProgress?.(20, bangla ? 'মেমো লেআউট প্রস্তুত হচ্ছে...' : 'Loading G4S memo layout...');
  const [logoImg, qrImg] = await Promise.all([
    ensureFontsAndLogo(logoSrc),
    ensureDashboardQrImage(),
  ]);
  assertNotAborted(signal);

  const isPdf = format === 'pdf';
  // Compact DBBL-style mobile receipt proportions (640px wide PNG; centered 720px frame on A4 PDF)
  const canvasW = isPdf ? A4_PX_W : 640;
  const receiptW = isPdf ? 720 : 640;
  const receiptX = Math.round((canvasW - receiptW) / 2);
  const innerPadX = isPdf ? 42 : 34;
  const contentW = receiptW - innerPadX * 2;
  // Measure card content first using temporary context
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) throw new Error('Canvas 2D unavailable');

  const labelFontSize = isPdf ? 15.5 : 14;
  const subFontSize = isPdf ? 12 : 11;
  const valFontSize = isPdf ? 16 : 14.5;
  const lineStep = isPdf ? 22 : 20;

  const activeSections: MemoSectionSpec[] =
    sections && sections.length > 0
      ? sections
      : [{ title: '', rows }];

  // Unified fixed label column across all sections so every ':' aligns vertically
  let maxMeasuredLabelW = 0;
  activeSections.forEach((sec) => {
    sec.rows.forEach((r) => {
      mCtx.font = `${r.highlight ? '800' : '500'} ${labelFontSize}px ${FONT_SANS}`;
      const w = mCtx.measureText(r.label).width;
      if (w > maxMeasuredLabelW) maxMeasuredLabelW = w;
    });
  });
  const minKeyColW = Math.round(contentW * 0.36);
  const maxKeyColW = Math.round(contentW * 0.46);
  const keyColW = Math.min(maxKeyColW, Math.max(minKeyColW, Math.ceil(maxMeasuredLabelW + 8)));
  const colonGap = isPdf ? 14 : 12;
  const valColW = contentW - keyColW - colonGap - 2;

  const measureRow = (r: MemoRowSpec) => {
    const valLines = wrapTextLines(
      mCtx,
      r.value || '-',
      valColW,
      `${r.bold ? '800' : '600'} ${valFontSize}px ${FONT_SANS}`
    );
    const labelLines = wrapTextLines(
      mCtx,
      r.label,
      keyColW - 4,
      `${r.highlight ? '800' : '500'} ${labelFontSize}px ${FONT_SANS}`
    );
    const labelBlockH = labelLines.length * lineStep + (r.sublabel ? subFontSize + 5 : 0);
    const valBlockH = valLines.length * lineStep;
    const textH = Math.max(labelBlockH, valBlockH);
    const padV = r.highlight ? 11 : 8;
    const rowH = Math.max(r.highlight ? 42 : 34, textH + padV * 2);
    return { ...r, valLines, labelLines, padV, rowH };
  };

  const measuredSections = activeSections.map((sec) => {
    const mRows = sec.rows.map(measureRow);
    const hasTitle = Boolean(sec.title);
    const secHeaderH = hasTitle ? (isPdf ? 38 : 34) : 0;
    const emptyH = mRows.length === 0 ? 44 : 0;
    const rowsH = mRows.reduce((acc, r) => acc + r.rowH, 0);
    return {
      ...sec,
      measuredRows: mRows,
      secHeaderH,
      emptyH,
      totalH: secHeaderH + emptyH + rowsH,
    };
  });

  const sectionsGap = 14;
  const brandHeaderH = isPdf ? 148 : 132;
  const footerH = isPdf ? 104 : 94;
  const topPad = isPdf ? 36 : 24;
  const bottomPad = isPdf ? 34 : 26;
  const sectionsTotalH =
    measuredSections.reduce((acc, s) => acc + s.totalH, 0) +
    Math.max(0, measuredSections.length - 1) * sectionsGap;

  const receiptH = topPad + brandHeaderH + sectionsTotalH + footerH + bottomPad;
  const canvasH = isPdf ? Math.max(A4_PX_H, receiptH + 100) : receiptH;
  const renderScale = isPdf ? 1 : 2;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(canvasW * renderScale);
  canvas.height = Math.round(canvasH * renderScale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  if (renderScale !== 1) {
    ctx.scale(renderScale, renderScale);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  onProgress?.(60, bangla ? 'মেমো ডকুমেন্ট তৈরি হচ্ছে...' : 'Rendering memo document...');
  ctx.fillStyle = isPdf ? '#f8fafc' : '#ffffff';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const receiptY = isPdf ? Math.max(40, Math.round((canvasH - receiptH) / 2)) : 0;

  if (isPdf) {
    ctx.fillStyle = '#ffffff';
    drawRoundedRect(ctx, receiptX, receiptY, receiptW, receiptH, 16);
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Subtle watermark inside receipt area
  if (logoImg && logoImg.naturalWidth > 0) {
    ctx.save();
    ctx.globalAlpha = 0.03;
    const wmW = isPdf ? 280 : 230;
    const wmH = (logoImg.naturalHeight / logoImg.naturalWidth) * wmW;
    ctx.drawImage(
      logoImg,
      receiptX + (receiptW - wmW) / 2,
      receiptY + (receiptH - wmH) / 2,
      wmW,
      wmH
    );
    ctx.restore();
  }

  const leftX = receiptX + innerPadX;
  const rightX = receiptX + receiptW - innerPadX;
  const centerX = receiptX + receiptW / 2;
  let y = receiptY + topPad;

  // Compact DBBL-style top header: Logo + Branch Name side-by-side centered feel
  const branchName = bangla
    ? 'জি৪এস কুমিল্লা শাখা · ইমপ্রেস্ট'
    : 'G4S CUMILLA BRANCH · IMPREST';
  const branchAddr = bangla
    ? '৪৪/এ, জজ কোর্ট রোড, কুমিল্লা -৩৫০০'
    : '44/A, Judge Court Road, Cumilla -3500';

  if (logoImg && logoImg.naturalWidth > 0) {
    const logoH = isPdf ? 46 : 40;
    const logoW = Math.round((logoImg.naturalWidth / logoImg.naturalHeight) * logoH);
    ctx.font = `800 ${isPdf ? 19 : 17.5}px ${FONT_SANS}`;
    const titleW = ctx.measureText(branchName).width;
    const gap = 12;
    const groupW = logoW + gap + titleW;
    const groupX = Math.max(leftX, Math.round(centerX - groupW / 2));

    ctx.drawImage(logoImg, groupX, y, logoW, logoH);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    ctx.fillText(branchName, groupX + logoW + gap, y + 2);

    ctx.fillStyle = '#334155';
    ctx.font = `600 ${isPdf ? 12.5 : 11.5}px ${FONT_SANS}`;
    ctx.fillText(branchAddr, groupX + logoW + gap, y + (isPdf ? 27 : 24));
  } else {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 ${isPdf ? 19 : 17.5}px ${FONT_SANS}`;
    ctx.fillText(branchName, centerX, y);
    ctx.fillStyle = '#334155';
    ctx.font = `600 ${isPdf ? 12.5 : 11.5}px ${FONT_SANS}`;
    ctx.fillText(branchAddr, centerX, y + 24);
  }

  y += isPdf ? 64 : 56;

  // Subtitle: Memo title + date line (clean centered DBBL style)
  const badgeText =
    titleBadge ||
    (bangla
      ? isStaff
        ? 'হিসাব ও লেনদেনের মেমো'
        : 'হিসাব ও লেনদেনের মেমো'
      : 'Transaction Memo');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 ${isPdf ? 16.5 : 15}px ${FONT_SANS}`;
  ctx.fillText(badgeText, centerX, y);
  y += isPdf ? 25 : 22;

  const metaLine = [headerLeft, headerRight].filter(Boolean).join('  ·  ');
  if (metaLine) {
    ctx.fillStyle = '#1e293b';
    ctx.font = `600 ${isPdf ? 13 : 12}px ${FONT_SANS}`;
    ctx.fillText(metaLine, centerX, y);
  }
  y += isPdf ? 46 : 40;

  // Sections (DBBL clean open receipt layout)
  measuredSections.forEach((sec, secIdx) => {
    if (secIdx > 0) {
      y += sectionsGap;
    }

    if (sec.secHeaderH > 0) {
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 ${isPdf ? 15.5 : 14}px ${FONT_SANS}`;
      ctx.fillText(sec.title, leftX, y + 4);

      if (sec.badge) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#334155';
        ctx.font = `700 ${isPdf ? 13 : 12}px ${FONT_SANS}`;
        ctx.fillText(sec.badge, rightX, y + 6);
      }

      y += sec.secHeaderH - 4;
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(leftX, y);
      ctx.lineTo(rightX, y);
      ctx.stroke();
      y += 4;
    }

    if (sec.measuredRows.length === 0) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#334155';
      ctx.font = `600 ${labelFontSize}px ${FONT_SANS}`;
      ctx.fillText(
        sec.emptyMessage || (bangla ? 'কোনো তথ্য নেই।' : 'No details available.'),
        centerX,
        y + sec.emptyH / 2
      );
      y += sec.emptyH;
      return;
    }

    sec.measuredRows.forEach((row, idx) => {
      if (row.highlight) {
        ctx.fillStyle = '#e2e8f0';
        drawRoundedRect(ctx, leftX - 4, y + 1, contentW + 8, row.rowH - 2, 4);
        ctx.fill();
      } else if (idx < sec.measuredRows.length - 1 && !sec.measuredRows[idx + 1]?.highlight) {
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(leftX, y + row.rowH);
        ctx.lineTo(rightX, y + row.rowH);
        ctx.stroke();
      }

      const colonX = leftX + keyColW;
      const valX = colonX + colonGap;

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = row.highlight ? '#0f172a' : '#1e293b';
      ctx.font = `${row.highlight ? '800' : '600'} ${labelFontSize}px ${FONT_SANS}`;
      row.labelLines.forEach((l, li) => {
        ctx.fillText(l, leftX + 2, y + row.padV + li * lineStep);
      });
      if (row.sublabel) {
        ctx.fillStyle = '#334155';
        ctx.font = `600 ${subFontSize}px ${FONT_SANS}`;
        ctx.fillText(
          row.sublabel,
          leftX + 2,
          y + row.padV + row.labelLines.length * lineStep + 1
        );
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = row.highlight ? '#0f172a' : '#1e293b';
      ctx.font = `${row.highlight ? '800' : '700'} ${labelFontSize}px ${FONT_SANS}`;
      ctx.fillText(':', colonX, y + row.padV);

      ctx.textAlign = 'left';
      ctx.fillStyle = row.valueColor || '#0f172a';
      ctx.font = `${row.bold || row.highlight ? '800' : '700'} ${valFontSize}px ${FONT_SANS}`;
      row.valLines.forEach((l, li) => {
        ctx.fillText(l, valX, y + row.padV + li * lineStep);
      });

      y += row.rowH;
    });
  });

  // Compact DBBL-style bottom footer with permanent QR + Live Website note + Print Date
  y += 14;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(leftX, y);
  ctx.lineTo(rightX, y);
  ctx.stroke();
  y += 12;

  const qrSize = isPdf ? 68 : 60;
  const qrPad = 4;
  const qrBoxSize = qrSize + qrPad * 2;

  if (qrImg && qrImg.naturalWidth > 0) {
    ctx.fillStyle = '#ffffff';
    drawRoundedRect(ctx, leftX, y, qrBoxSize, qrBoxSize, 6);
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.drawImage(qrImg, leftX + qrPad, y + qrPad, qrSize, qrSize);
  }

  const footerTextX = qrImg && qrImg.naturalWidth > 0 ? leftX + qrBoxSize + 14 : centerX;
  ctx.textAlign = qrImg && qrImg.naturalWidth > 0 ? 'left' : 'center';
  ctx.textBaseline = 'top';

  ctx.fillStyle = '#0f172a';
  ctx.font = `700 ${isPdf ? 12.5 : 11.5}px ${FONT_SANS}`;
  ctx.fillText(
    bangla
      ? 'লাইভ বিস্তারিত দেখতে স্ক্যান বা ভিজিট করুন:'
      : 'Scan or visit for live account details:',
    footerTextX,
    y + 2
  );

  ctx.fillStyle = '#1d4ed8';
  ctx.font = `700 ${isPdf ? 12.5 : 11.5}px ${FONT_SANS}`;
  ctx.fillText(DASHBOARD_LIVE_URL, footerTextX, y + (isPdf ? 20 : 18));

  ctx.fillStyle = '#334155';
  ctx.font = `600 ${isPdf ? 11.5 : 10.5}px ${FONT_SANS}`;
  ctx.fillText(
    bangla
      ? 'এই রসিদটি জি৪এস কুমিল্লা ইমপ্রেস্ট সিস্টেম থেকে তৈরি।'
      : 'Generated automatically by G4S Cumilla Imprest System.',
    footerTextX,
    y + (isPdf ? 38 : 35)
  );

  if (footerPrintDate) {
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 ${isPdf ? 11.5 : 10.5}px ${FONT_SANS}`;
    ctx.fillText(footerPrintDate, footerTextX, y + (isPdf ? 55 : 50));
  }

  await yieldToUi();
  assertNotAborted(signal);
  onProgress?.(90, bangla ? 'ফাইল তৈরি হচ্ছে...' : 'Finalizing file...');
  return canvas;
}

export async function generateMemoA4Pdf(opts: Omit<MemoRenderOptions, 'format'>): Promise<jsPDF> {
  const canvas = await generateMemoCanvas({ ...opts, format: 'pdf' });
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const imgData = canvas.toDataURL('image/jpeg', 0.98);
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

let stylesSanitizedOnce = false;

export async function ensureHtml2CanvasSafeStyles(): Promise<void> {
  if (stylesSanitizedOnce) return;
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
    stylesSanitizedOnce = true;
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
    imageTimeout: 3000,
    ignoreElements: (el) => {
      if (!el || el.nodeType !== 1) return false;
      const tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'NOSCRIPT' || tag === 'IFRAME') return true;
      if (el.parentElement === document.body && el !== element && !el.contains(element)) {
        return true;
      }
      return false;
    },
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
  const imgData = canvas.toDataURL('image/jpeg', 0.92);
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
    const imgData = canvas.toDataURL('image/jpeg', 0.92);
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
      sliceCanvas.toDataURL('image/jpeg', 0.92),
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
