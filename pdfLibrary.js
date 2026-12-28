/**
 * Developer PDF Library Upload Module (pdfLibrary.js)
 * Features:
 *  - Lists all .pdf files from g4scumilla/PDF-Upload-Library release "pdf-library-v1"
 *  - Uploads / replaces PDFs (<= 4 MB) securely via /api/pdf-library (server holds GitHub token)
 *  - Inline-confirmed delete (no window.confirm / window.alert)
 *  - Automatically populates "Download Official Form" (#tools-download-view)
 */

import { showAppToast } from './feedbackToast.js';

const SESSION_KEY_STORAGE = 'g4s_pdf_upload_key_session_v1';
const MAX_PDF_BYTES = 4 * 1024 * 1024;
const SAFE_PDF_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,115}\.pdf$/i;

const BUILT_IN_LABELS = {
  'PF_Inclusion_App_Form.pdf': {
    en: 'PF Inclusion Form',
    bn: 'পিএফ অন্তর্ভুক্তি ফরম'
  },
  'Rank_Down_Form_Updated.pdf': {
    en: 'Rank Down Form',
    bn: 'র‍্যাংক ডাউন ফরম'
  }
};

const pdfState = {
  deps: {
    isDeveloperLoggedIn: () => false,
    t: (k) => k,
    getLang: () => 'en',
    recordMasterlog: null
  },
  els: {},
  initialized: false,
  files: [],
  source: 'default',
  warning: '',
  uploadConfigured: true,
  authConfigured: true,
  loading: false,
  uploading: false,
  deletingName: '',
  pendingDeleteName: '',
  selectedFile: null,
  bannerTimer: null,
  loadedOnce: false
};

