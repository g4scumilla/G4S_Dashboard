export interface BrimpMatchStaffLike {
  name?: string;
  desig?: string;
  phone?: string;
  clockUsername?: string;
  balance?: number;
}

export interface BrimpMatchUserLike {
  username?: string;
  personnelCode?: string;
  secondaryCode?: string;
  displayName?: string;
  email?: string;
  phone?: string;
}

export function normalizePhoneTail(raw?: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function normalizeClockOrUsername(raw?: string): string {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  s = s.replace(/^@+/, '');
  s = s.replace(/^(?:clock|cl)\s*(?:no|num|#|:|-)?\s*/i, '');
  s = s.replace(/\s+/g, '');
  return s;
}

/**
 * Resolves the single BRIMP staff ledger linked to a logged-in Officer or HR Admin.
 *
 * Strict rule:
 * 1. If a BRIMP staff member has `clockUsername` set, it MUST match the logged-in
 *    user's clock number or username. If it does not match, that staff record is
 *    never matched via phone, email, name, or ID fallbacks.
 * 2. Fallback matching (Staff ID, Phone, Exact Name) applies only to BRIMP
 *    staff profiles whose `clockUsername` is left blank.
 */
export function findMatchedBrimpStaff<T extends BrimpMatchStaffLike>(
  staffMap: Record<string, T> | null | undefined,
  user: BrimpMatchUserLike | null | undefined
): [string, T] | null {
  if (!staffMap || !user) return null;

  const candidateCodes = Array.from(
    new Set(
      [user.personnelCode, user.username, user.secondaryCode]
        .map((v) => normalizeClockOrUsername(v))
        .filter(Boolean)
    )
  );
  const targetPhone = normalizePhoneTail(user.phone);
  const targetName = String(user.displayName || '').trim().toLowerCase();

  const entries = Object.entries(staffMap);
  if (entries.length === 0) return null;

  // 1. Strict match against explicitly configured Clock / Username
  if (candidateCodes.length > 0) {
    const explicitMatch = entries.find(([, s]) => {
      const cu = normalizeClockOrUsername(s?.clockUsername);
      return Boolean(cu) && candidateCodes.includes(cu);
    });
    if (explicitMatch) return explicitMatch;
  }

  // 2. Fallbacks ONLY for staff profiles where Clock / Username has NOT been entered
  const unlinkedEntries = entries.filter(
    ([, s]) => !normalizeClockOrUsername(s?.clockUsername)
  );
  if (unlinkedEntries.length === 0) return null;

  if (candidateCodes.length > 0) {
    const byId = unlinkedEntries.find(([id]) =>
      candidateCodes.includes(normalizeClockOrUsername(id))
    );
    if (byId) return byId;
  }

  if (targetPhone.length >= 7) {
    const byPhone = unlinkedEntries.find(([, s]) => {
      const sp = normalizePhoneTail(s?.phone);
      return sp.length >= 7 && sp === targetPhone;
    });
    if (byPhone) return byPhone;
  }

  if (targetName) {
    const byName = unlinkedEntries.find(
      ([, s]) => String(s?.name || '').trim().toLowerCase() === targetName
    );
    if (byName) return byName;
  }

  return null;
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'] as const;

export function toBanglaDigits(val: string | number): string {
  return String(val).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

export function formatBrimpDateBn(rawDate?: string, fallbackTs?: number): string {
  const clean = String(rawDate || '').trim();
  const isoMatch = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return toBanglaDigits(`${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`);
  }
  if (clean) {
    return toBanglaDigits(clean);
  }
  if (fallbackTs && Number.isFinite(fallbackTs)) {
    const formatted = new Date(fallbackTs).toLocaleDateString('en-GB', {
      timeZone: 'Asia/Dhaka',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    return toBanglaDigits(formatted);
  }
  return '-';
}

export function formatBanglaTaka(num?: number): string {
  const abs = Math.abs(Number(num || 0));
  const formatted = abs.toLocaleString('en-BD', {
    minimumFractionDigits: Number.isInteger(abs) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return toBanglaDigits(formatted);
}

export type BanglaBalanceTone = 'receivable' | 'payable' | 'settled';

export function getBanglaBalanceSummary(balance?: number): {
  text: string;
  tone: BanglaBalanceTone;
} {
  const bal = Number(balance || 0);
  if (bal > 0) {
    return {
      text: `আপনার পাওনা: ${formatBanglaTaka(bal)} টাকা।`,
      tone: 'receivable',
    };
  }
  if (bal < 0) {
    return {
      text: `অফিসের পাওনা: ${formatBanglaTaka(bal)} টাকা।`,
      tone: 'payable',
    };
  }
  return {
    text: 'অফিসের সাথে আপনার কোনো পাওনা-দেনা নেই: ০ টাকা।',
    tone: 'settled',
  };
}

export function getBanglaOpeningBalanceSummary(balance?: number): {
  text: string;
  tone: BanglaBalanceTone;
} {
  const bal = Number(balance || 0);
  if (bal > 0) {
    return {
      text: `মাসের শুরুতে লেনদেন: আপনি অফিসের নিকট পাওনা ছিলেন: ${formatBanglaTaka(bal)} টাকা।`,
      tone: 'receivable',
    };
  }
  if (bal < 0) {
    return {
      text: `মাসের শুরুতে লেনদেন: অফিস আপনার নিকট পাওনা ছিল: ${formatBanglaTaka(bal)} টাকা।`,
      tone: 'payable',
    };
  }
  return {
    text: 'মাসের শুরুতে লেনদেন: কোনো পাওনা-দেনা ছিল না: ০ টাকা।',
    tone: 'settled',
  };
}

export function formatBrimpCurrencyBn(num?: number): string {
  const n = Number(num || 0);
  if (n === 0) return '৳০';
  return `${n < 0 ? '-' : ''}৳${formatBanglaTaka(n)}`;
}

export function formatBrimpModeBn(mode?: string): string {
  const m = String(mode || '').trim().toLowerCase();
  if (m === 'cash') return 'নগদ';
  if (m === 'bt') return 'ব্যাংক ট্রান্সফার';
  if (m === 'voucher') return 'ভাউচার';
  return '';
}

const PURPOSE_BN_MAP: Record<string, string> = {
  voucher: 'ভাউচার',
  'voucher received': 'ভাউচার',
  return: 'ফেরত',
  'amount returned': 'ফেরত',
  advance: 'অগ্রিম',
  'advance given': 'অগ্রিম',
  'advance received': 'অগ্রিম',
  'prev. due': 'পূর্বের বকেয়া',
  'due paid': 'পূর্বের বকেয়া',
  'payment / due paid': 'পূর্বের বকেয়া',
  'v. returned': 'ভাউচার ফেরত',
  'voucher returned': 'ভাউচার ফেরত',
  'opening balance': 'প্রারম্ভিক ব্যালেন্স',
  other: 'অন্যান্য',
  others: 'অন্যান্য',
};

export function translatePurposeToBn(cat?: string): string {
  const clean = String(cat || '').trim();
  if (!clean) return '-';
  return PURPOSE_BN_MAP[clean.toLowerCase()] || clean;
}

const EXPENSE_HEAD_BN_MAP: Record<string, string> = {
  general: 'সাধারণ',
  entertainment: 'আপ্যায়ন',
  'office repair': 'অফিস মেরামত',
  'staff welfare': 'স্টাফ কল্যাণ',
  'vehicle maintenance': 'গাড়ি রক্ষণাবেক্ষণ',
  'fuel & lubricant': 'জ্বালানি ও লুব্রিকেন্ট',
  'stationery & printing': 'স্টেশনারি ও প্রিন্টিং',
  'conveyance / travel': 'যাতায়াত / ভ্রমণ',
  'utility & bills': 'ইউটিলিটি ও বিল',
  others: 'অন্যান্য',
  other: 'অন্যান্য',
};

export function translateExpenseHeadToBn(head?: string): string {
  const clean = String(head || '').trim();
  if (!clean) return '';
  if (clean.includes(',')) {
    return clean
      .split(',')
      .map((part) => {
        const p = part.trim();
        return EXPENSE_HEAD_BN_MAP[p.toLowerCase()] || p;
      })
      .filter(Boolean)
      .join(', ');
  }
  return EXPENSE_HEAD_BN_MAP[clean.toLowerCase()] || clean;
}

