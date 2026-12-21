import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import {
  EMBEDDED_AVATAR_B64,
  EMBEDDED_CARBON_B64,
  EMBEDDED_LOGO_B64,
} from './embeddedAssets';
import {
  canvasToPdf,
  downloadDataUri,
  renderElementToCanvas,
  triggerAndroidPrint,
} from './exportHelper';
import {
  deleteBrimpLogFromFirestore,
  deleteBrimpNoticeFromFirestore,
  deleteBrimpStaffFromFirestore,
  saveBrimpLogToFirestore,
  saveBrimpNoticeToFirestore,
  saveBrimpStaffToFirestore,
  subscribeToBrimpLogsInFirestore,
  subscribeToBrimpNoticeInFirestore,
  subscribeToBrimpStaffInFirestore,
} from '../firebaseClient';

export interface BrimpDevUser {
  username: string;
  displayName: string;
  email?: string;
  phone?: string;
  personnelCode?: string;
  designation?: string;
  role: string;
}

const normalizePhoneTail = (raw?: string) => {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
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
      email: String(s.email || '').trim().slice(0, 150),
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
    logs[cleanId] = {
      staffId: mappedStaffId,
      staffName:
        String(l.staffName || staff[mappedStaffId]?.name || 'Unknown').trim().slice(0, 120) ||
        'Unknown',
      amount: Number.isFinite(amtRaw) ? Math.min(1000000000, Math.max(0, amtRaw)) : 0,
      type,
      date: parseImportDate(l.date, ts),
      cat: String(l.cat || l.category || '').trim().slice(0, 120),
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
  email: string;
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


type PageId =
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

// ==================== LOCAL STORAGE KEYS ====================
const LS_STAFF = 'g4s_imprest_staff_v1';
const LS_LOGS = 'g4s_imprest_logs_v1';
const LS_NOTICE = 'g4s_imprest_notice_v1';
const LS_QUEUE = 'g4s_imprest_offline_queue_v1';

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

const getDhakaMonthLabel = () => {
  const d = getDhakaDateObj();
  return d.toLocaleString('default', { month: 'long', year: 'numeric' });
};

const getDhakaMonthKey = () => {
  const d = getDhakaDateObj();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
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

export default function App({ devUser = null }: { devUser?: BrimpDevUser | null }) {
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
  const [activePage, setActivePage] = useState<PageId>('dashboard-page');
  const [activeNav, setActiveNav] = useState<'nav-home' | 'nav-staff' | 'nav-tools'>('nav-home');
  const [searchOpen, setSearchOpen] = useState(false);
  const [headerSearchTerm, setHeaderSearchTerm] = useState('');
  const [recentLogsOpen, setRecentLogsOpen] = useState(false);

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
  const [selectedStaff, setSelectedStaff] = useState<{
    id: string;
    name: string;
    gid: string;
  } | null>(null);
  const [entryAmt, setEntryAmt] = useState('');
  const [entryCat, setEntryCat] = useState('Amount Advanced');
  const [entryDate, setEntryDate] = useState(() => getDhakaDate());
  const [entryNote, setEntryNote] = useState('');
  const [entryType, setEntryType] = useState<'income' | 'expense'>('expense');

  // Staff Management Form State
  const [showAddStaffForm, setShowAddStaffForm] = useState(false);
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffDes, setNewStaffDes] = useState('');
  const [newStaffPhone, setNewStaffPhone] = useState('');
  const [newStaffEmail, setNewStaffEmail] = useState('');

  // Edit Staff Modal State
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [editStaffName, setEditStaffName] = useState('');
  const [editStaffDes, setEditStaffDes] = useState('');
  const [editStaffPhone, setEditStaffPhone] = useState('');
  const [editStaffEmail, setEditStaffEmail] = useState('');

  // Notice Management State
  const [noticeTextInput, setNoticeTextInput] = useState(notice?.text || '');
  const [noticeUrgentInput, setNoticeUrgentInput] = useState(notice?.urgent || false);

  // TRXID Lookup State
  const [lookupTrxId, setLookupTrxId] = useState('');

  // History Filters
  const [histStart, setHistStart] = useState(() => getDhakaFirstOfMonth());
  const [histEnd, setHistEnd] = useState(() => getDhakaDate());

  // Reports Filters & Generated State
  const [reportStart, setReportStart] = useState(() => getDhakaFirstOfMonth());
  const [reportEnd, setReportEnd] = useState(() => getDhakaDate());
  const [reportStaffId, setReportStaffId] = useState('');
  const [reportGenerated, setReportGenerated] = useState(false);

  // Memo Modal State (Single clean preview - never duplicated)
  const [memoModalOpen, setMemoModalOpen] = useState(false);
  const [currentMemoData, setCurrentMemoData] = useState<
    | ({ isStaff: true; id: string; name: string })
    | ({ isStaff?: false } & TransactionLog)
    | null
  >(null);
  const [exportingMemo, setExportingMemo] = useState(false);
  const [exportingSummary, setExportingSummary] = useState(false);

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

  const handleExportVaultJson = () => {
    try {
      const payload = {
        format: 'brimp_vault_backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        staff: staffData,
        logs: logsMap,
        notice,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `brimp-vault-backup-${getDhakaDate()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Vault JSON backup exported.', 'success');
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
      showToast('Internet connection restored. Syncing with Firebase...', 'success');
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
    async (mutation: Omit<OfflineMutation, 'id' | 'ts'>) => {
      const item: OfflineMutation = {
        ...mutation,
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ts: Date.now(),
      };

      if (isLoggedIn && isOnline) {
        try {
          await executeMutation(item);
          setFirebaseConnected(true);
          return;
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
      const remaining: OfflineMutation[] = [];

      for (const item of pendingQueue) {
        try {
          await executeMutation(item);
        } catch {
          remaining.push(item);
        }
      }

      setPendingQueue(remaining);
      saveJson(LS_QUEUE, remaining);
      isFlushingRef.current = false;

      if (remaining.length === 0) {
        setFirebaseConnected(true);
        showToast('All offline transactions synced to Firestore!', 'success');
      }
    };

    flushQueue();
  }, [isLoggedIn, isOnline, pendingQueue, executeMutation, showToast]);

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
      (data) => {
        setFirebaseConnected(true);
        if (isFlushingRef.current) return;
        setLogsMap(data);
        saveJson(LS_LOGS, data);
      },
      () => setFirebaseConnected(false)
    );

    return () => {
      unsubNotice();
      unsubStaff();
      unsubLogs();
    };
  }, [canReadVault]);

  // Match Logged-In Officer/Admin to their personal BRIMP staff account (read-only)
  const matchedOfficerAccount = useMemo(() => {
    if (!isOfficerView || !devUser) return null;
    const targetCode = String(devUser.personnelCode || devUser.username || '')
      .trim()
      .toLowerCase();
    const targetPhone = normalizePhoneTail(devUser.phone);
    const targetEmail = String(devUser.email || '').trim().toLowerCase();
    const targetName = String(devUser.displayName || '').trim().toLowerCase();

    const entries = Object.entries(staffData);
    let matched: [string, StaffMember] | undefined;

    if (targetCode) {
      matched = entries.find(([id]) => id.trim().toLowerCase() === targetCode);
    }
    if (!matched && targetPhone.length >= 7) {
      matched = entries.find(([, s]) => {
        const sp = normalizePhoneTail(s.phone);
        return sp.length >= 7 && sp === targetPhone;
      });
    }
    if (!matched && targetEmail) {
      matched = entries.find(
        ([, s]) => String(s.email || '').trim().toLowerCase() === targetEmail
      );
    }
    if (!matched && targetName) {
      matched = entries.find(
        ([, s]) => String(s.name || '').trim().toLowerCase() === targetName
      );
    }
    if (!matched) return null;

    const [staffId, staff] = matched;
    const ascLogs = Object.entries(logsMap)
      .map(([key, val]) => ({ key, ...val }))
      .filter((l) => l.staffId === staffId)
      .sort((a, b) => (a.ts || 0) - (b.ts || 0));

    let running = 0;
    let totalIn = 0;
    let totalOut = 0;
    const withBal = ascLogs.map((l) => {
      const amt = Number(l.amount || 0);
      if (l.type === 'income') {
        running += amt;
        totalIn += amt;
      } else {
        running -= amt;
        totalOut += amt;
      }
      return { ...l, amount: amt, runningBal: running };
    });

    const latestDesc = [...withBal].reverse();
    const balance = Number.isFinite(Number(staff.balance))
      ? Number(staff.balance)
      : running;

    return {
      staffId,
      staff,
      balance,
      totalIn,
      totalOut,
      logs: latestDesc,
    };
  }, [isOfficerView, devUser, staffData, logsMap]);

  // Derived Sorted Staff Keys & G4S ID Helper
  const sortedStaffKeys = useMemo(() => Object.keys(staffData).sort(), [staffData]);

  const getStaffG4SId = useCallback(
    (staffId: string) => {
      const idx = sortedStaffKeys.indexOf(staffId);
      if (idx === -1) return 'N/A';
      return `G4SXXXX${(idx + 1).toString().padStart(2, '0')}`;
    },
    [sortedStaffKeys]
  );

  // Derived Sorted Logs & Running Balances
  const logsWithBalData = useMemo(() => {
    const list: TransactionLog[] = Object.keys(logsMap)
      .map((k) => ({ ...logsMap[k], key: k }))
      .sort((a, b) => (a.ts || 0) - (b.ts || 0));

    let cb = 0;
    let mi = 0;
    let me = 0;
    const mKey = getDhakaMonthKey();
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
      if (l.date && l.date.startsWith(mKey)) {
        if (l.type === 'income') mi += amt;
        else me += amt;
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
  }, [logsMap]);

  // Internal page navigation inside BRIMP (without mutating portal URL history)
  const showPage = useCallback(
    (pageId: PageId, navId?: 'nav-home' | 'nav-staff' | 'nav-tools') => {
      setActivePage(pageId);
      if (navId) setActiveNav(navId);
      if (pageId === 'entry-page') {
        setEntryDate(getDhakaDate());
      }
      window.scrollTo(0, 0);
    },
    []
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
      name: newStaffName.trim(),
      desig: newStaffDes.trim() || 'Personnel',
      phone: newStaffPhone.trim() || 'N/A',
      email: newStaffEmail.trim() || 'N/A',
      balance: 0,
    };

    const updatedStaff = { ...staffData, [newKey]: newMember };
    setStaffData(updatedStaff);
    saveJson(LS_STAFF, updatedStaff);

    setShowAddStaffForm(false);
    setNewStaffName('');
    setNewStaffDes('');
    setNewStaffPhone('');
    setNewStaffEmail('');

    await mutateVault({
      kind: 'set_staff',
      targetId: newKey,
      payload: newMember,
    });
    showToast('Personnel registered.', 'success');
  };

  const openEditStaffModal = (id: string) => {
    const u = staffData[id];
    if (!u) return;
    setEditingStaffId(id);
    setEditStaffName(u.name);
    setEditStaffDes(u.desig);
    setEditStaffPhone(u.phone);
    setEditStaffEmail(u.email);
  };

  const handleUpdateStaff = async () => {
    if (!editingStaffId || !isLoggedIn) return;
    if (!editStaffName.trim()) {
      showToast('Name is required', 'error');
      return;
    }
    const existing = staffData[editingStaffId];
    if (!existing) return;
    const mergedMember: StaffMember = {
      ...existing,
      name: editStaffName.trim(),
      desig: editStaffDes.trim() || 'Personnel',
      phone: editStaffPhone.trim() || 'N/A',
      email: editStaffEmail.trim() || 'N/A',
      balance: Number(existing.balance || 0),
    };
    const updatedStaff = {
      ...staffData,
      [editingStaffId]: mergedMember,
    };
    setStaffData(updatedStaff);
    saveJson(LS_STAFF, updatedStaff);
    const targetId = editingStaffId;
    setEditingStaffId(null);

    await mutateVault({
      kind: 'set_staff',
      targetId,
      payload: mergedMember,
    });
    showToast('Personnel profile updated.', 'success');
  };

  const handleDeleteStaff = (sid: string) => {
    if (!isLoggedIn) return;
    setConfirmDialog({
      message: 'Delete staff member?',
      onConfirm: async () => {
        setConfirmDialog(null);
        const next = { ...staffData };
        delete next[sid];
        setStaffData(next);
        saveJson(LS_STAFF, next);
        await mutateVault({
          kind: 'remove_staff',
          targetId: sid,
        });
        showToast('Staff member deleted.', 'info');
      },
    });
  };

  const handlePostTxn = async () => {
    if (!isLoggedIn) return;
    const amt = Number(entryAmt);
    if (!selectedStaff || !amt || !entryDate) {
      showToast('Select staff and fill all fields', 'error');
      return;
    }
    const sid = selectedStaff.id;
    const staff = staffData[sid];
    if (!staff) {
      showToast('Selected staff member not found', 'error');
      return;
    }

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
      cat: entryCat,
      note: entryNote,
      ts,
    };
    const nextStaffMember: StaffMember = { ...staff, balance: newBal };

    const nextLogs = { ...logsMap, [newKey]: logRecord };
    const nextStaff = {
      ...staffData,
      [sid]: nextStaffMember,
    };
    setLogsMap(nextLogs);
    setStaffData(nextStaff);
    saveJson(LS_LOGS, nextLogs);
    saveJson(LS_STAFF, nextStaff);

    const txnDataForMemo: TransactionLog = {
      key: newKey,
      ...logRecord,
      sb: newBal,
    };

    setSelectedStaff(null);
    setEntryAmt('');
    setEntryNote('');
    showPage('dashboard-page', 'nav-home');
    setCurrentMemoData(txnDataForMemo);
    setMemoModalOpen(true);

    await mutateVault({
      kind: 'set_log',
      targetId: newKey,
      payload: logRecord,
    });
    await mutateVault({
      kind: 'set_staff',
      targetId: sid,
      payload: nextStaffMember,
    });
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
        const staff = staffData[sid];
        let nextStaffMember: StaffMember | null = null;
        if (staff) {
          const newBal =
            type === 'income'
              ? Number(staff.balance || 0) - Number(amt)
              : Number(staff.balance || 0) + Number(amt);
          nextStaffMember = { ...staff, balance: newBal };
          const nextStaff = {
            ...staffData,
            [sid]: nextStaffMember,
          };
          setStaffData(nextStaff);
          saveJson(LS_STAFF, nextStaff);
        }

        const nextLogs = { ...logsMap };
        delete nextLogs[tid];
        setLogsMap(nextLogs);
        saveJson(LS_LOGS, nextLogs);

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

  // ==================== MEMO, SUMMARY & REPORT EXPORT ====================
  const shareMemoImage = async () => {
    if (!currentMemoData || exportingMemo) return;
    const element = document.getElementById('memo-pdf-content');
    if (!element) return;

    setExportingMemo(true);
    const originalWidth = element.style.width;
    const originalMargin = element.style.margin;
    const originalMaxWidth = element.style.maxWidth;

    element.style.width = '600px';
    element.style.margin = '0 auto';
    element.style.maxWidth = 'none';

    try {
      const canvas = await renderElementToCanvas(element, 600);

      element.style.width = originalWidth;
      element.style.margin = originalMargin;
      element.style.maxWidth = originalMaxWidth;

      const filename = currentMemoData.isStaff
        ? `Staff_Profile_${currentMemoData.id}.png`
        : `Memo_${getTxnId(currentMemoData.key)}.png`;
      const shareTitle = 'Last Transaction Update';
      const shareText = 'Last Transaction Update';
      const imgDataUrl = canvas.toDataURL('image/png');

      canvas.toBlob(async (blob) => {
        if (blob) {
          const file = new File([blob], filename, { type: 'image/png' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            try {
              await navigator.share({
                files: [file],
                title: shareTitle,
                text: shareText,
              });
              setExportingMemo(false);
              return;
            } catch {
              // Fall through to local data URI download
            }
          }
        }
        downloadDataUri(imgDataUrl, filename);
        setExportingMemo(false);
        showToast(`Saved ${filename} to device!`, 'success');
      }, 'image/png');
    } catch (e) {
      element.style.width = originalWidth;
      element.style.margin = originalMargin;
      element.style.maxWidth = originalMaxWidth;
      setExportingMemo(false);
      console.error('Image export error:', e);
      showToast('Could not export image.', 'error');
    }
  };

  const shareMemoPDF = async () => {
    if (!currentMemoData || exportingMemo) return;
    const element = document.getElementById('memo-pdf-content');
    if (!element) return;

    setExportingMemo(true);
    const originals = {
      width: element.style.width,
      height: element.style.height,
      margin: element.style.margin,
      padding: element.style.padding,
      maxWidth: element.style.maxWidth,
      minHeight: element.style.minHeight,
      display: element.style.display,
      flexDirection: element.style.flexDirection,
      justifyContent: element.style.justifyContent,
      boxSizing: element.style.boxSizing,
      bg: element.style.backgroundColor,
    };

    element.style.width = '794px';
    element.style.height = '1122px';
    element.style.minHeight = '1122px';
    element.style.margin = '0';
    element.style.padding = '40px';
    element.style.maxWidth = 'none';
    element.style.display = 'flex';
    element.style.flexDirection = 'column';
    element.style.justifyContent = 'center';
    element.style.boxSizing = 'border-box';
    element.style.backgroundColor = '#ffffff';

    const filename = currentMemoData.isStaff
      ? `Staff_Profile_${currentMemoData.id}.pdf`
      : `Memo_${getTxnId(currentMemoData.key)}.pdf`;
    const shareTitle = 'Last Transaction Update';
    const shareText = 'Last Transaction Update';

    try {
      const canvas = await renderElementToCanvas(element, 794);

      Object.assign(element.style, {
        width: originals.width,
        height: originals.height,
        margin: originals.margin,
        padding: originals.padding,
        maxWidth: originals.maxWidth,
        minHeight: originals.minHeight,
        display: originals.display,
        flexDirection: originals.flexDirection,
        justifyContent: originals.justifyContent,
        boxSizing: originals.boxSizing,
        backgroundColor: originals.bg,
      });

      const pdf = canvasToPdf(canvas, 0);
      const blob = pdf.output('blob');
      const file = new File([blob], filename, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: shareTitle,
            text: shareText,
          });
          setExportingMemo(false);
          return;
        } catch {
          // Fall through to local save
        }
      }

      try {
        pdf.save(filename);
      } catch {
        downloadDataUri(pdf.output('datauristring'), filename);
      }
      setExportingMemo(false);
      showToast(`Saved ${filename} to device!`, 'success');
    } catch (e) {
      Object.assign(element.style, {
        width: originals.width,
        height: originals.height,
        margin: originals.margin,
        padding: originals.padding,
        maxWidth: originals.maxWidth,
        minHeight: originals.minHeight,
        display: originals.display,
        flexDirection: originals.flexDirection,
        justifyContent: originals.justifyContent,
        boxSizing: originals.boxSizing,
        backgroundColor: originals.bg,
      });
      setExportingMemo(false);
      console.error('PDF export error:', e);
      triggerAndroidPrint('printing-memo');
    }
  };

  const exportSummaryPDF = async () => {
    const element = document.getElementById('summary-pdf-content');
    if (!element || exportingSummary) return;
    setExportingSummary(true);
    try {
      showToast('Generating Balance Summary PDF...', 'info');
      const canvas = await renderElementToCanvas(element, 794);
      const pdf = canvasToPdf(canvas, 10);
      const filename = `Balance_Summary_${getDhakaDate()}.pdf`;

      const blob = pdf.output('blob');
      const file = new File([blob], filename, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: 'Balance Summary',
            text: 'Balance Summary',
          });
          setExportingSummary(false);
          return;
        } catch {
          // Fallback to save
        }
      }
      try {
        pdf.save(filename);
      } catch {
        downloadDataUri(pdf.output('datauristring'), filename);
      }
      setExportingSummary(false);
      showToast('Balance Summary PDF downloaded!', 'success');
    } catch (e) {
      setExportingSummary(false);
      console.error(e);
      triggerAndroidPrint('printing-summary');
    }
  };

  const exportLedgerPDF = async () => {
    const element = document.getElementById('pdf-content');
    if (!element) return;
    try {
      showToast('Generating Ledger PDF...', 'info');
      const canvas = await renderElementToCanvas(element, 794);
      const pdf = canvasToPdf(canvas, 10);
      const filename = `Ledger_Report_${reportStart}_to_${reportEnd}.pdf`;

      const blob = pdf.output('blob');
      const file = new File([blob], filename, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: filename,
            text: `G4S Cumilla Branch Ledger Statement (${reportStart} to ${reportEnd})`,
          });
          return;
        } catch {
          // Fallback to save
        }
      }
      try {
        pdf.save(filename);
      } catch {
        downloadDataUri(pdf.output('datauristring'), filename);
      }
      showToast('Ledger PDF ready!', 'success');
    } catch (e) {
      console.error(e);
      triggerAndroidPrint('printing-report');
    }
  };

  // ==================== FILTERED LISTS & REPORT CALCULATIONS ====================
  const staffSearchResults = useMemo(() => {
    const q = staffSearchQuery.trim().toLowerCase();
    if (!q) return [];
    return sortedStaffKeys
      .map((id, index) => {
        const u = staffData[id];
        const gid = `G4SXXXX${(index + 1).toString().padStart(2, '0')}`;
        return { id, u, gid };
      })
      .filter(({ u, gid }) =>
        `${u.name} ${gid} ${u.desig}`.toLowerCase().includes(q)
      );
  }, [staffSearchQuery, sortedStaffKeys, staffData]);

  const recentLogsFiltered = useMemo(() => {
    const latest10 = [...logsWithBalData.enriched].reverse().slice(0, 10);
    const term = headerSearchTerm.trim().toLowerCase();
    if (!term) return latest10;
    return latest10.filter((l) => {
      const u = staffData[l.staffId];
      const text = `${l.staffName} ${u?.desig || ''} ${l.cat || ''} ${
        l.note || ''
      } ${l.date} ${getTxnId(l.key)} ${l.amount}`.toLowerCase();
      return text.includes(term);
    });
  }, [logsWithBalData.enriched, headerSearchTerm, staffData]);

  const historyLogsFiltered = useMemo(() => {
    return [...logsWithBalData.enriched].reverse().filter((l) => {
      if (histStart && l.date < histStart) return false;
      if (histEnd && l.date > histEnd) return false;
      return true;
    });
  }, [logsWithBalData.enriched, histStart, histEnd]);

  const lookedUpTxn = useMemo(() => {
    const val = lookupTrxId.trim().toUpperCase();
    if (!val) return null;
    return logsWithBalData.enriched.find((l) => getTxnId(l.key) === val) || null;
  }, [lookupTrxId, logsWithBalData.enriched]);

  const reportData = useMemo(() => {
    const isMaster = !reportStaffId;
    let prevBalIndividual = 0;
    let prevBalCentral = 0;

    const filtered = logsWithBalData.logsList.filter((l) => {
      if (!isMaster && l.staffId !== reportStaffId) return false;
      if (l.date < reportStart) {
        if (l.type === 'income') {
          if (!isMaster) prevBalIndividual += l.amount;
          prevBalCentral += l.amount;
        } else {
          if (!isMaster) prevBalIndividual -= l.amount;
          prevBalCentral -= l.amount;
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
      const isInc = l.type === 'income';
      if (isInc) {
        if (!isMaster) runInd += l.amount;
        runCen += l.amount;
        ti += l.amount;
      } else {
        if (!isMaster) runInd -= l.amount;
        runCen -= l.amount;
        te += l.amount;
      }
      return {
        ...l,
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

  const isAdminEmail = isLoggedIn;

  return (
    <div id="brimp-root" data-theme={resolvedTheme}>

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
                  <span>Syncing to Firestore...</span>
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
        <div className="fixed top-12 left-1/2 -translate-x-1/2 z-[1000] max-w-sm w-[calc(100%-28px)] px-4 py-3 rounded-2xl shadow-xl border flex items-center justify-between gap-3 bg-[var(--bg-card)] border-[var(--border-color)]">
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
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs"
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

      <div className="app-shell">
        {/* GLOBAL HEADER */}
        {isLoggedIn && (
          <header className="app-global-header" id="global-header">
            <div className="header-main-row">
              <div className="header-left-group">
                <img
                  src={EMBEDDED_AVATAR_B64}
                  alt={devUser?.displayName || 'Developer'}
                  className="android-header-avatar"
                />
                <span className="android-header-title text-[var(--text-primary)]">
                  {devUser?.displayName || 'Developer'}
                </span>
              </div>
              <div className="header-actions-right">
                <span
                  className={`live-sync-indicator ${
                    !isOnline || !firebaseConnected ? 'offline' : ''
                  }`}
                  title={
                    isOnline && firebaseConnected
                      ? 'Synced with existing portal Firestore database'
                      : 'Offline Mode — Changes queued locally'
                  }
                >
                  <span
                    className={`sync-dot ${
                      syncPolling && isOnline && firebaseConnected
                        ? 'polling'
                        : ''
                    }`}
                    id="live-sync-dot"
                  ></span>
                  <span id="live-sync-text">
                    {!isOnline || !firebaseConnected
                      ? pendingQueue.length > 0
                        ? `Offline (${pendingQueue.length})`
                        : 'Offline'
                      : pendingQueue.length > 0
                      ? `Syncing (${pendingQueue.length})`
                      : 'Live'}
                  </span>
                </span>

                <div
                  className={`header-search-container ${
                    searchOpen ? 'open' : ''
                  }`}
                  id="header-search-container"
                >
                  <input
                    type="text"
                    id="search-input"
                    className="header-search-input"
                    placeholder="Search logs..."
                    value={headerSearchTerm}
                    onChange={(e) => {
                      setHeaderSearchTerm(e.target.value);
                      if (e.target.value.trim().length > 0 && !recentLogsOpen) {
                        setRecentLogsOpen(true);
                      }
                    }}
                  />
                </div>
                <button
                  className="header-icon-btn"
                  onClick={() => setSearchOpen((prev) => !prev)}
                  title="Search"
                >
                  <i className="fa-solid fa-magnifying-glass"></i>
                </button>
              </div>
            </div>

            {notice && notice.text && (
              <div
                className={`header-notice-row ${
                  notice.urgent ? 'urgent-notice' : ''
                }`}
                id="home-notice-showcase"
              >
                <div className="notice-update-label">
                  <span className="pulse-dot"></span> Update:
                </div>
                <div className="notice-marquee-container">
                  <div
                    id="home-notice-text"
                    className="notice-marquee-text"
                    style={{
                      color: notice.urgent
                        ? 'var(--danger)'
                        : 'var(--text-primary)',
                    }}
                  >
                    {notice.text}
                  </div>
                </div>
              </div>
            )}
          </header>
        )}

        {/* OFFICER READ-ONLY MY IMPREST BALANCE VIEW */}
        {isOfficerView && (
          <div id="brimp-officer-view" className="page py-2 space-y-4 !pb-10">
            <div className="w-full space-y-4">
              {/* Top Profile & Sync Strip */}
              <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-sm">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[rgba(16,185,129,0.12)] border border-[rgba(16,185,129,0.25)] text-[var(--accent)] flex items-center justify-center shrink-0">
                    <i className="fa-solid fa-wallet text-base"></i>
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-[var(--text-primary)] truncate leading-tight">
                      {devUser?.displayName || 'Officer'}
                    </p>
                    <p className="text-[11px] font-semibold text-[var(--text-secondary)] truncate">
                      {devUser?.personnelCode || devUser?.username || ''}
                      {devUser?.designation ? ` · ${devUser.designation}` : ''}
                    </p>
                  </div>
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

              {/* Office Notice */}
              {notice && notice.text && (
                <div
                  className={`px-4 py-2.5 rounded-2xl border flex items-center gap-2.5 text-xs font-bold ${
                    notice.urgent
                      ? 'bg-[rgba(239,68,68,0.08)] border-[rgba(239,68,68,0.3)] text-[var(--danger)]'
                      : 'bg-[rgba(14,165,233,0.08)] border-[rgba(14,165,233,0.25)] text-[var(--text-primary)]'
                  }`}
                >
                  <i
                    className={`fa-solid ${
                      notice.urgent ? 'fa-bullhorn text-[var(--danger)]' : 'fa-circle-info text-[var(--accent-secondary)]'
                    } shrink-0`}
                  ></i>
                  <span className="leading-snug">{notice.text}</span>
                </div>
              )}

              {matchedOfficerAccount ? (
                <>
                  {/* Hero Balance & Totals Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="md:col-span-2 w-full bg-gradient-to-br from-[#1e202e] via-[#2a2d3e] to-[#12131c] rounded-[24px] p-6 shadow-[0_15px_35px_-5px_rgba(15,23,42,0.3)] text-white border border-[rgba(255,255,255,0.1)] relative overflow-hidden flex flex-col justify-between">
                      <div className="flex items-start justify-between gap-3 mb-5">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-widest text-slate-300">
                            Balance with Central Vault
                          </p>
                          <p className="text-xs font-semibold text-slate-400 mt-0.5">
                            {matchedOfficerAccount.staff.name}
                            {matchedOfficerAccount.staff.desig
                              ? ` · ${matchedOfficerAccount.staff.desig}`
                              : ''}
                          </p>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold tracking-wide shrink-0 ${
                            matchedOfficerAccount.balance > 0
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                              : matchedOfficerAccount.balance < 0
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                              : 'bg-slate-500/20 text-slate-200 border border-slate-400/30'
                          }`}
                        >
                          {matchedOfficerAccount.balance > 0
                            ? 'অফিস থেকে পাওনা'
                            : matchedOfficerAccount.balance < 0
                            ? 'অফিসের পাওনা'
                            : 'Settled'}
                        </span>
                      </div>

                      <div>
                        <div className="text-3xl font-extrabold tracking-tight font-mono">
                          {matchedOfficerAccount.balance < 0 ? '-' : ''}৳
                          {Math.abs(matchedOfficerAccount.balance).toLocaleString('en-BD', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </div>
                        <p className="text-[11px] text-slate-300 mt-1.5">
                          {matchedOfficerAccount.balance > 0
                            ? 'Office owes you / Credit balance in vault'
                            : matchedOfficerAccount.balance < 0
                            ? 'Cash advance due back to office vault'
                            : 'Your account is completely settled with the office.'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-1 gap-3">
                      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-col justify-center">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                          অফিসে জমা (In)
                        </p>
                        <p className="text-xl font-extrabold text-[var(--accent)] font-mono mt-1">
                          ৳
                          {matchedOfficerAccount.totalIn.toLocaleString('en-BD', {
                            minimumFractionDigits: 0,
                            maximumFractionDigits: 2,
                          })}
                        </p>
                      </div>
                      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-col justify-center">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                          উত্তোলন / অগ্রিম (Out)
                        </p>
                        <p className="text-xl font-extrabold text-[var(--danger)] font-mono mt-1">
                          ৳
                          {matchedOfficerAccount.totalOut.toLocaleString('en-BD', {
                            minimumFractionDigits: 0,
                            maximumFractionDigits: 2,
                          })}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Transaction History */}
                  <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                        <i className="fa-solid fa-clock-rotate-left text-[var(--accent)]"></i>
                        My Transactions ({matchedOfficerAccount.logs.length})
                      </h3>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                        Read-Only
                      </span>
                    </div>

                    <div className="relative">
                      <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-[11px] text-[var(--text-secondary)]"></i>
                      <input
                        type="text"
                        placeholder="Search by date, category or note..."
                        value={officerSearch}
                        onChange={(e) => setOfficerSearch(e.target.value)}
                        className="form-input !pl-9 !py-2.5 !text-xs"
                      />
                    </div>

                    {(() => {
                      const q = officerSearch.trim().toLowerCase();
                      const filtered = q
                        ? matchedOfficerAccount.logs.filter(
                            (l) =>
                              String(l.date || '').toLowerCase().includes(q) ||
                              String(l.cat || '').toLowerCase().includes(q) ||
                              String(l.note || '').toLowerCase().includes(q) ||
                              String(l.key || '').toLowerCase().includes(q)
                          )
                        : matchedOfficerAccount.logs;

                      if (filtered.length === 0) {
                        return (
                          <div className="py-8 text-center text-xs font-semibold text-[var(--text-secondary)]">
                            No transactions found yet.
                          </div>
                        );
                      }

                      return (
                        <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                          {filtered.map((l) => {
                            const isIn = l.type === 'income';
                            return (
                              <div
                                key={l.key}
                                className="p-3 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] flex items-start justify-between gap-3"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-extrabold text-[var(--text-primary)]">
                                      {l.cat || (isIn ? 'অফিসে জমা' : 'অফিস থেকে উত্তোলন')}
                                    </span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                        isIn
                                          ? 'bg-[rgba(16,185,129,0.12)] text-[var(--accent)]'
                                          : 'bg-[rgba(239,68,68,0.12)] text-[var(--danger)]'
                                      }`}
                                    >
                                      {isIn ? 'অফিসে জমা' : 'উত্তোলন'}
                                    </span>
                                  </div>
                                  {l.note && (
                                    <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 break-words">
                                      {l.note}
                                    </p>
                                  )}
                                  <p className="text-[10px] font-mono text-[var(--text-secondary)] mt-1">
                                    {l.date} · Ref: {l.key}
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <p
                                    className={`text-sm font-extrabold font-mono ${
                                      isIn ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                                    }`}
                                  >
                                    {isIn ? '+' : '-'}৳
                                    {Number(l.amount || 0).toLocaleString('en-BD', {
                                      minimumFractionDigits: 0,
                                      maximumFractionDigits: 2,
                                    })}
                                  </p>
                                  <p className="text-[10px] font-mono text-[var(--text-secondary)] mt-0.5">
                                    Bal: {l.runningBal < 0 ? '-' : ''}৳
                                    {Math.abs(l.runningBal).toLocaleString('en-BD', {
                                      minimumFractionDigits: 0,
                                      maximumFractionDigits: 2,
                                    })}
                                  </p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                </>
              ) : (
                <div className="p-6 rounded-3xl bg-[var(--bg-card)] border border-[var(--border-color)] text-center space-y-3">
                  <div className="w-14 h-14 rounded-2xl bg-[rgba(245,158,11,0.12)] text-[var(--warning)] flex items-center justify-center mx-auto">
                    <i className="fa-solid fa-link-slash text-xl"></i>
                  </div>
                  <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                    Imprest Account Not Linked Yet
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed max-w-sm mx-auto">
                    No matching petty cash ledger was found for your portal login. Please ask the office (central vault) to add your matching mobile number or name in BRIMP.
                  </p>
                  <div className="p-3 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] text-left text-xs space-y-1 max-w-xs mx-auto">
                    <p>
                      <span className="font-bold text-[var(--text-secondary)]">Name:</span>{' '}
                      <span className="font-extrabold text-[var(--text-primary)]">
                        {devUser?.displayName || '—'}
                      </span>
                    </p>
                    <p>
                      <span className="font-bold text-[var(--text-secondary)]">ID / Clock:</span>{' '}
                      <span className="font-mono font-bold text-[var(--text-primary)]">
                        {devUser?.personnelCode || devUser?.username || '—'}
                      </span>
                    </p>
                    <p>
                      <span className="font-bold text-[var(--text-secondary)]">Phone:</span>{' '}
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
                Use your portal login to access BRIMP (Developer) or view your personal imprest balance (Officers).
              </p>
            </div>
          </div>
        )}

        {/* DASHBOARD PAGE */}
        {isLoggedIn && activePage === 'dashboard-page' && (
          <div id="dashboard-page" className="page pt-4">
            <button
              onClick={() => showPage('entry-page')}
              className="fixed brimp-fab right-4 w-14 h-14 bg-[var(--accent)] rounded-full flex items-center justify-center text-white shadow-[0_4px_20px_rgba(16,185,129,0.4)] z-40 transition-transform active:scale-95 border border-[rgba(16,185,129,0.5)] cursor-pointer"
              title="Post Transaction"
            >
              <i className="fas fa-plus text-2xl"></i>
            </button>

            {/* Debit/Balance Card */}
            <div className="flex justify-center mb-8 group perspective mt-2">
              <div className="w-full max-w-sm aspect-[1.586/1] bg-gradient-to-br from-[#1e202e] via-[#2a2d3e] to-[#12131c] rounded-[24px] p-6 shadow-[0_15px_35px_-5px_rgba(15,23,42,0.3)] relative overflow-hidden text-white border border-[rgba(255,255,255,0.1)] flex flex-col justify-between transform transition-transform duration-500">
                <div
                  className="absolute inset-0 opacity-20 mix-blend-overlay pointer-events-none"
                  style={{ backgroundImage: `url('${EMBEDDED_CARBON_B64}')` }}
                ></div>
                <div className="absolute -right-10 -top-10 w-48 h-48 bg-[var(--accent)] rounded-full blur-[60px] opacity-20 pointer-events-none"></div>

                <div className="flex justify-between items-start z-10">
                  <div>
                    <h3 className="text-[10px] font-black tracking-[0.25em] text-slate-300 uppercase">
                      G4S Imprest
                    </h3>
                    <div className="flex items-center gap-1.5 mt-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse shadow-[0_0_8px_var(--accent)]"></span>
                      <span className="text-[8px] font-bold text-[var(--accent)] uppercase tracking-widest">
                        Active Vault
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <i className="fa-solid fa-wifi rotate-90 text-slate-400 text-sm opacity-80"></i>
                    <i className="fa-brands fa-cc-visa text-3xl text-[rgba(255,255,255,0.9)] drop-shadow-sm"></i>
                  </div>
                </div>

                <div className="z-10 mt-1">
                  <div className="w-9 h-7 rounded bg-gradient-to-br from-[#e5b746] to-[#b38522] shadow-sm border border-[rgba(253,224,71,0.3)] flex items-center justify-center relative overflow-hidden">
                    <svg
                      width="100%"
                      height="100%"
                      viewBox="0 0 40 30"
                      xmlns="http://www.w3.org/2000/svg"
                      className="absolute inset-0 opacity-40"
                    >
                      <path
                        d="M0 10h40v2H0zM0 20h40v2H0zM10 0v40h2V0zM30 0v40h2V0z"
                        fill="#000"
                        fillRule="evenodd"
                      />
                    </svg>
                  </div>
                </div>

                <div className="z-10 mt-2">
                  <p className="flex items-center gap-2 text-[9px] font-semibold text-slate-400 uppercase tracking-widest mb-1">
                    Available Balance
                    {logsWithBalData.centralBalance > 0 && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[rgba(239,68,68,0.1)] text-[var(--danger)] flex items-center gap-1 border border-[rgba(239,68,68,0.3)]">
                        <span className="w-2 h-2 rounded-full bg-[var(--danger)] shadow-[0_0_5px_var(--danger)]"></span>{' '}
                        কাফি দিবে
                      </span>
                    )}
                    {logsWithBalData.centralBalance < 0 && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[rgba(16,185,129,0.1)] text-[var(--accent)] flex items-center gap-1 border border-[rgba(16,185,129,0.3)]">
                        <span className="w-2 h-2 rounded-full bg-[var(--accent)] shadow-[0_0_5px_var(--accent)]"></span>{' '}
                        কাফি পাবে
                      </span>
                    )}
                  </p>
                  <div className="flex items-baseline gap-1.5">
                    <span
                      className="text-sm font-bold text-slate-400"
                      id="card-curr-label"
                    >
                      BDT
                    </span>
                    <h2
                      className="text-3xl font-black tracking-tight text-white drop-shadow-md"
                      id="cb-display"
                    >
                      {Math.abs(logsWithBalData.centralBalance).toLocaleString(
                        'en-BD',
                        {
                          minimumFractionDigits: 2,
                        }
                      )}
                    </h2>
                  </div>
                </div>

                <div className="flex justify-between items-end z-10 mt-3 pt-3 border-t border-[rgba(255,255,255,0.1)]">
                  <div>
                    <p className="text-[7px] font-bold text-slate-400 uppercase tracking-widest mb-1">
                      Card Holder
                    </p>
                    <p className="text-[11px] font-bold text-slate-200 tracking-widest uppercase font-mono">
                      Abdullahil Kuafi
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[7px] font-bold text-slate-400 uppercase tracking-widest mb-1">
                      Valid Thru
                    </p>
                    <p className="text-[11px] font-bold text-slate-200 tracking-wider font-mono">
                      12/28
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="staff-directory-card mb-8 !rounded-[24px]">
              <div className="px-5 py-3.5 bg-[var(--bg-main)] border-b border-[var(--border-color)] flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[rgba(16,185,129,0.18)] to-[rgba(14,165,233,0.08)] border border-[rgba(16,185,129,0.3)] flex items-center justify-center text-[var(--accent)]">
                    <i className="fa-solid fa-calendar-day text-xs"></i>
                  </div>
                  <div>
                    <h3
                      className="font-extrabold text-[var(--text-primary)] tracking-wide text-xs uppercase leading-tight"
                      id="month-label"
                    >
                      {getDhakaMonthLabel()}
                    </h3>
                    <p className="text-[9.5px] font-semibold text-[var(--text-secondary)]">
                      Monthly Cashflow Overview
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-mono font-bold text-[var(--accent)]">
                  BDT Ledger
                </span>
              </div>

              <div className="p-4 grid grid-cols-2 gap-3.5">
                <div className="relative overflow-hidden rounded-2xl p-3.5 bg-gradient-to-br from-[rgba(16,185,129,0.12)] via-[rgba(16,185,129,0.05)] to-transparent border border-[rgba(16,185,129,0.3)] shadow-sm">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[9.5px] font-extrabold text-[var(--accent)] uppercase tracking-wider">
                      Monthly In
                    </span>
                    <span className="w-7 h-7 rounded-xl bg-[rgba(16,185,129,0.16)] border border-[rgba(16,185,129,0.3)] flex items-center justify-center text-[var(--accent)]">
                      <i className="fa-solid fa-arrow-down-long text-xs"></i>
                    </span>
                  </div>
                  <p
                    className="text-[15px] font-black text-[var(--accent)] tabular-nums tracking-tight whitespace-nowrap"
                    id="month-received"
                  >
                    {fmt(logsWithBalData.monthlyIn)}
                  </p>
                  <span className="text-[9px] font-bold text-[var(--text-secondary)] mt-1 block">
                    অফিসে জমা · Cash In
                  </span>
                </div>

                <div className="relative overflow-hidden rounded-2xl p-3.5 bg-gradient-to-br from-[rgba(239,68,68,0.12)] via-[rgba(239,68,68,0.05)] to-transparent border border-[rgba(239,68,68,0.3)] shadow-sm">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[9.5px] font-extrabold text-[var(--danger)] uppercase tracking-wider">
                      Monthly Out
                    </span>
                    <span className="w-7 h-7 rounded-xl bg-[rgba(239,68,68,0.16)] border border-[rgba(239,68,68,0.3)] flex items-center justify-center text-[var(--danger)]">
                      <i className="fa-solid fa-arrow-up-long text-xs"></i>
                    </span>
                  </div>
                  <p
                    className="text-[15px] font-black text-[var(--danger)] tabular-nums tracking-tight whitespace-nowrap"
                    id="month-advanced"
                  >
                    {fmt(logsWithBalData.monthlyOut)}
                  </p>
                  <span className="text-[9px] font-bold text-[var(--text-secondary)] mt-1 block">
                    অফিস থেকে উত্তোলন · Cash Out
                  </span>
                </div>
              </div>
            </div>

            <button
              onClick={() => setRecentLogsOpen((prev) => !prev)}
              className="w-full flex items-center justify-between font-bold text-[var(--text-primary)] mb-4 px-4 py-3.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-[var(--card-shadow)] uppercase text-[11px] tracking-widest outline-none cursor-pointer transition-all hover:border-[var(--accent)]"
            >
              <span className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-xl bg-[rgba(16,185,129,0.12)] border border-[rgba(16,185,129,0.25)] flex items-center justify-center text-[var(--accent)]">
                  <i className="fa-solid fa-clock-rotate-left text-xs"></i>
                </span>
                <span>Recent Transactions</span>
                <span className="text-[10px] font-mono font-bold text-[var(--accent)]">
                  · {recentLogsFiltered.length}
                </span>
              </span>
              <span className="w-7 h-7 rounded-lg bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center justify-center">
                <i
                  id="recent-logs-icon"
                  className={`fa-solid fa-chevron-down text-[var(--text-secondary)] text-[10px] transition-transform duration-300 ${
                    recentLogsOpen ? 'rotate-180 text-[var(--accent)]' : ''
                  }`}
                ></i>
              </span>
            </button>

            {recentLogsOpen && (
              <div id="recent-logs" className="space-y-4">
                {recentLogsFiltered.length === 0 ? (
                  <div className="bg-[var(--bg-card)] border border-[var(--border-color)] rounded-[22px] py-10 px-4 text-center shadow-[var(--card-shadow)]">
                    <div className="w-12 h-12 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center justify-center mx-auto mb-3 text-[var(--text-secondary)]">
                      <i className="fa-solid fa-receipt text-lg"></i>
                    </div>
                    <p className="text-[var(--text-secondary)] text-xs uppercase font-bold tracking-wider">
                      No recent transactions
                    </p>
                  </div>
                ) : (
                  recentLogsFiltered.map((l) => {
                    const isInc = l.type === 'income';
                    const u = staffData[l.staffId];
                    const staffGid = getStaffG4SId(l.staffId);
                    return (
                      <div
                        key={l.key}
                        className={`txn-showcase-card ${
                          isInc ? 'txn-income' : 'txn-expense'
                        }`}
                      >
                        {/* Top Luminous Accent Strip */}
                        <div
                          className={`h-1.5 w-full ${
                            isInc
                              ? 'bg-gradient-to-r from-[#10b981] via-[#34d399] to-[#0ea5e9]'
                              : 'bg-gradient-to-r from-[#ef4444] via-[#f97316] to-[#f43f5e]'
                          }`}
                        ></div>

                        {/* Top Meta Header Strip */}
                        <div className="px-4 py-2.5 bg-[var(--bg-main)] border-b border-[var(--border-color)] flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-[10px] font-bold text-[var(--text-secondary)]">
                            <span className="font-mono font-extrabold text-[var(--text-primary)] tracking-wide">
                              <i className="fa-solid fa-hashtag text-[9px] text-[var(--accent)] mr-0.5"></i>
                              {getTxnId(l.key)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              <i className="fa-regular fa-calendar mr-1 text-[9px]"></i>
                              {l.date}
                            </span>
                          </div>
                          <span
                            className={`text-[10px] font-extrabold tracking-wide flex items-center gap-1 ${
                              isInc
                                ? 'text-[var(--accent)]'
                                : 'text-[var(--danger)]'
                            }`}
                          >
                            <i
                              className={`fa-solid ${
                                isInc
                                  ? 'fa-circle-arrow-down'
                                  : 'fa-circle-arrow-up'
                              } text-[10px]`}
                            ></i>
                            {isInc ? 'অফিসে জমা' : 'অফিস থেকে উত্তোলন'}
                          </span>
                        </div>

                        {/* Main Card Body */}
                        <div className="p-4">
                          <div className="flex justify-between items-start gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border shadow-sm ${
                                  isInc
                                    ? 'bg-gradient-to-br from-[rgba(16,185,129,0.16)] to-[rgba(14,165,233,0.08)] border-[rgba(16,185,129,0.3)] text-[var(--accent)]'
                                    : 'bg-gradient-to-br from-[rgba(239,68,68,0.16)] to-[rgba(249,115,22,0.08)] border-[rgba(239,68,68,0.3)] text-[var(--danger)]'
                                }`}
                              >
                                <i
                                  className={`fa-solid ${
                                    isInc
                                      ? 'fa-arrow-down-long'
                                      : 'fa-arrow-up-long'
                                  } text-base`}
                                ></i>
                              </div>
                              <div className="min-w-0">
                                <h4 className="text-[14px] font-extrabold text-[var(--text-primary)] leading-snug truncate">
                                  {l.staffName}
                                </h4>
                                <p className="text-[10.5px] font-semibold text-[var(--text-secondary)] mt-0.5 truncate">
                                  {u ? u.desig : 'Personnel'} · {l.cat || 'TRX'}
                                </p>
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <p
                                className={`text-[16px] font-black tabular-nums tracking-tight leading-none ${
                                  isInc
                                    ? 'text-[var(--accent)]'
                                    : 'text-[var(--danger)]'
                                }`}
                              >
                                {isInc ? '+' : '-'} {fmt(l.amount)}
                              </p>
                              <span className="text-[9px] font-bold text-[var(--text-secondary)] uppercase tracking-wider mt-1 block">
                                {isInc ? 'Credit Entry' : 'Debit Entry'}
                              </span>
                            </div>
                          </div>

                          {/* 2-Column Running Balance Strip */}
                          <div className="grid grid-cols-2 gap-2.5 mt-3.5 p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)]">
                            <div className="flex flex-col">
                              <span className="text-[8.5px] font-bold text-[var(--text-secondary)] uppercase tracking-wider flex items-center gap-1">
                                <i className="fa-solid fa-user-check text-[#0ea5e9] text-[8px]"></i>
                                Individual Bal
                              </span>
                              <span className="text-[11.5px] font-extrabold text-[#0ea5e9] tabular-nums mt-0.5">
                                {fmt(l.sb)}
                              </span>
                            </div>
                            <div className="flex flex-col border-l border-[var(--border-color)] pl-2.5">
                              <span className="text-[8.5px] font-bold text-[var(--text-secondary)] uppercase tracking-wider flex items-center gap-1">
                                <i className="fa-solid fa-building-columns text-[var(--accent)] text-[8px]"></i>
                                Central Vault
                              </span>
                              <span className="text-[11.5px] font-extrabold text-[var(--text-primary)] tabular-nums mt-0.5">
                                {fmt(l.cb)}
                              </span>
                            </div>
                          </div>

                          {/* Optional Narration Note */}
                          {l.note && (
                            <div className="mt-3 px-3 py-2 rounded-xl bg-[rgba(14,165,233,0.05)] border border-[rgba(14,165,233,0.18)] flex items-start gap-2">
                              <i className="fa-regular fa-comment-dots text-[var(--accent-secondary)] text-xs mt-0.5 shrink-0"></i>
                              <p className="text-[10.5px] font-medium text-[var(--text-secondary)] leading-relaxed">
                                {l.note}
                              </p>
                            </div>
                          )}

                          {/* Bottom Action Footer */}
                          <div className="flex justify-between items-center mt-3.5 pt-3 border-t border-dashed border-[var(--border-color)]">
                            <span className="text-[9.5px] font-mono font-bold text-[var(--text-secondary)] flex items-center gap-1.5">
                              <i className="fa-solid fa-id-badge text-[var(--accent)]"></i>
                              {staffGid}
                            </span>
                            <button
                              onClick={() => {
                                setCurrentMemoData(l);
                                setMemoModalOpen(true);
                              }}
                              className={`px-3.5 py-1.5 rounded-xl text-[10.5px] font-extrabold uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer border ${
                                isInc
                                  ? 'bg-[rgba(16,185,129,0.1)] border-[rgba(16,185,129,0.3)] text-[var(--accent)] hover:bg-[rgba(16,185,129,0.18)]'
                                  : 'bg-[rgba(239,68,68,0.1)] border-[rgba(239,68,68,0.3)] text-[var(--danger)] hover:bg-[rgba(239,68,68,0.18)]'
                              }`}
                            >
                              <i className="fa-solid fa-share-nodes"></i> Share Memo
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        )}

        {/* NEW ENTRY PAGE */}
        {isLoggedIn && activePage === 'entry-page' && (
          <div id="entry-page" className="page pt-4">
            <div className="sticky-page-header">
              <button
                onClick={() => showPage('dashboard-page', 'nav-home')}
                className="w-10 h-10 flex items-center justify-center bg-[var(--bg-card)] border border-[var(--border-color)] rounded-xl shadow-sm text-[var(--text-primary)] shrink-0 cursor-pointer"
              >
                <i className="fas fa-arrow-left"></i>
              </button>
              <h2 className="text-xl font-bold text-[var(--text-primary)]">
                Post Transaction
              </h2>
            </div>

            <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-6 rounded-[28px] shadow-[var(--card-shadow)] mb-6">
              <div className="form-group relative">
                <label className="form-label">Search Personnel</label>
                <i className="fa-solid fa-magnifying-glass absolute left-4 top-[38px] text-[var(--text-secondary)] text-xs"></i>
                <input
                  id="staff-search"
                  type="text"
                  placeholder="Search by name or ID..."
                  value={staffSearchQuery}
                  onChange={(e) => setStaffSearchQuery(e.target.value)}
                  className="form-input !pl-10"
                />
              </div>

              {staffSearchQuery.trim().length > 0 && (
                <div
                  id="search-results"
                  className="max-h-48 overflow-y-auto mb-4 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-xl shadow-inner divide-y divide-[var(--border-color)]"
                >
                  {staffSearchResults.length === 0 ? (
                    <p className="p-4 text-center text-[10px] text-[var(--text-secondary)] font-bold uppercase">
                      No Personnel Found
                    </p>
                  ) : (
                    staffSearchResults.map(({ id, u, gid }) => (
                      <div
                        key={id}
                        onClick={() => {
                          setSelectedStaff({ id, name: u.name, gid });
                          setStaffSearchQuery('');
                        }}
                        className="search-item"
                      >
                        <p className="text-[11px] font-bold text-[var(--text-primary)] uppercase">
                          {u.name}
                        </p>
                        <p className="text-[9px] text-[var(--text-secondary)] font-bold uppercase tracking-tight">
                          {gid} | {u.desig}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              )}

              {selectedStaff && (
                <div
                  id="selected-staff-view"
                  className="mb-4 p-4 bg-[rgba(16,185,129,0.1)] border border-[rgba(16,185,129,0.2)] rounded-xl flex justify-between items-center"
                >
                  <div>
                    <p
                      id="sel-name"
                      className="text-xs font-black text-[var(--accent)]"
                    >
                      {selectedStaff.name}
                    </p>
                    <p
                      id="sel-id"
                      className="text-[9px] font-bold text-[var(--text-secondary)] uppercase tracking-tighter mt-1"
                    >
                      {selectedStaff.gid}
                    </p>
                  </div>
                  <button
                    onClick={() => setSelectedStaff(null)}
                    className="text-[var(--text-secondary)] hover:text-[var(--danger)] transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-circle-xmark text-lg"></i>
                  </button>
                </div>
              )}

              <div className="form-group text-center my-6 relative">
                <label className="form-label !mb-0 absolute top-0 left-1/2 -translate-x-1/2">
                  Amount
                </label>
                <input
                  id="m-amt"
                  type="number"
                  placeholder="0.00"
                  value={entryAmt}
                  onChange={(e) => setEntryAmt(e.target.value)}
                  className="w-full text-4xl font-black text-center py-6 bg-transparent text-[var(--accent)] outline-none placeholder:text-[rgba(16,185,129,0.3)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 mb-4">
                <div className="form-group">
                  <label className="form-label">Category</label>
                  <select
                    id="m-cat"
                    value={entryCat}
                    onChange={(e) => setEntryCat(e.target.value)}
                    className="form-select"
                  >
                    <option>Amount Advanced</option>
                    <option>Vouchers Received</option>
                    <option>Due Paid</option>
                    <option>Amount Returned</option>
                    <option>Vouchers Returned</option>
                    <option>Amount Received</option>
                    <option>Others (See Note)</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Date</label>
                  <input
                    id="m-date"
                    type="date"
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    className="form-input"
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Narration</label>
                <textarea
                  id="m-note"
                  placeholder="Optional notes..."
                  value={entryNote}
                  onChange={(e) => setEntryNote(e.target.value)}
                  className="form-input h-20 resize-none"
                ></textarea>
              </div>

              <div className="flex gap-3 mb-6">
                <button
                  type="button"
                  onClick={() => setEntryType('income')}
                  id="ti"
                  className={`flex-1 py-3 rounded-xl font-bold border flex flex-col items-center gap-1 transition-all cursor-pointer ${
                    entryType === 'income'
                      ? 'bg-[rgba(16,185,129,0.1)] border-[rgba(16,185,129,0.3)] text-[var(--accent)] shadow-[0_4px_15px_rgba(16,185,129,0.1)]'
                      : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-secondary)]'
                  }`}
                >
                  <i className="fa-solid fa-plus-circle text-lg"></i>
                  <span className="text-[10px]">অফিসে জমা</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEntryType('expense')}
                  id="te"
                  className={`flex-1 py-3 rounded-xl font-bold border flex flex-col items-center gap-1 transition-all cursor-pointer ${
                    entryType === 'expense'
                      ? 'bg-[rgba(239,68,68,0.1)] border-[rgba(239,68,68,0.3)] text-[var(--danger)] shadow-[0_4px_15px_rgba(239,68,68,0.1)]'
                      : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-secondary)]'
                  }`}
                >
                  <i className="fa-solid fa-minus-circle text-lg"></i>
                  <span className="text-[10px]">অফিস থেকে উত্তোলন</span>
                </button>
              </div>

              <button onClick={handlePostTxn} className="btn-action py-4">
                <i className="fa-solid fa-cloud-arrow-up"></i> Execute Transaction
              </button>
            </div>
          </div>
        )}

        {/* STAFF ACCOUNTS PAGE */}
        {isLoggedIn && activePage === 'users-page' && (
          <div id="users-page" className="page pt-4">
            <div className="sticky-page-header">
              <div className="w-10 h-10 bg-[rgba(16,185,129,0.1)] border border-[rgba(16,185,129,0.2)] rounded-xl flex items-center justify-center text-[var(--accent)] shadow-sm shrink-0">
                <i className="fa-solid fa-users-viewfinder text-lg"></i>
              </div>
              <div>
                <p className="text-[9px] text-[var(--text-secondary)] font-bold uppercase tracking-widest leading-tight">
                  Directory
                </p>
                <h2 className="text-xl font-bold text-[var(--text-primary)] leading-tight">
                  Staff Accounts
                </h2>
              </div>
            </div>

            <div id="staff-list" className="staff-directory-frame space-y-4">
              {sortedStaffKeys.length === 0 ? (
                <p className="text-center text-[var(--text-secondary)] text-xs py-10 uppercase font-bold tracking-wider">
                  No Personnel Data
                </p>
              ) : (
                sortedStaffKeys.map((id, idx) => {
                  const u = staffData[id];
                  const g4sUserId = `G4SXXXX${(idx + 1)
                    .toString()
                    .padStart(2, '0')}`;
                  const initials = u.name
                    ? u.name
                        .split(' ')
                        .map((n) => n[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase()
                    : 'G4';
                  return (
                    <div key={id} className="staff-directory-card">
                      <div className="nexus-header !bg-gradient-to-r from-[rgba(16,185,129,0.08)] via-transparent to-[rgba(14,165,233,0.08)]">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-lg bg-[rgba(16,185,129,0.15)] border border-[rgba(16,185,129,0.35)] text-[var(--accent)] text-[10px] font-black flex items-center justify-center">
                            {initials}
                          </span>
                          <span className="nexus-header-label">{g4sUserId}</span>
                        </div>
                        <span className="text-[10px] font-semibold text-[var(--text-secondary)]">
                          {u.desig}
                        </span>
                      </div>
                      <div className="nexus-body">
                        <div className="nexus-row">
                          <span className="nexus-key">Name</span>
                          <span className="nexus-val">: {u.name}</span>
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
                          <span className="nexus-key">Email</span>
                          <span className="nexus-val">: {u.email}</span>
                        </div>
                        <div className="nexus-row !pt-2.5">
                          <span className="nexus-key !text-[var(--accent)] font-extrabold">
                            Balance
                          </span>
                          <span className="nexus-val text-[var(--accent)] font-black tabular-nums">
                            : {fmt(u.balance)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TOOLS PAGE */}
        {isLoggedIn && activePage === 'settings-page' && (
          <div id="settings-page" className="page pt-4">
            <div className="sticky-page-header">
              <h2 className="text-xl font-bold flex items-center gap-3 text-[var(--text-primary)]">
                <i className="fa-solid fa-gears text-[var(--accent)]"></i> System
                Tools
              </h2>
            </div>

            <div className="tools-section-card">
              <div
                onClick={() => showPage('summary-page')}
                className="setting-row"
              >
                <div className="setting-info flex items-center gap-4">
                  <div className="setting-icon !bg-[rgba(14,165,233,0.1)] !text-[var(--accent-secondary)]">
                    <i className="fas fa-chart-pie"></i>
                  </div>
                  <div>
                    <h4>Balance Summary</h4>
                    <p>View & export all staff & central balances</p>
                  </div>
                </div>
                <i className="fas fa-chevron-right text-[var(--text-secondary)]"></i>
              </div>

              <div
                onClick={() => showPage('reports-page')}
                className="setting-row"
              >
                <div className="setting-info flex items-center gap-4">
                  <div className="setting-icon">
                    <i className="fas fa-file-invoice"></i>
                  </div>
                  <div>
                    <h4>Ledger Reports</h4>
                    <p>Generate & export statements</p>
                  </div>
                </div>
                <i className="fas fa-chevron-right text-[var(--text-secondary)]"></i>
              </div>

              <div
                onClick={() => showPage('trxid-lookup-page')}
                className="setting-row"
              >
                <div className="setting-info flex items-center gap-4">
                  <div className="setting-icon">
                    <i className="fas fa-search"></i>
                  </div>
                  <div>
                    <h4>TRXID Lookup</h4>
                    <p>Find specific transaction memos</p>
                  </div>
                </div>
                <i className="fas fa-chevron-right text-[var(--text-secondary)]"></i>
              </div>

              <div
                onClick={() => showPage('staff-mgmt-page')}
                className="setting-row"
              >
                <div className="setting-info flex items-center gap-4">
                  <div className="setting-icon">
                    <i className="fas fa-user-plus"></i>
                  </div>
                  <div>
                    <h4>Staff Management</h4>
                    <p>Add or edit personnel profiles</p>
                  </div>
                </div>
                <i className="fas fa-chevron-right text-[var(--text-secondary)]"></i>
              </div>

              <div
                onClick={() => showPage('history-page')}
                className="setting-row"
              >
                <div className="setting-info flex items-center gap-4">
                  <div className="setting-icon">
                    <i className="fas fa-list-check"></i>
                  </div>
                  <div>
                    <h4>Transaction History</h4>
                    <p>View and reverse raw logs</p>
                  </div>
                </div>
                <i className="fas fa-chevron-right text-[var(--text-secondary)]"></i>
              </div>

              {isAdminEmail && (
                <div
                  id="admin-notice-tool"
                  className="setting-row"
                  onClick={() => showPage('notice-mgmt-page')}
                >
                  <div className="setting-info flex items-center gap-4">
                    <div className="setting-icon !bg-[rgba(245,158,11,0.1)] !text-[var(--warning)]">
                      <i className="fas fa-bullhorn"></i>
                    </div>
                    <div>
                      <h4>Notice Management</h4>
                      <p>Broadcast updates to dashboard</p>
                    </div>
                  </div>
                  <i className="fas fa-chevron-right text-[var(--text-secondary)]"></i>
                </div>
              )}

              <div className="setting-row !cursor-default">
                <div className="setting-info flex items-center gap-4">
                  <div className="setting-icon !bg-[rgba(16,185,129,0.12)] !text-[var(--accent)]">
                    <i className="fa-solid fa-cloud-bolt"></i>
                  </div>
                  <div>
                    <h4>Database Sync</h4>
                    <p>
                      {firebaseConnected && isOnline
                        ? `Connected to portal Firestore · @${devUser?.username || 'developer'}`
                        : 'Offline cache active · Auto-syncs when online'}
                    </p>
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold uppercase tracking-wider shrink-0 ${
                    firebaseConnected && isOnline
                      ? 'bg-[rgba(16,185,129,0.12)] text-[var(--accent)]'
                      : 'bg-[rgba(245,158,11,0.12)] text-[var(--warning)]'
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
                onClick={handleExportVaultJson}
                className="setting-row"
              >
                <div className="setting-info flex items-center gap-4">
                  <div className="setting-icon !bg-[rgba(16,185,129,0.12)] !text-[var(--accent)]">
                    <i className="fa-solid fa-file-export"></i>
                  </div>
                  <div>
                    <h4>Export Vault JSON Backup</h4>
                    <p>Download all current staff, logs &amp; notice as JSON</p>
                  </div>
                </div>
                <i className="fas fa-chevron-right text-[var(--text-secondary)]"></i>
              </div>
            </div>
          </div>
        )}

        {/* BALANCE SUMMARY PAGE (WITH INDIVIDUAL USERS PDF EXPORT) */}
        {isLoggedIn && activePage === 'summary-page' && (
          <div id="summary-page" className="page pt-4">
            <div className="sticky-page-header justify-between">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => showPage('settings-page')}
                  className="w-10 h-10 flex items-center justify-center bg-[var(--bg-card)] border border-[var(--border-color)] rounded-xl shadow-sm text-[var(--text-primary)] shrink-0 cursor-pointer"
                >
                  <i className="fas fa-arrow-left"></i>
                </button>
                <div>
                  <p className="text-[9px] text-[var(--text-secondary)] font-bold uppercase tracking-widest leading-tight">
                    Vault Overview
                  </p>
                  <h2 className="text-xl font-bold text-[var(--text-primary)] leading-tight">
                    Balance Summary
                  </h2>
                </div>
              </div>
              <button
                onClick={exportSummaryPDF}
                disabled={exportingSummary}
                className="btn-action !w-auto !py-2 !px-3.5 !text-xs !rounded-xl !bg-[rgba(239,68,68,0.12)] !border-[rgba(239,68,68,0.3)] !text-[var(--danger)] shrink-0"
                title="Download Balance Summary PDF"
              >
                <i className="fas fa-file-pdf"></i>
                <span>{exportingSummary ? 'Exporting...' : 'Download PDF'}</span>
              </button>
            </div>

            <div className="staff-directory-frame mb-8">
              <div className="px-4 py-3 mb-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] flex justify-between items-center shadow-sm">
                <span className="text-[10.5px] font-extrabold text-[var(--text-primary)] uppercase tracking-wider flex items-center gap-2">
                  <i className="fa-solid fa-users text-[var(--accent)]"></i>
                  Personnel Directory ({sortedStaffKeys.length})
                </span>
                <span className="text-[10.5px] font-extrabold text-[var(--text-secondary)] uppercase tracking-wider">
                  Net Balance
                </span>
              </div>
              <div id="summary-list" className="space-y-3">
                {sortedStaffKeys.length === 0 ? (
                  <div className="bg-[var(--bg-card)] border border-[var(--border-color)] rounded-2xl py-10 text-center">
                    <p className="text-[var(--text-secondary)] text-xs uppercase font-bold tracking-wider">
                      No Data Available
                    </p>
                  </div>
                ) : (
                  sortedStaffKeys.map((id, idx) => {
                    const u = staffData[id];
                    const gid = `G4SXXXX${(idx + 1)
                      .toString()
                      .padStart(2, '0')}`;
                    const isPos = u.balance >= 0;
                    const initials = u.name
                      ? u.name
                          .split(' ')
                          .map((n) => n[0])
                          .join('')
                          .slice(0, 2)
                          .toUpperCase()
                      : 'G4';
                    return (
                      <div
                        key={id}
                        className="staff-directory-card !rounded-2xl p-4 flex justify-between items-center gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center font-black text-xs shrink-0 border ${
                              isPos
                                ? 'bg-[rgba(16,185,129,0.12)] border-[rgba(16,185,129,0.3)] text-[var(--accent)]'
                                : 'bg-[rgba(239,68,68,0.12)] border-[rgba(239,68,68,0.3)] text-[var(--danger)]'
                            }`}
                          >
                            {initials}
                          </div>
                          <div className="min-w-0">
                            <p className="text-[13.5px] font-extrabold text-[var(--text-primary)] truncate">
                              {u.name}
                            </p>
                            <p className="text-[10px] text-[var(--text-secondary)] font-bold tracking-wider uppercase mt-0.5 truncate">
                              <span className="font-mono text-[var(--accent)]">
                                {gid}
                              </span>{' '}
                              · {u.desig}
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p
                            className={`text-[14.5px] font-black tabular-nums ${
                              isPos
                                ? 'text-[var(--accent)]'
                                : 'text-[var(--danger)]'
                            }`}
                          >
                            {fmt(u.balance)}
                          </p>
                          <span className="text-[8.5px] font-bold text-[var(--text-secondary)] block mt-0.5">
                            {u.balance > 0
                              ? 'অফিসের নিকট পাওনা'
                              : u.balance < 0
                              ? 'অফিস পাওনা'
                              : 'Settled'}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* PRINTABLE / EXPORTABLE BALANCE SUMMARY SHEET */}
            <div className="bg-white rounded-xl overflow-hidden shadow-lg border border-slate-200 mb-28">
              <div className="report-scroll-container">
                <div
                  id="summary-pdf-content"
                  className="p-6 text-[10px] min-w-[600px] relative font-sans overflow-hidden bg-white"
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
                      opacity: 0.06,
                      pointerEvents: 'none',
                      zIndex: 0,
                    }}
                  />
                  <div className="relative z-10">
                    <div className="flex justify-between items-start mb-2">
                      <img
                        src={EMBEDDED_LOGO_B64}
                        alt="G4S Logo"
                        className="h-10 w-auto object-contain"
                      />
                      <div className="text-right flex-1">
                        <h1 className="font-black text-sm mb-0.5 uppercase tracking-widest text-slate-800">
                          Imprest Account, G4S Cumilla Branch
                        </h1>
                        <p className="font-bold text-slate-500 mb-0.5 text-[9px]">
                          44/A, Judge Court Road, Cumilla -3500
                        </p>
                      </div>
                    </div>
                    <p className="text-center text-[10px] text-slate-600 mb-4 font-bold border-b border-slate-200 pb-2 uppercase">
                      PERSONNEL & CENTRAL BALANCE SUMMARY AS ON {getDhakaDate()}
                    </p>

                  <table className="w-full border-collapse border border-slate-200">
                    <thead>
                      <tr className="bg-slate-100 text-[8.5px] text-slate-700 border-b border-slate-200">
                        <th className="p-2 border border-slate-300 text-left">
                          SL
                        </th>
                        <th className="p-2 border border-slate-300 text-left">
                          STAFF ID
                        </th>
                        <th className="p-2 border border-slate-300 text-left">
                          PERSONNEL NAME
                        </th>
                        <th className="p-2 border border-slate-300 text-left">
                          DESIGNATION
                        </th>
                        <th className="p-2 border border-slate-300 text-left">
                          CONTACT
                        </th>
                        <th className="p-2 border border-slate-300 text-right">
                          CURRENT BALANCE
                        </th>
                      </tr>
                    </thead>
                    <tbody className="text-slate-800">
                      {sortedStaffKeys.map((id, idx) => {
                        const u = staffData[id];
                        const gid = `G4SXXXX${(idx + 1)
                          .toString()
                          .padStart(2, '0')}`;
                        return (
                          <tr key={id} className="text-[9px]">
                            <td className="p-2 border border-slate-300 text-slate-700">
                              {idx + 1}
                            </td>
                            <td className="p-2 border border-slate-300 text-slate-700 font-mono">
                              {gid}
                            </td>
                            <td className="p-2 border border-slate-300 text-slate-800 font-bold">
                              {u.name}
                            </td>
                            <td className="p-2 border border-slate-300 text-slate-700">
                              {u.desig}
                            </td>
                            <td className="p-2 border border-slate-300 text-slate-700">
                              {u.phone}
                            </td>
                            <td
                              className={`p-2 border border-slate-300 text-right font-bold ${
                                u.balance >= 0
                                  ? 'text-teal-700'
                                  : 'text-rose-700'
                              }`}
                            >
                              {fmt(u.balance)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                    <div className="mt-6 border-t-2 border-slate-300 pt-4 text-right pb-2">
                      <p className="text-xs uppercase font-black text-slate-900">
                        Total Central Balance:{' '}
                        <span className="text-blue-700">
                          {fmt(logsWithBalData.centralBalance)}
                        </span>
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="fixed bottom-20 left-1/2 -translate-x-1/2 w-[calc(100%-28px)] max-w-[calc(var(--app-max-width)-28px)] bg-gradient-to-r from-[#0f172a] via-[#1e293b] to-[#0f172a] text-white rounded-2xl p-4 shadow-[0_16px_36px_rgba(15,23,42,0.4)] border border-[rgba(16,185,129,0.4)] flex justify-between items-center z-40">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[rgba(16,185,129,0.18)] border border-[rgba(16,185,129,0.35)] flex items-center justify-center text-[#10b981] shrink-0">
                  <i className="fa-solid fa-building-columns text-sm"></i>
                </div>
                <div>
                  <h3 className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-400">
                    Total Central Balance
                  </h3>
                  <p className="text-[9px] text-slate-400 mt-0.5">
                    Calculated from raw master logs
                  </p>
                </div>
              </div>
              <p
                className="text-lg font-black tabular-nums text-white"
                id="summary-central-bal"
              >
                {fmt(logsWithBalData.centralBalance)}
              </p>
            </div>
          </div>
        )}

        {/* NOTICE MANAGEMENT PAGE */}
        {isLoggedIn && activePage === 'notice-mgmt-page' && (
          <div id="notice-mgmt-page" className="page pt-4">
            <div className="sticky-page-header">
              <button
                onClick={() => showPage('settings-page')}
                className="w-10 h-10 flex items-center justify-center bg-[var(--bg-card)] border border-[var(--border-color)] rounded-xl shadow-sm text-[var(--text-primary)] shrink-0 cursor-pointer"
              >
                <i className="fas fa-arrow-left"></i>
              </button>
              <h2 className="text-xl font-bold text-[var(--text-primary)]">
                Manage Notice
              </h2>
            </div>

            <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-5 rounded-[24px] shadow-[var(--card-shadow)] mb-6">
              <div className="form-group">
                <label className="form-label">Notice Text</label>
                <textarea
                  id="notice-text-input"
                  value={noticeTextInput}
                  onChange={(e) => setNoticeTextInput(e.target.value)}
                  className="form-input h-24 resize-none"
                  placeholder="Enter broadcast message..."
                ></textarea>
              </div>
              <div className="form-group flex items-center gap-2 mb-6">
                <input
                  type="checkbox"
                  id="notice-urgent-input"
                  checked={noticeUrgentInput}
                  onChange={(e) => setNoticeUrgentInput(e.target.checked)}
                  className="w-4 h-4 accent-[var(--danger)]"
                />
                <label
                  htmlFor="notice-urgent-input"
                  className="text-sm font-bold text-[var(--danger)] !mb-0 !normal-case"
                >
                  Mark as Urgent (Red)
                </label>
              </div>
              <button onClick={handleSaveNotice} className="btn-action mb-3">
                <i className="fa-solid fa-cloud-arrow-up"></i> Publish Notice
              </button>
              <button
                onClick={handleDeleteNotice}
                className="btn-action btn-danger"
              >
                <i className="fa-solid fa-trash-can"></i> Remove Notice
              </button>
            </div>
          </div>
        )}

        {/* TRXID LOOKUP PAGE */}
        {isLoggedIn && activePage === 'trxid-lookup-page' && (
          <div id="trxid-lookup-page" className="page pt-4">
            <div className="sticky-page-header">
              <button
                onClick={() => showPage('settings-page')}
                className="w-10 h-10 flex items-center justify-center bg-[var(--bg-card)] border border-[var(--border-color)] rounded-xl shadow-sm text-[var(--text-primary)] shrink-0 cursor-pointer"
              >
                <i className="fas fa-arrow-left"></i>
              </button>
              <h2 className="text-xl font-bold text-[var(--text-primary)]">
                TRXID Lookup
              </h2>
            </div>

            <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-5 rounded-[24px] shadow-[var(--card-shadow)] mb-6">
              <div className="form-group relative !mb-0">
                <label className="form-label">Enter Transaction ID</label>
                <i className="fa-solid fa-magnifying-glass absolute left-4 top-[36px] text-[var(--text-secondary)] text-xs"></i>
                <input
                  id="lookup-trxid"
                  type="text"
                  placeholder="e.g., G4SXXXXXX"
                  value={lookupTrxId}
                  onChange={(e) => setLookupTrxId(e.target.value)}
                  className="form-input !pl-10 font-mono uppercase"
                />
              </div>
            </div>

            <div id="lookup-results" className="space-y-4">
              {lookupTrxId.trim().length > 0 && !lookedUpTxn && (
                <p className="text-center text-[var(--text-secondary)] text-xs py-10 uppercase font-bold tracking-wider">
                  No Transaction Found
                </p>
              )}
              {lookedUpTxn && (
                <>
                  <div className="nexus-card">
                    <div className="nexus-header">
                      <span className="nexus-header-label">
                        {lookedUpTxn.date}
                      </span>
                      <span className="nexus-header-val">
                        TRXID: {getTxnId(lookedUpTxn.key)}
                      </span>
                    </div>
                    <div className="nexus-body">
                      <div className="nexus-row">
                        <span className="nexus-key">Date & Time</span>
                        <span className="nexus-val">
                          :{' '}
                          {lookedUpTxn.ts
                            ? new Date(lookedUpTxn.ts).toLocaleString('en-GB')
                            : 'N/A'}
                        </span>
                      </div>
                      <div className="nexus-row">
                        <span className="nexus-key">Beneficiary</span>
                        <span className="nexus-val">
                          : {lookedUpTxn.staffName}
                        </span>
                      </div>
                      <div className="nexus-row">
                        <span className="nexus-key">Staff ID</span>
                        <span className="nexus-val">
                          : {getStaffG4SId(lookedUpTxn.staffId)}
                        </span>
                      </div>
                      <div className="nexus-row">
                        <span className="nexus-key">Designation</span>
                        <span className="nexus-val">
                          : {staffData[lookedUpTxn.staffId]?.desig || '-'}
                        </span>
                      </div>
                      <div className="nexus-row">
                        <span className="nexus-key">Type</span>
                        <span className="nexus-val">
                          :{' '}
                          {lookedUpTxn.type === 'income'
                            ? 'অফিসে জমা'
                            : 'অফিস থেকে উত্তোলন'}{' '}
                          ({lookedUpTxn.cat || '-'})
                        </span>
                      </div>
                      <div className="nexus-row">
                        <span className="nexus-key">Amount</span>
                        <span
                          className={`nexus-val ${
                            lookedUpTxn.type === 'income'
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--danger)]'
                          }`}
                        >
                          : {fmt(lookedUpTxn.amount)}
                        </span>
                      </div>
                      <div className="nexus-row">
                        <span className="nexus-key">Note</span>
                        <span className="nexus-val">
                          : {lookedUpTxn.note || '-'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => {
                        setCurrentMemoData(lookedUpTxn);
                        setMemoModalOpen(true);
                      }}
                      className="btn-action flex-1"
                    >
                      <i className="fa-solid fa-share-nodes"></i> Share Memo
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* STAFF MANAGEMENT PAGE */}
        {isLoggedIn && activePage === 'staff-mgmt-page' && (
          <div id="staff-mgmt-page" className="page pt-4">
            <div className="sticky-page-header justify-between">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => showPage('settings-page')}
                  className="w-10 h-10 flex items-center justify-center bg-[var(--bg-card)] border border-[var(--border-color)] rounded-xl shadow-sm text-[var(--text-primary)] shrink-0 cursor-pointer"
                >
                  <i className="fas fa-arrow-left"></i>
                </button>
                <h2 className="text-xl font-bold text-[var(--text-primary)]">
                  Manage Staff
                </h2>
              </div>
              <button
                onClick={() => setShowAddStaffForm((prev) => !prev)}
                className="btn-action !w-auto !py-2 !px-3 !text-[10px] !rounded-lg uppercase tracking-wider shrink-0"
              >
                + Add New
              </button>
            </div>

            {showAddStaffForm && (
              <div
                id="add-staff-form"
                className="bg-[var(--bg-card)] border border-[var(--border-color)] p-5 rounded-[24px] shadow-[var(--card-shadow)] mb-6"
              >
                <h3 className="text-xs font-bold text-[var(--accent)] uppercase tracking-wider mb-4 border-b border-[var(--border-color)] pb-2">
                  Registration Form
                </h3>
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
                <div className="form-group">
                  <input
                    id="u-email"
                    type="email"
                    placeholder="Email Address"
                    value={newStaffEmail}
                    onChange={(e) => setNewStaffEmail(e.target.value)}
                    className="form-input"
                  />
                </div>
                <button onClick={handleSaveUser} className="btn-action mt-2">
                  Register Personnel
                </button>
              </div>
            )}

            <div id="mgmt-staff-list" className="staff-directory-frame space-y-4">
              {sortedStaffKeys.length === 0 ? (
                <p className="text-center text-[var(--text-secondary)] text-xs py-10 uppercase font-bold tracking-wider">
                  No Personnel Data
                </p>
              ) : (
                sortedStaffKeys.map((id, idx) => {
                  const u = staffData[id];
                  const g4sUserId = `G4SXXXX${(idx + 1)
                    .toString()
                    .padStart(2, '0')}`;
                  return (
                    <div key={id} className="staff-directory-card">
                      <div className="nexus-header !bg-gradient-to-r from-[rgba(16,185,129,0.08)] via-transparent to-[rgba(14,165,233,0.08)]">
                        <span className="nexus-header-label">{g4sUserId}</span>
                      </div>
                      <div className="nexus-body">
                        <div className="nexus-row">
                          <span className="nexus-key">Name</span>
                          <span className="nexus-val">: {u.name}</span>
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
                          <span className="nexus-key">Email</span>
                          <span className="nexus-val">: {u.email}</span>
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
          <div id="history-page" className="page pt-4">
            <div className="sticky-page-header">
              <button
                onClick={() => showPage('settings-page')}
                className="w-10 h-10 flex items-center justify-center bg-[var(--bg-card)] border border-[var(--border-color)] rounded-xl shadow-sm text-[var(--text-primary)] shrink-0 cursor-pointer"
              >
                <i className="fas fa-arrow-left"></i>
              </button>
              <h2 className="text-xl font-bold text-[var(--text-primary)]">
                Master History
              </h2>
            </div>

            <div className="staff-directory-card p-4 mb-6 grid grid-cols-2 gap-3">
              <div className="form-group !mb-0">
                <label className="form-label">Start Date</label>
                <input
                  type="date"
                  id="hist-start"
                  value={histStart}
                  onChange={(e) => setHistStart(e.target.value)}
                  className="form-input !py-2.5 !px-3 !text-xs"
                />
              </div>
              <div className="form-group !mb-0">
                <label className="form-label">End Date</label>
                <input
                  type="date"
                  id="hist-end"
                  value={histEnd}
                  onChange={(e) => setHistEnd(e.target.value)}
                  className="form-input !py-2.5 !px-3 !text-xs"
                />
              </div>
            </div>

            <div id="mgmt-txn-list" className="space-y-4">
              {historyLogsFiltered.length === 0 ? (
                <div className="bg-[var(--bg-card)] border border-[var(--border-color)] rounded-[22px] py-10 px-4 text-center shadow-[var(--card-shadow)]">
                  <div className="w-12 h-12 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center justify-center mx-auto mb-3 text-[var(--text-secondary)]">
                    <i className="fa-solid fa-clock-rotate-left text-lg"></i>
                  </div>
                  <p className="text-[var(--text-secondary)] text-xs uppercase font-bold tracking-wider">
                    No history found
                  </p>
                </div>
              ) : (
                historyLogsFiltered.map((l) => {
                  const isInc = l.type === 'income';
                  const u = staffData[l.staffId];
                  const staffGid = getStaffG4SId(l.staffId);
                  return (
                    <div
                      key={l.key}
                      className={`txn-showcase-card ${
                        isInc ? 'txn-income' : 'txn-expense'
                      }`}
                    >
                      {/* Top Luminous Accent Strip */}
                      <div
                        className={`h-1.5 w-full ${
                          isInc
                            ? 'bg-gradient-to-r from-[#10b981] via-[#34d399] to-[#0ea5e9]'
                            : 'bg-gradient-to-r from-[#ef4444] via-[#f97316] to-[#f43f5e]'
                        }`}
                      ></div>

                      {/* Top Meta Header Strip */}
                      <div className="px-4 py-2.5 bg-[var(--bg-main)] border-b border-[var(--border-color)] flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-[10px] font-bold text-[var(--text-secondary)]">
                          <span className="font-mono font-extrabold text-[var(--text-primary)] tracking-wide">
                            <i className="fa-solid fa-hashtag text-[9px] text-[var(--accent)] mr-0.5"></i>
                            {getTxnId(l.key)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            <i className="fa-regular fa-calendar mr-1 text-[9px]"></i>
                            {l.date}
                          </span>
                        </div>
                        <span
                          className={`text-[10px] font-extrabold tracking-wide flex items-center gap-1 ${
                            isInc
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--danger)]'
                          }`}
                        >
                          <i
                            className={`fa-solid ${
                              isInc
                                ? 'fa-circle-arrow-down'
                                : 'fa-circle-arrow-up'
                            } text-[10px]`}
                          ></i>
                          {isInc ? 'অফিসে জমা' : 'অফিস থেকে উত্তোলন'}
                        </span>
                      </div>

                      {/* Main Card Body */}
                      <div className="p-4">
                        <div className="flex justify-between items-start gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border shadow-sm ${
                                isInc
                                  ? 'bg-gradient-to-br from-[rgba(16,185,129,0.16)] to-[rgba(14,165,233,0.08)] border-[rgba(16,185,129,0.3)] text-[var(--accent)]'
                                  : 'bg-gradient-to-br from-[rgba(239,68,68,0.16)] to-[rgba(249,115,22,0.08)] border-[rgba(239,68,68,0.3)] text-[var(--danger)]'
                              }`}
                            >
                              <i
                                className={`fa-solid ${
                                  isInc
                                    ? 'fa-arrow-down-long'
                                    : 'fa-arrow-up-long'
                                } text-base`}
                              ></i>
                            </div>
                            <div className="min-w-0">
                              <h4 className="text-[14px] font-extrabold text-[var(--text-primary)] leading-snug truncate">
                                {l.staffName}
                              </h4>
                              <p className="text-[10.5px] font-semibold text-[var(--text-secondary)] mt-0.5 truncate">
                                {u ? u.desig : 'Personnel'} · {l.cat || 'TRX'}
                              </p>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <p
                              className={`text-[16px] font-black tabular-nums tracking-tight leading-none ${
                                isInc
                                  ? 'text-[var(--accent)]'
                                  : 'text-[var(--danger)]'
                              }`}
                            >
                              {isInc ? '+' : '-'} {fmt(l.amount)}
                            </p>
                            <span className="text-[9px] font-bold text-[var(--text-secondary)] uppercase tracking-wider mt-1 block">
                              {isInc ? 'Credit Entry' : 'Debit Entry'}
                            </span>
                          </div>
                        </div>

                        {/* 2-Column Running Balance Strip */}
                        <div className="grid grid-cols-2 gap-2.5 mt-3.5 p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)]">
                          <div className="flex flex-col">
                            <span className="text-[8.5px] font-bold text-[var(--text-secondary)] uppercase tracking-wider flex items-center gap-1">
                              <i className="fa-solid fa-user-check text-[#0ea5e9] text-[8px]"></i>
                              Individual Bal
                            </span>
                            <span className="text-[11.5px] font-extrabold text-[#0ea5e9] tabular-nums mt-0.5">
                              {fmt(l.sb)}
                            </span>
                          </div>
                          <div className="flex flex-col border-l border-[var(--border-color)] pl-2.5">
                            <span className="text-[8.5px] font-bold text-[var(--text-secondary)] uppercase tracking-wider flex items-center gap-1">
                              <i className="fa-solid fa-building-columns text-[var(--accent)] text-[8px]"></i>
                              Central Vault
                            </span>
                            <span className="text-[11.5px] font-extrabold text-[var(--text-primary)] tabular-nums mt-0.5">
                              {fmt(l.cb)}
                            </span>
                          </div>
                        </div>

                        {/* Optional Narration Note */}
                        {l.note && (
                          <div className="mt-3 px-3 py-2 rounded-xl bg-[rgba(14,165,233,0.05)] border border-[rgba(14,165,233,0.18)] flex items-start gap-2">
                            <i className="fa-regular fa-comment-dots text-[var(--accent-secondary)] text-xs mt-0.5 shrink-0"></i>
                            <p className="text-[10.5px] font-medium text-[var(--text-secondary)] leading-relaxed">
                              {l.note}
                            </p>
                          </div>
                        )}

                        {/* Bottom Action Footer */}
                        <div className="flex justify-between items-center mt-3.5 pt-3 border-t border-dashed border-[var(--border-color)] gap-2">
                          <span className="text-[9.5px] font-mono font-bold text-[var(--text-secondary)] flex items-center gap-1.5">
                            <i className="fa-solid fa-id-badge text-[var(--accent)]"></i>
                            {staffGid}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => {
                                setCurrentMemoData(l);
                                setMemoModalOpen(true);
                              }}
                              className="px-3 py-1.5 rounded-xl text-[10px] font-extrabold uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer border bg-[rgba(16,185,129,0.1)] border-[rgba(16,185,129,0.3)] text-[var(--accent)] hover:bg-[rgba(16,185,129,0.18)]"
                            >
                              <i className="fa-solid fa-share-nodes"></i> Share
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
                              className="px-3 py-1.5 rounded-xl text-[10px] font-extrabold uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer border bg-[rgba(239,68,68,0.1)] border-[rgba(239,68,68,0.3)] text-[var(--danger)] hover:bg-[rgba(239,68,68,0.18)]"
                            >
                              <i className="fa-solid fa-trash-can"></i> Delete
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* REPORTS PAGE */}
        {isLoggedIn && activePage === 'reports-page' && (
          <div id="reports-page" className="page pt-4">
            <div className="sticky-page-header">
              <button
                onClick={() => showPage('settings-page')}
                className="w-10 h-10 flex items-center justify-center bg-[var(--bg-card)] border border-[var(--border-color)] rounded-xl shadow-sm text-[var(--text-primary)] shrink-0 cursor-pointer"
              >
                <i className="fas fa-arrow-left"></i>
              </button>
              <h2 className="text-xl font-bold text-[var(--text-primary)]">
                Ledger Reports
              </h2>
            </div>

            <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-5 rounded-[24px] shadow-[var(--card-shadow)] mb-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="form-group !mb-0">
                  <label className="form-label">Start Date</label>
                  <input
                    type="date"
                    id="r-start"
                    value={reportStart}
                    onChange={(e) => setReportStart(e.target.value)}
                    className="form-input"
                  />
                </div>
                <div className="form-group !mb-0">
                  <label className="form-label">End Date</label>
                  <input
                    type="date"
                    id="r-end"
                    value={reportEnd}
                    onChange={(e) => setReportEnd(e.target.value)}
                    className="form-input"
                  />
                </div>
              </div>
              <div className="form-group !mb-0">
                <label className="form-label">Select Target</label>
                <select
                  id="r-staff"
                  value={reportStaffId}
                  onChange={(e) => setReportStaffId(e.target.value)}
                  className="form-select"
                >
                  <option value="">All Personnel (Master Ledger)</option>
                  {sortedStaffKeys.map((id, idx) => (
                    <option key={id} value={id}>
                      {staffData[id].name} (G4SXXXX
                      {(idx + 1).toString().padStart(2, '0')})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  onClick={() => setReportGenerated(true)}
                  className="btn-action flex-1"
                >
                  <i className="fa-solid fa-bolt"></i> Generate
                </button>
                {reportGenerated && (
                  <button
                    onClick={exportLedgerPDF}
                    id="pdf-btn"
                    title="Export PDF"
                    className="btn-action !w-auto !bg-[rgba(239,68,68,0.1)] !border-[rgba(239,68,68,0.3)] !text-[var(--danger)]"
                  >
                    <i className="fas fa-file-pdf"></i>
                  </button>
                )}
              </div>
            </div>

            {reportGenerated && (
              <div
                id="report-view"
                className="bg-white rounded-xl overflow-hidden shadow-lg border border-slate-200"
              >
                <div className="report-scroll-container">
                  <div
                    id="pdf-content"
                    className="p-6 text-[10px] min-w-[650px] relative font-sans overflow-hidden bg-white"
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
                        opacity: 0.06,
                        pointerEvents: 'none',
                        zIndex: 0,
                      }}
                    />
                    <div className="relative z-10">
                      <div className="flex justify-between items-start mb-2">
                        <img
                          src={EMBEDDED_LOGO_B64}
                          alt="G4S Logo"
                          className="h-10 w-auto object-contain"
                        />
                        <div className="text-right flex-1">
                          <h1 className="font-black text-sm mb-0.5 uppercase tracking-widest text-slate-800">
                            Imprest Account, G4S Cumilla Branch
                          </h1>
                          <p className="font-bold text-slate-500 mb-0.5 text-[9px]">
                            44/A, Judge Court Road, Cumilla -3500
                          </p>
                        </div>
                      </div>
                      <p
                        id="report-duration"
                        className="text-center text-[10px] text-slate-600 mb-4 font-bold border-b border-slate-100 pb-2"
                      >
                        STATEMENT PERIOD: {reportStart} TO {reportEnd}
                      </p>

                    {!reportData.isMaster && staffData[reportStaffId] && (
                      <div
                        id="individual-header-meta"
                        className="mb-4 p-4 border border-slate-200 rounded-lg bg-slate-50 text-slate-800"
                      >
                        <div className="flex justify-between items-start">
                          <div>
                            <h2 className="text-xs font-black uppercase tracking-widest text-slate-800">
                              {staffData[reportStaffId].name}
                            </h2>
                            <p className="text-[9px] font-bold text-slate-600 uppercase tracking-wider mt-0.5">
                              {staffData[reportStaffId].desig}
                            </p>
                            <p className="text-[9px] font-bold text-slate-600 uppercase tracking-wider">
                              ID: {getStaffG4SId(reportStaffId)}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-[9px] font-bold text-slate-600 uppercase tracking-wider">
                              Contact
                            </p>
                            <p className="text-[9px] font-bold text-slate-800">
                              {staffData[reportStaffId].phone}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                    <table className="w-full border-collapse border border-slate-200">
                      <thead>
                        <tr
                          className="bg-slate-100 text-[8px] text-slate-700 border-b border-slate-200"
                          id="report-table-header"
                        >
                          <th className="p-2 border border-slate-300 text-left">
                            DATE
                          </th>
                          <th className="p-2 border border-slate-300 text-left">
                            TRXID
                          </th>
                          {reportData.isMaster ? (
                            <>
                              <th className="p-2 border border-slate-300 text-left">
                                PERSONNEL
                              </th>
                              <th className="p-2 border border-slate-300 text-left">
                                CATEGORY
                              </th>
                            </>
                          ) : (
                            <>
                              <th className="p-2 border border-slate-300 text-left">
                                CATEGORY
                              </th>
                              <th className="p-2 border border-slate-300 text-left">
                                PARTICULARS
                              </th>
                            </>
                          )}
                          <th className="p-2 border border-slate-300 text-right">
                            CASH IN
                          </th>
                          <th className="p-2 border border-slate-300 text-right">
                            CASH OUT
                          </th>
                          <th className="p-2 border border-slate-300 text-right">
                            {reportData.isMaster ? 'C. BALANCE' : 'BALANCE'}
                          </th>
                        </tr>
                      </thead>
                      <tbody id="report-body" className="text-slate-800">
                        <tr className="text-[9px] font-bold bg-slate-50">
                          <td
                            className="p-2 border border-slate-300 text-slate-700"
                            colSpan={6}
                          >
                            Opening Balance as on {reportStart}
                          </td>
                          <td className="p-2 border border-slate-300 text-right text-blue-700">
                            {fmt(reportData.openingBal)}
                          </td>
                        </tr>
                        {reportData.rows.map((r) => (
                          <tr key={r.key} className="text-[9px]">
                            <td className="p-2 border border-slate-300 text-slate-700">
                              {r.date}
                            </td>
                            <td className="p-2 border border-slate-300 text-slate-700 font-mono">
                              {getTxnId(r.key)}
                            </td>
                            {reportData.isMaster ? (
                              <>
                                <td className="p-2 border border-slate-300 text-slate-800 font-semibold">
                                  {r.staffName}
                                </td>
                                <td className="p-2 border border-slate-300 text-slate-700">
                                  {r.cat || '-'}
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="p-2 border border-slate-300 text-slate-700">
                                  {r.cat || '-'}
                                </td>
                                <td className="p-2 border border-slate-300 text-slate-700">
                                  {r.note || '-'}
                                </td>
                              </>
                            )}
                            <td className="p-2 border border-slate-300 text-right text-teal-700">
                              {r.isInc ? fmt(r.amount) : '-'}
                            </td>
                            <td className="p-2 border border-slate-300 text-right text-rose-700">
                              {!r.isInc ? fmt(r.amount) : '-'}
                            </td>
                            <td
                              className={`p-2 border border-slate-300 text-right font-bold ${
                                reportData.isMaster
                                  ? 'text-slate-900'
                                  : 'text-blue-700'
                              }`}
                            >
                              {fmt(reportData.isMaster ? r.runCen : r.runInd)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                      <div
                        className="summary-group mt-6 border-t-2 border-slate-300 pt-4 pb-2 space-y-1 font-bold text-right"
                        id="report-summary"
                      >
                        <p className="text-[10px] uppercase font-bold text-slate-700">
                          Total Cash In:{' '}
                          <span className="text-teal-700">
                            {fmt(reportData.totalIn)}
                          </span>
                        </p>
                        <p className="text-[10px] uppercase font-bold text-slate-700">
                          Total Cash Out:{' '}
                          <span className="text-rose-700">
                            {fmt(reportData.totalOut)}
                          </span>
                        </p>
                        <p className="text-xs uppercase font-black text-slate-900 border-t border-slate-300 pt-2 mt-2">
                          Closing Balance as on {reportEnd}:{' '}
                          <span className="text-blue-700">
                            {fmt(reportData.closingBal)}
                          </span>
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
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
            <div className="grid grid-cols-2 gap-3">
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
              <div className="form-group">
                <label className="form-label">Email</label>
                <input
                  id="edit-u-email"
                  type="email"
                  value={editStaffEmail}
                  onChange={(e) => setEditStaffEmail(e.target.value)}
                  className="form-input"
                />
              </div>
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

        {/* TRANSACTION / STAFF MEMO MODAL (SINGLE VIEW ONLY - NO DUPLICATION) */}
        <div
          id="memo-modal"
          className={`modal-backdrop ${
            memoModalOpen && currentMemoData ? 'active' : ''
          }`}
        >
          <div className="modal-card no-pad">
            <div className="flex justify-between items-center p-4 border-b border-[var(--border-color)] bg-[var(--bg-main)] z-20">
              <h3 className="font-bold text-[var(--text-primary)] text-sm">
                <i className="fa-solid fa-receipt text-[var(--accent)] mr-2"></i>{' '}
                Document Preview
              </h3>
              <button
                onClick={() => setMemoModalOpen(false)}
                className="text-[var(--text-secondary)] hover:text-[var(--danger)] transition-colors text-lg cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1 bg-[var(--bg-main)]">
              <div id="memo-content-container">
                {currentMemoData &&
                  currentMemoData.isStaff &&
                  staffData[currentMemoData.id] && (
                    <div
                      id="memo-pdf-content"
                      className="bg-white p-5 rounded-xl mx-auto w-full font-sans relative overflow-hidden"
                      style={{ textAlign: 'center', color: '#0f172a' }}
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
                          width: '220px',
                          height: 'auto',
                          opacity: 0.06,
                          pointerEvents: 'none',
                          zIndex: 0,
                        }}
                      />
                      <div className="relative z-10">
                        <div className="text-center mb-6 mt-2 border-b border-slate-200 pb-4">
                          <div className="flex justify-between items-start mb-2">
                            <img
                              src={EMBEDDED_LOGO_B64}
                              alt="G4S Logo"
                              className="h-10 w-auto object-contain"
                            />
                            <div className="text-right flex-1">
                              <h1 className="font-black text-sm mb-0.5 uppercase tracking-widest text-slate-800">
                                Imprest Account, G4S Cumilla Branch
                              </h1>
                              <p className="font-bold text-slate-500 mb-0.5 text-[9px]">
                                44/A, Judge Court Road, Cumilla -3500
                              </p>
                            </div>
                          </div>
                          <div
                            className="bg-slate-100 border border-slate-200 rounded"
                            style={{
                              display: 'table',
                              margin: '16px auto',
                              padding: '6px 16px',
                            }}
                          >
                            <h2 className="font-black text-xs uppercase tracking-widest text-slate-700 m-0 text-center">
                              Last Transaction Update
                            </h2>
                          </div>
                        </div>
                      <div
                        className="nexus-card mx-auto !bg-white !border-slate-300 !shadow-none !rounded-xl"
                        style={{
                          maxWidth: '500px',
                          textAlign: 'left',
                          marginBottom: '24px',
                        }}
                      >
                        <div className="nexus-header !bg-slate-50 !border-slate-200">
                          <span className="nexus-header-label !text-blue-600">
                            Generated: {getDhakaDate()}
                          </span>
                          <span className="nexus-header-val !text-slate-700">
                            ID: {getStaffG4SId(currentMemoData.id)}
                          </span>
                        </div>
                        <div className="nexus-body">
                          <div className="nexus-row !border-slate-100">
                            <span className="nexus-key !text-slate-500">
                              Beneficiary
                            </span>
                            <span className="nexus-val !text-slate-800">
                              {staffData[currentMemoData.id].name}
                            </span>
                          </div>
                          <div className="nexus-row !border-slate-100">
                            <span className="nexus-key !text-slate-500">
                              Designation
                            </span>
                            <span className="nexus-val !text-slate-800">
                              {staffData[currentMemoData.id].desig}
                            </span>
                          </div>
                          <div className="nexus-row !border-slate-100">
                            <span className="nexus-key !text-slate-500">
                              Contact No.
                            </span>
                            <span className="nexus-val !text-slate-800">
                              {staffData[currentMemoData.id].phone}
                            </span>
                          </div>
                          <div className="nexus-row !border-slate-100">
                            <span className="nexus-key !text-slate-500">
                              Email Address
                            </span>
                            <span className="nexus-val !text-slate-800">
                              {staffData[currentMemoData.id].email}
                            </span>
                          </div>
                          <div className="nexus-row !bg-slate-50 items-center mt-2">
                            <span className="nexus-key !text-blue-600 leading-tight !w-auto pr-2 min-w-[105px]">
                              Current Balance
                              {staffData[currentMemoData.id].balance > 0 && (
                                <>
                                  <br />
                                  <span className="text-[8px] font-normal text-slate-500">
                                    (অফিসের নিকট আপনি পাবেন)
                                  </span>
                                </>
                              )}
                              {staffData[currentMemoData.id].balance < 0 && (
                                <>
                                  <br />
                                  <span className="text-[8px] font-normal text-slate-500">
                                    (অফিস আপনার নিকট পাওনা রইলো)
                                  </span>
                                </>
                              )}
                            </span>
                            <span className="nexus-val !text-blue-600 font-black text-right">
                              {fmt(staffData[currentMemoData.id].balance)}
                            </span>
                          </div>
                        </div>
                        </div>
                      </div>
                    </div>
                  )}

                {currentMemoData &&
                  !currentMemoData.isStaff &&
                  (() => {
                    const data = currentMemoData;
                    const u = staffData[data.staffId];
                    const g4sUserId = getStaffG4SId(data.staffId);
                    const tsDate = data.ts
                      ? new Date(data.ts).toLocaleString('en-GB')
                      : 'N/A';

                    const staffLogs = logsWithBalData.enriched
                      .filter((l) => l.staffId === data.staffId)
                      .sort((a, b) => a.ts - b.ts);
                    const currentIdx = staffLogs.findIndex(
                      (l) => l.key === data.key
                    );
                    const lastTxn =
                      currentIdx > 0
                        ? staffLogs[currentIdx - 1]
                        : staffLogs.length > 0 && currentIdx === -1
                        ? staffLogs[staffLogs.length - 1]
                        : null;

                    let lastTxnStr = 'No Previous Record';
                    if (lastTxn) {
                      const lastTypeStr =
                        lastTxn.type === 'income'
                          ? 'অফিসে জমা'
                          : 'অফিস থেকে উত্তোলন';
                      lastTxnStr = `সর্বশেষ লেনদেন ছিলো ${
                        lastTxn.date
                      } তারিখে, ${lastTypeStr} যার পরিমাণ ছিলো ${fmt(
                        lastTxn.amount
                      )} এবং সর্বশেষ ব্যালেন্স ছিল ${fmt(lastTxn.sb)}।`;
                    }

                    const txnTypeStr =
                      data.type === 'income'
                        ? 'অফিসে জমা'
                        : 'অফিস থেকে উত্তোলন';

                    return (
                      <div
                        id="memo-pdf-content"
                        className="bg-white p-5 rounded-xl mx-auto w-full font-sans relative overflow-hidden"
                        style={{ textAlign: 'center', color: '#0f172a' }}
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
                            width: '220px',
                            height: 'auto',
                            opacity: 0.06,
                            pointerEvents: 'none',
                            zIndex: 0,
                          }}
                        />
                        <div className="relative z-10">
                          <div className="text-center mb-6 mt-2 border-b border-slate-200 pb-4">
                            <div className="flex justify-between items-start mb-2">
                              <img
                                src={EMBEDDED_LOGO_B64}
                                alt="G4S Logo"
                                className="h-10 w-auto object-contain"
                              />
                              <div className="text-right flex-1">
                                <h1 className="font-black text-sm mb-0.5 uppercase tracking-widest text-slate-800">
                                  Imprest Account, G4S Cumilla Branch
                                </h1>
                                <p className="font-bold text-slate-500 mb-0.5 text-[9px]">
                                  44/A, Judge Court Road, Cumilla -3500
                                </p>
                              </div>
                            </div>
                            <div
                              className="bg-slate-100 border border-slate-200 rounded"
                              style={{
                                display: 'table',
                                margin: '16px auto',
                                padding: '6px 16px',
                              }}
                            >
                              <h2 className="font-black text-xs uppercase tracking-widest text-slate-700 m-0 text-center">
                                Last Transaction Update
                              </h2>
                            </div>
                          </div>
                        <div
                          className="nexus-card mx-auto !bg-white !border-slate-300 !shadow-none !rounded-xl"
                          style={{
                            maxWidth: '500px',
                            textAlign: 'left',
                            marginBottom: '24px',
                          }}
                        >
                          <div className="nexus-header !bg-slate-50 !border-slate-200">
                            <span className="nexus-header-label !text-blue-600">
                              {data.date}
                            </span>
                            <span className="nexus-header-val !text-slate-700">
                              TRXID: {getTxnId(data.key)}
                            </span>
                          </div>
                          <div className="nexus-body">
                            <div className="nexus-row !border-slate-100">
                              <span className="nexus-key !text-slate-500">
                                Date & Time
                              </span>
                              <span className="nexus-val !text-slate-800">
                                : {tsDate}
                              </span>
                            </div>
                            <div className="nexus-row !border-slate-100">
                              <span className="nexus-key !text-slate-500">
                                Beneficiary
                              </span>
                              <span className="nexus-val !text-slate-800">
                                : {data.staffName}
                              </span>
                            </div>
                            <div className="nexus-row !border-slate-100">
                              <span className="nexus-key !text-slate-500">
                                Staff ID
                              </span>
                              <span className="nexus-val !text-slate-800">
                                : {g4sUserId}
                              </span>
                            </div>
                            <div className="nexus-row !border-slate-100">
                              <span className="nexus-key !text-slate-500">
                                Designation
                              </span>
                              <span className="nexus-val !text-slate-800">
                                : {u ? u.desig : '-'}
                              </span>
                            </div>
                            <div className="nexus-row !border-slate-100">
                              <span className="nexus-key !text-slate-500">
                                Type (Category)
                              </span>
                              <span className="nexus-val !text-slate-800">
                                : {txnTypeStr} ({data.cat || '-'})
                              </span>
                            </div>
                            <div className="nexus-row !border-slate-100">
                              <span className="nexus-key !text-slate-500">
                                TRXN Amount
                              </span>
                              <span
                                className={`nexus-val font-black ${
                                  data.type === 'income'
                                    ? '!text-teal-600'
                                    : '!text-rose-600'
                                }`}
                              >
                                : {fmt(data.amount)}
                              </span>
                            </div>
                            <div className="nexus-row !bg-slate-50 items-center">
                              <span className="nexus-key !text-blue-600 leading-tight !w-auto pr-2 min-w-[105px]">
                                Current Balance
                                {(data.sb || 0) > 0 && (
                                  <>
                                    <br />
                                    <span className="text-[8px] font-normal text-slate-500">
                                      (অফিসের নিকট আপনি পাবেন)
                                    </span>
                                  </>
                                )}
                                {(data.sb || 0) < 0 && (
                                  <>
                                    <br />
                                    <span className="text-[8px] font-normal text-slate-500">
                                      (অফিস আপনার নিকট পাওনা রইলো)
                                    </span>
                                  </>
                                )}
                              </span>
                              <span className="nexus-val !text-blue-600 font-black">
                                : {fmt(data.sb)}
                              </span>
                            </div>
                            <div className="nexus-row !border-slate-100">
                              <span className="nexus-key !text-slate-500">
                                Last Transaction
                              </span>
                              <span className="nexus-val !text-slate-700">
                                : {lastTxnStr}
                              </span>
                            </div>
                            <div className="nexus-row !border-slate-100">
                              <span className="nexus-key !text-slate-500">
                                Note
                              </span>
                              <span className="nexus-val !text-slate-700">
                                : {data.note || '-'}
                              </span>
                            </div>
                          </div>
                        </div>
                        </div>
                      </div>
                    );
                  })()}
              </div>
            </div>

            <div className="flex gap-2 p-3 border-t border-[var(--border-color)] bg-[var(--bg-main)] z-20">
              <button
                onClick={shareMemoImage}
                disabled={exportingMemo}
                className="btn-action flex-1 !py-2 !text-[11px] !px-1"
              >
                <i className="fa-brands fa-whatsapp text-sm"></i>{' '}
                {exportingMemo ? 'Sharing...' : 'Share Image'}
              </button>
              <button
                onClick={shareMemoPDF}
                disabled={exportingMemo}
                className="btn-action btn-outline flex-1 !py-2 !text-[11px] !px-1 text-[var(--accent)]"
              >
                <i className="fas fa-file-pdf"></i>{' '}
                {exportingMemo ? 'Sharing...' : 'Share PDF'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* BOTTOM NAV */}
      {isLoggedIn && (
        <nav id="navbar" className="bottom-nav">
          <button
            onClick={() => showPage('dashboard-page', 'nav-home')}
            className={`nav-item ${activeNav === 'nav-home' ? 'active' : ''}`}
            id="nav-home"
          >
            <i className="fa-solid fa-house"></i>
            <span>HOME</span>
          </button>
          <button
            onClick={() => showPage('users-page', 'nav-staff')}
            className={`nav-item ${activeNav === 'nav-staff' ? 'active' : ''}`}
            id="nav-staff"
          >
            <i className="fa-solid fa-user-group"></i>
            <span>STAFF</span>
          </button>
          <button
            onClick={() => showPage('settings-page', 'nav-tools')}
            className={`nav-item ${activeNav === 'nav-tools' ? 'active' : ''}`}
            id="nav-tools"
          >
            <i className="fas fa-sliders"></i>
            <span>TOOLS</span>
          </button>
        </nav>
      )}
    </div>
  );
}
