/**
 * Smart Floating Feedback Toast System (feedbackToast.js)
 *
 * Ensures every error, success, and status message across ALL views (both
 * general user and officer/admin portals) appears immediately in a convenient,
 * always-visible floating card right above the sticky bottom navigation bar,
 * instead of being missed off-screen at the top of long scrolled pages.
 *
 * - Non-intrusive: keeps each module's original inline banner intact as a
 *   reference while projecting active messages into `#g4s-toast-host`.
 * - Skips elements already using `.is-toast` (which share the exact same
 *   rounded-card CSS above the bottom nav bar).
 * - Modal alerts auto-scroll into view inside their modal AND display above
 *   the modal backdrop so users never miss validation errors.
 * - Success auto-dismisses after 4.5s, info after 4s, and errors stay until
 *   dismissed (or replaced by the next message) so nothing important is missed.
 */

const WATCHED_FEEDBACK_IDS = [
  'att-banner',
  'ata-banner',
  'ata-settings-banner',
  'ata-um-banner',
  'ata-um-form-alert',
  'ata-notif-banner',
  'ata-backup-banner',
  'pfexp-banner',
  'srun-banner',
  'gi-banner',
  'rb-banner',
  'tools-profile-banner',
  'tools-profile-modal-alert',
  'ata-auth-banner',
  'trn-banner',
  'mlog-banner',
  'nr-banner',
  'cc-banner',
  'app-reg-banner',
  'fin-banner',
  'lookup-error',
  'submit-error',
  'idcard-share-status'
];

const MODAL_ALERT_IDS = new Set([
  'ata-um-form-alert',
  'tools-profile-modal-alert',
  'ata-auth-banner'
]);

const toastState = {
  host: null,
  card: null,
  iconEl: null,
  textEl: null,
  actionBtn: null,
  closeBtn: null,
  dismissTimer: null,
  leaveTimer: null,
  activeSourceId: '',
  lastSignature: '',
  lastShownAt: 0,
  initialized: false,
  observers: []
};

function getSvgForKind(kind) {
  if (kind === 'error') {
    return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
  }
  if (kind === 'info') {
    return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
  }
  return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.8-5"/></svg>';
}

function clearTimers() {
  if (toastState.dismissTimer) {
    clearTimeout(toastState.dismissTimer);
    toastState.dismissTimer = null;
  }
  if (toastState.leaveTimer) {
    clearTimeout(toastState.leaveTimer);
    toastState.leaveTimer = null;
  }
}

function syncToastBottomOffset() {
  if (!toastState.host) return;
  const nav = document.getElementById('mobile-bottom-nav');
  let offsetPx = 0;
  if (nav && !nav.classList.contains('hidden')) {
    const style = window.getComputedStyle(nav);
    if (style.display !== 'none' && style.visibility !== 'hidden') {
      const rect = nav.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > 0) {
        offsetPx = Math.ceil(rect.height);
      }
    }
  }
  toastState.host.style.setProperty(
    '--g4s-toast-bottom',
    offsetPx > 0
      ? `${offsetPx + 12}px`
      : 'max(18px, env(safe-area-inset-bottom, 18px))'
  );
}

function ensureToastDom() {
  if (toastState.host && document.body.contains(toastState.host)) return;

  const host = document.createElement('div');
  host.id = 'g4s-toast-host';
  host.className = 'g4s-toast-host';
  host.setAttribute('aria-live', 'polite');
  host.setAttribute('aria-atomic', 'true');

  const card = document.createElement('div');
  card.className = 'g4s-toast-card hidden';
  card.setAttribute('role', 'status');

  const iconEl = document.createElement('span');
  iconEl.className = 'g4s-toast-icon';

  const textEl = document.createElement('div');
  textEl.className = 'g4s-toast-text';

  const actionBtn = document.createElement('button');
  actionBtn.type = 'button';
  actionBtn.className = 'g4s-toast-action hidden';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'g4s-toast-close';
  closeBtn.setAttribute('aria-label', 'Dismiss message');
  closeBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

  closeBtn.addEventListener('click', (evt) => {
    evt.stopPropagation();
    hideAppToast();
  });

  card.addEventListener('click', (evt) => {
    if (evt.target === actionBtn || actionBtn.contains(evt.target)) return;
    hideAppToast();
  });

  card.appendChild(iconEl);
  card.appendChild(textEl);
  card.appendChild(actionBtn);
  card.appendChild(closeBtn);
  host.appendChild(card);
  document.body.appendChild(host);

  toastState.host = host;
  toastState.card = card;
  toastState.iconEl = iconEl;
  toastState.textEl = textEl;
  toastState.actionBtn = actionBtn;
  toastState.closeBtn = closeBtn;
}

export function hideAppToast() {
  clearTimers();
  toastState.activeSourceId = '';
  toastState.lastSignature = '';
  if (!toastState.card) return;
  toastState.card.classList.add('is-leaving');
  toastState.leaveTimer = setTimeout(() => {
    if (toastState.card) {
      toastState.card.classList.add('hidden');
      toastState.card.classList.remove('is-leaving', 'is-error', 'is-info', 'is-success');
    }
    toastState.leaveTimer = null;
  }, 190);
}

/**
 * Display a convenient floating toast card right above the bottom navigation bar.
 * @param {'success'|'error'|'info'} kind
 * @param {string} message
 * @param {{ autoDismissMs?: number, sourceId?: string, action?: { label: string, onClick: Function } | null }} [options]
 */
