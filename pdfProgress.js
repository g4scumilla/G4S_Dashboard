/**
 * Global PDF Export Progress & Cancel System (pdfProgress.js)
 *
 * Provides a unified, responsive Progress + Cancel modal across both Web and
 * Android APK for all PDF exports (BRIMP Canvas A4 engine, jsPDF tables, and
 * html2canvas-based A4 sheets), plus a safe html2canvas mobile speed/cancel hook.
 */

const state = {
  initialized: false,
  backdrop: null,
  titleEl: null,
  detailEl: null,
  pctEl: null,
  barEl: null,
  cancelBtn: null,
  activeTask: null,
  autoFinishTimer: null,
  pulseTimer: null,
  seq: 0
};

function createAbortError(message = 'PDF export cancelled') {
  try {
    return new DOMException(message, 'AbortError');
  } catch (_) {
    const err = new Error(message);
    err.name = 'AbortError';
    return err;
  }
}

export function yieldToUiFrame() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function clearTimers() {
  if (state.autoFinishTimer) {
    clearTimeout(state.autoFinishTimer);
    state.autoFinishTimer = null;
  }
  if (state.pulseTimer) {
    clearInterval(state.pulseTimer);
    state.pulseTimer = null;
  }
}

function ensureDom() {
  if (state.backdrop && document.body.contains(state.backdrop)) return;

  const backdrop = document.createElement('div');
  backdrop.id = 'g4s-pdf-progress-modal';
  backdrop.className = 'g4s-pdf-prog-backdrop hidden';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'g4s-pdf-prog-title');

  const card = document.createElement('div');
  card.className = 'g4s-pdf-prog-card';

  const head = document.createElement('div');
  head.className = 'g4s-pdf-prog-head';

  const iconWrap = document.createElement('span');
  iconWrap.className = 'g4s-pdf-prog-icon';
  iconWrap.setAttribute('aria-hidden', 'true');
  iconWrap.innerHTML =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';

  const copy = document.createElement('div');
  copy.className = 'g4s-pdf-prog-copy';

  const titleEl = document.createElement('h3');
  titleEl.id = 'g4s-pdf-prog-title';
  titleEl.className = 'g4s-pdf-prog-title';
  titleEl.textContent = 'Generating A4 PDF';

  const detailEl = document.createElement('p');
  detailEl.className = 'g4s-pdf-prog-detail';
  detailEl.textContent = 'Preparing document layout...';

  copy.appendChild(titleEl);
  copy.appendChild(detailEl);
  head.appendChild(iconWrap);
  head.appendChild(copy);

  const metaRow = document.createElement('div');
  metaRow.className = 'g4s-pdf-prog-meta';

  const labelEl = document.createElement('span');
  labelEl.className = 'g4s-pdf-prog-label';
  labelEl.textContent = 'A4 Portrait Export';

  const pctEl = document.createElement('span');
  pctEl.className = 'g4s-pdf-prog-pct';
  pctEl.textContent = '0%';

  metaRow.appendChild(labelEl);
  metaRow.appendChild(pctEl);

  const track = document.createElement('div');
  track.className = 'g4s-pdf-prog-track';

  const barEl = document.createElement('div');
  barEl.className = 'g4s-pdf-prog-bar';
  barEl.style.width = '0%';
  track.appendChild(barEl);

  const actions = document.createElement('div');
  actions.className = 'g4s-pdf-prog-actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.id = 'g4s-pdf-cancel-btn';
  cancelBtn.className = 'g4s-pdf-cancel-btn';
  cancelBtn.textContent = 'Cancel';

  cancelBtn.addEventListener('click', () => {
    if (state.activeTask && !state.activeTask.cancelled) {
      state.activeTask.cancel();
    } else {
      hideModal();
    }
  });

  actions.appendChild(cancelBtn);
  card.appendChild(head);
  card.appendChild(metaRow);
  card.appendChild(track);
  card.appendChild(actions);
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  state.backdrop = backdrop;
  state.titleEl = titleEl;
  state.detailEl = detailEl;
  state.pctEl = pctEl;
  state.barEl = barEl;
  state.cancelBtn = cancelBtn;
}

function hideModal() {
  clearTimers();
  if (state.backdrop) {
    state.backdrop.classList.add('hidden');
  }
}

function renderProgress(pct, detail) {
  ensureDom();
  const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  if (state.barEl) state.barEl.style.width = `${clamped}%`;
  if (state.pctEl) state.pctEl.textContent = `${clamped}%`;
  if (detail && state.detailEl) state.detailEl.textContent = String(detail);
}

/**
 * Starts a tracked PDF export task with live progress UI and Cancel support.
 * @param {{ title?: string, detail?: string, initialPct?: number, autoManaged?: boolean }} [opts]
 */
