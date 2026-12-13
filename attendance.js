/**
 * G4S Cumilla Branch — Patrol Officers User Attendance Dashboard
 * User-end workflow: Start Duty, Stop Duty, Month-to-Date Attendance Report (1st to Today),
 * automatic Missing In / Missing Out detection, and Official A4 PDF Print/Share with G4S logo.
 * Runs locally without Firebase and preserves Google Sheets Apps Script hooks for later linking.
 */
import { t, getCurrentLang } from './i18n.js';

const STORAGE_ATT_DATA_KEY = 'g4s_cumilla_patrol_user_v2';
const STORAGE_ATT_URL_KEY = 'g4s_att_apps_script_url';

// Optional: paste your deployed AttendanceCode.gs Web App /exec URL later
const ATTENDANCE_APPS_SCRIPT_URL = '';

const DEFAULT_USER_PROFILE = {
  id: '98450',
  personnelCode: '98450',
  fullName: 'Md. Rafiqul Islam',
  designation: 'Patrol Officer',
  dutyPost: 'Cumilla Cantonment Gate',
  branchUnit: 'Cumilla Branch',
  phone: '01711-000123'
};

const attState = {
  initialized: false,
  activeDutyMenu: 'start',
  editProfileOpen: false,
  isBusy: false,
  isDemoSeed: false,
  userClearedDemo: false,
  profile: { ...DEFAULT_USER_PROFILE },
  attendance: [],
  portalRef: null,
  clockTimerId: null
};

const attEls = {};

function pad2(n) {
  return String(n).padStart(2, '0');
}

function dateKeyFromDate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function todayKey() {
  return dateKeyFromDate(new Date());
}

function firstOfMonthKey(refDateStr = todayKey()) {
  return `${String(refDateStr).slice(0, 7)}-01`;
}

function monthKeyFromDate(dateStr) {
  return String(dateStr || todayKey()).slice(0, 7);
}

function formatTimeFromDate(dateObj) {
  return dateObj.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
}

function formatClockWithSeconds(dateObj) {
  return dateObj.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  });
}

function formatDisplayDate(dateStr) {
  const parts = String(dateStr || '').split('-').map((v) => parseInt(v, 10));
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr || '--';
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

function formatCompactDate(dateStr) {
  const parts = String(dateStr || '').split('-').map((v) => parseInt(v, 10));
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr || '--';
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short'
  });
}

