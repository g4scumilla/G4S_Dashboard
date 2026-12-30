/**
 * Finance Module (finance.js)
 * Handles printable A4 corporate finance documents inside the Tools -> Finance hub:
 * - Imprest Requisition (#tools-finance-imprest)
 * - Expense Claim (#tools-finance-expense-claim)
 * Features:
 * - Standard expense heads (skip blank/0 rows & auto-renumber Sl)
 * - Custom expense heads saved permanently in Google Sheet ("Expense Claims" tab) + localStorage
 * - Collapsible editable defaults (Branch, Name, Designation, Department, Cost Centre)
 * - Automatic current month, last submission date (Bill Duration From), and today's date (Bill To & Signature Date)
 * - Auto totals, BDT amount-in-words, live A4 preview, Print, PDF download/share, Android & ChromeOS responsive UX
 */

const FIN_IMPREST_DRAFT_KEY = 'g4s_fin_imprest_draft_v1';
const FIN_EXPENSE_DRAFT_KEY = 'g4s_fin_expense_claim_draft_v1';
const FIN_EXPENSE_LAST_SUBMIT_KEY = 'g4s_fin_expense_last_submit_date_v1';
const FIN_EXPENSE_CUSTOM_HEADS_KEY = 'g4s_fin_expense_custom_heads_v1';
const FIN_MAX_ROWS = 40;
const FIN_EXP_DEFAULT_BRANCH = 'Cumilla Branch';
const FIN_EXP_DEFAULT_NAME = 'Abdullahil Kuafi';
const FIN_EXP_DEFAULT_DESIG = 'Operations Officer';
const FIN_EXP_DEFAULT_DEPT = 'MSD';
const FIN_EXP_DEFAULT_CC = 'MSD';

const FIN_EXP_STANDARD_HEADS = [
  'Repair & Maintenance-Direct-GS',
  'Printing Expenses-D-GS',
  'Fuel & Lubricants-(Diesel)-Direct-GS',
  'Postage-Direct-GS',
  'Entertainment-D-GS',
  'Vehicle Maintenance-Direct-GS',
  'Staff Welfare-D-GS',
  'Electricity & Water Charges-D-GS',
  'Toll & Parking Expense-D-GS',
  'Fixed Line Voice Network Exp.-D-GS'
];

function getExpenseHeadIconSvg(name) {
  const s = cleanVal(name).toLowerCase();
  if (s.includes('repair')) {
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>';
  }
  if (s.includes('print') || s.includes('stationer')) {
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>';
  }
  if (s.includes('fuel') || s.includes('diesel') || s.includes('petrol') || s.includes('oil')) {
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="22" x2="15" y2="22"/><line x1="4" y1="9" x2="14" y2="9"/><path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18"/><path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2h0a2 2 0 0 0 2-2V9.83a2 2 0 0 0-.59-1.42L18 5"/></svg>';
  }
  if (s.includes('postage') || s.includes('courier') || s.includes('mail')) {
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>';
  }
  if (s.includes('entertain') || s.includes('food') || s.includes('tea')) {
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><line x1="6" y1="2" x2="6" y2="4"/><line x1="10" y1="2" x2="10" y2="4"/><line x1="14" y1="2" x2="14" y2="4"/></svg>';
  }
  if (s.includes('vehicle') || s.includes('car') || s.includes('bike')) {
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>';
  }
  if (s.includes('welfare') || s.includes('staff')) {
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
  }
  if (s.includes('electric') || s.includes('water') || s.includes('utility')) {
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
  }
  if (s.includes('toll') || s.includes('parking')) {
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/></svg>';
  }
  if (s.includes('voice') || s.includes('phone') || s.includes('network') || s.includes('internet')) {
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';
  }
  return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>';
}