export function startPdfProgress(opts = {}) {
  ensureDom();
  clearTimers();

  const id = ++state.seq;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let cancelled = false;
  let finished = false;
  let currentPct = Math.max(4, Math.min(95, Math.round(Number(opts.initialPct) || 8)));

  if (state.titleEl) {
    state.titleEl.textContent = String(opts.title || 'Generating A4 PDF');
  }
  if (state.cancelBtn) {
    state.cancelBtn.disabled = false;
    state.cancelBtn.textContent = 'Cancel';
  }
  renderProgress(currentPct, opts.detail || 'Preparing A4 layout...');
  if (state.backdrop) {
    state.backdrop.classList.remove('hidden');
  }

  const task = {
    id,
    autoManaged: Boolean(opts.autoManaged),
    signal: controller ? controller.signal : undefined,
    get cancelled() {
      return cancelled;
    },
    isCancelled() {
      return cancelled || Boolean(controller && controller.signal && controller.signal.aborted);
    },
    throwIfCancelled() {
      if (this.isCancelled()) {
        throw createAbortError();
      }
    },
    update(pct, detail) {
      if (finished || cancelled || state.activeTask !== task) return;
      clearTimeout(state.autoFinishTimer);
      if (typeof pct === 'number' && Number.isFinite(pct)) {
        currentPct = Math.max(currentPct, Math.min(100, Math.round(pct)));
      }
      renderProgress(currentPct, detail);
    },
    finish(finalDetail = 'Ready!') {
      if (finished || state.activeTask !== task) return;
      finished = true;
      clearTimers();
      if (!cancelled) {
        renderProgress(100, finalDetail);
      }
      state.activeTask = null;
      setTimeout(() => {
        if (!state.activeTask) hideModal();
      }, cancelled ? 0 : 180);
    },
    cancel() {
      if (cancelled || finished) return;
      cancelled = true;
      clearTimers();
      if (controller) {
        try {
          controller.abort(createAbortError());
        } catch (_) {
          // Ignore abort errors
        }
      }
      if (state.detailEl) state.detailEl.textContent = 'Cancelling export...';
      if (state.cancelBtn) state.cancelBtn.disabled = true;
      state.activeTask = null;
      hideModal();
      if (typeof window.showAppToast === 'function') {
        window.showAppToast('info', 'PDF export cancelled.', { autoDismissMs: 2200 });
      }
    }
  };

  state.activeTask = task;
  return task;
}

function patchHtml2CanvasIfReady() {
  if (typeof window === 'undefined') return false;
  const orig = window.html2canvas;
  if (typeof orig !== 'function') return false;
  if (orig.__g4sWrapped) return true;

  const wrappedHtml2Canvas = async function g4sHtml2Canvas(element, options = {}) {
    let task = state.activeTask;
    let ownsTask = false;
    if (!task) {
      task = startPdfProgress({
        title: 'Generating A4 PDF',
        detail: 'Rendering A4 pages...',
        initialPct: 16,
        autoManaged: true
      });
      ownsTask = true;
    }

    task.throwIfCancelled();

    if (ownsTask) {
      let pct = 18;
      state.pulseTimer = setInterval(() => {
        if (!state.activeTask || state.activeTask !== task || task.isCancelled()) {
          clearInterval(state.pulseTimer);
          state.pulseTimer = null;
          return;
        }
        pct = Math.min(82, pct + 7);
        task.update(pct, 'Rendering A4 sheet...');
      }, 220);
    }

    // Give browser one paint cycle so the progress modal + Cancel button appears immediately
    await new Promise((r) => setTimeout(r, 24));
    task.throwIfCancelled();

    // Optimize scale for faster & reliable rendering on mobile WebViews without losing A4 clarity
    const requestedScale = typeof options.scale === 'number' ? options.scale : 1.5;
    const safeScale = Math.min(Math.max(1, requestedScale), 1.6);

    const enhancedOptions = {
      ...options,
      scale: safeScale,
      logging: false,
      imageTimeout: typeof options.imageTimeout === 'number' ? options.imageTimeout : 4500
    };

    try {
      const canvas = await orig.call(this, element, enhancedOptions);
      task.throwIfCancelled();

      if (ownsTask) {
        clearTimers();
        task.update(92, 'Finalizing A4 PDF...');
        state.autoFinishTimer = setTimeout(() => {
          if (state.activeTask === task) {
            task.finish('Done!');
          }
        }, 700);
      }
      return canvas;
    } catch (err) {
      if (ownsTask) {
        clearTimers();
        if (!task.isCancelled()) {
          state.activeTask = null;
          hideModal();
        }
      }
      throw err;
    }
  };

  wrappedHtml2Canvas.__g4sWrapped = true;
  window.html2canvas = wrappedHtml2Canvas;
  return true;
}

export function initPdfProgressSystem() {
  if (state.initialized) return;
  state.initialized = true;

  if (typeof window !== 'undefined') {
    window.G4SPdfProgress = {
      start: startPdfProgress,
      yieldToUi: yieldToUiFrame,
      isCancelled() {
        return Boolean(state.activeTask && state.activeTask.isCancelled());
      },
      isActive() {
        return Boolean(state.activeTask);
      },
      finishCurrent(msg) {
        if (state.activeTask) state.activeTask.finish(msg);
      },
      createAbortError
    };

    if (!patchHtml2CanvasIfReady()) {
      let attempts = 0;
      const poll = setInterval(() => {
        attempts += 1;
        if (patchHtml2CanvasIfReady() || attempts > 80) {
          clearInterval(poll);
        }
      }, 250);
    }
  }
}