function tr(key, fallback, vars = null) {
  let text = fallback;
  if (typeof pdfState.deps.t === 'function') {
    const res = pdfState.deps.t(key);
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

function safeDownloadHref(url) {
  const s = String(url || '').trim();
  if (s.startsWith('/api/download-app?')) return s;
  return '#tools-download';
}

const SHARE_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line></svg>';
const PRINT_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>';
const DOWNLOAD_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>';

function buildWhatsAppShareUrl(title, downloadPath) {
  const safePath = safeDownloadHref(downloadPath);
  const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
  const fullUrl = safePath.startsWith('/') && origin ? `${origin}${safePath}` : safePath;
  const text = `${title}\nDownload PDF: ${fullUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

function buildInlinePdfUrl(downloadPath) {
  const safePath = safeDownloadHref(downloadPath);
  if (!safePath.startsWith('/api/download-app?')) return safePath;
  return safePath.includes('inline=1') ? safePath : `${safePath}&inline=1`;
}

const pdfBlobCache = new Map();

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read PDF data'));
    reader.readAsDataURL(blob);
  });
}

async function getPdfBlobCached(downloadPath) {
  const safePath = safeDownloadHref(downloadPath);
  if (!safePath.startsWith('/api/download-app?')) {
    throw new Error('Invalid PDF URL');
  }
  const inlineUrl = buildInlinePdfUrl(safePath);
  const cached = pdfBlobCache.get(inlineUrl);
  if (cached) return cached;

  const resp = await fetch(inlineUrl, { credentials: 'same-origin' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const arrayBuf = await resp.arrayBuffer();
  const blob = new Blob([arrayBuf], { type: 'application/pdf' });
  // Keep cache small and light on phone RAM
  if (pdfBlobCache.size >= 8) {
    const oldestKey = pdfBlobCache.keys().next().value;
    if (oldestKey) pdfBlobCache.delete(oldestKey);
  }
  pdfBlobCache.set(inlineUrl, blob);
  return blob;
}

function canUseNativeAndroidFileShare() {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.AndroidBlobBridge) &&
    typeof window.AndroidBlobBridge.saveBase64File === 'function'
  );
}

function canUseNativeAndroidFileDownload() {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.AndroidBlobBridge) &&
    typeof window.AndroidBlobBridge.downloadBase64File === 'function'
  );
}

async function downloadActualPdfFile({ downloadUrl, filename, triggerBtn }) {
  const safePath = safeDownloadHref(downloadUrl);
  if (!safePath.startsWith('/api/download-app?')) return;
  const cleanName = sanitizeClientFilename(filename || 'document.pdf') || 'document.pdf';
  if (triggerBtn) triggerBtn.setAttribute('aria-busy', 'true');
  try {
    const blob = await getPdfBlobCached(safePath);
    if (canUseNativeAndroidFileDownload()) {
      const dataUrl = await blobToDataUrl(blob);
      window.AndroidBlobBridge.downloadBase64File(dataUrl, cleanName, 'application/pdf');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = cleanName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch {
    showAppToast('error', 'Could not download PDF right now. Please try again.', {
      sourceId: 'pdf-download',
      autoDismissMs: 3200
    });
  } finally {
    if (triggerBtn) triggerBtn.removeAttribute('aria-busy');
  }
}

function canUseWebFileShare(file) {
  try {
    return (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    );
  } catch {
    return false;
  }
}

async function shareActualPdfFile({ downloadUrl, filename, title, triggerBtn }) {
  const safePath = safeDownloadHref(downloadUrl);
  if (!safePath.startsWith('/api/download-app?')) return;
  if (triggerBtn && triggerBtn.classList.contains('is-sharing')) return;

  const cleanName = sanitizeClientFilename(filename || 'document.pdf') || 'document.pdf';
  const cleanTitle = String(title || cleanName).trim() || cleanName;
  const fallbackWaUrl = buildWhatsAppShareUrl(cleanTitle, safePath);

  if (triggerBtn) {
    triggerBtn.classList.add('is-sharing');
    triggerBtn.setAttribute('aria-busy', 'true');
  }

  try {
    // Fast path: if the PDF blob is already cached (e.g. from Preview), call Web Share synchronously to preserve user gesture
    const inlineUrl = buildInlinePdfUrl(safePath);
    const syncCachedBlob = pdfBlobCache.get(inlineUrl);
    if (!canUseNativeAndroidFileShare() && syncCachedBlob) {
      const pdfFile = new File([syncCachedBlob], cleanName, { type: 'application/pdf' });
      if (canUseWebFileShare(pdfFile)) {
        await navigator.share({ files: [pdfFile], title: cleanTitle });
        return;
      }
    }

    // 1. Existing Android APK native bridge -> attaches the actual .pdf file directly to WhatsApp/share sheet
    if (canUseNativeAndroidFileShare()) {
      const blob = await getPdfBlobCached(safePath);
      const dataUrl = await blobToDataUrl(blob);
      window.AndroidBlobBridge.saveBase64File(dataUrl, cleanName, 'application/pdf');
      return;
    }

    // 2. Mobile browsers (Android Chrome / iOS Safari) -> Web Share API with actual PDF File attachment
    const testBlob = await getPdfBlobCached(safePath);
    const pdfFile = new File([testBlob], cleanName, { type: 'application/pdf' });
    if (canUseWebFileShare(pdfFile)) {
      await navigator.share({
        files: [pdfFile],
        title: cleanTitle
      });
      return;
    }

    // 3. Desktop browsers that do not support attaching files via Web Share -> open WhatsApp link fallback
    const link = document.createElement('a');
    link.href = fallbackWaUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch (err) {
    // User canceled share sheet -> stay quiet, do not open a link
    if (err && (err.name === 'AbortError' || String(err).includes('AbortError'))) {
      return;
    }
    if (err && (err.name === 'NotAllowedError' || String(err).includes('NotAllowedError'))) {
      showAppToast('info', 'PDF ready — tap Share again to send it.', {
        sourceId: 'pdf-share',
        autoDismissMs: 3600
      });
      return;
    }
    showAppToast('error', 'Could not share PDF right now. Please try again.', {
      sourceId: 'pdf-share',
      autoDismissMs: 3200
    });
    if (triggerBtn) {
      triggerBtn.setAttribute('title', 'Could not share PDF right now');
    }
  } finally {
    if (triggerBtn) {
      triggerBtn.classList.remove('is-sharing');
      triggerBtn.removeAttribute('aria-busy');
    }
  }
}

let printCleanupTimer = null;
let savedTitleBeforePrint = null;

function cleanupPdfPrintSheet() {
  if (printCleanupTimer) {
    clearTimeout(printCleanupTimer);
    printCleanupTimer = null;
  }
  document.body.classList.remove('g4s-printing-pdf');
  const existing = document.getElementById('g4s-pdf-print-sheet');
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }
  if (savedTitleBeforePrint !== null) {
    document.title = savedTitleBeforePrint;
    savedTitleBeforePrint = null;
  }
}

async function printPdfViaWindowPrint(inlineUrl, docTitle, triggerBtn) {
  if (!inlineUrl || !inlineUrl.startsWith('/api/download-app?')) return;
  if (triggerBtn && triggerBtn.classList.contains('is-printing')) return;

  if (triggerBtn) {
    triggerBtn.classList.add('is-printing');
    triggerBtn.setAttribute('disabled', 'true');
  }

  let ownedDoc = null;
  try {
    const [pdfjsLib, blob] = await Promise.all([
      loadPdfJs(),
      getPdfBlobCached(inlineUrl)
    ]);
    const arrayBuf = await blob.arrayBuffer();
    ownedDoc = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuf) }).promise;
    const doc = ownedDoc;

    const totalPages = doc.numPages || 0;
    if (totalPages <= 0) throw new Error('Empty PDF');

    cleanupPdfPrintSheet();
    const sheet = document.createElement('div');
    sheet.id = 'g4s-pdf-print-sheet';
    sheet.setAttribute('aria-hidden', 'true');

    const imgPromises = [];
    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      const page = await doc.getPage(pageNum);
      const baseVp = page.getViewport({ scale: 1 });
      // Target crisp ~1400px width (safe memory footprint on Android WebView)
      const targetScale = Math.min(2.2, Math.max(1.25, 1400 / Math.max(1, baseVp.width)));
      const vp = page.getViewport({ scale: targetScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      await page.render({ canvas, viewport: vp }).promise;

      const pageBox = document.createElement('div');
      pageBox.className = 'g4s-pdf-print-page';

      const img = document.createElement('img');
      img.alt = '';
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      img.src = dataUrl;
      pageBox.appendChild(img);
      sheet.appendChild(pageBox);

      // Free canvas memory promptly on mobile
      canvas.width = 0;
      canvas.height = 0;

      if (typeof img.decode === 'function') {
        imgPromises.push(img.decode().catch(() => {}));
      } else {
        imgPromises.push(new Promise((resolve) => {
          img.onload = resolve;
          img.onerror = resolve;
        }));
      }
    }

    await Promise.all(imgPromises);
    document.body.appendChild(sheet);

    savedTitleBeforePrint = document.title;
    const cleanJobTitle = String(docTitle || '').trim();
    if (cleanJobTitle) document.title = cleanJobTitle;

    document.body.classList.add('g4s-printing-pdf');
    window.addEventListener('afterprint', cleanupPdfPrintSheet, { once: true });
    // Safety cleanup in case a WebView skips the afterprint event
    printCleanupTimer = setTimeout(cleanupPdfPrintSheet, 60000);

    // Give the browser one frame to apply g4s-printing-pdf before printing
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    window.print();
  } catch {
    cleanupPdfPrintSheet();
    const errEl = activePreviewModal && !activePreviewModal.classList.contains('hidden')
      ? activePreviewModal.querySelector('#dl-preview-error')
      : null;
    if (errEl) {
      errEl.classList.remove('hidden');
    } else if (triggerBtn) {
      triggerBtn.setAttribute('title', 'Could not prepare print');
    }
  } finally {
    if (ownedDoc) {
      try { await ownedDoc.destroy(); } catch {}
    }
    if (triggerBtn) {
      triggerBtn.classList.remove('is-printing');
      triggerBtn.removeAttribute('disabled');
    }
  }
}

let globalPdfHandlersBound = false;
let activePreviewModal = null;
let pdfJsPromise = null;
let activePreviewRenderId = 0;
let activePdfDoc = null;
let activePreviewState = {
  inlineUrl: '',
  zoom: 1,
  pageCount: 0
};

async function loadPdfJs() {
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      const [pdfjsLib, workerMod] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url')
      ]);
      const workerUrl = workerMod && workerMod.default ? workerMod.default : '';
      if (workerUrl && pdfjsLib.GlobalWorkerOptions) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
      }
      return pdfjsLib;
    })().catch((err) => {
      pdfJsPromise = null;
      throw err;
    });
  }
  return pdfJsPromise;
}

function updatePreviewZoomUI(modal) {
  if (!modal) return;
  const pctEl = modal.querySelector('#dl-preview-zoom-pct');
  const outBtn = modal.querySelector('[data-dl-zoom="out"]');
  const inBtn = modal.querySelector('[data-dl-zoom="in"]');
  if (pctEl) pctEl.textContent = `${Math.round(activePreviewState.zoom * 100)}%`;
  if (outBtn) outBtn.disabled = activePreviewState.zoom <= 0.75;
  if (inBtn) inBtn.disabled = activePreviewState.zoom >= 2;
}

async function renderActivePdfPages(modal, renderId) {
  if (!modal || !activePdfDoc) return;
  const pagesEl = modal.querySelector('#dl-preview-pages');
  const loading = modal.querySelector('#dl-preview-loading');
  const errorEl = modal.querySelector('#dl-preview-error');
  const toolbar = modal.querySelector('#dl-preview-toolbar');
  const pageInfo = modal.querySelector('#dl-preview-page-info');
  const scrollWrap = modal.querySelector('#dl-preview-scroll');

  if (!pagesEl || !scrollWrap) return;

  pagesEl.innerHTML = '';
  if (errorEl) errorEl.classList.add('hidden');
  if (loading) loading.classList.remove('hidden');

  const totalPages = activePdfDoc.numPages || 0;
  activePreviewState.pageCount = totalPages;
  if (pageInfo) {
    pageInfo.textContent = totalPages === 1 ? '1 page' : `${totalPages} pages`;
  }
  if (toolbar) toolbar.classList.toggle('hidden', totalPages <= 0);
  updatePreviewZoomUI(modal);

  // Measure exact inner content width so 100% zoom fits cleanly with zero horizontal scrollbar
  const cs = typeof window !== 'undefined' && window.getComputedStyle ? window.getComputedStyle(scrollWrap) : null;
  const padX = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 24;
  const rawWidth = scrollWrap.clientWidth || Math.min(window.innerWidth - 20, 820);
  const availWidth = Math.max(220, rawWidth - padX - 4);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      if (renderId !== activePreviewRenderId) return;
      const page = await activePdfDoc.getPage(pageNum);
      if (renderId !== activePreviewRenderId) return;

      const baseViewport = page.getViewport({ scale: 1 });
      const fitScale = availWidth / baseViewport.width;
      const displayScale = fitScale * activePreviewState.zoom;
      const cssViewport = page.getViewport({ scale: displayScale });
      const renderViewport = page.getViewport({ scale: displayScale * dpr });

      const pageWrap = document.createElement('div');
      pageWrap.className = 'dl-preview-page-wrap';

      if (totalPages > 1) {
        const badge = document.createElement('span');
        badge.className = 'dl-preview-page-badge';
        badge.textContent = `${pageNum} / ${totalPages}`;
        pageWrap.appendChild(badge);
      }

      const canvas = document.createElement('canvas');
      canvas.className = 'dl-preview-canvas';
      canvas.width = Math.max(1, Math.floor(renderViewport.width));
      canvas.height = Math.max(1, Math.floor(renderViewport.height));
      canvas.style.width = `${Math.floor(cssViewport.width)}px`;
      canvas.style.height = `${Math.floor(cssViewport.height)}px`;

      pageWrap.appendChild(canvas);
      pagesEl.appendChild(pageWrap);

      await page.render({ canvas, viewport: renderViewport }).promise;
      if (renderId !== activePreviewRenderId) return;
      if (pageNum === 1 && loading) {
        loading.classList.add('hidden');
      }
    }
    if (loading) loading.classList.add('hidden');
  } catch {
    if (renderId !== activePreviewRenderId) return;
    if (loading) loading.classList.add('hidden');
    if (errorEl) errorEl.classList.remove('hidden');
  }
}

async function loadAndRenderPdfInModal(modal, inlineUrl) {
  const renderId = ++activePreviewRenderId;
  const pagesEl = modal.querySelector('#dl-preview-pages');
  const loading = modal.querySelector('#dl-preview-loading');
  const errorEl = modal.querySelector('#dl-preview-error');
  const toolbar = modal.querySelector('#dl-preview-toolbar');
  const scrollWrap = modal.querySelector('#dl-preview-scroll');

  if (activePdfDoc) {
    try {
      await activePdfDoc.destroy();
    } catch {
      // Ignore cleanup errors
    }
    activePdfDoc = null;
  }

  activePreviewState = { inlineUrl, zoom: 1, pageCount: 0 };
  if (pagesEl) pagesEl.innerHTML = '';
  if (toolbar) toolbar.classList.add('hidden');
  if (errorEl) errorEl.classList.add('hidden');
  if (loading) loading.classList.remove('hidden');
  if (scrollWrap) scrollWrap.scrollTop = 0;

  try {
    const [pdfjsLib, blob] = await Promise.all([
      loadPdfJs(),
      getPdfBlobCached(inlineUrl)
    ]);
    if (renderId !== activePreviewRenderId) return;
    const arrayBuf = await blob.arrayBuffer();
    if (renderId !== activePreviewRenderId) return;

    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuf) });
    const doc = await loadingTask.promise;
    if (renderId !== activePreviewRenderId) {
      try { await doc.destroy(); } catch {}
      return;
    }
    activePdfDoc = doc;
    await renderActivePdfPages(modal, renderId);
  } catch {
    if (renderId !== activePreviewRenderId) return;
    if (loading) loading.classList.add('hidden');
    if (errorEl) errorEl.classList.remove('hidden');
  }
}

function closePdfPreviewModal() {
  activePreviewRenderId += 1;
  if (activePdfDoc) {
    const docToClose = activePdfDoc;
    activePdfDoc = null;
    try { void docToClose.destroy(); } catch {}
  }
  if (!activePreviewModal) return;
  activePreviewModal.classList.add('hidden');
  document.body.classList.remove('dl-preview-open');
  const pagesEl = activePreviewModal.querySelector('#dl-preview-pages');
  if (pagesEl) pagesEl.innerHTML = '';
}

function ensurePdfPreviewModal() {
  let modal = document.getElementById('dl-preview-modal');
  if (modal) {
    activePreviewModal = modal;
    return modal;
  }
  modal = document.createElement('div');
  modal.id = 'dl-preview-modal';
  modal.className = 'dl-preview-backdrop hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'dl-preview-title');
  modal.innerHTML = `
    <div class="dl-preview-dialog">
      <div class="dl-preview-header">
        <div class="dl-preview-head-left">
          <span class="dl-preview-badge" aria-hidden="true">PDF</span>
          <div class="dl-preview-head-meta">
            <h3 id="dl-preview-title" class="dl-preview-title">PDF Preview</h3>
            <p id="dl-preview-sub" class="dl-preview-sub"></p>
          </div>
        </div>
        <button type="button" class="dl-preview-close" data-dl-preview-close="true" aria-label="Close preview" title="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>
      <div id="dl-preview-toolbar" class="dl-preview-toolbar hidden">
        <span id="dl-preview-page-info" class="dl-preview-page-info"></span>
        <div class="dl-preview-zoom-group" aria-label="Zoom controls">
          <button type="button" class="dl-preview-zoom-btn" data-dl-zoom="out" aria-label="Zoom out" title="Zoom out">−</button>
          <span id="dl-preview-zoom-pct" class="dl-preview-zoom-pct">100%</span>
          <button type="button" class="dl-preview-zoom-btn" data-dl-zoom="in" aria-label="Zoom in" title="Zoom in">+</button>
        </div>
      </div>
      <div class="dl-preview-body">
        <div class="dl-preview-loading" id="dl-preview-loading">
          <span class="dl-preview-spinner" aria-hidden="true"></span>
          <span>Loading PDF preview...</span>
        </div>
        <div id="dl-preview-error" class="dl-preview-error hidden">
          <p>Could not load preview right now.</p>
          <button type="button" class="dl-preview-retry-btn" data-dl-preview-retry="true">Try again</button>
        </div>
        <div id="dl-preview-scroll" class="dl-preview-scroll">
          <div id="dl-preview-pages" class="dl-preview-pages"></div>
        </div>
      </div>
      <div class="dl-preview-footer">
        <a id="dl-preview-wa-btn" href="#" data-dl-wa="true" data-dl-wa-url="" data-dl-wa-filename="" data-dl-wa-title="" target="_blank" rel="noopener noreferrer" class="dl-preview-btn-wa is-primary-action" aria-label="Share PDF" title="Share PDF">
          ${SHARE_ICON_SVG}
          <span>Share</span>
        </a>
        <button id="dl-preview-print-btn" type="button" data-dl-print="true" data-dl-url="" data-dl-title="" class="dl-preview-btn-print-mini" aria-label="Print PDF" title="Print PDF">
          ${PRINT_ICON_SVG}
          <span>Print</span>
        </button>
        <a id="dl-preview-download-btn" href="#" download="" data-dl-download="true" data-dl-download-url="" data-dl-download-filename="" class="dl-preview-btn-download">
          ${DOWNLOAD_ICON_SVG}
          <span>Download</span>
        </a>
      </div>
    </div>
  `;

  modal.addEventListener('click', (e) => {
    const t = e.target;
    if (t === modal || (t && t.closest && t.closest('[data-dl-preview-close="true"]'))) {
      closePdfPreviewModal();
      return;
    }
    const retryBtn = t && t.closest ? t.closest('[data-dl-preview-retry="true"]') : null;
    if (retryBtn && activePreviewState.inlineUrl) {
      void loadAndRenderPdfInModal(modal, activePreviewState.inlineUrl);
      return;
    }
    const zoomBtn = t && t.closest ? t.closest('[data-dl-zoom]') : null;
    if (zoomBtn && activePdfDoc) {
      const dir = zoomBtn.getAttribute('data-dl-zoom');
      const nextZoom = dir === 'in'
        ? Math.min(2, Math.round((activePreviewState.zoom + 0.25) * 100) / 100)
        : Math.max(0.75, Math.round((activePreviewState.zoom - 0.25) * 100) / 100);
      if (nextZoom !== activePreviewState.zoom) {
        activePreviewState.zoom = nextZoom;
        const nextId = ++activePreviewRenderId;
        void renderActivePdfPages(modal, nextId);
      }
    }
  });

  document.body.appendChild(modal);
  activePreviewModal = modal;
  return modal;
}

function openPdfPreviewModal({ title, filename, downloadUrl, sizeText }) {
  const safePath = safeDownloadHref(downloadUrl);
  if (!safePath.startsWith('/api/download-app?')) return;

  const modal = ensurePdfPreviewModal();
  const safeTitle = String(title || 'PDF Document').trim() || 'PDF Document';
  const safeFile = String(filename || 'document.pdf').trim() || 'document.pdf';
  const inlineUrl = buildInlinePdfUrl(safePath);
  const waUrl = buildWhatsAppShareUrl(safeTitle, safePath);

  const titleEl = modal.querySelector('#dl-preview-title');
  const subEl = modal.querySelector('#dl-preview-sub');
  const downloadBtn = modal.querySelector('#dl-preview-download-btn');
  const waBtn = modal.querySelector('#dl-preview-wa-btn');
  const printBtn = modal.querySelector('#dl-preview-print-btn');

  if (titleEl) titleEl.textContent = safeTitle;
  const metaParts = [safeFile];
  if (sizeText) metaParts.unshift(sizeText);
  if (subEl) subEl.textContent = metaParts.join(' · ');

  if (downloadBtn) {
    downloadBtn.setAttribute('href', safePath);
    downloadBtn.setAttribute('download', safeFile);
    downloadBtn.setAttribute('data-dl-download-url', safePath);
    downloadBtn.setAttribute('data-dl-download-filename', safeFile);
  }
  if (waBtn) {
    waBtn.setAttribute('href', waUrl);
    waBtn.setAttribute('data-dl-wa-url', safePath);
    waBtn.setAttribute('data-dl-wa-filename', safeFile);
    waBtn.setAttribute('data-dl-wa-title', safeTitle);
  }
  if (printBtn) {
    printBtn.setAttribute('data-dl-url', inlineUrl);
    printBtn.setAttribute('data-dl-title', safeTitle);
  }

  modal.classList.remove('hidden');
  document.body.classList.add('dl-preview-open');

  // Defer slightly so modal layout width is measured accurately
  requestAnimationFrame(() => {
    void loadAndRenderPdfInModal(modal, inlineUrl);
  });
}

function bindGlobalPrintHandler() {
  if (globalPdfHandlersBound) return;
  globalPdfHandlersBound = true;

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activePreviewModal && !activePreviewModal.classList.contains('hidden')) {
      closePdfPreviewModal();
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.closest) {
      const trigger = e.target.closest('div[data-dl-preview="true"]');
      if (!trigger) return;
      const url = trigger.getAttribute('data-dl-url') || '';
      if (!url.startsWith('/api/download-app?')) return;
      e.preventDefault();
      openPdfPreviewModal({
        title: trigger.getAttribute('data-dl-title') || trigger.textContent || 'PDF Document',
        filename: trigger.getAttribute('data-dl-filename') || 'document.pdf',
        downloadUrl: url,
        sizeText: trigger.getAttribute('data-dl-size') || ''
      });
    }
  });

  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!target || !target.closest) return;

    const previewTrigger = target.closest('[data-dl-preview="true"]');
    if (previewTrigger) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (typeof e.button === 'number' && e.button !== 0)) {
        return;
      }
      const url = previewTrigger.getAttribute('data-dl-url') || previewTrigger.getAttribute('href') || '';
      if (!url.startsWith('/api/download-app?')) return;
      e.preventDefault();
      openPdfPreviewModal({
        title: previewTrigger.getAttribute('data-dl-title') || previewTrigger.textContent || 'PDF Document',
        filename: previewTrigger.getAttribute('data-dl-filename') || previewTrigger.getAttribute('download') || 'document.pdf',
        downloadUrl: url,
        sizeText: previewTrigger.getAttribute('data-dl-size') || ''
      });
      return;
    }

    const waTrigger = target.closest('[data-dl-wa="true"]');
    if (waTrigger) {
      const waPdfUrl = waTrigger.getAttribute('data-dl-wa-url') || '';
      if (waPdfUrl.startsWith('/api/download-app?')) {
        // Always intercept inside Android APK or file-share-capable browsers so the ACTUAL PDF file is shared
        const useRealFileShare =
          canUseNativeAndroidFileShare() ||
          (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function');
        if (useRealFileShare) {
          e.preventDefault();
          void shareActualPdfFile({
            downloadUrl: waPdfUrl,
            filename: waTrigger.getAttribute('data-dl-wa-filename') || 'document.pdf',
            title: waTrigger.getAttribute('data-dl-wa-title') || 'PDF Document',
            triggerBtn: waTrigger
          });
          return;
        }
      }
    }

    const downloadTrigger = target.closest('[data-dl-download="true"]');
    if (downloadTrigger && canUseNativeAndroidFileDownload()) {
      const dlPdfUrl = downloadTrigger.getAttribute('data-dl-download-url') || downloadTrigger.getAttribute('href') || '';
      if (dlPdfUrl.startsWith('/api/download-app?')) {
        e.preventDefault();
        void downloadActualPdfFile({
          downloadUrl: dlPdfUrl,
          filename: downloadTrigger.getAttribute('data-dl-download-filename') || downloadTrigger.getAttribute('download') || 'document.pdf',
          triggerBtn: downloadTrigger
        });
        return;
      }
    }

    const printBtn = target.closest('[data-dl-print="true"]');
    if (!printBtn) return;
    e.preventDefault();
    const url = printBtn.getAttribute('data-dl-url') || printBtn.getAttribute('href') || '';
    const title = printBtn.getAttribute('data-dl-title') || 'PDF Document';
    if (!url.startsWith('/api/download-app?')) return;
    void printPdfViaWindowPrint(buildInlinePdfUrl(url), title, printBtn);
  });
}

function hydrateStaticWhatsAppLinks() {
  document.querySelectorAll('#tools-download-view a[data-dl-wa="true"]').forEach((link) => {
    const title = link.getAttribute('data-dl-wa-title') || 'PDF Document';
    const path = link.getAttribute('data-dl-wa-url') || '';
    link.setAttribute('href', buildWhatsAppShareUrl(title, path));
  });
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${Math.max(1, Math.round(n / (1024 * 1024)))} MB`;
}

function formatDateShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function humanizeFilename(filename) {
  const lang = typeof pdfState.deps.getLang === 'function' ? pdfState.deps.getLang() : 'en';
  const builtIn = BUILT_IN_LABELS[filename];
  if (builtIn) return lang === 'bn' ? builtIn.bn : builtIn.en;
  return String(filename || '')
    .replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeClientFilename(raw) {
  const base = String(raw || '')
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .pop() || '';
  const cleaned = base
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9._-]/g, '')
    .replace(/\.{2,}/g, '_')
    .replace(/^[._-]+/, '');
  if (!cleaned) return '';
  const withExt = cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
  if (withExt.length > 120) {
    return `${withExt.slice(0, -4).slice(0, 116)}.pdf`;
  }
  return SAFE_PDF_FILENAME_RE.test(withExt) ? withExt : '';
}

function getSavedSessionKey() {
  try {
    return sessionStorage.getItem(SESSION_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

function setSavedSessionKey(val) {
  try {
    if (val) sessionStorage.setItem(SESSION_KEY_STORAGE, val);
    else sessionStorage.removeItem(SESSION_KEY_STORAGE);
  } catch {
    // Ignore storage errors
  }
}

function getCurrentPasscode() {
  const inputEl = pdfState.els.passcodeInput;
  if (inputEl) {
    return String(inputEl.value || '').trim();
  }
  return getSavedSessionKey().trim();
}

async function parseJsonSafe(resp) {
  const text = await resp.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { ok: false, error: resp.ok ? 'Invalid server response.' : `Server error (${resp.status}). ${text.slice(0, 120)}` };
  }
}

function showBanner(kind, message, autoHideMs = 0) {
  const banner = pdfState.els.banner;
  const textEl = pdfState.els.bannerText;
  if (!banner || !textEl) return;
  if (pdfState.bannerTimer) {
    clearTimeout(pdfState.bannerTimer);
    pdfState.bannerTimer = null;
  }
  if (!message) {
    banner.classList.add('hidden');
    textEl.textContent = '';
    return;
  }
  banner.className = `pdfu-banner pdfu-banner-${kind}`;
  textEl.textContent = message;
  banner.classList.remove('hidden');
  if (autoHideMs > 0) {
    pdfState.bannerTimer = setTimeout(() => {
      banner.classList.add('hidden');
      pdfState.bannerTimer = null;
    }, autoHideMs);
  }
}

function syncGate() {
  const devOn = Boolean(pdfState.deps.isDeveloperLoggedIn && pdfState.deps.isDeveloperLoggedIn());
  if (pdfState.els.gate) pdfState.els.gate.classList.toggle('hidden', devOn);
  if (pdfState.els.workspace) pdfState.els.workspace.classList.toggle('hidden', !devOn);
  return devOn;
}

function renderSetupNotice() {
  const el = pdfState.els.setupNotice;
  if (!el) return;
  const missing = [];
  if (!pdfState.uploadConfigured) missing.push('GITHUB_PDF_TOKEN');
  if (!pdfState.authConfigured) missing.push('PDF_UPLOAD_PASSCODE');
  if (missing.length === 0) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  const names = missing.map((m) => `<code>${escapeHtml(m)}</code>`).join(' &amp; ');
  el.innerHTML = `
    <strong>${escapeHtml(tr('pdfu.setupTitle', 'One-time server setup needed'))}</strong>
    <p>${tr('pdfu.setupBody', 'To enable PDF upload & delete, add these server Environment Variables (in Vercel Project Settings → Environment Variables, then redeploy):')} ${names}</p>
    <p class="pdfu-setup-hint">${escapeHtml(tr('pdfu.setupHint', 'Viewing and downloading existing PDFs already works.'))}</p>
  `;
  el.classList.remove('hidden');
}

const DL_TONES = ['emerald', 'indigo', 'rose', 'amber', 'sky', 'violet'];

function getDownloadCardTone(filename, index) {
  if (filename === 'PF_Inclusion_App_Form.pdf') return 'emerald';
  if (filename === 'Rank_Down_Form_Updated.pdf') return 'indigo';
  return DL_TONES[(index + 2) % DL_TONES.length];
}

function renderDownloadCentreList() {
  const listEl = document.querySelector('#tools-download-view .tools-link-list');
  if (!listEl || !Array.isArray(pdfState.files) || pdfState.files.length === 0) return;

  const tapLabel = escapeHtml(tr('tools.dl.tapChip', 'Tap to preview'));
  listEl.innerHTML = pdfState.files
    .map((item, idx) => {
      const safeName = escapeHtml(item.name);
      const safeHref = safeDownloadHref(item.downloadUrl);
      const href = escapeHtml(safeHref);
      const rawTitle = humanizeFilename(item.name);
      const title = escapeHtml(rawTitle);
      const waHref = escapeHtml(buildWhatsAppShareUrl(rawTitle, safeHref));
      const printHref = escapeHtml(buildInlinePdfUrl(safeHref));
      const sizeText = formatBytes(item.size);
      const safeSizeAttr = escapeHtml(sizeText);
      const tone = getDownloadCardTone(item.name, idx);
      const metaText = escapeHtml(sizeText ? `${sizeText} · ${tr('tools.dl.tapChip', 'Tap to preview')}` : tr('tools.dl.tapChip', 'Tap to preview'));
      const idAttr = item.name === 'PF_Inclusion_App_Form.pdf'
        ? ' id="pf-form-download-link"'
        : item.name === 'Rank_Down_Form_Updated.pdf'
          ? ' id="rankdown-form-download-link"'
          : '';
      return `
        <div class="tools-link-row dl-card is-tone-${tone}">
          <a href="${href}" download="${safeName}"${idAttr} data-dl-preview="true" data-dl-title="${title}" data-dl-filename="${safeName}" data-dl-url="${href}" data-dl-size="${safeSizeAttr}" class="tools-link-left dl-card-main">
            <span class="tools-pdf-badge dl-card-badge" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"></path>
                <path d="M14 2v6h6"></path>
                <line x1="8" y1="13" x2="16" y2="13"></line>
                <line x1="8" y1="17" x2="13" y2="17"></line>
              </svg>
            </span>
            <span class="tools-link-meta">
              <span class="tools-link-title">${title}</span>
              <span class="dl-card-meta-row">
                <span class="dl-card-chip">PDF</span>
                <span class="tools-link-sub">${sizeText ? metaText : tapLabel}</span>
              </span>
            </span>
          </a>
          <span class="dl-card-actions">
            <a href="${waHref}" data-dl-wa="true" data-dl-wa-url="${href}" data-dl-wa-filename="${safeName}" data-dl-wa-title="${title}" target="_blank" rel="noopener noreferrer" class="dl-card-wa-btn is-primary-action" aria-label="Share PDF" title="Share PDF">
              ${SHARE_ICON_SVG}
              <span>Share</span>
            </a>
            <button type="button" data-dl-print="true" data-dl-url="${printHref}" data-dl-title="${title}" class="dl-card-print-btn" aria-label="Print PDF" title="Print PDF">
              ${PRINT_ICON_SVG}
              <span>Print</span>
            </button>
            <a href="${href}" download="${safeName}" data-dl-download="true" data-dl-download-url="${href}" data-dl-download-filename="${safeName}" class="dl-card-action" aria-label="Download PDF" title="Download PDF">
              ${DOWNLOAD_ICON_SVG}
              <span>Download</span>
            </a>
          </span>
        </div>
      `;
    })
    .join('');
}

function renderFilesList() {
  const listEl = pdfState.els.list;
  const countEl = pdfState.els.count;
  if (countEl) {
    countEl.textContent = String(pdfState.files.length);
  }
  if (!listEl) return;

  if (pdfState.loading) {
    listEl.innerHTML = `<div class="pdfu-empty">${escapeHtml(tr('pdfu.loading', 'Loading PDF library...'))}</div>`;
    return;
  }

  if (!pdfState.files.length) {
    listEl.innerHTML = `<div class="pdfu-empty">${escapeHtml(tr('pdfu.empty', 'No PDF files found in the release yet.'))}</div>`;
    return;
  }

  listEl.innerHTML = pdfState.files
    .map((item) => {
      const safeName = escapeHtml(item.name);
      const rawTitle = humanizeFilename(item.name);
      const title = escapeHtml(rawTitle);
      const safeHref = safeDownloadHref(item.downloadUrl);
      const href = escapeHtml(safeHref);
      const waHref = escapeHtml(buildWhatsAppShareUrl(rawTitle, safeHref));
      const printHref = escapeHtml(buildInlinePdfUrl(safeHref));
      const metaParts = [];
      const sizeStr = formatBytes(item.size);
      const dateStr = formatDateShort(item.updatedAt);
      if (sizeStr) metaParts.push(sizeStr);
      if (dateStr) metaParts.push(dateStr);
      const metaLine = escapeHtml(metaParts.length ? metaParts.join(' · ') : item.name);
      const isConfirming = pdfState.pendingDeleteName === item.name;
      const isDeleting = pdfState.deletingName === item.name;
      const canDelete = pdfState.source === 'github' && Boolean(item.id);

      const actionButtons = isConfirming
        ? `
          <button type="button" class="pdfu-btn-danger-sm" data-pdfu-confirm-del="${safeName}" ${isDeleting ? 'disabled' : ''}>
            ${escapeHtml(isDeleting ? tr('pdfu.deleting', 'Deleting...') : tr('pdfu.confirmDelete', 'Confirm'))}
          </button>
          <button type="button" class="pdfu-btn-ghost-sm" data-pdfu-cancel-del="${safeName}" ${isDeleting ? 'disabled' : ''}>
            ${escapeHtml(tr('pdfu.cancel', 'Cancel'))}
          </button>
        `
        : `
          <a href="${waHref}" data-dl-wa="true" data-dl-wa-url="${href}" data-dl-wa-filename="${safeName}" data-dl-wa-title="${title}" target="_blank" rel="noopener noreferrer" class="pdfu-btn-wa-sm is-primary-action" aria-label="Share PDF" title="Share PDF">
            ${SHARE_ICON_SVG}
            <span>Share</span>
          </a>
          <button type="button" data-dl-print="true" data-dl-url="${printHref}" data-dl-title="${title}" class="pdfu-btn-print-mini" aria-label="Print PDF" title="Print PDF">
            ${PRINT_ICON_SVG}
            <span>Print</span>
          </button>
          <a href="${href}" download="${safeName}" data-dl-download="true" data-dl-download-url="${href}" data-dl-download-filename="${safeName}" class="pdfu-btn-ghost-sm">${escapeHtml(tr('pdfu.download', 'Download'))}</a>
          ${canDelete ? `<button type="button" class="pdfu-btn-del-outline-sm" data-pdfu-ask-del="${safeName}">${escapeHtml(tr('pdfu.delete', 'Delete'))}</button>` : ''}
        `;

      return `
        <div class="pdfu-file-row">
          <div class="pdfu-file-main pdfu-file-preview-trigger" role="button" tabindex="0" data-dl-preview="true" data-dl-title="${title}" data-dl-filename="${safeName}" data-dl-url="${href}" data-dl-size="${escapeHtml(sizeStr)}" aria-label="Preview ${title}">
            <span class="pdfu-file-badge" aria-hidden="true">PDF</span>
            <div class="pdfu-file-info">
              <div class="pdfu-file-title">${title}</div>
              <div class="pdfu-file-sub">${safeName}</div>
              <div class="pdfu-file-meta">${metaLine}</div>
            </div>
          </div>
          <div class="pdfu-file-actions">
            ${actionButtons}
          </div>
        </div>
      `;
    })
    .join('');
}

function updateSelectedFilePreview() {
  const preview = pdfState.els.filePreview;
  const nameInput = pdfState.els.filenameInput;
  const file = pdfState.selectedFile;
  if (!preview) return;

  if (!file) {
    preview.classList.add('hidden');
    preview.textContent = '';
    return;
  }

  const sanitized = sanitizeClientFilename(nameInput?.value || file.name);
  const tooBig = file.size > MAX_PDF_BYTES;
  const sizeLabel = formatBytes(file.size) || `${file.size} B`;
  preview.className = `pdfu-file-preview ${tooBig ? 'is-error' : ''}`;
  preview.textContent = tooBig
    ? tr('pdfu.fileTooBig', 'Selected file is {size}. Maximum allowed size is 4 MB.', { size: sizeLabel })
    : tr('pdfu.fileReady', 'Ready: {name} ({size})', { name: sanitized || file.name, size: sizeLabel });
  preview.classList.remove('hidden');
}

export async function refreshDownloadCentrePdfList() {
  try {
    const resp = await fetch('/api/pdf-library', { cache: 'no-store' });
    if (!resp.ok) return;
    const data = await parseJsonSafe(resp);
    if (!data || !data.ok || !Array.isArray(data.files)) return;
    pdfState.files = data.files;
    pdfState.source = data.source || 'github';
    pdfState.warning = data.warning || '';
    pdfState.uploadConfigured = Boolean(data.uploadConfigured);
    pdfState.authConfigured = Boolean(data.authConfigured);
    pdfState.loadedOnce = true;
    renderDownloadCentreList();
    renderSetupNotice();
    renderFilesList();
  } catch {
    // Keep built-in fallback links already in HTML
  }
}

async function loadPdfLibraryList(showSuccessToast = false) {
  pdfState.loading = true;
  renderFilesList();
  try {
    const resp = await fetch('/api/pdf-library', { cache: 'no-store' });
    const data = await parseJsonSafe(resp);
    if (!resp.ok || !data || !data.ok) {
      throw new Error((data && data.error) || 'Could not load PDF list.');
    }
    pdfState.files = Array.isArray(data.files) ? data.files : [];
    pdfState.source = data.source || 'github';
    pdfState.warning = data.warning || '';
    pdfState.uploadConfigured = Boolean(data.uploadConfigured);
    pdfState.authConfigured = Boolean(data.authConfigured);
    pdfState.loadedOnce = true;
    if (showSuccessToast) {
      pdfBlobCache.clear();
      showBanner('success', tr('pdfu.refreshed', 'PDF list refreshed.'), 3000);
    } else if (pdfState.warning) {
      showBanner('warn', pdfState.warning);
    }
  } catch (err) {
    showBanner('error', err instanceof Error ? err.message : 'Could not load PDF list.');
  } finally {
    pdfState.loading = false;
    renderSetupNotice();
    renderFilesList();
    renderDownloadCentreList();
  }
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

async function handleUpload() {
  if (pdfState.uploading) return;
  const file = pdfState.selectedFile;
  if (!file) {
    showBanner('error', tr('pdfu.pickFileFirst', 'Please choose a PDF file first.'));
    return;
  }
  const isPdfType = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isPdfType) {
    showBanner('error', tr('pdfu.onlyPdf', 'Please select a valid .pdf file.'));
    return;
  }
  if (file.size > MAX_PDF_BYTES) {
    showBanner('error', tr('pdfu.tooLarge', 'File exceeds the 4 MB upload limit. Please compress the PDF and try again.'));
    return;
  }

  const passcode = getCurrentPasscode();
  if (!passcode) {
    showBanner('error', tr('pdfu.needPasscode', 'Enter your Upload Passcode before uploading.'));
    pdfState.els.passcodeInput?.focus();
    return;
  }

  const filename = sanitizeClientFilename(pdfState.els.filenameInput?.value || file.name);
  if (!filename) {
    showBanner('error', tr('pdfu.invalidName', 'Please enter a valid PDF filename.'));
    return;
  }

  if (pdfState.els.rememberCheck?.checked) {
    setSavedSessionKey(passcode);
  } else {
    setSavedSessionKey('');
  }

  pdfState.uploading = true;
  if (pdfState.els.uploadBtn) {
    pdfState.els.uploadBtn.disabled = true;
    pdfState.els.uploadBtn.textContent = tr('pdfu.uploading', 'Uploading...');
  }
  showBanner('info', tr('pdfu.uploadingMsg', 'Uploading "{name}" to GitHub release...', { name: filename }));

  try {
    const dataBase64 = await readFileAsBase64(file);
    const resp = await fetch('/api/pdf-library', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Upload-Key': passcode
      },
      body: JSON.stringify({
        filename,
        dataBase64,
        replace: Boolean(pdfState.els.replaceCheck?.checked)
      })
    });
    const data = await parseJsonSafe(resp);
    if (!resp.ok || !data || !data.ok) {
      throw new Error((data && data.error) || `Upload failed (${resp.status}).`);
    }

    if (typeof pdfState.deps.recordMasterlog === 'function') {
      pdfState.deps.recordMasterlog({
        category: 'system',
        module: 'PDF Library Upload',
        action: pdfState.els.replaceCheck?.checked ? 'Uploaded/Replaced PDF' : 'Uploaded PDF',
        status: 'success',
        target: filename,
        details: `Size: ${formatBytes(file.size)}`
      });
    }

    pdfBlobCache.clear();
    pdfState.selectedFile = null;
    if (pdfState.els.fileInput) pdfState.els.fileInput.value = '';
    if (pdfState.els.filenameInput) pdfState.els.filenameInput.value = '';
    updateSelectedFilePreview();
    showBanner('success', data.message || tr('pdfu.uploaded', 'PDF uploaded successfully.'), 5000);
    await loadPdfLibraryList(false);
  } catch (err) {
    showBanner('error', err instanceof Error ? err.message : 'Upload failed.');
  } finally {
    pdfState.uploading = false;
    if (pdfState.els.uploadBtn) {
      pdfState.els.uploadBtn.disabled = false;
      pdfState.els.uploadBtn.textContent = tr('pdfu.uploadBtn', 'Upload PDF');
    }
  }
}

async function handleDelete(filename) {
  if (!filename || pdfState.deletingName) return;
  const passcode = getCurrentPasscode();
  if (!passcode) {
    showBanner('error', tr('pdfu.needPasscodeDel', 'Enter your Upload Passcode before deleting a PDF.'));
    pdfState.els.passcodeInput?.focus();
    return;
  }
  if (pdfState.els.rememberCheck?.checked) {
    setSavedSessionKey(passcode);
  }

  pdfState.deletingName = filename;
  renderFilesList();
  try {
    const resp = await fetch(`/api/pdf-library?name=${encodeURIComponent(filename)}`, {
      method: 'DELETE',
      headers: {
        'X-Upload-Key': passcode
      }
    });
    const data = await parseJsonSafe(resp);
    if (!resp.ok || !data || !data.ok) {
      throw new Error((data && data.error) || `Delete failed (${resp.status}).`);
    }

    if (typeof pdfState.deps.recordMasterlog === 'function') {
      pdfState.deps.recordMasterlog({
        category: 'system',
        module: 'PDF Library Upload',
        action: 'Deleted PDF',
        status: 'info',
        target: filename
      });
    }

    pdfBlobCache.clear();
    pdfState.pendingDeleteName = '';
    showBanner('success', data.message || tr('pdfu.deleted', 'PDF deleted.'), 4000);
    await loadPdfLibraryList(false);
  } catch (err) {
    showBanner('error', err instanceof Error ? err.message : 'Delete failed.');
  } finally {
    pdfState.deletingName = '';
    renderFilesList();
  }
}

function bindEvents() {
  const { fileInput, dropzone, filenameInput, uploadBtn, refreshBtn, list, rememberCheck, passcodeInput } = pdfState.els;

  if (fileInput) {
    fileInput.addEventListener('change', () => {
      const f = fileInput.files && fileInput.files[0];
      pdfState.selectedFile = f || null;
      if (f && filenameInput) {
        filenameInput.value = sanitizeClientFilename(f.name);
      }
      updateSelectedFilePreview();
    });
  }

  if (dropzone && fileInput) {
    ['dragenter', 'dragover'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.add('is-drag');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.remove('is-drag');
      });
    });
    dropzone.addEventListener('drop', (e) => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      pdfState.selectedFile = f;
      if (filenameInput) filenameInput.value = sanitizeClientFilename(f.name);
      updateSelectedFilePreview();
    });
  }

  if (filenameInput) {
    filenameInput.addEventListener('input', updateSelectedFilePreview);
  }

  if (uploadBtn) {
    uploadBtn.addEventListener('click', () => {
      void handleUpload();
    });
  }

  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      void loadPdfLibraryList(true);
    });
  }

  if (rememberCheck && passcodeInput) {
    rememberCheck.addEventListener('change', () => {
      if (!rememberCheck.checked) setSavedSessionKey('');
      else if (passcodeInput.value.trim()) setSavedSessionKey(passcodeInput.value.trim());
    });
  }

  if (list) {
    list.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;

      const askBtn = target.closest('[data-pdfu-ask-del]');
      if (askBtn) {
        pdfState.pendingDeleteName = askBtn.getAttribute('data-pdfu-ask-del') || '';
        renderFilesList();
        return;
      }

      const cancelBtn = target.closest('[data-pdfu-cancel-del]');
      if (cancelBtn) {
        pdfState.pendingDeleteName = '';
        renderFilesList();
        return;
      }

      const confirmBtn = target.closest('[data-pdfu-confirm-del]');
      if (confirmBtn) {
        const name = confirmBtn.getAttribute('data-pdfu-confirm-del') || '';
        void handleDelete(name);
      }
    });
  }

  window.addEventListener('g4s:open-pdf-upload', () => {
    const devOn = syncGate();
    if (!devOn) return;
    const saved = getSavedSessionKey();
    if (saved && pdfState.els.passcodeInput && !pdfState.els.passcodeInput.value) {
      pdfState.els.passcodeInput.value = saved;
      if (pdfState.els.rememberCheck) pdfState.els.rememberCheck.checked = true;
    }
    if (!pdfState.loadedOnce) {
      void loadPdfLibraryList(false);
    } else {
      renderSetupNotice();
      renderFilesList();
    }
  });
}

