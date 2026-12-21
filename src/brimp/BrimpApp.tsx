import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  sendPasswordResetEmail,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  User,
} from 'firebase/auth';
import {
  ref,
  push,
  onValue,
  update,
  remove,
  set,
} from 'firebase/database';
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
  getActiveBrimpFirebaseConfig,
  getBrimpFirebaseServices,
  isBrimpFirebaseConfigValid,
  parseBrimpFirebaseSnippet,
  reinitBrimpFirebaseServices,
  resetBrimpFirebaseServices,
  type BrimpFirebaseConfig,
  type BrimpFirebaseServices,
} from './brimpFirebaseConfig';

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
    | 'update_staff'
    | 'remove_staff'
    | 'set_log'
    | 'remove_log'
    | 'set_notice'
    | 'remove_notice';
  path: string;
  payload?: unknown;
  ts: number;
}

interface OfflineSession {
  uid: string;
  email: string;
}

type ThemeMode = 'light' | 'dark' | 'system';

type PageId =
  | 'login-page'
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
const LS_SESSION = 'g4s_imprest_session_v1';
const LS_STAFF = 'g4s_imprest_staff_v1';
const LS_LOGS = 'g4s_imprest_logs_v1';
const LS_NOTICE = 'g4s_imprest_notice_v1';
const LS_QUEUE = 'g4s_imprest_offline_queue_v1';
const LS_THEME = 'g4s_imprest_theme_v1';
const LS_VAULT_CRED = 'g4s_imprest_cred_v1';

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

