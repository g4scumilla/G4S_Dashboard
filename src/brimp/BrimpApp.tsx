import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { EMBEDDED_LOGO_B64 } from './embeddedAssets';
import {
  DASHBOARD_LIVE_URL,
  downloadFileSmart,
  generateLedgerA4Pdf,
  generateLedgerImageCanvas,
  generateMemoA4Pdf,
  generateMemoCanvas,
  generateOfficerA4Pdf,
  generateSummaryA4Pdf,
  generateSummaryImageCanvas,
  getDashboardQrDataUrl,
  isAbortError,
  shareFileSmart,
  shareTextSmart,
  startPdfTask,
  triggerAndroidPrint,
  type MemoRowSpec,
  type MemoSectionSpec,
} from './exportHelper';
import {
  decideBrimpRequestInFirestore,
  deleteBrimpLogFromFirestore,
  deleteBrimpNoticeFromFirestore,
  deleteBrimpRequestFromFirestore,
  deleteBrimpStaffFromFirestore,
  fetchAllRemainingBrimpLogsFromFirestore,
  fetchBrimpLogsPageFromFirestore,
  saveBrimpLogToFirestore,
  saveBrimpNoticeToFirestore,
  saveBrimpRequestToFirestore,
  saveBrimpStaffToFirestore,
  subscribeToBrimpLogsInFirestore,
  subscribeToBrimpNoticeInFirestore,
  subscribeToBrimpRequestsInFirestore,
  subscribeToBrimpStaffInFirestore,
  type BrimpExpenseBreakdownItem,
  type BrimpPaymentMode,
  type BrimpRequestDoc,
} from '../firebaseClient';
import {
  findMatchedBrimpStaff,
  formatBrimpCurrencyBn,
  formatBrimpDateBn,
  formatBrimpModeBn,
  getBanglaBalanceSummary,
  getBanglaOpeningBalanceSummary,
  toBanglaDigits,
  translateExpenseHeadToBn,
  translatePurposeToBn,
} from './brimpMatch';

export interface BrimpDevUser {
  username: string;
  displayName: string;
  email?: string;
  phone?: string;
  personnelCode?: string;
  secondaryCode?: string;
  designation?: string;
  role: string;
}

const BRIMP_PAYMENT_MODES: { value: BrimpPaymentMode; label: string; icon: string }[] = [
  { value: 'cash', label: 'Cash', icon: 'fa-money-bill-wave' },
  { value: 'bt', label: 'BT', icon: 'fa-building-columns' },
  { value: 'voucher', label: 'Voucher', icon: 'fa-receipt' },
];

const BRIMP_PURPOSES_IN = [
  'Voucher',
  'Return',
  'Advance',
  'Others',
];

const BRIMP_PURPOSES_OUT = [
  'Advance',
  'Prev. Due',
  'V. Returned',
  'Others',
];

const BRIMP_DEFAULT_EXPENSE_HEADS = [
  'Entertainment',
  'Office Repair',
  'Staff Welfare',
];

const BRIMP_MORE_EXPENSE_HEADS = [
  'Vehicle Maintenance',
  'Fuel & Lubricant',
  'Stationery & Printing',
  'Conveyance / Travel',
  'Utility & Bills',
  'Others',
];

const BRIMP_EXPENSE_HEADS = [
  'General',
  ...BRIMP_DEFAULT_EXPENSE_HEADS,
  ...BRIMP_MORE_EXPENSE_HEADS,
];

const formatBrimpModeLabel = (mode?: string): string => {
  if (mode === 'cash') return 'Cash';
  if (mode === 'bt') return 'BT';
  if (mode === 'voucher') return 'Voucher';
  return '';
};

const normalizeBrimpMode = (raw: unknown): BrimpPaymentMode | undefined => {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'cash' || s === 'bt' || s === 'voucher') return s;
  return undefined;
};

const normalizeBrimpBreakdown = (
  raw: unknown
): BrimpExpenseBreakdownItem[] | undefined => {
  if (!Array.isArray(raw)) return undefined;
  const items: BrimpExpenseBreakdownItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const head = String(obj.head || '').trim().slice(0, 80);
    const amount = Number(obj.amount);
    if (!head || !Number.isFinite(amount) || amount <= 0 || amount > 1000000000) continue;
    items.push({ head, amount: Math.round(amount * 100) / 100 });
    if (items.length >= 20) break;
  }
  return items.length > 0 ? items : undefined;
};

const resolveHeadAmountsSubmission = (
  generalRaw: string,
  headAmounts: Record<string, string>,
  extraHeads: string[]
): {
  total: number;
  expenseHead?: string;
  expenseBreakdown?: BrimpExpenseBreakdownItem[];
} => {
  const genNum = Number(generalRaw);
  if (Number.isFinite(genNum) && genNum > 0) {
    return {
      total: Math.round(genNum * 100) / 100,
      expenseHead: 'General',
    };
  }
  const orderedHeads = [...BRIMP_DEFAULT_EXPENSE_HEADS, ...extraHeads];
  const seen = new Set<string>();
  const breakdown: BrimpExpenseBreakdownItem[] = [];
  let sum = 0;
  for (const head of orderedHeads) {
    const cleanHead = String(head || '').trim().slice(0, 80);
    if (!cleanHead || seen.has(cleanHead.toLowerCase())) continue;
    seen.add(cleanHead.toLowerCase());
    const val = Number(headAmounts[cleanHead]);
    if (Number.isFinite(val) && val > 0 && val <= 1000000000) {
      const rounded = Math.round(val * 100) / 100;
      breakdown.push({ head: cleanHead, amount: rounded });
      sum += rounded;
    }
  }
  if (breakdown.length === 0) return { total: 0 };
  const summary = breakdown.map((b) => b.head).join(', ').slice(0, 200);
  return {
    total: Math.round(sum * 100) / 100,
    expenseHead: summary,
    expenseBreakdown: breakdown.slice(0, 20),
  };
};

const formatBreakdownSummary = (
  items?: BrimpExpenseBreakdownItem[]
): string => {
  if (!items || items.length === 0) return '';
  return items
    .map(
      (b) =>
        `${b.head}: ৳${Number(b.amount || 0).toLocaleString('en-BD', {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        })}`
    )
    .join(', ');
};

const formatLedgerCellCol3 = (
  r: {
    staffName: string;
    cat: string;
    mode?: BrimpPaymentMode;
  },
  isMaster: boolean,
  staffDesig?: string
): string => {
  if (isMaster) {
    return staffDesig ? `${r.staffName}\n${staffDesig}` : r.staffName || '-';
  }
  const modeLabel = formatBrimpModeLabel(r.mode);
  return modeLabel ? `${r.cat || '-'}\nMode: ${modeLabel}` : r.cat || '-';
};

const formatLedgerCellCol4 = (
  r: {
    cat: string;
    mode?: BrimpPaymentMode;
    expenseHead?: string;
    expenseBreakdown?: BrimpExpenseBreakdownItem[];
    note: string;
  },
  isMaster: boolean
): string => {
  const modeLabel = formatBrimpModeLabel(r.mode);
  const breakdownLine = formatBreakdownSummary(r.expenseBreakdown);
  const headText = breakdownLine
    ? `Heads: ${breakdownLine}`
    : r.expenseHead
    ? `Head: ${r.expenseHead}`
    : '';
  const noteText = r.note ? (isMaster ? `Ref: ${r.note}` : r.note) : '';
  if (isMaster) {
    const purposeLine = `${r.cat || '-'}${modeLabel ? ` · ${modeLabel}` : ''}`;
    return [purposeLine, headText, noteText].filter(Boolean).join('\n') || '-';
  }
  return [headText, noteText].filter(Boolean).join('\n') || '-';
};

const BN_MONTH_MAP: Record<string, string> = {
  jan: 'জানুয়ারি',
  feb: 'ফেব্রুয়ারি',
  mar: 'মার্চ',
  apr: 'এপ্রিল',
  may: 'মে',
  jun: 'জুন',
  jul: 'জুলাই',
  aug: 'আগস্ট',
  sep: 'সেপ্টেম্বর',
  oct: 'অক্টোবর',
  nov: 'নভেম্বর',
  dec: 'ডিসেম্বর',
};

const translateMonthLabelToBn = (label?: string): string => {
  const clean = String(label || '').trim();
  if (!clean) return '-';
  const parts = clean.split(/\s+/);
  if (parts.length === 2) {
    const mBn = BN_MONTH_MAP[parts[0].toLowerCase()] || parts[0];
    return `${mBn} ${toBanglaDigits(parts[1])}`;
  }
  return toBanglaDigits(clean);
};

const formatBreakdownSummaryBn = (
  items?: BrimpExpenseBreakdownItem[]
): string => {
  if (!items || items.length === 0) return '';
  return items
    .map(
      (b) => `${translateExpenseHeadToBn(b.head)}: ${formatBrimpCurrencyBn(b.amount)}`
    )
    .join(', ');
};

const formatLedgerCellCol3Bn = (r: {
  cat: string;
  mode?: BrimpPaymentMode;
}): string => {
  const purposeBn = translatePurposeToBn(r.cat);
  const modeBn = formatBrimpModeBn(r.mode);
  return modeBn ? `${purposeBn}\nমাধ্যম: ${modeBn}` : purposeBn;
};

const formatLedgerCellCol4Bn = (r: {
  expenseHead?: string;
  expenseBreakdown?: BrimpExpenseBreakdownItem[];
  note: string;
}): string => {
  const breakdownBn = formatBreakdownSummaryBn(r.expenseBreakdown);
  const singleHeadBn = translateExpenseHeadToBn(r.expenseHead);
  const headText = breakdownBn
    ? `খাত: ${breakdownBn}`
    : singleHeadBn
    ? `খাত: ${singleHeadBn}`
    : '';
  const noteText = r.note ? `মন্তব্য: ${r.note}` : '';
  return [headText, noteText].filter(Boolean).join('\n') || '-';
};

const cleanImportId = (raw: string, prefix: string, idx: number) => {
  const s = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 128);
  return s && /^[a-zA-Z0-9_-]+$/.test(s) ? s : `${prefix}_${Date.now()}_${idx}`;
};