export function initPdfLibraryModule(deps = {}) {
  pdfState.deps = { ...pdfState.deps, ...deps };
  pdfState.els = {
    view: document.getElementById('tools-pdf-upload-view'),
    gate: document.getElementById('pdfu-gate'),
    workspace: document.getElementById('pdfu-workspace'),
    setupNotice: document.getElementById('pdfu-setup-notice'),
    banner: document.getElementById('pdfu-banner'),
    bannerText: document.getElementById('pdfu-banner-text'),
    dropzone: document.getElementById('pdfu-dropzone'),
    fileInput: document.getElementById('pdfu-file-input'),
    filePreview: document.getElementById('pdfu-file-preview'),
    filenameInput: document.getElementById('pdfu-filename-input'),
    replaceCheck: document.getElementById('pdfu-replace-check'),
    passcodeInput: document.getElementById('pdfu-passcode-input'),
    rememberCheck: document.getElementById('pdfu-remember-check'),
    uploadBtn: document.getElementById('pdfu-upload-btn'),
    refreshBtn: document.getElementById('pdfu-refresh-btn'),
    count: document.getElementById('pdfu-count'),
    list: document.getElementById('pdfu-list')
  };

  if (!pdfState.initialized && pdfState.els.view) {
    pdfState.initialized = true;
    bindEvents();
  }

  hydrateStaticWhatsAppLinks();
  bindGlobalPrintHandler();
  void refreshDownloadCentrePdfList();
}

export function refreshPdfLibraryLanguage() {
  renderSetupNotice();
  renderFilesList();
  renderDownloadCentreList();
  updateSelectedFilePreview();
}