export function showAppToast(kind, message, options = {}) {
  const clean = String(message || '').trim();
  if (!clean) return;

  ensureToastDom();
  syncToastBottomOffset();

  const resolvedKind = kind === 'error' ? 'error' : kind === 'info' ? 'info' : 'success';
  const sourceId = String(options.sourceId || 'direct');
  const sig = `${sourceId}|${resolvedKind}|${clean}`;
  const now = Date.now();

  // Deduplicate rapid duplicate mutations for the same banner/text
  if (sig === toastState.lastSignature && now - toastState.lastShownAt < 350) {
    return;
  }

  clearTimers();
  toastState.activeSourceId = sourceId;
  toastState.lastSignature = sig;
  toastState.lastShownAt = now;

  toastState.iconEl.innerHTML = getSvgForKind(resolvedKind);
  toastState.textEl.textContent = clean;

  if (options.action && options.action.label && typeof options.action.onClick === 'function') {
    toastState.actionBtn.textContent = options.action.label;
    toastState.actionBtn.classList.remove('hidden');
    toastState.actionBtn.onclick = (evt) => {
      evt.stopPropagation();
      try {
        options.action.onClick(evt);
      } finally {
        hideAppToast();
      }
    };
  } else {
    toastState.actionBtn.textContent = '';
    toastState.actionBtn.onclick = null;
    toastState.actionBtn.classList.add('hidden');
  }

  toastState.card.setAttribute('role', resolvedKind === 'error' ? 'alert' : 'status');
  toastState.card.classList.remove('hidden', 'is-leaving', 'is-error', 'is-info', 'is-success');
  toastState.card.classList.add(`is-${resolvedKind}`);

  // Restart subtle pop-in animation cleanly
  void toastState.card.offsetWidth;

  const autoMs =
    typeof options.autoDismissMs === 'number'
      ? options.autoDismissMs
      : resolvedKind === 'error'
        ? 0 // Keep errors visible until dismissed or replaced
        : resolvedKind === 'info'
          ? 4000
          : 4500;

  if (autoMs > 0) {
    toastState.dismissTimer = setTimeout(() => {
      hideAppToast();
    }, autoMs);
  }
}

function classifyBannerKind(el) {
  const cls = el.classList;
  if (
    cls.contains('is-error') ||
    cls.contains('status-error') ||
    el.getAttribute('role') === 'alert'
  ) {
    return 'error';
  }
  if (cls.contains('is-info') || cls.contains('status-info')) {
    return 'info';
  }
  return 'success';
}

function extractBannerText(el) {
  const clone = el.cloneNode(true);
  // Drop action buttons or dismiss buttons so toast message stays clean
  clone.querySelectorAll('button, .att-banner-action-btn, .hidden').forEach((n) => n.remove());
  return String(clone.textContent || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isBannerActuallyVisible(el) {
  if (!el || !document.body.contains(el)) return false;
  if (el.classList.contains('hidden')) return false;
  if (el.style && el.style.display === 'none') return false;
  // Ignore banners sitting inside currently hidden views/modals
  let cur = el.parentElement;
  while (cur && cur !== document.body) {
    if (cur.classList && cur.classList.contains('hidden')) return false;
    if (cur.style && cur.style.display === 'none') return false;
    cur = cur.parentElement;
  }
  return true;
}

function extractBannerAction(el) {
  if (el.id === 'att-banner') {
    const btn = document.getElementById('att-banner-action-btn');
    if (btn && !btn.classList.contains('hidden') && btn.textContent.trim() && typeof btn.onclick === 'function') {
      return {
        label: btn.textContent.trim(),
        onClick: () => btn.click()
      };
    }
  }
  return null;
}

function handleBannerMutation(el) {
  if (!el) return;

  // Skip elements that already render as fixed floating `.is-toast`
  if (el.classList.contains('is-toast')) {
    if (toastState.activeSourceId === el.id) {
      hideAppToast();
    }
    return;
  }

  const visible = isBannerActuallyVisible(el);
  if (!visible) {
    if (toastState.activeSourceId === el.id) {
      hideAppToast();
    }
    return;
  }

  const text = extractBannerText(el);
  if (!text) {
    if (toastState.activeSourceId === el.id) {
      hideAppToast();
    }
    return;
  }

  // Ensure modal alerts are also scrolled into view inside tall modals
  if (MODAL_ALERT_IDS.has(el.id)) {
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (_) {
      // Ignore unsupported options
    }
  }

  const kind = classifyBannerKind(el);
  const action = extractBannerAction(el);
  showAppToast(kind, text, {
    sourceId: el.id,
    action
  });
}

export function initSmartFeedbackToasts() {
  if (toastState.initialized) return;
  toastState.initialized = true;
  ensureToastDom();
  syncToastBottomOffset();

  // Keep offset in sync with viewport resize / orientation / bottom nav visibility
  window.addEventListener('resize', syncToastBottomOffset, { passive: true });
  window.addEventListener('hashchange', () => {
    syncToastBottomOffset();
    // Clear stale toast from previous view when navigating
    if (toastState.activeSourceId && toastState.activeSourceId !== 'direct') {
      const src = document.getElementById(toastState.activeSourceId);
      if (!src || !isBannerActuallyVisible(src)) {
        hideAppToast();
      }
    }
  });

  WATCHED_FEEDBACK_IDS.forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;

    const obs = new MutationObserver(() => {
      handleBannerMutation(el);
    });
    obs.observe(el, {
      attributes: true,
      attributeFilter: ['class', 'style'],
      childList: true,
      subtree: true,
      characterData: true
    });
    toastState.observers.push(obs);
  });

  // Expose globally for convenience
  window.showAppToast = showAppToast;
  window.hideAppToast = hideAppToast;
}
