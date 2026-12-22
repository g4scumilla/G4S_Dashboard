export interface BrimpMatchStaffLike {
  name?: string;
  desig?: string;
  phone?: string;
  email?: string;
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
 * 2. Fallback matching (Staff ID, Phone, Email, Exact Name) applies only to BRIMP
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
  const targetEmail = String(user.email || '').trim().toLowerCase();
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

  if (targetEmail) {
    const byEmail = unlinkedEntries.find(
      ([, s]) => String(s?.email || '').trim().toLowerCase() === targetEmail
    );
    if (byEmail) return byEmail;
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
      text: `অফিসের নিকট আপনার পাওনা: ${formatBanglaTaka(bal)} টাকা।`,
      tone: 'receivable',
    };
  }
  if (bal < 0) {
    return {
      text: `আপনার নিকট অফিসের পাওনা: ${formatBanglaTaka(bal)} টাকা।`,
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
