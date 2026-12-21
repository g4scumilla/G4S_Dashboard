import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

/**
 * Replaces any remaining oklch/oklab/color-mix functions in a CSS string
 * with safe RGB/hex values so html2canvas 1.4.1 never throws a parse error.
 */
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

/**
 * Ensures all stylesheets in the document are free of oklch/oklab/color-mix
 * before html2canvas parses document.styleSheets.
 */
export async function ensureHtml2CanvasSafeStyles(): Promise<void> {
  try {
    const styleEls = Array.from(document.querySelectorAll('style'));
    for (const styleEl of styleEls) {
      const txt = styleEl.textContent || '';
      if (
        txt.includes('oklch(') ||
        txt.includes('oklab(') ||
        txt.includes('color-mix(')
      ) {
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
  windowWidth = 600
): Promise<HTMLCanvasElement> {
  await ensureHtml2CanvasSafeStyles();
  return html2canvas(element, {
    scale: 2,
    useCORS: true,
    allowTaint: true,
    backgroundColor: '#ffffff',
    windowWidth,
    onclone: (clonedDoc) => {
      const brimpRoot = clonedDoc.getElementById('brimp-root');
      if (brimpRoot) {
        brimpRoot.setAttribute('data-theme', 'light');
      }
      const stages = Array.from(
        clonedDoc.querySelectorAll<HTMLElement>('.summary-pdf-stage')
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
  const imgData = canvas.toDataURL('image/jpeg', 0.98);
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const pageWidth = pdf.internal.pageSize.getWidth() - marginMm * 2;
  const pageHeight = (canvas.height * pageWidth) / canvas.width;
  pdf.addImage(imgData, 'JPEG', marginMm, marginMm, pageWidth, pageHeight);
  return pdf;
}

export function canvasToA4Pdf(canvas: HTMLCanvasElement, marginMm = 10): jsPDF {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const contentWidthMm = pdf.internal.pageSize.getWidth() - marginMm * 2;
  const contentHeightMm = pdf.internal.pageSize.getHeight() - marginMm * 2;
  const scaledHeightMm = (canvas.height * contentWidthMm) / canvas.width;

  if (scaledHeightMm <= contentHeightMm + 0.5) {
    const imgData = canvas.toDataURL('image/jpeg', 0.98);
    pdf.addImage(imgData, 'JPEG', marginMm, marginMm, contentWidthMm, scaledHeightMm);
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
      sliceCanvas.toDataURL('image/jpeg', 0.98),
      'JPEG',
      marginMm,
      marginMm,
      contentWidthMm,
      sliceHeightMm
    );

    yOffsetPx += sliceHeightPx;
    pageIndex += 1;
  }

  return pdf;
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

export function triggerAndroidPrint(
  mode: 'printing-memo' | 'printing-report' | 'printing-summary'
) {
  document.body.classList.add(mode);
  setTimeout(() => {
    window.print();
    setTimeout(() => {
      document.body.classList.remove(mode);
    }, 1000);
  }, 150);
}