function formatDateMini(iso) {
  const s = cleanVal(iso);
  if (!s) return 'Set date';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return s;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(m[3])} ${months[Number(m[2]) - 1] || m[2]}`;
}

const finState = {
  initialized: false,
  mode: 'imprest', // 'imprest' | 'expense'
  expDetailsExpanded: false,
  billFromEditedManually: false,
  detailsEditedManually: false,
  exportFormat: 'pdf', // 'pdf' (auto default) | 'sheet'
  pdfBusy: false,
  savingSheet: false,
  sheetSyncLoaded: false,
  draft: null,
  deps: {
    getApiUrl: () => '',
    callApi: null,
    t: (k) => k,
    getLang: () => 'en',
    recordMasterlog: null
  },
  els: {}
};

function $(id) {
  return document.getElementById(id);
}

function cleanVal(v) {
  return String(v === null || v === undefined ? '' : v).trim();
}

function tr(key, fallback, vars) {
  const fn = finState.deps && finState.deps.t;
  let text = fallback;
  if (typeof fn === 'function') {
    const val = fn(key);
    if (val && val !== key) text = val;
  }
  if (vars && typeof text === 'string') {
    Object.keys(vars).forEach((k) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(vars[k]));
    });
  }
  return text;
}

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCurrentMonthYm() {
  return getTodayIso().slice(0, 7);
}

function isValidIsoDate(val) {
  return /^\d{4}-\d{2}-\d{2}$/.test(cleanVal(val));
}

function isStandardHead(name) {
  const key = cleanVal(name).toLowerCase();
  if (!key) return false;
  return FIN_EXP_STANDARD_HEADS.some((h) => h.toLowerCase() === key);
}

function getLastExpenseSubmissionDate() {
  try {
    const saved = cleanVal(localStorage.getItem(FIN_EXPENSE_LAST_SUBMIT_KEY));
    if (isValidIsoDate(saved)) return saved;
  } catch (_) {}
  return '';
}

function saveLastExpenseSubmissionDate(iso) {
  const val = cleanVal(iso);
  if (!isValidIsoDate(val)) return;
  try {
    localStorage.setItem(FIN_EXPENSE_LAST_SUBMIT_KEY, val);
  } catch (_) {}
}

function loadSavedCustomHeads() {
  try {
    const raw = localStorage.getItem(FIN_EXPENSE_CUSTOM_HEADS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    const out = [];
    parsed.forEach((h) => {
      const name = cleanVal(h);
      const key = name.toLowerCase();
      if (!name || isStandardHead(name) || seen.has(key)) return;
      seen.add(key);
      out.push(name);
    });
    return out;
  } catch (_) {
    return [];
  }
}

function saveCustomHeadsList(list) {
  const seen = new Set();
  const cleanList = [];
  (Array.isArray(list) ? list : []).forEach((h) => {
    const name = cleanVal(h);
    const key = name.toLowerCase();
    if (!name || isStandardHead(name) || seen.has(key)) return;
    seen.add(key);
    cleanList.push(name);
  });
  try {
    localStorage.setItem(FIN_EXPENSE_CUSTOM_HEADS_KEY, JSON.stringify(cleanList));
  } catch (_) {}
  return cleanList;
}

function rememberCustomHead(rawName) {
  const name = cleanVal(rawName);
  if (!name || isStandardHead(name)) return { added: false, list: loadSavedCustomHeads() };
  const existing = loadSavedCustomHeads();
  const alreadyExists = existing.some((h) => h.toLowerCase() === name.toLowerCase());
  if (alreadyExists) return { added: false, list: existing };
  const next = saveCustomHeadsList([...existing, name]);
  return { added: true, list: next };
}

function getAllKnownCustomHeads(items = []) {
  const seen = new Set();
  const out = [];
  const push = (val) => {
    const name = cleanVal(val);
    const key = name.toLowerCase();
    if (!name || isStandardHead(name) || seen.has(key)) return;
    seen.add(key);
    out.push(name);
  };
  loadSavedCustomHeads().forEach(push);
  (Array.isArray(items) ? items : []).forEach((it) => {
    if (it && it.isSavedCustom !== false) push(it.description);
  });
  return out;
}

function formatDateDisplay(iso) {
  const s = cleanVal(iso);
  if (!s) return '—';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return s;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mon = months[Number(m[2]) - 1] || m[2];
  return `${m[3]} ${mon} ${m[1]}`;
}

function formatMonthDisplay(ym) {
  const s = cleanVal(ym);
  if (!s) return '—';
  const m = s.match(/^(\d{4})-(\d{2})$/);
  if (!m) return s;
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  return `${months[Number(m[2]) - 1] || m[2]} ${m[1]}`;
}

function parseAmount(raw) {
  const cleaned = String(raw === null || raw === undefined ? '' : raw).replace(/[^0-9.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function formatDateDot(iso) {
  const s = cleanVal(iso);
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return s;
  return `${m[3]}.${m[2]}.${m[1]}`;
}

function formatDateShortMon(iso) {
  const s = cleanVal(iso);
  if (!s) return '—';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return s;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mon = months[Number(m[2]) - 1] || m[2];
  return `${m[3]}-${mon}-${m[1]}`;
}

function formatMonthComma(ym) {
  const s = cleanVal(ym);
  if (!s) return '—';
  const m = s.match(/^(\d{4})-(\d{2})$/);
  if (!m) return s;
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  return `${months[Number(m[2]) - 1] || m[2]}, ${m[1]}`;
}

function formatMoney(num) {
  const n = Number(num) || 0;
  const abs = Math.abs(n);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: abs % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2
  });
  return n < 0 ? `(${formatted})` : formatted;
}

function formatMoneyFixed2(num) {
  const n = Number(num) || 0;
  const abs = Math.abs(n);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return n < 0 ? `-${formatted}` : formatted;
}

function numberToWordsSubThousand(n) {
  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen'
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  let out = '';
  const num = Math.floor(n);
  if (num >= 100) {
    out += `${ones[Math.floor(num / 100)]} Hundred`;
    const rem = num % 100;
    if (rem) out += ' ';
  }
  const rem = num % 100;
  if (rem >= 20) {
    out += tens[Math.floor(rem / 10)];
    if (rem % 10) out += ` ${ones[rem % 10]}`;
  } else if (rem > 0) {
    out += ones[rem];
  }
  return out;
}

function amountToWordsBDT(rawAmount) {
  const amount = Number(rawAmount) || 0;
  const abs = Math.abs(amount);
  const totalPaisa = Math.round(abs * 100);
  const whole = Math.floor(totalPaisa / 100);
  const paisa = totalPaisa % 100;

  if (whole === 0 && paisa === 0) return 'Taka Zero Only';

  const parts = [];
  let rem = whole;
  const crore = Math.floor(rem / 10000000);
  rem %= 10000000;
  const lakh = Math.floor(rem / 100000);
  rem %= 100000;
  const thousand = Math.floor(rem / 1000);
  rem %= 1000;

  if (crore > 0) parts.push(`${numberToWordsSubThousand(crore)} Crore`);
  if (lakh > 0) parts.push(`${numberToWordsSubThousand(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${numberToWordsSubThousand(thousand)} Thousand`);
  if (rem > 0) parts.push(numberToWordsSubThousand(rem));

  let words = parts.length ? `Taka ${parts.join(' ')}` : 'Taka Zero';
  if (paisa > 0) {
    words += ` and Paisa ${numberToWordsSubThousand(paisa)}`;
  }
  if (amount < 0) {
    words += ' (Refundable to Company)';
  }
  return `${words} Only`;
}

function amountToWordsExpenseClaim(rawAmount) {
  const amount = Math.abs(Number(rawAmount) || 0);
  const totalPaisa = Math.round(amount * 100);
  const whole = Math.floor(totalPaisa / 100);
  const paisa = totalPaisa % 100;

  if (whole === 0 && paisa === 0) return 'Zero Taka Only.';

  const parts = [];
  let rem = whole;
  const crore = Math.floor(rem / 10000000);
  rem %= 10000000;
  const lakh = Math.floor(rem / 100000);
  rem %= 100000;
  const thousand = Math.floor(rem / 1000);
  rem %= 1000;

  if (crore > 0) parts.push(`${numberToWordsSubThousand(crore)} Crore`);
  if (lakh > 0) parts.push(`${numberToWordsSubThousand(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${numberToWordsSubThousand(thousand)} Thousand`);
  if (rem > 0) parts.push(numberToWordsSubThousand(rem));

  let words = parts.length ? `${parts.join(' ')} Taka` : 'Zero Taka';
  if (paisa > 0) {
    words += ` and ${numberToWordsSubThousand(paisa)} Paisa`;
  }
  return `${words} Only.`;
}

function getActiveDraftKey() {
  return finState.mode === 'expense' ? FIN_EXPENSE_DRAFT_KEY : FIN_IMPREST_DRAFT_KEY;
}

function createDefaultItem(mode, opts = {}) {
  if (mode === 'expense') {
    return {
      itemDate: opts.itemDate || getTodayIso(),
      description: opts.description !== undefined ? opts.description : '',
      costCentre: opts.costCentre !== undefined ? opts.costCentre : FIN_EXP_DEFAULT_CC,
      ref: '',
      amount: opts.amount !== undefined ? String(opts.amount) : '',
      isStandard: Boolean(opts.isStandard),
      isSavedCustom: Boolean(opts.isSavedCustom)
    };
  }
  return {
    itemDate: '',
    description: '',
    costCentre: '',
    ref: '',
    amount: ''
  };
}

function buildExpenseItems(savedItems, defaultCostCentre, defaultDate) {
  const ccDefault = cleanVal(defaultCostCentre) || FIN_EXP_DEFAULT_CC;
  const dateDefault = cleanVal(defaultDate) || getTodayIso();
  const saved = Array.isArray(savedItems) ? savedItems : [];
  const usedSavedIndices = new Set();

  const knownCustomHeads = loadSavedCustomHeads();
  const allFixedHeads = [
    ...FIN_EXP_STANDARD_HEADS.map((name) => ({ name, isStandard: true, isSavedCustom: false })),
    ...knownCustomHeads.map((name) => ({ name, isStandard: false, isSavedCustom: true }))
  ];

  const merged = allFixedHeads.map(({ name, isStandard, isSavedCustom }) => {
    const key = name.toLowerCase();
    const matchIdx = saved.findIndex(
      (it, idx) => !usedSavedIndices.has(idx) && cleanVal(it?.description).toLowerCase() === key
    );
    if (matchIdx >= 0) {
      usedSavedIndices.add(matchIdx);
      const it = saved[matchIdx];
      return {
        itemDate: cleanVal(it?.itemDate) || dateDefault,
        description: name,
        costCentre: cleanVal(it?.costCentre) || ccDefault,
        ref: '',
        amount: String(it?.amount ?? ''),
        isStandard,
        isSavedCustom
      };
    }
    return createDefaultItem('expense', {
      itemDate: dateDefault,
      description: name,
      costCentre: ccDefault,
      amount: '',
      isStandard,
      isSavedCustom
    });
  });

  // Preserve any unsaved custom rows the user is actively typing
  saved.forEach((it, idx) => {
    if (usedSavedIndices.has(idx) || merged.length >= FIN_MAX_ROWS) return;
    const desc = cleanVal(it?.description);
    const amt = cleanVal(it?.amount);
    if (!desc && !amt) return;
    merged.push({
      itemDate: cleanVal(it?.itemDate) || dateDefault,
      description: String(it?.description ?? ''),
      costCentre: cleanVal(it?.costCentre) || ccDefault,
      ref: '',
      amount: String(it?.amount ?? ''),
      isStandard: false,
      isSavedCustom: false
    });
  });

  return merged;
}

function getIncludedExpenseItems(items) {
  return (Array.isArray(items) ? items : []).filter((it) => {
    if (!it) return false;
    return cleanVal(it.description) !== '' && parseAmount(it.amount) > 0;
  });
}

function createEmptyDraft(mode = finState.mode) {
  const today = getTodayIso();
  const isExpense = mode === 'expense';
  const lastSubmit = isExpense ? getLastExpenseSubmissionDate() : '';
  const monthStart = `${today.slice(0, 7)}-01`;
  return {
    branch: FIN_EXP_DEFAULT_BRANCH,
    refNo: '',
    docDate: today,
    periodMonth: getCurrentMonthYm(),
    billFrom: isExpense ? (lastSubmit || monthStart) : monthStart,
    billTo: today,
    name: isExpense ? FIN_EXP_DEFAULT_NAME : '',
    clock: '',
    designation: isExpense ? FIN_EXP_DEFAULT_DESIG : '',
    mobile: '',
    department: isExpense ? FIN_EXP_DEFAULT_DEPT : FIN_EXP_DEFAULT_BRANCH,
    defaultCostCentre: FIN_EXP_DEFAULT_CC,
    paymentMode: 'Cash',
    purpose: '',
    advanceTaken: '',
    items: isExpense
      ? buildExpenseItems([], FIN_EXP_DEFAULT_CC, today)
      : [createDefaultItem('imprest'), createDefaultItem('imprest')]
  };
}

function loadDraft() {
  const mode = finState.mode;
  const today = getTodayIso();
  let draft = createEmptyDraft(mode);
  let parsedItems = null;
  try {
    const raw = localStorage.getItem(getActiveDraftKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        Object.keys(draft).forEach((k) => {
          if (k === 'items') return;
          if (typeof parsed[k] === 'string') draft[k] = parsed[k];
        });
        if (Array.isArray(parsed.items)) {
          parsedItems = parsed.items;
        }
      }
    }
  } catch (_) {}

  if (!cleanVal(draft.branch)) draft.branch = FIN_EXP_DEFAULT_BRANCH;

  if (mode === 'expense') {
    if (!cleanVal(draft.name)) draft.name = FIN_EXP_DEFAULT_NAME;
    if (!cleanVal(draft.designation)) draft.designation = FIN_EXP_DEFAULT_DESIG;
    if (!cleanVal(draft.department)) draft.department = FIN_EXP_DEFAULT_DEPT;
    if (!cleanVal(draft.defaultCostCentre)) draft.defaultCostCentre = FIN_EXP_DEFAULT_CC;

    // Month is always current month on open (editable); bill duration from last submission date to today; signature date today.
    const lastSubmit = getLastExpenseSubmissionDate();
    draft.periodMonth = getCurrentMonthYm();
    draft.billFrom = lastSubmit || `${today.slice(0, 7)}-01`;
    draft.billTo = today;
    draft.docDate = today;

    draft.items = buildExpenseItems(parsedItems, draft.defaultCostCentre, today);
  } else {
    if (!cleanVal(draft.docDate)) draft.docDate = today;
    if (!cleanVal(draft.periodMonth)) draft.periodMonth = getCurrentMonthYm();
    if (Array.isArray(parsedItems) && parsedItems.length > 0) {
      draft.items = parsedItems.slice(0, FIN_MAX_ROWS).map((it) => ({
        itemDate: cleanVal(it?.itemDate),
        description: String(it?.description ?? ''),
        costCentre: it?.costCentre !== undefined ? String(it.costCentre) : '',
        ref: String(it?.ref ?? ''),
        amount: String(it?.amount ?? '')
      }));
    }
  }
  finState.draft = draft;
}

function saveDraft() {
  try {
    localStorage.setItem(getActiveDraftKey(), JSON.stringify(finState.draft));
  } catch (_) {}
}

function showBanner(kind, message, { autoMs = 0 } = {}) {
  const banner = finState.els.banner;
  const textEl = finState.els.bannerText;
  if (!banner || !textEl) return;
  if (finState._bannerTimer) {
    clearTimeout(finState._bannerTimer);
    finState._bannerTimer = null;
  }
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
  if (autoMs > 0) {
    finState._bannerTimer = setTimeout(() => {
      if (banner) banner.classList.add('hidden');
    }, autoMs);
  }
}

function getApiHelpers() {
  const url = typeof finState.deps.getApiUrl === 'function' ? cleanVal(finState.deps.getApiUrl()) : '';
  const callApi = typeof finState.deps.callApi === 'function' ? finState.deps.callApi : null;
  if (!url || !callApi) return null;
  return { url, callApi };
}

async function syncExpenseClaimFromSheet({ silent = true } = {}) {
  if (finState.mode !== 'expense') return;
  const api = getApiHelpers();
  if (!api) return;
  try {
    const res = await api.callApi(api.url, { action: 'expenseclaimstate' });
    if (!res || !res.ok || finState.mode !== 'expense' || !finState.draft) return;
    finState.sheetSyncLoaded = true;

    let shouldRerenderEditor = false;
    if (Array.isArray(res.customHeads) && res.customHeads.length > 0) {
      const mergedHeads = saveCustomHeadsList([...loadSavedCustomHeads(), ...res.customHeads]);
      const currentItems = finState.draft.items || [];
      const existingLower = new Set(currentItems.map((it) => cleanVal(it.description).toLowerCase()));
      const hasNewHead = mergedHeads.some((h) => !existingLower.has(h.toLowerCase()));
      if (hasNewHead) {
        finState.draft.items = buildExpenseItems(
          currentItems,
          finState.draft.defaultCostCentre,
          finState.draft.billTo || getTodayIso()
        );
        shouldRerenderEditor = true;
      }
    }

    if (res.config && typeof res.config === 'object') {
      const cfg = res.config;
      if (isValidIsoDate(cfg.lastSubmissionDate)) {
        const localLast = getLastExpenseSubmissionDate();
        if (!localLast || cfg.lastSubmissionDate > localLast) {
          saveLastExpenseSubmissionDate(cfg.lastSubmissionDate);
          if (!finState.billFromEditedManually) {
            finState.draft.billFrom = cfg.lastSubmissionDate;
            if (finState.els.billFromInput) finState.els.billFromInput.value = cfg.lastSubmissionDate;
          }
        }
      }
      if (!finState.detailsEditedManually) {
        if (cleanVal(cfg.branch)) finState.draft.branch = cleanVal(cfg.branch);
        if (cleanVal(cfg.name)) finState.draft.name = cleanVal(cfg.name);
        if (cleanVal(cfg.designation)) finState.draft.designation = cleanVal(cfg.designation);
        if (cleanVal(cfg.department)) finState.draft.department = cleanVal(cfg.department);
        if (cleanVal(cfg.defaultCostCentre)) {
          const oldCc = cleanVal(finState.draft.defaultCostCentre) || FIN_EXP_DEFAULT_CC;
          const nextCc = cleanVal(cfg.defaultCostCentre);
          finState.draft.defaultCostCentre = nextCc;
          (finState.draft.items || []).forEach((it) => {
            const ic = cleanVal(it.costCentre);
            if (!ic || ic.toLowerCase() === oldCc.toLowerCase()) it.costCentre = nextCc;
          });
        }
      }
    }

    saveDraft();
    syncBillFromHint();
    syncExpenseDetailsSummary();
    if (shouldRerenderEditor) {
      renderItemsEditor();
    } else if (!finState.detailsEditedManually) {
      if (finState.els.branchInput) finState.els.branchInput.value = finState.draft.branch;
      if (finState.els.nameInput) finState.els.nameInput.value = finState.draft.name;
      if (finState.els.desigInput) finState.els.desigInput.value = finState.draft.designation;
      if (finState.els.deptInput) finState.els.deptInput.value = finState.draft.department;
      if (finState.els.costCentreInput) finState.els.costCentreInput.value = finState.draft.defaultCostCentre;
    }
    renderSheet();
  } catch (err) {
    if (!silent) {
      showBanner('info', 'Working offline — Sheet sync will run once reconnected.', { autoMs: 3000 });
    }
  }
}

async function persistCustomHeadToSheet(headName) {
  const cleanName = cleanVal(headName);
  if (!cleanName || isStandardHead(cleanName)) return;
  const { added } = rememberCustomHead(cleanName);
  if (!added) return;
  const api = getApiHelpers();
  if (!api) return;
  try {
    await api.callApi(api.url, {
      action: 'expenseclaimheadadd',
      headName: cleanName
    });
  } catch (_) {
    // Already saved in localStorage; will sync on next Save / Print / Download.
  }
}

async function saveExpenseClaimToSheet({ saveClaim = true, silent = false } = {}) {
  if (finState.mode !== 'expense' || !finState.draft) return false;
  const d = finState.draft;
  const includedItems = getIncludedExpenseItems(d.items);

  // Permanently remember every non-empty custom head the user entered
  const customHeads = getAllKnownCustomHeads(d.items);
  saveCustomHeadsList(customHeads);

  const today = getTodayIso();
  const hasClaimItems = Boolean(saveClaim && includedItems.length > 0);
  const lastSubmitDate = isValidIsoDate(d.billTo) ? cleanVal(d.billTo) : today;
  const signatureDate = isValidIsoDate(d.docDate) ? cleanVal(d.docDate) : today;
  if (hasClaimItems) {
    saveLastExpenseSubmissionDate(lastSubmitDate);
    syncBillFromHint();
  }

  const api = getApiHelpers();
  if (!api) {
    if (!silent) {
      showBanner('info', 'Saved locally on this device. Connect Sheet API URL to sync.', { autoMs: 3000 });
    }
    return false;
  }
  if (finState.savingSheet) return false;
  finState.savingSheet = true;
  if (finState.els.saveSheetBtn) finState.els.saveSheetBtn.disabled = true;
  if (!silent) {
    showBanner('info', 'Saving to "Expense Claims" sheet tab...');
  }

  try {
    const res = await api.callApi(api.url, {
      action: 'expenseclaimsave',
      saveClaim: hasClaimItems,
      submittedDate: today,
      lastSubmissionDate: hasClaimItems ? lastSubmitDate : '',
      signatureDate,
      periodMonth: cleanVal(d.periodMonth),
      billFrom: cleanVal(d.billFrom),
      billTo: cleanVal(d.billTo),
      config: {
        branch: cleanVal(d.branch) || FIN_EXP_DEFAULT_BRANCH,
        name: cleanVal(d.name) || FIN_EXP_DEFAULT_NAME,
        designation: cleanVal(d.designation) || FIN_EXP_DEFAULT_DESIG,
        department: cleanVal(d.department) || FIN_EXP_DEFAULT_DEPT,
        defaultCostCentre: cleanVal(d.defaultCostCentre) || FIN_EXP_DEFAULT_CC
      },
      customHeads,
      items: includedItems.map((it) => ({
        itemDate: cleanVal(it.itemDate) || lastSubmitDate,
        description: cleanVal(it.description),
        costCentre: cleanVal(it.costCentre) || cleanVal(d.defaultCostCentre) || FIN_EXP_DEFAULT_CC,
        amount: parseAmount(it.amount)
      }))
    });

    if (!res || !res.ok) {
      if (!silent) {
        const msg = (res && res.message) || 'Could not save to Sheet. Please deploy latest AppsScript.gs.';
        showBanner('error', msg, { autoMs: 4200 });
      }
      return false;
    }

    if (Array.isArray(res.customHeads)) {
      saveCustomHeadsList(res.customHeads);
    }
    if (res.config && isValidIsoDate(res.config.lastSubmissionDate)) {
      saveLastExpenseSubmissionDate(res.config.lastSubmissionDate);
      syncBillFromHint();
    }

    // Mark newly saved custom rows as permanent saved heads
    (d.items || []).forEach((it) => {
      if (!it.isStandard && cleanVal(it.description) && !isStandardHead(it.description)) {
        it.isSavedCustom = true;
      }
    });
    saveDraft();
    renderItemsEditor();

    if (!silent) {
      showBanner(
        'success',
        res.message || `Saved to "${res.tabName || 'Expense Claims'}" tab.`,
        { autoMs: 3200 }
      );
    }

    if (typeof finState.deps.recordMasterlog === 'function' && saveClaim && includedItems.length > 0) {
      const { total } = computeTotals();
      finState.deps.recordMasterlog({
        category: 'operations',
        module: 'Finance · Expense Claim',
        action: 'Save to Sheet',
        status: 'success',
        target: res.claimId || cleanVal(d.branch) || 'Branch',
        details: `Saved Expense Claim (${includedItems.length} heads) — BDT ${formatMoney(total)}`
      });
    }
    return true;
  } catch (err) {
    if (!silent) {
      showBanner('error', 'Sheet sync failed. Kept safely on this device.', { autoMs: 3800 });
    }
    return false;
  } finally {
    finState.savingSheet = false;
    if (finState.els.saveSheetBtn) finState.els.saveSheetBtn.disabled = false;
  }
}

function computeTotals() {
  const d = finState.draft || createEmptyDraft();
  const list = finState.mode === 'expense' ? getIncludedExpenseItems(d.items) : (d.items || []);
  const total = list.reduce((sum, it) => sum + parseAmount(it.amount), 0);
  return { total, advance: 0, net: total, includedCount: list.length };
}

function syncBillFromHint() {
  const hint = finState.els.billFromHint;
  if (!hint) return;
  if (finState.mode !== 'expense') {
    hint.classList.add('hidden');
    hint.textContent = '';
    return;
  }
  const lastSubmit = getLastExpenseSubmissionDate();
  hint.textContent = lastSubmit ? `Last: ${formatDateMini(lastSubmit)}` : '';
  hint.classList.toggle('hidden', !lastSubmit);
}

function syncExpenseDetailsSummary() {
  const e = finState.els;
  if (!e.expDetailsSummary || !finState.draft) return;
  const d = finState.draft;
  const parts = [
    cleanVal(d.branch) || FIN_EXP_DEFAULT_BRANCH,
    cleanVal(d.name) || FIN_EXP_DEFAULT_NAME,
    cleanVal(d.designation) || FIN_EXP_DEFAULT_DESIG,
    cleanVal(d.department) || FIN_EXP_DEFAULT_DEPT,
    `CC: ${cleanVal(d.defaultCostCentre) || FIN_EXP_DEFAULT_CC}`
  ];
  e.expDetailsSummary.textContent = parts.join(' · ');
}

function syncExpenseDetailsVisibility() {
  const e = finState.els;
  const isExpense = finState.mode === 'expense';
  const showExpandedFields = !isExpense || finState.expDetailsExpanded;

  if (e.expDetailsToggleWrap) e.expDetailsToggleWrap.classList.toggle('hidden', !isExpense);
  if (e.expDetailsToggle) {
    e.expDetailsToggle.setAttribute('aria-expanded', finState.expDetailsExpanded ? 'true' : 'false');
  }
  if (e.expDetailsActionLbl) {
    e.expDetailsActionLbl.textContent = finState.expDetailsExpanded ? 'Hide' : 'Edit';
  }

  if (e.branchWrap) e.branchWrap.classList.toggle('hidden', !isExpense || !finState.expDetailsExpanded);
  if (e.costCentreWrap) e.costCentreWrap.classList.toggle('hidden', !isExpense || !finState.expDetailsExpanded);
  if (e.nameWrap) e.nameWrap.classList.toggle('hidden', !showExpandedFields);
  if (e.desigWrap) e.desigWrap.classList.toggle('hidden', !showExpandedFields);
  if (e.deptWrap) e.deptWrap.classList.toggle('hidden', !showExpandedFields);

  syncExpenseDetailsSummary();
}

function syncModeChrome() {
  const e = finState.els;
  const isExpense = finState.mode === 'expense';
  if (e.panel) e.panel.classList.toggle('is-expense-mode', isExpense);
  if (e.formTitle) {
    e.formTitle.textContent = isExpense
      ? tr('fin.expense.formTitle', 'Expense Claim')
      : tr('fin.imprest.formTitle', 'Imprest Requisition (A4)');
  }
  if (e.formSub) {
    e.formSub.textContent = isExpense
      ? 'Enter amounts only — blank or 0 heads are skipped'
      : tr('fin.imprest.formSub', 'Request branch imprest funds with itemized breakdown and export A4 PDF.');
  }

  // Toggle Imprest-only vs Expense-only form fields
  if (e.refWrap) e.refWrap.classList.toggle('hidden', isExpense);
  if (e.periodWrap) e.periodWrap.classList.toggle('hidden', !isExpense);
  if (e.billFromWrap) e.billFromWrap.classList.toggle('hidden', !isExpense);
  if (e.billToWrap) e.billToWrap.classList.toggle('hidden', !isExpense);
  if (e.clockWrap) e.clockWrap.classList.toggle('hidden', isExpense);
  if (e.mobileWrap) e.mobileWrap.classList.toggle('hidden', isExpense);
  if (e.paymentWrap) e.paymentWrap.classList.toggle('hidden', isExpense);
  if (e.advanceWrap) e.advanceWrap.classList.add('hidden');
  if (e.purposeWrap) e.purposeWrap.classList.toggle('hidden', isExpense);

  // Show Export options (PDF auto / Sheet) and "Save" (to Sheet) button only for Expense Claim
  if (e.exportOptWrap) e.exportOptWrap.classList.toggle('hidden', !isExpense);
  if (e.saveSheetBtn) e.saveSheetBtn.classList.toggle('hidden', !isExpense);
  if (e.actionsBar) e.actionsBar.classList.toggle('is-three-cols', !isExpense);
  syncExportOptionsUi();

  // Branch, Name, Designation, Department, Cost Centre are collapsible in Expense mode and always visible in Imprest mode
  syncExpenseDetailsVisibility();
  syncBillFromHint();

  if (e.refNoLabel) {
    e.refNoLabel.textContent = tr('fin.imprest.lbl.refNo', 'Requisition No.');
  }
  if (e.refNoInput) {
    e.refNoInput.placeholder = 'e.g. IR-2026-001';
  }
  if (e.dateLabel) {
    e.dateLabel.textContent = isExpense
      ? tr('fin.expense.lbl.sigDate', 'Signature Date')
      : tr('fin.lbl.date', 'Date');
  }
  if (e.nameLabel) {
    e.nameLabel.textContent = isExpense
      ? tr('fin.expense.lbl.name', 'Name')
      : tr('fin.imprest.lbl.name', 'Applicant Name');
  }
  if (e.nameInput) {
    e.nameInput.readOnly = false;
    e.nameInput.classList.remove('fin-input-locked');
  }
  if (e.desigInput) {
    e.desigInput.readOnly = false;
    e.desigInput.classList.remove('fin-input-locked');
  }
  if (e.deptLabel) {
    e.deptLabel.textContent = isExpense
      ? tr('fin.expense.lbl.dept', 'Department')
      : tr('fin.lbl.dept', 'Department / Zone');
  }
  if (e.deptInput) {
    e.deptInput.placeholder = isExpense ? 'e.g. MSD' : FIN_EXP_DEFAULT_BRANCH;
  }
  if (e.purposeLabel) {
    e.purposeLabel.textContent = tr('fin.imprest.lbl.purpose', 'Purpose of Imprest');
  }
  if (e.itemsHeading) {
    e.itemsHeading.textContent = isExpense
      ? 'Expense Heads'
      : tr('fin.imprest.lbl.items', 'Requisition Items');
  }
  if (e.addRowLbl) {
    e.addRowLbl.textContent = isExpense ? 'New Head' : 'Add Row';
  }

  if (e.sheet) e.sheet.classList.toggle('is-expense-sheet', isExpense);
  if (e.imprestLayout) e.imprestLayout.classList.toggle('hidden', isExpense);
  if (e.expenseLayout) e.expenseLayout.classList.toggle('hidden', !isExpense);
}

function syncFormFromDraft() {
  const d = finState.draft;
  const e = finState.els;
  if (!d) return;
  if (e.branchInput) e.branchInput.value = d.branch || FIN_EXP_DEFAULT_BRANCH;
  if (e.refNoInput) e.refNoInput.value = d.refNo || '';
  if (e.docDateInput) e.docDateInput.value = d.docDate || getTodayIso();
  if (e.periodInput) e.periodInput.value = d.periodMonth || getCurrentMonthYm();
  if (e.billFromInput) e.billFromInput.value = d.billFrom || '';
  if (e.billToInput) e.billToInput.value = d.billTo || '';
  if (e.nameInput) e.nameInput.value = d.name || '';
  if (e.clockInput) e.clockInput.value = d.clock || '';
  if (e.desigInput) e.desigInput.value = d.designation || '';
  if (e.mobileInput) e.mobileInput.value = d.mobile || '';
  if (e.deptInput) e.deptInput.value = d.department || '';
  if (e.costCentreInput) e.costCentreInput.value = d.defaultCostCentre || FIN_EXP_DEFAULT_CC;
  if (e.paymentMode) e.paymentMode.value = d.paymentMode || 'Cash';
  if (e.purposeInput) e.purposeInput.value = d.purpose || '';
  if (e.advanceInput) e.advanceInput.value = d.advanceTaken || '';
  syncExpenseDetailsSummary();
  syncBillFromHint();
  renderItemsEditor();
}

function renderItemsEditor() {
  const container = finState.els.itemsList;
  if (!container || !finState.draft) return;
  const isExpense = finState.mode === 'expense';
  const items = finState.draft.items || [];
  container.replaceChildren();

  items.forEach((item, idx) => {
    if (isExpense) {
      const isIncluded = cleanVal(item.description) !== '' && parseAmount(item.amount) > 0;
      const row = document.createElement('div');
      row.className = `fin-item-row is-expense-head${isIncluded ? ' is-included' : ''}`;

      const mainLine = document.createElement('div');
      mainLine.className = 'fin-exp-row-main';

      const iconWrap = document.createElement('span');
      iconWrap.className = 'fin-exp-head-icon';
      iconWrap.setAttribute('aria-hidden', 'true');
      iconWrap.innerHTML = getExpenseHeadIconSvg(item.description);
      mainLine.appendChild(iconWrap);

      const info = document.createElement('div');
      info.className = 'fin-exp-head-info';

      const isLockedLabel = item.isStandard || item.isSavedCustom;
      if (isLockedLabel) {
        const label = document.createElement('span');
        label.className = 'fin-exp-head-label';
        label.textContent = item.description;
        label.title = item.description;
        info.appendChild(label);
      } else {
        const customInput = document.createElement('input');
        customInput.type = 'text';
        customInput.className = 'cc-input fin-item-custom-desc';
        customInput.placeholder = 'New head name...';
        customInput.setAttribute('list', 'fin-expense-accounts-list');
        customInput.value = item.description || '';
        customInput.setAttribute('aria-label', `New expense head ${idx + 1}`);
        customInput.addEventListener('input', () => {
          item.description = customInput.value;
          iconWrap.innerHTML = getExpenseHeadIconSvg(item.description);
          const active = cleanVal(item.description) !== '' && parseAmount(item.amount) > 0;
          row.classList.toggle('is-included', active);
          saveDraft();
          renderSheet();
        });
        customInput.addEventListener('blur', () => {
          const nm = cleanVal(customInput.value);
          if (nm && !isStandardHead(nm)) {
            persistCustomHeadToSheet(nm);
          }
        });
        info.appendChild(customInput);
      }

      const metaChip = document.createElement('button');
      metaChip.type = 'button';
      metaChip.className = 'fin-exp-meta-chip';
      metaChip.innerHTML = '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/></svg>';
      const metaText = document.createElement('span');
      metaChip.appendChild(metaText);
      const updateMetaChipText = () => {
        const ccTxt = cleanVal(item.costCentre) || cleanVal(finState.draft?.defaultCostCentre) || FIN_EXP_DEFAULT_CC;
        metaText.textContent = `${formatDateMini(item.itemDate)} · ${ccTxt}`;
      };
      updateMetaChipText();
      info.appendChild(metaChip);
      mainLine.appendChild(info);

      const amtWrap = document.createElement('div');
      amtWrap.className = 'fin-exp-amt-wrap';
      const prefix = document.createElement('span');
      prefix.className = 'fin-exp-amt-prefix';
      prefix.textContent = '৳';
      const amtInput = document.createElement('input');
      amtInput.type = 'number';
      amtInput.inputMode = 'decimal';
      amtInput.step = 'any';
      amtInput.min = '0';
      amtInput.className = 'cc-input fin-exp-amt-input';
      amtInput.placeholder = '0';
      amtInput.value = item.amount || '';
      amtInput.setAttribute('aria-label', `Amount for ${item.description || 'head ' + (idx + 1)}`);
      amtInput.addEventListener('input', () => {
        item.amount = amtInput.value;
        const active = cleanVal(item.description) !== '' && parseAmount(item.amount) > 0;
        row.classList.toggle('is-included', active);
        saveDraft();
        renderSheet();
      });
      amtWrap.appendChild(prefix);
      amtWrap.appendChild(amtInput);
      mainLine.appendChild(amtWrap);

      if (!item.isStandard && !item.isSavedCustom) {
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'fin-item-remove-btn';
        rmBtn.setAttribute('aria-label', `Remove custom head ${idx + 1}`);
        rmBtn.textContent = '×';
        rmBtn.addEventListener('click', () => {
          finState.draft.items.splice(idx, 1);
          saveDraft();
          renderItemsEditor();
          renderSheet();
        });
        mainLine.appendChild(rmBtn);
      }

      row.appendChild(mainLine);

      const extra = document.createElement('div');
      extra.className = 'fin-exp-row-extra hidden';

      const dateInput = document.createElement('input');
      dateInput.type = 'date';
      dateInput.className = 'cc-input fin-item-date';
      dateInput.value = item.itemDate || '';
      dateInput.setAttribute('aria-label', `Date for ${item.description || 'head ' + (idx + 1)}`);
      dateInput.addEventListener('input', () => {
        item.itemDate = dateInput.value;
        updateMetaChipText();
        saveDraft();
        renderSheet();
      });

      const ccInput = document.createElement('input');
      ccInput.type = 'text';
      ccInput.className = 'cc-input fin-item-ref';
      ccInput.placeholder = 'Cost Centre';
      ccInput.value = item.costCentre || '';
      ccInput.setAttribute('aria-label', `Cost Centre for ${item.description || 'head ' + (idx + 1)}`);
      ccInput.addEventListener('input', () => {
        item.costCentre = ccInput.value;
        updateMetaChipText();
        saveDraft();
        renderSheet();
      });

      metaChip.addEventListener('click', () => {
        extra.classList.toggle('hidden');
      });

      extra.appendChild(dateInput);
      extra.appendChild(ccInput);
      row.appendChild(extra);
      container.appendChild(row);
      return;
    }

    // Imprest Requisition row layout
    const row = document.createElement('div');
    row.className = 'fin-item-row';

    const head = document.createElement('div');
    head.className = 'fin-item-row-head';
    const num = document.createElement('span');
    num.className = 'fin-item-idx';
    num.textContent = `#${idx + 1}`;
    head.appendChild(num);

    if (items.length > 1) {
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'fin-item-remove-btn';
      rmBtn.setAttribute('aria-label', `Remove row ${idx + 1}`);
      rmBtn.textContent = '×';
      rmBtn.addEventListener('click', () => {
        finState.draft.items.splice(idx, 1);
        saveDraft();
        renderItemsEditor();
        renderSheet();
      });
      head.appendChild(rmBtn);
    }
    row.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'fin-item-fields';

    const descInput = document.createElement('input');
    descInput.type = 'text';
    descInput.className = 'cc-input fin-item-desc';
    descInput.placeholder = 'Particulars / description';
    descInput.value = item.description || '';
    descInput.setAttribute('aria-label', `Description for row ${idx + 1}`);
    descInput.addEventListener('input', () => {
      item.description = descInput.value;
      saveDraft();
      renderSheet();
    });
    grid.appendChild(descInput);

    const refInput = document.createElement('input');
    refInput.type = 'text';
    refInput.className = 'cc-input fin-item-ref';
    refInput.placeholder = 'Qty / Note';
    refInput.value = item.ref || '';
    refInput.setAttribute('aria-label', `Note for row ${idx + 1}`);
    refInput.addEventListener('input', () => {
      item.ref = refInput.value;
      saveDraft();
      renderSheet();
    });
    grid.appendChild(refInput);

    const amtInput = document.createElement('input');
    amtInput.type = 'number';
    amtInput.inputMode = 'decimal';
    amtInput.step = 'any';
    amtInput.min = '0';
    amtInput.className = 'cc-input fin-item-amt';
    amtInput.placeholder = 'Amount (BDT)';
    amtInput.value = item.amount || '';
    amtInput.setAttribute('aria-label', `Amount for row ${idx + 1}`);
    amtInput.addEventListener('input', () => {
      item.amount = amtInput.value;
      saveDraft();
      renderSheet();
    });
    grid.appendChild(amtInput);

    row.appendChild(grid);
    container.appendChild(row);
  });

  if (finState.els.addRowBtn) {
    finState.els.addRowBtn.disabled = items.length >= FIN_MAX_ROWS;
  }
}

function renderExpenseSheet() {
  const d = finState.draft;
  const e = finState.els;
  const includedItems = getIncludedExpenseItems(d.items);
  const total = includedItems.reduce((sum, it) => sum + parseAmount(it.amount), 0);

  if (e.liveTotalVal) e.liveTotalVal.textContent = `৳ ${formatMoneyFixed2(total)}`;
  if (e.liveTotalLbl) {
    const base = tr('fin.expense.totalClaim', 'Total Claim');
    e.liveTotalLbl.textContent = includedItems.length
      ? `${base} (${includedItems.length} ${includedItems.length === 1 ? 'head' : 'heads'})`
      : base;
  }

  if (e.epBranch) e.epBranch.textContent = cleanVal(d.branch) || FIN_EXP_DEFAULT_BRANCH;
  if (e.epMonth) {
    const monText = formatMonthComma(d.periodMonth);
    e.epMonth.textContent = `For the month of ${monText}`;
  }
  if (e.epDuration) {
    const fromTxt = formatDateDot(d.billFrom);
    const toTxt = formatDateDot(d.billTo);
    if (fromTxt && toTxt) e.epDuration.textContent = `Bill Duration ${fromTxt} - ${toTxt}`;
    else if (fromTxt) e.epDuration.textContent = `Bill Duration ${fromTxt}`;
    else if (toTxt) e.epDuration.textContent = `Bill Duration ${toTxt}`;
    else e.epDuration.textContent = 'Bill Duration —';
  }

  if (e.epName) e.epName.textContent = cleanVal(d.name) || FIN_EXP_DEFAULT_NAME;
  if (e.epDept) e.epDept.textContent = cleanVal(d.department) || FIN_EXP_DEFAULT_DEPT;
  if (e.epDesig) e.epDesig.textContent = cleanVal(d.designation) || FIN_EXP_DEFAULT_DESIG;

  if (e.epTbody) {
    e.epTbody.replaceChildren();
    if (includedItems.length === 0) {
      const emptyTr = document.createElement('tr');
      emptyTr.className = 'fin-exp-empty-row';
      const emptyTd = document.createElement('td');
      emptyTd.colSpan = 5;
      emptyTd.textContent = 'Enter an amount for any expense head to include it here.';
      emptyTr.appendChild(emptyTd);
      e.epTbody.appendChild(emptyTr);
    } else {
      includedItems.forEach((it, idx) => {
        const trEl = document.createElement('tr');

        const tdSl = document.createElement('td');
        tdSl.className = 'fin-exp-col-sl';
        tdSl.textContent = String(idx + 1);
        trEl.appendChild(tdSl);

        const tdDate = document.createElement('td');
        tdDate.className = 'fin-exp-col-date';
        tdDate.textContent = cleanVal(it.itemDate) ? formatDateDot(it.itemDate) : '';
        trEl.appendChild(tdDate);

        const tdAcc = document.createElement('td');
        tdAcc.className = 'fin-exp-col-accounts';
        tdAcc.textContent = cleanVal(it.description);
        trEl.appendChild(tdAcc);

        const tdCc = document.createElement('td');
        tdCc.className = 'fin-exp-col-cc';
        tdCc.textContent = cleanVal(it.costCentre) || cleanVal(d.defaultCostCentre) || FIN_EXP_DEFAULT_CC;
        trEl.appendChild(tdCc);

        const tdAmt = document.createElement('td');
        tdAmt.className = 'fin-exp-col-amt';
        tdAmt.textContent = formatMoneyFixed2(parseAmount(it.amount));
        trEl.appendChild(tdAmt);

        e.epTbody.appendChild(trEl);
      });
    }
  }

  if (e.epTotal) e.epTotal.textContent = formatMoneyFixed2(total);
  if (e.epWords) e.epWords.textContent = amountToWordsExpenseClaim(total);

  const sigDateTxt = formatDateShortMon(d.docDate);
  if (e.epPrepDate) e.epPrepDate.textContent = sigDateTxt;
  if (e.epAppDate) e.epAppDate.textContent = sigDateTxt;
}

function renderSheet() {
  const d = finState.draft;
  const e = finState.els;
  if (!d) return;

  if (finState.mode === 'expense') {
    renderExpenseSheet();
    return;
  }

  const { total } = computeTotals();

  if (e.liveTotalVal) {
    e.liveTotalVal.textContent = `৳ ${formatMoney(total)}`;
  }
  if (e.liveTotalLbl) {
    e.liveTotalLbl.textContent = tr('fin.imprest.totalReq', 'Total Requisition');
  }

  if (e.pRefNo) e.pRefNo.textContent = cleanVal(d.refNo) || '—';
  if (e.pDate) e.pDate.textContent = formatDateDisplay(d.docDate);
  if (e.pPeriod) e.pPeriod.textContent = formatMonthDisplay(d.periodMonth);
  if (e.pName) e.pName.textContent = cleanVal(d.name) || '—';
  if (e.pClock) e.pClock.textContent = cleanVal(d.clock) || '—';
  if (e.pDesig) e.pDesig.textContent = cleanVal(d.designation) || '—';
  if (e.pMobile) e.pMobile.textContent = cleanVal(d.mobile) || '—';
  if (e.pDept) e.pDept.textContent = cleanVal(d.department) || FIN_EXP_DEFAULT_BRANCH;
  if (e.pPayMode) e.pPayMode.textContent = cleanVal(d.paymentMode) || 'Cash';
  if (e.pPurpose) e.pPurpose.textContent = cleanVal(d.purpose) || '—';

  if (e.pTbody) {
    e.pTbody.replaceChildren();
    const rowsToRender = Math.max((d.items || []).length, 4);
    for (let i = 0; i < rowsToRender; i++) {
      const it = (d.items || [])[i];
      const trEl = document.createElement('tr');

      const tdSl = document.createElement('td');
      tdSl.className = 'fin-col-sl';
      tdSl.textContent = String(i + 1);
      trEl.appendChild(tdSl);

      const tdDesc = document.createElement('td');
      tdDesc.className = 'fin-col-desc';
      tdDesc.textContent = it ? cleanVal(it.description) : '';
      trEl.appendChild(tdDesc);

      const tdRef = document.createElement('td');
      tdRef.className = 'fin-col-ref';
      tdRef.textContent = it ? cleanVal(it.ref) : '';
      trEl.appendChild(tdRef);

      const tdAmt = document.createElement('td');
      tdAmt.className = 'fin-col-amt';
      const amtNum = it && cleanVal(it.amount) !== '' ? parseAmount(it.amount) : null;
      tdAmt.textContent = amtNum !== null ? formatMoney(amtNum) : '';
      trEl.appendChild(tdAmt);

      e.pTbody.appendChild(trEl);
    }
  }

  if (e.pTotalLblTd) e.pTotalLblTd.colSpan = 3;
  if (e.pTotalAmt) e.pTotalAmt.textContent = `৳ ${formatMoney(total)}`;
  if (e.pWords) e.pWords.textContent = amountToWordsBDT(total);
  if (e.pSig1Name) e.pSig1Name.textContent = cleanVal(d.name) || '';
}

function resetForm() {
  if (finState.mode === 'expense' && finState.draft) {
    // Preserve edited branch/claimant/CC defaults and any custom heads, only clear amounts & refresh dates.
    const prev = finState.draft;
    saveCustomHeadsList(getAllKnownCustomHeads(prev.items));
    const today = getTodayIso();
    const lastSubmit = getLastExpenseSubmissionDate();
    finState.draft = {
      ...createEmptyDraft('expense'),
      branch: cleanVal(prev.branch) || FIN_EXP_DEFAULT_BRANCH,
      name: cleanVal(prev.name) || FIN_EXP_DEFAULT_NAME,
      designation: cleanVal(prev.designation) || FIN_EXP_DEFAULT_DESIG,
      department: cleanVal(prev.department) || FIN_EXP_DEFAULT_DEPT,
      defaultCostCentre: cleanVal(prev.defaultCostCentre) || FIN_EXP_DEFAULT_CC,
      periodMonth: getCurrentMonthYm(),
      billFrom: lastSubmit || `${today.slice(0, 7)}-01`,
      billTo: today,
      docDate: today,
      items: buildExpenseItems([], cleanVal(prev.defaultCostCentre) || FIN_EXP_DEFAULT_CC, today)
    };
    finState.billFromEditedManually = false;
  } else {
    finState.draft = createEmptyDraft(finState.mode);
  }
  saveDraft();
  syncFormFromDraft();
  renderSheet();
  showBanner('info', tr('fin.cleared', 'Amounts cleared. Ready for a new entry.'), { autoMs: 2200 });
}

function markExpenseSubmittedIfApplicable() {
  if (finState.mode !== 'expense' || !finState.draft) return;
  const submitDate = isValidIsoDate(finState.draft.billTo) ? cleanVal(finState.draft.billTo) : getTodayIso();
  saveLastExpenseSubmissionDate(submitDate);
  syncBillFromHint();
}

function triggerPrint() {
  showBanner('', '');
  document.body.classList.add('print-finance-doc');
  const cleanup = () => {
    document.body.classList.remove('print-finance-doc');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1200);
  }, 60);

  markExpenseSubmittedIfApplicable();
  if (finState.mode === 'expense') {
    saveExpenseClaimToSheet({ saveClaim: true, silent: true });
  }

  if (typeof finState.deps.recordMasterlog === 'function') {
    const isExp = finState.mode === 'expense';
    const { total, net } = computeTotals();
    finState.deps.recordMasterlog({
      category: 'operations',
      module: isExp ? 'Finance · Expense Claim' : 'Finance · Imprest Requisition',
      action: 'Print A4',
      status: 'info',
      target: finState.draft.refNo || finState.draft.name || 'Branch',
      details: `${isExp ? 'Expense Claim' : 'Imprest Requisition'} — BDT ${formatMoney(isExp ? net : total)}`
    });
  }
}

