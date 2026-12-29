/**
 * Finance Module (finance.js)
 * Handles printable A4 corporate finance documents inside the Tools -> Finance hub:
 * - Imprest Requisition (#tools-finance-imprest)
 * - Expense Claim (#tools-finance-expense-claim)
 * Features: dynamic line items, auto totals, BDT amount-in-words (Crore/Lakh),
 * live A4 preview, single-page A4 Print, A4 PDF download, and localStorage drafts.
 */

const FIN_IMPREST_DRAFT_KEY = 'g4s_fin_imprest_draft_v1';
const FIN_EXPENSE_DRAFT_KEY = 'g4s_fin_expense_claim_draft_v1';
const FIN_MAX_ROWS = 30;
const FIN_EXP_DEFAULT_NAME = 'Abdullahil Kuafi';
const FIN_EXP_DEFAULT_DESIG = 'Operations Officer';

const finState = {
  initialized: false,
  mode: 'imprest', // 'imprest' | 'expense'
  pdfBusy: false,
  draft: null,
  deps: {
    getCurrentProfile: () => null,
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
      description: '',
      costCentre: opts.costCentre !== undefined ? opts.costCentre : 'MSD',
      ref: '',
      amount: ''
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

function createEmptyDraft(mode = finState.mode) {
  const today = getTodayIso();
  const isExpense = mode === 'expense';
  const monthStart = `${today.slice(0, 7)}-01`;
  return {
    branch: 'Cumilla Branch',
    refNo: '',
    docDate: today,
    periodMonth: getCurrentMonthYm(),
    billFrom: monthStart,
    billTo: today,
    name: isExpense ? FIN_EXP_DEFAULT_NAME : '',
    clock: '',
    designation: isExpense ? FIN_EXP_DEFAULT_DESIG : '',
    mobile: '',
    department: isExpense ? 'MSD' : 'Cumilla Branch',
    defaultCostCentre: 'MSD',
    paymentMode: 'Cash',
    purpose: '',
    advanceTaken: '',
    items: isExpense
      ? [createDefaultItem('expense', { itemDate: today, costCentre: 'MSD' })]
      : [createDefaultItem('imprest'), createDefaultItem('imprest')]
  };
}

function loadDraft() {
  const mode = finState.mode;
  let draft = createEmptyDraft(mode);
  try {
    const raw = localStorage.getItem(getActiveDraftKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        Object.keys(draft).forEach((k) => {
          if (k === 'items') return;
          if (typeof parsed[k] === 'string') draft[k] = parsed[k];
        });
        if (Array.isArray(parsed.items) && parsed.items.length > 0) {
          draft.items = parsed.items.slice(0, FIN_MAX_ROWS).map((it) => ({
            itemDate: cleanVal(it?.itemDate),
            description: String(it?.description ?? ''),
            costCentre: it?.costCentre !== undefined
              ? String(it.costCentre)
              : (mode === 'expense' ? (cleanVal(draft.defaultCostCentre) || 'MSD') : ''),
            ref: String(it?.ref ?? ''),
            amount: String(it?.amount ?? '')
          }));
        }
      }
    }
  } catch (_) {}
  if (!cleanVal(draft.docDate)) draft.docDate = getTodayIso();
  if (!cleanVal(draft.periodMonth)) draft.periodMonth = getCurrentMonthYm();
  if (!cleanVal(draft.branch)) draft.branch = 'Cumilla Branch';
  if (mode === 'expense') {
    draft.name = FIN_EXP_DEFAULT_NAME;
    draft.designation = FIN_EXP_DEFAULT_DESIG;
    if (!cleanVal(draft.billFrom)) draft.billFrom = `${draft.periodMonth}-01`;
    if (!cleanVal(draft.billTo)) draft.billTo = draft.docDate;
    if (!cleanVal(draft.defaultCostCentre)) draft.defaultCostCentre = 'MSD';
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

function computeTotals() {
  const d = finState.draft || createEmptyDraft();
  const total = (d.items || []).reduce((sum, it) => sum + parseAmount(it.amount), 0);
  return { total, advance: 0, net: total };
}

function syncModeChrome() {
  const e = finState.els;
  const isExpense = finState.mode === 'expense';
  if (e.formTitle) {
    e.formTitle.textContent = isExpense
      ? tr('fin.expense.formTitle', 'Expense Claim (A4)')
      : tr('fin.imprest.formTitle', 'Imprest Requisition (A4)');
  }
  if (e.formSub) {
    e.formSub.textContent = isExpense
      ? tr('fin.expense.formSub', 'Enter branch expenses with Cost Centre and export clean A4 PDF ready for seal & signature.')
      : tr('fin.imprest.formSub', 'Request branch imprest funds with itemized breakdown and export A4 PDF.');
  }

  // Toggle Imprest-only vs Expense-only form fields
  if (e.refWrap) e.refWrap.classList.toggle('hidden', isExpense);
  if (e.branchWrap) e.branchWrap.classList.toggle('hidden', !isExpense);
  if (e.periodWrap) e.periodWrap.classList.toggle('hidden', !isExpense);
  if (e.billFromWrap) e.billFromWrap.classList.toggle('hidden', !isExpense);
  if (e.billToWrap) e.billToWrap.classList.toggle('hidden', !isExpense);
  if (e.clockWrap) e.clockWrap.classList.toggle('hidden', isExpense);
  if (e.mobileWrap) e.mobileWrap.classList.toggle('hidden', isExpense);
  if (e.costCentreWrap) e.costCentreWrap.classList.toggle('hidden', !isExpense);
  if (e.paymentWrap) e.paymentWrap.classList.toggle('hidden', isExpense);
  if (e.advanceWrap) e.advanceWrap.classList.add('hidden');
  if (e.purposeWrap) e.purposeWrap.classList.toggle('hidden', isExpense);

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
    e.nameInput.readOnly = isExpense;
    e.nameInput.classList.toggle('fin-input-locked', isExpense);
  }
  if (e.desigInput) {
    e.desigInput.readOnly = isExpense;
    e.desigInput.classList.toggle('fin-input-locked', isExpense);
  }
  if (e.deptLabel) {
    e.deptLabel.textContent = isExpense
      ? tr('fin.expense.lbl.dept', 'Department')
      : tr('fin.lbl.dept', 'Department / Zone');
  }
  if (e.deptInput) {
    e.deptInput.placeholder = isExpense ? 'e.g. MSD' : 'Cumilla Branch';
  }
  if (e.purposeLabel) {
    e.purposeLabel.textContent = tr('fin.imprest.lbl.purpose', 'Purpose of Imprest');
  }
  if (e.itemsHeading) {
    e.itemsHeading.textContent = isExpense
      ? tr('fin.expense.lbl.items', 'Expense Accounts')
      : tr('fin.imprest.lbl.items', 'Requisition Items');
  }

  // Toggle A4 sheet layout between Imprest Requisition and official Expense Claim
  if (e.sheet) e.sheet.classList.toggle('is-expense-sheet', isExpense);
  if (e.imprestLayout) e.imprestLayout.classList.toggle('hidden', isExpense);
  if (e.expenseLayout) e.expenseLayout.classList.toggle('hidden', !isExpense);
}

function syncFormFromDraft() {
  const d = finState.draft;
  const e = finState.els;
  if (!d) return;
  if (e.branchInput) e.branchInput.value = d.branch || 'Cumilla Branch';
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
  if (e.costCentreInput) e.costCentreInput.value = d.defaultCostCentre || 'MSD';
  if (e.paymentMode) e.paymentMode.value = d.paymentMode || 'Cash';
  if (e.purposeInput) e.purposeInput.value = d.purpose || '';
  if (e.advanceInput) e.advanceInput.value = d.advanceTaken || '';
  renderItemsEditor();
}

function renderItemsEditor() {
  const container = finState.els.itemsList;
  if (!container || !finState.draft) return;
  const isExpense = finState.mode === 'expense';
  const items = finState.draft.items || [];
  container.replaceChildren();

  items.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = `fin-item-row${isExpense ? ' is-expense' : ''}`;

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

    if (isExpense) {
      const dateInput = document.createElement('input');
      dateInput.type = 'date';
      dateInput.className = 'cc-input fin-item-date';
      dateInput.value = item.itemDate || '';
      dateInput.setAttribute('aria-label', `Date for row ${idx + 1}`);
      dateInput.addEventListener('input', () => {
        item.itemDate = dateInput.value;
        saveDraft();
        renderSheet();
      });
      grid.appendChild(dateInput);
    }

    const descInput = document.createElement('input');
    descInput.type = 'text';
    descInput.className = 'cc-input fin-item-desc';
    if (isExpense) {
      descInput.placeholder = 'Account head (pick or type)';
      descInput.setAttribute('list', 'fin-expense-accounts-list');
    } else {
      descInput.placeholder = 'Particulars / description';
    }
    descInput.value = item.description || '';
    descInput.setAttribute('aria-label', `${isExpense ? 'Accounts' : 'Description'} for row ${idx + 1}`);
    descInput.addEventListener('input', () => {
      item.description = descInput.value;
      saveDraft();
      renderSheet();
    });
    grid.appendChild(descInput);

    if (isExpense) {
      const ccInput = document.createElement('input');
      ccInput.type = 'text';
      ccInput.className = 'cc-input fin-item-ref';
      ccInput.placeholder = 'Cost Centre';
      ccInput.value = item.costCentre || '';
      ccInput.setAttribute('aria-label', `Cost Centre for row ${idx + 1}`);
      ccInput.addEventListener('input', () => {
        item.costCentre = ccInput.value;
        saveDraft();
        renderSheet();
      });
      grid.appendChild(ccInput);
    } else {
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
    }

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
  const { total } = computeTotals();

  if (e.liveTotalVal) e.liveTotalVal.textContent = `৳ ${formatMoneyFixed2(total)}`;
  if (e.liveTotalLbl) e.liveTotalLbl.textContent = tr('fin.expense.totalClaim', 'Total Claim');

  if (e.epBranch) e.epBranch.textContent = cleanVal(d.branch) || 'Cumilla Branch';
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

  if (e.epName) e.epName.textContent = FIN_EXP_DEFAULT_NAME;
  if (e.epDept) e.epDept.textContent = cleanVal(d.department);
  if (e.epDesig) e.epDesig.textContent = FIN_EXP_DEFAULT_DESIG;

  if (e.epTbody) {
    e.epTbody.replaceChildren();
    const items = d.items || [];
    const rowsToRender = Math.max(items.length, 1);
    for (let i = 0; i < rowsToRender; i++) {
      const it = items[i];
      const trEl = document.createElement('tr');

      const tdSl = document.createElement('td');
      tdSl.className = 'fin-exp-col-sl';
      tdSl.textContent = String(i + 1);
      trEl.appendChild(tdSl);

      const tdDate = document.createElement('td');
      tdDate.className = 'fin-exp-col-date';
      tdDate.textContent = it && cleanVal(it.itemDate) ? formatDateDot(it.itemDate) : '';
      trEl.appendChild(tdDate);

      const tdAcc = document.createElement('td');
      tdAcc.className = 'fin-exp-col-accounts';
      tdAcc.textContent = it ? cleanVal(it.description) : '';
      trEl.appendChild(tdAcc);

      const tdCc = document.createElement('td');
      tdCc.className = 'fin-exp-col-cc';
      tdCc.textContent = it ? cleanVal(it.costCentre) : '';
      trEl.appendChild(tdCc);

      const tdAmt = document.createElement('td');
      tdAmt.className = 'fin-exp-col-amt';
      const hasAmt = it && cleanVal(it.amount) !== '';
      tdAmt.textContent = hasAmt ? formatMoneyFixed2(parseAmount(it.amount)) : '';
      trEl.appendChild(tdAmt);

      e.epTbody.appendChild(trEl);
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

  // Update form live total pill
  if (e.liveTotalVal) {
    e.liveTotalVal.textContent = `৳ ${formatMoney(total)}`;
  }
  if (e.liveTotalLbl) {
    e.liveTotalLbl.textContent = tr('fin.imprest.totalReq', 'Total Requisition');
  }

  // Update preview header & meta fields
  if (e.pRefNo) e.pRefNo.textContent = cleanVal(d.refNo) || '—';
  if (e.pDate) e.pDate.textContent = formatDateDisplay(d.docDate);
  if (e.pPeriod) e.pPeriod.textContent = formatMonthDisplay(d.periodMonth);
  if (e.pName) e.pName.textContent = cleanVal(d.name) || '—';
  if (e.pClock) e.pClock.textContent = cleanVal(d.clock) || '—';
  if (e.pDesig) e.pDesig.textContent = cleanVal(d.designation) || '—';
  if (e.pMobile) e.pMobile.textContent = cleanVal(d.mobile) || '—';
  if (e.pDept) e.pDept.textContent = cleanVal(d.department) || 'Cumilla Branch';
  if (e.pPayMode) e.pPayMode.textContent = cleanVal(d.paymentMode) || 'Cash';
  if (e.pPurpose) e.pPurpose.textContent = cleanVal(d.purpose) || '—';

  // Render preview table rows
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

function applyProfileToDraft() {
  const fn = finState.deps && finState.deps.getCurrentProfile;
  const prof = typeof fn === 'function' ? fn() : null;
  if (!prof) {
    showBanner('info', tr('fin.noProfile', 'Sign in first to auto-fill your profile, or type details manually.'), { autoMs: 3200 });
    return;
  }
  if (finState.mode === 'expense') {
    finState.draft.name = FIN_EXP_DEFAULT_NAME;
    finState.draft.designation = FIN_EXP_DEFAULT_DESIG;
    if (!cleanVal(finState.draft.department) && prof.department) finState.draft.department = prof.department;
  } else {
    if (prof.name) finState.draft.name = prof.name;
    if (prof.clock) finState.draft.clock = prof.clock;
    if (prof.designation) finState.draft.designation = prof.designation;
    if (prof.mobile) finState.draft.mobile = prof.mobile;
    if (prof.department) finState.draft.department = prof.department;
  }
  saveDraft();
  syncFormFromDraft();
  renderSheet();
  showBanner('success', tr('fin.profileFilled', 'Filled your profile details.'), { autoMs: 2400 });
}

function resetForm() {
  finState.draft = createEmptyDraft(finState.mode);
  saveDraft();
  syncFormFromDraft();
  renderSheet();
  showBanner('info', tr('fin.cleared', 'Form cleared. Ready for a new entry.'), { autoMs: 2200 });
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

async function downloadPdf(mode = 'download') {
  const sheet = finState.els.sheet;
  if (!sheet || finState.pdfBusy) return;

  if (typeof window.html2canvas !== 'function' || !window.jspdf || typeof window.jspdf.jsPDF !== 'function') {
    showBanner('info', tr('cc.pdfFallbackPrint', 'PDF library still loading — opening Print dialog instead.'), { autoMs: 3000 });
    triggerPrint();
    return;
  }

  finState.pdfBusy = true;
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
    if (finState.els.shareBtn) finState.els.shareBtn.disabled = false;
    if (finState.els.pdfBtn) finState.els.pdfBtn.disabled = false;
  }
}

function openFinanceMode(nextMode) {
  const mode = nextMode === 'expense' ? 'expense' : 'imprest';
  finState.mode = mode;
  loadDraft();
  showBanner('', '');
  syncModeChrome();
  syncFormFromDraft();
  renderSheet();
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
    billToWrap: $('fin-bill-to-wrap'),
    billToInput: $('fin-bill-to-input'),
    nameLabel: $('fin-name-label'),
    nameInput: $('fin-name-input'),
    clockWrap: $('fin-clock-wrap'),
    clockInput: $('fin-clock-input'),
    desigInput: $('fin-desig-input'),
    mobileWrap: $('fin-mobile-wrap'),
    mobileInput: $('fin-mobile-input'),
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
    liveTotalLbl: $('fin-live-total-lbl'),
    liveTotalVal: $('fin-live-total-val'),
    useProfileBtn: $('fin-use-profile-btn'),
    clearBtn: $('fin-clear-btn'),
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
      finState.draft[key] = input.value;
      saveDraft();
      renderSheet();
    };
    input.addEventListener('input', onUpdate);
    input.addEventListener('change', onUpdate);
  });

  if (finState.els.addRowBtn) {
    finState.els.addRowBtn.addEventListener('click', () => {
      if (!finState.draft || finState.draft.items.length >= FIN_MAX_ROWS) return;
      const prev = finState.draft.items[finState.draft.items.length - 1];
      const opts = finState.mode === 'expense'
        ? {
            itemDate: (prev && cleanVal(prev.itemDate)) || cleanVal(finState.draft.billTo) || cleanVal(finState.draft.docDate) || getTodayIso(),
            costCentre: (prev && cleanVal(prev.costCentre)) || cleanVal(finState.draft.defaultCostCentre) || 'MSD'
          }
        : {};
      finState.draft.items.push(createDefaultItem(finState.mode, opts));
      saveDraft();
      renderItemsEditor();
      renderSheet();
    });
  }

  if (finState.els.useProfileBtn) finState.els.useProfileBtn.addEventListener('click', applyProfileToDraft);
  if (finState.els.clearBtn) finState.els.clearBtn.addEventListener('click', resetForm);
  if (finState.els.shareBtn) finState.els.shareBtn.addEventListener('click', () => downloadPdf('share'));
  if (finState.els.printBtn) finState.els.printBtn.addEventListener('click', triggerPrint);
  if (finState.els.pdfBtn) finState.els.pdfBtn.addEventListener('click', () => downloadPdf('download'));

  window.addEventListener('g4s:open-finance-doc', (ev) => {
    const mode = ev && ev.detail ? ev.detail.mode : 'imprest';
    openFinanceMode(mode);
  });
}