function formatDurationMinutes(totalMins) {
  const safe = Math.max(0, Math.round(totalMins || 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${pad2(m)}m`;
}

function parseTimeToMinutesOfDay(timeStr) {
  const clean = String(timeStr || '').trim().toUpperCase();
  if (!clean || clean === '--') return null;
  const match = clean.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/);
  if (!match) return null;
  let hh = parseInt(match[1], 10);
  const mm = parseInt(match[2], 10);
  const meridiem = match[3] || '';
  if (Number.isNaN(hh) || Number.isNaN(mm) || mm > 59) return null;
  if (meridiem === 'AM') {
    if (hh === 12) hh = 0;
  } else if (meridiem === 'PM') {
    if (hh < 12) hh += 12;
  }
  if (hh > 23) return null;
  return hh * 60 + mm;
}

function computeDutyMinutes(rec) {
  if (!rec || !rec.checkInTime || !rec.checkOutTime) return null;
  if (
    typeof rec.checkInMs === 'number' &&
    typeof rec.checkOutMs === 'number' &&
    rec.checkOutMs >= rec.checkInMs
  ) {
    return Math.max(1, Math.round((rec.checkOutMs - rec.checkInMs) / 60000));
  }
  const inMin = parseTimeToMinutesOfDay(rec.checkInTime);
  const outMin = parseTimeToMinutesOfDay(rec.checkOutTime);
  if (inMin === null || outMin === null) return null;
  let diff = outMin - inMin;
  if (diff < 0) diff += 24 * 60;
  return diff;
}

function sanitizeKey(raw) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || `REC_${Date.now()}`;
}

function isValidScriptUrl(url) {
  return /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec(?:\?.*)?$/i.test(String(url || '').trim());
}

function getAttScriptUrl() {
  const hardcoded = String(ATTENDANCE_APPS_SCRIPT_URL || '').trim();
  if (hardcoded && isValidScriptUrl(hardcoded)) return hardcoded;
  try {
    const saved = String(localStorage.getItem(STORAGE_ATT_URL_KEY) || '').trim();
    if (saved && isValidScriptUrl(saved)) return saved;
  } catch (_) {
    // Ignore storage read errors
  }
  return '';
}

function makeDayMs(year, monthIdx, day, hour24, minute) {
  return new Date(year, monthIdx, day, hour24, minute, 0, 0).getTime();
}

function buildDemoSeedData() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const todayDay = now.getDate();
  const profile = { ...DEFAULT_USER_PROFILE };
  const nowIso = now.toISOString();
  const records = [];

  const pushDemoRecord = (dayNum, inTime, outTime, inHour, inMin, outHour, outMin, note, status) => {
    const dKey = `${y}-${pad2(m + 1)}-${pad2(dayNum)}`;
    const mKey = monthKeyFromDate(dKey);
    const checkInMs = inTime ? makeDayMs(y, m, dayNum, inHour, inMin) : null;
    const checkOutMs = outTime ? makeDayMs(y, m, dayNum, outHour, outMin) : null;
    records.push({
      id: `ATT_${profile.personnelCode}_${dKey.replace(/-/g, '')}`,
      personnelId: profile.id,
      personnelCode: profile.personnelCode,
      personnelName: profile.fullName,
      dutyPost: profile.dutyPost,
      dateKey: dKey,
      monthKey: mKey,
      status,
      checkInTime: inTime,
      checkOutTime: outTime,
      checkInMs,
      checkOutMs,
      checkInNote: note,
      checkOutNote: '',
      createdAt: nowIso,
      updatedAt: nowIso
    });
  };

  if (todayDay >= 5) {
    pushDemoRecord(1, '08:00 AM', '04:08 PM', 8, 0, 16, 8, 'Shift completed', 'CHECKED_OUT');
    pushDemoRecord(todayDay - 3, '08:12 AM', '', 8, 12, 0, 0, '', 'CHECKED_IN');
    pushDemoRecord(todayDay - 2, '', '04:05 PM', 0, 0, 16, 5, '', 'CHECKED_OUT');
    pushDemoRecord(todayDay - 1, '07:58 AM', '04:02 PM', 7, 58, 16, 2, 'Perimeter clear', 'CHECKED_OUT');
  } else if (todayDay === 4) {
    pushDemoRecord(1, '08:00 AM', '04:05 PM', 8, 0, 16, 5, 'Shift completed', 'CHECKED_OUT');
    pushDemoRecord(2, '08:10 AM', '', 8, 10, 0, 0, '', 'CHECKED_IN');
    pushDemoRecord(3, '', '04:00 PM', 0, 0, 16, 0, '', 'CHECKED_OUT');
  } else if (todayDay === 3) {
    pushDemoRecord(1, '08:00 AM', '04:05 PM', 8, 0, 16, 5, 'Shift completed', 'CHECKED_OUT');
    pushDemoRecord(2, '08:10 AM', '', 8, 10, 0, 0, '', 'CHECKED_IN');
  } else if (todayDay === 2) {
    pushDemoRecord(1, '08:00 AM', '04:05 PM', 8, 0, 16, 5, 'Shift completed', 'CHECKED_OUT');
  }

  // Today: active shift starting ~2h ago (or 08:00 AM if morning) so officer can test Stop Duty right away
  const demoStartDate = new Date(now.getTime() - 125 * 60000);
  const startSameDay = dateKeyFromDate(demoStartDate) === dateKeyFromDate(now);
  const effectiveStart = startSameDay ? demoStartDate : new Date(y, m, todayDay, 0, 5, 0, 0);
  const todayStr = todayKey();
  records.push({
    id: `ATT_${profile.personnelCode}_${todayStr.replace(/-/g, '')}`,
    personnelId: profile.id,
    personnelCode: profile.personnelCode,
    personnelName: profile.fullName,
    dutyPost: profile.dutyPost,
    dateKey: todayStr,
    monthKey: monthKeyFromDate(todayStr),
    status: 'CHECKED_IN',
    checkInTime: formatTimeFromDate(effectiveStart),
    checkOutTime: '',
    checkInMs: effectiveStart.getTime(),
    checkOutMs: null,
    checkInNote: 'Morning shift handover',
    checkOutNote: '',
    createdAt: nowIso,
    updatedAt: nowIso
  });

  return { profile, attendance: records };
}

function applyDemoSeedData() {
  const demo = buildDemoSeedData();
  attState.profile = { ...demo.profile };
  attState.attendance = demo.attendance;
  attState.isDemoSeed = true;
  attState.userClearedDemo = false;
}

function loadLocalStore() {
  let hasStoredData = false;
  try {
    const raw = localStorage.getItem(STORAGE_ATT_DATA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        hasStoredData = true;
        attState.profile = {
          ...DEFAULT_USER_PROFILE,
          ...(parsed.profile && typeof parsed.profile === 'object' ? parsed.profile : {})
        };
        attState.attendance = Array.isArray(parsed.attendance) ? parsed.attendance : [];
        attState.isDemoSeed = Boolean(parsed.isDemoSeed);
        attState.userClearedDemo = Boolean(parsed.userClearedDemo);
      }
    }
  } catch (_) {
    // Ignore parse errors
  }

  if (!hasStoredData) {
    attState.profile = { ...DEFAULT_USER_PROFILE };
    attState.attendance = [];
    attState.isDemoSeed = false;
    attState.userClearedDemo = false;
  }

  if (!getAttScriptUrl() && attState.attendance.length === 0 && !attState.userClearedDemo) {
    applyDemoSeedData();
    saveLocalStore();
  }
}

function saveLocalStore() {
  try {
    localStorage.setItem(
      STORAGE_ATT_DATA_KEY,
      JSON.stringify({
        profile: attState.profile,
        attendance: attState.attendance,
        isDemoSeed: attState.isDemoSeed,
        userClearedDemo: attState.userClearedDemo
      })
    );
  } catch (_) {
    // Ignore quota errors
  }
}

function showAttBanner(message, isError = false) {
  if (!attEls.banner || !attEls.bannerText) return;
  attEls.bannerText.textContent = message;
  attEls.banner.classList.remove('hidden', 'is-error', 'is-ok');
  attEls.banner.classList.add(isError ? 'is-error' : 'is-ok');
}

function hideAttBanner() {
  if (attEls.banner) attEls.banner.classList.add('hidden');
}

function setBusy(busy) {
  attState.isBusy = Boolean(busy);
  if (attEls.root) {
    attEls.root.querySelectorAll('button[data-att-busy-disable]').forEach((btn) => {
      btn.disabled = attState.isBusy;
    });
  }
}

function getUserRecords() {
  const code = String(attState.profile.personnelCode || '').trim().toLowerCase();
  const id = String(attState.profile.id || '').trim().toLowerCase();
  return attState.attendance.filter((r) => {
    const rCode = String(r.personnelCode || '').trim().toLowerCase();
    const rId = String(r.personnelId || '').trim().toLowerCase();
    return (code && rCode === code) || (id && rId === id);
  });
}

function getTodayRecord() {
  const dKey = todayKey();
  return getUserRecords().find((r) => r.dateKey === dKey) || null;
}

function getOpenTodayShift() {
  const rec = getTodayRecord();
  if (rec && rec.checkInTime && !rec.checkOutTime) return rec;
  return null;
}

function getMonthToDateRows() {
  const todayStr = todayKey();
  const startStr = firstOfMonthKey(todayStr);

  const filtered = getUserRecords()
    .filter((r) => r.dateKey >= startStr && r.dateKey <= todayStr)
    .sort((a, b) => String(a.dateKey).localeCompare(String(b.dateKey)));

  return filtered.map((rec, idx) => {
    const hasIn = Boolean(String(rec.checkInTime || '').trim());
    const hasOut = Boolean(String(rec.checkOutTime || '').trim());
    const isToday = rec.dateKey === todayStr;
    const mins = computeDutyMinutes(rec);
    const note = String(rec.checkOutNote || rec.checkInNote || '').trim();

    let remarkText = '';
    let remarkKind = 'ok';
    let isMissing = false;

    if (!hasIn && !hasOut) {
      remarkText = t('att.rem.missingBoth');
      remarkKind = 'warn';
      isMissing = true;
    } else if (!hasIn && hasOut) {
      remarkText = note ? `${t('att.rem.missingIn')} · ${note}` : t('att.rem.missingIn');
      remarkKind = 'warn';
      isMissing = true;
    } else if (hasIn && !hasOut) {
      if (isToday) {
        remarkText = note ? `${t('att.rem.onDuty')} · ${note}` : t('att.rem.onDuty');
        remarkKind = 'active';
      } else {
        remarkText = note ? `${t('att.rem.missingOut')} · ${note}` : t('att.rem.missingOut');
        remarkKind = 'warn';
        isMissing = true;
      }
    } else {
      remarkText = note || t('att.rem.completed');
      remarkKind = 'ok';
    }

    return {
      sl: idx + 1,
      raw: rec,
      dateText: formatDisplayDate(rec.dateKey),
      shortDateText: formatCompactDate(rec.dateKey),
      inTimeText: hasIn ? rec.checkInTime : '--',
      outTimeText: hasOut ? rec.checkOutTime : '--',
      totalDutyMinutes: mins || 0,
      totalDutyText: mins !== null ? formatDurationMinutes(mins) : '--',
      remarkText,
      remarkKind,
      isCompleted: hasIn && hasOut,
      isMissing
    };
  });
}

function getElapsedString(shiftRec) {
  if (!shiftRec || !shiftRec.checkInTime) return '--:--';
  const nowMs = Date.now();
  let startMs = typeof shiftRec.checkInMs === 'number' ? shiftRec.checkInMs : null;
  if (!startMs) {
    const mins = parseTimeToMinutesOfDay(shiftRec.checkInTime);
    if (mins !== null) {
      const now = new Date();
      startMs = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        Math.floor(mins / 60),
        mins % 60,
        0,
        0
      ).getTime();
    }
  }
  if (!startMs) return '--:--';
  const diffMins = Math.max(0, Math.floor((nowMs - startMs) / 60000));
  return formatDurationMinutes(diffMins);
}

function updateLiveClocks() {
  const now = new Date();
  const clockStr = formatClockWithSeconds(now);
  if (attEls.liveClockStart) attEls.liveClockStart.textContent = clockStr;
  if (attEls.liveClockStop) attEls.liveClockStop.textContent = clockStr;

  const openShift = getOpenTodayShift();
  if (openShift && attEls.statusTimer) {
    attEls.statusTimer.textContent = getElapsedString(openShift);
  }
  if (openShift && attState.activeDutyMenu === 'stop') {
    renderStopPanelSummary();
  }
}

function renderProfileHeader() {
  const p = attState.profile;
  if (attEls.headerMeta) {
    attEls.headerMeta.textContent = attState.isDemoSeed
      ? t('att.user.headerSubDemo')
      : t('att.user.headerSub');
  }
  if (attEls.userNameDisplay) {
    attEls.userNameDisplay.textContent = p.fullName || DEFAULT_USER_PROFILE.fullName;
  }
  if (attEls.userMetaDisplay) {
    attEls.userMetaDisplay.textContent = [
      p.personnelCode ? `Clock ${p.personnelCode}` : '',
      p.designation,
      p.dutyPost,
      p.branchUnit
    ]
      .filter(Boolean)
      .join(' · ');
  }

  const todayRec = getTodayRecord();
  const openShift = getOpenTodayShift();

  if (attEls.statusDot && attEls.statusLabel && attEls.statusTimer) {
    attEls.statusLabel.classList.remove('is-on-duty');
    if (openShift) {
      attEls.statusDot.classList.remove('hidden');
      attEls.statusLabel.classList.add('is-on-duty');
      attEls.statusLabel.textContent = t('att.status.onDutySince', { time: openShift.checkInTime });
      attEls.statusTimer.textContent = getElapsedString(openShift);
    } else if (todayRec && todayRec.checkOutTime) {
      attEls.statusDot.classList.add('hidden');
      attEls.statusLabel.textContent = t('att.status.completedToday', {
        inTime: todayRec.checkInTime || '--',
        outTime: todayRec.checkOutTime || '--'
      });
      const mins = computeDutyMinutes(todayRec);
      attEls.statusTimer.textContent = mins !== null ? formatDurationMinutes(mins) : '--:--';
    } else {
      attEls.statusDot.classList.add('hidden');
      attEls.statusLabel.textContent = t('att.status.offDutyReady');
      attEls.statusTimer.textContent = '--:--';
    }
  }

  if (attEls.userEditPanel) {
    attEls.userEditPanel.classList.toggle('hidden', !attState.editProfileOpen);
  }
}

function populateProfileForm() {
  const p = attState.profile;
  if (attEls.profCode) attEls.profCode.value = p.personnelCode || '';
  if (attEls.profName) attEls.profName.value = p.fullName || '';
  if (attEls.profRank) attEls.profRank.value = p.designation || '';
  if (attEls.profPost) attEls.profPost.value = p.dutyPost || '';
  if (attEls.profUnit) attEls.profUnit.value = p.branchUnit || '';
  if (attEls.profPhone) attEls.profPhone.value = p.phone || '';
}

function renderStopPanelSummary() {
  if (!attEls.stopActiveSummary) return;
  const openShift = getOpenTodayShift();
  const todayRec = getTodayRecord();

  attEls.stopActiveSummary.classList.remove('is-warning');
  if (openShift) {
    attEls.stopActiveSummary.textContent = t('att.duty.activeShiftLine', {
      time: openShift.checkInTime,
      post: openShift.dutyPost || attState.profile.dutyPost,
      elapsed: getElapsedString(openShift)
    });
    if (attEls.stopSubmitBtn) {
      attEls.stopSubmitBtn.textContent = t('att.menu.stopDuty');
      attEls.stopSubmitBtn.disabled = false;
    }
  } else if (todayRec && todayRec.checkOutTime) {
    attEls.stopActiveSummary.textContent = t('att.duty.alreadyDoneToday', {
      inTime: todayRec.checkInTime || '--',
      outTime: todayRec.checkOutTime || '--'
    });
    if (attEls.stopSubmitBtn) {
      attEls.stopSubmitBtn.textContent = t('att.menu.stopDuty');
      attEls.stopSubmitBtn.disabled = true;
    }
  } else {
    attEls.stopActiveSummary.classList.add('is-warning');
    attEls.stopActiveSummary.textContent = t('att.duty.missingInNotice');
    if (attEls.stopSubmitBtn) {
      attEls.stopSubmitBtn.textContent = t('att.menu.stopMissingIn');
      attEls.stopSubmitBtn.disabled = false;
    }
  }
}

function renderDutyMenuPanels() {
  const isStart = attState.activeDutyMenu === 'start';
  if (attEls.modeStartBtn) {
    attEls.modeStartBtn.classList.toggle('is-active', isStart);
    attEls.modeStartBtn.setAttribute('aria-selected', isStart ? 'true' : 'false');
  }
  if (attEls.modeStopBtn) {
    attEls.modeStopBtn.classList.toggle('is-active', !isStart);
    attEls.modeStopBtn.setAttribute('aria-selected', !isStart ? 'true' : 'false');
  }
  if (attEls.startPanel) attEls.startPanel.classList.toggle('hidden', !isStart);
  if (attEls.stopPanel) attEls.stopPanel.classList.toggle('hidden', isStart);

  if (attEls.startPostInput && !attEls.startPostInput.value.trim()) {
    attEls.startPostInput.value = attState.profile.dutyPost || '';
  }

  const openShift = getOpenTodayShift();
  const todayRec = getTodayRecord();
  if (attEls.startAlreadyNote && attEls.startAlreadyText && attEls.startSubmitBtn) {
    if (openShift) {
      attEls.startAlreadyNote.classList.remove('hidden');
      attEls.startAlreadyText.textContent = t('att.duty.alreadyOnDuty', { time: openShift.checkInTime });
      if (attEls.jumpStopBtn) attEls.jumpStopBtn.classList.remove('hidden');
      attEls.startSubmitBtn.disabled = true;
    } else if (todayRec && todayRec.checkOutTime) {
      attEls.startAlreadyNote.classList.remove('hidden');
      attEls.startAlreadyText.textContent = t('att.duty.alreadyDoneToday', {
        inTime: todayRec.checkInTime || '--',
        outTime: todayRec.checkOutTime || '--'
      });
      if (attEls.jumpStopBtn) attEls.jumpStopBtn.classList.add('hidden');
      attEls.startSubmitBtn.disabled = true;
    } else {
      attEls.startAlreadyNote.classList.add('hidden');
      attEls.startSubmitBtn.disabled = false;
    }
  }

  renderStopPanelSummary();
}

function renderReportAndPdfSheet() {
  const todayStr = todayKey();
  const firstStr = firstOfMonthKey(todayStr);
  const fromLabel = formatDisplayDate(firstStr);
  const toLabel = formatDisplayDate(todayStr);
  const rows = getMonthToDateRows();

  const completedCount = rows.filter((r) => r.isCompleted).length;
  const totalDutyMins = rows.reduce((sum, r) => sum + (r.totalDutyMinutes || 0), 0);
  const missingCount = rows.filter((r) => r.isMissing).length;
  const totalDutyStr = formatDurationMinutes(totalDutyMins);

  if (attEls.repPeriodLabel) {
    attEls.repPeriodLabel.textContent = t('att.user.periodRange', { from: fromLabel, to: toLabel });
  }
  if (attEls.sumDays) attEls.sumDays.textContent = String(rows.length);
  if (attEls.sumCompleted) attEls.sumCompleted.textContent = String(completedCount);
  if (attEls.sumHours) attEls.sumHours.textContent = totalDutyStr;
  if (attEls.sumMissing) attEls.sumMissing.textContent = String(missingCount);

  if (attEls.screenTableBody) {
    attEls.screenTableBody.replaceChildren();
    if (!rows.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'att-table-empty';
      td.textContent = t('att.rep.emptyMonth', { from: fromLabel, to: toLabel });
      tr.appendChild(td);
      attEls.screenTableBody.appendChild(tr);
    } else {
      rows.forEach((row) => {
        const tr = document.createElement('tr');

        const tdSl = document.createElement('td');
        tdSl.className = 'att-col-mono';
        tdSl.textContent = String(row.sl);

        const tdDate = document.createElement('td');
        tdDate.textContent = row.shortDateText;

        const tdIn = document.createElement('td');
        tdIn.className = 'att-col-mono';
        tdIn.textContent = row.inTimeText;

        const tdOut = document.createElement('td');
        tdOut.className = 'att-col-mono';
        tdOut.textContent = row.outTimeText;

        const tdDur = document.createElement('td');
        tdDur.className = 'att-col-mono';
        tdDur.textContent = row.totalDutyText;

        const tdRem = document.createElement('td');
        tdRem.className = `att-remark-${row.remarkKind}`;
        tdRem.textContent = row.remarkText;

        tr.append(tdSl, tdDate, tdIn, tdOut, tdDur, tdRem);
        attEls.screenTableBody.appendChild(tr);
      });
    }
  }

  // Sync printable A4 PDF Sheet (User details + G4S Logo at top-right corner)
  const p = attState.profile;
  if (attEls.pdfPeriod) {
    attEls.pdfPeriod.textContent = t('att.pdf.periodLine', { from: fromLabel, to: toLabel });
  }
  if (attEls.pdfUserName) attEls.pdfUserName.textContent = p.fullName || '--';
  if (attEls.pdfUserCode) attEls.pdfUserCode.textContent = p.personnelCode || '--';
  if (attEls.pdfUserRank) attEls.pdfUserRank.textContent = p.designation || '--';
  if (attEls.pdfUserPost) attEls.pdfUserPost.textContent = p.dutyPost || '--';
  if (attEls.pdfUserBranch) attEls.pdfUserBranch.textContent = p.branchUnit || '--';
  if (attEls.pdfUserPhone) attEls.pdfUserPhone.textContent = p.phone || '--';

  if (attEls.pdfSumDays) attEls.pdfSumDays.textContent = String(rows.length);
  if (attEls.pdfSumCompleted) attEls.pdfSumCompleted.textContent = String(completedCount);
  if (attEls.pdfSumHours) attEls.pdfSumHours.textContent = totalDutyStr;
  if (attEls.pdfSumMissing) attEls.pdfSumMissing.textContent = String(missingCount);

  if (attEls.pdfGeneratedAt) {
    const genStr = `${formatDisplayDate(todayStr)} ${formatTimeFromDate(new Date())}`;
    attEls.pdfGeneratedAt.textContent = t('att.pdf.generatedPrefix', { date: genStr });
  }

  if (attEls.pdfTableBody) {
    attEls.pdfTableBody.replaceChildren();
    if (!rows.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'att-table-empty';
      td.textContent = t('att.rep.emptyMonth', { from: fromLabel, to: toLabel });
      tr.appendChild(td);
      attEls.pdfTableBody.appendChild(tr);
    } else {
      rows.forEach((row) => {
        const tr = document.createElement('tr');

        const tdSl = document.createElement('td');
        tdSl.className = 'att-pdf-mono';
        tdSl.textContent = String(row.sl);

        const tdDate = document.createElement('td');
        tdDate.textContent = row.dateText;

        const tdIn = document.createElement('td');
        tdIn.className = 'att-pdf-mono';
        tdIn.textContent = row.inTimeText;

        const tdOut = document.createElement('td');
        tdOut.className = 'att-pdf-mono';
        tdOut.textContent = row.outTimeText;

        const tdDur = document.createElement('td');
        tdDur.className = 'att-pdf-mono';
        tdDur.textContent = row.totalDutyText;

        const tdRem = document.createElement('td');
        tdRem.className = `att-pdf-${row.remarkKind}`;
        tdRem.textContent = row.remarkText;

        tr.append(tdSl, tdDate, tdIn, tdOut, tdDur, tdRem);
        attEls.pdfTableBody.appendChild(tr);
      });
    }
  }
}

function renderAllViews() {
  if (!attState.initialized) return;
  renderProfileHeader();
  renderDutyMenuPanels();
  renderReportAndPdfSheet();
  updateLiveClocks();
}

function switchDutyMenu(menu) {
  attState.activeDutyMenu = menu === 'stop' ? 'stop' : 'start';
  hideAttBanner();
  renderDutyMenuPanels();
  updateLiveClocks();
}

function tryDirectoryLookupByClock(clockStr) {
  const clean = String(clockStr || '').trim();
  const portalState = attState.portalRef && attState.portalRef.state;
  if (!clean || !portalState || !(portalState.directoryByClock instanceof Map)) return null;
  return portalState.directoryByClock.get(clean) || null;
}

async function handleStartDutySubmit(event) {
  event.preventDefault();
  hideAttBanner();

  const openShift = getOpenTodayShift();
  if (openShift) {
    showAttBanner(t('att.err.alreadyStarted', { time: openShift.checkInTime }), true);
    return;
  }

  const todayRec = getTodayRecord();
  if (todayRec && todayRec.checkOutTime) {
    showAttBanner(
      t('att.duty.alreadyDoneToday', {
        inTime: todayRec.checkInTime || '--',
        outTime: todayRec.checkOutTime || '--'
      }),
      true
    );
    return;
  }

  const post = (attEls.startPostInput?.value || '').trim() || attState.profile.dutyPost;
  const note = (attEls.startNoteInput?.value || '').trim();
  if (post.length < 2) {
    showAttBanner(t('att.err.postRequired'), true);
    return;
  }

  const now = new Date();
  const dKey = dateKeyFromDate(now);
  const inTime = formatTimeFromDate(now);
  const nowIso = now.toISOString();
  const p = attState.profile;
  const url = getAttScriptUrl();

  setBusy(true);
  try {
    let record = {
      id: `ATT_${sanitizeKey(p.personnelCode)}_${dKey.replace(/-/g, '')}`,
      personnelId: p.id || sanitizeKey(p.personnelCode),
      personnelCode: p.personnelCode,
      personnelName: p.fullName,
      dutyPost: post,
      dateKey: dKey,
      monthKey: monthKeyFromDate(dKey),
      status: 'CHECKED_IN',
      checkInTime: inTime,
      checkOutTime: '',
      checkInMs: now.getTime(),
      checkOutMs: null,
      checkInNote: note,
      checkOutNote: '',
      createdAt: nowIso,
      updatedAt: nowIso
    };

    if (url && attState.portalRef?.callAppsScript) {
      const resp = await attState.portalRef.callAppsScript(url, {
        action: 'checkIn',
        personnelId: record.personnelId,
        personnelCode: record.personnelCode,
        personnelName: record.personnelName,
        dutyPost: post,
        note,
        dateKey: dKey
      });
      if (!resp || resp.ok !== true || !resp.record) {
        throw new Error((resp && resp.message) || 'Start Duty failed.');
      }
      record = {
        ...record,
        ...resp.record,
        checkInMs: now.getTime()
      };
    }

    attState.profile.dutyPost = post;
    attState.attendance.push(record);
    saveLocalStore();

    if (attEls.startNoteInput) attEls.startNoteInput.value = '';
    showAttBanner(t('att.msg.started', { time: inTime, post }));
    renderAllViews();
  } catch (err) {
    showAttBanner(err.message || 'Could not start duty.', true);
  } finally {
    setBusy(false);
  }
}

async function handleStopDutySubmit(event) {
  event.preventDefault();
  hideAttBanner();

  const note = (attEls.stopNoteInput?.value || '').trim();
  const now = new Date();
  const outTime = formatTimeFromDate(now);
  const nowIso = now.toISOString();
  const openShift = getOpenTodayShift();
  const todayRec = getTodayRecord();
  const p = attState.profile;
  const url = getAttScriptUrl();

  if (todayRec && todayRec.checkOutTime) {
    showAttBanner(
      t('att.duty.alreadyDoneToday', {
        inTime: todayRec.checkInTime || '--',
        outTime: todayRec.checkOutTime || '--'
      }),
      true
    );
    return;
  }

  setBusy(true);
  try {
    if (openShift) {
      let finalOutTime = outTime;
      if (url && attState.portalRef?.callAppsScript) {
        const resp = await attState.portalRef.callAppsScript(url, {
          action: 'checkOut',
          attendanceId: openShift.id,
          note
        });
        if (!resp || resp.ok !== true) {
          throw new Error((resp && resp.message) || 'Stop Duty failed.');
        }
        finalOutTime = resp.checkOutTime || finalOutTime;
      }

      const updatedRec = {
        ...openShift,
        status: 'CHECKED_OUT',
        checkOutTime: finalOutTime,
        checkOutMs: now.getTime(),
        checkOutNote: note || openShift.checkOutNote,
        updatedAt: nowIso
      };

      attState.attendance = attState.attendance.map((rec) =>
        rec.id === openShift.id ? updatedRec : rec
      );
      saveLocalStore();

      const mins = computeDutyMinutes(updatedRec);
      if (attEls.stopNoteInput) attEls.stopNoteInput.value = '';
      showAttBanner(
        t('att.msg.stopped', {
          time: finalOutTime,
          total: mins !== null ? formatDurationMinutes(mins) : '--'
        })
      );
      renderAllViews();
    } else {
      // Officer tapped Stop Duty without a Start Duty today -> record Missing In cleanly
      const dKey = dateKeyFromDate(now);
      const missingInRecord = {
        id: `ATT_${sanitizeKey(p.personnelCode)}_${dKey.replace(/-/g, '')}`,
        personnelId: p.id || sanitizeKey(p.personnelCode),
        personnelCode: p.personnelCode,
        personnelName: p.fullName,
        dutyPost: p.dutyPost,
        dateKey: dKey,
        monthKey: monthKeyFromDate(dKey),
        status: 'CHECKED_OUT',
        checkInTime: '',
        checkOutTime: outTime,
        checkInMs: null,
        checkOutMs: now.getTime(),
        checkInNote: '',
        checkOutNote: note,
        createdAt: nowIso,
        updatedAt: nowIso
      };

      attState.attendance.push(missingInRecord);
      saveLocalStore();
      if (attEls.stopNoteInput) attEls.stopNoteInput.value = '';
      showAttBanner(t('att.msg.stoppedMissingIn', { time: outTime }));
      renderAllViews();
    }
  } catch (err) {
    showAttBanner(err.message || 'Could not stop duty.', true);
  } finally {
    setBusy(false);
  }
}

function handleProfileSave(event) {
  event.preventDefault();
  hideAttBanner();

  const code = (attEls.profCode?.value || '').trim();
  const fullName = (attEls.profName?.value || '').trim();
  const designation = (attEls.profRank?.value || '').trim() || 'Patrol Officer';
  const dutyPost = (attEls.profPost?.value || '').trim();
  const branchUnit = (attEls.profUnit?.value || '').trim() || 'Cumilla Branch';
  const phone = (attEls.profPhone?.value || '').trim();

  if (code.length < 2 || fullName.length < 2 || dutyPost.length < 2) {
    showAttBanner(t('att.err.profileFields'), true);
    return;
  }

  const prevCode = attState.profile.personnelCode;
  attState.profile = {
    id: sanitizeKey(code),
    personnelCode: code,
    fullName,
    designation,
    dutyPost,
    branchUnit,
    phone
  };

  // Re-tag local user's records if they updated their personal display details
  attState.attendance = attState.attendance.map((rec) =>
    String(rec.personnelCode).toLowerCase() === String(prevCode).toLowerCase()
      ? {
          ...rec,
          personnelId: attState.profile.id,
          personnelCode: code,
          personnelName: fullName
        }
      : rec
  );

  if (attEls.startPostInput) {
    attEls.startPostInput.value = dutyPost;
  }

  attState.editProfileOpen = false;
  saveLocalStore();
  showAttBanner(t('att.msg.profileSaved'));
  renderAllViews();
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function downloadBlobInBrowser(blob, fileName) {
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 8000);
}

async function generateAttendancePdfFile() {
  if (typeof window.html2canvas !== 'function' || !window.jspdf || !window.jspdf.jsPDF) {
    throw new Error(t('att.err.pdfUnavailable'));
  }
  if (!attEls.pdfSheet) {
    throw new Error(t('att.err.pdfFailed'));
  }

  renderReportAndPdfSheet();

  if (document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch (_) {
      // Proceed even if fonts readiness rejects
    }
  }

  const stage = document.createElement('div');
  stage.className = 'att-a4-pdf-stage';
  const clone = attEls.pdfSheet.cloneNode(true);
  clone.removeAttribute('id');
  clone.classList.remove('att-print-only');
  clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  stage.appendChild(clone);
  document.body.appendChild(stage);

  try {
    const imgs = Array.from(stage.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) => {
        if (img.complete && img.naturalWidth > 0) return Promise.resolve();
        return new Promise((resolve) => {
          img.addEventListener('load', resolve, { once: true });
          img.addEventListener(
            'error',
            () => {
              if (!img.dataset.fallbackTried) {
                img.dataset.fallbackTried = '1';
                img.src = './public/assets/aistudio/images__1__44af763e.png';
              } else {
                resolve();
              }
            },
            { once: true }
          );
          setTimeout(resolve, 1500);
        });
      })
    );

    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    const canvas = await window.html2canvas(stage, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      width: stage.offsetWidth,
      height: stage.offsetHeight,
      windowWidth: stage.offsetWidth
    });

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true
    });

    const pageWidth = 210;
    const pageHeight = 297;
    const margin = 10;
    const maxW = pageWidth - margin * 2;
    const maxH = pageHeight - margin * 2;
    const ratio = canvas.width / canvas.height;

    let renderW = maxW;
    let renderH = renderW / ratio;
    if (renderH > maxH) {
      renderH = maxH;
      renderW = renderH * ratio;
    }

    const x = (pageWidth - renderW) / 2;
    const y = margin;
    const imgData = canvas.toDataURL('image/jpeg', 0.96);
    doc.addImage(imgData, 'JPEG', x, y, renderW, renderH);

    const codeSlug = sanitizeKey(attState.profile.personnelCode || 'Officer');
    const monthSlug = monthKeyFromDate(todayKey());
    const fileName = `G4S_Attendance_${codeSlug}_${monthSlug}.pdf`;
    const pdfBlob = doc.output('blob');
    const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });
    return { pdfBlob, pdfFile, fileName };
  } finally {
    stage.remove();
  }
}

async function handleShareOrSavePdf() {
  hideAttBanner();
  if (!attEls.repPdfBtn) return;

  const originalLabel = attEls.repPdfBtn.textContent;
  attEls.repPdfBtn.disabled = true;
  attEls.repPdfBtn.textContent = t('att.rep.preparingPdf');

  try {
    const { pdfBlob, pdfFile, fileName } = await generateAttendancePdfFile();

    if (typeof navigator.share === 'function') {
      const canShareFiles =
        typeof navigator.canShare === 'function' ? navigator.canShare({ files: [pdfFile] }) : true;
      if (canShareFiles) {
        try {
          await navigator.share({
            files: [pdfFile],
            title: t('att.pdf.docTitle'),
            text: `${attState.profile.fullName} (${attState.profile.personnelCode})`
          });
          return;
        } catch (shareErr) {
          if (shareErr && shareErr.name === 'AbortError') return;
        }
      }
    }

    if (
      window.AndroidBlobBridge &&
      typeof window.AndroidBlobBridge.saveBase64File === 'function'
    ) {
      const dataUrl = await blobToDataUrl(pdfBlob);
      window.AndroidBlobBridge.saveBase64File(dataUrl, fileName, 'application/pdf');
      return;
    }

    downloadBlobInBrowser(pdfBlob, fileName);
    showAttBanner(t('att.rep.pdfSavedFallback', { file: fileName }));
  } catch (err) {
    showAttBanner((err && err.message) || t('att.err.pdfFailed'), true);
  } finally {
    attEls.repPdfBtn.disabled = false;
    attEls.repPdfBtn.textContent = originalLabel;
  }
}

async function handlePrintPdf() {
  hideAttBanner();
  renderReportAndPdfSheet();

  const codeSlug = sanitizeKey(attState.profile.personnelCode || 'Officer');
  const monthSlug = monthKeyFromDate(todayKey());
  const jobName = `G4S_Attendance_${codeSlug}_${monthSlug}`;

  if (window.AndroidAppBridge && typeof window.AndroidAppBridge.printPage === 'function') {
    document.body.classList.add('print-attendance-report');
    try {
      window.AndroidAppBridge.printPage(jobName);
      return;
    } catch (_) {
      // Fall through below
    } finally {
      setTimeout(() => document.body.classList.remove('print-attendance-report'), 1500);
    }
  }

  const isOlderAndroidWebView = Boolean(attState.portalRef && attState.portalRef.isAndroidApp);
  if (!isOlderAndroidWebView && typeof window.print === 'function') {
    document.body.classList.add('print-attendance-report');
    const cleanup = () => document.body.classList.remove('print-attendance-report');
    window.addEventListener('afterprint', cleanup, { once: true });
    try {
      window.print();
      setTimeout(cleanup, 1500);
      return;
    } catch (_) {
      cleanup();
    }
  }

  // Fallback for browsers/WebViews where print dialog is unavailable -> save A4 PDF
  await handleShareOrSavePdf();
}

export function initAttendanceModule(portalRef) {
  attState.portalRef = portalRef;
  attEls.root = document.getElementById('tools-attendance-view');
  if (!attEls.root) return;

  attEls.banner = document.getElementById('att-banner');
  attEls.bannerText = document.getElementById('att-banner-text');
  attEls.headerMeta = document.getElementById('att-header-meta');

  attEls.userNameDisplay = document.getElementById('att-user-name-display');
  attEls.userMetaDisplay = document.getElementById('att-user-meta-display');
  attEls.userEditBtn = document.getElementById('att-user-edit-btn');
  attEls.userEditPanel = document.getElementById('att-user-edit-panel');
  attEls.userProfileForm = document.getElementById('att-user-profile-form');
  attEls.userCancelBtn = document.getElementById('att-user-cancel-btn');
  attEls.profCode = document.getElementById('att-prof-code');
  attEls.profName = document.getElementById('att-prof-name');
  attEls.profRank = document.getElementById('att-prof-rank');
  attEls.profPost = document.getElementById('att-prof-post');
  attEls.profUnit = document.getElementById('att-prof-unit');
  attEls.profPhone = document.getElementById('att-prof-phone');
  attEls.loadDemoBtn = document.getElementById('att-load-demo-btn');
  attEls.clearLocalBtn = document.getElementById('att-clear-local-btn');

  attEls.statusDot = document.getElementById('att-status-dot');
  attEls.statusLabel = document.getElementById('att-status-label');
  attEls.statusTimer = document.getElementById('att-status-timer');

  attEls.modeStartBtn = document.getElementById('att-mode-start-btn');
  attEls.modeStopBtn = document.getElementById('att-mode-stop-btn');
  attEls.startPanel = document.getElementById('att-start-panel');
  attEls.stopPanel = document.getElementById('att-stop-panel');
  attEls.liveClockStart = document.getElementById('att-live-clock-start');
  attEls.liveClockStop = document.getElementById('att-live-clock-stop');
  attEls.startAlreadyNote = document.getElementById('att-start-already-note');
  attEls.startAlreadyText = document.getElementById('att-start-already-text');
  attEls.jumpStopBtn = document.getElementById('att-jump-stop-btn');
  attEls.startForm = document.getElementById('att-start-form');
  attEls.startPostInput = document.getElementById('att-start-post-input');
  attEls.startNoteInput = document.getElementById('att-start-note-input');
  attEls.startSubmitBtn = document.getElementById('att-start-submit-btn');

  attEls.stopActiveSummary = document.getElementById('att-stop-active-summary');
  attEls.stopForm = document.getElementById('att-stop-form');
  attEls.stopNoteInput = document.getElementById('att-stop-note-input');
  attEls.stopSubmitBtn = document.getElementById('att-stop-submit-btn');

  attEls.repPeriodLabel = document.getElementById('att-rep-period-label');
  attEls.repPrintBtn = document.getElementById('att-rep-print-btn');
  attEls.repPdfBtn = document.getElementById('att-rep-pdf-btn');
  attEls.reportsToggleBtn = document.getElementById('att-reports-toggle-btn');
  attEls.reportSection = document.getElementById('att-report-section');
  attEls.sumDays = document.getElementById('att-sum-days');
  attEls.sumCompleted = document.getElementById('att-sum-completed');
  attEls.sumHours = document.getElementById('att-sum-hours');
  attEls.sumMissing = document.getElementById('att-sum-missing');
  attEls.screenTableBody = document.getElementById('att-screen-table-body');

  attEls.pdfSheet = document.getElementById('att-pdf-sheet');
  attEls.pdfLogo = document.getElementById('att-pdf-g4s-logo');
  attEls.pdfPeriod = document.getElementById('att-pdf-period');
  attEls.pdfUserName = document.getElementById('att-pdf-user-name');
  attEls.pdfUserCode = document.getElementById('att-pdf-user-code');
  attEls.pdfUserRank = document.getElementById('att-pdf-user-rank');
  attEls.pdfUserPost = document.getElementById('att-pdf-user-post');
  attEls.pdfUserBranch = document.getElementById('att-pdf-user-branch');
  attEls.pdfUserPhone = document.getElementById('att-pdf-user-phone');
  attEls.pdfSumDays = document.getElementById('att-pdf-sum-days');
  attEls.pdfSumCompleted = document.getElementById('att-pdf-sum-completed');
  attEls.pdfSumHours = document.getElementById('att-pdf-sum-hours');
  attEls.pdfSumMissing = document.getElementById('att-pdf-sum-missing');
  attEls.pdfTableBody = document.getElementById('att-pdf-table-body');
  attEls.pdfGeneratedAt = document.getElementById('att-pdf-generated-at');

  if (attEls.pdfLogo) {
    attEls.pdfLogo.addEventListener('error', () => {
      if (!attEls.pdfLogo.dataset.fallbackTried) {
        attEls.pdfLogo.dataset.fallbackTried = '1';
        attEls.pdfLogo.src = './public/assets/aistudio/images__1__44af763e.png';
      }
    });
  }

  loadLocalStore();
  // Default to Stop Duty if the user already has an active open shift today
  attState.activeDutyMenu = getOpenTodayShift() ? 'stop' : 'start';

  if (attEls.reportsToggleBtn && attEls.reportSection) {
    attEls.reportsToggleBtn.addEventListener('click', () => {
      const isHidden = attEls.reportSection.classList.contains('hidden');
      attEls.reportSection.classList.toggle('hidden', !isHidden);
      attEls.reportsToggleBtn.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
      attEls.reportsToggleBtn.classList.toggle('is-open', isHidden);
    });
  }

  if (attEls.userEditBtn) {
    attEls.userEditBtn.addEventListener('click', () => {
      attState.editProfileOpen = !attState.editProfileOpen;
      if (attState.editProfileOpen) populateProfileForm();
      renderProfileHeader();
    });
  }
  if (attEls.userCancelBtn) {
    attEls.userCancelBtn.addEventListener('click', () => {
      attState.editProfileOpen = false;
      renderProfileHeader();
    });
  }
  if (attEls.profCode) {
    attEls.profCode.addEventListener('blur', () => {
      const match = tryDirectoryLookupByClock(attEls.profCode.value);
      if (match) {
        if (attEls.profName && match.name) attEls.profName.value = match.name;
        if (attEls.profRank && match.rank) attEls.profRank.value = match.rank;
      }
    });
  }
  if (attEls.userProfileForm) {
    attEls.userProfileForm.addEventListener('submit', handleProfileSave);
  }

  if (attEls.loadDemoBtn) {
    attEls.loadDemoBtn.addEventListener('click', () => {
      applyDemoSeedData();
      attState.activeDutyMenu = getOpenTodayShift() ? 'stop' : 'start';
      if (attEls.startPostInput) attEls.startPostInput.value = attState.profile.dutyPost;
      populateProfileForm();
      saveLocalStore();
      showAttBanner(t('att.msg.demoLoaded'));
      renderAllViews();
    });
  }
  if (attEls.clearLocalBtn) {
    attEls.clearLocalBtn.addEventListener('click', () => {
      attState.attendance = [];
      attState.isDemoSeed = false;
      attState.userClearedDemo = true;
      attState.activeDutyMenu = 'start';
      saveLocalStore();
      showAttBanner(t('att.msg.localCleared'));
      renderAllViews();
    });
  }

  if (attEls.modeStartBtn) {
    attEls.modeStartBtn.addEventListener('click', () => switchDutyMenu('start'));
  }
  if (attEls.modeStopBtn) {
    attEls.modeStopBtn.addEventListener('click', () => switchDutyMenu('stop'));
  }
  if (attEls.jumpStopBtn) {
    attEls.jumpStopBtn.addEventListener('click', () => switchDutyMenu('stop'));
  }

  if (attEls.startForm) {
    attEls.startForm.addEventListener('submit', handleStartDutySubmit);
  }
  if (attEls.stopForm) {
    attEls.stopForm.addEventListener('submit', handleStopDutySubmit);
  }

  if (attEls.repPrintBtn) {
    attEls.repPrintBtn.addEventListener('click', handlePrintPdf);
  }
  if (attEls.repPdfBtn) {
    attEls.repPdfBtn.addEventListener('click', handleShareOrSavePdf);
  }

  if (attState.clockTimerId) {
    clearInterval(attState.clockTimerId);
  }
  attState.clockTimerId = setInterval(() => {
    if (attState.initialized) updateLiveClocks();
  }, 1000);

  attState.initialized = true;
  renderAllViews();
}

export function refreshAttendanceLanguage() {
  if (!attState.initialized) return;
  renderAllViews();
}