export default function App() {
  // Theme State (Light / Dark / System Default) scoped to #brimp-root
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem(LS_THEME) as ThemeMode | null;
    return saved === 'light' || saved === 'dark' || saved === 'system'
      ? saved
      : 'system';
  });
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    localStorage.setItem(LS_THEME, themeMode);
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const portalDark = document.documentElement.classList.contains('dark');
      const resolved =
        themeMode === 'system'
          ? portalDark || mediaQuery.matches
            ? 'dark'
            : 'light'
          : themeMode;
      setResolvedTheme(resolved);
    };

    applyTheme();
    mediaQuery.addEventListener('change', applyTheme);
    const obs = new MutationObserver(applyTheme);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      mediaQuery.removeEventListener('change', applyTheme);
      obs.disconnect();
    };
  }, [themeMode]);

  // Isolated Per-User Firebase Services State
  const [fbServices, setFbServices] = useState<BrimpFirebaseServices | null>(() =>
    getBrimpFirebaseServices()
  );
  const [fbModalOpen, setFbModalOpen] = useState(false);
  const [fbSnippetText, setFbSnippetText] = useState('');
  const [fbForm, setFbForm] = useState<BrimpFirebaseConfig>(() =>
    getActiveBrimpFirebaseConfig()
  );
  const [fbSaving, setFbSaving] = useState(false);
  const [fbConfigError, setFbConfigError] = useState('');

  // Auth & Connectivity State
  const [authChecking, setAuthChecking] = useState(true);
  const [session, setSession] = useState<OfflineSession | null>(() =>
    loadJson<OfflineSession | null>(LS_SESSION, null)
  );
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [firebaseConnected, setFirebaseConnected] = useState<boolean>(false);
  const [syncPolling, setSyncPolling] = useState<boolean>(false);

  // Offline Queue
  const [pendingQueue, setPendingQueue] = useState<OfflineMutation[]>(() =>
    loadJson<OfflineMutation[]>(LS_QUEUE, [])
  );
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

  // Login & Password Management State
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<{
    field: 'email' | 'password';
    message: string;
  } | null>(null);
  const [forgotPassModalOpen, setForgotPassModalOpen] = useState(false);
  const [forgotPassEmail, setForgotPassEmail] = useState('');
  const [forgotPassLoading, setForgotPassLoading] = useState(false);
  const [forgotPassError, setForgotPassError] = useState('');
  const [changePassModalOpen, setChangePassModalOpen] = useState(false);
  const [changePassEmail, setChangePassEmail] = useState('');
  const [currentPassInput, setCurrentPassInput] = useState('');
  const [newPassInput, setNewPassInput] = useState('');
  const [confirmPassInput, setConfirmPassInput] = useState('');
  const [showCurrentPass, setShowCurrentPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [changePassLoading, setChangePassLoading] = useState(false);
  const [changePassError, setChangePassError] = useState<{
    field: 'email' | 'password';
    message: string;
  } | null>(null);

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

  // Toast & Confirm Dialog State
  const [toastMsg, setToastMsg] = useState<{
    text: string;
    type: 'success' | 'error' | 'info';
  } | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    message: string;
    onConfirm: () => void;
  } | null>(null);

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

  // Monitor Firebase `.info/connected`
  useEffect(() => {
    if (!fbServices) {
      setFirebaseConnected(false);
      return;
    }
    const connectedRef = ref(fbServices.db, '.info/connected');
    const unsub = onValue(connectedRef, (snap) => {
      setFirebaseConnected(Boolean(snap.val()));
    });
    return () => unsub();
  }, [fbServices]);

  // Auth State Listener with persistent offline-first fallback
  useEffect(() => {
    if (!fbServices) {
      setAuthChecking(false);
      return;
    }
    const cached = loadJson<OfflineSession | null>(LS_SESSION, null);
    if (cached) {
      setSession(cached);
      setAuthChecking(false);
    }

    const timeoutId = setTimeout(() => {
      setAuthChecking(false);
    }, 900);

    const unsub = onAuthStateChanged(fbServices.auth, (user: User | null) => {
      clearTimeout(timeoutId);
      if (user) {
        const sess: OfflineSession = {
          uid: user.uid,
          email: user.email || '',
        };
        setSession(sess);
        saveJson(LS_SESSION, sess);
        localStorage.setItem('brimp_last_uid', user.uid);
        setAuthChecking(false);
      } else {
        const currentCached = loadJson<OfflineSession | null>(LS_SESSION, null);
        if (currentCached) {
          setSession(currentCached);
        }
        setAuthChecking(false);
      }
    });

    return () => {
      clearTimeout(timeoutId);
      unsub();
    };
  }, [fbServices]);

  // Silent background Firebase re-authentication when online
  useEffect(() => {
    if (!fbServices || !isOnline || !session) return;
    if (fbServices.auth.currentUser && fbServices.auth.currentUser.uid === session.uid) return;

    const savedCred = loadJson<{ email: string; pass: string } | null>(
      LS_VAULT_CRED,
      null
    );
    if (!savedCred?.email || !savedCred?.pass) return;

    let cancelled = false;
    signInWithEmailAndPassword(fbServices.auth, savedCred.email, savedCred.pass)
      .then((cred) => {
        if (cancelled) return;
        const realUid = cred.user.uid;
        localStorage.setItem('brimp_last_uid', realUid);
        const updatedSess: OfflineSession = {
          uid: realUid,
          email: cred.user.email || savedCred.email,
        };
        setSession(updatedSess);
        saveJson(LS_SESSION, updatedSess);

        // Rewrite any queued offline mutations that used 'offline_admin_vault' to realUid
        setPendingQueue((prev) => {
          if (prev.length === 0) return prev;
          const migrated = prev.map((m) => ({
            ...m,
            path: m.path.replace(
              /^users\/offline_admin_vault\//,
              `users/${realUid}/`
            ),
          }));
          saveJson(LS_QUEUE, migrated);
          return migrated;
        });
      })
      .catch(() => {
        // Keep local offline session intact if network is still unstable
      });

    return () => {
      cancelled = true;
    };
  }, [fbServices, isOnline, session]);

  // Enqueue or Execute Firebase Mutation
  const mutateVault = useCallback(
    async (mutation: Omit<OfflineMutation, 'id' | 'ts'>) => {
      const item: OfflineMutation = {
        ...mutation,
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ts: Date.now(),
      };

      if (
        fbServices &&
        isOnline &&
        firebaseConnected &&
        fbServices.auth.currentUser &&
        !item.path.startsWith('users/offline_admin_vault/')
      ) {
        try {
          const targetRef = ref(fbServices.db, item.path);
          if (
            item.kind === 'set_staff' ||
            item.kind === 'set_log' ||
            item.kind === 'set_notice'
          ) {
            await set(targetRef, item.payload);
          } else if (item.kind === 'update_staff') {
            await update(targetRef, item.payload as object);
          } else if (
            item.kind === 'remove_staff' ||
            item.kind === 'remove_log' ||
            item.kind === 'remove_notice'
          ) {
            await remove(targetRef);
          }
          return;
        } catch (err) {
          console.warn('Direct Firebase write failed, queueing offline:', err);
        }
      }

      setPendingQueue((prev) => {
        const next = [...prev, item];
        saveJson(LS_QUEUE, next);
        return next;
      });
    },
    [fbServices, isOnline, firebaseConnected]
  );

  // Flush Pending Offline Queue when Online & Connected
  useEffect(() => {
    if (
      !fbServices ||
      !isOnline ||
      !session ||
      !fbServices.auth.currentUser ||
      session.uid === 'offline_admin_vault' ||
      pendingQueue.length === 0 ||
      isFlushingRef.current
    )
      return;

    const flushQueue = async () => {
      isFlushingRef.current = true;
      const remaining: OfflineMutation[] = [];
      const realUid = fbServices.auth.currentUser?.uid || session.uid;

      for (const rawItem of pendingQueue) {
        const item: OfflineMutation = {
          ...rawItem,
          path: rawItem.path.replace(
            /^users\/offline_admin_vault\//,
            `users/${realUid}/`
          ),
        };
        try {
          const targetRef = ref(fbServices.db, item.path);
          if (
            item.kind === 'set_staff' ||
            item.kind === 'set_log' ||
            item.kind === 'set_notice'
          ) {
            await set(targetRef, item.payload);
          } else if (item.kind === 'update_staff') {
            await update(targetRef, item.payload as object);
          } else if (
            item.kind === 'remove_staff' ||
            item.kind === 'remove_log' ||
            item.kind === 'remove_notice'
          ) {
            await remove(targetRef);
          }
        } catch {
          remaining.push(item);
        }
      }

      setPendingQueue(remaining);
      saveJson(LS_QUEUE, remaining);
      isFlushingRef.current = false;

      if (remaining.length === 0) {
        showToast('All offline transactions synced to Firebase Cloud!', 'success');
      }
    };

    flushQueue();
  }, [fbServices, isOnline, firebaseConnected, session, pendingQueue, showToast]);

  // Subscribe to Firebase Realtime Database when logged in with real UID
  useEffect(() => {
    if (!fbServices || !session?.uid || session.uid === 'offline_admin_vault') return;
    const uid = session.uid;

    const unsubNotice = onValue(
      ref(fbServices.db, `users/${uid}/settings/notice`),
      (snap) => {
        if (isFlushingRef.current) return;
        const data = snap.val() as NoticeData | null;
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
      }
    );

    const unsubStaff = onValue(ref(fbServices.db, `users/${uid}/staff`), (snap) => {
      if (isFlushingRef.current) return;
      const data = (snap.val() || {}) as Record<string, StaffMember>;
      setStaffData(data);
      saveJson(LS_STAFF, data);
    });

    const unsubLogs = onValue(ref(fbServices.db, `users/${uid}/logs`), (snap) => {
      if (isFlushingRef.current) return;
      const data = (snap.val() || {}) as Record<
        string,
        Omit<TransactionLog, 'key'>
      >;
      setLogsMap(data);
      saveJson(LS_LOGS, data);
    });

    return () => {
      unsubNotice();
      unsubStaff();
      unsubLogs();
    };
  }, [fbServices, session?.uid]);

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

  // ==================== FIREBASE CONFIG HANDLERS ====================
  const openFirebaseConfigModal = () => {
    setFbForm(getActiveBrimpFirebaseConfig());
    setFbSnippetText('');
    setFbConfigError('');
    setFbModalOpen(true);
  };

  const handleApplyFirebaseSnippet = () => {
    const parsed = parseBrimpFirebaseSnippet(fbSnippetText);
    if (!parsed) {
      setFbConfigError('Could not read Firebase fields from that text. Paste the firebaseConfig { ... } block from Firebase Console.');
      return;
    }
    setFbForm((prev) => ({ ...prev, ...parsed }));
    setFbConfigError('');
    showToast('Firebase fields filled from snippet! Tap Save & Connect.', 'info');
  };

  const handleSaveFirebaseConfig = async () => {
    setFbConfigError('');
    if (!isBrimpFirebaseConfigValid(fbForm)) {
      setFbConfigError('Please fill apiKey, authDomain, databaseURL, projectId, and appId.');
      return;
    }
    setFbSaving(true);
    try {
      const nextServices = await reinitBrimpFirebaseServices(fbForm);
      setFbServices(nextServices);
      setFbModalOpen(false);
      showToast(`Connected BRIMP to Firebase project: ${nextServices.config.projectId}`, 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to initialize Firebase.';
      setFbConfigError(msg);
      showToast(msg, 'error');
    } finally {
      setFbSaving(false);
    }
  };

  const handleResetFirebaseConfig = async () => {
    setFbSaving(true);
    try {
      if (fbServices && isOnline) {
        try {
          await signOut(fbServices.auth);
        } catch {
          // Ignore signOut failures while resetting
        }
      }
      const fallback = await resetBrimpFirebaseServices();
      setFbServices(fallback);
      setSession(null);
      localStorage.removeItem(LS_SESSION);
      localStorage.removeItem(LS_VAULT_CRED);
      setFbForm(getActiveBrimpFirebaseConfig());
      setFbModalOpen(false);
      showToast('BRIMP Firebase configuration cleared.', 'info');
    } finally {
      setFbSaving(false);
    }
  };

  // ==================== ACTIONS ====================
  const AUTHORIZED_VAULT_EMAIL = (fbServices?.config.authorizedEmail || '').trim().toLowerCase();

  const handleLogin = async () => {
    setLoginError(null);
    if (!fbServices) {
      openFirebaseConfigModal();
      showToast('Set your own Firebase config first to connect.', 'info');
      return;
    }
    const trimmedEmail = loginEmail.trim().toLowerCase();

    if (!trimmedEmail && !loginPassword) {
      showToast('Please enter both System Email and Vault Password.', 'error');
      return;
    }
    if (!trimmedEmail) {
      setLoginError({
        field: 'email',
        message: 'Email wrong! Please enter your System Email.',
      });
      showToast('Email wrong! Please enter your System Email.', 'error');
      return;
    }
    if (AUTHORIZED_VAULT_EMAIL && trimmedEmail !== AUTHORIZED_VAULT_EMAIL) {
      setLoginEmail('');
      setLoginError({
        field: 'email',
        message: 'Email wrong! Please enter the authorized System Email.',
      });
      showToast('Email wrong! Cleared wrong email.', 'error');
      return;
    }
    if (!loginPassword) {
      setLoginError({
        field: 'password',
        message: 'Password wrong! Please enter your Vault Password.',
      });
      showToast('Password wrong! Please enter your Vault Password.', 'error');
      return;
    }

    setLoginLoading(true);
    try {
      const cred = await signInWithEmailAndPassword(
        fbServices.auth,
        trimmedEmail,
        loginPassword
      );
      const sess: OfflineSession = {
        uid: cred.user.uid,
        email: cred.user.email || trimmedEmail,
      };
      setSession(sess);
      saveJson(LS_SESSION, sess);
      saveJson(LS_VAULT_CRED, { email: trimmedEmail, pass: loginPassword });
      localStorage.setItem('brimp_last_email', sess.email);
      localStorage.setItem('brimp_last_uid', cred.user.uid);
      setLoginError(null);
      setActivePage('dashboard-page');
      setActiveNav('nav-home');
      showToast('Vault unlocked and synced!', 'success');
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (!navigator.onLine || code === 'auth/network-request-failed') {
        const savedCred = loadJson<{ email: string; pass: string } | null>(
          LS_VAULT_CRED,
          null
        );
        if (savedCred && savedCred.pass && savedCred.pass !== loginPassword) {
          setLoginPassword('');
          setLoginError({
            field: 'password',
            message: 'Password wrong! Please enter the correct Vault Password.',
          });
          showToast('Password wrong! Cleared wrong password.', 'error');
          return;
        }
        const fallbackUid =
          localStorage.getItem('brimp_last_uid') || 'offline_admin_vault';
        const sess: OfflineSession = {
          uid: fallbackUid,
          email: trimmedEmail,
        };
        setSession(sess);
        saveJson(LS_SESSION, sess);
        saveJson(LS_VAULT_CRED, { email: trimmedEmail, pass: loginPassword });
        setLoginError(null);
        setActivePage('dashboard-page');
        setActiveNav('nav-home');
        showToast('Unlocked in Offline Mode using local vault cache.', 'info');
      } else if (
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        setLoginEmail('');
        setLoginError({
          field: 'email',
          message: 'Email wrong! Please enter the correct System Email.',
        });
        showToast('Email wrong! Cleared wrong email.', 'error');
      } else {
        setLoginPassword('');
        setLoginError({
          field: 'password',
          message: 'Password wrong! Please enter the correct Vault Password.',
        });
        showToast('Password wrong! Cleared wrong password.', 'error');
      }
    } finally {
      setLoginLoading(false);
    }
  };

  useEffect(() => {
    if (session?.uid && session.uid !== 'offline_admin_vault') {
      localStorage.setItem('brimp_last_uid', session.uid);
    }
  }, [session?.uid]);

  const handleLogout = async () => {
    try {
      if (fbServices && isOnline) await signOut(fbServices.auth);
    } catch {
      // Ignore offline signOut errors
    }
    setSession(null);
    localStorage.removeItem(LS_SESSION);
    localStorage.removeItem(LS_VAULT_CRED);
    setActivePage('login-page');
    showToast('Session terminated.', 'info');
  };

  const handleForgotPassword = async () => {
    setForgotPassError('');
    if (!fbServices) {
      showToast('Configure Firebase first.', 'error');
      return;
    }
    const emailTarget = forgotPassEmail.trim().toLowerCase();
    if (!emailTarget) {
      const msg = 'Please enter your registered email address.';
      setForgotPassError(msg);
      showToast(msg, 'error');
      return;
    }
    if (AUTHORIZED_VAULT_EMAIL && emailTarget !== AUTHORIZED_VAULT_EMAIL) {
      setForgotPassEmail('');
      const msg = 'Email does not match the authorized vault email.';
      setForgotPassError(msg);
      showToast('Email wrong! Cleared wrong email.', 'error');
      return;
    }
    if (!navigator.onLine) {
      showToast('Internet connection is required to send a password reset email.', 'error');
      return;
    }
    setForgotPassLoading(true);
    try {
      await sendPasswordResetEmail(fbServices.auth, emailTarget);
      setForgotPassModalOpen(false);
      setForgotPassError('');
      showToast(`Password reset link sent to ${emailTarget}! Check your inbox/spam.`, 'success');
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/user-not-found' || code === 'auth/invalid-email') {
        setForgotPassEmail('');
        const msg = 'Account not found for that email address.';
        setForgotPassError(msg);
        showToast('Email wrong! Cleared wrong email.', 'error');
      } else {
        const msg = (err as { message?: string })?.message || 'Failed to send reset email.';
        showToast(msg.replace('Firebase: ', ''), 'error');
      }
    } finally {
      setForgotPassLoading(false);
    }
  };

  const handleChangePassword = async () => {
    setChangePassError(null);
    if (!fbServices) {
      showToast('Configure Firebase first.', 'error');
      return;
    }
    const emailTarget = (session?.email || changePassEmail || loginEmail)
      .trim()
      .toLowerCase();
    if (!emailTarget) {
      setChangePassError({
        field: 'email',
        message: 'Email wrong! Please enter your System Email.',
      });
      showToast('Email wrong! Please enter your System Email.', 'error');
      return;
    }
    if (AUTHORIZED_VAULT_EMAIL && emailTarget !== AUTHORIZED_VAULT_EMAIL) {
      setChangePassEmail('');
      setChangePassError({
        field: 'email',
        message: 'Email wrong! Please enter the authorized System Email.',
      });
      showToast('Email wrong! Cleared wrong email.', 'error');
      return;
    }
    if (!currentPassInput || !newPassInput) {
      showToast('Please enter both Current Password and New Password.', 'error');
      return;
    }
    if (newPassInput.length < 6) {
      showToast('New password must be at least 6 characters.', 'error');
      return;
    }
    if (newPassInput !== confirmPassInput) {
      showToast('New Password and Confirm Password do not match.', 'error');
      return;
    }
    if (!navigator.onLine) {
      showToast('Internet connection is required to update your vault password.', 'error');
      return;
    }

    setChangePassLoading(true);
    try {
      let targetUser = fbServices.auth.currentUser;
      if (targetUser && targetUser.email?.toLowerCase() === emailTarget.toLowerCase()) {
        const credential = EmailAuthProvider.credential(emailTarget, currentPassInput);
        await reauthenticateWithCredential(targetUser, credential);
      } else {
        const userCred = await signInWithEmailAndPassword(fbServices.auth, emailTarget, currentPassInput);
        targetUser = userCred.user;
      }

      await updatePassword(targetUser, newPassInput);
      setChangePassModalOpen(false);
      setCurrentPassInput('');
      setNewPassInput('');
      setConfirmPassInput('');
      setChangePassError(null);
      showToast('Vault password updated successfully!', 'success');
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/user-not-found' || code === 'auth/invalid-email') {
        setChangePassEmail('');
        setChangePassError({
          field: 'email',
          message: 'Email wrong! Please enter the correct System Email.',
        });
        showToast('Email wrong! Cleared wrong email.', 'error');
      } else if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setCurrentPassInput('');
        setChangePassError({
          field: 'password',
          message: 'Password wrong! Current Vault Password is incorrect.',
        });
        showToast('Password wrong! Cleared wrong password.', 'error');
      } else {
        const msg = (err as { message?: string })?.message || 'Could not update password.';
        showToast(msg.replace('Firebase: ', ''), 'error');
      }
    } finally {
      setChangePassLoading(false);
    }
  };

  const handleSaveUser = async () => {
    if (!newStaffName.trim()) {
      showToast('Name is required', 'error');
      return;
    }
    if (!session) return;

    const newKey =
      (fbServices ? push(ref(fbServices.db, `users/${session.uid}/staff`)).key : null) ||
      `staff_${Date.now()}`;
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
      path: `users/${session.uid}/staff/${newKey}`,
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
    if (!editingStaffId || !session) return;
    if (!editStaffName.trim()) {
      showToast('Name is required', 'error');
      return;
    }
    const existing = staffData[editingStaffId];
    const updatedFields = {
      name: editStaffName.trim(),
      desig: editStaffDes.trim() || 'Personnel',
      phone: editStaffPhone.trim() || 'N/A',
      email: editStaffEmail.trim() || 'N/A',
    };
    const updatedStaff = {
      ...staffData,
      [editingStaffId]: {
        ...existing,
        ...updatedFields,
      },
    };
    setStaffData(updatedStaff);
    saveJson(LS_STAFF, updatedStaff);
    const targetId = editingStaffId;
    setEditingStaffId(null);

    await mutateVault({
      kind: 'update_staff',
      path: `users/${session.uid}/staff/${targetId}`,
      payload: updatedFields,
    });
    showToast('Personnel profile updated.', 'success');
  };

  const handleDeleteStaff = (sid: string) => {
    if (!session) return;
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
          path: `users/${session.uid}/staff/${sid}`,
        });
        showToast('Staff member deleted.', 'info');
      },
    });
  };

  const handlePostTxn = async () => {
    if (!session) return;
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

    const newKey =
      (fbServices ? push(ref(fbServices.db, `users/${session.uid}/logs`)).key : null) ||
      `txn_${Date.now()}`;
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

    const nextLogs = { ...logsMap, [newKey]: logRecord };
    const nextStaff = {
      ...staffData,
      [sid]: { ...staff, balance: newBal },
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
      path: `users/${session.uid}/logs/${newKey}`,
      payload: logRecord,
    });
    await mutateVault({
      kind: 'update_staff',
      path: `users/${session.uid}/staff/${sid}`,
      payload: { balance: newBal },
    });
  };

  const handleDeleteTxn = (
    tid: string,
    sid: string,
    amt: number,
    type: 'income' | 'expense'
  ) => {
    if (!session) return;
    setConfirmDialog({
      message: 'Remove this transaction?',
      onConfirm: async () => {
        setConfirmDialog(null);
        const staff = staffData[sid];
        let newBal = 0;
        if (staff) {
          newBal =
            type === 'income'
              ? Number(staff.balance || 0) - Number(amt)
              : Number(staff.balance || 0) + Number(amt);
          const nextStaff = {
            ...staffData,
            [sid]: { ...staff, balance: newBal },
          };
          setStaffData(nextStaff);
          saveJson(LS_STAFF, nextStaff);
        }

        const nextLogs = { ...logsMap };
        delete nextLogs[tid];
        setLogsMap(nextLogs);
        saveJson(LS_LOGS, nextLogs);

        if (staff) {
          await mutateVault({
            kind: 'update_staff',
            path: `users/${session.uid}/staff/${sid}`,
            payload: { balance: newBal },
          });
        }
        await mutateVault({
          kind: 'remove_log',
          path: `users/${session.uid}/logs/${tid}`,
        });
        showToast('Transaction reversed and removed.', 'info');
      },
    });
  };

  const handleSaveNotice = async () => {
    if (!session) return;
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
      path: `users/${session.uid}/settings/notice`,
      payload: nextNotice,
    });
    showToast('Notice published successfully to Dashboard!', 'success');
  };

  const handleDeleteNotice = async () => {
    if (!session) return;
    setNotice(null);
    setNoticeTextInput('');
    setNoticeUrgentInput(false);
    localStorage.removeItem(LS_NOTICE);
    await mutateVault({
      kind: 'remove_notice',
      path: `users/${session.uid}/settings/notice`,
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

  // Auth Guard Loading Screen (scoped inside #brimp-root)
  if (authChecking) {
    return (
      <div id="brimp-root" data-theme={resolvedTheme}>
        <div
          id="auth-guard"
          className="w-full min-h-[340px] flex items-center justify-center p-8"
        >
          <div className="flex flex-col items-center">
            <div className="w-12 h-12 border-4 border-[var(--accent)] border-t-transparent rounded-full animate-spin mb-4"></div>
            <p className="text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-widest">
              Securing Connection...
            </p>
          </div>
        </div>
      </div>
    );
  }

  const isLoggedIn = Boolean(session);
  const isAdminEmail = AUTHORIZED_VAULT_EMAIL
    ? session?.email?.toLowerCase() === AUTHORIZED_VAULT_EMAIL ||
      session?.uid === 'offline_admin_vault'
    : true;

  return (
    <div id="brimp-root" data-theme={resolvedTheme}>
      {/* FIREBASE CONFIGURATION MODAL */}
      {fbModalOpen && (
        <div className="modal-backdrop active">
          <div className="modal-card !max-w-md">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[rgba(16,185,129,0.12)] text-[var(--accent)] flex items-center justify-center">
                  <i className="fa-solid fa-fire text-base"></i>
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--text-primary)] leading-tight">
                    Set Your Own Firebase
                  </h3>
                  <p className="text-[10px] text-[var(--text-secondary)]">
                    Auth + Realtime Database config for BRIMP
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFbModalOpen(false)}
                className="w-8 h-8 rounded-full bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            {fbConfigError && (
              <div className="mb-3 px-3 py-2 rounded-xl bg-[rgba(239,68,68,0.1)] border border-[rgba(239,68,68,0.35)] text-[var(--danger)] text-[11px] font-bold">
                <i className="fa-solid fa-triangle-exclamation mr-1"></i>
                {fbConfigError}
              </div>
            )}

            <div className="space-y-3 text-left">
              <div className="p-3 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)]">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--accent)] mb-1.5">
                  Quick Paste (Firebase Console Snippet or JSON)
                </label>
                <textarea
                  rows={3}
                  placeholder={'Paste `const firebaseConfig = { apiKey: "...", ... };` here'}
                  value={fbSnippetText}
                  onChange={(e) => setFbSnippetText(e.target.value)}
                  className="form-input !py-2 !px-3 !text-[11px] font-mono"
                />
                <button
                  type="button"
                  onClick={handleApplyFirebaseSnippet}
                  className="mt-2 py-1.5 px-3 rounded-xl bg-[rgba(16,185,129,0.12)] border border-[rgba(16,185,129,0.3)] text-[var(--accent)] text-[11px] font-bold cursor-pointer"
                >
                  <i className="fa-solid fa-wand-magic-sparkles mr-1"></i>
                  Auto-Fill Fields From Paste
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                <div>
                  <label className="form-label !mb-1">API Key *</label>
                  <input
                    type="text"
                    value={fbForm.apiKey}
                    onChange={(e) => setFbForm((p) => ({ ...p, apiKey: e.target.value }))}
                    placeholder="AIzaSy..."
                    className="form-input !py-2.5 !text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="form-label !mb-1">Auth Domain *</label>
                  <input
                    type="text"
                    value={fbForm.authDomain}
                    onChange={(e) => setFbForm((p) => ({ ...p, authDomain: e.target.value }))}
                    placeholder="your-project.firebaseapp.com"
                    className="form-input !py-2.5 !text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="form-label !mb-1">Realtime Database URL *</label>
                  <input
                    type="text"
                    value={fbForm.databaseURL}
                    onChange={(e) => setFbForm((p) => ({ ...p, databaseURL: e.target.value }))}
                    placeholder="https://your-project-default-rtdb.firebaseio.com"
                    className="form-input !py-2.5 !text-xs font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="form-label !mb-1">Project ID *</label>
                    <input
                      type="text"
                      value={fbForm.projectId}
                      onChange={(e) => setFbForm((p) => ({ ...p, projectId: e.target.value }))}
                      placeholder="your-project"
                      className="form-input !py-2.5 !text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="form-label !mb-1">Messaging Sender ID</label>
                    <input
                      type="text"
                      value={fbForm.messagingSenderId}
                      onChange={(e) => setFbForm((p) => ({ ...p, messagingSenderId: e.target.value }))}
                      placeholder="1234567890"
                      className="form-input !py-2.5 !text-xs font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="form-label !mb-1">Storage Bucket</label>
                  <input
                    type="text"
                    value={fbForm.storageBucket}
                    onChange={(e) => setFbForm((p) => ({ ...p, storageBucket: e.target.value }))}
                    placeholder="your-project.firebasestorage.app"
                    className="form-input !py-2.5 !text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="form-label !mb-1">App ID *</label>
                  <input
                    type="text"
                    value={fbForm.appId}
                    onChange={(e) => setFbForm((p) => ({ ...p, appId: e.target.value }))}
                    placeholder="1:1234567890:web:..."
                    className="form-input !py-2.5 !text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="form-label !mb-1">
                    Allowed Login Email (Optional)
                  </label>
                  <input
                    type="email"
                    value={fbForm.authorizedEmail || ''}
                    onChange={(e) => setFbForm((p) => ({ ...p, authorizedEmail: e.target.value }))}
                    placeholder="Leave blank to allow any user in your Firebase Auth"
                    className="form-input !py-2.5 !text-xs"
                  />
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-[rgba(14,165,233,0.08)] border border-[rgba(14,165,233,0.2)] text-[10.5px] text-[var(--text-secondary)] leading-relaxed">
                <strong className="text-[var(--text-primary)]">Setup Checklist (Firebase Spark Free Plan):</strong>{' '}
                Enable <b>Authentication → Email/Password</b>, add a user, enable <b>Realtime Database</b>, and allow{' '}
                <code>users/$uid</code> read/write when <code>auth.uid === $uid</code>.
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleResetFirebaseConfig}
                  disabled={fbSaving}
                  className="btn-action btn-danger !w-auto !px-3 !py-2.5 !text-xs"
                  title="Clear saved Firebase config"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setFbModalOpen(false)}
                  className="btn-action btn-outline flex-1 !py-2.5 !text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveFirebaseConfig}
                  disabled={fbSaving}
                  className="btn-action flex-1 !py-2.5 !text-xs"
                >
                  <i className="fa-solid fa-plug-circle-check"></i>{' '}
                  {fbSaving ? 'Connecting...' : 'Save & Connect'}
                </button>
              </div>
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

      {/* FORGOT PASSWORD MODAL */}
      {forgotPassModalOpen && (
        <div className="modal-backdrop active">
          <div className="modal-card !max-w-sm !p-0 overflow-hidden border border-[rgba(16,185,129,0.35)] shadow-[0_20px_50px_-12px_rgba(15,23,42,0.25)]">
            <div className="h-1.5 w-full bg-gradient-to-r from-[#10b981] via-[#0ea5e9] to-[#10b981]"></div>
            <div className="p-6">
              <div className="flex justify-between items-start border-b border-[var(--border-color)] pb-3.5 mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[rgba(16,185,129,0.18)] to-[rgba(14,165,233,0.08)] border border-[rgba(16,185,129,0.3)] flex items-center justify-center text-[var(--accent)] shrink-0">
                    <i className="fa-solid fa-envelope-open-text text-base"></i>
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-[var(--text-primary)] leading-tight">
                      Forgot Password
                    </h3>
                    <p className="text-[10.5px] font-medium text-[var(--text-secondary)] mt-0.5">
                      Password Reset Link Request
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setForgotPassModalOpen(false);
                    setForgotPassError('');
                  }}
                  className="w-8 h-8 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--danger)] cursor-pointer transition-colors"
                >
                  <i className="fa-solid fa-xmark text-sm"></i>
                </button>
              </div>

              <div className="mb-4 p-3.5 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] space-y-2">
                <p className="text-xs font-semibold text-[var(--text-primary)] leading-relaxed">
                  Enter the email for the password reset link:
                </p>
                <div className="flex items-center gap-2 pt-1 border-t border-dashed border-[var(--border-color)]">
                  <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                    Hints:
                  </span>
                  <span className="text-xs font-mono font-bold text-[var(--accent)] tracking-wide">
                    the..........i@gmail.com
                  </span>
                </div>
              </div>

              {forgotPassError && (
                <div className="mb-3.5 px-3.5 py-2.5 rounded-xl bg-[rgba(239,68,68,0.1)] border border-[rgba(239,68,68,0.3)] flex items-center gap-2 text-[var(--danger)] text-[11px] font-bold">
                  <i className="fa-solid fa-triangle-exclamation shrink-0"></i>
                  <span>{forgotPassError}</span>
                </div>
              )}

              <div className="form-group !mb-5">
                <label className="form-label">System Email</label>
                <div className="relative">
                  <i
                    className={`fa-solid fa-envelope absolute left-4 top-1/2 -translate-y-1/2 text-xs ${
                      forgotPassError
                        ? 'text-[var(--danger)]'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  ></i>
                  <input
                    type="email"
                    placeholder="Enter registered email address"
                    value={forgotPassEmail}
                    onChange={(e) => {
                      setForgotPassEmail(e.target.value);
                      if (forgotPassError) setForgotPassError('');
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && handleForgotPassword()}
                    className={`form-input !pl-10 ${
                      forgotPassError
                        ? '!border-[var(--danger)] !bg-[rgba(239,68,68,0.04)]'
                        : ''
                    }`}
                  />
                </div>
              </div>

              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setForgotPassModalOpen(false);
                    setForgotPassError('');
                  }}
                  className="btn-action btn-outline flex-1 !py-2.5"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  disabled={forgotPassLoading}
                  className="btn-action flex-1 !py-2.5 shadow-[0_8px_20px_-4px_rgba(16,185,129,0.35)]"
                >
                  <i className="fa-solid fa-paper-plane"></i>{' '}
                  {forgotPassLoading ? 'Sending...' : 'Send Reset Link'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CHANGE PASSWORD MODAL */}
      {changePassModalOpen && (
        <div className="modal-backdrop active">
          <div className="modal-card !max-w-sm !p-0 overflow-hidden border border-[rgba(16,185,129,0.38)] shadow-[0_20px_50px_-12px_rgba(15,23,42,0.28)]">
            <div className="h-1.5 w-full bg-gradient-to-r from-[#10b981] via-[#0ea5e9] to-[#10b981]"></div>
            <div className="p-6">
              <div className="flex justify-between items-start border-b border-[var(--border-color)] pb-3.5 mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[rgba(16,185,129,0.18)] to-[rgba(14,165,233,0.1)] border border-[rgba(16,185,129,0.32)] flex items-center justify-center text-[var(--accent)] shrink-0 shadow-sm">
                    <i className="fa-solid fa-user-shield text-base"></i>
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-[var(--text-primary)] leading-tight">
                      Change Vault Password
                    </h3>
                    <p className="text-[10.5px] font-medium text-[var(--text-secondary)] mt-0.5">
                      Update your encrypted security key
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setChangePassModalOpen(false);
                    setChangePassError(null);
                  }}
                  className="w-8 h-8 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--danger)] cursor-pointer transition-colors"
                >
                  <i className="fa-solid fa-xmark text-sm"></i>
                </button>
              </div>

              {session?.email && (
                <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                    Active Account
                  </span>
                  <span className="text-[11px] font-mono font-bold text-[var(--accent)]">
                    {session.email}
                  </span>
                </div>
              )}

              {changePassError && (
                <div className="mb-3.5 px-3.5 py-2.5 rounded-xl bg-[rgba(239,68,68,0.1)] border border-[rgba(239,68,68,0.3)] flex items-center gap-2 text-[var(--danger)] text-[11px] font-bold">
                  <i className="fa-solid fa-triangle-exclamation shrink-0"></i>
                  <span>{changePassError.message}</span>
                </div>
              )}

              {!session && (
                <div className="form-group !mb-3.5">
                  <label className="form-label">System Email</label>
                  <div className="relative">
                    <i
                      className={`fa-solid fa-envelope absolute left-4 top-1/2 -translate-y-1/2 text-xs ${
                        changePassError?.field === 'email'
                          ? 'text-[var(--danger)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    ></i>
                    <input
                      type="email"
                      placeholder="Enter registered email"
                      value={changePassEmail}
                      onChange={(e) => {
                        setChangePassEmail(e.target.value);
                        if (changePassError?.field === 'email')
                          setChangePassError(null);
                      }}
                      className={`form-input !pl-10 !py-3 !text-xs ${
                        changePassError?.field === 'email'
                          ? '!border-[var(--danger)] !bg-[rgba(239,68,68,0.04)]'
                          : ''
                      }`}
                    />
                  </div>
                </div>
              )}

              <div className="form-group !mb-3.5">
                <label className="form-label">Current Password</label>
                <div className="relative">
                  <i
                    className={`fa-solid fa-lock absolute left-4 top-1/2 -translate-y-1/2 text-xs ${
                      changePassError?.field === 'password'
                        ? 'text-[var(--danger)]'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  ></i>
                  <input
                    type={showCurrentPass ? 'text' : 'password'}
                    placeholder="Enter current password"
                    value={currentPassInput}
                    onChange={(e) => {
                      setCurrentPassInput(e.target.value);
                      if (changePassError?.field === 'password')
                        setChangePassError(null);
                    }}
                    className={`form-input !pl-10 !pr-10 !py-3 !text-xs ${
                      changePassError?.field === 'password'
                        ? '!border-[var(--danger)] !bg-[rgba(239,68,68,0.04)]'
                        : ''
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPass((p) => !p)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs bg-transparent border-none cursor-pointer"
                  >
                    <i
                      className={`fa-solid ${
                        showCurrentPass ? 'fa-eye-slash' : 'fa-eye'
                      }`}
                    ></i>
                  </button>
                </div>
              </div>

              <div className="form-group !mb-3.5">
                <label className="form-label">New Password</label>
                <div className="relative">
                  <i className="fa-solid fa-key absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] text-xs"></i>
                  <input
                    type={showNewPass ? 'text' : 'password'}
                    placeholder="Minimum 6 characters"
                    value={newPassInput}
                    onChange={(e) => setNewPassInput(e.target.value)}
                    className="form-input !pl-10 !pr-10 !py-3 !text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPass((p) => !p)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs bg-transparent border-none cursor-pointer"
                  >
                    <i
                      className={`fa-solid ${
                        showNewPass ? 'fa-eye-slash' : 'fa-eye'
                      }`}
                    ></i>
                  </button>
                </div>
              </div>

              <div className="form-group !mb-5">
                <label className="form-label">Confirm New Password</label>
                <div className="relative">
                  <i className="fa-solid fa-shield-halved absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] text-xs"></i>
                  <input
                    type={showConfirmPass ? 'text' : 'password'}
                    placeholder="Re-enter new password"
                    value={confirmPassInput}
                    onChange={(e) => setConfirmPassInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleChangePassword()}
                    className="form-input !pl-10 !pr-10 !py-3 !text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPass((p) => !p)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs bg-transparent border-none cursor-pointer"
                  >
                    <i
                      className={`fa-solid ${
                        showConfirmPass ? 'fa-eye-slash' : 'fa-eye'
                      }`}
                    ></i>
                  </button>
                </div>
              </div>

              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setChangePassModalOpen(false);
                    setChangePassError(null);
                  }}
                  className="btn-action btn-outline flex-1 !py-2.5"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleChangePassword}
                  disabled={changePassLoading}
                  className="btn-action flex-1 !py-2.5 shadow-[0_8px_20px_-4px_rgba(16,185,129,0.35)]"
                >
                  <i className="fa-solid fa-check"></i>{' '}
                  {changePassLoading ? 'Updating...' : 'Update Password'}
                </button>
              </div>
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
                  alt="Abdullahil Kuafi"
                  className="android-header-avatar"
                />
                <span className="android-header-title text-[var(--text-primary)]">
                  Abdullahil Kuafi
                </span>
              </div>
              <div className="header-actions-right">
                <span
                  className={`live-sync-indicator ${!isOnline ? 'offline' : ''}`}
                  title={
                    isOnline
                      ? 'Auto Cloud Sync with Firebase Realtime DB'
                      : 'Offline Mode — Changes queued locally'
                  }
                >
                  <span
                    className={`sync-dot ${
                      syncPolling && isOnline ? 'polling' : ''
                    }`}
                    id="live-sync-dot"
                  ></span>
                  <span id="live-sync-text">
                    {!isOnline
                      ? pendingQueue.length > 0
                        ? `Offline (${pendingQueue.length})`
                        : 'Offline'
                      : pendingQueue.length > 0
                      ? `Syncing (${pendingQueue.length})`
                      : 'Live'}
                  </span>
                </span>

                <button
                  type="button"
                  className="header-icon-btn"
                  onClick={openFirebaseConfigModal}
                  title="Firebase Config"
                >
                  <i className="fa-solid fa-fire text-[var(--accent)]"></i>
                </button>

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

        {/* LOGIN PAGE — FULL-SCREEN CENTERED VIEWPORT */}
        {!isLoggedIn && (
          <div id="login-page" className="page relative w-full">
            <div className="w-full max-w-[400px] mx-auto bg-[var(--bg-card)] border border-[var(--border-color)] px-6 py-7 rounded-[28px] shadow-[0_20px_50px_-12px_rgba(15,23,42,0.12)] relative overflow-hidden">
              {/* Top Accent Bar */}
              <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-[#10b981] via-[#0ea5e9] to-[#10b981]"></div>

              {/* Ambient Corner Glow */}
              <div className="absolute -top-16 -right-16 w-36 h-36 rounded-full bg-[rgba(16,185,129,0.08)] blur-2xl pointer-events-none"></div>
              <div className="absolute -bottom-16 -left-16 w-36 h-36 rounded-full bg-[rgba(14,165,233,0.08)] blur-2xl pointer-events-none"></div>

              {/* Brand Header */}
              <div className="relative z-10 text-center mb-5">
                <div className="w-16 h-16 bg-white rounded-2xl mx-auto flex items-center justify-center mb-3.5 border border-[rgba(16,185,129,0.25)] shadow-[0_8px_20px_-4px_rgba(16,185,129,0.18)] p-2.5">
                  <img
                    src={EMBEDDED_LOGO_B64}
                    alt="G4S Logo"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[rgba(16,185,129,0.1)] border border-[rgba(16,185,129,0.2)] mb-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse"></span>
                  <span className="text-[9px] font-extrabold text-[var(--accent)] uppercase tracking-widest">
                    Encrypted Cloud Vault
                  </span>
                </div>
                <h2 className="text-[19px] font-extrabold tracking-tight text-[var(--text-primary)] leading-snug">
                  G4S Imprest | Cumilla Branch
                </h2>
                <p className="text-[11px] font-medium text-[var(--text-secondary)] mt-0.5">
                  Sign in with your authorized credentials to continue
                </p>
              </div>

              {/* Firebase Connection Banner */}
              <div className="relative z-10 mb-4">
                {fbServices ? (
                  <div className="px-3.5 py-2.5 rounded-2xl bg-[rgba(16,185,129,0.08)] border border-[rgba(16,185,129,0.28)] flex items-center justify-between gap-2">
                    <div className="text-left min-w-0">
                      <p className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--accent)]">
                        Firebase Connected
                      </p>
                      <p className="text-[11px] font-bold text-[var(--text-primary)] truncate font-mono">
                        {fbServices.config.projectId}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={openFirebaseConfigModal}
                      className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-[10px] font-bold text-[var(--text-primary)] shrink-0 cursor-pointer"
                    >
                      <i className="fa-solid fa-sliders mr-1 text-[var(--accent)]"></i>
                      Edit
                    </button>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-2xl bg-[rgba(245,158,11,0.1)] border border-[rgba(245,158,11,0.35)] text-left">
                    <p className="text-xs font-extrabold text-[var(--warning)] flex items-center gap-1.5">
                      <i className="fa-solid fa-fire"></i>
                      Set Your Own Firebase First
                    </p>
                    <p className="text-[11px] text-[var(--text-secondary)] mt-1 leading-snug">
                      Paste your Firebase Web App &amp; Realtime Database config to unlock BRIMP.
                    </p>
                    <button
                      type="button"
                      onClick={openFirebaseConfigModal}
                      className="mt-2.5 btn-action !py-2 !text-xs"
                    >
                      <i className="fa-solid fa-gear"></i> Configure Firebase Now
                    </button>
                  </div>
                )}
              </div>

              {/* Login Form */}
              <div className="relative z-10 space-y-3.5 text-left">
                {loginError && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-[rgba(239,68,68,0.1)] border border-[rgba(239,68,68,0.35)] flex items-center gap-2 text-[var(--danger)] text-xs font-bold">
                    <i className="fa-solid fa-circle-exclamation shrink-0"></i>
                    <span>{loginError.message}</span>
                  </div>
                )}

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5 ml-1">
                    System Email
                  </label>
                  <div className="relative">
                    <i
                      className={`fa-solid fa-envelope absolute left-4 top-1/2 -translate-y-1/2 text-xs ${
                        loginError?.field === 'email'
                          ? 'text-[var(--danger)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    ></i>
                    <input
                      id="email"
                      type="email"
                      placeholder="Enter registered email"
                      value={loginEmail}
                      onChange={(e) => {
                        setLoginEmail(e.target.value);
                        if (loginError?.field === 'email') setLoginError(null);
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && handleLogin()}
                      className={`form-input !pl-10 !py-3 !text-xs ${
                        loginError?.field === 'email'
                          ? '!border-[var(--danger)] !bg-[rgba(239,68,68,0.04)]'
                          : ''
                      }`}
                    />
                  </div>
                  {loginError?.field === 'email' && (
                    <p className="text-[10px] font-bold text-[var(--danger)] mt-1 ml-1">
                      <i className="fa-solid fa-xmark mr-1"></i>Email wrong
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5 ml-1">
                    Vault Password
                  </label>
                  <div className="relative">
                    <i
                      className={`fa-solid fa-lock absolute left-4 top-1/2 -translate-y-1/2 text-xs ${
                        loginError?.field === 'password'
                          ? 'text-[var(--danger)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    ></i>
                    <input
                      id="password"
                      type={showLoginPassword ? 'text' : 'password'}
                      placeholder="Enter vault password"
                      value={loginPassword}
                      onChange={(e) => {
                        setLoginPassword(e.target.value);
                        if (loginError?.field === 'password') setLoginError(null);
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && handleLogin()}
                      className={`form-input !pl-10 !pr-10 !py-3 !text-xs ${
                        loginError?.field === 'password'
                          ? '!border-[var(--danger)] !bg-[rgba(239,68,68,0.04)]'
                          : ''
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((prev) => !prev)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs bg-transparent border-none cursor-pointer"
                      title={showLoginPassword ? 'Hide Password' : 'Show Password'}
                    >
                      <i
                        className={`fa-solid ${
                          showLoginPassword ? 'fa-eye-slash' : 'fa-eye'
                        }`}
                      ></i>
                    </button>
                  </div>
                  {loginError?.field === 'password' && (
                    <p className="text-[10px] font-bold text-[var(--danger)] mt-1 ml-1">
                      <i className="fa-solid fa-xmark mr-1"></i>Password wrong
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between text-[11px] font-bold pt-0.5 pb-1 px-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setForgotPassEmail('');
                      setForgotPassError('');
                      setForgotPassModalOpen(true);
                    }}
                    className="text-[var(--accent)] hover:underline cursor-pointer bg-transparent border-none flex items-center gap-1"
                  >
                    <i className="fa-solid fa-envelope-open-text text-[10px]"></i>
                    Forgot Password?
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setChangePassEmail(loginEmail);
                      setCurrentPassInput('');
                      setNewPassInput('');
                      setConfirmPassInput('');
                      setChangePassError(null);
                      setChangePassModalOpen(true);
                    }}
                    className="text-[var(--accent-secondary)] hover:underline cursor-pointer bg-transparent border-none flex items-center gap-1"
                  >
                    <i className="fa-solid fa-key text-[10px]"></i>
                    Change Password
                  </button>
                </div>

                <button
                  onClick={handleLogin}
                  disabled={loginLoading}
                  className="btn-action !py-3.5 !rounded-xl shadow-[0_8px_20px_-4px_rgba(16,185,129,0.4)]"
                >
                  <i className="fa-solid fa-shield-halved"></i>{' '}
                  {loginLoading ? 'Unlocking Vault...' : 'Unlock Vault'}
                </button>
              </div>

              {/* Footer Security Note */}
              <div className="relative z-10 mt-5 pt-3.5 border-t border-[var(--border-color)] flex items-center justify-between text-[9.5px] font-semibold text-[var(--text-secondary)]">
                <span className="flex items-center gap-1.5">
                  <i className="fa-solid fa-cloud-bolt text-[var(--accent)]"></i>
                  Firebase Real-Time Sync
                </span>
                <span className="flex items-center gap-1">
                  <i className="fa-solid fa-location-dot text-[var(--accent-secondary)]"></i>
                  Cumilla Branch
                </span>
              </div>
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

            {/* APPEARANCE / THEME SELECTOR CARD */}
            <div className="tools-section-card">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-3">
                  <div className="setting-icon">
                    <i className="fa-solid fa-circle-half-stroke"></i>
                  </div>
                  <div className="setting-info">
                    <h4>Appearance</h4>
                    <p>Select Dark, White, or Device Default theme</p>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 bg-[var(--bg-main)] p-1.5 rounded-2xl border border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={() => setThemeMode('light')}
                  className={`py-2.5 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    themeMode === 'light'
                      ? 'bg-[var(--accent)] text-white shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <i className="fa-solid fa-sun"></i> White
                </button>
                <button
                  type="button"
                  onClick={() => setThemeMode('dark')}
                  className={`py-2.5 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    themeMode === 'dark'
                      ? 'bg-[var(--accent)] text-white shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <i className="fa-solid fa-moon"></i> Dark
                </button>
                <button
                  type="button"
                  onClick={() => setThemeMode('system')}
                  className={`py-2.5 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    themeMode === 'system'
                      ? 'bg-[var(--accent)] text-white shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <i className="fa-solid fa-mobile-screen"></i> Default
                </button>
              </div>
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

              <div
                onClick={openFirebaseConfigModal}
                className="setting-row"
              >
                <div className="setting-info flex items-center gap-4">
                  <div className="setting-icon !bg-[rgba(245,158,11,0.12)] !text-[var(--warning)]">
                    <i className="fa-solid fa-fire"></i>
                  </div>
                  <div>
                    <h4>Firebase Configuration</h4>
                    <p>
                      {fbServices
                        ? `Connected: ${fbServices.config.projectId}`
                        : 'Set your own Firebase project'}
                    </p>
                  </div>
                </div>
                <i className="fas fa-chevron-right text-[var(--text-secondary)]"></i>
              </div>

              <div
                onClick={() => {
                  setChangePassEmail(session?.email || '');
                  setCurrentPassInput('');
                  setNewPassInput('');
                  setConfirmPassInput('');
                  setChangePassError(null);
                  setChangePassModalOpen(true);
                }}
                className="mt-3 p-3.5 rounded-2xl bg-gradient-to-r from-[rgba(16,185,129,0.1)] via-[rgba(14,165,233,0.06)] to-[rgba(16,185,129,0.1)] border border-[rgba(16,185,129,0.35)] flex items-center justify-between cursor-pointer transition-all hover:border-[var(--accent)] shadow-sm"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#10b981] to-[#0ea5e9] text-white flex items-center justify-center shadow-sm shrink-0">
                    <i className="fas fa-user-shield text-sm"></i>
                  </div>
                  <div>
                    <h4 className="text-sm font-extrabold text-[var(--text-primary)] leading-tight">
                      Change Vault Password
                    </h4>
                    <p className="text-[11px] font-medium text-[var(--text-secondary)] mt-0.5">
                      Update your encrypted login security key
                    </p>
                  </div>
                </div>
                <span className="px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[rgba(16,185,129,0.3)] text-[10px] font-extrabold uppercase tracking-wider text-[var(--accent)] flex items-center gap-1 shrink-0">
                  Update <i className="fas fa-chevron-right text-[8px]"></i>
                </span>
              </div>
            </div>

            <button
              onClick={handleLogout}
              className="btn-action btn-danger py-4 mt-6 rounded-[20px]"
            >
              <i className="fa-solid fa-power-off"></i> Terminate Session
            </button>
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