const parseImportDate = (rawDate: unknown, tsMs: number) => {
  const s = String(rawDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(tsMs);
  if (!Number.isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  }
  return new Date().toISOString().slice(0, 10);
};

const parseImportTs = (rawTs: unknown, rawDate: unknown) => {
  const n = Math.round(Number(rawTs));
  if (Number.isFinite(n)) {
    const ms = n > 0 && n < 10000000000 ? n * 1000 : n;
    if (ms >= 1700000000000 && ms <= 4102444800000) return ms;
  }
  const s = String(rawDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const parsed = Date.parse(`${s}T12:00:00Z`);
    if (Number.isFinite(parsed) && parsed >= 1700000000000 && parsed <= 4102444800000) {
      return parsed;
    }
  }
  return Date.now();
};

interface ParsedBrimpImport {
  staff: Record<string, StaffMember>;
  logs: Record<string, Omit<TransactionLog, 'key'>>;
  notice: NoticeData | null;
  sourceLabel: string;
}

function extractBrimpBackupFromJson(root: unknown): ParsedBrimpImport | null {
  if (!root || typeof root !== 'object') return null;
  const obj = root as Record<string, unknown>;

  let rawStaff: Record<string, unknown> = {};
  let rawLogs: Record<string, unknown> = {};
  let rawNotice: unknown = null;
  let sourceLabel = 'Direct Backup JSON';

  const pickNode = (node: Record<string, unknown>) => {
    if (node.staff && typeof node.staff === 'object') {
      rawStaff = { ...rawStaff, ...(node.staff as Record<string, unknown>) };
    }
    if (node.brimp_staff && typeof node.brimp_staff === 'object') {
      rawStaff = { ...rawStaff, ...(node.brimp_staff as Record<string, unknown>) };
    }
    if (node.logs && typeof node.logs === 'object') {
      rawLogs = { ...rawLogs, ...(node.logs as Record<string, unknown>) };
    }
    if (node.brimp_logs && typeof node.brimp_logs === 'object') {
      rawLogs = { ...rawLogs, ...(node.brimp_logs as Record<string, unknown>) };
    }
    if (node.notice && typeof node.notice === 'object') {
      rawNotice = node.notice;
    } else if (
      node.brimp_settings &&
      typeof node.brimp_settings === 'object' &&
      (node.brimp_settings as Record<string, unknown>).notice
    ) {
      rawNotice = (node.brimp_settings as Record<string, unknown>).notice;
    }
  };

  if (obj.users && typeof obj.users === 'object' && !obj.staff && !obj.logs) {
    sourceLabel = 'Firebase Realtime Database Root Export (users/*)';
    Object.values(obj.users as Record<string, unknown>).forEach((u) => {
      if (u && typeof u === 'object') pickNode(u as Record<string, unknown>);
    });
  } else if (obj.data && typeof obj.data === 'object' && !obj.staff && !obj.logs) {
    sourceLabel = 'Wrapped Data Backup JSON';
    pickNode(obj.data as Record<string, unknown>);
  } else {
    pickNode(obj);
    if (obj.format === 'brimp_vault_backup') sourceLabel = 'BRIMP Vault Backup';
    else if (obj.brimp_staff || obj.brimp_logs) sourceLabel = 'Firestore Export JSON';
  }

  const staffIdMap = new Map<string, string>();
  const staff: Record<string, StaffMember> = {};
  let sIdx = 0;
  for (const [origKey, val] of Object.entries(rawStaff)) {
    if (!val || typeof val !== 'object') continue;
    const s = val as Record<string, unknown>;
    const cleanId = cleanImportId(origKey, 'staff', ++sIdx);
    staffIdMap.set(origKey, cleanId);
    const balRaw = Number(s.balance);
    staff[cleanId] = {
      name: String(s.name || 'Unnamed Staff').trim().slice(0, 120) || 'Unnamed Staff',
      desig: String(s.desig || s.designation || '').trim().slice(0, 100),
      phone: String(s.phone || s.mobile || '').trim().slice(0, 50),
      clockUsername: String(s.clockUsername || s.clock || s.clockNo || s.username || '')
        .trim()
        .slice(0, 80),
      balance: Number.isFinite(balRaw)
        ? Math.min(1000000000, Math.max(-1000000000, balRaw))
        : 0,
    };
  }

  const logs: Record<string, Omit<TransactionLog, 'key'>> = {};
  let lIdx = 0;
  for (const [origKey, val] of Object.entries(rawLogs)) {
    if (!val || typeof val !== 'object') continue;
    const l = val as Record<string, unknown>;
    const cleanId = cleanImportId(origKey, 'txn', ++lIdx);
    const origStaffId = String(l.staffId || '').trim();
    const mappedStaffId = staffIdMap.get(origStaffId) || cleanImportId(origStaffId, 'staff', lIdx);
    const ts = parseImportTs(l.ts, l.date);
    const typeRaw = String(l.type || '').trim().toLowerCase();
    const type: 'income' | 'expense' =
      typeRaw === 'income' || typeRaw === 'in' || typeRaw === 'credit' || typeRaw === 'deposit'
        ? 'income'
        : 'expense';
    const amtRaw = Number(l.amount);
    const parsedMode = normalizeBrimpMode(l.mode);
    const parsedHead = String(l.expenseHead || '').trim().slice(0, 200);
    const parsedBreakdown = normalizeBrimpBreakdown(l.expenseBreakdown);
    logs[cleanId] = {
      staffId: mappedStaffId,
      staffName:
        String(l.staffName || staff[mappedStaffId]?.name || 'Unknown').trim().slice(0, 120) ||
        'Unknown',
      amount: Number.isFinite(amtRaw) ? Math.min(1000000000, Math.max(0, amtRaw)) : 0,
      type,
      date: parseImportDate(l.date, ts),
      cat: String(l.cat || l.category || '').trim().slice(0, 120),
      ...(parsedMode ? { mode: parsedMode } : {}),
      ...(parsedHead ? { expenseHead: parsedHead } : {}),
      ...(parsedBreakdown ? { expenseBreakdown: parsedBreakdown } : {}),
      note: String(l.note || '').trim().slice(0, 600),
      ts,
    };
  }

  let notice: NoticeData | null = null;
  if (rawNotice && typeof rawNotice === 'object') {
    const n = rawNotice as Record<string, unknown>;
    const text = String(n.text || '').trim().slice(0, 600);
    if (text) {
      notice = { text, urgent: Boolean(n.urgent) };
    }
  }

  if (Object.keys(staff).length === 0 && Object.keys(logs).length === 0 && !notice) {
    return null;
  }

  return { staff, logs, notice, sourceLabel };
}

// ==================== TYPES ====================
export interface StaffMember {
  name: string;
  desig: string;
  phone: string;
  clockUsername?: string;
  balance: number;
}

export interface TransactionLog {
  key: string;
  staffId: string;
  staffName: string;
  amount: number;
  type: 'income' | 'expense';
  date: string;
  cat: string;
  mode?: BrimpPaymentMode;
  expenseHead?: string;
  expenseBreakdown?: BrimpExpenseBreakdownItem[];
  note: string;
  ts: number;
  sb?: number;
  cb?: number;
}

export interface NoticeData {
  text: string;
  urgent: boolean;
}

export interface OfflineMutation {
  id: string;
  kind:
    | 'set_staff'
    | 'remove_staff'
    | 'set_log'
    | 'remove_log'
    | 'set_notice'
    | 'remove_notice';
  targetId: string;
  payload?: unknown;
  ts: number;
}


export type BrimpPageId =
  | 'dashboard-page'
  | 'entry-page'
  | 'users-page'
  | 'settings-page'
  | 'summary-page'
  | 'notice-mgmt-page'
  | 'trxid-lookup-page'
  | 'staff-mgmt-page'
  | 'history-page'
  | 'reports-page';

type PageId = BrimpPageId;

// ==================== LOCAL STORAGE KEYS ====================
const LS_STAFF = 'g4s_imprest_staff_v1';
const LS_LOGS = 'g4s_imprest_logs_v1';
const LS_NOTICE = 'g4s_imprest_notice_v1';
const LS_QUEUE = 'g4s_imprest_offline_queue_v1';
const LS_REQUESTS = 'g4s_imprest_requests_v1';

// ==================== HELPERS ====================
const getDhakaDateObj = () =>
  new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Dhaka' }));

const getDhakaDate = () => {
  const d = getDhakaDateObj();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
};

const getDhakaFirstOfMonth = () => {
  const d = getDhakaDateObj();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};

const getDhakaMonthKey = () => {
  const d = getDhakaDateObj();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const getDhakaLast30Start = () => {
  const d = getDhakaDateObj();
  d.setDate(d.getDate() - 29);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
};

const getDhakaLastMonthRange = () => {
  const d = getDhakaDateObj();
  const firstPrev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  const lastPrev = new Date(d.getFullYear(), d.getMonth(), 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    start: `${firstPrev.getFullYear()}-${pad(firstPrev.getMonth() + 1)}-01`,
    end: `${lastPrev.getFullYear()}-${pad(lastPrev.getMonth() + 1)}-${pad(
      lastPrev.getDate()
    )}`,
  };
};

const getTxnId = (key?: string) => {
  if (!key) return 'G4S000000';
  const clean = key.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return `G4S${clean.slice(-6).padStart(6, '0')}`;
};

const fmt = (num?: number, currFormat: 'bdt' | 'usd' = 'bdt') => {
  const n = num || 0;
  const val = Math.abs(n).toLocaleString('en-BD', { minimumFractionDigits: 2 });
  if (currFormat === 'usd') return n < 0 ? `($${val})` : `$${val}`;
  return n < 0 ? `(BDT ${val})` : `BDT ${val}`;
};

const loadJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

const saveJson = (key: string, val: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (e) {
    console.warn('LocalStorage write failed', e);
  }
};

export default function App({
  devUser = null,
  initialPage = 'dashboard-page',
  onPageChange,
  getApiUrl,
}: {
  devUser?: BrimpDevUser | null;
  initialPage?: BrimpPageId;
  onPageChange?: (page: BrimpPageId) => void;
  getApiUrl?: () => string;
}) {
  // Follow the main portal's active theme automatically
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light'
  );

  useEffect(() => {
    const applyTheme = () => {
      setResolvedTheme(
        document.documentElement.classList.contains('dark') ? 'dark' : 'light'
      );
    };

    applyTheme();
    const obs = new MutationObserver(applyTheme);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  // Portal Session (Developer = full vault, Officer/Admin = read-only personal balance)
  const isDeveloper = Boolean(devUser && devUser.role === 'developer');
  const isOfficerView = Boolean(devUser && devUser.role !== 'developer');
  const canReadVault = isDeveloper || isOfficerView;
  const isLoggedIn = isDeveloper;
  const [officerSearch, setOfficerSearch] = useState('');
  const [officerPeriod, setOfficerPeriod] = useState<'current' | 'last'>('current');
  const [officerTxnVisibleLimit, setOfficerTxnVisibleLimit] = useState(3);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [firebaseConnected, setFirebaseConnected] = useState<boolean>(true);
  const [syncPolling, setSyncPolling] = useState<boolean>(false);

  // Offline Queue (normalized to Firestore mutation format)
  const [pendingQueue, setPendingQueue] = useState<OfflineMutation[]>(() => {
    const raw = loadJson<OfflineMutation[]>(LS_QUEUE, []);
    return Array.isArray(raw)
      ? raw.filter((item) => item && typeof item.targetId === 'string' && item.kind)
      : [];
  });
  const isFlushingRef = useRef(false);

  // App Navigation & UI State
  const [activePage, setActivePage] = useState<PageId>(() =>
    initialPage === 'summary-page' ? 'users-page' : initialPage || 'dashboard-page'
  );
  const [recentLogsOpen, setRecentLogsOpen] = useState(true);
  const [recentLogsLimit, setRecentLogsLimit] = useState<1 | 5 | 10>(1);

  // Vault Data (Offline-first initialized from LocalStorage)
  const [staffData, setStaffData] = useState<Record<string, StaffMember>>(() =>
    loadJson<Record<string, StaffMember>>(LS_STAFF, {})
  );
  const [logsMap, setLogsMap] = useState<Record<string, Omit<TransactionLog, 'key'>>>(() =>
    loadJson<Record<string, Omit<TransactionLog, 'key'>>>(LS_LOGS, {})
  );
  const [notice, setNotice] = useState<NoticeData | null>(() =>
    loadJson<NoticeData | null>(LS_NOTICE, {
      text: 'Welcome to G4S Imprest | Cumilla Branch Vault. System is live and securely synced.',
      urgent: false,
    })
  );

  // New Entry Form State
  const [staffSearchQuery, setStaffSearchQuery] = useState('');
  const [showStaffBrowse, setShowStaffBrowse] = useState(false);
  const [selectedStaff, setSelectedStaff] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [entryAmt, setEntryAmt] = useState('');
  const [entryMode, setEntryMode] = useState<BrimpPaymentMode>('cash');
  const [entryCat, setEntryCat] = useState('Advance');
  const [entryCustomPurpose, setEntryCustomPurpose] = useState('');
  const [entryHeadAmounts, setEntryHeadAmounts] = useState<Record<string, string>>({});
  const [entryExtraHeads, setEntryExtraHeads] = useState<string[]>([]);
  const [entryShowAddHead, setEntryShowAddHead] = useState(false);
  const [entryCustomHeadName, setEntryCustomHeadName] = useState('');
  const [entryDate, setEntryDate] = useState(() => getDhakaDate());
  const [entryNote, setEntryNote] = useState('');
  const [entryType, setEntryType] = useState<'income' | 'expense'>('expense');
  const [postingTxn, setPostingTxn] = useState(false);

  // Directory & History Filters
  const [usersSearchQuery, setUsersSearchQuery] = useState('');
  const [usersBalanceFilter, setUsersBalanceFilter] = useState<'all' | 'pos' | 'neg' | 'zero'>('all');
  const [staffMgmtSearch, setStaffMgmtSearch] = useState('');

  // Staff Management Form State
  const [showAddStaffForm, setShowAddStaffForm] = useState(false);
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffDes, setNewStaffDes] = useState('');
  const [newStaffPhone, setNewStaffPhone] = useState('');
  const [newStaffClockUsername, setNewStaffClockUsername] = useState('');
  const [newStaffLookupLoading, setNewStaffLookupLoading] = useState(false);
  const [newStaffLookupNote, setNewStaffLookupNote] = useState<{
    type: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);

  // Edit Staff Modal State
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [editStaffName, setEditStaffName] = useState('');
  const [editStaffDes, setEditStaffDes] = useState('');
  const [editStaffPhone, setEditStaffPhone] = useState('');
  const [editStaffClockUsername, setEditStaffClockUsername] = useState('');
  const [editStaffLookupLoading, setEditStaffLookupLoading] = useState(false);
  const [editStaffLookupNote, setEditStaffLookupNote] = useState<{
    type: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);

  // Officer/Admin Transaction Proposal & Developer Approval State
  const [requestsList, setRequestsList] = useState<BrimpRequestDoc[]>(() =>
    loadJson<BrimpRequestDoc[]>(LS_REQUESTS, [])
  );
  const [showProposalForm, setShowProposalForm] = useState(false);
  const [proposalAmt, setProposalAmt] = useState('');
  const [proposalMode, setProposalMode] = useState<BrimpPaymentMode>('cash');
  const [proposalCat, setProposalCat] = useState('Advance');
  const [proposalCustomPurpose, setProposalCustomPurpose] = useState('');
  const [proposalHeadAmounts, setProposalHeadAmounts] = useState<Record<string, string>>({});
  const [proposalExtraHeads, setProposalExtraHeads] = useState<string[]>([]);
  const [proposalShowAddHead, setProposalShowAddHead] = useState(false);
  const [proposalCustomHeadName, setProposalCustomHeadName] = useState('');
  const [proposalDate, setProposalDate] = useState(() => getDhakaDate());
  const [proposalNote, setProposalNote] = useState('');
  const [proposalType, setProposalType] = useState<'income' | 'expense'>('expense');
  const [submittingProposal, setSubmittingProposal] = useState(false);
  const [processingRequestId, setProcessingRequestId] = useState<string | null>(null);
  const [approveExpenseHeadByReq, setApproveExpenseHeadByReq] = useState<Record<string, string>>({});
  const [showReviewedRequests, setShowReviewedRequests] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<BrimpRequestDoc | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Notice Management State
  const [noticeTextInput, setNoticeTextInput] = useState(notice?.text || '');
  const [noticeUrgentInput, setNoticeUrgentInput] = useState(notice?.urgent || false);

  // TRXID Lookup State
  const [lookupTrxId, setLookupTrxId] = useState('');

  // History Filters & Pagination (5 recent initially + 5 per Load More)
  const [histStart, setHistStart] = useState(() => getDhakaFirstOfMonth());
  const [histEnd, setHistEnd] = useState(() => getDhakaDate());
  const [histSearch, setHistSearch] = useState('');
  const [histStaffId, setHistStaffId] = useState('');
  const [histTypeFilter, setHistTypeFilter] = useState<'all' | 'income' | 'expense'>('all');
  const [histVisibleLimit, setHistVisibleLimit] = useState(5);
  const [hasMoreServerLogs, setHasMoreServerLogs] = useState(true);
  const [loadingMoreLogs, setLoadingMoreLogs] = useState(false);
  const [allServerLogsLoaded, setAllServerLogsLoaded] = useState(false);
  const liveTopLogIdsRef = useRef<Set<string>>(new Set());
  const serverCursorTsRef = useRef<number | null>(null);
  const staffDataRef = useRef(staffData);
  staffDataRef.current = staffData;
  const logsMapRef = useRef(logsMap);
  logsMapRef.current = logsMap;
  const ensureRemainingLogsLoadedRef = useRef<
    () => Promise<Record<string, Omit<TransactionLog, 'key'>>>
  >(async () => logsMapRef.current);

  // Reports Filters & Generated State
  const [reportStart, setReportStart] = useState(() => getDhakaFirstOfMonth());
  const [reportEnd, setReportEnd] = useState(() => getDhakaDate());
  const [reportStaffId, setReportStaffId] = useState('');
  const [reportGenerated, setReportGenerated] = useState(false);
  const [reportExportFormat, setReportExportFormat] = useState<'img' | 'pdf' | 'csv'>('img');
  const [reportExportAction, setReportExportAction] = useState<'share' | 'print' | 'download'>(
    'share'
  );
  const [summaryExportFormat, setSummaryExportFormat] = useState<'img' | 'pdf' | 'csv'>('img');
  const [summaryExportAction, setSummaryExportAction] = useState<'share' | 'print' | 'download'>(
    'share'
  );

  // Memo & Export States (Single clean preview - never duplicated)
  const [memoModalOpen, setMemoModalOpen] = useState(false);
  const [memoExportFormat, setMemoExportFormat] = useState<'img' | 'pdf'>('img');
  const [memoExportAction, setMemoExportAction] = useState<'share' | 'print' | 'download'>(
    'share'
  );
  const [dashboardQrUrl, setDashboardQrUrl] = useState<string>('');
  const [currentMemoData, setCurrentMemoData] = useState<
    | ({ isStaff: true; id: string; name: string })
    | ({ isStaff?: false } & TransactionLog)
    | null
  >(null);
  const [exportingMemo, setExportingMemo] = useState(false);
  const [exportingSummary, setExportingSummary] = useState(false);
  const [exportingReport, setExportingReport] = useState(false);
  const [exportingOfficerPdf, setExportingOfficerPdf] = useState(false);

  useEffect(() => {
    let active = true;
    getDashboardQrDataUrl()
      .then((url) => {
        if (active && url) setDashboardQrUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (memoModalOpen) {
      setMemoExportFormat('img');
      setMemoExportAction('share');
    }
  }, [memoModalOpen]);

  useEffect(() => {
    if (activePage === 'reports-page') {
      setReportExportFormat('img');
      setReportExportAction('share');
    } else if (activePage === 'users-page' || activePage === 'summary-page') {
      setSummaryExportFormat('img');
      setSummaryExportAction('share');
    }
  }, [activePage]);

  // JSON Export / Old-App Import State
  const importFileRef = useRef<HTMLInputElement | null>(null);
  const [importPreview, setImportPreview] = useState<ParsedBrimpImport | null>(null);
  const [importRecalcBalances, setImportRecalcBalances] = useState(false);
  const [importRunning, setImportRunning] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(
    null
  );

  // Toast & Confirm Dialog State
  const [toastMsg, setToastMsg] = useState<{
    text: string;
    type: 'success' | 'error' | 'info';
  } | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    message: string;
    onConfirm: () => void;
  } | null>(null);

  const handleExportVaultJson = async (mode: 'save' | 'share' = 'save') => {
    try {
      const fullLogs = await ensureRemainingLogsLoadedRef.current();
      const payload = {
        format: 'brimp_vault_backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        staff: staffData,
        logs: fullLogs,
        notice,
      };
      const filename = `brimp-vault-backup-${getDhakaDate()}.json`;
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      if (mode === 'share') {
        const res = await shareFileSmart({
          blob,
          filename,
          mimeType: 'application/json',
          title: 'G4S BRIMP Vault Backup',
          text: `G4S BRIMP JSON Backup (${getDhakaDate()})`,
        });
        if (res === 'saved') {
          showToast(`Saved ${filename}`, 'success');
        }
      } else {
        await downloadFileSmart({
          blob,
          filename,
          mimeType: 'application/json',
        });
        showToast(`Saved ${filename}`, 'success');
      }
    } catch (err) {
      console.error('BRIMP export error:', err);
      showToast('Failed to export JSON backup.', 'error');
    }
  };

  const handleImportFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsedJson = JSON.parse(text);
      const extracted = extractBrimpBackupFromJson(parsedJson);
      if (!extracted) {
        showToast(
          'No BRIMP staff, logs, or notice records found in that JSON file.',
          'error'
        );
        return;
      }
      setImportRecalcBalances(false);
      setImportPreview(extracted);
    } catch (err) {
      console.error('BRIMP import parse error:', err);
      showToast('Invalid JSON file. Please export valid JSON from your old app.', 'error');
    }
  };

  const handleConfirmImport = async () => {
    if (!isLoggedIn || !importPreview || importRunning) return;
    setImportRunning(true);

    const mergedStaff: Record<string, StaffMember> = {
      ...staffData,
      ...importPreview.staff,
    };
    const mergedLogs: Record<string, Omit<TransactionLog, 'key'>> = {
      ...logsMap,
      ...importPreview.logs,
    };

    if (importRecalcBalances) {
      const totals: Record<string, number> = {};
      Object.values(mergedLogs).forEach((l) => {
        const amt = Number(l.amount || 0);
        totals[l.staffId] = (totals[l.staffId] || 0) + (l.type === 'income' ? amt : -amt);
      });
      Object.keys(importPreview.staff).forEach((sid) => {
        if (mergedStaff[sid]) {
          mergedStaff[sid] = {
            ...mergedStaff[sid],
            balance: Number((totals[sid] || 0).toFixed(2)),
          };
        }
      });
    }

    const staffEntries = Object.keys(importPreview.staff).map((sid) => [
      sid,
      mergedStaff[sid],
    ]) as [string, StaffMember][];
    const logEntries = Object.entries(importPreview.logs);
    const total =
      staffEntries.length + logEntries.length + (importPreview.notice ? 1 : 0);
    setImportProgress({ done: 0, total });

    setStaffData(mergedStaff);
    saveJson(LS_STAFF, mergedStaff);
    setLogsMap(mergedLogs);
    saveJson(LS_LOGS, mergedLogs);
    if (importPreview.notice) {
      setNotice(importPreview.notice);
      setNoticeTextInput(importPreview.notice.text);
      setNoticeUrgentInput(importPreview.notice.urgent);
      saveJson(LS_NOTICE, importPreview.notice);
    }

    let done = 0;
    let failed = 0;
    const queued: OfflineMutation[] = [];

    const runChunk = async (tasks: (() => Promise<void>)[]) => {
      const CHUNK = 8;
      for (let i = 0; i < tasks.length; i += CHUNK) {
        await Promise.all(tasks.slice(i, i + CHUNK).map((fn) => fn()));
        setImportProgress({ done, total });
      }
    };

    const staffTasks = staffEntries.map(([sid, s]) => async () => {
      try {
        if (isOnline) {
          await saveBrimpStaffToFirestore(sid, s);
        } else {
          throw new Error('offline');
        }
      } catch {
        failed += 1;
        queued.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          kind: 'set_staff',
          targetId: sid,
          payload: s,
          ts: Date.now(),
        });
      } finally {
        done += 1;
      }
    });

    const logTasks = logEntries.map(([lid, l]) => async () => {
      try {
        if (isOnline) {
          await saveBrimpLogToFirestore(lid, l);
        } else {
          throw new Error('offline');
        }
      } catch {
        failed += 1;
        queued.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          kind: 'set_log',
          targetId: lid,
          payload: l,
          ts: Date.now(),
        });
      } finally {
        done += 1;
      }
    });

    await runChunk(staffTasks);
    await runChunk(logTasks);

    if (importPreview.notice) {
      try {
        if (isOnline) {
          await saveBrimpNoticeToFirestore(importPreview.notice);
        } else {
          throw new Error('offline');
        }
      } catch {
        failed += 1;
        queued.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          kind: 'set_notice',
          targetId: 'notice',
          payload: importPreview.notice,
          ts: Date.now(),
        });
      } finally {
        done += 1;
        setImportProgress({ done, total });
      }
    }

    if (queued.length > 0) {
      setPendingQueue((prev) => {
        const next = [...prev, ...queued];
        saveJson(LS_QUEUE, next);
        return next;
      });
    } else {
      setFirebaseConnected(true);
    }

    setImportRunning(false);
    setImportProgress(null);
    setImportPreview(null);

    if (failed === 0) {
      showToast(
        `Imported ${staffEntries.length} staff & ${logEntries.length} logs to Firestore!`,
        'success'
      );
    } else {
      showToast(
        `Imported locally (${failed} queued to sync when online).`,
        'info'
      );
    }
  };

  const showToast = useCallback(
    (text: string, type: 'success' | 'error' | 'info' = 'info') => {
      setToastMsg({ text, type });
      setTimeout(() => {
        setToastMsg((prev) => (prev?.text === text ? null : prev));
      }, 3500);
    },
    []
  );

  // Online / Offline Listeners + Polling Dot Animation
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      showToast('Internet connection restored. Syncing with server...', 'success');
    };
    const onOffline = () => {
      setIsOnline(false);
      showToast(
        'Offline Mode active. Changes are saved locally and will sync when online.',
        'info'
      );
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const interval = setInterval(() => {
      setSyncPolling(true);
      setTimeout(() => setSyncPolling(false), 500);
    }, 4500);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      clearInterval(interval);
    };
  }, [showToast]);

  const executeMutation = useCallback(async (item: OfflineMutation) => {
    if (item.kind === 'set_staff') {
      await saveBrimpStaffToFirestore(item.targetId, item.payload as StaffMember);
    } else if (item.kind === 'remove_staff') {
      await deleteBrimpStaffFromFirestore(item.targetId);
    } else if (item.kind === 'set_log') {
      await saveBrimpLogToFirestore(item.targetId, item.payload as Omit<TransactionLog, 'key'>);
    } else if (item.kind === 'remove_log') {
      await deleteBrimpLogFromFirestore(item.targetId);
    } else if (item.kind === 'set_notice') {
      await saveBrimpNoticeToFirestore(item.payload as NoticeData);
    } else if (item.kind === 'remove_notice') {
      await deleteBrimpNoticeFromFirestore();
    }
  }, []);

  // Enqueue or Execute Firestore Mutation
  const mutateVault = useCallback(
    async (mutation: Omit<OfflineMutation, 'id' | 'ts'>): Promise<boolean> => {
      const item: OfflineMutation = {
        ...mutation,
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ts: Date.now(),
      };

      if (isLoggedIn && isOnline) {
        try {
          await executeMutation(item);
          setFirebaseConnected(true);
          return true;
        } catch (err) {
          console.warn('Direct Firestore write failed, queueing offline:', err);
          setFirebaseConnected(false);
        }
      }

      setPendingQueue((prev) => {
        const next = [...prev, item];
        saveJson(LS_QUEUE, next);
        return next;
      });
      return false;
    },
    [isLoggedIn, isOnline, executeMutation]
  );

  // Flush Pending Offline Queue when Online & Logged In as Developer
  useEffect(() => {
    if (!isLoggedIn || !isOnline || pendingQueue.length === 0 || isFlushingRef.current) {
      return;
    }

    const flushQueue = async () => {
      isFlushingRef.current = true;
      const snapshot = [...pendingQueue];
      const succeededIds = new Set<string>();
      let failedCount = 0;

      for (const item of snapshot) {
        try {
          await executeMutation(item);
          succeededIds.add(item.id);
        } catch {
          failedCount += 1;
        }
      }

      if (succeededIds.size > 0) {
        setPendingQueue((prev) => {
          const next = prev.filter((item) => !succeededIds.has(item.id));
          saveJson(LS_QUEUE, next);
          return next;
        });
      }
      isFlushingRef.current = false;

      if (failedCount === 0 && succeededIds.size > 0) {
        setFirebaseConnected(true);
        showToast('All offline transactions synced to server!', 'success');
      }
    };

    flushQueue();
  }, [isLoggedIn, isOnline, pendingQueue, executeMutation, showToast]);

  const getOldestLoadedLogTs = useCallback(
    (sourceLogs: Record<string, Omit<TransactionLog, 'key'>> = logsMapRef.current): number | null => {
      let minTs: number | null = serverCursorTsRef.current;
      Object.values(sourceLogs).forEach((item) => {
        const tsVal = Number(item?.ts);
        if (Number.isFinite(tsVal) && tsVal > 0 && (minTs === null || tsVal < minTs)) {
          minTs = tsVal;
        }
      });
      return minTs;
    },
    []
  );

  const loadMoreLogsFromServer = useCallback(
    async (pageSize = 5): Promise<number> => {
      if (!canReadVault || loadingMoreLogs || !hasMoreServerLogs) return 0;
      if (!isOnline) {
        showToast('Connect to the internet to load older transactions.', 'info');
        return 0;
      }
      setLoadingMoreLogs(true);
      try {
        const beforeTs = getOldestLoadedLogTs();
        const res = await fetchBrimpLogsPageFromFirestore({ beforeTs, pageSize });
        setFirebaseConnected(true);
        if (res.count > 0) {
          setLogsMap((prev) => {
            const next = { ...prev, ...res.logs };
            saveJson(LS_LOGS, next);
            return next;
          });
        }
        if (
          res.oldestTs !== null &&
          (serverCursorTsRef.current === null || res.oldestTs < serverCursorTsRef.current)
        ) {
          serverCursorTsRef.current = res.oldestTs;
        }
        if (!res.hasMore) {
          setHasMoreServerLogs(false);
          setAllServerLogsLoaded(true);
        }
        return res.count;
      } catch (err) {
        console.warn('Failed to load older BRIMP transactions:', err);
        setFirebaseConnected(false);
        showToast('Failed to load older transactions from server.', 'error');
        return 0;
      } finally {
        setLoadingMoreLogs(false);
      }
    },
    [canReadVault, loadingMoreLogs, hasMoreServerLogs, isOnline, getOldestLoadedLogTs, showToast]
  );

  const ensureRemainingLogsLoaded = useCallback(async (): Promise<
    Record<string, Omit<TransactionLog, 'key'>>
  > => {
    const currentLogs = logsMapRef.current;
    if (!canReadVault || allServerLogsLoaded || !hasMoreServerLogs || !isOnline) {
      return currentLogs;
    }
    setLoadingMoreLogs(true);
    try {
      const beforeTs = getOldestLoadedLogTs(currentLogs);
      const res = await fetchAllRemainingBrimpLogsFromFirestore({
        beforeTs,
        maxDocs: 1000,
      });
      setFirebaseConnected(true);
      const merged =
        res.count > 0 ? { ...logsMapRef.current, ...res.logs } : logsMapRef.current;
      if (res.count > 0) {
        setLogsMap(merged);
        saveJson(LS_LOGS, merged);
      }
      if (
        res.oldestTs !== null &&
        (serverCursorTsRef.current === null || res.oldestTs < serverCursorTsRef.current)
      ) {
        serverCursorTsRef.current = res.oldestTs;
      }
      setHasMoreServerLogs(false);
      setAllServerLogsLoaded(true);
      return merged;
    } catch (err) {
      console.warn('Failed to load full BRIMP archive:', err);
      setFirebaseConnected(false);
      return logsMapRef.current;
    } finally {
      setLoadingMoreLogs(false);
    }
  }, [canReadVault, allServerLogsLoaded, hasMoreServerLogs, isOnline, getOldestLoadedLogTs]);

  ensureRemainingLogsLoadedRef.current = ensureRemainingLogsLoaded;

  // Always reset Transaction History view to recent 5 transactions when opening or changing filters
  useEffect(() => {
    if (activePage === 'history-page') {
      setHistVisibleLimit(5);
    }
  }, [activePage, histStart, histEnd, histStaffId, histTypeFilter, histSearch]);

  // Fetch older records on demand only for full-statement views (Reports / Officer monthly ledger)
  useEffect(() => {
    if (!canReadVault || allServerLogsLoaded || !hasMoreServerLogs || !isOnline) return;
    if (isOfficerView || activePage === 'reports-page') {
      void ensureRemainingLogsLoaded();
    }
  }, [
    canReadVault,
    isOfficerView,
    activePage,
    allServerLogsLoaded,
    hasMoreServerLogs,
    isOnline,
    ensureRemainingLogsLoaded,
  ]);

  // Subscribe to Shared Portal Firestore when Developer or Officer is Logged In
  useEffect(() => {
    if (!canReadVault) return;

    const unsubNotice = subscribeToBrimpNoticeInFirestore(
      (data) => {
        setFirebaseConnected(true);
        if (isFlushingRef.current) return;
        if (data && data.text) {
          setNotice(data);
          setNoticeTextInput(data.text);
          setNoticeUrgentInput(Boolean(data.urgent));
          saveJson(LS_NOTICE, data);
        } else {
          setNotice(null);
          setNoticeTextInput('');
          setNoticeUrgentInput(false);
          localStorage.removeItem(LS_NOTICE);
        }
      },
      () => setFirebaseConnected(false)
    );

    const unsubStaff = subscribeToBrimpStaffInFirestore(
      (data) => {
        setFirebaseConnected(true);
        if (isFlushingRef.current) return;
        setStaffData(data);
        saveJson(LS_STAFF, data);
      },
      () => setFirebaseConnected(false)
    );

    const unsubLogs = subscribeToBrimpLogsInFirestore(
      (recentData, meta) => {
        setFirebaseConnected(true);
        if (isFlushingRef.current) return;
        const nextTopIds = new Set(meta.docIds);
        setLogsMap((prev) => {
          const next = { ...prev };
          for (const prevTopId of liveTopLogIdsRef.current) {
            if (!nextTopIds.has(prevTopId)) {
              const prevTs = Number(next[prevTopId]?.ts || 0);
              const pushedBelowWindow =
                meta.count >= 5 && meta.minTs !== null && prevTs > 0 && prevTs <= meta.minTs;
              if (!pushedBelowWindow) {
                delete next[prevTopId];
              }
            }
          }
          Object.entries(recentData).forEach(([id, entry]) => {
            next[id] = entry;
          });
          saveJson(LS_LOGS, next);
          return next;
        });
        liveTopLogIdsRef.current = nextTopIds;
        if (
          meta.minTs !== null &&
          (serverCursorTsRef.current === null || meta.minTs < serverCursorTsRef.current)
        ) {
          serverCursorTsRef.current = meta.minTs;
        }
        if (meta.count < 5) {
          setHasMoreServerLogs(false);
          setAllServerLogsLoaded(true);
        }
      },
      () => setFirebaseConnected(false),
      5
    );

    const unsubRequests = subscribeToBrimpRequestsInFirestore(
      (list) => {
        setFirebaseConnected(true);
        setRequestsList(list);
        saveJson(LS_REQUESTS, list);
      },
      () => setFirebaseConnected(false)
    );

    return () => {
      unsubNotice();
      unsubStaff();
      unsubLogs();
      unsubRequests();
    };
  }, [canReadVault]);

  // Broadcast BRIMP live sync state to topbar Live button (Developer-only UI)
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('g4s:brimp-sync-status', {
        detail: {
          isOnline,
          firebaseConnected,
          syncPolling,
          pendingCount: pendingQueue.length,
        },
      })
    );
  }, [isOnline, firebaseConnected, syncPolling, pendingQueue.length, isLoggedIn]);

  // Handle manual Live button click from the top header
  useEffect(() => {
    if (!isLoggedIn) return;
    const onForceSync = async () => {
      if (!navigator.onLine) {
        setIsOnline(false);
        showToast('Offline Mode active. Queued edits will sync automatically once online.', 'info');
        return;
      }
      setIsOnline(true);
      setSyncPolling(true);
      if (pendingQueue.length > 0 && !isFlushingRef.current) {
        isFlushingRef.current = true;
        const snapshot = [...pendingQueue];
        const succeededIds = new Set<string>();
        let remainingCount = 0;
        for (const item of snapshot) {
          try {
            await executeMutation(item);
            succeededIds.add(item.id);
          } catch {
            remainingCount += 1;
          }
        }
        if (succeededIds.size > 0) {
          setPendingQueue((prev) => {
            const next = prev.filter((item) => !succeededIds.has(item.id));
            saveJson(LS_QUEUE, next);
            return next;
          });
        }
        isFlushingRef.current = false;
        if (remainingCount === 0) {
          setFirebaseConnected(true);
          showToast('BRIMP Vault synced with server!', 'success');
        } else {
          setFirebaseConnected(false);
          showToast(`${remainingCount} transaction(s) still pending sync.`, 'info');
        }
      } else {
        showToast(
          firebaseConnected ? 'BRIMP Vault is Live & synced.' : 'Reconnecting to server...',
          firebaseConnected ? 'success' : 'info'
        );
      }
      setTimeout(() => setSyncPolling(false), 500);
    };

    window.addEventListener('g4s:brimp-force-sync', onForceSync);
    return () => {
      window.removeEventListener('g4s:brimp-force-sync', onForceSync);
    };
  }, [isLoggedIn, pendingQueue, executeMutation, firebaseConnected, showToast]);

  // Match Logged-In Officer/Admin to their personal BRIMP staff account (View & Propose)
  const matchedOfficerAccount = useMemo(() => {
    if (!isOfficerView || !devUser) return null;
    const matched = findMatchedBrimpStaff(staffData, devUser);
    if (!matched) return null;

    const [staffId, staff] = matched;
    const ascLogs = Object.entries(logsMap)
      .map(([key, val]) => ({ key, ...val }))
      .filter((l) => l.staffId === staffId)
      .sort((a, b) => {
        const dateCmp = String(a.date || '').localeCompare(String(b.date || ''));
        if (dateCmp !== 0) return dateCmp;
        return (a.ts || 0) - (b.ts || 0);
      });

    let rawRunning = 0;
    ascLogs.forEach((l) => {
      const amt = Number(l.amount || 0);
      rawRunning += l.type === 'income' ? amt : -amt;
    });

    const balance = Number.isFinite(Number(staff.balance))
      ? Number(staff.balance)
      : rawRunning;
    // Account for any initial balance stored directly on the staff profile without a log
    const baseOffset = Number.isFinite(Number(staff.balance))
      ? Number(staff.balance) - rawRunning
      : 0;

    let running = baseOffset;
    const withBal = ascLogs.map((l) => {
      const amt = Number(l.amount || 0);
      if (l.type === 'income') {
        running += amt;
      } else {
        running -= amt;
      }
      return { ...l, amount: amt, runningBal: running };
    });

    const allLogsDesc = [...withBal].reverse();

    const nowDhaka = getDhakaDateObj();
    const currentMonthKey = getDhakaMonthKey();
    const lastMonthObj = new Date(nowDhaka.getFullYear(), nowDhaka.getMonth() - 1, 1);
    const lastMonthKey = `${lastMonthObj.getFullYear()}-${String(
      lastMonthObj.getMonth() + 1
    ).padStart(2, '0')}`;
    const formatMonthLabel = (dt: Date) =>
      dt.toLocaleString('en-US', { month: 'short', year: 'numeric' });
    const currentMonthLabel = formatMonthLabel(nowDhaka);
    const lastMonthLabel = formatMonthLabel(lastMonthObj);

    const activeMonthKey = officerPeriod === 'last' ? lastMonthKey : currentMonthKey;
    const activeMonthLabel =
      officerPeriod === 'last' ? lastMonthLabel : currentMonthLabel;
    const monthStartDate = `${activeMonthKey}-01`;

    let openingBalance = baseOffset;
    withBal.forEach((l) => {
      if (String(l.date || '') < monthStartDate) {
        openingBalance += l.type === 'income' ? l.amount : -l.amount;
      }
    });

    const periodLogs = allLogsDesc.filter((l) =>
      String(l.date || '').startsWith(activeMonthKey)
    );

    let totalIn = 0;
    let totalOut = 0;
    periodLogs.forEach((l) => {
      if (l.type === 'income') totalIn += l.amount;
      else totalOut += l.amount;
    });

    const closingBalance = openingBalance + totalIn - totalOut;

    const lastMonthStartDate = `${lastMonthKey}-01`;
    const recentWindowLogs = allLogsDesc.filter(
      (l) => String(l.date || '') >= lastMonthStartDate
    );

    const myRequests = requestsList.filter(
      (r) =>
        r.staffId === staffId &&
        (r.status === 'pending' || String(r.date || '') >= lastMonthStartDate)
    );

    return {
      staffId,
      staff,
      balance,
      openingBalance,
      closingBalance,
      totalIn,
      totalOut,
      logs: periodLogs,
      recentWindowLogs,
      lastMonthStartDate,
      lastTxnDate: allLogsDesc[0]?.date,
      activeMonthKey,
      monthStartDate,
      activeMonthLabel,
      currentMonthLabel,
      lastMonthLabel,
      myRequests,
    };
  }, [isOfficerView, devUser, staffData, logsMap, requestsList, officerPeriod]);

  useEffect(() => {
    setOfficerTxnVisibleLimit(3);
  }, [matchedOfficerAccount?.staffId]);

  // Derived Sorted Staff Keys
  const sortedStaffKeys = useMemo(() => Object.keys(staffData).sort(), [staffData]);

  // Derived Sorted Logs & Running Balances (backwards from authoritative staffData so 5-log window stays exact)
  const logsWithBalData = useMemo(() => {
    const list: TransactionLog[] = Object.keys(logsMap)
      .map((k) => ({ ...logsMap[k], key: k }))
      .sort((a, b) => (a.ts || 0) - (b.ts || 0));

    const staffKeys = Object.keys(staffData);
    const hasStaffDirectory = staffKeys.length > 0;

    let mi = 0;
    let me = 0;
    const mKey = getDhakaMonthKey();
    list.forEach((l) => {
      const amt = Number(l.amount || 0);
      if (l.date && l.date.startsWith(mKey)) {
        if (l.type === 'income') mi += amt;
        else me += amt;
      }
    });

    if (hasStaffDirectory) {
      let curCb = staffKeys.reduce((sum, sid) => sum + Number(staffData[sid]?.balance || 0), 0);
      const centralBalance = curCb;
      const curStaffBals: Record<string, number> = {};
      staffKeys.forEach((sid) => {
        curStaffBals[sid] = Number(staffData[sid]?.balance || 0);
      });

      const enrichedDesc: TransactionLog[] = [];
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const l = list[i];
        const amt = Number(l.amount || 0);
        if (curStaffBals[l.staffId] === undefined) {
          curStaffBals[l.staffId] = 0;
        }
        enrichedDesc.push({
          ...l,
          amount: amt,
          sb: curStaffBals[l.staffId],
          cb: curCb,
        });
        if (l.type === 'income') {
          curCb -= amt;
          curStaffBals[l.staffId] -= amt;
        } else {
          curCb += amt;
          curStaffBals[l.staffId] += amt;
        }
      }

      return {
        logsList: list,
        enriched: enrichedDesc.reverse(),
        centralBalance,
        monthlyIn: mi,
        monthlyOut: me,
      };
    }

    let cb = 0;
    const staffBals: Record<string, number> = {};
    const enriched: TransactionLog[] = [];
    list.forEach((l) => {
      if (!staffBals[l.staffId]) staffBals[l.staffId] = 0;
      const amt = Number(l.amount || 0);
      if (l.type === 'income') {
        cb += amt;
        staffBals[l.staffId] += amt;
      } else {
        cb -= amt;
        staffBals[l.staffId] -= amt;
      }
      enriched.push({ ...l, amount: amt, sb: staffBals[l.staffId], cb });
    });

    return {
      logsList: list,
      enriched,
      centralBalance: cb,
      monthlyIn: mi,
      monthlyOut: me,
    };
  }, [logsMap, staffData]);

  // Keep active page synchronized with main portal Tools menu navigation
  useEffect(() => {
    const normalizedPage: PageId =
      initialPage === 'summary-page' ? 'users-page' : initialPage;
    if (normalizedPage && normalizedPage !== activePage) {
      setActivePage(normalizedPage);
      if (normalizedPage === 'entry-page') {
        setEntryDate(getDhakaDate());
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPage]);

  // Internal page navigation inside BRIMP (synced with portal URL hash)
  const showPage = useCallback(
    (pageId: PageId, _navId?: 'nav-home' | 'nav-staff' | 'nav-tools') => {
      const targetPage: PageId = pageId === 'summary-page' ? 'users-page' : pageId;
      setActivePage(targetPage);
      if (targetPage === 'entry-page') {
        setEntryDate(getDhakaDate());
      }
      if (onPageChange) {
        onPageChange(targetPage);
      }
      window.scrollTo(0, 0);
    },
    [onPageChange]
  );

  const lookupGuardsMasterByUid = useCallback(
    async (mode: 'add' | 'edit') => {
      const rawUid = (mode === 'add' ? newStaffClockUsername : editStaffClockUsername).trim();
      const setLoading =
        mode === 'add' ? setNewStaffLookupLoading : setEditStaffLookupLoading;
      const setNote = mode === 'add' ? setNewStaffLookupNote : setEditStaffLookupNote;

      if (!rawUid) {
        setNote({ type: 'warn', text: 'Enter a UID first.' });
        return;
      }

      const apiUrl = typeof getApiUrl === 'function' ? String(getApiUrl() || '').trim() : '';
      if (!apiUrl) {
        setNote({ type: 'error', text: 'GuardsMaster connection is unavailable.' });
        return;
      }

      setLoading(true);
      setNote(null);
      try {
        const sep = apiUrl.includes('?') ? '&' : '?';
        const resp = await fetch(
          `${apiUrl}${sep}action=guardinfo&clock=${encodeURIComponent(rawUid)}&_ts=${Date.now()}`,
          { method: 'GET', cache: 'no-store' }
        );
        const data = (await resp.json().catch(() => null)) as {
          ok?: boolean;
          found?: boolean;
          source?: string;
          clock?: string;
          rawMap?: Record<string, unknown>;
          fields?: Array<{ key?: string; label?: string; value?: unknown }>;
          pfLookup?: { record?: { name?: unknown; rank?: unknown } } | null;
          message?: string;
        } | null;

        if (!data || !data.ok) {
          setNote({
            type: 'error',
            text: data?.message || 'Could not check GuardsMaster right now.',
          });
          return;
        }

        if (!data.found) {
          setNote({
            type: 'warn',
            text: 'No GuardsMaster record found for this UID. You can enter details manually.',
          });
          return;
        }

        const rawMap = data.rawMap && typeof data.rawMap === 'object' ? data.rawMap : {};
        const fields = Array.isArray(data.fields) ? data.fields : [];
        const pick = (keys: string[]) => {
          for (const k of keys) {
            const direct = String(rawMap[k] ?? '').trim();
            if (direct) return direct;
          }
          for (const k of keys) {
            const hit = fields.find(
              (f) => String(f?.key || '').trim().toLowerCase() === k && String(f?.value ?? '').trim()
            );
            if (hit) return String(hit.value).trim();
          }
          return '';
        };
        const pickByTest = (tester: (k: string) => boolean) => {
          for (const [k, v] of Object.entries(rawMap)) {
            const s = String(v ?? '').trim();
            if (s && tester(k.toLowerCase())) return s;
          }
          for (const f of fields) {
            const k = String(f?.key || '').toLowerCase();
            const s = String(f?.value ?? '').trim();
            if (s && tester(k)) return s;
          }
          return '';
        };

        const pfRec = data.pfLookup?.record;
        const foundClock = String(data.clock || pick(['clock number', 'clock no', 'clock']) || rawUid).trim();
        const foundName =
          pick(['employee name', 'guard name', 'name', '[user input] name']) ||
          String(pfRec?.name ?? '').trim() ||
          pickByTest(
            (k) =>
              k.includes('name') &&
              !k.includes('father') &&
              !k.includes('mother') &&
              !k.includes('bank') &&
              !k.includes('site') &&
              !k.includes('branch') &&
              !k.includes('client')
          );
        const foundDesig =
          pick(['designation / rank', 'designation', 'rank', 'post', '[user input] rank']) ||
          String(pfRec?.rank ?? '').trim() ||
          pickByTest((k) => k.includes('designation') || k.includes('rank'));
        const foundPhone =
          pick(['mobile no', 'mobile', 'phone', 'phone no', 'contact no', 'contact', '[user input] mobile']) ||
          pickByTest((k) => k.includes('mobile') || k.includes('phone') || k.includes('contact'));

        const cleanOrKeep = (val: string, prev: string) => {
          if (val) return val;
          return prev === 'N/A' ? '' : prev;
        };

        if (mode === 'add') {
          setNewStaffClockUsername(foundClock);
          setNewStaffName((prev) => cleanOrKeep(foundName, prev));
          setNewStaffDes((prev) => cleanOrKeep(foundDesig, prev));
          setNewStaffPhone((prev) => cleanOrKeep(foundPhone, prev));
        } else {
          setEditStaffClockUsername(foundClock);
          setEditStaffName((prev) => cleanOrKeep(foundName, prev));
          setEditStaffDes((prev) => cleanOrKeep(foundDesig, prev));
          setEditStaffPhone((prev) => cleanOrKeep(foundPhone, prev));
        }

        const filledCount = [foundName, foundDesig, foundPhone].filter(Boolean).length;
        const srcLabel = data.source ? String(data.source) : 'GuardsMaster';
        setNote({
          type: 'ok',
          text:
            filledCount > 0
              ? `Loaded ${filledCount} field${filledCount > 1 ? 's' : ''} from ${srcLabel}.`
              : `Matched UID in ${srcLabel}.`,
        });
        showToast('Details retrieved from GuardsMaster.', 'success');
      } catch {
        setNote({
          type: 'error',
          text: 'Network error while checking GuardsMaster.',
        });
      } finally {
        setLoading(false);
      }
    },
    [editStaffClockUsername, getApiUrl, newStaffClockUsername, showToast]
  );

  // ==================== ACTIONS ====================
  const handleSaveUser = async () => {
    if (!newStaffName.trim()) {
      showToast('Name is required', 'error');
      return;
    }
    if (!isLoggedIn) return;

    const newKey = `staff_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newMember: StaffMember = {
      name: newStaffName.trim().slice(0, 120),
      desig: (newStaffDes.trim() || 'Personnel').slice(0, 100),
      phone: (newStaffPhone.trim() || 'N/A').slice(0, 50),
      clockUsername: newStaffClockUsername.trim().slice(0, 80),
      balance: 0,
    };

    setStaffData((prev) => {
      const next = { ...prev, [newKey]: newMember };
      saveJson(LS_STAFF, next);
      return next;
    });

    setShowAddStaffForm(false);
    setNewStaffName('');
    setNewStaffDes('');
    setNewStaffPhone('');
    setNewStaffClockUsername('');
    setNewStaffLookupNote(null);

    const synced = await mutateVault({
      kind: 'set_staff',
      targetId: newKey,
      payload: newMember,
    });
    showToast(
      synced ? 'Personnel saved to Firebase.' : 'Saved offline — will sync to Firebase when online.',
      synced ? 'success' : 'info'
    );
  };

  const openEditStaffModal = (id: string) => {
    const u = staffData[id];
    if (!u) return;
    setEditingStaffId(id);
    setEditStaffName(u.name);
    setEditStaffDes(u.desig);
    setEditStaffPhone(u.phone);
    setEditStaffClockUsername(u.clockUsername || '');
    setEditStaffLookupNote(null);
  };

  const handleUpdateStaff = async () => {
    if (!editingStaffId || !isLoggedIn) return;
    if (!editStaffName.trim()) {
      showToast('Name is required', 'error');
      return;
    }
    const existing = staffDataRef.current[editingStaffId];
    if (!existing) return;
    const mergedMember: StaffMember = {
      name: editStaffName.trim().slice(0, 120),
      desig: (editStaffDes.trim() || 'Personnel').slice(0, 100),
      phone: (editStaffPhone.trim() || 'N/A').slice(0, 50),
      clockUsername: editStaffClockUsername.trim().slice(0, 80),
      balance: Number(existing.balance || 0),
    };
    const targetId = editingStaffId;
    setStaffData((prev) => {
      const next = { ...prev, [targetId]: mergedMember };
      saveJson(LS_STAFF, next);
      return next;
    });
    setEditingStaffId(null);

    const synced = await mutateVault({
      kind: 'set_staff',
      targetId,
      payload: mergedMember,
    });
    showToast(
      synced ? 'Profile saved to Firebase.' : 'Updated offline — will sync to Firebase when online.',
      synced ? 'success' : 'info'
    );
  };

  const handleDeleteStaff = (sid: string) => {
    if (!isLoggedIn) return;
    setConfirmDialog({
      message: 'Delete staff member?',
      onConfirm: async () => {
        setConfirmDialog(null);
        setStaffData((prev) => {
          const next = { ...prev };
          delete next[sid];
          saveJson(LS_STAFF, next);
          return next;
        });
        await mutateVault({
          kind: 'remove_staff',
          targetId: sid,
        });
        showToast('Staff member deleted.', 'info');
      },
    });
  };

  const handlePostTxn = async () => {
    if (!isLoggedIn || postingTxn) return;
    const resolved = resolveHeadAmountsSubmission(entryAmt, entryHeadAmounts, entryExtraHeads);
    const amt = resolved.total;
    if (!selectedStaff || !Number.isFinite(amt) || amt <= 0 || amt > 1000000000 || !entryDate) {
      showToast('Select user, enter General or Head amount (> 0), and choose date', 'error');
      return;
    }
    const resolvedCat =
      entryCat === 'Others' ? entryCustomPurpose.trim().slice(0, 100) : entryCat;
    if (entryCat === 'Others' && !resolvedCat) {
      showToast('Please write the purpose for "Others"', 'error');
      return;
    }
    const sid = selectedStaff.id;
    const staff = staffData[sid];
    if (!staff) {
      showToast('Selected staff member not found', 'error');
      return;
    }

    setPostingTxn(true);
    try {
      const newBal =
        entryType === 'income'
          ? Number(staff.balance || 0) + amt
          : Number(staff.balance || 0) - amt;

      const newKey = `txn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const ts = Date.now();
      const logRecord: Omit<TransactionLog, 'key'> = {
        staffId: sid,
        staffName: staff.name,
        amount: amt,
        type: entryType,
        date: entryDate,
        cat: resolvedCat,
        mode: entryMode,
        ...(resolved.expenseHead ? { expenseHead: resolved.expenseHead } : {}),
        ...(resolved.expenseBreakdown ? { expenseBreakdown: resolved.expenseBreakdown } : {}),
        note: entryNote,
        ts,
      };
      const nextStaffMember: StaffMember = { ...staff, balance: newBal };

      setLogsMap((prev) => {
        const next = { ...prev, [newKey]: logRecord };
        saveJson(LS_LOGS, next);
        return next;
      });
      setStaffData((prev) => {
        const next = { ...prev, [sid]: nextStaffMember };
        saveJson(LS_STAFF, next);
        return next;
      });

      const txnDataForMemo: TransactionLog = {
        key: newKey,
        ...logRecord,
        sb: newBal,
      };

      setSelectedStaff(null);
      setShowStaffBrowse(false);
      setEntryAmt('');
      setEntryCustomPurpose('');
      setEntryNote('');
      setEntryHeadAmounts({});
      setEntryExtraHeads([]);
      setEntryShowAddHead(false);
      setEntryCustomHeadName('');
      showPage('dashboard-page', 'nav-home');
      setCurrentMemoData(txnDataForMemo);
      setMemoModalOpen(true);

      const logSynced = await mutateVault({
        kind: 'set_log',
        targetId: newKey,
        payload: logRecord,
      });
      const staffSynced = await mutateVault({
        kind: 'set_staff',
        targetId: sid,
        payload: nextStaffMember,
      });
      showToast(
        logSynced && staffSynced
          ? 'Transaction posted & synced!'
          : 'Saved offline — will sync when online.',
        logSynced && staffSynced ? 'success' : 'info'
      );
    } finally {
      setPostingTxn(false);
    }
  };

  const handleDeleteTxn = (
    tid: string,
    sid: string,
    amt: number,
    type: 'income' | 'expense'
  ) => {
    if (!isLoggedIn) return;
    setConfirmDialog({
      message: 'Remove this transaction?',
      onConfirm: async () => {
        setConfirmDialog(null);
        if (!logsMapRef.current[tid]) {
          showToast('Transaction was already removed.', 'info');
          return;
        }
        const latestStaff = staffDataRef.current[sid];
        let nextStaffMember: StaffMember | null = null;
        if (latestStaff) {
          const newBal =
            type === 'income'
              ? Number(latestStaff.balance || 0) - Number(amt)
              : Number(latestStaff.balance || 0) + Number(amt);
          nextStaffMember = { ...latestStaff, balance: newBal };
          setStaffData((prev) => {
            if (!prev[sid]) return prev;
            const next = { ...prev, [sid]: nextStaffMember! };
            saveJson(LS_STAFF, next);
            return next;
          });
        }

        setLogsMap((prev) => {
          const next = { ...prev };
          delete next[tid];
          saveJson(LS_LOGS, next);
          return next;
        });

        if (nextStaffMember) {
          await mutateVault({
            kind: 'set_staff',
            targetId: sid,
            payload: nextStaffMember,
          });
        }
        await mutateVault({
          kind: 'remove_log',
          targetId: tid,
        });
        showToast('Transaction reversed and removed.', 'info');
      },
    });
  };

  const handleSaveNotice = async () => {
    if (!isLoggedIn) return;
    if (!noticeTextInput.trim()) {
      showToast('Please enter some text for the notice', 'error');
      return;
    }
    const nextNotice: NoticeData = {
      text: noticeTextInput.trim(),
      urgent: noticeUrgentInput,
    };
    setNotice(nextNotice);
    saveJson(LS_NOTICE, nextNotice);
    await mutateVault({
      kind: 'set_notice',
      targetId: 'notice',
      payload: nextNotice,
    });
    showToast('Notice published successfully to Dashboard!', 'success');
  };

  const handleDeleteNotice = async () => {
    if (!isLoggedIn) return;
    setNotice(null);
    setNoticeTextInput('');
    setNoticeUrgentInput(false);
    localStorage.removeItem(LS_NOTICE);
    await mutateVault({
      kind: 'remove_notice',
      targetId: 'notice',
    });
    showToast('Notice removed from Dashboard.', 'info');
  };

  // ==================== TRANSACTION PROPOSAL & APPROVAL ACTIONS ====================
  const handleSubmitProposal = async () => {
    if (!isOfficerView || !matchedOfficerAccount || !devUser || submittingProposal) return;
    const resolved = resolveHeadAmountsSubmission(
      proposalAmt,
      proposalHeadAmounts,
      proposalExtraHeads
    );
    const amt = resolved.total;
    if (!Number.isFinite(amt) || amt <= 0 || amt > 1000000000 || !proposalDate) {
      showToast('Enter General or Head amount (> 0) and choose date.', 'error');
      return;
    }
    const resolvedProposalCat =
      proposalCat === 'Others' ? proposalCustomPurpose.trim().slice(0, 100) : proposalCat;
    if (proposalCat === 'Others' && !resolvedProposalCat) {
      showToast('Please write the purpose for "Others".', 'error');
      return;
    }
    if (!isOnline) {
      showToast('Internet connection is required to submit a transaction request.', 'error');
      return;
    }

    setSubmittingProposal(true);
    try {
      const reqId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const requesterCode =
        String(devUser.personnelCode || devUser.username || matchedOfficerAccount.staff.clockUsername || 'user')
          .trim()
          .slice(0, 80) || 'user';
      const requesterRole: 'officer' | 'admin' =
        devUser.role === 'admin' ? 'admin' : 'officer';
      const savedReq = await saveBrimpRequestToFirestore(reqId, {
        staffId: matchedOfficerAccount.staffId,
        staffName: matchedOfficerAccount.staff.name,
        staffClockUsername: matchedOfficerAccount.staff.clockUsername || '',
        requesterCode,
        requesterName: devUser.displayName || matchedOfficerAccount.staff.name,
        requesterRole,
        amount: amt,
        type: proposalType,
        date: proposalDate,
        cat: resolvedProposalCat,
        mode: proposalMode,
        ...(resolved.expenseHead ? { expenseHead: resolved.expenseHead } : {}),
        ...(resolved.expenseBreakdown ? { expenseBreakdown: resolved.expenseBreakdown } : {}),
        note: proposalNote.trim(),
      });

      setRequestsList((prev) => {
        const next = [savedReq, ...prev.filter((r) => r.id !== savedReq.id)];
        saveJson(LS_REQUESTS, next);
        return next;
      });

      setProposalAmt('');
      setProposalCustomPurpose('');
      setProposalNote('');
      setProposalHeadAmounts({});
      setProposalExtraHeads([]);
      setProposalShowAddHead(false);
      setProposalCustomHeadName('');
      setShowProposalForm(false);
      showToast('Request submitted! Waiting for Developer approval.', 'success');
    } catch (err) {
      console.error('Failed to submit transaction request:', err);
      showToast('Could not submit request. Check your connection and retry.', 'error');
    } finally {
      setSubmittingProposal(false);
    }
  };

  const handleWithdrawRequest = (req: BrimpRequestDoc) => {
    if (!isOfficerView || req.status !== 'pending') return;
    if (!isOnline) {
      showToast('Connect to the internet to withdraw a pending request.', 'error');
      return;
    }
    setConfirmDialog({
      message: 'Withdraw this pending transaction request?',
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          await deleteBrimpRequestFromFirestore(req.id);
          setRequestsList((prev) => {
            const next = prev.filter((item) => item.id !== req.id);
            saveJson(LS_REQUESTS, next);
            return next;
          });
          showToast('Pending request withdrawn.', 'info');
        } catch (err) {
          console.error('Failed to withdraw request:', err);
          showToast('Could not withdraw request right now.', 'error');
        }
      },
    });
  };

  const handleApproveRequest = async (req: BrimpRequestDoc) => {
    if (!isLoggedIn || req.status !== 'pending' || processingRequestId) return;
    if (!isOnline) {
      showToast('Connect to the internet before approving pending requests.', 'error');
      return;
    }
    const staff = staffData[req.staffId];
    if (!staff) {
      showToast('Linked BRIMP staff profile no longer exists.', 'error');
      return;
    }

    setProcessingRequestId(req.id);
    try {
      const amt = Number(req.amount || 0);
      const newBal =
        req.type === 'income'
          ? Number(staff.balance || 0) + amt
          : Number(staff.balance || 0) - amt;

      const newKey = `txn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const ts = Date.now();
      const hasBreakdown = Boolean(req.expenseBreakdown && req.expenseBreakdown.length > 0);
      const overrideHead = (approveExpenseHeadByReq[req.id] ?? '').trim();
      const finalHead = overrideHead || (req.expenseHead || '').trim();
      const finalBreakdown =
        !overrideHead && hasBreakdown ? req.expenseBreakdown : undefined;
      const logRecord: Omit<TransactionLog, 'key'> = {
        staffId: req.staffId,
        staffName: staff.name,
        amount: amt,
        type: req.type,
        date: req.date,
        cat: req.cat,
        ...(req.mode ? { mode: req.mode } : {}),
        ...(finalHead ? { expenseHead: finalHead } : {}),
        ...(finalBreakdown ? { expenseBreakdown: finalBreakdown } : {}),
        note: req.note || `Approved request from ${req.requesterName} (${req.requesterCode})`,
        ts,
      };
      const nextStaffMember: StaffMember = { ...staff, balance: newBal };

      const reviewerName =
        String(devUser?.displayName || devUser?.username || 'Developer').trim() || 'Developer';

      // Write ledger log and updated staff balance FIRST so a failed write never leaves an orphaned "approved" request
      await saveBrimpLogToFirestore(newKey, logRecord);
      try {
        await saveBrimpStaffToFirestore(req.staffId, nextStaffMember);
      } catch (staffErr) {
        try {
          await deleteBrimpLogFromFirestore(newKey);
        } catch {
          // Best-effort rollback
        }
        throw staffErr;
      }
      try {
        await decideBrimpRequestInFirestore(req.id, {
          status: 'approved',
          reviewedBy: reviewerName,
          approvedTxnId: newKey,
          ...(req.mode ? { mode: req.mode } : {}),
          ...(finalHead ? { expenseHead: finalHead } : {}),
          ...(finalBreakdown ? { expenseBreakdown: finalBreakdown } : {}),
        });
      } catch (decideErr) {
        try {
          await Promise.all([
            deleteBrimpLogFromFirestore(newKey),
            saveBrimpStaffToFirestore(req.staffId, staff),
          ]);
        } catch {
          // Best-effort rollback
        }
        throw decideErr;
      }

      setLogsMap((prev) => {
        const next = { ...prev, [newKey]: logRecord };
        saveJson(LS_LOGS, next);
        return next;
      });
      setStaffData((prev) => {
        const next = { ...prev, [req.staffId]: nextStaffMember };
        saveJson(LS_STAFF, next);
        return next;
      });

      setApproveExpenseHeadByReq((prev) => {
        if (!(req.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[req.id];
        return copy;
      });

      setRequestsList((prev) => {
        const next = prev.map((item) =>
          item.id === req.id
            ? {
                ...item,
                status: 'approved' as const,
                reviewedBy: reviewerName,
                reviewedAtMs: ts,
                updatedAtMs: ts,
                approvedTxnId: newKey,
                ...(finalHead ? { expenseHead: finalHead } : {}),
                ...(finalBreakdown ? { expenseBreakdown: finalBreakdown } : {}),
              }
            : item
        );
        saveJson(LS_REQUESTS, next);
        return next;
      });

      setFirebaseConnected(true);
      setCurrentMemoData({
        key: newKey,
        ...logRecord,
        sb: newBal,
      });
      setMemoModalOpen(true);
      showToast('Request approved & saved permanently to ledger!', 'success');
    } catch (err) {
      console.error('Approval failed:', err);
      showToast('Failed to approve request. Please try again.', 'error');
    } finally {
      setProcessingRequestId(null);
    }
  };

  const handleConfirmRejectRequest = async () => {
    if (!isLoggedIn || !rejectTarget || processingRequestId) return;
    if (!isOnline) {
      showToast('Connect to the internet before rejecting requests.', 'error');
      return;
    }
    const req = rejectTarget;
    setProcessingRequestId(req.id);
    try {
      const ts = Date.now();
      const reviewerName =
        String(devUser?.displayName || devUser?.username || 'Developer').trim() || 'Developer';
      const note = rejectReason.trim().slice(0, 300);

      await decideBrimpRequestInFirestore(req.id, {
        status: 'rejected',
        reviewedBy: reviewerName,
        reviewNote: note,
      });

      setRequestsList((prev) => {
        const next = prev.map((item) =>
          item.id === req.id
            ? {
                ...item,
                status: 'rejected' as const,
                reviewedBy: reviewerName,
                reviewedAtMs: ts,
                updatedAtMs: ts,
                reviewNote: note || undefined,
              }
            : item
        );
        saveJson(LS_REQUESTS, next);
        return next;
      });

      setRejectTarget(null);
      setRejectReason('');
      showToast('Transaction request rejected.', 'info');
    } catch (err) {
      console.error('Rejection failed:', err);
      showToast('Could not reject request. Please retry.', 'error');
    } finally {
      setProcessingRequestId(null);
    }
  };

  // ==================== MEMO, SUMMARY & REPORT EXPORT ====================
  const buildUnifiedMemoView = (
    memoData: NonNullable<typeof currentMemoData>
  ): {
    isStaff: boolean;
    titleBadge: string;
    headerLeft: string;
    headerRight: string;
    footerPrintDate: string;
    sections: MemoSectionSpec[];
  } => {
    const staffId = memoData.isStaff ? memoData.id : memoData.staffId;
    const u = staffData[staffId];
    const staffName =
      u?.name || (memoData.isStaff ? memoData.name : memoData.staffName) || '-';
    const currentBal = Number(
      u ? u.balance : memoData.isStaff ? 0 : memoData.sb || 0
    );
    const currentBalNote =
      currentBal > 0
        ? '(অফিসের নিকট আপনি পাবেন)'
        : currentBal < 0
        ? '(অফিস আপনার নিকট পাওনা রইলো)'
        : '(কোনো পাওনা-দেনা নেই)';

    const userSection: MemoSectionSpec = {
      title: '১. লেনদেনকারীর তথ্য',
      badge: u?.clockUsername
        ? `আইডি: ${u.clockUsername}`
        : u?.desig || 'কর্মী',
      rows: [
        { label: 'নাম', value: staffName, bold: true },
        { label: 'পদবি', value: u?.desig || '-' },
        { label: 'যোগাযোগ নম্বর', value: toBanglaDigits(u?.phone || '-') },
        {
          label: 'বর্তমান ব্যালেন্স',
          sublabel: currentBalNote,
          value: formatBrimpCurrencyBn(currentBal),
          valueColor: '#2563eb',
          bold: true,
          highlight: true,
        },
      ],
    };

    const staffLogsAsc = logsWithBalData.enriched
      .filter((l) => l.staffId === staffId)
      .sort((a, b) => a.ts - b.ts);
    const targetTxn = !memoData.isStaff
      ? memoData
      : staffLogsAsc.length > 0
      ? staffLogsAsc[staffLogsAsc.length - 1]
      : null;

    let txnSection: MemoSectionSpec;
    if (targetTxn) {
      const txnDateBn = formatBrimpDateBn(targetTxn.date, targetTxn.ts);
      const txnTypeStr =
        targetTxn.type === 'income' ? 'অফিসে জমা' : 'অফিস থেকে উত্তোলন';
      const modeBn = formatBrimpModeBn(targetTxn.mode);
      const breakdownBn = formatBreakdownSummaryBn(targetTxn.expenseBreakdown);
      const singleHeadBn = translateExpenseHeadToBn(targetTxn.expenseHead);
      const postTxnBal = Number(targetTxn.sb ?? currentBal);

      const txnRows: MemoRowSpec[] = [
        { label: 'লেনদেনের তারিখ', value: txnDateBn },
        { label: 'লেনদেনের ধরন', value: txnTypeStr },
      ];
      if (modeBn) {
        txnRows.push({ label: 'লেনদেনের মাধ্যম', value: modeBn });
      }
      txnRows.push({
        label: 'উদ্দেশ্য',
        value: translatePurposeToBn(targetTxn.cat),
      });
      if (breakdownBn || singleHeadBn) {
        txnRows.push({
          label: breakdownBn ? 'খাতসমূহ' : 'খাত',
          value: breakdownBn || singleHeadBn || '-',
        });
      }
      txnRows.push(
        {
          label: 'লেনদেনের পরিমাণ',
          value: formatBrimpCurrencyBn(targetTxn.amount),
          valueColor: targetTxn.type === 'income' ? '#0f766e' : '#be123c',
          bold: true,
        },
        {
          label: 'লেনদেন পরবর্তী ব্যালেন্স',
          value: formatBrimpCurrencyBn(postTxnBal),
          valueColor: '#1d4ed8',
          bold: true,
          highlight: true,
        },
        { label: 'রেফারেন্স / মন্তব্য', value: targetTxn.note || '-' }
      );

      txnSection = {
        title: '২. লেনদেনের তথ্য',
        badge: `আইডি: ${getTxnId(targetTxn.key)}`,
        rows: txnRows,
      };
    } else {
      txnSection = {
        title: '২. লেনদেনের তথ্য',
        rows: [],
        emptyMessage: 'এখনো কোনো লেনদেন রেকর্ড করা হয়নি।',
      };
    }

    return {
      isStaff: Boolean(memoData.isStaff),
      titleBadge: 'হিসাব ও লেনদেনের মেমো',
      headerLeft: targetTxn
        ? `তারিখ: ${formatBrimpDateBn(targetTxn.date, targetTxn.ts)}`
        : `তারিখ: ${formatBrimpDateBn(getDhakaDate())}`,
      headerRight: '',
      footerPrintDate: `প্রিন্টের তারিখ: ${formatBrimpDateBn(getDhakaDate())}`,
      sections: [userSection, txnSection],
    };
  };

  const buildMemoCanvasPayload = (
    memoData: NonNullable<typeof currentMemoData>
  ) => {
    const view = buildUnifiedMemoView(memoData);
    return {
      logoSrc: EMBEDDED_LOGO_B64,
      isStaff: view.isStaff,
      bangla: true,
      titleBadge: view.titleBadge,
      headerLeft: view.headerLeft,
      headerRight: view.headerRight,
      footerPrintDate: view.footerPrintDate,
      sections: view.sections,
    };
  };

  const shareMemoImage = async (action: 'share' | 'download' = 'share') => {
    if (!currentMemoData || exportingMemo) return;
    setExportingMemo(true);
    const task = startPdfTask(
      action === 'share' ? 'মেমো ছবি তৈরি হচ্ছে' : 'মেমো ছবি সংরক্ষণ হচ্ছে',
      'রসিদ প্রস্তুত করা হচ্ছে...'
    );
    try {
      const payload = buildMemoCanvasPayload(currentMemoData);
      const canvas = await generateMemoCanvas({
        ...payload,
        format: 'png',
        signal: task.signal,
        onProgress: (pct, detail) => task.update(pct, detail),
      });
      task.throwIfCancelled();
      const filename = currentMemoData.isStaff
        ? `Staff_Profile_${currentMemoData.id}.png`
        : `Memo_${getTxnId(currentMemoData.key)}.png`;
      const imgDataUrl = canvas.toDataURL('image/png');
      const blob = await new Promise<Blob | undefined>((resolve) =>
        canvas.toBlob((b) => resolve(b || undefined), 'image/png')
      );
      task.throwIfCancelled();
      task.finish('প্রস্তুত!');
      if (action === 'download') {
        await downloadFileSmart({
          blob,
          dataUri: imgDataUrl,
          filename,
          mimeType: 'image/png',
        });
        showToast(`Saved ${filename}`, 'success');
      } else {
        const res = await shareFileSmart({
          blob,
          dataUri: imgDataUrl,
          filename,
          mimeType: 'image/png',
          title: 'লেনদেন মেমো',
          text: 'লেনদেন মেমো',
        });
        if (res === 'saved') {
          showToast(`Saved ${filename}`, 'success');
        } else if (res === 'shared') {
          showToast('Ready to share!', 'success');
        }
      }
    } catch (e) {
      task.finish();
      if (isAbortError(e)) return;
      console.error('Image export error:', e);
      showToast('Could not export image.', 'error');
    } finally {
      setExportingMemo(false);
    }
  };

  const exportMemoPdfAction = async (action: 'share' | 'save') => {
    if (!currentMemoData || exportingMemo) return;
    setExportingMemo(true);
    const filename = currentMemoData.isStaff
      ? `Staff_Profile_${currentMemoData.id}.pdf`
      : `Memo_${getTxnId(currentMemoData.key)}.pdf`;
    const task = startPdfTask(
      action === 'share' ? 'মেমো A4 PDF তৈরি হচ্ছে' : 'মেমো A4 PDF সংরক্ষণ হচ্ছে',
      'A4 মেমো প্রস্তুত করা হচ্ছে...'
    );

    try {
      const payload = buildMemoCanvasPayload(currentMemoData);
      const pdf = await generateMemoA4Pdf({
        ...payload,
        signal: task.signal,
        onProgress: (pct, detail) => task.update(pct, detail),
      });
      task.throwIfCancelled();
      const blob = pdf.output('blob');
      const dataUri = pdf.output('datauristring');
      task.finish('A4 PDF প্রস্তুত!');

      if (action === 'share') {
        const res = await shareFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'application/pdf',
          title: 'লেনদেন মেমো',
          text: 'লেনদেন মেমো',
        });
        if (res === 'saved') {
          showToast(`Saved ${filename}`, 'success');
        }
      } else {
        await downloadFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'application/pdf',
        });
        showToast(`Saved ${filename}`, 'success');
      }
    } catch (e) {
      task.finish();
      if (isAbortError(e)) return;
      console.error('PDF export error:', e);
      triggerAndroidPrint('printing-memo', filename.replace(/\.pdf$/i, ''));
    } finally {
      setExportingMemo(false);
    }
  };

  const handleMemoExport = async (action: 'share' | 'print' | 'download') => {
    setMemoExportAction(action);
    if (action === 'print') {
      const filename = currentMemoData?.isStaff
        ? `Staff_Profile_${currentMemoData.id}`
        : `Memo_${getTxnId(currentMemoData?.key || '')}`;
      triggerAndroidPrint('printing-memo', filename);
      return;
    }
    if (memoExportFormat === 'img') {
      await shareMemoImage(action);
    } else {
      await exportMemoPdfAction(action === 'share' ? 'share' : 'save');
    }
  };

  const buildSummaryExportPayload = () => {
    const dateStr = getDhakaDate();
    return {
      dateStr,
      rows: sortedStaffKeys.map((id, idx) => {
        const u = staffData[id];
        return {
          sl: idx + 1,
          name: u.name,
          desig: u.desig || '-',
          phone: u.phone || '-',
          balanceStr: fmt(u.balance),
          isPositive: u.balance >= 0,
        };
      }),
      centralBalanceStr: fmt(logsWithBalData.centralBalance),
    };
  };

  const exportSummaryImage = async (action: 'share' | 'save' = 'share') => {
    if (exportingSummary) return;
    setExportingSummary(true);
    const payload = buildSummaryExportPayload();
    const filename = `Balance_Summary_${payload.dateStr}.png`;
    const task = startPdfTask('Balance Summary Image', 'Preparing staff accounts...');
    try {
      const canvas = await generateSummaryImageCanvas({
        logoSrc: EMBEDDED_LOGO_B64,
        ...payload,
        signal: task.signal,
        onProgress: (pct, detail) => task.update(pct, detail),
      });
      task.throwIfCancelled();
      const dataUri = canvas.toDataURL('image/png');
      const blob = await new Promise<Blob | undefined>((resolve) =>
        canvas.toBlob((b) => resolve(b || undefined), 'image/png')
      );
      task.throwIfCancelled();
      task.finish('Image Ready!');

      if (action === 'share') {
        const res = await shareFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'image/png',
          title: 'G4S Imprest Balance Summary',
          text: `G4S Cumilla Branch Imprest Balance Summary (${payload.dateStr})`,
        });
        if (res === 'saved') {
          showToast(`Saved ${filename}`, 'success');
        }
      } else {
        await downloadFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'image/png',
        });
        showToast(`Saved ${filename}`, 'success');
      }
    } catch (e) {
      task.finish();
      if (isAbortError(e)) return;
      console.error('Summary image export error:', e);
      showToast('Could not export balance summary image.', 'error');
    } finally {
      setExportingSummary(false);
    }
  };

  const exportSummaryCSV = async (action: 'share' | 'save' = 'share') => {
    if (exportingSummary) return;
    setExportingSummary(true);
    const payload = buildSummaryExportPayload();
    const filename = `Balance_Summary_${payload.dateStr}.csv`;
    const escapeCsv = (val: unknown) => {
      const s = String(val ?? '').replace(/\r\n/g, ' ').replace(/\n/g, ' ');
      return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    try {
      const csvLines: string[] = [
        ['SL', 'PERSONNEL NAME', 'DESIGNATION', 'CONTACT', 'CURRENT BALANCE']
          .map(escapeCsv)
          .join(','),
        ...payload.rows.map((r) =>
          [r.sl, r.name, r.desig, r.phone, r.balanceStr].map(escapeCsv).join(',')
        ),
        ['', 'TOTAL CENTRAL BALANCE', '', '', payload.centralBalanceStr]
          .map(escapeCsv)
          .join(','),
      ];

      const csvContent = '\uFEFF' + csvLines.join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
      const dataUri = `data:text/csv;charset=utf-8,${encodeURIComponent(csvContent)}`;

      if (action === 'share') {
        const res = await shareFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'text/csv;charset=utf-8',
          title: 'G4S Imprest Balance Summary',
          text: `G4S Cumilla Branch Imprest Balance Summary (${payload.dateStr})`,
        });
        if (res === 'saved') {
          showToast(`Saved ${filename}`, 'success');
        }
      } else {
        await downloadFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'text/csv;charset=utf-8',
        });
        showToast(`Saved ${filename}`, 'success');
      }
    } catch (e) {
      if (isAbortError(e)) return;
      console.error('Summary CSV export error:', e);
      showToast('Could not export CSV.', 'error');
    } finally {
      setExportingSummary(false);
    }
  };

  const exportSummaryPDF = async (action: 'share' | 'save' = 'save') => {
    if (exportingSummary) return;
    setExportingSummary(true);
    const payload = buildSummaryExportPayload();
    const filename = `Balance_Summary_${payload.dateStr}.pdf`;
    const task = startPdfTask('Balance Summary A4 PDF', 'Preparing staff accounts...');
    try {
      const pdf = await generateSummaryA4Pdf({
        logoSrc: EMBEDDED_LOGO_B64,
        ...payload,
        signal: task.signal,
        onProgress: (pct, detail) => task.update(pct, detail),
      });
      task.throwIfCancelled();
      const blob = pdf.output('blob');
      const dataUri = pdf.output('datauristring');
      task.finish('A4 PDF Ready!');

      if (action === 'share') {
        const res = await shareFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'application/pdf',
          title: 'G4S Imprest Balance Summary',
          text: `G4S Cumilla Branch Imprest Balance Summary (${payload.dateStr})`,
        });
        if (res === 'saved') {
          showToast(`Saved ${filename}`, 'success');
        }
      } else {
        await downloadFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'application/pdf',
        });
        showToast(`Saved ${filename}`, 'success');
      }
    } catch (e) {
      task.finish();
      if (isAbortError(e)) return;
      console.error(e);
      triggerAndroidPrint('printing-summary', filename.replace(/\.pdf$/i, ''));
    } finally {
      setExportingSummary(false);
    }
  };

  const handleSummaryExport = async (action: 'share' | 'print' | 'download') => {
    setSummaryExportAction(action);
    if (action === 'print') {
      triggerAndroidPrint('printing-summary', `Balance_Summary_${getDhakaDate()}`);
      return;
    }
    const mode = action === 'share' ? 'share' : 'save';
    if (summaryExportFormat === 'img') {
      await exportSummaryImage(mode);
    } else if (summaryExportFormat === 'pdf') {
      await exportSummaryPDF(mode);
    } else {
      await exportSummaryCSV(mode);
    }
  };

  const buildLedgerExportPayload = () => {
    const isBangla = !reportData.isMaster;
    const targetStaff = isBangla ? staffData[reportStaffId] : undefined;
    return {
      isBangla,
      targetStaff,
      options: {
        logoSrc: EMBEDDED_LOGO_B64,
        periodStart: isBangla ? formatBrimpDateBn(reportStart) : reportStart,
        periodEnd: isBangla ? formatBrimpDateBn(reportEnd) : reportEnd,
        printDateStr: isBangla ? formatBrimpDateBn(getDhakaDate()) : getDhakaDate(),
        isMaster: reportData.isMaster,
        bangla: isBangla,
        staffMeta: targetStaff
          ? {
              name: targetStaff.name,
              desig: targetStaff.desig || (isBangla ? 'কর্মী' : 'Personnel'),
              phone: isBangla
                ? toBanglaDigits(targetStaff.phone || '-')
                : targetStaff.phone || '-',
            }
          : null,
        openingBalStr: isBangla
          ? formatBrimpCurrencyBn(reportData.openingBal)
          : fmt(reportData.openingBal),
        rows: reportData.rows.map((r) => ({
          date: isBangla ? formatBrimpDateBn(r.date, r.ts) : r.date,
          trxId: getTxnId(r.key),
          col3: isBangla
            ? formatLedgerCellCol3Bn(r)
            : formatLedgerCellCol3(r, reportData.isMaster, staffData[r.staffId]?.desig),
          col4: isBangla
            ? formatLedgerCellCol4Bn(r)
            : formatLedgerCellCol4(r, reportData.isMaster),
          cashIn: r.isInc
            ? isBangla
              ? formatBrimpCurrencyBn(r.amount)
              : fmt(r.amount)
            : '-',
          cashOut: !r.isInc
            ? isBangla
              ? formatBrimpCurrencyBn(r.amount)
              : fmt(r.amount)
            : '-',
          balance: isBangla
            ? formatBrimpCurrencyBn(reportData.isMaster ? r.runCen : r.runInd)
            : fmt(reportData.isMaster ? r.runCen : r.runInd),
        })),
        totalInStr: isBangla
          ? formatBrimpCurrencyBn(reportData.totalIn)
          : fmt(reportData.totalIn),
        totalOutStr: isBangla
          ? formatBrimpCurrencyBn(reportData.totalOut)
          : fmt(reportData.totalOut),
        closingBalStr: isBangla
          ? formatBrimpCurrencyBn(reportData.closingBal)
          : fmt(reportData.closingBal),
      },
    };
  };

  const exportLedgerImage = async (action: 'share' | 'save' = 'share') => {
    if (exportingReport) return;
    setExportingReport(true);
    const { isBangla, targetStaff, options } = buildLedgerExportPayload();
    const filename = `Ledger_Report_${reportStart}_to_${reportEnd}.png`;
    const task = startPdfTask(
      isBangla ? 'ব্যক্তিগত লেজার ছবি' : 'Ledger Statement Image',
      isBangla ? 'ছবি প্রস্তুত হচ্ছে...' : 'Preparing ledger image...'
    );

    try {
      const canvas = await generateLedgerImageCanvas({
        ...options,
        signal: task.signal,
        onProgress: (pct, detail) => task.update(pct, detail),
      });
      task.throwIfCancelled();
      const dataUri = canvas.toDataURL('image/png');
      const blob = await new Promise<Blob | undefined>((resolve) =>
        canvas.toBlob((b) => resolve(b || undefined), 'image/png')
      );
      task.throwIfCancelled();
      task.finish(isBangla ? 'ছবি প্রস্তুত!' : 'Image Ready!');

      if (action === 'share') {
        const res = await shareFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'image/png',
          title: filename,
          text: isBangla
            ? `জি৪এস কুমিল্লা শাখা · ${targetStaff?.name || 'ব্যক্তিগত'} লেজার বিবরণী (${formatBrimpDateBn(reportStart)} থেকে ${formatBrimpDateBn(reportEnd)})`
            : `G4S Cumilla Branch Ledger Statement (${reportStart} to ${reportEnd})`,
        });
        if (res === 'saved') {
          showToast(`Saved ${filename}`, 'success');
        }
      } else {
        await downloadFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'image/png',
        });
        showToast(`Saved ${filename}`, 'success');
      }
    } catch (e) {
      task.finish();
      if (isAbortError(e)) return;
      console.error('Ledger image export error:', e);
      showToast('Could not export ledger image.', 'error');
    } finally {
      setExportingReport(false);
    }
  };

  const exportLedgerCSV = async (action: 'share' | 'save' = 'share') => {
    if (exportingReport) return;
    setExportingReport(true);
    const { isBangla, targetStaff, options } = buildLedgerExportPayload();
    const filename = `Ledger_Report_${reportStart}_to_${reportEnd}.csv`;
    const escapeCsv = (val: unknown) => {
      const s = String(val ?? '').replace(/\r\n/g, ' ').replace(/\n/g, ' ');
      return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    try {
      const header = isBangla
        ? ['তারিখ', 'আইডি', 'উদ্দেশ্য ও মাধ্যম', 'খাত ও মন্তব্য', 'অফিসে জমা', 'উত্তোলন', 'ব্যালেন্স']
        : options.isMaster
        ? ['DATE', 'TRXID', 'PERSONNEL', 'PURPOSE & DETAILS', 'DEPOSIT', 'WITHDRAW', 'C. BALANCE']
        : ['DATE', 'TRXID', 'PURPOSE & MODE', 'DETAILS / COMMENT', 'DEPOSIT', 'WITHDRAW', 'BALANCE'];

      const csvLines: string[] = [
        header.map(escapeCsv).join(','),
        [
          options.periodStart,
          '',
          isBangla ? 'প্রারম্ভিক ব্যালেন্স' : 'Opening Balance',
          '',
          '',
          '',
          options.openingBalStr,
        ]
          .map(escapeCsv)
          .join(','),
        ...options.rows.map((r) =>
          [r.date, r.trxId, r.col3, r.col4, r.cashIn, r.cashOut, r.balance]
            .map(escapeCsv)
            .join(',')
        ),
        [
          '',
          '',
          isBangla ? 'মোট / সমাপনী' : 'Totals / Closing',
          '',
          options.totalInStr,
          options.totalOutStr,
          options.closingBalStr,
        ]
          .map(escapeCsv)
          .join(','),
      ];

      const csvContent = '\uFEFF' + csvLines.join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
      const dataUri = `data:text/csv;charset=utf-8,${encodeURIComponent(csvContent)}`;

      if (action === 'share') {
        const res = await shareFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'text/csv;charset=utf-8',
          title: filename,
          text: isBangla
            ? `জি৪এস কুমিল্লা শাখা · ${targetStaff?.name || 'ব্যক্তিগত'} লেজার CSV (${formatBrimpDateBn(reportStart)} থেকে ${formatBrimpDateBn(reportEnd)})`
            : `G4S Cumilla Branch Ledger CSV (${reportStart} to ${reportEnd})`,
        });
        if (res === 'saved') {
          showToast(`Saved ${filename}`, 'success');
        }
      } else {
        await downloadFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'text/csv;charset=utf-8',
        });
        showToast(`Saved ${filename}`, 'success');
      }
    } catch (e) {
      if (isAbortError(e)) return;
      console.error('Ledger CSV export error:', e);
      showToast('Could not export CSV.', 'error');
    } finally {
      setExportingReport(false);
    }
  };

  const exportLedgerPDF = async (action: 'share' | 'save' = 'save') => {
    if (exportingReport) return;
    setExportingReport(true);
    const { isBangla, targetStaff, options } = buildLedgerExportPayload();
    const filename = `Ledger_Report_${reportStart}_to_${reportEnd}.pdf`;
    const task = startPdfTask(
      isBangla ? 'ব্যক্তিগত লেজার A4 PDF' : 'Ledger Statement A4 PDF',
      isBangla ? 'পৃষ্ঠাসমূহ প্রস্তুত হচ্ছে...' : 'Preparing ledger pages...'
    );

    try {
      const pdf = await generateLedgerA4Pdf({
        ...options,
        signal: task.signal,
        onProgress: (pct, detail) => task.update(pct, detail),
      });
      task.throwIfCancelled();
      const blob = pdf.output('blob');
      const dataUri = pdf.output('datauristring');
      task.finish(isBangla ? 'A4 PDF প্রস্তুত!' : 'A4 PDF Ready!');

      if (action === 'share') {
        const res = await shareFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'application/pdf',
          title: filename,
          text: isBangla
            ? `জি৪এস কুমিল্লা শাখা · ${targetStaff?.name || 'ব্যক্তিগত'} লেজার বিবরণী (${formatBrimpDateBn(reportStart)} থেকে ${formatBrimpDateBn(reportEnd)})`
            : `G4S Cumilla Branch Ledger Statement (${reportStart} to ${reportEnd})`,
        });
        if (res === 'saved') {
          showToast(`Saved ${filename}`, 'success');
        }
      } else {
        await downloadFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'application/pdf',
        });
        showToast(`Saved ${filename}`, 'success');
      }
    } catch (e) {
      task.finish();
      if (isAbortError(e)) return;
      console.error(e);
      triggerAndroidPrint('printing-report', filename.replace(/\.pdf$/i, ''));
    } finally {
      setExportingReport(false);
    }
  };

  const handleReportExport = async (action: 'share' | 'print' | 'download') => {
    setReportExportAction(action);
    if (action === 'print') {
      triggerAndroidPrint(
        'printing-report',
        `Ledger_Report_${reportStart}_to_${reportEnd}`
      );
      return;
    }
    const mode = action === 'share' ? 'share' : 'save';
    if (reportExportFormat === 'img') {
      await exportLedgerImage(mode);
    } else if (reportExportFormat === 'pdf') {
      await exportLedgerPDF(mode);
    } else {
      await exportLedgerCSV(mode);
    }
  };

  const exportOfficerPDF = async (action: 'share' | 'save') => {
    if (!matchedOfficerAccount || exportingOfficerPdf) return;
    setExportingOfficerPdf(true);
    const filename = `Transactions_${matchedOfficerAccount.staffId}_${matchedOfficerAccount.activeMonthKey}.pdf`;
    const activeMonthBn = translateMonthLabelToBn(matchedOfficerAccount.activeMonthLabel);
    const task = startPdfTask(
      'মাসিক বিবরণী A4 PDF',
      `${activeMonthBn} এর বিবরণী প্রস্তুত হচ্ছে...`
    );
    try {
      const pdf = await generateOfficerA4Pdf({
        logoSrc: EMBEDDED_LOGO_B64,
        dateStr: `${activeMonthBn}`,
        periodStart: formatBrimpDateBn(matchedOfficerAccount.monthStartDate),
        periodEnd: formatBrimpDateBn(getDhakaDate()),
        printDateStr: formatBrimpDateBn(getDhakaDate()),
        staffName: matchedOfficerAccount.staff.name,
        desig: matchedOfficerAccount.staff.desig || 'অফিসার',
        openingBalStr: formatBrimpCurrencyBn(matchedOfficerAccount.openingBalance),
        balanceStr: formatBrimpCurrencyBn(matchedOfficerAccount.closingBalance),
        totalInStr: formatBrimpCurrencyBn(matchedOfficerAccount.totalIn),
        totalOutStr: formatBrimpCurrencyBn(matchedOfficerAccount.totalOut),
        bangla: true,
        rows: [...matchedOfficerAccount.logs].reverse().map((r) => ({
          date: formatBrimpDateBn(r.date, r.ts),
          trxId: getTxnId(r.key),
          col3: formatLedgerCellCol3Bn(r),
          col4: formatLedgerCellCol4Bn(r),
          cat: translatePurposeToBn(r.cat),
          note: r.note || '-',
          cashIn: r.type === 'income' ? formatBrimpCurrencyBn(r.amount) : '-',
          cashOut: r.type !== 'income' ? formatBrimpCurrencyBn(r.amount) : '-',
          balance: formatBrimpCurrencyBn(r.runningBal),
        })),
        signal: task.signal,
        onProgress: (pct, detail) => task.update(pct, detail),
      });
      task.throwIfCancelled();
      const blob = pdf.output('blob');
      const dataUri = pdf.output('datauristring');
      task.finish('A4 PDF প্রস্তুত!');

      if (action === 'share') {
        const res = await shareFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'application/pdf',
          title: 'লেনদেনের বিবরণী',
          text: `${matchedOfficerAccount.staff.name} এর লেনদেনের বিবরণী (${activeMonthBn})`,
        });
        if (res === 'saved') showToast(`Saved ${filename}`, 'success');
      } else {
        await downloadFileSmart({
          blob,
          dataUri,
          filename,
          mimeType: 'application/pdf',
        });
        showToast(`Saved ${filename}`, 'success');
      }
    } catch (e) {
      task.finish();
      if (isAbortError(e)) return;
      console.error(e);
      triggerAndroidPrint('printing-summary', filename.replace(/\.pdf$/i, ''));
    } finally {
      setExportingOfficerPdf(false);
    }
  };

  const shareOfficerText = async () => {
    if (!matchedOfficerAccount) return;
    const { text: bnSummary } = getBanglaBalanceSummary(matchedOfficerAccount.balance);
    const { text: bnOpeningSummary } = getBanglaOpeningBalanceSummary(
      matchedOfficerAccount.openingBalance
    );
    const activeMonthBn = translateMonthLabelToBn(matchedOfficerAccount.activeMonthLabel);
    const text = [
      '*জি৪এস কুমিল্লা শাখা · মাসিক লেনদেনের বিবরণী*',
      `নাম: ${matchedOfficerAccount.staff.name}`,
      `মাস: ${activeMonthBn}`,
      bnSummary,
      bnOpeningSummary,
      `মাসের মোট জমা: ${formatBrimpCurrencyBn(matchedOfficerAccount.totalIn)}`,
      `মাসের মোট উত্তোলন: ${formatBrimpCurrencyBn(matchedOfficerAccount.totalOut)}`,
      `সমাপনী ব্যালেন্স: ${formatBrimpCurrencyBn(matchedOfficerAccount.closingBalance)}`,
      `মোট লেনদেন: ${toBanglaDigits(matchedOfficerAccount.logs.length)}টি`,
    ].join('\n');
    try {
      const res = await shareTextSmart('লেনদেনের বিবরণী', text);
      if (res === 'copied') showToast('বিবরণী কপি করা হয়েছে!', 'success');
    } catch {
      showToast('বিবরণী শেয়ার করা যায়নি।', 'error');
    }
  };

  // ==================== FILTERED LISTS & REPORT CALCULATIONS ====================
  const allStaffDirectory = useMemo(() => {
    return sortedStaffKeys.map((id) => {
      const u = staffData[id];
      return { id, u };
    });
  }, [sortedStaffKeys, staffData]);

  const topTxnStaffShortcuts = useMemo(() => {
    const stats = new Map<string, { count: number; lastTs: number }>();
    Object.values(logsMap).forEach((l) => {
      if (!l || !l.staffId) return;
      const prev = stats.get(l.staffId) || { count: 0, lastTs: 0 };
      const ts = Number(l.ts || 0);
      stats.set(l.staffId, {
        count: prev.count + 1,
        lastTs: ts > prev.lastTs ? ts : prev.lastTs,
      });
    });
    return allStaffDirectory
      .map(({ id, u }) => {
        const st = stats.get(id) || { count: 0, lastTs: 0 };
        return { id, u, count: st.count, lastTs: st.lastTs };
      })
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        if (b.lastTs !== a.lastTs) return b.lastTs - a.lastTs;
        return a.u.name.localeCompare(b.u.name);
      })
      .slice(0, 5);
  }, [allStaffDirectory, logsMap]);

  const staffSearchResults = useMemo(() => {
    const q = staffSearchQuery.trim().toLowerCase();
    if (!q) return [];
    return allStaffDirectory.filter(({ u }) =>
      `${u.name} ${u.clockUsername || ''} ${u.desig} ${u.phone}`.toLowerCase().includes(q)
    );
  }, [staffSearchQuery, allStaffDirectory]);

  const usersPageFiltered = useMemo(() => {
    const q = usersSearchQuery.trim().toLowerCase();
    return allStaffDirectory.filter(({ u }) => {
      if (usersBalanceFilter === 'pos' && !(u.balance > 0)) return false;
      if (usersBalanceFilter === 'neg' && !(u.balance < 0)) return false;
      if (usersBalanceFilter === 'zero' && u.balance !== 0) return false;
      if (!q) return true;
      return `${u.name} ${u.clockUsername || ''} ${u.desig} ${u.phone}`
        .toLowerCase()
        .includes(q);
    });
  }, [allStaffDirectory, usersSearchQuery, usersBalanceFilter]);

  const staffMgmtFiltered = useMemo(() => {
    const q = staffMgmtSearch.trim().toLowerCase();
    if (!q) return allStaffDirectory;
    return allStaffDirectory.filter(({ u }) =>
      `${u.name} ${u.clockUsername || ''} ${u.desig} ${u.phone}`
        .toLowerCase()
        .includes(q)
    );
  }, [allStaffDirectory, staffMgmtSearch]);

  const pendingRequests = useMemo(
    () => requestsList.filter((r) => r.status === 'pending'),
    [requestsList]
  );

  const reviewedRequests = useMemo(
    () => requestsList.filter((r) => r.status !== 'pending').slice(0, 15),
    [requestsList]
  );

  const recentLogsFiltered = useMemo(() => {
    return [...logsWithBalData.enriched].reverse().slice(0, recentLogsLimit);
  }, [logsWithBalData.enriched, recentLogsLimit]);

  const historyLogsFiltered = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return [...logsWithBalData.enriched].reverse().filter((l) => {
      if (histStart && l.date < histStart) return false;
      if (histEnd && l.date > histEnd) return false;
      if (histStaffId && l.staffId !== histStaffId) return false;
      if (histTypeFilter !== 'all' && l.type !== histTypeFilter) return false;
      if (!q) return true;
      return `${getTxnId(l.key)} ${l.key} ${l.staffName} ${l.cat} ${l.mode || ''} ${formatBrimpModeLabel(l.mode)} ${l.expenseHead || ''} ${(l.expenseBreakdown || []).map((b) => b.head).join(' ')} ${l.note} ${l.amount}`
        .toLowerCase()
        .includes(q);
    });
  }, [logsWithBalData.enriched, histStart, histEnd, histStaffId, histTypeFilter, histSearch]);

  const historyVisibleLogs = useMemo(() => {
    return historyLogsFiltered.slice(0, histVisibleLimit);
  }, [historyLogsFiltered, histVisibleLimit]);

  const handleLoadMoreHistory = useCallback(async () => {
    const targetLimit = histVisibleLimit + 5;
    if (historyLogsFiltered.length < targetLimit && hasMoreServerLogs) {
      const fetched = await loadMoreLogsFromServer(5);
      if (fetched === 0 && historyLogsFiltered.length <= histVisibleLimit) {
        showToast('All transactions loaded.', 'info');
      }
    }
    setHistVisibleLimit(targetLimit);
  }, [histVisibleLimit, historyLogsFiltered.length, hasMoreServerLogs, loadMoreLogsFromServer, showToast]);

  const historyFilteredStats = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    historyLogsFiltered.forEach((l) => {
      if (l.type === 'income') totalIn += Number(l.amount || 0);
      else totalOut += Number(l.amount || 0);
    });
    return { totalIn, totalOut, net: totalIn - totalOut };
  }, [historyLogsFiltered]);

  const lookupResults = useMemo(() => {
    const val = lookupTrxId.trim().toLowerCase();
    if (!val) return [];
    const exact = logsWithBalData.enriched.filter(
      (l) => getTxnId(l.key).toLowerCase() === val || l.key.toLowerCase() === val
    );
    if (exact.length > 0) return exact;
    return [...logsWithBalData.enriched]
      .reverse()
      .filter((l) =>
        `${getTxnId(l.key)} ${l.key} ${l.staffName} ${l.cat} ${l.mode || ''} ${formatBrimpModeLabel(l.mode)} ${l.expenseHead || ''} ${(l.expenseBreakdown || []).map((b) => b.head).join(' ')} ${l.note} ${l.amount}`
          .toLowerCase()
          .includes(val)
      )
      .slice(0, 20);
  }, [lookupTrxId, logsWithBalData.enriched]);

  const reportData = useMemo(() => {
    const isMaster = !reportStaffId;
    let prevBalIndividual = 0;
    let prevBalCentral = 0;

    // Sort chronologically by date first, then timestamp, so backdated entries keep accurate running balances
    const chronological = [...logsWithBalData.logsList].sort((a, b) => {
      const dateCmp = String(a.date || '').localeCompare(String(b.date || ''));
      if (dateCmp !== 0) return dateCmp;
      return (a.ts || 0) - (b.ts || 0);
    });

    const filtered = chronological.filter((l) => {
      const amt = Number(l.amount || 0);
      if (!isMaster && l.staffId !== reportStaffId) return false;
      if (l.date < reportStart) {
        if (l.type === 'income') {
          if (!isMaster) prevBalIndividual += amt;
          prevBalCentral += amt;
        } else {
          if (!isMaster) prevBalIndividual -= amt;
          prevBalCentral -= amt;
        }
        return false;
      }
      if (l.date > reportEnd) return false;
      return true;
    });

    let runInd = prevBalIndividual;
    let runCen = prevBalCentral;
    let ti = 0;
    let te = 0;

    const rows = filtered.map((l) => {
      const amt = Number(l.amount || 0);
      const isInc = l.type === 'income';
      if (isInc) {
        if (!isMaster) runInd += amt;
        runCen += amt;
        ti += amt;
      } else {
        if (!isMaster) runInd -= amt;
        runCen -= amt;
        te += amt;
      }
      return {
        ...l,
        amount: amt,
        isInc,
        runInd,
        runCen,
      };
    });

    return {
      isMaster,
      openingBal: isMaster ? prevBalCentral : prevBalIndividual,
      rows,
      totalIn: ti,
      totalOut: te,
      closingBal: isMaster ? runCen : runInd,
    };
  }, [logsWithBalData.logsList, reportStaffId, reportStart, reportEnd]);


  return (
    <div id="brimp-root" data-theme={resolvedTheme}>

      <div className="app-shell">
        {/* OFFICER READ-ONLY MY IMPREST BALANCE VIEW */}
        {isOfficerView && (
          <div id="brimp-officer-view" className="page space-y-2 !pb-6">
            <div className="w-full max-w-[780px] mx-auto space-y-2">
              {/* Top Profile & Sync Strip */}
              <div className="flex flex-col items-center justify-center text-center gap-1 px-3 py-2.5 rounded-xl bg-[var(--bg-card)] border-[1.5px] border-[var(--border-strong)]">
                <div className="w-8 h-8 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center shrink-0">
                  <i className="fa-solid fa-wallet text-sm"></i>
                </div>
                <div className="min-w-0 max-w-full">
                  <p className="text-[13.5px] font-extrabold text-[var(--text-primary)] truncate leading-tight">
                    {devUser?.displayName || 'Officer'}
                  </p>
                  <p className="text-[10.5px] font-semibold text-[var(--text-secondary)] mt-0.5 inline-flex items-center justify-center gap-1 max-w-full">
                    <i className="fa-solid fa-id-badge text-[9.5px] text-[var(--accent)] shrink-0"></i>
                    <span className="truncate">
                      {devUser?.personnelCode || devUser?.username || ''}
                      {devUser?.designation ? ` · ${devUser.designation}` : ''}
                    </span>
                  </p>
                </div>
                <span
                  className={`live-sync-indicator shrink-0 ${
                    !isOnline || !firebaseConnected ? 'offline' : ''
                  }`}
                >
                  <span
                    className={`sync-dot ${
                      syncPolling && isOnline && firebaseConnected ? 'polling' : ''
                    }`}
                  ></span>
                  <span>{isOnline && firebaseConnected ? 'Live' : 'Offline'}</span>
                </span>
              </div>

              {matchedOfficerAccount ? (
                <>
                  {/* Always-Bangla Balance Card (replaces old Central Vault Balance card) */}
                  {(() => {
                    const bal = matchedOfficerAccount.balance;
                    const lastTxnDate = matchedOfficerAccount.lastTxnDate;
                    const { text: statementText, tone } = getBanglaBalanceSummary(bal);
                    const isReceivable = tone === 'receivable';
                    const isPayable = tone === 'payable';
                    return (
                      <div
                        className={`px-3.5 py-2.5 rounded-xl border-[1.5px] flex flex-col items-center justify-center text-center gap-1 ${
                          isPayable
                            ? 'bg-[var(--danger-soft)] border-[rgba(220,38,38,0.42)]'
                            : 'bg-[var(--accent-soft)] border-[var(--accent-border)]'
                        }`}
                      >
                        <span
                          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                            isPayable
                              ? 'bg-[var(--bg-card)] border-[rgba(220,38,38,0.38)] text-[var(--danger)]'
                              : 'bg-[var(--bg-card)] border-[var(--accent-border)] text-[var(--accent)]'
                          }`}
                        >
                          <i
                            className={`fa-solid ${
                              isPayable
                                ? 'fa-circle-exclamation'
                                : isReceivable
                                ? 'fa-hand-holding-dollar'
                                : 'fa-scale-balanced'
                            } text-base`}
                          ></i>
                        </span>
                        <div className="min-w-0 max-w-full">
                          <p className="text-[10.5px] font-bold text-[var(--text-secondary)] leading-tight inline-flex items-center justify-center gap-1">
                            <i className="fa-solid fa-landmark text-[9.5px]"></i>
                            <span>অফিসের সাথে সর্বশেষ হিসাব</span>
                          </p>
                          <p
                            className={`text-[14.5px] sm:text-base font-extrabold leading-snug mt-0.5 break-words ${
                              isPayable ? 'text-[var(--danger)]' : 'text-[var(--accent)]'
                            }`}
                          >
                            {statementText}
                          </p>
                          {lastTxnDate && (
                            <p className="text-[10px] font-semibold text-[var(--text-secondary)] mt-0.5 inline-flex items-center justify-center gap-1">
                              <i className="fa-regular fa-calendar-check text-[9.5px]"></i>
                              <span>সর্বশেষ লেনদেন: {toBanglaDigits(lastTxnDate)}</span>
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Primary New Transaction Action & Compact Centered Form */}
                  <div className="max-w-[440px] mx-auto w-full space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowProposalForm((prev) => !prev);
                        setProposalDate(getDhakaDate());
                      }}
                      className={`w-full py-2 px-3 rounded-xl text-[12.5px] font-bold border-[1.5px] flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                        showProposalForm
                          ? 'bg-[var(--bg-card)] border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                          : 'bg-[var(--accent)] border-[var(--accent)] text-white hover:opacity-95'
                      }`}
                    >
                      <i className={`fa-solid ${showProposalForm ? 'fa-xmark' : 'fa-plus'} text-[10.5px]`}></i>
                      <span>
                        {showProposalForm
                          ? 'Close Form · বন্ধ করুন'
                          : 'New Transaction · নতুন লেনদেন'}
                      </span>
                    </button>

                    {/* NEW TRANSACTION PROPOSAL FORM (Shown on Demand) */}
                    {showProposalForm && (() => {
                      const propResolved = resolveHeadAmountsSubmission(
                        proposalAmt,
                        proposalHeadAmounts,
                        proposalExtraHeads
                      );
                      const hasGeneralProp = Number(proposalAmt) > 0;
                      const hasHeadProp =
                        !hasGeneralProp &&
                        Object.values(proposalHeadAmounts).some(
                          (v) => String(v || '').trim() !== '' && Number(v) > 0
                        );
                      const parsedPropAmt = propResolved.total;
                      const projectedBal =
                        proposalType === 'income'
                          ? matchedOfficerAccount.balance + parsedPropAmt
                          : matchedOfficerAccount.balance - parsedPropAmt;
                      const proposalHeadsList = [...BRIMP_DEFAULT_EXPENSE_HEADS, ...proposalExtraHeads];
                      const availableMorePropHeads = BRIMP_MORE_EXPENSE_HEADS.filter(
                        (h) => !proposalHeadsList.some((x) => x.toLowerCase() === h.toLowerCase())
                      );
                      const addPropExtraHead = (rawHead: string) => {
                        const clean = rawHead.trim().slice(0, 80);
                        if (!clean) return;
                        if (
                          clean.toLowerCase() === 'general' ||
                          proposalHeadsList.some((x) => x.toLowerCase() === clean.toLowerCase())
                        ) {
                          showToast('Head already added.', 'info');
                          return;
                        }
                        setProposalExtraHeads((prev) => [...prev, clean]);
                        setProposalCustomHeadName('');
                      };
                      return (
                        <div className="rounded-xl bg-[var(--bg-card)] border-[1.5px] border-[var(--border-strong)] overflow-hidden">
                          {/* Compact Centered Header */}
                          <div className="px-3 pt-2 pb-1.5 text-center bg-[var(--bg-main)] border-b border-[var(--border-strong)] flex flex-col items-center">
                            <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center mb-1">
                              <i className="fa-solid fa-file-invoice-dollar text-xs"></i>
                            </span>
                            <h3 className="text-[13px] font-extrabold tracking-tight text-[var(--text-primary)] leading-tight">
                              New Transaction
                            </h3>
                            <p className="text-[10.5px] font-semibold text-[var(--text-secondary)] mt-0.5 inline-flex items-center justify-center gap-1">
                              <i className="fa-solid fa-user text-[8.5px] text-[var(--accent)]"></i>
                              <span>
                                {matchedOfficerAccount.staff.name}
                                {matchedOfficerAccount.staff.clockUsername
                                  ? ` · ${matchedOfficerAccount.staff.clockUsername}`
                                  : ''}
                              </span>
                            </p>
                            <p className="text-[10px] text-[var(--text-secondary)] mt-0.5 inline-flex items-center justify-center gap-1">
                              {parsedPropAmt > 0 ? (
                                <span className="tabular-nums inline-flex items-center gap-1">
                                  <i className="fa-solid fa-scale-balanced text-[8.5px] text-[var(--accent)]"></i>
                                  <span>
                                    Balance after:{' '}
                                    <strong
                                      className={
                                        projectedBal >= 0
                                          ? 'text-[var(--accent)]'
                                          : 'text-[var(--danger)]'
                                      }
                                    >
                                      {fmt(projectedBal)}
                                    </strong>
                                  </span>
                                </span>
                              ) : (
                                <>
                                  <i className="fa-regular fa-clock text-[8.5px] text-[var(--warning)]"></i>
                                  <span>Stays pending until approved by Developer</span>
                                </>
                              )}
                            </p>
                          </div>

                          <div className="px-2.5 py-2.5 space-y-2">
                            {/* 1. Transaction Type */}
                            <div className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-strong)] space-y-1.5">
                              <span className="text-[10px] font-bold text-[var(--text-secondary)] flex items-center justify-center gap-1">
                                <i className="fa-solid fa-right-left text-[9px] text-[var(--accent)]"></i>
                                <span>Transaction Type</span>
                              </span>
                              <div className="grid grid-cols-2 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setProposalType('income');
                                    if (proposalMode === 'voucher') {
                                      setProposalCat('Voucher');
                                    } else if (!BRIMP_PURPOSES_IN.includes(proposalCat)) {
                                      setProposalCat(BRIMP_PURPOSES_IN[0]);
                                    }
                                  }}
                                  className={`py-1.5 px-1.5 rounded-lg border-[1.5px] text-center flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-all ${
                                    proposalType === 'income'
                                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-bold'
                                      : 'bg-[var(--bg-card)] border-[var(--border-strong)] text-[var(--text-secondary)] font-semibold hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  <span className="text-[11px] leading-tight inline-flex items-center gap-1 whitespace-nowrap">
                                    <i className="fa-solid fa-arrow-down text-[9.5px]"></i>
                                    Deposit to Office
                                  </span>
                                  <span className="text-[9px] opacity-80 leading-tight">অফিসে জমা</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setProposalType('expense');
                                    if (proposalMode === 'voucher') {
                                      setProposalCat('V. Returned');
                                    } else if (!BRIMP_PURPOSES_OUT.includes(proposalCat)) {
                                      setProposalCat(BRIMP_PURPOSES_OUT[0]);
                                    }
                                  }}
                                  className={`py-1.5 px-1.5 rounded-lg border-[1.5px] text-center flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-all ${
                                    proposalType === 'expense'
                                      ? 'bg-[var(--danger-soft)] border-[var(--danger)] text-[var(--danger)] font-bold'
                                      : 'bg-[var(--bg-card)] border-[var(--border-strong)] text-[var(--text-secondary)] font-semibold hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  <span className="text-[11px] leading-tight inline-flex items-center gap-1 whitespace-nowrap">
                                    <i className="fa-solid fa-arrow-up text-[9.5px]"></i>
                                    Withdraw
                                  </span>
                                  <span className="text-[9px] opacity-80 leading-tight">অফিস থেকে উত্তোলন</span>
                                </button>
                              </div>
                            </div>

                            {/* 2. Payment Mode (Segmented Track) */}
                            <div className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-strong)] space-y-1.5">
                              <span className="text-[10px] font-bold text-[var(--text-secondary)] flex items-center justify-center gap-1">
                                <i className="fa-solid fa-credit-card text-[9px] text-[var(--accent)]"></i>
                                <span>Payment Mode</span>
                              </span>
                              <div className="p-0.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-strong)] grid grid-cols-3 gap-0.5">
                                {BRIMP_PAYMENT_MODES.map((m) => (
                                  <button
                                    key={m.value}
                                    type="button"
                                    onClick={() => {
                                      setProposalMode(m.value);
                                      if (m.value === 'voucher') {
                                        setProposalCat(
                                          proposalType === 'income' ? 'Voucher' : 'V. Returned'
                                        );
                                      } else if (
                                        proposalCat === 'Voucher' ||
                                        proposalCat === 'V. Returned'
                                      ) {
                                        setProposalCat(
                                          proposalType === 'income'
                                            ? BRIMP_PURPOSES_IN[0]
                                            : BRIMP_PURPOSES_OUT[0]
                                        );
                                      }
                                    }}
                                    className={`py-1.5 px-1.5 rounded-md text-[10.5px] font-bold border flex items-center justify-center gap-1 cursor-pointer transition-all whitespace-nowrap ${
                                      proposalMode === m.value
                                        ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                                        : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                    }`}
                                  >
                                    <i className={`fa-solid ${m.icon} text-[9.5px]`}></i>
                                    <span>{m.label}</span>
                                  </button>
                                ))}
                              </div>
                            </div>

                            {/* 3. Purpose & Date */}
                            <div className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-strong)] grid grid-cols-2 gap-2">
                              <div className={`space-y-1 ${proposalCat === 'Others' ? 'col-span-2' : ''}`}>
                                <label className="text-[10px] font-bold text-[var(--text-secondary)] flex items-center justify-center gap-1">
                                  <i className="fa-solid fa-tag text-[9px] text-[var(--accent)]"></i>
                                  <span>Purpose</span>
                                </label>
                                <select
                                  value={proposalCat}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setProposalCat(val);
                                    if (val !== 'Others') setProposalCustomPurpose('');
                                  }}
                                  className="form-select !py-1.5 !px-2 !text-[11.5px] !text-center !rounded-lg !border-[var(--border-strong)] !bg-[var(--bg-card)]"
                                >
                                  {(proposalType === 'income' ? BRIMP_PURPOSES_IN : BRIMP_PURPOSES_OUT).map(
                                    (p) => (
                                      <option key={p} value={p}>
                                        {p}
                                      </option>
                                    )
                                  )}
                                </select>
                                {proposalCat === 'Others' && (
                                  <input
                                    type="text"
                                    maxLength={100}
                                    placeholder="Write what purpose..."
                                    value={proposalCustomPurpose}
                                    onChange={(e) => setProposalCustomPurpose(e.target.value)}
                                    className="form-input !py-1.5 !px-2 !text-[11.5px] !text-center !rounded-lg !border-[var(--border-strong)] !bg-[var(--bg-card)] mt-1"
                                    autoFocus
                                  />
                                )}
                              </div>
                              <div className={`space-y-1 ${proposalCat === 'Others' ? 'col-span-2' : ''}`}>
                                <label className="text-[10px] font-bold text-[var(--text-secondary)] flex items-center justify-center gap-1">
                                  <i className="fa-regular fa-calendar text-[9px] text-[var(--accent)]"></i>
                                  <span>Date *</span>
                                </label>
                                <input
                                  type="date"
                                  required
                                  value={proposalDate}
                                  onChange={(e) => setProposalDate(e.target.value)}
                                  className="form-input !py-1.5 !px-2 !text-[11.5px] !text-center tabular-nums !rounded-lg !border-[var(--border-strong)] !bg-[var(--bg-card)]"
                                />
                              </div>
                            </div>

                            {/* 4. Amount / Cost Heads */}
                            <div className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-strong)] space-y-2">
                              {!hasHeadProp && (
                                <div className="space-y-1.5">
                                  <label className="text-[10px] font-bold text-[var(--text-secondary)] flex items-center justify-center gap-1">
                                    <i className="fa-solid fa-bangladeshi-taka-sign text-[9px] text-[var(--accent)]"></i>
                                    <span>Amount (BDT)</span>
                                  </label>
                                  <input
                                    type="number"
                                    inputMode="decimal"
                                    min="0"
                                    placeholder="0.00"
                                    value={proposalAmt}
                                    onChange={(e) => setProposalAmt(e.target.value)}
                                    className="w-full text-xl font-extrabold text-center tabular-nums py-1.5 px-2.5 bg-[var(--bg-card)] border-[1.5px] border-[var(--accent-border)] focus:border-[var(--accent)] rounded-lg text-[var(--accent)] outline-none placeholder:text-[rgba(16,185,129,0.28)] transition-colors"
                                  />
                                  <div className="flex flex-wrap justify-center gap-1">
                                    {[500, 1000, 2000, 5000].map((quickAmt) => (
                                      <button
                                        key={quickAmt}
                                        type="button"
                                        onClick={() =>
                                          setProposalAmt((prev) =>
                                            String((Number(prev) || 0) + quickAmt)
                                          )
                                        }
                                        className="px-2 py-0.5 rounded-md text-[10px] font-bold border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer transition-colors tabular-nums"
                                      >
                                        +{quickAmt.toLocaleString('en-BD')}
                                      </button>
                                    ))}
                                    {proposalAmt && (
                                      <button
                                        type="button"
                                        onClick={() => setProposalAmt('')}
                                        className="px-2 py-0.5 rounded-md text-[10px] font-bold border border-[rgba(220,38,38,0.38)] bg-[var(--danger-soft)] text-[var(--danger)] cursor-pointer inline-flex items-center gap-1"
                                      >
                                        <i className="fa-solid fa-eraser text-[8.5px]"></i>
                                        <span>Clear</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}

                              {!hasGeneralProp && (
                                <div className={hasHeadProp ? 'space-y-1.5' : 'pt-1.5 border-t border-dashed border-[var(--border-strong)] space-y-1.5'}>
                                  <div className="flex items-center justify-center gap-2">
                                    <span className="text-[10px] font-bold text-[var(--text-secondary)] inline-flex items-center gap-1">
                                      <i className="fa-solid fa-layer-group text-[9px] text-[var(--accent)]"></i>
                                      <span>{hasHeadProp ? 'Cost Heads (BDT)' : 'Or split by Cost Head'}</span>
                                    </span>
                                    {hasHeadProp && (
                                      <button
                                        type="button"
                                        onClick={() => setProposalHeadAmounts({})}
                                        className="text-[9.5px] font-bold text-[var(--danger)] hover:underline cursor-pointer inline-flex items-center gap-0.5"
                                      >
                                        <i className="fa-solid fa-eraser text-[8.5px]"></i>
                                        <span>Clear</span>
                                      </button>
                                    )}
                                  </div>
                                  <div className="rounded-lg bg-[var(--bg-card)] border border-[var(--border-strong)] divide-y divide-[var(--border-color)] px-2">
                                    {proposalHeadsList.map((head) => {
                                      const isExtra = !BRIMP_DEFAULT_EXPENSE_HEADS.includes(head);
                                      return (
                                        <div key={head} className="flex items-center gap-1.5 py-1">
                                          <i className="fa-solid fa-circle-dot text-[7px] text-[var(--accent)] shrink-0"></i>
                                          <span className="flex-1 text-[11px] font-semibold text-[var(--text-primary)] truncate">
                                            {head}
                                          </span>
                                          <input
                                            type="number"
                                            inputMode="decimal"
                                            min="0"
                                            placeholder="0.00"
                                            value={proposalHeadAmounts[head] || ''}
                                            onChange={(e) =>
                                              setProposalHeadAmounts((prev) => ({
                                                ...prev,
                                                [head]: e.target.value,
                                              }))
                                            }
                                            className="form-input !w-24 !py-1 !px-2 !text-[11px] text-right tabular-nums !rounded-md !border-[var(--border-strong)] !bg-[var(--bg-main)]"
                                          />
                                          {isExtra && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setProposalExtraHeads((prev) => prev.filter((x) => x !== head));
                                                setProposalHeadAmounts((prev) => {
                                                  const next = { ...prev };
                                                  delete next[head];
                                                  return next;
                                                });
                                              }}
                                              className="w-5 h-5 rounded-md border border-[rgba(220,38,38,0.28)] text-[var(--danger)] hover:bg-[var(--danger-soft)] flex items-center justify-center text-[9.5px] shrink-0 cursor-pointer"
                                              aria-label={`Remove ${head}`}
                                            >
                                              <i className="fa-solid fa-xmark"></i>
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => setProposalShowAddHead((prev) => !prev)}
                                    className="w-full py-1 px-2 rounded-lg border border-dashed border-[var(--accent-border)] bg-[var(--bg-card)] text-[10px] font-bold text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer flex items-center justify-center gap-1 transition-colors"
                                  >
                                    <i
                                      className={`fa-solid ${proposalShowAddHead ? 'fa-chevron-up' : 'fa-plus'} text-[8.5px]`}
                                    ></i>
                                    <span>{proposalShowAddHead ? 'Hide More Heads' : 'Add More Head'}</span>
                                  </button>

                                  {proposalShowAddHead && (
                                    <div className="p-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-strong)] space-y-1.5">
                                      {availableMorePropHeads.length > 0 && (
                                        <div className="flex flex-wrap justify-center gap-1">
                                          {availableMorePropHeads.map((h) => (
                                            <button
                                              key={h}
                                              type="button"
                                              onClick={() => addPropExtraHead(h)}
                                              className="px-2 py-0.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-main)] text-[9.5px] font-semibold text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
                                            >
                                              + {h}
                                            </button>
                                          ))}
                                        </div>
                                      )}
                                      <div className="flex gap-1.5">
                                        <input
                                          type="text"
                                          placeholder="Custom head name..."
                                          value={proposalCustomHeadName}
                                          onChange={(e) => setProposalCustomHeadName(e.target.value)}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              e.preventDefault();
                                              addPropExtraHead(proposalCustomHeadName);
                                            }
                                          }}
                                          className="form-input !py-1 !px-2 !text-[11px] !rounded-md !border-[var(--border-strong)] !bg-[var(--bg-main)] flex-1"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => addPropExtraHead(proposalCustomHeadName)}
                                          className="px-2.5 py-1 rounded-md border border-[var(--accent)] bg-[var(--accent)] text-white text-[10.5px] font-bold cursor-pointer shrink-0 inline-flex items-center gap-1"
                                        >
                                          <i className="fa-solid fa-plus text-[9px]"></i>
                                          <span>Add</span>
                                        </button>
                                      </div>
                                    </div>
                                  )}

                                  {parsedPropAmt > 0 && (
                                    <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[11.5px] font-bold">
                                      <span className="text-[var(--text-secondary)] inline-flex items-center gap-1">
                                        <i className="fa-solid fa-calculator text-[9.5px] text-[var(--accent)]"></i>
                                        <span>Total</span>
                                      </span>
                                      <span className="text-[var(--accent)] tabular-nums">
                                        {fmt(parsedPropAmt)}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* 5. Reference / Comment */}
                            <div className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-strong)] space-y-1">
                              <label className="text-[10px] font-bold text-[var(--text-secondary)] flex items-center justify-center gap-1">
                                <i className="fa-regular fa-comment-dots text-[9px] text-[var(--accent)]"></i>
                                <span>Reference / Comment</span>
                              </label>
                              <textarea
                                placeholder="Optional note for approval..."
                                value={proposalNote}
                                onChange={(e) => setProposalNote(e.target.value)}
                                className="form-input h-10 resize-none !py-1.5 !px-2.5 !text-[11.5px] text-center placeholder:text-center !rounded-lg !border-[var(--border-strong)] !bg-[var(--bg-card)]"
                              ></textarea>
                            </div>

                            <button
                              type="button"
                              onClick={handleSubmitProposal}
                              disabled={submittingProposal}
                              className="btn-action !py-2 !text-xs !rounded-lg border-[1.5px] border-[var(--accent)]"
                            >
                              <i className="fa-solid fa-paper-plane text-[10.5px]"></i>
                              <span>
                                {submittingProposal
                                  ? 'Submitting Request...'
                                  : 'Submit for Approval'}
                              </span>
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Pending / Recent Requests (only shown when user has requests) */}
                  {matchedOfficerAccount.myRequests.length > 0 && (
                    <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border-[1.5px] border-[var(--border-strong)] space-y-2">
                      <div className="flex flex-col items-center text-center gap-1 pb-1.5 border-b border-[var(--border-color)]">
                        <span className="w-6 h-6 rounded-lg bg-[rgba(245,158,11,0.12)] border border-[rgba(245,158,11,0.4)] text-[var(--warning)] flex items-center justify-center text-[10.5px]">
                          <i className="fa-solid fa-hourglass-half"></i>
                        </span>
                        <h3 className="text-[12px] font-extrabold text-[var(--text-primary)] tracking-tight">
                          আমার আবেদনসমূহ ({toBanglaDigits(matchedOfficerAccount.myRequests.length)})
                        </h3>
                      </div>
                      <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-0.5">
                        {matchedOfficerAccount.myRequests.map((req) => {
                          const isIn = req.type === 'income';
                          const statusBadge =
                            req.status === 'approved'
                              ? {
                                  text: 'অনুমোদিত · সংরক্ষিত',
                                  icon: 'fa-circle-check',
                                  iconBox: 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]',
                                  cls: 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]',
                                }
                              : req.status === 'rejected'
                              ? {
                                  text: 'বাতিল',
                                  icon: 'fa-circle-xmark',
                                  iconBox: 'bg-[var(--danger-soft)] border-[rgba(220,38,38,0.35)] text-[var(--danger)]',
                                  cls: 'bg-[var(--danger-soft)] border-[rgba(220,38,38,0.35)] text-[var(--danger)]',
                                }
                              : {
                                  text: 'অনুমোদনের অপেক্ষায়',
                                  icon: 'fa-clock',
                                  iconBox: 'bg-[rgba(245,158,11,0.12)] border-[rgba(245,158,11,0.4)] text-[var(--warning)]',
                                  cls: 'bg-[rgba(245,158,11,0.12)] border-[rgba(245,158,11,0.4)] text-[var(--warning)]',
                                };
                          const modeBn = formatBrimpModeBn(req.mode);
                          const headBn = translateExpenseHeadToBn(req.expenseHead);
                          return (
                            <div
                              key={req.id}
                              className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-strong)] flex items-start justify-between gap-2"
                            >
                              <span
                                className={`w-7 h-7 rounded-md border flex items-center justify-center shrink-0 mt-0.5 ${statusBadge.iconBox}`}
                              >
                                <i className={`fa-solid ${statusBadge.icon} text-[11px]`}></i>
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span
                                    className={`px-2 py-0.5 rounded border text-[9.5px] font-bold ${statusBadge.cls}`}
                                  >
                                    {statusBadge.text}
                                  </span>
                                  <span className="text-[10px] font-semibold text-[var(--text-secondary)]">
                                    {toBanglaDigits(req.date)}
                                  </span>
                                  {modeBn && (
                                    <span className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-strong)] text-[9.5px] font-bold text-[var(--text-primary)]">
                                      {modeBn}
                                    </span>
                                  )}
                                  <span className="text-[10.5px] font-bold text-[var(--text-primary)]">
                                    · {req.cat ? translatePurposeToBn(req.cat) : isIn ? 'অফিসে জমা' : 'অফিস থেকে উত্তোলন'}
                                  </span>
                                  {headBn && !(req.expenseBreakdown && req.expenseBreakdown.length > 0) && (
                                    <span className="text-[10px] font-semibold text-[var(--text-secondary)]">
                                      · {headBn}
                                    </span>
                                  )}
                                </div>
                                {req.expenseBreakdown && req.expenseBreakdown.length > 0 && (
                                  <div className="flex flex-wrap gap-1 mt-1">
                                    {req.expenseBreakdown.map((b, idx) => (
                                      <span
                                        key={`${req.id}-b-${idx}`}
                                        className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-strong)] text-[9.5px] font-semibold text-[var(--text-primary)] tabular-nums"
                                      >
                                        {translateExpenseHeadToBn(b.head)}: {formatBrimpCurrencyBn(b.amount)}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                {req.note && (
                                  <p className="text-[11px] text-[var(--text-secondary)] mt-1 break-words">
                                    {req.note}
                                  </p>
                                )}
                                {req.reviewNote && (
                                  <p className="text-[10.5px] text-[var(--danger)] font-semibold mt-1 break-words">
                                    অ্যাডমিনের মন্তব্য: {req.reviewNote}
                                  </p>
                                )}
                                {req.approvedTxnId && (
                                  <p className="text-[10px] font-mono text-[var(--accent)] mt-0.5">
                                    অনুমোদিত আইডি: {getTxnId(req.approvedTxnId)}
                                  </p>
                                )}
                              </div>
                              <div className="text-right shrink-0 flex flex-col items-end gap-1">
                                <span
                                  className={`text-xs font-extrabold tabular-nums ${
                                    isIn ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                                  }`}
                                >
                                  {isIn ? '+' : '-'}
                                  {formatBrimpCurrencyBn(req.amount)}
                                </span>
                                {req.status === 'pending' && (
                                  <button
                                    type="button"
                                    onClick={() => handleWithdrawRequest(req)}
                                    className="px-2 py-0.5 rounded text-[10px] font-bold border border-[rgba(220,38,38,0.28)] bg-[var(--danger-soft)] text-[var(--danger)] cursor-pointer"
                                  >
                                    বাতিল করুন
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Recent Transactions (3 initially, +3 per Load More up to last full month) */}
                  <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border-[1.5px] border-[var(--border-strong)] space-y-2">
                    <div className="flex flex-col items-center justify-center text-center gap-0.5 pb-1.5 border-b border-[var(--border-color)]">
                      <span className="w-6 h-6 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center text-[10.5px]">
                        <i className="fa-solid fa-clock-rotate-left"></i>
                      </span>
                      <h3 className="text-[13px] font-extrabold text-[var(--text-primary)] tracking-tight">
                        সাম্প্রতিক লেনদেন
                      </h3>
                      <span className="text-[10px] font-semibold text-[var(--text-secondary)] inline-flex items-center justify-center gap-1">
                        <i className="fa-regular fa-calendar text-[9px]"></i>
                        <span>{translateMonthLabelToBn(matchedOfficerAccount.lastMonthLabel)} থেকে</span>
                      </span>
                    </div>

                    {(() => {
                      const allRecent = matchedOfficerAccount.recentWindowLogs;
                      if (allRecent.length === 0) {
                        return (
                          <div className="py-4 flex flex-col items-center justify-center text-center gap-1.5 text-[11.5px] font-semibold text-[var(--text-secondary)]">
                            <span className="w-8 h-8 rounded-full bg-[var(--bg-main)] border border-[var(--border-strong)] text-[var(--text-secondary)] flex items-center justify-center">
                              <i className="fa-solid fa-receipt text-xs opacity-75"></i>
                            </span>
                            <span>
                              {translateMonthLabelToBn(matchedOfficerAccount.lastMonthLabel)} থেকে কোনো লেনদেন পাওয়া যায়নি।
                            </span>
                          </div>
                        );
                      }

                      const visibleLogs = allRecent.slice(0, officerTxnVisibleLimit);
                      const remainingCount = Math.max(0, allRecent.length - visibleLogs.length);
                      const nextBatch = Math.min(3, remainingCount);

                      return (
                        <div className="space-y-1.5">
                          {visibleLogs.map((l) => {
                            const isIn = l.type === 'income';
                            const modeBn = formatBrimpModeBn(l.mode);
                            const headBn = translateExpenseHeadToBn(l.expenseHead);
                            return (
                              <div
                                key={l.key}
                                className={`txn-showcase-card ${
                                  isIn ? 'txn-income' : 'txn-expense'
                                } p-2.5 flex items-start justify-between gap-2.5`}
                              >
                                <div className="flex items-start gap-2.5 min-w-0">
                                  <span
                                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border mt-0.5 ${
                                      isIn
                                        ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                                        : 'bg-[var(--danger-soft)] border-[rgba(220,38,38,0.28)] text-[var(--danger)]'
                                    }`}
                                  >
                                    <i
                                      className={`fa-solid ${
                                        isIn ? 'fa-arrow-down-long' : 'fa-arrow-up-long'
                                      } text-xs`}
                                    ></i>
                                  </span>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="text-xs font-extrabold text-[var(--text-primary)]">
                                        {l.cat ? translatePurposeToBn(l.cat) : isIn ? 'অফিসে জমা' : 'অফিস থেকে উত্তোলন'}
                                      </span>
                                      {modeBn && (
                                        <span className="px-1.5 py-0.5 rounded border border-[var(--border-strong)] bg-[var(--bg-card)] text-[9.5px] font-bold text-[var(--text-primary)]">
                                          {modeBn}
                                        </span>
                                      )}
                                      {headBn && !(l.expenseBreakdown && l.expenseBreakdown.length > 0) && (
                                        <span className="px-1.5 py-0.5 rounded border border-[var(--border-color)] bg-[var(--bg-main)] text-[9.5px] font-semibold text-[var(--text-secondary)]">
                                          {headBn}
                                        </span>
                                      )}
                                      <span
                                        className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold inline-flex items-center gap-1 ${
                                          isIn
                                            ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                                            : 'bg-[var(--danger-soft)] border-[rgba(220,38,38,0.28)] text-[var(--danger)]'
                                        }`}
                                      >
                                        {isIn ? 'অফিসে জমা' : 'উত্তোলন'}
                                      </span>
                                    </div>
                                    {l.expenseBreakdown && l.expenseBreakdown.length > 0 && (
                                      <div className="flex flex-wrap gap-1 mt-1">
                                        {l.expenseBreakdown.map((b, idx) => (
                                          <span
                                            key={`${l.key}-b-${idx}`}
                                            className="px-1.5 py-0.5 rounded border border-[var(--border-strong)] bg-[var(--bg-card)] text-[9.5px] font-semibold text-[var(--text-primary)] tabular-nums"
                                          >
                                            {translateExpenseHeadToBn(b.head)}: {formatBrimpCurrencyBn(b.amount)}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                    {l.note && (
                                      <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 break-words flex items-start gap-1">
                                        <i className="fa-regular fa-comment-dots text-[var(--accent)] text-[10px] mt-0.5 shrink-0"></i>
                                        <span>{l.note}</span>
                                      </p>
                                    )}
                                    <p className="text-[10px] text-[var(--text-secondary)] mt-1 flex items-center gap-1.5 flex-wrap">
                                      <span className="inline-flex items-center gap-1">
                                        <i className="fa-regular fa-calendar text-[9px]"></i>
                                        {toBanglaDigits(l.date)}
                                      </span>
                                      <span>·</span>
                                      <span className="inline-flex items-center gap-0.5 font-mono">
                                        <i className="fa-solid fa-hashtag text-[8.5px] text-[var(--accent)]"></i>
                                        {getTxnId(l.key)}
                                      </span>
                                    </p>
                                  </div>
                                </div>
                                <div className="text-right shrink-0 flex flex-col items-end gap-1">
                                  <p
                                    className={`text-sm font-extrabold tabular-nums ${
                                      isIn ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                                    }`}
                                  >
                                    {isIn ? '+' : '-'}
                                    {formatBrimpCurrencyBn(l.amount)}
                                  </p>
                                  <p className="text-[10px] text-[var(--text-secondary)]">
                                    ব্যালেন্স: {formatBrimpCurrencyBn(l.runningBal)}
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCurrentMemoData({
                                        ...l,
                                        sb: l.runningBal,
                                      });
                                      setMemoModalOpen(true);
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
                                  >
                                    <i className="fa-solid fa-receipt text-[9px]"></i>
                                    <span>মেমো</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}

                          <div className="pt-1 flex flex-col items-center gap-1.5">
                            {remainingCount > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setOfficerTxnVisibleLimit((prev) =>
                                    Math.min(prev + 3, allRecent.length)
                                  )
                                }
                                className="w-full py-2.5 px-3 rounded-xl text-xs font-bold border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer inline-flex items-center justify-center gap-1.5"
                              >
                                <i className="fa-solid fa-angles-down text-[10px]"></i>
                                <span>আরও {toBanglaDigits(nextBatch)}টি দেখুন</span>
                              </button>
                            )}
                            <p className="text-[10.5px] font-semibold text-[var(--text-secondary)]">
                              মোট {toBanglaDigits(allRecent.length)}টির মধ্যে {toBanglaDigits(visibleLogs.length)}টি দেখানো হচ্ছে ({translateMonthLabelToBn(matchedOfficerAccount.lastMonthLabel)} থেকে)
                            </p>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {/* OFF-SCREEN A4 PERSONAL IMPREST STATEMENT (PDF / Print Only) */}
                  <div className="summary-pdf-stage" aria-hidden="true">
                    <div
                      id="summary-pdf-content"
                      className="p-8 text-[10px] w-[794px] min-h-[1122px] box-border relative font-sans overflow-hidden bg-white flex flex-col"
                    >
                      <img
                        src={EMBEDDED_LOGO_B64}
                        alt=""
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          top: '50%',
                          left: '50%',
                          transform: 'translate(-50%, -50%)',
                          width: '260px',
                          height: 'auto',
                          opacity: 0.035,
                          pointerEvents: 'none',
                          zIndex: 0,
                        }}
                      />
                      <div className="relative z-10 flex-1 flex flex-col">
                        <div className="text-center mb-4 border-b border-slate-400 pb-3">
                          <div className="inline-flex items-center justify-center gap-3 text-left">
                            <img
                              src={EMBEDDED_LOGO_B64}
                              alt="G4S Logo"
                              className="h-10 w-auto object-contain shrink-0"
                            />
                            <div className="leading-tight">
                              <h1 className="font-black text-sm text-slate-900">
                                জি৪এস কুমিল্লা শাখা · ইমপ্রেস্ট
                              </h1>
                              <p className="font-semibold text-slate-700 text-[9.5px] mt-0.5">
                                ৪৪/এ, জজ কোর্ট রোড, কুমিল্লা -৩৫০০
                              </p>
                            </div>
                          </div>
                          <h2 className="font-extrabold text-[13px] text-slate-900 mt-3">
                            হিসাব ও লেনদেনের বিবরণী
                          </h2>
                          <p className="text-[10px] text-slate-800 mt-0.5 font-semibold">
                            মাস: {translateMonthLabelToBn(matchedOfficerAccount.activeMonthLabel)} · তারিখ: {formatBrimpDateBn(getDhakaDate())}
                          </p>
                        </div>

                        <div className="mb-4 p-4 border border-slate-300 rounded-lg bg-slate-50 text-slate-900 flex justify-between items-start">
                          <div>
                            <h2 className="text-xs font-black text-slate-900">
                              {matchedOfficerAccount.staff.name}
                            </h2>
                            <p className="text-[9px] font-bold text-slate-700 mt-0.5">
                              {matchedOfficerAccount.staff.desig || 'অফিসার'}
                              {matchedOfficerAccount.staff.clockUsername
                                ? ` · ${matchedOfficerAccount.staff.clockUsername}`
                                : ''}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-[9px] font-bold text-slate-700">বর্তমান ব্যালেন্স</p>
                            <p className="text-xs font-black text-blue-700">
                              {formatBrimpCurrencyBn(matchedOfficerAccount.balance)}
                            </p>
                          </div>
                        </div>

                        <table className="w-full border-collapse border border-slate-300">
                          <thead>
                            <tr className="bg-slate-200 text-[8.5px] text-slate-900 border-b border-slate-300">
                              <th className="p-2 border border-slate-300 text-left">তারিখ</th>
                              <th className="p-2 border border-slate-300 text-left">আইডি</th>
                              <th className="p-2 border border-slate-300 text-left">উদ্দেশ্য ও মাধ্যম</th>
                              <th className="p-2 border border-slate-300 text-left">খাত ও মন্তব্য</th>
                              <th className="p-2 border border-slate-300 text-right">অফিসে জমা</th>
                              <th className="p-2 border border-slate-300 text-right">উত্তোলন</th>
                              <th className="p-2 border border-slate-300 text-right">ব্যালেন্স</th>
                            </tr>
                          </thead>
                          <tbody className="text-slate-900">
                            <tr className="text-[9px] bg-slate-50 font-semibold">
                              <td className="p-2 border border-slate-300 text-slate-800">
                                {formatBrimpDateBn(matchedOfficerAccount.monthStartDate)}
                              </td>
                              <td className="p-2 border border-slate-300 text-slate-800 font-mono">প্রারম্ভিক</td>
                              <td className="p-2 border border-slate-300 text-slate-800">প্রারম্ভিক ব্যালেন্স</td>
                              <td className="p-2 border border-slate-300 text-slate-700">
                                {translateMonthLabelToBn(matchedOfficerAccount.activeMonthLabel)} মাসের পূর্ববর্তী জের
                              </td>
                              <td className="p-2 border border-slate-300 text-right text-slate-500">-</td>
                              <td className="p-2 border border-slate-300 text-right text-slate-500">-</td>
                              <td className="p-2 border border-slate-300 text-right font-bold text-slate-900">
                                {formatBrimpCurrencyBn(matchedOfficerAccount.openingBalance)}
                              </td>
                            </tr>
                            {[...matchedOfficerAccount.logs].reverse().map((r) => {
                              const isInc = r.type === 'income';
                              return (
                                <tr key={r.key} className="text-[9px]">
                                  <td className="p-2 border border-slate-300 text-slate-800">
                                    {formatBrimpDateBn(r.date, r.ts)}
                                  </td>
                                  <td className="p-2 border border-slate-300 text-slate-800 font-mono">
                                    {getTxnId(r.key)}
                                  </td>
                                  <td className="p-2 border border-slate-300 text-slate-900 whitespace-pre-line">
                                    {formatLedgerCellCol3Bn(r)}
                                  </td>
                                  <td className="p-2 border border-slate-300 text-slate-800 whitespace-pre-line">
                                    {formatLedgerCellCol4Bn(r)}
                                  </td>
                                  <td className="p-2 border border-slate-300 text-right text-teal-700 font-semibold">
                                    {isInc ? formatBrimpCurrencyBn(r.amount) : '-'}
                                  </td>
                                  <td className="p-2 border border-slate-300 text-right text-rose-700 font-semibold">
                                    {!isInc ? formatBrimpCurrencyBn(r.amount) : '-'}
                                  </td>
                                  <td className="p-2 border border-slate-300 text-right font-bold text-blue-700">
                                    {formatBrimpCurrencyBn(r.runningBal)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>

                        <div className="mt-5 border-t-2 border-slate-400 pt-3 text-right space-y-1">
                          <p className="text-[10px] font-bold text-slate-800">
                            প্রারম্ভিক ব্যালেন্স: <span className="text-slate-900">{formatBrimpCurrencyBn(matchedOfficerAccount.openingBalance)}</span>
                          </p>
                          <p className="text-[10px] font-bold text-slate-800">
                            মোট অফিসে জমা: <span className="text-teal-700">{formatBrimpCurrencyBn(matchedOfficerAccount.totalIn)}</span>
                          </p>
                          <p className="text-[10px] font-bold text-slate-800">
                            মোট অফিস থেকে উত্তোলন: <span className="text-rose-700">{formatBrimpCurrencyBn(matchedOfficerAccount.totalOut)}</span>
                          </p>
                          <p className="text-xs font-black text-slate-900 bg-slate-200 rounded px-3 py-1.5 mt-1 inline-block">
                            সমাপনী ব্যালেন্স: <span className="text-blue-700">{formatBrimpCurrencyBn(matchedOfficerAccount.closingBalance)}</span>
                          </p>
                        </div>

                        <div className="mt-auto pt-8">
                          <div className="border-t border-slate-300 pt-4 flex items-center gap-3.5 text-left">
                            {dashboardQrUrl && (
                              <img
                                src={dashboardQrUrl}
                                alt="G4S Cumilla Dashboard QR Code"
                                className="w-[62px] h-[62px] rounded border border-slate-400 bg-white p-1 shrink-0 object-contain"
                              />
                            )}
                            <div className="leading-snug space-y-0.5">
                              <p className="text-[9.5px] font-bold text-slate-900">
                                লাইভ বিস্তারিত দেখতে স্ক্যান বা ভিজিট করুন:
                              </p>
                              <p className="text-[9.5px] font-bold text-blue-700 underline">
                                {DASHBOARD_LIVE_URL}
                              </p>
                              <p className="text-[8.5px] font-semibold text-slate-700">
                                এই রসিদটি জি৪এস কুমিল্লা ইমপ্রেস্ট সিস্টেম থেকে তৈরি।
                              </p>
                              <p className="text-[8.5px] font-bold text-slate-900">
                                প্রিন্টের তারিখ: {formatBrimpDateBn(getDhakaDate())}
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="p-4 rounded-2xl bg-[var(--bg-card)] border-[1.5px] border-[var(--border-strong)] text-center space-y-2">
                  <div className="w-11 h-11 rounded-xl bg-[rgba(245,158,11,0.12)] border border-[rgba(245,158,11,0.38)] text-[var(--warning)] flex items-center justify-center mx-auto">
                    <i className="fa-solid fa-link-slash text-lg"></i>
                  </div>
                  <h3 className="text-[15px] font-extrabold text-[var(--text-primary)]">
                    Imprest Account Not Linked Yet
                  </h3>
                  <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed max-w-sm mx-auto">
                    No matching petty cash ledger was found for your dashboard login. Ask the Developer to add your matching UID shown below inside BRIMP Staff Management.
                  </p>
                  <div className="p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-strong)] text-center text-xs space-y-1 max-w-xs mx-auto">
                    <p className="inline-flex items-center justify-center gap-1.5 w-full">
                      <i className="fa-solid fa-user text-[10px] text-[var(--accent)]"></i>
                      <span className="font-bold text-[var(--text-secondary)]">Name:</span>
                      <span className="font-extrabold text-[var(--text-primary)]">
                        {devUser?.displayName || '—'}
                      </span>
                    </p>
                    <p className="inline-flex items-center justify-center gap-1.5 w-full">
                      <i className="fa-solid fa-id-card text-[10px] text-[var(--accent)]"></i>
                      <span className="font-bold text-[var(--text-secondary)]">UID:</span>
                      <span className="font-mono font-bold text-[var(--text-primary)]">
                        {devUser?.personnelCode || devUser?.username || '—'}
                      </span>
                    </p>
                    <p className="inline-flex items-center justify-center gap-1.5 w-full">
                      <i className="fa-solid fa-phone text-[10px] text-[var(--accent)]"></i>
                      <span className="font-bold text-[var(--text-secondary)]">Phone:</span>
                      <span className="font-mono font-bold text-[var(--text-primary)]">
                        {devUser?.phone || 'Not set'}
                      </span>
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ACCESS GUARD (Logged out) */}
        {!canReadVault && (
          <div id="brimp-access-guard" className="page relative w-full py-10">
            <div className="w-full max-w-[400px] mx-auto bg-[var(--bg-card)] border border-[var(--border-color)] px-6 py-8 rounded-[28px] shadow-[0_20px_50px_-12px_rgba(15,23,42,0.12)] text-center relative overflow-hidden">
              <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-[#10b981] via-[#0ea5e9] to-[#10b981]"></div>
              <div className="w-16 h-16 bg-white rounded-2xl mx-auto flex items-center justify-center mb-4 border border-[rgba(16,185,129,0.25)] p-2.5">
                <img
                  src={EMBEDDED_LOGO_B64}
                  alt="G4S Logo"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[rgba(239,68,68,0.1)] border border-[rgba(239,68,68,0.2)] mb-2">
                <i className="fa-solid fa-lock text-[9px] text-[var(--danger)]"></i>
                <span className="text-[9px] font-extrabold text-[var(--danger)] uppercase tracking-widest">
                  Login Required
                </span>
              </div>
              <h2 className="text-[18px] font-extrabold tracking-tight text-[var(--text-primary)] leading-snug">
                Sign In to View Imprest
              </h2>
              <p className="text-xs font-medium text-[var(--text-secondary)] mt-1.5 leading-relaxed">
                Use your dashboard login to access BRIMP (Developer) or view your personal imprest balance (Officers).
              </p>
            </div>
          </div>
        )}

        {/* DASHBOARD PAGE */}
        {isLoggedIn && activePage === 'dashboard-page' && (
          <div id="dashboard-page" className="page">
            {/* Compact Minimal Central Vault & Monthly Cashflow Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 mb-2.5">
              {(() => {
                const displayBal =
                  logsWithBalData.centralBalance === 0
                    ? 0
                    : -logsWithBalData.centralBalance;
                const statusNote =
                  displayBal > 0
                    ? 'You have advanced'
                    : displayBal < 0
                    ? 'You owe'
                    : 'Balanced';
                return (
                  <div className="md:col-span-2 brimp-vault-hero px-4 py-4 flex flex-col items-center justify-center text-center gap-2">
                    <div className="inline-flex items-center justify-center gap-2">
                      <span className="brimp-vault-icon">
                        <i className="fa-solid fa-building-columns text-xs"></i>
                      </span>
                      <span className="text-[13px] font-bold brimp-vault-title leading-none">
                        Central Balance
                      </span>
                    </div>

                    <h2
                      className={`text-[26px] sm:text-[29px] font-extrabold tracking-tight tabular-nums leading-none ${
                        displayBal < 0
                          ? 'text-[var(--danger)]'
                          : 'brimp-vault-amount'
                      }`}
                      id="cb-display"
                    >
                      {displayBal < 0 ? '-' : '+'}BDT{' '}
                      {Math.abs(displayBal).toLocaleString('en-BD', {
                        minimumFractionDigits: 2,
                      })}
                    </h2>

                    <span
                      className={`brimp-vault-badge ${
                        displayBal < 0 ? 'is-due' : ''
                      }`}
                    >
                      {statusNote}
                    </span>
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 md:grid-cols-1 gap-2.5">
                <div className="brimp-stat-in px-3.5 py-2.5 rounded-[12px] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[10.5px] font-semibold text-[var(--text-secondary)] block truncate">
                      In · অফিসে জমা
                    </span>
                    <p
                      className="text-[15.5px] font-extrabold text-[var(--accent)] tabular-nums leading-tight mt-0.5 whitespace-nowrap"
                      id="month-received"
                    >
                      {fmt(logsWithBalData.monthlyIn)}
                    </p>
                  </div>
                  <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center shrink-0">
                    <i className="fa-solid fa-arrow-down-long text-[11px]"></i>
                  </span>
                </div>

                <div className="brimp-stat-out px-3.5 py-2.5 rounded-[12px] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[10.5px] font-semibold text-[var(--text-secondary)] block truncate">
                      Out · উত্তোলন
                    </span>
                    <p
                      className="text-[15.5px] font-extrabold text-[var(--danger)] tabular-nums leading-tight mt-0.5 whitespace-nowrap"
                      id="month-advanced"
                    >
                      {fmt(logsWithBalData.monthlyOut)}
                    </p>
                  </div>
                  <span className="w-7 h-7 rounded-lg bg-[var(--danger-soft)] border border-[rgba(220,38,38,0.28)] text-[var(--danger)] flex items-center justify-center shrink-0">
                    <i className="fa-solid fa-arrow-up-long text-[11px]"></i>
                  </span>
                </div>
              </div>
            </div>

            {/* Minimal Quick Actions (Post Transaction is in the bottom + button; History is in All below) */}
            <div className="brimp-quick-strip" role="navigation" aria-label="BRIMP Quick Actions">
              <button
                type="button"
                onClick={() => showPage('users-page')}
                className="brimp-quick-btn"
              >
                <i className="fa-solid fa-users"></i>
                <span>Balances</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined') {
                    window.location.hash = '#tools-brimp-menu';
                  }
                }}
                className="brimp-quick-btn"
              >
                <i className="fa-solid fa-table-cells-large"></i>
                <span>All Menus</span>
              </button>
            </div>

            {/* PENDING TRANSACTION REQUESTS FROM OFFICERS / ADMINS (DEVELOPER APPROVAL QUEUE) */}
            {(pendingRequests.length > 0 || reviewedRequests.length > 0) && (
              <div className="mb-2.5 p-3 rounded-[14px] bg-[var(--bg-card)] border border-[var(--border-strong)] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-6 h-6 rounded-md flex items-center justify-center text-[11px] shrink-0 border ${
                        pendingRequests.length > 0
                          ? 'bg-[rgba(245,158,11,0.14)] border-[rgba(245,158,11,0.35)] text-[var(--warning)]'
                          : 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                      }`}
                    >
                      <i className="fa-solid fa-inbox"></i>
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-xs sm:text-[13px] font-extrabold text-[var(--text-primary)] truncate">
                        Transaction Requests
                        {pendingRequests.length > 0
                          ? ` (${pendingRequests.length} Pending)`
                          : ''}
                      </h3>
                      <p className="text-[10.5px] text-[var(--text-secondary)] truncate">
                        Proposed by linked Officers &amp; Admins · Approve to save permanently
                      </p>
                    </div>
                  </div>
                  {reviewedRequests.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowReviewedRequests((prev) => !prev)}
                      className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer shrink-0"
                    >
                      {showReviewedRequests
                        ? 'Hide History'
                        : `History (${reviewedRequests.length})`}
                    </button>
                  )}
                </div>

                {pendingRequests.length > 0 && (
                  <div className="space-y-2">
                    {pendingRequests.map((req) => {
                      const isIn = req.type === 'income';
                      const targetStaff = staffData[req.staffId];
                      const curBal = Number(targetStaff?.balance || 0);
                      const projected = isIn
                        ? curBal + Number(req.amount || 0)
                        : curBal - Number(req.amount || 0);
                      const busy = processingRequestId === req.id;

                      return (
                        <div
                          key={req.id}
                          className="p-3 rounded-xl bg-[var(--bg-main)] border border-[rgba(245,158,11,0.38)] space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="px-1.5 py-0.5 rounded bg-[rgba(245,158,11,0.14)] text-[var(--warning)] text-[9.5px] font-extrabold uppercase">
                                  Pending
                                </span>
                                <span className="text-[11px] font-extrabold text-[var(--text-primary)] truncate">
                                  {req.requesterName}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] font-mono text-[9.5px] font-bold">
                                  {req.requesterCode}
                                </span>
                                <span className="text-[10px] text-[var(--text-secondary)] font-semibold uppercase">
                                  · {req.requesterRole}
                                </span>
                              </div>
                              <p className="text-[11px] font-semibold text-[var(--text-secondary)] mt-1">
                                Account:{' '}
                                <strong className="text-[var(--text-primary)]">
                                  {targetStaff?.name || req.staffName}
                                </strong>{' '}
                                · {req.date}
                                {req.mode ? ` · ${formatBrimpModeLabel(req.mode)}` : ''} ·{' '}
                                {req.cat || 'TRX'}
                                {req.expenseHead && !(req.expenseBreakdown && req.expenseBreakdown.length > 0)
                                  ? ` · ${req.expenseHead}`
                                  : ''}
                              </p>
                              {req.expenseBreakdown && req.expenseBreakdown.length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {req.expenseBreakdown.map((b, idx) => (
                                    <span
                                      key={`${req.id}-pb-${idx}`}
                                      className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-strong)] text-[9.5px] font-semibold text-[var(--text-primary)] tabular-nums"
                                    >
                                      {b.head}: {fmt(b.amount)}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {req.note && (
                                <p className="text-[11px] text-[var(--text-secondary)] mt-1 break-words">
                                  <i className="fa-regular fa-comment-dots text-[var(--accent)] mr-1"></i>
                                  {req.note}
                                </p>
                              )}
                            </div>
                            <div className="text-right shrink-0">
                              <p
                                className={`text-sm font-extrabold tabular-nums ${
                                  isIn ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                                }`}
                              >
                                {isIn ? '+' : '-'} {fmt(req.amount)}
                              </p>
                              <p className="text-[10px] font-bold text-[var(--text-secondary)]">
                                {isIn ? 'Deposit to Office' : 'Withdraw from Office'}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-color)]">
                            <label className="text-[10.5px] font-bold text-[var(--text-secondary)] shrink-0">
                              {req.expenseBreakdown && req.expenseBreakdown.length > 0
                                ? 'Override Head:'
                                : 'Expense Head:'}
                            </label>
                            <select
                              value={
                                approveExpenseHeadByReq[req.id] ??
                                (req.expenseBreakdown && req.expenseBreakdown.length > 0
                                  ? ''
                                  : req.expenseHead ?? '')
                              }
                              onChange={(e) =>
                                setApproveExpenseHeadByReq((prev) => ({
                                  ...prev,
                                  [req.id]: e.target.value,
                                }))
                              }
                              className="form-select !py-1 !px-2 !text-[11px] !w-auto min-w-[160px] flex-1 max-w-[260px]"
                            >
                              <option value="">
                                {req.expenseBreakdown && req.expenseBreakdown.length > 0
                                  ? '— Keep Submitted Breakdown —'
                                  : '— None / Optional —'}
                              </option>
                              {BRIMP_EXPENSE_HEADS.map((h) => (
                                <option key={h} value={h}>
                                  {h}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-color)]">
                            <span className="text-[10.5px] font-mono text-[var(--text-secondary)]">
                              Bal: {fmt(curBal)} →{' '}
                              <strong
                                className={
                                  projected >= 0 ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                                }
                              >
                                {fmt(projected)}
                              </strong>
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={Boolean(processingRequestId)}
                                onClick={() => {
                                  setRejectTarget(req);
                                  setRejectReason('');
                                }}
                                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border border-[rgba(220,38,38,0.28)] bg-[var(--danger-soft)] text-[var(--danger)] cursor-pointer"
                              >
                                <i className="fa-solid fa-xmark mr-1"></i>
                                Reject
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(processingRequestId)}
                                onClick={() => handleApproveRequest(req)}
                                className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-[var(--accent)] text-white cursor-pointer inline-flex items-center gap-1"
                              >
                                <i className="fa-solid fa-check"></i>
                                <span>{busy ? 'Saving...' : 'Approve & Save'}</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {showReviewedRequests && reviewedRequests.length > 0 && (
                  <div className="pt-2 border-t border-[var(--border-color)] space-y-1.5 max-h-[240px] overflow-y-auto pr-1">
                    {reviewedRequests.map((req) => {
                      const isApp = req.status === 'approved';
                      return (
                        <div
                          key={req.id}
                          className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold uppercase mr-1.5 ${
                                isApp
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                  : 'bg-[var(--danger-soft)] text-[var(--danger)]'
                              }`}
                            >
                              {req.status}
                            </span>
                            <span className="font-bold text-[var(--text-primary)]">
                              {req.staffName}
                            </span>{' '}
                            <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                              (@{req.requesterCode} · {req.date})
                            </span>
                            {req.reviewNote && (
                              <span className="block text-[10px] text-[var(--text-secondary)] mt-0.5">
                                Note: {req.reviewNote}
                              </span>
                            )}
                          </div>
                          <span
                            className={`font-extrabold tabular-nums shrink-0 ${
                              req.type === 'income'
                                ? 'text-[var(--accent)]'
                                : 'text-[var(--danger)]'
                            }`}
                          >
                            {req.type === 'income' ? '+' : '-'} {fmt(req.amount)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Compact Collapsible Last Transaction */}
            <div className="mb-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setRecentLogsOpen((prev) => !prev)}
                className="flex-1 flex items-center justify-between font-bold text-[var(--text-primary)] px-3.5 py-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-[12.5px] outline-none cursor-pointer transition-colors hover:border-[var(--accent)]"
              >
                <span className="flex items-center gap-2">
                  <i className="fa-solid fa-clock-rotate-left text-[var(--accent)] text-xs"></i>
                  <span>
                    {recentLogsLimit === 1
                      ? 'Last Transaction'
                      : `Recent Transactions · ${recentLogsFiltered.length}`}
                  </span>
                </span>
                <i
                  id="recent-logs-icon"
                  className={`fa-solid fa-chevron-down text-[var(--text-secondary)] text-[10px] transition-transform duration-200 ${
                    recentLogsOpen ? 'rotate-180 text-[var(--accent)]' : ''
                  }`}
                ></i>
              </button>
              <button
                type="button"
                onClick={() => showPage('history-page')}
                className="px-3 py-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-[11.5px] font-bold text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                All ({logsWithBalData.enriched.length}
                {hasMoreServerLogs ? '+' : ''})
              </button>
            </div>

            {recentLogsOpen && (
              <div id="recent-logs" className="space-y-2.5">
                {recentLogsFiltered.length === 0 ? (
                  <div className="bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-[14px] py-8 px-4 text-center">
                    <i className="fa-solid fa-receipt text-lg text-[var(--text-secondary)] mb-2 block"></i>
                    <p className="text-[var(--text-secondary)] text-xs font-semibold">
                      No transactions yet
                    </p>
                  </div>
                ) : (
                  recentLogsFiltered.map((l) => {
                    const isInc = l.type === 'income';
                    const u = staffData[l.staffId];
                    return (
                      <div
                        key={l.key}
                        className={`txn-showcase-card ${
                          isInc ? 'txn-income' : 'txn-expense'
                        }`}
                      >
                        <div className="px-3.5 py-2 bg-[var(--bg-main)] border-b border-[var(--border-color)] flex items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-1.5 text-[var(--text-secondary)] font-medium min-w-0 truncate">
                            <span className="font-mono font-bold text-[var(--text-primary)] inline-flex items-center gap-0.5">
                              <i className="fa-solid fa-hashtag text-[9px] text-[var(--accent)]"></i>
                              {getTxnId(l.key)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1">
                              <i className="fa-regular fa-calendar text-[9.5px]"></i>
                              {l.date}
                            </span>
                          </div>
                          <span
                            className={`font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                              isInc ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                            }`}
                          >
                            <i
                              className={`fa-solid ${
                                isInc ? 'fa-circle-arrow-down' : 'fa-circle-arrow-up'
                              } text-[10px]`}
                            ></i>
                            {isInc ? 'অফিসে জমা' : 'উত্তোলন'}
                          </span>
                        </div>

                        <div className="p-3">
                          <div className="flex justify-between items-center gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                                  isInc
                                    ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                                    : 'bg-[var(--danger-soft)] border-[rgba(220,38,38,0.28)] text-[var(--danger)]'
                                }`}
                              >
                                <i
                                  className={`fa-solid ${
                                    isInc ? 'fa-arrow-down-long' : 'fa-arrow-up-long'
                                  } text-xs`}
                                ></i>
                              </span>
                              <div className="min-w-0">
                                <h4 className="text-[13.5px] font-bold text-[var(--text-primary)] leading-snug truncate">
                                  {l.staffName}
                                </h4>
                                <p className="text-[11px] font-medium text-[var(--text-secondary)] truncate">
                                  {u ? u.desig : 'Personnel'}
                                  {l.mode ? ` · ${formatBrimpModeLabel(l.mode)}` : ''} ·{' '}
                                  {l.cat || 'TRX'}
                                  {l.expenseHead ? ` · ${l.expenseHead}` : ''}
                                </p>
                              </div>
                            </div>
                            <p
                              className={`text-[15px] font-extrabold tabular-nums whitespace-nowrap shrink-0 ${
                                isInc ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                              }`}
                            >
                              {isInc ? '+' : '-'} {fmt(l.amount)}
                            </p>
                          </div>

                          {l.note && (
                            <p className="mt-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-main)] border border-[var(--border-color)] text-[11.5px] text-[var(--text-secondary)] leading-snug flex items-start gap-1.5">
                              <i className="fa-regular fa-comment-dots text-[var(--accent)] text-[11px] mt-0.5 shrink-0"></i>
                              <span>{l.note}</span>
                            </p>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 mt-2.5 pt-2 border-t border-[var(--border-color)] text-[11px]">
                            <div className="flex items-center gap-3 text-[var(--text-secondary)] tabular-nums">
                              <span className="inline-flex items-center gap-1">
                                <i className="fa-solid fa-user-check text-[9.5px] text-[var(--accent-secondary)]"></i>
                                Ind:{' '}
                                <strong className="text-[var(--text-primary)]">
                                  {fmt(l.sb)}
                                </strong>
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <i className="fa-solid fa-building-columns text-[9.5px] text-[var(--accent)]"></i>
                                Vault:{' '}
                                <strong className="text-[var(--text-primary)]">
                                  {fmt(l.cb)}
                                </strong>
                              </span>
                            </div>
                            <button
                              onClick={() => {
                                setCurrentMemoData(l);
                                setMemoModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] hover:border-[var(--accent)] transition-colors cursor-pointer"
                            >
                              <i className="fa-solid fa-share-nodes text-[10px]"></i>
                              <span>Memo</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                {recentLogsLimit < 10 &&
                  (logsWithBalData.enriched.length > recentLogsFiltered.length ||
                    (recentLogsLimit === 5 && hasMoreServerLogs)) && (() => {
                    const nextLimit: 5 | 10 = recentLogsLimit === 1 ? 5 : 10;
                    return (
                      <button
                        type="button"
                        disabled={loadingMoreLogs}
                        onClick={async () => {
                          if (
                            nextLimit === 10 &&
                            logsWithBalData.enriched.length < 10 &&
                            hasMoreServerLogs
                          ) {
                            await loadMoreLogsFromServer(5);
                          }
                          setRecentLogsLimit(nextLimit);
                        }}
                        className="w-full py-2.5 px-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-[12px] font-bold text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                      >
                        <i
                          className={`fa-solid ${
                            loadingMoreLogs ? 'fa-spinner fa-spin' : 'fa-angles-down'
                          } text-[11px]`}
                        ></i>
                        <span>
                          {loadingMoreLogs
                            ? 'Loading from server...'
                            : recentLogsLimit === 1
                            ? 'Recent Transactions'
                            : 'Load More'}
                        </span>
                      </button>
                    );
                  })()}
              </div>
            )}
          </div>
        )}

        {/* NEW ENTRY PAGE */}
        {isLoggedIn && activePage === 'entry-page' && (
          <div id="entry-page" className="page">
            <div className="max-w-[440px] mx-auto w-full rounded-xl bg-[var(--bg-card)] border-[1.5px] border-[var(--border-strong)] overflow-hidden mb-4">
              {/* Compact Centered Header */}
              <div className="px-3 pt-2 pb-1.5 text-center bg-[var(--bg-main)] border-b border-[var(--border-strong)] flex flex-col items-center">
                <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center mb-1">
                  <i className="fa-solid fa-file-invoice-dollar text-xs"></i>
                </span>
                <h2 className="text-[13px] font-extrabold tracking-tight text-[var(--text-primary)] leading-tight">
                  New Transaction
                </h2>
                <p className="text-[10px] text-[var(--text-secondary)] mt-0.5 inline-flex items-center justify-center gap-1">
                  <i className="fa-solid fa-bolt text-[8.5px] text-[var(--accent)]"></i>
                  <span>Post a direct deposit or withdrawal entry</span>
                </p>
              </div>

              <div className="px-2.5 py-2.5 space-y-2">
                {/* 1. Transaction With (User) */}
                <div className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-strong)] space-y-1.5">
                  <div className="flex items-center justify-center gap-1.5">
                    <label
                      htmlFor="staff-search"
                      className="text-[10px] font-bold text-[var(--text-secondary)] inline-flex items-center gap-1"
                    >
                      <i className="fa-solid fa-user-check text-[9px] text-[var(--accent)]"></i>
                      <span>Transaction With</span>
                    </label>
                    <span className="text-[var(--border-strong)]" aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => setShowStaffBrowse((prev) => !prev)}
                      className="text-[10px] font-bold text-[var(--accent)] hover:underline cursor-pointer whitespace-nowrap inline-flex items-center gap-1"
                    >
                      <i className={`fa-solid ${showStaffBrowse ? 'fa-chevron-up' : 'fa-users'} text-[8.5px]`}></i>
                      <span>
                        {showStaffBrowse
                          ? 'Hide List'
                          : `Browse All (${allStaffDirectory.length})`}
                      </span>
                    </button>
                  </div>

                  {!selectedStaff && (
                    <div className="relative">
                      <i className="fa-solid fa-magnifying-glass absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] text-[10px]"></i>
                      <input
                        id="staff-search"
                        type="text"
                        placeholder="Search by name, UID, or phone..."
                        value={staffSearchQuery}
                        onChange={(e) => {
                          setStaffSearchQuery(e.target.value);
                          if (e.target.value.trim()) setShowStaffBrowse(false);
                        }}
                        className="form-input !pl-7 !py-1.5 !text-[11.5px] !rounded-lg !border-[var(--border-strong)] !bg-[var(--bg-card)]"
                      />
                    </div>
                  )}

                  {!selectedStaff &&
                    !staffSearchQuery.trim() &&
                    !showStaffBrowse &&
                    topTxnStaffShortcuts.length > 0 && (
                      <div className="flex flex-wrap justify-center items-center gap-1">
                        {topTxnStaffShortcuts.map(({ id, u }) => (
                          <button
                            key={id}
                            type="button"
                            title={u.desig ? `${u.name} · ${u.desig}` : u.name}
                            onClick={() => {
                              setSelectedStaff({ id, name: u.name });
                              setStaffSearchQuery('');
                              setShowStaffBrowse(false);
                            }}
                            className="px-2 py-0.5 rounded-md border text-[10px] leading-tight cursor-pointer transition-colors inline-flex items-center gap-1 max-w-full bg-[var(--bg-card)] border-[var(--border-strong)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] font-semibold"
                          >
                            <i className="fa-solid fa-user text-[8px] text-[var(--accent)] shrink-0"></i>
                            <span className="truncate max-w-[115px]">{u.name}</span>
                            {u.desig && (
                              <span className="text-[9px] opacity-70 truncate max-w-[75px]">
                                · {u.desig}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}

                  {(staffSearchQuery.trim().length > 0 || showStaffBrowse) && (
                    <div
                      id="search-results"
                      className="max-h-48 overflow-y-auto bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-lg divide-y divide-[var(--border-color)]"
                    >
                      {(staffSearchQuery.trim().length > 0 ? staffSearchResults : allStaffDirectory).length ===
                      0 ? (
                        <p className="p-3 text-center text-[10.5px] text-[var(--text-secondary)] font-semibold inline-flex items-center justify-center gap-1.5 w-full">
                          <i className="fa-solid fa-circle-info text-[10px] opacity-75"></i>
                          <span>No matching staff found</span>
                        </p>
                      ) : (
                        (staffSearchQuery.trim().length > 0
                          ? staffSearchResults
                          : allStaffDirectory
                        ).map(({ id, u }) => (
                          <div
                            key={id}
                            onClick={() => {
                              setSelectedStaff({ id, name: u.name });
                              setStaffSearchQuery('');
                              setShowStaffBrowse(false);
                            }}
                            className="search-item flex items-center justify-between gap-2 !py-1.5 !px-2.5"
                          >
                            <div className="min-w-0 flex items-center gap-2">
                              <span className="w-6 h-6 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center shrink-0 text-[9.5px]">
                                <i className="fa-solid fa-user"></i>
                              </span>
                              <div className="min-w-0">
                                <p className="text-[11.5px] font-bold text-[var(--text-primary)] truncate">
                                  {u.name}
                                </p>
                                <p className="text-[9.5px] text-[var(--text-secondary)] truncate">
                                  {u.desig || 'Staff'}
                                  {u.clockUsername ? ` · ${u.clockUsername}` : ''}
                                </p>
                              </div>
                            </div>
                            <span
                              className={`text-[10.5px] font-bold tabular-nums shrink-0 ${
                                u.balance >= 0 ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                              }`}
                            >
                              {fmt(u.balance)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {selectedStaff && (() => {
                    const curStaff = staffData[selectedStaff.id];
                    const curBal = Number(curStaff?.balance || 0);
                    const parsedAmt = resolveHeadAmountsSubmission(
                      entryAmt,
                      entryHeadAmounts,
                      entryExtraHeads
                    ).total;
                    const projected =
                      entryType === 'income' ? curBal + parsedAmt : curBal - parsedAmt;
                    return (
                      <div
                        id="selected-staff-view"
                        className="relative px-3 py-2 bg-[var(--accent-soft)] border-[1.5px] border-[var(--accent-border)] rounded-lg text-center"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedStaff(null)}
                          className="absolute right-2 top-2 w-5 h-5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--danger)] hover:text-[var(--danger)] transition-colors cursor-pointer flex items-center justify-center"
                          aria-label="Clear selected staff"
                        >
                          <i className="fa-solid fa-xmark text-[10px]"></i>
                        </button>
                        <p
                          id="sel-name"
                          className="text-[12px] font-extrabold text-[var(--accent)] truncate px-6 inline-flex items-center justify-center gap-1 max-w-full"
                        >
                          <i className="fa-solid fa-user text-[9.5px] shrink-0"></i>
                          <span className="truncate">{selectedStaff.name}</span>
                        </p>
                        <p
                          id="sel-id"
                          className="text-[9.5px] font-semibold text-[var(--text-secondary)] mt-0.5 truncate"
                        >
                          {curStaff?.desig || 'Staff'}
                          {curStaff?.clockUsername ? ` · ${curStaff.clockUsername}` : ''}
                        </p>
                        <div className="flex items-center justify-center gap-2.5 pt-1 mt-1 border-t border-[var(--accent-border)] text-[10px] tabular-nums">
                          <span className="text-[var(--text-secondary)] font-semibold">
                            Current{' '}
                            <strong
                              className={
                                curBal >= 0 ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                              }
                            >
                              {fmt(curBal)}
                            </strong>
                          </span>
                          {parsedAmt > 0 && (
                            <>
                              <span className="text-[var(--accent-border)]" aria-hidden="true">→</span>
                              <span className="text-[var(--text-secondary)] font-semibold">
                                New{' '}
                                <strong
                                  className={
                                    projected >= 0 ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                                  }
                                >
                                  {fmt(projected)}
                                </strong>
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* 2. Transaction Type */}
                <div className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-strong)] space-y-1.5">
                  <span className="text-[10px] font-bold text-[var(--text-secondary)] flex items-center justify-center gap-1">
                    <i className="fa-solid fa-right-left text-[9px] text-[var(--accent)]"></i>
                    <span>Transaction Type</span>
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEntryType('income');
                        if (entryMode === 'voucher') {
                          setEntryCat('Voucher');
                        } else if (!BRIMP_PURPOSES_IN.includes(entryCat)) {
                          setEntryCat(BRIMP_PURPOSES_IN[0]);
                        }
                      }}
                      id="ti"
                      className={`py-1.5 px-1.5 rounded-lg border-[1.5px] text-center flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${
                        entryType === 'income'
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-bold'
                          : 'bg-[var(--bg-card)] border-[var(--border-strong)] text-[var(--text-secondary)] font-semibold hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="text-[11px] leading-tight inline-flex items-center gap-1 whitespace-nowrap">
                        <i className="fa-solid fa-arrow-down text-[9.5px]"></i>
                        Deposit to Office
                      </span>
                      <span className="text-[9px] opacity-80 leading-tight">অফিসে জমা</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEntryType('expense');
                        if (entryMode === 'voucher') {
                          setEntryCat('V. Returned');
                        } else if (!BRIMP_PURPOSES_OUT.includes(entryCat)) {
                          setEntryCat(BRIMP_PURPOSES_OUT[0]);
                        }
                      }}
                      id="te"
                      className={`py-1.5 px-1.5 rounded-lg border-[1.5px] text-center flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${
                        entryType === 'expense'
                          ? 'bg-[var(--danger-soft)] border-[var(--danger)] text-[var(--danger)] font-bold'
                          : 'bg-[var(--bg-card)] border-[var(--border-strong)] text-[var(--text-secondary)] font-semibold hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="text-[11px] leading-tight inline-flex items-center gap-1 whitespace-nowrap">
                        <i className="fa-solid fa-arrow-up text-[9.5px]"></i>
                        Withdraw
                      </span>
                      <span className="text-[9px] opacity-80 leading-tight">অফিস থেকে উত্তোলন</span>
                    </button>
                  </div>
                </div>

                {/* 3. Payment Mode (Segmented Track) */}
                <div className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-strong)] space-y-1.5">
                  <span className="text-[10px] font-bold text-[var(--text-secondary)] flex items-center justify-center gap-1">
                    <i className="fa-solid fa-credit-card text-[9px] text-[var(--accent)]"></i>
                    <span>Payment Mode</span>
                  </span>
                  <div className="p-0.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-strong)] grid grid-cols-3 gap-0.5">
                    {BRIMP_PAYMENT_MODES.map((m) => (
                      <button
                        key={m.value}
                        type="button"
                        onClick={() => {
                          setEntryMode(m.value);
                          if (m.value === 'voucher') {
                            setEntryCat(
                              entryType === 'income' ? 'Voucher' : 'V. Returned'
                            );
                          } else if (
                            entryCat === 'Voucher' ||
                            entryCat === 'V. Returned'
                          ) {
                            setEntryCat(
                              entryType === 'income' ? BRIMP_PURPOSES_IN[0] : BRIMP_PURPOSES_OUT[0]
                            );
                          }
                        }}
                        className={`py-1.5 px-1.5 rounded-md text-[10.5px] font-bold border flex items-center justify-center gap-1 cursor-pointer transition-all whitespace-nowrap ${
                          entryMode === m.value
                            ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                            : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <i className={`fa-solid ${m.icon} text-[9.5px]`}></i>
                        <span>{m.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 4. Purpose & Date */}
                <div className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-strong)] grid grid-cols-2 gap-2">
                  <div className={`space-y-1 ${entryCat === 'Others' ? 'col-span-2' : ''}`}>
                    <label
                      htmlFor="m-cat"
                      className="text-[10px] font-bold text-[var(--text-secondary)] flex items-center justify-center gap-1"
                    >
                      <i className="fa-solid fa-tag text-[9px] text-[var(--accent)]"></i>
                      <span>Purpose</span>
                    </label>
                    <select
                      id="m-cat"
                      value={entryCat}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEntryCat(val);
                        if (val !== 'Others') setEntryCustomPurpose('');
                      }}
                      className="form-select !py-1.5 !px-2 !text-[11.5px] !text-center !rounded-lg !border-[var(--border-strong)] !bg-[var(--bg-card)]"
                    >
                      {(entryType === 'income' ? BRIMP_PURPOSES_IN : BRIMP_PURPOSES_OUT).map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                    {entryCat === 'Others' && (
                      <input
                        id="m-cat-custom"
                        type="text"
                        maxLength={100}
                        placeholder="Write what purpose..."
                        value={entryCustomPurpose}
                        onChange={(e) => setEntryCustomPurpose(e.target.value)}
                        className="form-input !py-1.5 !px-2 !text-[11.5px] !text-center !rounded-lg !border-[var(--border-strong)] !bg-[var(--bg-card)] mt-1"
                        autoFocus
                      />
                    )}
                  </div>
                  <div className={`space-y-1 ${entryCat === 'Others' ? 'col-span-2' : ''}`}>
                    <label
                      htmlFor="m-date"
                      className="text-[10px] font-bold text-[var(--text-secondary)] flex items-center justify-center gap-1"
                    >
                      <i className="fa-regular fa-calendar text-[9px] text-[var(--accent)]"></i>
                      <span>Date *</span>
                    </label>
                    <input
                      id="m-date"
                      type="date"
                      required
                      value={entryDate}
                      onChange={(e) => setEntryDate(e.target.value)}
                      className="form-input !py-1.5 !px-2 !text-[11.5px] !text-center tabular-nums !rounded-lg !border-[var(--border-strong)] !bg-[var(--bg-card)]"
                    />
                  </div>
                </div>

                {/* 5. General Amount & Cost Heads */}
                {(() => {
                  const hasGeneralEntry = Number(entryAmt) > 0;
                  const hasHeadEntry =
                    !hasGeneralEntry &&
                    Object.values(entryHeadAmounts).some(
                      (v) => String(v || '').trim() !== '' && Number(v) > 0
                    );
                  const entryResolved = resolveHeadAmountsSubmission(
                    entryAmt,
                    entryHeadAmounts,
                    entryExtraHeads
                  );
                  const entryHeadsList = [...BRIMP_DEFAULT_EXPENSE_HEADS, ...entryExtraHeads];
                  const availableMoreEntryHeads = BRIMP_MORE_EXPENSE_HEADS.filter(
                    (h) => !entryHeadsList.some((x) => x.toLowerCase() === h.toLowerCase())
                  );
                  const addEntryExtraHead = (rawHead: string) => {
                    const clean = rawHead.trim().slice(0, 80);
                    if (!clean) return;
                    if (
                      clean.toLowerCase() === 'general' ||
                      entryHeadsList.some((x) => x.toLowerCase() === clean.toLowerCase())
                    ) {
                      showToast('Head already added.', 'info');
                      return;
                    }
                    setEntryExtraHeads((prev) => [...prev, clean]);
                    setEntryCustomHeadName('');
                  };
                  return (
                    <div className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-strong)] space-y-2">
                      {!hasHeadEntry && (
                        <div className="space-y-1.5">
                          <label
                            htmlFor="m-amt"
                            className="text-[10px] font-bold text-[var(--text-secondary)] flex items-center justify-center gap-1"
                          >
                            <i className="fa-solid fa-bangladeshi-taka-sign text-[9px] text-[var(--accent)]"></i>
                            <span>Amount (BDT)</span>
                          </label>
                          <input
                            id="m-amt"
                            type="number"
                            inputMode="decimal"
                            min="0"
                            placeholder="0.00"
                            value={entryAmt}
                            onChange={(e) => setEntryAmt(e.target.value)}
                            className="w-full text-xl font-extrabold text-center tabular-nums py-1.5 px-2.5 bg-[var(--bg-card)] border-[1.5px] border-[var(--accent-border)] focus:border-[var(--accent)] rounded-lg text-[var(--accent)] outline-none placeholder:text-[rgba(16,185,129,0.28)] transition-colors"
                          />
                          <div className="flex flex-wrap justify-center gap-1">
                            {[500, 1000, 2000, 5000].map((quickAmt) => (
                              <button
                                key={quickAmt}
                                type="button"
                                onClick={() =>
                                  setEntryAmt((prev) => String((Number(prev) || 0) + quickAmt))
                                }
                                className="px-2 py-0.5 rounded-md text-[10px] font-bold border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer transition-colors tabular-nums"
                              >
                                +{quickAmt.toLocaleString('en-BD')}
                              </button>
                            ))}
                            {entryAmt && (
                              <button
                                type="button"
                                onClick={() => setEntryAmt('')}
                                className="px-2 py-0.5 rounded-md text-[10px] font-bold border border-[rgba(220,38,38,0.38)] bg-[var(--danger-soft)] text-[var(--danger)] cursor-pointer inline-flex items-center gap-1"
                              >
                                <i className="fa-solid fa-eraser text-[8.5px]"></i>
                                <span>Clear</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {!hasGeneralEntry && (
                        <div className={hasHeadEntry ? 'space-y-1.5' : 'pt-1.5 border-t border-dashed border-[var(--border-strong)] space-y-1.5'}>
                          <div className="flex items-center justify-center gap-2">
                            <span className="text-[10px] font-bold text-[var(--text-secondary)] inline-flex items-center gap-1">
                              <i className="fa-solid fa-layer-group text-[9px] text-[var(--accent)]"></i>
                              <span>{hasHeadEntry ? 'Cost Heads (BDT)' : 'Or split by Cost Head'}</span>
                            </span>
                            {hasHeadEntry && (
                              <button
                                type="button"
                                onClick={() => setEntryHeadAmounts({})}
                                className="text-[9.5px] font-bold text-[var(--danger)] hover:underline cursor-pointer inline-flex items-center gap-0.5"
                              >
                                <i className="fa-solid fa-eraser text-[8.5px]"></i>
                                <span>Clear</span>
                              </button>
                            )}
                          </div>
                          <div className="rounded-lg bg-[var(--bg-card)] border border-[var(--border-strong)] divide-y divide-[var(--border-color)] px-2">
                            {entryHeadsList.map((head) => {
                              const isExtra = !BRIMP_DEFAULT_EXPENSE_HEADS.includes(head);
                              return (
                                <div key={head} className="flex items-center gap-1.5 py-1">
                                  <i className="fa-solid fa-circle-dot text-[7px] text-[var(--accent)] shrink-0"></i>
                                  <span className="flex-1 text-[11px] font-semibold text-[var(--text-primary)] truncate">
                                    {head}
                                  </span>
                                  <input
                                    type="number"
                                    inputMode="decimal"
                                    min="0"
                                    placeholder="0.00"
                                    value={entryHeadAmounts[head] || ''}
                                    onChange={(e) =>
                                      setEntryHeadAmounts((prev) => ({
                                        ...prev,
                                        [head]: e.target.value,
                                      }))
                                    }
                                    className="form-input !w-24 !py-1 !px-2 !text-[11px] text-right tabular-nums !rounded-md !border-[var(--border-strong)] !bg-[var(--bg-main)]"
                                  />
                                  {isExtra && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEntryExtraHeads((prev) => prev.filter((x) => x !== head));
                                        setEntryHeadAmounts((prev) => {
                                          const next = { ...prev };
                                          delete next[head];
                                          return next;
                                        });
                                      }}
                                      className="w-5 h-5 rounded-md border border-[rgba(220,38,38,0.28)] text-[var(--danger)] hover:bg-[var(--danger-soft)] flex items-center justify-center text-[9.5px] shrink-0 cursor-pointer"
                                      aria-label={`Remove ${head}`}
                                    >
                                      <i className="fa-solid fa-xmark"></i>
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          <button
                            type="button"
                            onClick={() => setEntryShowAddHead((prev) => !prev)}
                            className="w-full py-1 px-2 rounded-lg border border-dashed border-[var(--accent-border)] bg-[var(--bg-card)] text-[10px] font-bold text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer flex items-center justify-center gap-1 transition-colors"
                          >
                            <i
                              className={`fa-solid ${entryShowAddHead ? 'fa-chevron-up' : 'fa-plus'} text-[8.5px]`}
                            ></i>
                            <span>{entryShowAddHead ? 'Hide More Heads' : 'Add More Head'}</span>
                          </button>

                          {entryShowAddHead && (
                            <div className="p-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-strong)] space-y-1.5">
                              {availableMoreEntryHeads.length > 0 && (
                                <div className="flex flex-wrap justify-center gap-1">
                                  {availableMoreEntryHeads.map((h) => (
                                    <button
                                      key={h}
                                      type="button"
                                      onClick={() => addEntryExtraHead(h)}
                                      className="px-2 py-0.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-main)] text-[9.5px] font-semibold text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
                                    >
                                      + {h}
                                    </button>
                                  ))}
                                </div>
                              )}
                              <div className="flex gap-1.5">
                                <input
                                  type="text"
                                  placeholder="Custom head name..."
                                  value={entryCustomHeadName}
                                  onChange={(e) => setEntryCustomHeadName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      addEntryExtraHead(entryCustomHeadName);
                                    }
                                  }}
                                  className="form-input !py-1 !px-2 !text-[11px] !rounded-md !border-[var(--border-strong)] !bg-[var(--bg-main)] flex-1"
                                />
                                <button
                                  type="button"
                                  onClick={() => addEntryExtraHead(entryCustomHeadName)}
                                  className="px-2.5 py-1 rounded-md border border-[var(--accent)] bg-[var(--accent)] text-white text-[10.5px] font-bold cursor-pointer shrink-0 inline-flex items-center gap-1"
                                >
                                  <i className="fa-solid fa-plus text-[9px]"></i>
                                  <span>Add</span>
                                </button>
                              </div>
                            </div>
                          )}

                          {entryResolved.total > 0 && (
                            <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[11.5px] font-bold">
                              <span className="text-[var(--text-secondary)] inline-flex items-center gap-1">
                                <i className="fa-solid fa-calculator text-[9.5px] text-[var(--accent)]"></i>
                                <span>Total</span>
                              </span>
                              <span className="text-[var(--accent)] tabular-nums">
                                {fmt(entryResolved.total)}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 6. Reference / Comment */}
                <div className="p-2 rounded-lg bg-[var(--bg-main)] border border-[var(--border-strong)] space-y-1">
                  <label
                    htmlFor="m-note"
                    className="text-[10px] font-bold text-[var(--text-secondary)] flex items-center justify-center gap-1"
                  >
                    <i className="fa-regular fa-comment-dots text-[9px] text-[var(--accent)]"></i>
                    <span>Reference / Comment</span>
                  </label>
                  <textarea
                    id="m-note"
                    placeholder="Optional reference or comment..."
                    value={entryNote}
                    onChange={(e) => setEntryNote(e.target.value)}
                    className="form-input h-10 resize-none !py-1.5 !px-2.5 !text-[11.5px] text-center placeholder:text-center !rounded-lg !border-[var(--border-strong)] !bg-[var(--bg-card)]"
                  ></textarea>
                </div>

                <button
                  type="button"
                  onClick={handlePostTxn}
                  disabled={postingTxn}
                  className="btn-action !py-2 !text-xs !rounded-lg border-[1.5px] border-[var(--accent)]"
                >
                  <i className="fa-solid fa-paper-plane text-[10.5px]"></i>
                  <span>{postingTxn ? 'Posting...' : 'Post Transaction'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MERGED STAFF & BALANCE SUMMARY PAGE */}
        {isLoggedIn && (activePage === 'users-page' || activePage === 'summary-page') && (
          <div id="users-page" className="page">
            {/* Total Central Balance Summary Strip */}
            <div className="brimp-vault-hero px-3 py-2.5 flex justify-between items-center gap-3 mb-2.5">
              <div className="relative z-10 flex items-center gap-2 min-w-0">
                <span className="brimp-vault-icon">
                  <i className="fa-solid fa-building-columns text-xs"></i>
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold brimp-vault-title">
                    Total Central Balance
                  </p>
                  <p className="text-[10px] brimp-vault-sub truncate">
                    {sortedStaffKeys.length} staff accounts · Calculated from ledger
                  </p>
                </div>
              </div>
              {(() => {
                const displayBal =
                  logsWithBalData.centralBalance === 0
                    ? 0
                    : -logsWithBalData.centralBalance;
                return (
                  <div className="text-right shrink-0">
                    <p
                      className={`text-lg font-extrabold tabular-nums whitespace-nowrap ${
                        displayBal < 0
                          ? 'text-[var(--danger)]'
                          : 'brimp-vault-amount'
                      }`}
                      id="summary-central-bal"
                    >
                      {displayBal < 0 ? '-' : '+'}BDT{' '}
                      {Math.abs(displayBal).toLocaleString('en-BD', {
                        minimumFractionDigits: 2,
                      })}
                    </p>
                    <span className="text-[10px] font-medium brimp-vault-sub block">
                      {displayBal > 0
                        ? 'You have advanced'
                        : displayBal < 0
                        ? 'You owe'
                        : 'Balanced'}
                    </span>
                  </div>
                );
              })()}
            </div>

            {/* Summary Export / Share Bar */}
            <div className="mb-2.5 space-y-2" role="group" aria-label="Balance Summary Export">
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Export Format">
                <button
                  type="button"
                  onClick={() => setSummaryExportFormat('img')}
                  disabled={exportingSummary}
                  aria-pressed={summaryExportFormat === 'img'}
                  className={`btn-action !px-2 !py-2 !text-[11.5px] ${
                    summaryExportFormat === 'img' ? '' : 'btn-outline'
                  }`}
                >
                  <i className="fa-solid fa-image"></i>
                  <span>IMG</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSummaryExportFormat('pdf')}
                  disabled={exportingSummary}
                  aria-pressed={summaryExportFormat === 'pdf'}
                  className={`btn-action !px-2 !py-2 !text-[11.5px] ${
                    summaryExportFormat === 'pdf' ? '' : 'btn-outline'
                  }`}
                >
                  <i className="fa-solid fa-file-pdf"></i>
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSummaryExportFormat('csv')}
                  disabled={exportingSummary}
                  aria-pressed={summaryExportFormat === 'csv'}
                  className={`btn-action !px-2 !py-2 !text-[11.5px] ${
                    summaryExportFormat === 'csv' ? '' : 'btn-outline'
                  }`}
                >
                  <i className="fa-solid fa-file-csv"></i>
                  <span>CSV</span>
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Export Action">
                <button
                  type="button"
                  onClick={() => handleSummaryExport('share')}
                  disabled={exportingSummary}
                  aria-pressed={summaryExportAction === 'share'}
                  className={`btn-action !px-2 !py-2 !text-[11.5px] ${
                    summaryExportAction === 'share' ? '' : 'btn-outline'
                  }`}
                >
                  <i className="fa-solid fa-share-nodes"></i>
                  <span>
                    {exportingSummary && summaryExportAction === 'share'
                      ? 'Generating...'
                      : 'Share'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSummaryExport('print')}
                  disabled={exportingSummary}
                  aria-pressed={summaryExportAction === 'print'}
                  className={`btn-action !px-2 !py-2 !text-[11.5px] ${
                    summaryExportAction === 'print' ? '' : 'btn-outline'
                  }`}
                >
                  <i className="fa-solid fa-print"></i>
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSummaryExport('download')}
                  disabled={exportingSummary}
                  aria-pressed={summaryExportAction === 'download'}
                  className={`btn-action !px-2 !py-2 !text-[11.5px] ${
                    summaryExportAction === 'download' ? '' : 'btn-outline'
                  }`}
                >
                  <i className="fa-solid fa-download"></i>
                  <span>
                    {exportingSummary && summaryExportAction === 'download'
                      ? 'Generating...'
                      : 'Download'}
                  </span>
                </button>
              </div>
            </div>

            {/* Search, Balance Filters & Manage Staff Bar */}
            <div className="bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-xl p-3 mb-2.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-2">
                  <span className="w-6 h-6 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center text-[10.5px]">
                    <i className="fa-solid fa-users"></i>
                  </span>
                  <span>
                    {usersPageFiltered.length} / {sortedStaffKeys.length} Staff
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => showPage('staff-mgmt-page')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] text-xs font-bold text-[var(--accent)] hover:border-[var(--accent)] transition-colors cursor-pointer"
                >
                  <i className="fa-solid fa-user-gear text-[10.5px]"></i>
                  <span>Manage Staff</span>
                </button>
              </div>

              <div className="relative">
                <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-[11px] text-[var(--text-secondary)]"></i>
                <input
                  type="text"
                  placeholder="Search staff by name, UID, designation or phone..."
                  value={usersSearchQuery}
                  onChange={(e) => setUsersSearchQuery(e.target.value)}
                  className="form-input !pl-8 !py-2 !text-xs"
                />
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    ['all', 'All'],
                    ['pos', 'Payable'],
                    ['neg', 'Due'],
                    ['zero', 'Settled'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setUsersBalanceFilter(key)}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                      usersBalanceFilter === key
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                        : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div id="staff-list" className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {usersPageFiltered.length === 0 ? (
                <div className="md:col-span-2 bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-[14px] py-8 text-center">
                  <i className="fa-solid fa-users text-lg text-[var(--text-secondary)] mb-2 block"></i>
                  <p className="text-[var(--text-secondary)] text-xs font-semibold">
                    No matching personnel found
                  </p>
                </div>
              ) : (
                usersPageFiltered.map(({ id, u }) => {
                  const initials = u.name
                    ? u.name
                        .split(' ')
                        .map((n) => n[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase()
                    : 'G4';
                  const isPos = u.balance >= 0;
                  const cleanPhone = String(u.phone || '').replace(/[^\d+]/g, '');
                  return (
                    <div key={id} className="staff-directory-card p-3.5">
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-8 h-8 rounded-lg text-[11px] font-extrabold flex items-center justify-center shrink-0 ${
                              isPos
                                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                : 'bg-[var(--danger-soft)] text-[var(--danger)]'
                            }`}
                          >
                            {initials}
                          </span>
                          <div className="min-w-0">
                            <h4 className="text-[13.5px] font-bold text-[var(--text-primary)] truncate leading-tight">
                              {u.name}
                            </h4>
                            <p className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                              {u.desig || 'Personnel'}
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p
                            className={`text-[13.5px] font-extrabold tabular-nums whitespace-nowrap leading-tight ${
                              isPos ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                            }`}
                          >
                            {fmt(u.balance)}
                          </p>
                          <span className="text-[10px] font-medium text-[var(--text-secondary)] block">
                            {u.balance > 0
                              ? 'অফিসের নিকট পাওনা'
                              : u.balance < 0
                              ? 'অফিস পাওনা'
                              : 'Settled'}
                          </span>
                        </div>
                      </div>
                      {(u.clockUsername || (u.phone && u.phone !== 'N/A')) && (
                        <div className="mt-2 pt-2 border-t border-[var(--border-color)] flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                          {u.clockUsername && (
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-[var(--accent)]">
                              <i className="fa-solid fa-link text-[9.5px]"></i>
                              {u.clockUsername}
                            </span>
                          )}
                          {u.phone && u.phone !== 'N/A' && (
                            <span className="inline-flex items-center gap-1">
                              <i className="fa-solid fa-phone text-[9.5px] text-[var(--accent)]"></i>
                              {cleanPhone.length >= 6 ? (
                                <a href={`tel:${cleanPhone}`} className="hover:underline">
                                  {u.phone}
                                </a>
                              ) : (
                                u.phone
                              )}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="mt-2.5 pt-2 border-t border-[var(--border-color)] grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedStaff({ id, name: u.name });
                            setShowStaffBrowse(false);
                            showPage('entry-page');
                          }}
                          className="py-1.5 px-2 rounded-lg text-[11px] font-bold border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer flex items-center justify-center gap-1"
                        >
                          <i className="fa-solid fa-plus text-[9.5px]"></i>
                          <span>Post</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReportStaffId(id);
                            setReportGenerated(true);
                            showPage('reports-page');
                          }}
                          className="py-1.5 px-2 rounded-lg text-[11px] font-bold border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer flex items-center justify-center gap-1"
                        >
                          <i className="fa-solid fa-file-lines text-[9.5px]"></i>
                          <span>Ledger</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentMemoData({ isStaff: true, id, name: u.name });
                            setMemoModalOpen(true);
                          }}
                          className="py-1.5 px-2 rounded-lg text-[11px] font-bold border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer flex items-center justify-center gap-1"
                        >
                          <i className="fa-solid fa-share-nodes text-[9.5px]"></i>
                          <span>Memo</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* OFF-SCREEN A4 BALANCE SUMMARY SHEET (PDF / print only, no auto preview) */}
            <div className="summary-pdf-stage" aria-hidden="true">
              <div
                id="summary-pdf-content"
                className="p-8 text-[10px] w-[794px] min-h-[1122px] box-border relative font-sans overflow-hidden bg-white flex flex-col"
              >
                <img
                  src={EMBEDDED_LOGO_B64}
                  alt=""
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    width: '260px',
                    height: 'auto',
                    opacity: 0.035,
                    pointerEvents: 'none',
                    zIndex: 0,
                  }}
                />
                <div className="relative z-10 flex-1 flex flex-col">
                  <div className="text-center mb-4 border-b border-slate-400 pb-3">
                    <div className="inline-flex items-center justify-center gap-3 text-left">
                      <img
                        src={EMBEDDED_LOGO_B64}
                        alt="G4S Logo"
                        className="h-10 w-auto object-contain shrink-0"
                      />
                      <div className="leading-tight">
                        <h1 className="font-black text-sm uppercase tracking-wide text-slate-900">
                          G4S CUMILLA BRANCH · IMPREST
                        </h1>
                        <p className="font-semibold text-slate-700 text-[9.5px] mt-0.5">
                          44/A, Judge Court Road, Cumilla -3500
                        </p>
                      </div>
                    </div>
                    <h2 className="font-extrabold text-[13px] text-slate-900 mt-3">
                      Personnel &amp; Central Balance Summary
                    </h2>
                    <p className="text-[10px] text-slate-800 mt-0.5 font-semibold">
                      As on {getDhakaDate()}
                    </p>
                  </div>

                  <table className="w-full border-collapse border border-slate-300">
                    <thead>
                      <tr className="bg-slate-200 text-[8.5px] text-slate-900 border-b border-slate-400">
                        <th className="p-2 border border-slate-300 text-left">SL</th>
                        <th className="p-2 border border-slate-300 text-left">PERSONNEL NAME</th>
                        <th className="p-2 border border-slate-300 text-left">DESIGNATION</th>
                        <th className="p-2 border border-slate-300 text-left">CONTACT</th>
                        <th className="p-2 border border-slate-300 text-right">CURRENT BALANCE</th>
                      </tr>
                    </thead>
                    <tbody className="text-slate-900">
                      {sortedStaffKeys.map((id, idx) => {
                        const u = staffData[id];
                        return (
                          <tr key={id} className="text-[9px]">
                            <td className="p-2 border border-slate-300 text-slate-800">
                              {idx + 1}
                            </td>
                            <td className="p-2 border border-slate-300 text-slate-900 font-bold">
                              {u.name}
                            </td>
                            <td className="p-2 border border-slate-300 text-slate-800">
                              {u.desig}
                            </td>
                            <td className="p-2 border border-slate-300 text-slate-800">
                              {u.phone}
                            </td>
                            <td
                              className={`p-2 border border-slate-300 text-right font-bold ${
                                u.balance >= 0 ? 'text-teal-700' : 'text-rose-700'
                              }`}
                            >
                              {fmt(u.balance)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  <div className="mt-4 bg-slate-200 rounded px-3.5 py-2.5 flex items-center justify-between">
                    <span className="text-xs font-black text-slate-900 uppercase">
                      Total Central Balance
                    </span>
                    <span className="text-xs font-black text-blue-700">
                      {fmt(logsWithBalData.centralBalance)}
                    </span>
                  </div>

                  <div className="mt-auto pt-8">
                    <div className="border-t border-slate-300 pt-4 flex items-center gap-3.5 text-left">
                      {dashboardQrUrl && (
                        <img
                          src={dashboardQrUrl}
                          alt="G4S Cumilla Dashboard QR Code"
                          className="w-[62px] h-[62px] rounded border border-slate-400 bg-white p-1 shrink-0 object-contain"
                        />
                      )}
                      <div className="leading-snug space-y-0.5">
                        <p className="text-[9.5px] font-bold text-slate-900">
                          Scan or visit for live account details:
                        </p>
                        <p className="text-[9.5px] font-bold text-blue-700 underline">
                          {DASHBOARD_LIVE_URL}
                        </p>
                        <p className="text-[8.5px] font-semibold text-slate-700">
                          Generated automatically by G4S Cumilla Imprest System.
                        </p>
                        <p className="text-[8.5px] font-bold text-slate-900">
                          Print Date: {getDhakaDate()}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* IMPORT / EXPORT JSON & SYNC PAGE */}
        {isLoggedIn && activePage === 'settings-page' && (
          <div id="settings-page" className="page">
            <div className="tools-section-card">
              <div className="setting-row !cursor-default">
                <div className="setting-info flex items-center gap-3">
                  <div className="setting-icon">
                    <i className="fa-solid fa-cloud-bolt"></i>
                  </div>
                  <div>
                    <h4>Database Sync</h4>
                    <p>
                      {firebaseConnected && isOnline
                        ? `Connected to dashboard Firestore · @${devUser?.username || 'developer'}`
                        : 'Offline cache active · Auto-syncs when online'}
                    </p>
                  </div>
                </div>
                <span
                  className={`text-[11px] font-bold shrink-0 ${
                    firebaseConnected && isOnline
                      ? 'text-[var(--accent)]'
                      : 'text-[var(--warning)]'
                  }`}
                >
                  {firebaseConnected && isOnline ? 'Live' : 'Offline'}
                </span>
              </div>
            </div>

            {/* DATA EXPORT & OLD-APP IMPORT (JSON) */}
            <div className="tools-section-card mt-4">
              <input
                ref={importFileRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportFileSelected}
                className="hidden"
              />
              <div
                onClick={() => importFileRef.current?.click()}
                className="setting-row"
              >
                <div className="setting-info flex items-center gap-4">
                  <div className="setting-icon !bg-[rgba(14,165,233,0.12)] !text-[var(--accent-secondary)]">
                    <i className="fa-solid fa-file-import"></i>
                  </div>
                  <div>
                    <h4>Import Old App JSON</h4>
                    <p>Supports Firebase Realtime DB root export or BRIMP JSON backup</p>
                  </div>
                </div>
                <i className="fas fa-chevron-right text-[var(--text-secondary)]"></i>
              </div>

              <div
                onClick={() => handleExportVaultJson('save')}
                className="setting-row"
              >
                <div className="setting-info flex items-center gap-4">
                  <div className="setting-icon !bg-[rgba(16,185,129,0.12)] !text-[var(--accent)]">
                    <i className="fa-solid fa-file-arrow-down"></i>
                  </div>
                  <div>
                    <h4>Save Vault JSON Backup</h4>
                    <p>Save all current staff, logs &amp; notice to Downloads</p>
                  </div>
                </div>
                <i className="fas fa-chevron-right text-[var(--text-secondary)]"></i>
              </div>

              <div
                onClick={() => handleExportVaultJson('share')}
                className="setting-row"
              >
                <div className="setting-info flex items-center gap-4">
                  <div className="setting-icon !bg-[rgba(16,185,129,0.12)] !text-[var(--accent)]">
                    <i className="fa-solid fa-share-nodes"></i>
                  </div>
                  <div>
                    <h4>Share Vault JSON Backup</h4>
                    <p>Send full JSON backup via WhatsApp, Drive, or Email</p>
                  </div>
                </div>
                <i className="fas fa-chevron-right text-[var(--text-secondary)]"></i>
              </div>
            </div>
          </div>
        )}



        {/* TRXID LOOKUP PAGE */}
        {isLoggedIn && activePage === 'trxid-lookup-page' && (
          <div id="trxid-lookup-page" className="page">
            <div className="bg-[var(--bg-card)] border border-[var(--border-strong)] p-3.5 rounded-[14px] mb-3">
              <div className="form-group relative !mb-0">
                <label className="form-label">Search by TRXID, Name, Note or Amount</label>
                <div className="relative">
                  <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] text-xs"></i>
                  <input
                    id="lookup-trxid"
                    type="text"
                    placeholder="e.g., TRXID, staff name, or 500..."
                    value={lookupTrxId}
                    onChange={(e) => setLookupTrxId(e.target.value)}
                    className="form-input !pl-10 font-mono"
                  />
                </div>
              </div>
            </div>

            <div id="lookup-results" className="space-y-3">
              {lookupTrxId.trim().length > 0 && lookupResults.length === 0 && (
                <div className="text-center py-8 space-y-3">
                  <p className="text-[var(--text-secondary)] text-xs uppercase font-bold tracking-wider">
                    No Matching Transactions Found
                  </p>
                  {hasMoreServerLogs && (
                    <button
                      type="button"
                      disabled={loadingMoreLogs}
                      onClick={() => void ensureRemainingLogsLoaded()}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-[11.5px] font-bold text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer disabled:opacity-60"
                    >
                      <i
                        className={`fa-solid ${
                          loadingMoreLogs ? 'fa-spinner fa-spin' : 'fa-cloud-arrow-down'
                        } text-[11px]`}
                      ></i>
                      <span>
                        {loadingMoreLogs
                          ? 'Loading from server...'
                          : 'Search Older Records from Server'}
                      </span>
                    </button>
                  )}
                </div>
              )}
              {lookupResults.map((item) => (
                <div key={item.key} className="space-y-2">
                  <div className="nexus-card !mb-0">
                    <div className="nexus-header">
                      <span className="nexus-header-label">{item.date}</span>
                      <span className="nexus-header-val">
                        TRXID: {getTxnId(item.key)}
                      </span>
                    </div>
                    <div className="nexus-body">
                      <div className="nexus-row">
                        <span className="nexus-key">Date & Time</span>
                        <span className="nexus-val">
                          :{' '}
                          {item.ts
                            ? new Date(item.ts).toLocaleString('en-GB')
                            : 'N/A'}
                        </span>
                      </div>
                      <div className="nexus-row">
                        <span className="nexus-key">Beneficiary</span>
                        <span className="nexus-val">: {item.staffName}</span>
                      </div>
                      <div className="nexus-row">
                        <span className="nexus-key">Type</span>
                        <span className="nexus-val">
                          :{' '}
                          {item.type === 'income'
                            ? 'অফিসে জমা'
                            : 'অফিস থেকে উত্তোলন'}{' '}
                          ({item.cat || '-'})
                        </span>
                      </div>
                      <div className="nexus-row">
                        <span className="nexus-key">Amount</span>
                        <span
                          className={`nexus-val ${
                            item.type === 'income'
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--danger)]'
                          }`}
                        >
                          : {fmt(item.amount)}
                        </span>
                      </div>
                      <div className="nexus-row">
                        <span className="nexus-key">Note</span>
                        <span className="nexus-val">: {item.note || '-'}</span>
                      </div>
                    </div>
                    <div className="p-2.5 border-t border-[var(--border-color)] bg-[var(--bg-main)] flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentMemoData(item);
                          setMemoModalOpen(true);
                        }}
                        className="btn-action flex-1 !py-2 !text-xs"
                      >
                        <i className="fa-solid fa-share-nodes"></i> Open Memo &amp; PDF
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STAFF MANAGEMENT PAGE */}
        {isLoggedIn && activePage === 'staff-mgmt-page' && (
          <div id="staff-mgmt-page" className="page">
            <div className="bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-xl p-3 mb-3 flex items-center gap-2">
              <div className="relative flex-1">
                <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-[11px] text-[var(--text-secondary)]"></i>
                <input
                  type="text"
                  placeholder="Search staff..."
                  value={staffMgmtSearch}
                  onChange={(e) => setStaffMgmtSearch(e.target.value)}
                  className="form-input !pl-8 !py-2 !text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowAddStaffForm((prev) => !prev)}
                className="btn-action !w-auto !py-2 !px-3 !text-xs !rounded-lg shrink-0"
              >
                <i className={`fa-solid ${showAddStaffForm ? 'fa-xmark' : 'fa-plus'}`}></i>
                <span>{showAddStaffForm ? 'Close' : 'Add New'}</span>
              </button>
            </div>

            {showAddStaffForm && (
              <div
                id="add-staff-form"
                className="bg-[var(--bg-card)] border border-[var(--border-color)] p-4 rounded-[14px] mb-3"
              >
                <h3 className="text-xs font-bold text-[var(--accent)] mb-3 border-b border-[var(--border-color)] pb-2">
                  Add Personnel
                </h3>
                <div className="form-group">
                  <label className="form-label inline-flex items-center gap-1.5">
                    <i className="fa-solid fa-link text-[var(--accent)] text-[10px]"></i>
                    <span>UID (GuardsMaster Lookup / Dashboard Link)</span>
                  </label>
                  <div className="flex gap-2 items-stretch">
                    <input
                      id="u-clock-username"
                      type="text"
                      placeholder="Clock No. or Username"
                      value={newStaffClockUsername}
                      onChange={(e) => {
                        setNewStaffClockUsername(e.target.value);
                        if (newStaffLookupNote) setNewStaffLookupNote(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          lookupGuardsMasterByUid('add');
                        }
                      }}
                      className="form-input font-mono flex-1 min-w-0"
                    />
                    <button
                      type="button"
                      onClick={() => lookupGuardsMasterByUid('add')}
                      disabled={newStaffLookupLoading || !newStaffClockUsername.trim()}
                      className="btn-action btn-outline !w-auto !px-3.5 !py-2 !text-xs shrink-0 whitespace-nowrap disabled:opacity-50"
                    >
                      <i
                        className={`fa-solid ${
                          newStaffLookupLoading ? 'fa-spinner fa-spin' : 'fa-magnifying-glass'
                        }`}
                      ></i>
                      <span>{newStaffLookupLoading ? 'Checking...' : 'Lookup'}</span>
                    </button>
                  </div>
                  {newStaffLookupNote ? (
                    <p
                      className={`text-[10.5px] font-semibold mt-1 ${
                        newStaffLookupNote.type === 'ok'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : newStaffLookupNote.type === 'error'
                            ? 'text-[var(--danger)]'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {newStaffLookupNote.text}
                    </p>
                  ) : (
                    <p className="text-[10.5px] text-[var(--text-secondary)] mt-1">
                      Enter a Clock No. and tap Lookup to auto-fill from GuardsMaster, or enter a username manually.
                    </p>
                  )}
                </div>
                <div className="form-group">
                  <input
                    id="u-name"
                    type="text"
                    placeholder="Full Name"
                    value={newStaffName}
                    onChange={(e) => setNewStaffName(e.target.value)}
                    className="form-input"
                  />
                </div>
                <div className="form-group">
                  <input
                    id="u-des"
                    type="text"
                    placeholder="Designation"
                    value={newStaffDes}
                    onChange={(e) => setNewStaffDes(e.target.value)}
                    className="form-input"
                  />
                </div>
                <div className="form-group">
                  <input
                    id="u-phone"
                    type="tel"
                    placeholder="Phone Number"
                    value={newStaffPhone}
                    onChange={(e) => setNewStaffPhone(e.target.value)}
                    className="form-input"
                  />
                </div>
                <button onClick={handleSaveUser} className="btn-action mt-2">
                  Register Personnel
                </button>
              </div>
            )}

            <div id="mgmt-staff-list" className="staff-directory-frame space-y-4">
              {staffMgmtFiltered.length === 0 ? (
                <p className="text-center text-[var(--text-secondary)] text-xs py-10 uppercase font-bold tracking-wider">
                  No Personnel Data
                </p>
              ) : (
                staffMgmtFiltered.map(({ id, u }) => {
                  return (
                    <div key={id} className="staff-directory-card">
                      <div className="nexus-header !bg-gradient-to-r from-[rgba(16,185,129,0.08)] via-transparent to-[rgba(14,165,233,0.08)]">
                        <span className="nexus-header-label">{u.desig || 'Personnel'}</span>
                      </div>
                      <div className="nexus-body">
                        <div className="nexus-row">
                          <span className="nexus-key">Name</span>
                          <span className="nexus-val">: {u.name}</span>
                        </div>
                        <div className="nexus-row">
                          <span className="nexus-key">UID</span>
                          <span className="nexus-val">
                            : <span className="font-mono text-[var(--accent)]">{(u.clockUsername || '').trim() || 'Not linked'}</span>
                          </span>
                        </div>
                        <div className="nexus-row">
                          <span className="nexus-key">Designation</span>
                          <span className="nexus-val">: {u.desig}</span>
                        </div>
                        <div className="nexus-row">
                          <span className="nexus-key">Phone</span>
                          <span className="nexus-val">: {u.phone}</span>
                        </div>
                        <div className="nexus-row">
                          <span className="nexus-key !text-[var(--accent)]">
                            Balance
                          </span>
                          <span className="nexus-val text-[var(--accent)] font-black tabular-nums">
                            : {fmt(u.balance)}
                          </span>
                        </div>
                      </div>
                      <div className="nexus-footer">
                        <span
                          onClick={() => openEditStaffModal(id)}
                          className="text-[#0ea5e9]"
                        >
                          <i className="fa-solid fa-pen-to-square mr-1"></i> Edit
                        </span>
                        <span
                          onClick={() => {
                            setCurrentMemoData({
                              isStaff: true,
                              id,
                              name: u.name,
                            });
                            setMemoModalOpen(true);
                          }}
                          className="text-[var(--accent)] border-l border-[var(--border-color)]"
                        >
                          <i className="fa-solid fa-share-nodes mr-1"></i> Share
                        </span>
                        <span
                          onClick={() => handleDeleteStaff(id)}
                          className="text-[var(--danger)] border-l border-[var(--border-color)]"
                        >
                          <i className="fa-solid fa-trash-can mr-1"></i> Delete
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TRANSACTION HISTORY PAGE */}
        {isLoggedIn && activePage === 'history-page' && (
          <div id="history-page" className="page">
            <div className="staff-directory-card p-3 mb-3 space-y-2.5">
              <div className="relative">
                <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-[11px] text-[var(--text-secondary)]"></i>
                <input
                  type="text"
                  placeholder="Search by TRXID, staff name, category, note or amount..."
                  value={histSearch}
                  onChange={(e) => setHistSearch(e.target.value)}
                  className="form-input !pl-8 !py-2 !text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="form-group !mb-0">
                  <label className="form-label">Start Date</label>
                  <input
                    type="date"
                    id="hist-start"
                    value={histStart}
                    onChange={(e) => setHistStart(e.target.value)}
                    className="form-input !py-2 !px-2.5 !text-xs"
                  />
                </div>
                <div className="form-group !mb-0">
                  <label className="form-label">End Date</label>
                  <input
                    type="date"
                    id="hist-end"
                    value={histEnd}
                    onChange={(e) => setHistEnd(e.target.value)}
                    className="form-input !py-2 !px-2.5 !text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={histStaffId}
                  onChange={(e) => setHistStaffId(e.target.value)}
                  className="form-select !py-2 !text-xs"
                >
                  <option value="">All Staff Members</option>
                  {allStaffDirectory.map(({ id, u }) => (
                    <option key={id} value={id}>
                      {u.name}
                      {u.desig ? ` (${u.desig})` : ''}
                    </option>
                  ))}
                </select>

                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['all', 'All'],
                      ['income', 'In'],
                      ['expense', 'Out'],
                    ] as const
                  ).map(([t, label]) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setHistTypeFilter(t)}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                        histTypeFilter === t
                          ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                          : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-[var(--border-color)]">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setHistStart(getDhakaFirstOfMonth());
                      setHistEnd(getDhakaDate());
                    }}
                    className="px-2 py-1 rounded-md text-[10.5px] font-bold border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
                  >
                    This Month
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHistStart(getDhakaLast30Start());
                      setHistEnd(getDhakaDate());
                    }}
                    className="px-2 py-1 rounded-md text-[10.5px] font-bold border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
                  >
                    Last 30 Days
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHistStart('');
                      setHistEnd('');
                    }}
                    className="px-2 py-1 rounded-md text-[10.5px] font-bold border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
                  >
                    All Time
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (histStart) setReportStart(histStart);
                    if (histEnd) setReportEnd(histEnd);
                    setReportStaffId(histStaffId);
                    setReportGenerated(true);
                    showPage('reports-page');
                  }}
                  className="px-2.5 py-1 rounded-md text-[10.5px] font-bold border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer inline-flex items-center gap-1"
                >
                  <i className="fa-solid fa-file-pdf text-[9.5px]"></i>
                  <span>Open in Report</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-color)] text-[11px] font-bold tabular-nums">
                <span className="text-[var(--text-secondary)]">
                  Showing {historyVisibleLogs.length} of {historyLogsFiltered.length}
                  {hasMoreServerLogs ? '+' : ''} txns
                </span>
                <div className="flex items-center gap-3">
                  <span className="text-[var(--accent)]">
                    In: {fmt(historyFilteredStats.totalIn)}
                  </span>
                  <span className="text-[var(--danger)]">
                    Out: {fmt(historyFilteredStats.totalOut)}
                  </span>
                </div>
              </div>
            </div>

            <div id="mgmt-txn-list" className="space-y-2.5">
              {historyVisibleLogs.length === 0 ? (
                <div className="bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-[14px] py-8 px-4 text-center space-y-2.5">
                  <i className="fa-solid fa-clock-rotate-left text-lg text-[var(--text-secondary)] block"></i>
                  <p className="text-[var(--text-secondary)] text-xs font-semibold">
                    {loadingMoreLogs ? 'Loading from server...' : 'No history found'}
                  </p>
                </div>
              ) : (
                historyVisibleLogs.map((l) => {
                  const isInc = l.type === 'income';
                  const u = staffData[l.staffId];
                  return (
                    <div
                      key={l.key}
                      className={`txn-showcase-card ${
                        isInc ? 'txn-income' : 'txn-expense'
                      }`}
                    >
                      <div className="px-3.5 py-2 bg-[var(--bg-main)] border-b border-[var(--border-color)] flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-1.5 text-[var(--text-secondary)] font-medium min-w-0 truncate">
                          <span className="font-mono font-bold text-[var(--text-primary)] inline-flex items-center gap-0.5">
                            <i className="fa-solid fa-hashtag text-[9px] text-[var(--accent)]"></i>
                            {getTxnId(l.key)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            <i className="fa-regular fa-calendar text-[9.5px]"></i>
                            {l.date}
                          </span>
                        </div>
                        <span
                          className={`font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                            isInc ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                          }`}
                        >
                          <i
                            className={`fa-solid ${
                              isInc ? 'fa-circle-arrow-down' : 'fa-circle-arrow-up'
                            } text-[10px]`}
                          ></i>
                          {isInc ? 'অফিসে জমা' : 'উত্তোলন'}
                        </span>
                      </div>

                      <div className="p-3">
                        <div className="flex justify-between items-center gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                                isInc
                                  ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                                  : 'bg-[var(--danger-soft)] border-[rgba(220,38,38,0.28)] text-[var(--danger)]'
                              }`}
                            >
                              <i
                                className={`fa-solid ${
                                  isInc ? 'fa-arrow-down-long' : 'fa-arrow-up-long'
                                } text-xs`}
                              ></i>
                            </span>
                            <div className="min-w-0">
                              <h4 className="text-[13.5px] font-bold text-[var(--text-primary)] leading-snug truncate">
                                {l.staffName}
                              </h4>
                              <p className="text-[11px] font-medium text-[var(--text-secondary)] truncate">
                                {u ? u.desig : 'Personnel'}
                                {l.mode ? ` · ${formatBrimpModeLabel(l.mode)}` : ''} ·{' '}
                                {l.cat || 'TRX'}
                                {l.expenseHead ? ` · ${l.expenseHead}` : ''}
                              </p>
                            </div>
                          </div>
                          <p
                            className={`text-[15px] font-extrabold tabular-nums whitespace-nowrap shrink-0 ${
                              isInc ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                            }`}
                          >
                            {isInc ? '+' : '-'} {fmt(l.amount)}
                          </p>
                        </div>

                        {l.note && (
                          <p className="mt-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-main)] border border-[var(--border-color)] text-[11.5px] text-[var(--text-secondary)] leading-snug flex items-start gap-1.5">
                            <i className="fa-regular fa-comment-dots text-[var(--accent)] text-[11px] mt-0.5 shrink-0"></i>
                            <span>{l.note}</span>
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 mt-2.5 pt-2 border-t border-[var(--border-color)] text-[11px]">
                          <div className="flex items-center gap-3 text-[var(--text-secondary)] tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              <i className="fa-solid fa-user-check text-[9.5px] text-[var(--accent-secondary)]"></i>
                              Ind:{' '}
                              <strong className="text-[var(--text-primary)]">
                                {fmt(l.sb)}
                              </strong>
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <i className="fa-solid fa-building-columns text-[9.5px] text-[var(--accent)]"></i>
                              Vault:{' '}
                              <strong className="text-[var(--text-primary)]">
                                {fmt(l.cb)}
                              </strong>
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => {
                                setCurrentMemoData(l);
                                setMemoModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] hover:border-[var(--accent)] transition-colors cursor-pointer"
                            >
                              <i className="fa-solid fa-share-nodes text-[10px]"></i>
                              <span>Share</span>
                            </button>
                            <button
                              onClick={() =>
                                handleDeleteTxn(
                                  l.key,
                                  l.staffId,
                                  l.amount,
                                  l.type
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-[rgba(220,38,38,0.28)] bg-[var(--danger-soft)] text-[var(--danger)] hover:border-[var(--danger)] transition-colors cursor-pointer"
                            >
                              <i className="fa-solid fa-trash-can text-[10px]"></i>
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              {(historyVisibleLogs.length < historyLogsFiltered.length || hasMoreServerLogs) && (
                <button
                  type="button"
                  disabled={loadingMoreLogs}
                  onClick={() => void handleLoadMoreHistory()}
                  className="w-full py-2.5 px-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-[12px] font-bold text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <i
                    className={`fa-solid ${
                      loadingMoreLogs ? 'fa-spinner fa-spin' : 'fa-angles-down'
                    } text-[11px]`}
                  ></i>
                  <span>
                    {loadingMoreLogs ? 'Loading from server...' : 'Load More (+5)'}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* REPORTS PAGE */}
        {isLoggedIn && activePage === 'reports-page' && (
          <div id="reports-page" className="page">
            {loadingMoreLogs && (
              <div className="mb-2.5 px-3.5 py-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] text-[11.5px] font-semibold text-[var(--accent)] flex items-center gap-2">
                <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                <span>Loading from server...</span>
              </div>
            )}
            <div className="bg-[var(--bg-card)] border border-[var(--border-strong)] p-3.5 rounded-[14px] mb-3 space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="form-group !mb-0">
                  <label className="form-label inline-flex items-center gap-1.5">
                    <i className="fa-regular fa-calendar text-[var(--accent)] text-[10px]"></i>
                    <span>Start Date</span>
                  </label>
                  <input
                    type="date"
                    id="r-start"
                    value={reportStart}
                    onChange={(e) => setReportStart(e.target.value)}
                    className="form-input !py-2 !text-xs"
                  />
                </div>
                <div className="form-group !mb-0">
                  <label className="form-label">End Date</label>
                  <input
                    type="date"
                    id="r-end"
                    value={reportEnd}
                    onChange={(e) => setReportEnd(e.target.value)}
                    className="form-input !py-2 !text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setReportStart(getDhakaFirstOfMonth());
                    setReportEnd(getDhakaDate());
                    setReportGenerated(true);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
                >
                  This Month
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const prev = getDhakaLastMonthRange();
                    setReportStart(prev.start);
                    setReportEnd(prev.end);
                    setReportGenerated(true);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
                >
                  Last Month
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const firstDate = logsWithBalData.logsList[0]?.date || getDhakaFirstOfMonth();
                    setReportStart(firstDate);
                    setReportEnd(getDhakaDate());
                    setReportGenerated(true);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
                >
                  All Time
                </button>
              </div>

              <div className="form-group !mb-0">
                <label className="form-label">Select Target</label>
                <select
                  id="r-staff"
                  value={reportStaffId}
                  onChange={(e) => {
                    setReportStaffId(e.target.value);
                    if (reportGenerated) setReportGenerated(true);
                  }}
                  className="form-select !py-2 !text-xs"
                >
                  <option value="">All Personnel (Master Ledger)</option>
                  {sortedStaffKeys.map((id) => (
                    <option key={id} value={id}>
                      {staffData[id].name}
                      {staffData[id].desig ? ` (${staffData[id].desig})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => setReportGenerated(true)}
                className="btn-action"
              >
                <i className="fa-solid fa-bolt"></i>{' '}
                {reportGenerated ? 'Refresh Statement' : 'Generate Statement'}
              </button>

              {reportGenerated && (
                <div className="pt-1 space-y-2" role="group" aria-label="Report Export">
                  <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Export Format">
                    <button
                      type="button"
                      onClick={() => setReportExportFormat('img')}
                      disabled={exportingReport}
                      aria-pressed={reportExportFormat === 'img'}
                      className={`btn-action !px-2 !py-2 !text-[11.5px] ${
                        reportExportFormat === 'img' ? '' : 'btn-outline'
                      }`}
                    >
                      <i className="fa-solid fa-image"></i>
                      <span>IMG</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setReportExportFormat('pdf')}
                      disabled={exportingReport}
                      aria-pressed={reportExportFormat === 'pdf'}
                      className={`btn-action !px-2 !py-2 !text-[11.5px] ${
                        reportExportFormat === 'pdf' ? '' : 'btn-outline'
                      }`}
                    >
                      <i className="fa-solid fa-file-pdf"></i>
                      <span>PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setReportExportFormat('csv')}
                      disabled={exportingReport}
                      aria-pressed={reportExportFormat === 'csv'}
                      className={`btn-action !px-2 !py-2 !text-[11.5px] ${
                        reportExportFormat === 'csv' ? '' : 'btn-outline'
                      }`}
                    >
                      <i className="fa-solid fa-file-csv"></i>
                      <span>CSV</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Export Action">
                    <button
                      type="button"
                      onClick={() => handleReportExport('share')}
                      disabled={exportingReport}
                      aria-pressed={reportExportAction === 'share'}
                      className={`btn-action !px-2 !py-2 !text-[11.5px] ${
                        reportExportAction === 'share' ? '' : 'btn-outline'
                      }`}
                    >
                      <i className="fa-solid fa-share-nodes"></i>
                      <span>
                        {exportingReport && reportExportAction === 'share'
                          ? 'Generating...'
                          : 'Share'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReportExport('print')}
                      disabled={exportingReport}
                      aria-pressed={reportExportAction === 'print'}
                      className={`btn-action !px-2 !py-2 !text-[11.5px] ${
                        reportExportAction === 'print' ? '' : 'btn-outline'
                      }`}
                    >
                      <i className="fa-solid fa-print"></i>
                      <span>Print</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReportExport('download')}
                      disabled={exportingReport}
                      aria-pressed={reportExportAction === 'download'}
                      className={`btn-action !px-2 !py-2 !text-[11.5px] ${
                        reportExportAction === 'download' ? '' : 'btn-outline'
                      }`}
                    >
                      <i className="fa-solid fa-download"></i>
                      <span>
                        {exportingReport && reportExportAction === 'download'
                          ? 'Generating...'
                          : 'Download'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {reportGenerated && (() => {
              const isBanglaReport = !reportData.isMaster;
              const fmtReportAmt = (n?: number) =>
                isBanglaReport ? formatBrimpCurrencyBn(n) : fmt(n);
              return (
              <>
                {/* COMPACT FIT-TO-SCREEN WEB LEDGER PREVIEW */}
                <div id="report-view" className="space-y-3">
                  <div className="bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-[14px] p-3.5 space-y-3">
                    <div className="text-center pb-2.5 border-b border-[var(--border-color)]">
                      <div className="inline-flex items-center justify-center gap-2.5 text-left">
                        <img
                          src={EMBEDDED_LOGO_B64}
                          alt="G4S Logo"
                          className="h-7 w-auto object-contain shrink-0"
                        />
                        <div className="leading-tight">
                          <h2 className="font-extrabold text-[12.5px] text-[var(--text-primary)]">
                            {isBanglaReport
                              ? 'জি৪এস কুমিল্লা শাখা · ইমপ্রেস্ট'
                              : 'G4S CUMILLA BRANCH · IMPREST'}
                          </h2>
                          <p className="font-semibold text-[9.5px] text-[var(--text-secondary)] mt-0.5">
                            {isBanglaReport
                              ? '৪৪/এ, জজ কোর্ট রোড, কুমিল্লা -৩৫০০'
                              : '44/A, Judge Court Road, Cumilla -3500'}
                          </p>
                        </div>
                      </div>
                      <p className="text-[12px] font-extrabold text-[var(--text-primary)] mt-2">
                        {isBanglaReport ? 'হিসাব ও লেনদেনের বিবরণী' : 'Master Imprest Ledger'}
                      </p>
                    </div>

                    <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-[var(--border-color)]">
                      <div className="min-w-0">
                        <h3 className="text-[14px] font-extrabold text-[var(--text-primary)] truncate leading-tight">
                          {isBanglaReport && staffData[reportStaffId]
                            ? staffData[reportStaffId].name
                            : 'Master Ledger · All Personnel'}
                        </h3>
                        <p className="text-[11px] font-semibold text-[var(--text-secondary)] mt-0.5 truncate">
                          {isBanglaReport && staffData[reportStaffId]
                            ? staffData[reportStaffId].desig || 'কর্মী'
                            : 'G4S Cumilla Branch Vault'}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-[11px] font-bold text-[var(--accent)]">
                          {isBanglaReport
                            ? `${formatBrimpDateBn(reportStart)} থেকে ${formatBrimpDateBn(reportEnd)}`
                            : `${reportStart} → ${reportEnd}`}
                        </p>
                        <p className="text-[10.5px] font-semibold text-[var(--text-secondary)] mt-0.5 tabular-nums">
                          {isBanglaReport
                            ? `${toBanglaDigits(reportData.rows.length)}টি লেনদেন`
                            : `${reportData.rows.length} ${reportData.rows.length === 1 ? 'entry' : 'entries'}`}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)]">
                        <span className="text-[10px] font-semibold text-[var(--text-secondary)] block">
                          {isBanglaReport ? 'প্রারম্ভিক ব্যালেন্স' : 'Opening Balance'}
                        </span>
                        <span className="text-[13px] font-extrabold text-[var(--text-primary)] tabular-nums block mt-0.5 truncate">
                          {fmtReportAmt(reportData.openingBal)}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)]">
                        <span className="text-[10px] font-semibold text-[var(--text-secondary)] block">
                          {isBanglaReport ? 'মোট অফিসে জমা' : 'Total Deposit'}
                        </span>
                        <span className="text-[13px] font-extrabold text-[var(--accent)] tabular-nums block mt-0.5 truncate">
                          +{fmtReportAmt(reportData.totalIn)}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)]">
                        <span className="text-[10px] font-semibold text-[var(--text-secondary)] block">
                          {isBanglaReport ? 'মোট উত্তোলন' : 'Total Withdraw'}
                        </span>
                        <span className="text-[13px] font-extrabold text-[var(--danger)] tabular-nums block mt-0.5 truncate">
                          -{fmtReportAmt(reportData.totalOut)}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)]">
                        <span className="text-[10px] font-semibold text-[var(--text-secondary)] block">
                          {isBanglaReport ? 'সমাপনী ব্যালেন্স' : 'Closing Balance'}
                        </span>
                        <span
                          className={`text-[13px] font-extrabold tabular-nums block mt-0.5 truncate ${
                            reportData.closingBal < 0
                              ? 'text-[var(--danger)]'
                              : 'text-[var(--accent)]'
                          }`}
                        >
                          {fmtReportAmt(reportData.closingBal)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-[14px] overflow-hidden">
                    <div className="px-3.5 py-2 bg-[var(--bg-main)] border-b border-[var(--border-color)] flex items-center justify-between text-[11px] font-bold text-[var(--text-secondary)]">
                      <span>
                        {isBanglaReport
                          ? 'লেনদেনের তালিকা (মেমো দেখতে ট্যাপ করুন)'
                          : 'Ledger Entries (Tap any row for Memo)'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {isBanglaReport ? toBanglaDigits(reportData.rows.length) : reportData.rows.length}
                      </span>
                    </div>

                    {reportData.rows.length === 0 ? (
                      <div className="py-8 px-4 text-center">
                        <i className="fa-solid fa-file-circle-xmark text-lg text-[var(--text-secondary)] mb-2 block"></i>
                        <p className="text-xs font-semibold text-[var(--text-secondary)]">
                          {isBanglaReport
                            ? 'এই সময়ের মধ্যে কোনো লেনদেন পাওয়া যায়নি'
                            : 'No transactions found in this period'}
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-[var(--border-color)]">
                        {[...reportData.rows].reverse().map((r) => {
                          const runBal = reportData.isMaster ? r.runCen : r.runInd;
                          const modeLabel = isBanglaReport
                            ? formatBrimpModeBn(r.mode)
                            : formatBrimpModeLabel(r.mode);
                          const breakdownLine = isBanglaReport
                            ? formatBreakdownSummaryBn(r.expenseBreakdown)
                            : formatBreakdownSummary(r.expenseBreakdown);
                          const headSummary =
                            breakdownLine ||
                            (isBanglaReport
                              ? translateExpenseHeadToBn(r.expenseHead)
                              : r.expenseHead || '');
                          return (
                            <button
                              key={r.key}
                              type="button"
                              onClick={() => {
                                setCurrentMemoData({
                                  key: r.key,
                                  staffId: r.staffId,
                                  staffName: r.staffName,
                                  amount: r.amount,
                                  type: r.type,
                                  date: r.date,
                                  cat: r.cat,
                                  mode: r.mode,
                                  expenseHead: r.expenseHead,
                                  expenseBreakdown: r.expenseBreakdown,
                                  note: r.note,
                                  ts: r.ts,
                                  sb: r.runInd,
                                  cb: r.runCen,
                                });
                                setMemoModalOpen(true);
                              }}
                              className="w-full text-left px-3.5 py-2.5 flex items-start justify-between gap-2.5 hover:bg-[var(--accent-soft)] transition-colors cursor-pointer"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 text-[10.5px] font-mono text-[var(--text-secondary)]">
                                  <span>{isBanglaReport ? formatBrimpDateBn(r.date, r.ts) : r.date}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[var(--accent)] font-bold">
                                    {getTxnId(r.key)}
                                  </span>
                                  {modeLabel && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-sans font-semibold text-[var(--text-primary)]">
                                        {modeLabel}
                                      </span>
                                    </>
                                  )}
                                </div>
                                <p className="text-[12.5px] font-bold text-[var(--text-primary)] truncate mt-0.5">
                                  {reportData.isMaster
                                    ? `${r.staffName}${staffData[r.staffId]?.desig ? ` (${staffData[r.staffId].desig})` : ''}`
                                    : translatePurposeToBn(r.cat)}
                                </p>
                                {(reportData.isMaster || headSummary || r.note) && (
                                  <p className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                                    {[
                                      reportData.isMaster ? r.cat : '',
                                      headSummary
                                        ? `${isBanglaReport ? 'খাত' : 'Heads'}: ${headSummary}`
                                        : '',
                                      r.note || '',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </p>
                                )}
                              </div>
                              <div className="text-right shrink-0">
                                <p
                                  className={`text-[13px] font-extrabold tabular-nums whitespace-nowrap ${
                                    r.isInc ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                                  }`}
                                >
                                  {r.isInc ? '+' : '-'}
                                  {fmtReportAmt(r.amount)}
                                </p>
                                <p className="text-[10.5px] font-mono font-semibold text-[var(--text-secondary)] tabular-nums mt-0.5 whitespace-nowrap">
                                  {isBanglaReport ? 'ব্যালেন্স' : 'Bal'}: {fmtReportAmt(runBal)}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Ledger On-Screen QR & Live Website Footer Card */}
                  <div className="bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-[14px] p-3.5 mt-4 flex items-center gap-3.5">
                    {dashboardQrUrl && (
                      <img
                        src={dashboardQrUrl}
                        alt="G4S Cumilla Dashboard QR Code"
                        className="w-[58px] h-[58px] rounded border border-[var(--border-strong)] bg-white p-0.5 shrink-0 object-contain"
                      />
                    )}
                    <div className="min-w-0 flex-1 leading-snug space-y-0.5">
                      <p className="text-[11px] font-bold text-[var(--text-primary)]">
                        {isBanglaReport
                          ? 'লাইভ বিস্তারিত দেখতে স্ক্যান বা ভিজিট করুন:'
                          : 'Scan or visit for live account details:'}
                      </p>
                      <a
                        href={DASHBOARD_LIVE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block text-[11px] font-bold text-[var(--accent)] underline break-all"
                      >
                        {DASHBOARD_LIVE_URL}
                      </a>
                      <p className="text-[10px] font-medium text-[var(--text-secondary)]">
                        {isBanglaReport
                          ? 'এই রসিদটি জি৪এস কুমিল্লা ইমপ্রেস্ট সিস্টেম থেকে তৈরি।'
                          : 'Generated automatically by G4S Cumilla Imprest System.'}
                      </p>
                      <p className="text-[10px] font-bold text-[var(--text-primary)]">
                        {isBanglaReport
                          ? `প্রিন্টের তারিখ: ${formatBrimpDateBn(getDhakaDate())}`
                          : `Print Date: ${getDhakaDate()}`}
                      </p>
                    </div>
                  </div>
                </div>

                {/* OFF-SCREEN A4 LEDGER SHEET (Native Print Only; PDF uses fast Canvas A4 engine) */}
                <div className="report-pdf-stage" aria-hidden="true">
                  <div
                    id="pdf-content"
                    className="p-8 text-[10px] w-[794px] min-h-[1122px] box-border relative font-sans overflow-hidden bg-white flex flex-col"
                  >
                    <img
                      src={EMBEDDED_LOGO_B64}
                      alt=""
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        top: '50%',
                        left: '50%',
                        transform: 'translate(-50%, -50%)',
                        width: '260px',
                        height: 'auto',
                        opacity: 0.035,
                        pointerEvents: 'none',
                        zIndex: 0,
                      }}
                    />
                    <div className="relative z-10 flex-1 flex flex-col">
                      <div className="text-center mb-4 border-b border-slate-400 pb-3">
                        <div className="inline-flex items-center justify-center gap-3 text-left">
                          <img
                            src={EMBEDDED_LOGO_B64}
                            alt="G4S Logo"
                            className="h-10 w-auto object-contain shrink-0"
                          />
                          <div className="leading-tight">
                            <h1 className="font-black text-sm text-slate-900">
                              {isBanglaReport
                                ? 'জি৪এস কুমিল্লা শাখা · ইমপ্রেস্ট'
                                : 'G4S CUMILLA BRANCH · IMPREST'}
                            </h1>
                            <p className="font-semibold text-slate-700 text-[9.5px] mt-0.5">
                              {isBanglaReport
                                ? '৪৪/এ, জজ কোর্ট রোড, কুমিল্লা -৩৫০০'
                                : '44/A, Judge Court Road, Cumilla -3500'}
                            </p>
                          </div>
                        </div>
                        <h2 className="font-extrabold text-[13px] text-slate-900 mt-3">
                          {isBanglaReport
                            ? 'হিসাব ও লেনদেনের বিবরণী'
                            : reportData.isMaster
                            ? 'Master Imprest Ledger'
                            : 'Personal Imprest Ledger'}
                        </h2>
                        <p
                          id="report-duration"
                          className="text-[10px] text-slate-800 mt-0.5 font-semibold"
                        >
                          {isBanglaReport
                            ? `হিসাবের সময়কাল: ${formatBrimpDateBn(reportStart)} থেকে ${formatBrimpDateBn(reportEnd)}`
                            : `Period: ${reportStart} to ${reportEnd}`}
                        </p>
                      </div>

                      {isBanglaReport && staffData[reportStaffId] && (
                        <div
                          id="individual-header-meta"
                          className="mb-4 p-4 border border-slate-300 rounded-lg bg-slate-50 text-slate-900"
                        >
                          <div className="flex justify-between items-start">
                            <div>
                              <h2 className="text-xs font-black text-slate-900">
                                {staffData[reportStaffId].name}
                              </h2>
                              <p className="text-[9px] font-bold text-slate-700 mt-0.5">
                                {staffData[reportStaffId].desig} · মোট লেনদেন: {toBanglaDigits(reportData.rows.length)}টি
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="text-[9px] font-bold text-slate-700">যোগাযোগ</p>
                              <p className="text-[9px] font-bold text-slate-900">
                                {toBanglaDigits(staffData[reportStaffId].phone || '-')}
                              </p>
                            </div>
                          </div>
                        </div>
                      )}

                      <table className="w-full border-collapse border border-slate-300">
                        <thead>
                          <tr
                            className="bg-slate-200 text-[8px] text-slate-900 border-b border-slate-400"
                            id="report-table-header"
                          >
                            <th className="p-2 border border-slate-300 text-left">
                              {isBanglaReport ? 'তারিখ' : 'DATE'}
                            </th>
                            <th className="p-2 border border-slate-300 text-left">
                              {isBanglaReport ? 'আইডি' : 'TRXID'}
                            </th>
                            {reportData.isMaster ? (
                              <>
                                <th className="p-2 border border-slate-300 text-left">PERSONNEL</th>
                                <th className="p-2 border border-slate-300 text-left">PURPOSE &amp; DETAILS</th>
                              </>
                            ) : (
                              <>
                                <th className="p-2 border border-slate-300 text-left">উদ্দেশ্য ও মাধ্যম</th>
                                <th className="p-2 border border-slate-300 text-left">খাত ও মন্তব্য</th>
                              </>
                            )}
                            <th className="p-2 border border-slate-300 text-right">
                              {isBanglaReport ? 'অফিসে জমা' : 'DEPOSIT'}
                            </th>
                            <th className="p-2 border border-slate-300 text-right">
                              {isBanglaReport ? 'উত্তোলন' : 'WITHDRAW'}
                            </th>
                            <th className="p-2 border border-slate-300 text-right">
                              {isBanglaReport
                                ? 'ব্যালেন্স'
                                : reportData.isMaster
                                ? 'C. BALANCE'
                                : 'BALANCE'}
                            </th>
                          </tr>
                        </thead>
                        <tbody id="report-body" className="text-slate-900">
                          <tr className="text-[9px] font-bold bg-slate-100">
                            <td className="p-2 border border-slate-300 text-slate-900" colSpan={6}>
                              {isBanglaReport
                                ? `প্রারম্ভিক ব্যালেন্স (${formatBrimpDateBn(reportStart)} অনুযায়ী)`
                                : `Opening Balance as on ${reportStart}`}
                            </td>
                            <td className="p-2 border border-slate-300 text-right text-blue-700 font-bold">
                              {fmtReportAmt(reportData.openingBal)}
                            </td>
                          </tr>
                          {reportData.rows.map((r) => (
                            <tr key={r.key} className="text-[9px]">
                              <td className="p-2 border border-slate-300 text-slate-800">
                                {isBanglaReport ? formatBrimpDateBn(r.date, r.ts) : r.date}
                              </td>
                              <td className="p-2 border border-slate-300 text-slate-800 font-mono">
                                {getTxnId(r.key)}
                              </td>
                              <td
                                className={`p-2 border border-slate-300 whitespace-pre-line ${
                                  reportData.isMaster
                                    ? 'text-slate-900 font-semibold'
                                    : 'text-slate-800 font-medium'
                                }`}
                              >
                                {isBanglaReport
                                  ? formatLedgerCellCol3Bn(r)
                                  : formatLedgerCellCol3(
                                      r,
                                      reportData.isMaster,
                                      staffData[r.staffId]?.desig
                                    )}
                              </td>
                              <td className="p-2 border border-slate-300 text-slate-800 whitespace-pre-line">
                                {isBanglaReport
                                  ? formatLedgerCellCol4Bn(r)
                                  : formatLedgerCellCol4(r, reportData.isMaster)}
                              </td>
                              <td className="p-2 border border-slate-300 text-right text-teal-700 font-semibold">
                                {r.isInc ? fmtReportAmt(r.amount) : '-'}
                              </td>
                              <td className="p-2 border border-slate-300 text-right text-rose-700 font-semibold">
                                {!r.isInc ? fmtReportAmt(r.amount) : '-'}
                              </td>
                              <td
                                className={`p-2 border border-slate-300 text-right font-bold ${
                                  reportData.isMaster ? 'text-slate-900' : 'text-blue-700'
                                }`}
                              >
                                {fmtReportAmt(reportData.isMaster ? r.runCen : r.runInd)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      <div
                        className="summary-group mt-5 border-t-2 border-slate-400 pt-3 text-right space-y-1"
                        id="report-summary"
                      >
                        <p className="text-[10px] font-bold text-slate-800">
                          {isBanglaReport ? 'মোট অফিসে জমা' : 'Total Deposit'}:{' '}
                          <span className="text-teal-700">{fmtReportAmt(reportData.totalIn)}</span>
                        </p>
                        <p className="text-[10px] font-bold text-slate-800">
                          {isBanglaReport ? 'মোট অফিস থেকে উত্তোলন' : 'Total Withdraw'}:{' '}
                          <span className="text-rose-700">{fmtReportAmt(reportData.totalOut)}</span>
                        </p>
                        <p className="text-xs font-black text-slate-900 bg-slate-200 rounded px-3 py-1.5 mt-1 inline-block">
                          {isBanglaReport
                            ? `সমাপনী ব্যালেন্স (${formatBrimpDateBn(reportEnd)})`
                            : `Closing Balance (${reportEnd})`}
                          :{' '}
                          <span className="text-blue-700">{fmtReportAmt(reportData.closingBal)}</span>
                        </p>
                      </div>

                      <div className="mt-auto pt-8">
                        <div className="border-t border-slate-300 pt-4 flex items-center gap-3.5 text-left">
                          {dashboardQrUrl && (
                            <img
                              src={dashboardQrUrl}
                              alt="G4S Cumilla Dashboard QR Code"
                              className="w-[62px] h-[62px] rounded border border-slate-400 bg-white p-1 shrink-0 object-contain"
                            />
                          )}
                          <div className="leading-snug space-y-0.5">
                            <p className="text-[9.5px] font-bold text-slate-900">
                              {isBanglaReport
                                ? 'লাইভ বিস্তারিত দেখতে স্ক্যান বা ভিজিট করুন:'
                                : 'Scan or visit for live account details:'}
                            </p>
                            <p className="text-[9.5px] font-bold text-blue-700 underline">
                              {DASHBOARD_LIVE_URL}
                            </p>
                            <p className="text-[8.5px] font-semibold text-slate-700">
                              {isBanglaReport
                                ? 'এই রসিদটি জি৪এস কুমিল্লা ইমপ্রেস্ট সিস্টেম থেকে তৈরি।'
                                : 'Generated automatically by G4S Cumilla Imprest System.'}
                            </p>
                            <p className="text-[8.5px] font-bold text-slate-900">
                              {isBanglaReport
                                ? `প্রিন্টের তারিখ: ${formatBrimpDateBn(getDhakaDate())}`
                                : `Print Date: ${getDhakaDate()}`}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </>
              );
            })()}
          </div>
        )}

      </div>

      {typeof document !== 'undefined' &&
        createPortal(
          <div className="brimp-portal-layer" data-theme={resolvedTheme}>
            {/* IMPORT OLD APP JSON PREVIEW MODAL */}
            {importPreview && (
              <div className="modal-backdrop active">
                <div className="modal-card !max-w-md">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-10 h-10 rounded-xl bg-[rgba(16,185,129,0.12)] text-[var(--accent)] flex items-center justify-center shrink-0">
                        <i className="fa-solid fa-file-import text-base"></i>
                      </div>
                      <div>
                        <h3 className="text-sm font-extrabold text-[var(--text-primary)] leading-tight">
                          Ready to Import Vault Data
                        </h3>
                        <p className="text-[10.5px] font-semibold text-[var(--text-secondary)]">
                          {importPreview.sourceLabel}
                        </p>
                      </div>
                    </div>
                    {!importRunning && (
                      <button
                        type="button"
                        onClick={() => setImportPreview(null)}
                        className="w-8 h-8 rounded-full bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
                      >
                        <i className="fa-solid fa-xmark text-sm"></i>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 my-4">
                    <div className="p-3 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] text-center">
                      <p className="text-lg font-extrabold text-[var(--accent)] font-mono">
                        {Object.keys(importPreview.staff).length}
                      </p>
                      <p className="text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">
                        Staff
                      </p>
                    </div>
                    <div className="p-3 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] text-center">
                      <p className="text-lg font-extrabold text-[var(--accent-secondary)] font-mono">
                        {Object.keys(importPreview.logs).length}
                      </p>
                      <p className="text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">
                        Logs
                      </p>
                    </div>
                    <div className="p-3 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] text-center">
                      <p className="text-lg font-extrabold text-[var(--warning)] font-mono">
                        {importPreview.notice ? 'Yes' : 'No'}
                      </p>
                      <p className="text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">
                        Notice
                      </p>
                    </div>
                  </div>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] cursor-pointer mb-4">
                    <input
                      type="checkbox"
                      checked={importRecalcBalances}
                      onChange={(e) => setImportRecalcBalances(e.target.checked)}
                      disabled={importRunning}
                      className="mt-0.5 accent-[var(--accent)]"
                    />
                    <span className="text-[11px] font-semibold text-[var(--text-primary)] leading-snug">
                      Recalculate staff balances from imported logs
                      <span className="block text-[10px] font-normal text-[var(--text-secondary)] mt-0.5">
                        Leave unchecked to keep exact balances saved in your old app JSON.
                      </span>
                    </span>
                  </label>

                  {importRunning && importProgress && (
                    <div className="mb-4 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-bold text-[var(--text-secondary)]">
                        <span>Syncing to server...</span>
                        <span className="font-mono text-[var(--accent)]">
                          {importProgress.done} / {importProgress.total}
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[var(--bg-main)] overflow-hidden border border-[var(--border-color)]">
                        <div
                          className="h-full bg-[var(--accent)] transition-all duration-200"
                          style={{
                            width: `${
                              importProgress.total > 0
                                ? Math.round((importProgress.done / importProgress.total) * 100)
                                : 0
                            }%`,
                          }}
                        ></div>
                      </div>
                    </div>
                  )}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={importRunning}
                      onClick={() => setImportPreview(null)}
                      className="btn-action btn-outline flex-1 !py-2.5 !text-xs"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={importRunning}
                      onClick={handleConfirmImport}
                      className="btn-action flex-1 !py-2.5 !text-xs"
                    >
                      <i className="fa-solid fa-cloud-arrow-up"></i>{' '}
                      {importRunning ? 'Importing...' : 'Merge & Import'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TOAST NOTIFICATION */}
            {toastMsg && (
              <div className="fixed top-12 left-1/2 -translate-x-1/2 z-[1300] max-w-sm w-[calc(100%-28px)] px-4 py-3 rounded-2xl shadow-xl border flex items-center justify-between gap-3 bg-[var(--bg-card)] border-[var(--border-color)]">
                <div className="flex items-center gap-2.5">
                  <i
                    className={`fa-solid ${
                      toastMsg.type === 'success'
                        ? 'fa-circle-check text-[var(--accent)]'
                        : toastMsg.type === 'error'
                        ? 'fa-circle-exclamation text-[var(--danger)]'
                        : 'fa-circle-info text-[var(--accent-secondary)]'
                    } text-base`}
                  ></i>
                  <span className="text-xs font-bold text-[var(--text-primary)]">
                    {toastMsg.text}
                  </span>
                </div>
                <button
                  onClick={() => setToastMsg(null)}
                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs cursor-pointer"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>
            )}

            {/* CONFIRMATION DIALOG */}
            {confirmDialog && (
              <div className="modal-backdrop active">
                <div className="modal-card !max-w-xs text-center">
                  <div className="w-12 h-12 rounded-2xl bg-[rgba(239,68,68,0.1)] text-[var(--danger)] flex items-center justify-center mx-auto mb-3">
                    <i className="fa-solid fa-triangle-exclamation text-xl"></i>
                  </div>
                  <h4 className="text-sm font-bold text-[var(--text-primary)] mb-5">
                    {confirmDialog.message}
                  </h4>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setConfirmDialog(null)}
                      className="btn-action btn-outline flex-1 !py-2.5"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={confirmDialog.onConfirm}
                      className="btn-action btn-danger flex-1 !py-2.5"
                    >
                      Confirm
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* EDIT STAFF MODAL */}
            <div
              id="edit-staff-modal"
              className={`modal-backdrop ${editingStaffId ? 'active' : ''}`}
            >
              <div className="modal-card">
                <div className="flex justify-between items-center text-[var(--text-primary)] border-b border-[var(--border-color)] pb-3 mb-4 font-bold">
                  <span>
                    <i className="fa-solid fa-user-pen text-[var(--accent)] mr-2"></i>{' '}
                    Edit Profile
                  </span>
                  <button
                    onClick={() => setEditingStaffId(null)}
                    className="text-[var(--text-secondary)] hover:text-[var(--danger)] cursor-pointer"
                  >
                    <i className="fa-solid fa-xmark text-lg"></i>
                  </button>
                </div>
                <div className="form-group">
                  <label className="form-label">UID (GuardsMaster Lookup / Dashboard Link)</label>
                  <div className="flex gap-2 items-stretch">
                    <input
                      id="edit-u-clock-username"
                      type="text"
                      placeholder="Clock No. or Username"
                      value={editStaffClockUsername}
                      onChange={(e) => {
                        setEditStaffClockUsername(e.target.value);
                        if (editStaffLookupNote) setEditStaffLookupNote(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          lookupGuardsMasterByUid('edit');
                        }
                      }}
                      className="form-input font-mono flex-1 min-w-0"
                    />
                    <button
                      type="button"
                      onClick={() => lookupGuardsMasterByUid('edit')}
                      disabled={editStaffLookupLoading || !editStaffClockUsername.trim()}
                      className="btn-action btn-outline !w-auto !px-3.5 !py-2 !text-xs shrink-0 whitespace-nowrap disabled:opacity-50"
                    >
                      <i
                        className={`fa-solid ${
                          editStaffLookupLoading ? 'fa-spinner fa-spin' : 'fa-magnifying-glass'
                        }`}
                      ></i>
                      <span>{editStaffLookupLoading ? 'Checking...' : 'Lookup'}</span>
                    </button>
                  </div>
                  {editStaffLookupNote ? (
                    <p
                      className={`text-[10.5px] font-semibold mt-1 ${
                        editStaffLookupNote.type === 'ok'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : editStaffLookupNote.type === 'error'
                            ? 'text-[var(--danger)]'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {editStaffLookupNote.text}
                    </p>
                  ) : (
                    <p className="text-[10.5px] text-[var(--text-secondary)] mt-1">
                      Tap Lookup to pull Name, Designation &amp; Phone from GuardsMaster, or enter a username manually.
                    </p>
                  )}
                </div>
                <div className="form-group">
                  <label className="form-label">Full Name</label>
                  <input
                    id="edit-u-name"
                    type="text"
                    value={editStaffName}
                    onChange={(e) => setEditStaffName(e.target.value)}
                    className="form-input"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Designation</label>
                  <input
                    id="edit-u-des"
                    type="text"
                    value={editStaffDes}
                    onChange={(e) => setEditStaffDes(e.target.value)}
                    className="form-input"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Phone</label>
                  <input
                    id="edit-u-phone"
                    type="tel"
                    value={editStaffPhone}
                    onChange={(e) => setEditStaffPhone(e.target.value)}
                    className="form-input"
                  />
                </div>
                <div className="flex gap-2 mt-6">
                  <button
                    onClick={() => setEditingStaffId(null)}
                    className="btn-action btn-outline flex-1"
                  >
                    Cancel
                  </button>
                  <button onClick={handleUpdateStaff} className="btn-action flex-1">
                    <i className="fa-solid fa-check"></i> Save
                  </button>
                </div>
              </div>
            </div>

            {/* REJECT TRANSACTION REQUEST MODAL */}
            {rejectTarget && (
              <div className="modal-backdrop active">
                <div className="modal-card !max-w-sm">
                  <div className="flex justify-between items-center text-[var(--text-primary)] border-b border-[var(--border-color)] pb-3 mb-3 font-bold">
                    <span className="text-sm">
                      <i className="fa-solid fa-ban text-[var(--danger)] mr-2"></i>
                      Reject Transaction Request
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setRejectTarget(null);
                        setRejectReason('');
                      }}
                      className="text-[var(--text-secondary)] hover:text-[var(--danger)] cursor-pointer"
                    >
                      <i className="fa-solid fa-xmark text-base"></i>
                    </button>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] mb-3">
                    <strong className="text-[var(--text-primary)]">
                      {rejectTarget.requesterName}
                    </strong>{' '}
                    ({rejectTarget.requesterCode}) requested{' '}
                    <strong className="text-[var(--text-primary)]">
                      {fmt(rejectTarget.amount)}
                    </strong>{' '}
                    ({rejectTarget.type === 'income' ? 'Deposit to Office' : 'Withdraw from Office'}).
                  </p>
                  <div className="form-group">
                    <label className="form-label">Rejection Reason (Optional)</label>
                    <textarea
                      placeholder="Optional note shown to requester..."
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      className="form-input h-16 resize-none text-xs"
                    ></textarea>
                  </div>
                  <div className="flex gap-2 mt-4">
                    <button
                      type="button"
                      onClick={() => {
                        setRejectTarget(null);
                        setRejectReason('');
                      }}
                      className="btn-action btn-outline flex-1 !py-2.5"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(processingRequestId)}
                      onClick={handleConfirmRejectRequest}
                      className="btn-action btn-danger flex-1 !py-2.5"
                    >
                      {processingRequestId === rejectTarget.id ? 'Rejecting...' : 'Confirm Reject'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TRANSACTION / STAFF MEMO MODAL (PORTALED TO BODY FOR FULL VIEWPORT ACCESS) */}
            <div
              id="memo-modal"
              className={`modal-backdrop ${
                memoModalOpen && currentMemoData ? 'active' : ''
              }`}
            >
              <div className="modal-card no-pad">
                <div className="flex justify-between items-center p-3.5 border-b border-[var(--border-color)] bg-[var(--bg-main)] z-20">
                  <h3 className="font-bold text-[var(--text-primary)] text-sm">
                    <i className="fa-solid fa-receipt text-[var(--accent)] mr-2"></i>{' '}
                    মেমো প্রিভিউ
                  </h3>
                  <button
                    onClick={() => setMemoModalOpen(false)}
                    className="text-[var(--text-secondary)] hover:text-[var(--danger)] transition-colors text-lg cursor-pointer"
                  >
                    <i className="fa-solid fa-xmark"></i>
                  </button>
                </div>

                <div className="p-3.5 overflow-y-auto flex-1 bg-[var(--bg-main)]">
                  <div id="memo-content-container">
                    {currentMemoData &&
                      (() => {
                        const view = buildUnifiedMemoView(currentMemoData);
                        return (
                          <div
                            id="memo-pdf-content"
                            className="bg-white px-4 py-4 rounded-xl mx-auto w-full font-sans relative overflow-hidden"
                            style={{ maxWidth: '380px', textAlign: 'left', color: '#0f172a' }}
                          >
                            <img
                              src={EMBEDDED_LOGO_B64}
                              alt=""
                              aria-hidden="true"
                              style={{
                                position: 'absolute',
                                top: '52%',
                                left: '50%',
                                transform: 'translate(-50%, -50%)',
                                width: '165px',
                                height: 'auto',
                                opacity: 0.03,
                                pointerEvents: 'none',
                                zIndex: 0,
                              }}
                            />
                            <div className="relative z-10">
                              <div className="text-center mb-3.5 mt-0.5">
                                <div className="inline-flex items-center justify-center gap-2.5 text-left">
                                  <img
                                    src={EMBEDDED_LOGO_B64}
                                    alt="G4S Logo"
                                    className="h-8 w-auto object-contain shrink-0"
                                  />
                                  <div className="leading-tight">
                                    <h1 className="font-extrabold text-[13px] text-slate-900">
                                      জি৪এস কুমিল্লা শাখা · ইমপ্রেস্ট
                                    </h1>
                                    <p className="font-semibold text-slate-700 text-[9.5px] mt-0.5">
                                      ৪৪/এ, জজ কোর্ট রোড, কুমিল্লা -৩৫০০
                                    </p>
                                  </div>
                                </div>

                                <h2 className="font-bold text-[12.5px] text-slate-900 mt-3 text-center">
                                  {view.titleBadge}
                                </h2>
                                {(view.headerLeft || view.headerRight) && (
                                  <p className="text-[10.5px] font-semibold text-slate-800 mt-0.5 text-center">
                                    {[view.headerLeft, view.headerRight].filter(Boolean).join('  ·  ')}
                                  </p>
                                )}
                              </div>

                              <div className="space-y-3">
                                {view.sections.map((sec) => (
                                  <div key={sec.title}>
                                    <div
                                      className="flex items-baseline justify-between gap-2 pb-1 mb-0.5 border-b-[1.5px]"
                                      style={{ borderColor: '#64748b' }}
                                    >
                                      <span className="text-[11.5px] font-extrabold text-slate-900">
                                        {sec.title}
                                      </span>
                                      {sec.badge && (
                                        <span className="text-[10px] font-bold text-slate-700 font-mono">
                                          {sec.badge}
                                        </span>
                                      )}
                                    </div>

                                    {sec.rows.length === 0 ? (
                                      <p className="text-center text-[10.5px] font-semibold text-slate-700 py-3">
                                        {sec.emptyMessage || 'কোনো তথ্য নেই।'}
                                      </p>
                                    ) : (
                                      <div>
                                        {sec.rows.map((r, idx) => {
                                          const nextIsHighlight = sec.rows[idx + 1]?.highlight;
                                          const showDivider =
                                            !r.highlight &&
                                            idx < sec.rows.length - 1 &&
                                            !nextIsHighlight;
                                          return (
                                            <div
                                              key={`${sec.title}-${r.label}`}
                                              className={
                                                r.highlight
                                                  ? 'grid grid-cols-[minmax(136px,44%)_12px_1fr] items-center gap-x-1.5 bg-slate-200 rounded -mx-2 px-2 py-2 my-1'
                                                  : `grid grid-cols-[minmax(136px,44%)_12px_1fr] items-start gap-x-1.5 py-1.5 ${
                                                      showDivider ? 'border-b border-slate-300' : ''
                                                    }`
                                              }
                                            >
                                              <span
                                                className={`leading-snug text-left ${
                                                  r.highlight
                                                    ? 'text-[11.5px] font-extrabold text-slate-900'
                                                    : 'text-[11px] font-semibold text-slate-800'
                                                }`}
                                              >
                                                {r.label}
                                                {r.sublabel && (
                                                  <span className="block text-[9px] font-semibold text-slate-700 mt-0.5">
                                                    {r.sublabel}
                                                  </span>
                                                )}
                                              </span>
                                              <span
                                                aria-hidden="true"
                                                className={`leading-snug text-center select-none ${
                                                  r.highlight
                                                    ? 'text-[11.5px] font-extrabold text-slate-900'
                                                    : 'text-[11px] font-bold text-slate-800'
                                                }`}
                                              >
                                                :
                                              </span>
                                              <span
                                                className={`leading-snug text-left break-words min-w-0 ${
                                                  r.bold || r.highlight
                                                    ? 'text-[11.5px] font-extrabold'
                                                    : 'text-[11.5px] font-bold'
                                                }`}
                                                style={{
                                                  color: r.valueColor || '#0f172a',
                                                }}
                                              >
                                                {r.value}
                                              </span>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>

                              <div className="mt-3.5 pt-3 border-t border-slate-300 flex items-center gap-2.5 text-left">
                                {dashboardQrUrl && (
                                  <img
                                    src={dashboardQrUrl}
                                    alt="G4S Cumilla Dashboard QR Code"
                                    className="w-[58px] h-[58px] rounded border border-slate-300 bg-white p-0.5 shrink-0 object-contain"
                                  />
                                )}
                                <div className="min-w-0 flex-1 leading-snug space-y-0.5">
                                  <p className="text-[10px] font-bold text-slate-900">
                                    লাইভ বিস্তারিত দেখতে স্ক্যান বা ভিজিট করুন:
                                  </p>
                                  <a
                                    href={DASHBOARD_LIVE_URL}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="block text-[10px] font-bold text-blue-700 underline break-all"
                                  >
                                    {DASHBOARD_LIVE_URL}
                                  </a>
                                  <p className="text-[9px] font-semibold text-slate-700">
                                    এই রসিদটি জি৪এস কুমিল্লা ইমপ্রেস্ট সিস্টেম থেকে তৈরি।
                                  </p>
                                  {view.footerPrintDate && (
                                    <p className="text-[9px] font-bold text-slate-900">
                                      {view.footerPrintDate}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                  </div>
                </div>

                <div className="p-3 border-t border-[var(--border-color)] bg-[var(--bg-main)] z-20 space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMemoExportFormat('img')}
                      disabled={exportingMemo}
                      aria-pressed={memoExportFormat === 'img'}
                      className={`btn-action !py-2 !text-[11.5px] ${
                        memoExportFormat === 'img' ? '' : 'btn-outline'
                      }`}
                    >
                      <i className="fa-solid fa-image"></i>
                      <span>IMG</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMemoExportFormat('pdf')}
                      disabled={exportingMemo}
                      aria-pressed={memoExportFormat === 'pdf'}
                      className={`btn-action !py-2 !text-[11.5px] ${
                        memoExportFormat === 'pdf' ? '' : 'btn-outline'
                      }`}
                    >
                      <i className="fa-solid fa-file-pdf"></i>
                      <span>PDF</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleMemoExport('share')}
                      disabled={exportingMemo}
                      aria-pressed={memoExportAction === 'share'}
                      className={`btn-action !py-2 !text-[11.5px] ${
                        memoExportAction === 'share' ? '' : 'btn-outline'
                      }`}
                    >
                      <i className="fa-solid fa-share-nodes"></i>
                      <span>
                        {exportingMemo && memoExportAction === 'share' ? 'তৈরি হচ্ছে...' : 'Share'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMemoExport('print')}
                      disabled={exportingMemo}
                      aria-pressed={memoExportAction === 'print'}
                      className={`btn-action !py-2 !text-[11.5px] ${
                        memoExportAction === 'print' ? '' : 'btn-outline'
                      }`}
                    >
                      <i className="fa-solid fa-print"></i>
                      <span>Print</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMemoExport('download')}
                      disabled={exportingMemo}
                      aria-pressed={memoExportAction === 'download'}
                      className={`btn-action !py-2 !text-[11.5px] ${
                        memoExportAction === 'download' ? '' : 'btn-outline'
                      }`}
                    >
                      <i className="fa-solid fa-download"></i>
                      <span>
                        {exportingMemo && memoExportAction === 'download'
                          ? 'তৈরি হচ্ছে...'
                          : 'Download'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