function buildPdfFileName() {
  const rawId = finState.mode === 'expense'
    ? (finState.draft.periodMonth || finState.draft.billTo || finState.draft.name || finState.draft.docDate || 'form')
    : (finState.draft.refNo || finState.draft.clock || finState.draft.name || finState.draft.docDate || 'form');
  const slug =
    cleanVal(rawId)
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'form';
  const prefix = finState.mode === 'expense' ? 'G4S_Expense_Claim' : 'G4S_Imprest_Requisition';
  return `${prefix}_${slug}.pdf`;
}

function syncExportOptionsUi() {
  const e = finState.els;
  const isExpense = finState.mode === 'expense';
  const fmt = isExpense && finState.exportFormat === 'sheet' ? 'sheet' : 'pdf';
  if (e.exportOptBtns && e.exportOptBtns.length) {
    e.exportOptBtns.forEach((btn) => {
      const btnFmt = btn.getAttribute('data-fin-export') === 'sheet' ? 'sheet' : 'pdf';
      const active = btnFmt === fmt;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
  if (e.saveSheetBtn) {
    e.saveSheetBtn.title = 'Save claim and dates to Google Sheet';
    e.saveSheetBtn.setAttribute('aria-label', 'Save claim and dates to Google Sheet');
  }
  if (e.pdfBtn) {
    const dlLabel = isExpense && fmt === 'sheet' ? 'Download Sheet (.xlsx)' : 'Download A4 PDF';
    e.pdfBtn.title = dlLabel;
    e.pdfBtn.setAttribute('aria-label', dlLabel);
  }
  if (e.printBtn) {
    e.printBtn.title = 'Print A4 layout';
    e.printBtn.setAttribute('aria-label', 'Print A4 layout');
  }
  if (e.shareBtn) {
    const shLabel = isExpense && fmt === 'sheet' ? 'Share Sheet (.xlsx)' : 'Share A4 PDF';
    e.shareBtn.title = shLabel;
    e.shareBtn.setAttribute('aria-label', shLabel);
  }
}

function csvSafeText(val) {
  const s = String(val == null ? '' : val);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function safeSheetText(val) {
  const s = cleanVal(val);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

function buildExpenseSpreadsheetBlob() {
  const d = finState.draft || createEmptyDraft('expense');
  const includedItems = getIncludedExpenseItems(d.items);
  const today = getTodayIso();
  const signatureDate = isValidIsoDate(d.docDate) ? cleanVal(d.docDate) : today;
  const periodMonth = cleanVal(d.periodMonth);
  const billFrom = cleanVal(d.billFrom);
  const billTo = cleanVal(d.billTo);
  const branch = cleanVal(d.branch) || FIN_EXP_DEFAULT_BRANCH;
  const name = cleanVal(d.name) || FIN_EXP_DEFAULT_NAME;
  const designation = cleanVal(d.designation) || FIN_EXP_DEFAULT_DESIG;
  const department = cleanVal(d.department) || FIN_EXP_DEFAULT_DEPT;
  const defaultCc = cleanVal(d.defaultCostCentre) || FIN_EXP_DEFAULT_CC;
  const total = Math.round(includedItems.reduce((sum, it) => sum + parseAmount(it.amount), 0) * 100) / 100;
  const baseName = buildPdfFileName().replace(/\.pdf$/i, '');

  const flatHeaders = [
    'Record Type',
    'Submitted Date',
    'Signature Date',
    'Month',
    'Bill From',
    'Bill To',
    'Branch',
    'Claimant Name',
    'Designation',
    'Department',
    'Cost Centre',
    'Total Amount',
    'Head Date',
    'Head Name',
    'Head Amount'
  ];

  const flatRows = [
    [
      'CLAIM',
      today,
      signatureDate,
      periodMonth,
      billFrom,
      billTo,
      safeSheetText(branch),
      safeSheetText(name),
      safeSheetText(designation),
      safeSheetText(department),
      safeSheetText(defaultCc),
      total,
      includedItems.length === 1 ? (cleanVal(includedItems[0].itemDate) || billTo || today) : '',
      includedItems.length === 1 ? safeSheetText(includedItems[0].description) : `${includedItems.length} heads`,
      includedItems.length === 1 ? Math.round(parseAmount(includedItems[0].amount) * 100) / 100 : ''
    ]
  ];
  includedItems.forEach((it) => {
    flatRows.push([
      'CLAIM_ITEM',
      today,
      signatureDate,
      periodMonth,
      billFrom,
      billTo,
      safeSheetText(branch),
      safeSheetText(name),
      safeSheetText(designation),
      safeSheetText(department),
      safeSheetText(cleanVal(it.costCentre) || defaultCc),
      '',
      cleanVal(it.itemDate) || billTo || today,
      safeSheetText(it.description),
      Math.round(parseAmount(it.amount) * 100) / 100
    ]);
  });

  const XLSX = typeof window !== 'undefined' ? window.XLSX : null;
  if (XLSX && XLSX.utils && typeof XLSX.utils.aoa_to_sheet === 'function' && typeof XLSX.write === 'function') {
    const summaryAoa = [
      ['G4S Secure Solutions Bangladesh (P) Ltd. — Expense Claim'],
      [],
      ['Branch', safeSheetText(branch), '', 'Submitted Date', today],
      ['Claimant Name', safeSheetText(name), '', 'Signature Date', signatureDate],
      ['Designation', safeSheetText(designation), '', 'For the Month', periodMonth],
      ['Department', safeSheetText(department), '', 'Bill From', billFrom],
      ['Cost Centre', safeSheetText(defaultCc), '', 'Bill To', billTo],
      [],
      ['Sl', 'Head Date', 'Expense Head', 'Cost Centre', 'Amount (BDT)']
    ];
    includedItems.forEach((it, idx) => {
      summaryAoa.push([
        idx + 1,
        cleanVal(it.itemDate) || billTo || today,
        safeSheetText(it.description),
        safeSheetText(cleanVal(it.costCentre) || defaultCc),
        Math.round(parseAmount(it.amount) * 100) / 100
      ]);
    });
    summaryAoa.push(['', '', 'Total Claim Amount', '', total]);

    const wb = XLSX.utils.book_new();
    const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
    wsSummary['!cols'] = [{ wch: 18 }, { wch: 24 }, { wch: 30 }, { wch: 16 }, { wch: 16 }];
    wsSummary['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 4 } }];

    const setStyle = (ws, ref, style) => {
      if (ws[ref]) ws[ref].s = style;
    };
    setStyle(wsSummary, 'A1', {
      font: { name: 'Calibri', sz: 13, bold: true, color: { rgb: 'FFFFFF' } },
      fill: { fgColor: { rgb: '047857' } },
      alignment: { horizontal: 'center', vertical: 'center' }
    });
    ['A9', 'B9', 'C9', 'D9', 'E9'].forEach((ref) => {
      setStyle(wsSummary, ref, {
        font: { name: 'Calibri', sz: 10.5, bold: true, color: { rgb: 'FFFFFF' } },
        fill: { fgColor: { rgb: '059669' } },
        alignment: { horizontal: ref === 'E9' ? 'right' : 'left', vertical: 'center' }
      });
    });
    for (let r = 0; r < includedItems.length; r++) {
      const cell = wsSummary[`E${10 + r}`];
      if (cell) cell.z = '#,##0.00';
    }
    const totalRowNum = 10 + includedItems.length;
    const totalCell = wsSummary[`E${totalRowNum}`];
    if (totalCell) {
      totalCell.z = '#,##0.00';
      totalCell.s = { font: { name: 'Calibri', sz: 11, bold: true }, alignment: { horizontal: 'right' } };
    }
    setStyle(wsSummary, `C${totalRowNum}`, { font: { name: 'Calibri', sz: 11, bold: true } });

    const wsFlat = XLSX.utils.aoa_to_sheet([flatHeaders, ...flatRows]);
    wsFlat['!cols'] = [
      { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 11 }, { wch: 12 }, { wch: 12 },
      { wch: 16 }, { wch: 20 }, { wch: 18 }, { wch: 12 }, { wch: 12 }, { wch: 13 },
      { wch: 12 }, { wch: 26 }, { wch: 13 }
    ];
    for (let c = 0; c < flatHeaders.length; c++) {
      const ref = XLSX.utils.encode_cell({ r: 0, c });
      setStyle(wsFlat, ref, {
        font: { name: 'Calibri', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
        fill: { fgColor: { rgb: '047857' } },
        alignment: { horizontal: 'left', vertical: 'center' }
      });
    }
    for (let r = 1; r <= flatRows.length; r++) {
      const cTotal = wsFlat[XLSX.utils.encode_cell({ r, c: 11 })];
      const cHeadAmt = wsFlat[XLSX.utils.encode_cell({ r, c: 14 })];
      if (cTotal && typeof cTotal.v === 'number') cTotal.z = '#,##0.00';
      if (cHeadAmt && typeof cHeadAmt.v === 'number') cHeadAmt.z = '#,##0.00';
    }

    XLSX.utils.book_append_sheet(wb, wsSummary, 'Expense Claim');
    XLSX.utils.book_append_sheet(wb, wsFlat, 'Dates & Data');
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    return {
      blob: new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      fileName: `${baseName}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      total,
      count: includedItems.length
    };
  }

  // Fallback: UTF-8 BOM CSV if SheetJS hasn't loaded yet
  const lines = [
    flatHeaders.map(csvSafeText).join(','),
    ...flatRows.map((row) =>
      row.map((val) => (typeof val === 'number' ? val.toFixed(2) : csvSafeText(val))).join(',')
    )
  ];
  return {
    blob: new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' }),
    fileName: `${baseName}.csv`,
    mimeType: 'text/csv;charset=utf-8;',
    total,
    count: includedItems.length
  };
}

async function exportExpenseSheet(mode = 'download') {
  if (finState.mode !== 'expense' || !finState.draft || finState.pdfBusy) return;
  const includedItems = getIncludedExpenseItems(finState.draft.items);
  if (includedItems.length === 0) {
    showBanner('info', 'Enter an amount for at least one expense head before exporting.', { autoMs: 3000 });
    return;
  }

  finState.pdfBusy = true;
  if (finState.els.saveSheetBtn) finState.els.saveSheetBtn.disabled = true;
  if (finState.els.pdfBtn) finState.els.pdfBtn.disabled = true;
  if (finState.els.shareBtn) finState.els.shareBtn.disabled = true;
  showBanner('info', mode === 'share' ? 'Preparing spreadsheet to share...' : 'Preparing spreadsheet...');

  try {
    const { blob, fileName, mimeType, total, count } = buildExpenseSpreadsheetBlob();
    const pdfProg = window.G4SPdfProgress;
    if (pdfProg && typeof pdfProg.deliverFile === 'function') {
      await pdfProg.deliverFile({
        mode,
        blob,
        fileName,
        mimeType,
        title: 'Expense Claim Sheet',
        text: `${fileName} (${count} heads — BDT ${formatMoney(total)})`
      });
    } else {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }

    markExpenseSubmittedIfApplicable();
    saveExpenseClaimToSheet({ saveClaim: true, silent: true });
    showBanner('success', `Sheet ready: ${fileName}`, { autoMs: 3200 });

    if (typeof finState.deps.recordMasterlog === 'function') {
      finState.deps.recordMasterlog({
        category: 'operations',
        module: 'Finance · Expense Claim',
        action: mode === 'share' ? 'Share Sheet Export' : 'Download Sheet Export',
        status: 'success',
        target: finState.draft.branch || finState.draft.name || 'Branch',
        details: `${mode === 'share' ? 'Shared' : 'Downloaded'} ${fileName} (BDT ${formatMoney(total)})`
      });
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      showBanner('', '');
      return;
    }
    showBanner('error', 'Could not export spreadsheet. Please try Save or PDF.', { autoMs: 3800 });
  } finally {
    finState.pdfBusy = false;
    if (finState.els.saveSheetBtn) finState.els.saveSheetBtn.disabled = false;
    if (finState.els.pdfBtn) finState.els.pdfBtn.disabled = false;
    if (finState.els.shareBtn) finState.els.shareBtn.disabled = false;
  }
}

async function downloadPdf(mode = 'download') {
  const sheet = finState.els.sheet;
  if (!sheet || finState.pdfBusy) return;

  if (typeof window.html2canvas !== 'function' || !window.jspdf || typeof window.jspdf.jsPDF !== 'function') {
    showBanner('info', tr('cc.pdfFallbackPrint', 'PDF library still loading — opening Print dialog instead.'), { autoMs: 3000 });
    triggerPrint();
    return;
  }

  finState.pdfBusy = true;
  if (finState.els.saveSheetBtn) finState.els.saveSheetBtn.disabled = true;
  if (finState.els.shareBtn) finState.els.shareBtn.disabled = true;
  if (finState.els.pdfBtn) finState.els.pdfBtn.disabled = true;
  showBanner('info', tr('cc.generatingPdf', 'Generating A4 PDF...'));

  const pdfProg = window.G4SPdfProgress;
  const pdfTask = pdfProg && typeof pdfProg.start === 'function'
    ? pdfProg.start({
        title: finState.mode === 'expense' ? 'Expense Claim A4' : 'Imprest Requisition A4',
        detail: mode === 'share' ? 'Preparing A4 PDF to share...' : 'Preparing A4 layout...',
        initialPct: 14
      })
    : null;

  let stage = null;
  try {
    if (pdfProg && typeof pdfProg.yieldToUi === 'function') await pdfProg.yieldToUi();
    if (pdfTask) pdfTask.throwIfCancelled();

    stage = document.createElement('div');
    stage.className = 'cc-pdf-stage';
    const clone = sheet.cloneNode(true);
    clone.removeAttribute('id');
    clone.classList.add('fin-a4-capture');
    stage.appendChild(clone);
    document.body.appendChild(stage);

    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 150))]);
    }
    await new Promise((r) => requestAnimationFrame(r));
    if (pdfTask) {
      pdfTask.throwIfCancelled();
      pdfTask.update(34, 'Rendering A4 sheet...');
    }

    const canvas = await window.html2canvas(clone, {
      scale: 1.65,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      removeContainer: true,
      imageTimeout: 3000
    });
    if (pdfTask) {
      pdfTask.throwIfCancelled();
      pdfTask.update(82, 'Creating A4 PDF...');
    }

    const imgData = canvas.toDataURL('image/jpeg', 0.92);
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const marginX = 10;
    const marginY = 10;
    const maxW = pageW - marginX * 2;
    const maxH = pageH - marginY * 2;
    let imgW = maxW;
    let imgH = (canvas.height * imgW) / canvas.width;
    if (imgH > maxH) {
      imgH = maxH;
      imgW = (canvas.width * imgH) / canvas.height;
    }
    const x = (pageW - imgW) / 2;
    pdf.addImage(imgData, 'JPEG', x, marginY, imgW, imgH, undefined, 'FAST');

    const fileName = buildPdfFileName();
    if (pdfTask) pdfTask.finish(mode === 'share' ? 'Ready to Share!' : 'PDF Ready!');

    if (pdfProg && typeof pdfProg.deliverFile === 'function') {
      await pdfProg.deliverFile({
        mode,
        pdf,
        fileName,
        mimeType: 'application/pdf',
        title: finState.mode === 'expense' ? 'Expense Claim' : 'Imprest Requisition',
        text: fileName
      });
    } else {
      pdf.save(fileName);
    }

    markExpenseSubmittedIfApplicable();
    if (finState.mode === 'expense') {
      saveExpenseClaimToSheet({ saveClaim: true, silent: true });
    }
    showBanner('success', tr('cc.pdfSaved', 'PDF ready: {file}', { file: fileName }), { autoMs: 3200 });

    if (typeof finState.deps.recordMasterlog === 'function') {
      const isExp = finState.mode === 'expense';
      const { total, net } = computeTotals();
      finState.deps.recordMasterlog({
        category: 'operations',
        module: isExp ? 'Finance · Expense Claim' : 'Finance · Imprest Requisition',
        action: mode === 'share' ? 'Share A4 PDF' : 'Download A4 PDF',
        status: 'success',
        target: finState.draft.refNo || finState.draft.name || 'Branch',
        details: `${mode === 'share' ? 'Shared' : 'Downloaded'} ${fileName} (BDT ${formatMoney(isExp ? net : total)})`
      });
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      showBanner('', '');
      return;
    }
    showBanner('error', tr('cc.pdfFailed', 'Could not generate PDF. Try the Print button to save as PDF.'), { autoMs: 4000 });
  } finally {
    if (pdfTask && !pdfTask.isCancelled()) pdfTask.finish();
    if (stage && stage.parentNode) stage.parentNode.removeChild(stage);
    finState.pdfBusy = false;
    if (finState.els.saveSheetBtn) finState.els.saveSheetBtn.disabled = false;
    if (finState.els.shareBtn) finState.els.shareBtn.disabled = false;
    if (finState.els.pdfBtn) finState.els.pdfBtn.disabled = false;
  }
}

function openFinanceMode(nextMode) {
  const mode = nextMode === 'expense' ? 'expense' : 'imprest';
  finState.mode = mode;
  finState.exportFormat = 'pdf'; // PDF (auto) default
  finState.expDetailsExpanded = false;
  finState.billFromEditedManually = false;
  finState.detailsEditedManually = false;
  loadDraft();
  showBanner('', '');
  syncModeChrome();
  syncFormFromDraft();
  renderSheet();
  if (mode === 'expense') {
    syncExpenseClaimFromSheet({ silent: true });
  }
}

export function refreshFinanceLanguage() {
  if (!finState.initialized) return;
  syncModeChrome();
  renderSheet();
}

export function initFinanceModule(deps = {}) {
  finState.deps = { ...finState.deps, ...deps };
  finState.els = {
    panel: $('fin-doc-panel'),
    banner: $('fin-banner'),
    bannerText: $('fin-banner-text'),
    formTitle: $('fin-form-title'),
    formSub: $('fin-form-sub'),
    expDetailsToggleWrap: $('fin-exp-details-toggle-wrap'),
    expDetailsToggle: $('fin-exp-details-toggle'),
    expDetailsSummary: $('fin-exp-details-summary'),
    expDetailsActionLbl: $('fin-exp-details-action-lbl'),
    refWrap: $('fin-ref-wrap'),
    refNoLabel: $('fin-ref-label'),
    refNoInput: $('fin-ref-input'),
    branchWrap: $('fin-branch-wrap'),
    branchInput: $('fin-branch-input'),
    dateLabel: $('fin-date-label'),
    docDateInput: $('fin-date-input'),
    periodWrap: $('fin-period-wrap'),
    periodInput: $('fin-period-input'),
    billFromWrap: $('fin-bill-from-wrap'),
    billFromInput: $('fin-bill-from-input'),
    billFromHint: $('fin-bill-from-hint'),
    billToWrap: $('fin-bill-to-wrap'),
    billToInput: $('fin-bill-to-input'),
    nameWrap: $('fin-name-wrap'),
    nameLabel: $('fin-name-label'),
    nameInput: $('fin-name-input'),
    clockWrap: $('fin-clock-wrap'),
    clockInput: $('fin-clock-input'),
    desigWrap: $('fin-desig-wrap'),
    desigInput: $('fin-desig-input'),
    mobileWrap: $('fin-mobile-wrap'),
    mobileInput: $('fin-mobile-input'),
    deptWrap: $('fin-dept-wrap'),
    deptLabel: $('fin-dept-label'),
    deptInput: $('fin-dept-input'),
    costCentreWrap: $('fin-cost-centre-wrap'),
    costCentreInput: $('fin-cost-centre-input'),
    paymentWrap: $('fin-payment-wrap'),
    paymentMode: $('fin-payment-mode'),
    purposeWrap: $('fin-purpose-wrap'),
    purposeLabel: $('fin-purpose-label'),
    purposeInput: $('fin-purpose-input'),
    advanceWrap: $('fin-advance-wrap'),
    advanceInput: $('fin-advance-input'),
    itemsHeading: $('fin-items-heading'),
    itemsList: $('fin-items-list'),
    addRowBtn: $('fin-add-row-btn'),
    addRowLbl: $('fin-add-row-lbl'),
    liveTotalLbl: $('fin-live-total-lbl'),
    liveTotalVal: $('fin-live-total-val'),
    clearBtn: $('fin-clear-btn'),
    exportOptWrap: $('fin-export-opt-wrap'),
    exportOptBtns: Array.from(document.querySelectorAll('#fin-export-opt-wrap [data-fin-export]')),
    actionsBar: document.querySelector('#fin-doc-panel .fin-actions-bar'),
    saveSheetBtn: $('fin-save-sheet-btn'),
    shareBtn: $('fin-share-btn'),
    pdfBtn: $('fin-pdf-btn'),
    printBtn: $('fin-print-btn'),
    sheet: $('fin-a4-sheet'),
    imprestLayout: $('fin-imprest-layout'),
    expenseLayout: $('fin-expense-layout'),
    // Imprest preview slots
    previewTitle: $('fin-p-title'),
    pRefLbl: $('fin-p-ref-lbl'),
    pRefNo: $('fin-p-ref-no'),
    pDate: $('fin-p-date'),
    pPeriodRow: $('fin-p-period-row'),
    pPeriod: $('fin-p-period'),
    pNameLbl: $('fin-p-name-lbl'),
    pName: $('fin-p-name'),
    pClock: $('fin-p-clock'),
    pDesig: $('fin-p-desig'),
    pMobile: $('fin-p-mobile'),
    pDept: $('fin-p-dept'),
    pPayMode: $('fin-p-pay-mode'),
    pPurposeLbl: $('fin-p-purpose-lbl'),
    pPurpose: $('fin-p-purpose'),
    pDateItemTh: $('fin-p-th-date'),
    pRefTh: $('fin-p-th-ref'),
    pTbody: $('fin-p-tbody'),
    pTotalLblTd: $('fin-p-total-lbl-td'),
    pTotalAmt: $('fin-p-total-amt'),
    pAdvanceRow: $('fin-p-adv-row'),
    pAdvLblTd: $('fin-p-adv-lbl-td'),
    pAdvAmt: $('fin-p-adv-amt'),
    pNetRow: $('fin-p-net-row'),
    pNetLblTd: $('fin-p-net-lbl-td'),
    pNetLbl: $('fin-p-net-lbl'),
    pNetAmt: $('fin-p-net-amt'),
    pWords: $('fin-p-words'),
    pSig1Name: $('fin-p-sig1-name'),
    pSig1Role: $('fin-p-sig1-role'),
    pSig2Role: $('fin-p-sig2-role'),
    pSig2Sub: $('fin-p-sig2-sub'),
    pSig3Role: $('fin-p-sig3-role'),
    pSig3Sub: $('fin-p-sig3-sub'),
    pSig4Role: $('fin-p-sig4-role'),
    pSig4Sub: $('fin-p-sig4-sub'),
    // Official Expense Claim preview slots
    epBranch: $('fin-ep-branch'),
    epMonth: $('fin-ep-month'),
    epDuration: $('fin-ep-duration'),
    epName: $('fin-ep-name'),
    epDept: $('fin-ep-dept'),
    epDesig: $('fin-ep-desig'),
    epTbody: $('fin-ep-tbody'),
    epTotal: $('fin-ep-total'),
    epWords: $('fin-ep-words'),
    epPrepDate: $('fin-ep-prep-date'),
    epAppDate: $('fin-ep-app-date')
  };

  if (!finState.els.panel) return;
  finState.initialized = true;

  const initHash = String(window.location.hash || '').toLowerCase();
  if (initHash === '#tools-finance-expense-claim') {
    finState.mode = 'expense';
  }
  loadDraft();
  syncModeChrome();
  syncFormFromDraft();
  renderSheet();

  if (finState.mode === 'expense') {
    syncExpenseClaimFromSheet({ silent: true });
  }

  if (finState.els.expDetailsToggle) {
    finState.els.expDetailsToggle.addEventListener('click', () => {
      finState.expDetailsExpanded = !finState.expDetailsExpanded;
      syncExpenseDetailsVisibility();
    });
  }

  const bindings = [
    ['branch', finState.els.branchInput],
    ['refNo', finState.els.refNoInput],
    ['docDate', finState.els.docDateInput],
    ['periodMonth', finState.els.periodInput],
    ['billFrom', finState.els.billFromInput],
    ['billTo', finState.els.billToInput],
    ['name', finState.els.nameInput],
    ['clock', finState.els.clockInput],
    ['designation', finState.els.desigInput],
    ['mobile', finState.els.mobileInput],
    ['department', finState.els.deptInput],
    ['defaultCostCentre', finState.els.costCentreInput],
    ['paymentMode', finState.els.paymentMode],
    ['purpose', finState.els.purposeInput],
    ['advanceTaken', finState.els.advanceInput]
  ];
  bindings.forEach(([key, input]) => {
    if (!input) return;
    const onUpdate = () => {
      if (!finState.draft) return;
      const prevVal = finState.draft[key];
      finState.draft[key] = input.value;

      if (key === 'billFrom' && finState.mode === 'expense') {
        finState.billFromEditedManually = true;
      }

      if (key === 'defaultCostCentre' && finState.mode === 'expense') {
        const nextCc = cleanVal(input.value) || FIN_EXP_DEFAULT_CC;
        const oldCc = cleanVal(prevVal) || FIN_EXP_DEFAULT_CC;
        (finState.draft.items || []).forEach((it) => {
          const itemCc = cleanVal(it.costCentre);
          if (!itemCc || itemCc.toLowerCase() === oldCc.toLowerCase()) {
            it.costCentre = nextCc;
          }
        });
        renderItemsEditor();
      }

      if (
        finState.mode === 'expense' &&
        (key === 'branch' || key === 'name' || key === 'designation' || key === 'department' || key === 'defaultCostCentre')
      ) {
        finState.detailsEditedManually = true;
        syncExpenseDetailsSummary();
      }

      saveDraft();
      renderSheet();
    };
    input.addEventListener('input', onUpdate);
    input.addEventListener('change', onUpdate);
  });

  if (finState.els.addRowBtn) {
    finState.els.addRowBtn.addEventListener('click', () => {
      if (!finState.draft || finState.draft.items.length >= FIN_MAX_ROWS) return;
      const opts = finState.mode === 'expense'
        ? {
            itemDate: cleanVal(finState.draft.billTo) || cleanVal(finState.draft.docDate) || getTodayIso(),
            description: '',
            costCentre: cleanVal(finState.draft.defaultCostCentre) || FIN_EXP_DEFAULT_CC,
            amount: '',
            isStandard: false,
            isSavedCustom: false
          }
        : {};
      finState.draft.items.push(createDefaultItem(finState.mode, opts));
      saveDraft();
      renderItemsEditor();
      renderSheet();
      if (finState.mode === 'expense') {
        const inputs = finState.els.itemsList?.querySelectorAll('.fin-item-custom-desc');
        if (inputs && inputs.length) inputs[inputs.length - 1].focus();
      }
    });
  }

  if (finState.els.clearBtn) finState.els.clearBtn.addEventListener('click', resetForm);
  if (finState.els.exportOptBtns && finState.els.exportOptBtns.length) {
    finState.els.exportOptBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextFmt = btn.getAttribute('data-fin-export') === 'sheet' ? 'sheet' : 'pdf';
        finState.exportFormat = nextFmt;
        syncExportOptionsUi();
      });
    });
  }
  if (finState.els.saveSheetBtn) {
    finState.els.saveSheetBtn.addEventListener('click', () => {
      saveExpenseClaimToSheet({ saveClaim: true, silent: false });
    });
  }
  if (finState.els.pdfBtn) {
    finState.els.pdfBtn.addEventListener('click', () => {
      if (finState.mode === 'expense' && finState.exportFormat === 'sheet') {
        exportExpenseSheet('download');
      } else {
        downloadPdf('download');
      }
    });
  }
  if (finState.els.printBtn) finState.els.printBtn.addEventListener('click', triggerPrint);
  if (finState.els.shareBtn) {
    finState.els.shareBtn.addEventListener('click', () => {
      if (finState.mode === 'expense' && finState.exportFormat === 'sheet') {
        exportExpenseSheet('share');
      } else {
        downloadPdf('share');
      }
    });
  }

  window.addEventListener('g4s:open-finance-doc', (ev) => {
    const mode = ev && ev.detail ? ev.detail.mode : 'imprest';
    openFinanceMode(mode);
  });
}
