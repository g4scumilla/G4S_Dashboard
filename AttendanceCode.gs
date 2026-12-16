/**
 * G4S Cumilla Branch — Patrol Officers Attendance & Operations
 * Google Apps Script Backend (AttendanceCode.gs)
 *
 * Zero Firebase / 100% Free Google Sheet + Apps Script Web App.
 *
 * SETUP:
 * 1. Create or open a Google Sheet for Patrol Officers Attendance.
 * 2. Open Extensions -> Apps Script, paste this entire file, and save.
 * 3. Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 4. Copy the Web App URL (ending in /exec) and paste it in the Portal under
 *    Tools -> Patrol & Attendance -> Settings -> Google Sheet Link.
 *
 * Auto-managed tabs created on first run:
 * - "Personnel"  (Officers roster)
 * - "Attendance" (Daily Check-In / Check-Out logs with duplicate-day protection)
 * - "Patrols"    (Patrol activity & incident/perimeter reports)
 * - "Settings"   (Branch operational parameters)
 */

const ATT_CONFIG = {
  TIMEZONE: 'Asia/Dhaka',
  PHOTO_FOLDER_ID: '1LyP990yFRv4xwMRomUtl0WebfUMxD95T',
  SHEETS: {
    PERSONNEL: 'Personnel',
    ATTENDANCE: 'Attendance',
    PATROLS: 'Patrols',
    SETTINGS: 'Settings',
    MAIL_LOGS: 'MailLogs'
  }
};

function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const action = String(params.action || 'health').trim().toLowerCase();

    if (action === 'health') {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      return attJsonResponse_({
        ok: true,
        service: 'G4S Cumilla Patrol Officers Attendance & Admin API',
        status: 'ready',
        spreadsheetName: ss ? ss.getName() : 'Active Spreadsheet',
        remainingMailQuota: getSafeRemainingMailQuota_(),
        serverTime: Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm:ss a')
      });
    }

    if (action === 'sync' || action === 'adminlist' || action === 'list') {
      return attJsonResponse_(handleSync_());
    }

    return attJsonResponse_({
      ok: false,
      code: 'UNKNOWN_ACTION',
      message: 'Unsupported action.'
    });
  } catch (err) {
    return attJsonResponse_({
      ok: false,
      code: 'SERVER_ERROR',
      message: 'Server error: ' + err.message
    });
  }
}

function doPost(e) {
  try {
    const payload = parseAttBody_(e);
    const action = String(payload.action || '').trim().toLowerCase();

    if (action === 'sync' || action === 'adminlist' || action === 'list') {
      return attJsonResponse_(handleSync_());
    }
    if (action === 'checkin') {
      return attJsonResponse_(handleCheckIn_(payload));
    }
    if (action === 'checkout') {
      return attJsonResponse_(handleCheckOut_(payload));
    }
    if (action === 'autostop') {
      return attJsonResponse_(handleAutoStop_(payload));
    }
    if (action === 'createpatrol') {
      return attJsonResponse_(handleCreatePatrol_(payload));
    }
    if (action === 'completepatrol') {
      return attJsonResponse_(handleCompletePatrol_(payload));
    }
    if (action === 'savepersonnel') {
      return attJsonResponse_(handleSavePersonnel_(payload));
    }
    if (action === 'togglepersonnel') {
      return attJsonResponse_(handleTogglePersonnel_(payload));
    }
    if (action === 'savesettings') {
      return attJsonResponse_(handleSaveSettings_(payload));
    }
    if (action === 'sendattendancereportemail') {
      return attJsonResponse_(handleSendAttendanceReportEmail_(payload));
    }

    return attJsonResponse_({
      ok: false,
      code: 'UNKNOWN_ACTION',
      message: 'Unsupported action requested.'
    });
  } catch (err) {
    return attJsonResponse_({
      ok: false,
      code: 'SERVER_ERROR',
      message: 'Server error: ' + err.message
    });
  }
}

/**
 * Optional one-time helper: Select "authorizeSheetsAndMail" in the Apps Script toolbar
 * and click Run to grant Spreadsheet + MailApp permissions before deploying.
 */
function authorizeSheetsAndMail() {
  const tabs = getOrCreateSheets_();
  const quota = getSafeRemainingMailQuota_();
  Logger.log('Sheets ready: ' + tabs.ss.getName() + ' | Remaining MailApp daily quota: ' + quota);
}

function getOrCreateSheets_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('No bound Google Spreadsheet found. Open Apps Script from inside your Google Sheet (Extensions -> Apps Script).');
  }

  const personnel = ensureTab_(ss, ATT_CONFIG.SHEETS.PERSONNEL, [
    'ID', 'Personnel Code', 'Full Name', 'Designation', 'Branch / Unit',
    'Duty Post', 'Phone', 'Active Status', 'Notes', 'Created At', 'Updated At'
  ]);

  const attendance = ensureTab_(ss, ATT_CONFIG.SHEETS.ATTENDANCE, [
    'ID', 'Personnel ID', 'Personnel Code', 'Officer Name', 'Duty Post',
    'Date Key', 'Month Key', 'Status', 'Check-In Time', 'Check-Out Time',
    'Check-In Note', 'Check-Out Note', 'Created At', 'Updated At',
    'Check-In Lat', 'Check-In Lng', 'Check-Out Lat', 'Check-Out Lng',
    'In Photo URL', 'Out Photo URL'
  ]);
  ensureAttendancePhotoHeaders_(attendance);

  const patrols = ensureTab_(ss, ATT_CONFIG.SHEETS.PATROLS, [
    'ID', 'Personnel ID', 'Personnel Code', 'Officer Name', 'Duty Post',
    'Route / Zone', 'Patrol Type', 'Status', 'Summary', 'Date Key',
    'Month Key', 'Created At', 'Updated At'
  ]);

  const settings = ensureTab_(ss, ATT_CONFIG.SHEETS.SETTINGS, [
    'Key', 'Value', 'Updated At'
  ]);

  const mailLogs = ensureTab_(ss, ATT_CONFIG.SHEETS.MAIL_LOGS, [
    'ID', 'Sent At', 'Sender User', 'Format', 'To', 'CC', 'BCC',
    'Subject', 'Rows', 'Status'
  ]);

  return { ss, personnel, attendance, patrols, settings, mailLogs };
}

function ensureTab_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function ensureAttendancePhotoHeaders_(sheet) {
  if (!sheet) return;
  try {
    const h19 = String(sheet.getRange(1, 19).getValue() || '').trim();
    const h20 = String(sheet.getRange(1, 20).getValue() || '').trim();
    if (!h19) sheet.getRange(1, 19).setValue('In Photo URL').setFontWeight('bold');
    if (!h20) sheet.getRange(1, 20).setValue('Out Photo URL').setFontWeight('bold');
  } catch (_) {
    // Ignore header check errors
  }
}

function getOrCreateSubfolder_(parentFolder, name) {
  const it = parentFolder.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parentFolder.createFolder(name);
}

function getAttendanceMonthFolder_(dateKey) {
  const root = DriveApp.getFolderById(ATT_CONFIG.PHOTO_FOLDER_ID);
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let year = '';
  let monthIdx = -1;

  const clean = String(dateKey || '').trim();
  const m = clean.match(/^(\d{4})-(\d{2})/);
  if (m) {
    year = m[1];
    monthIdx = parseInt(m[2], 10) - 1;
  } else {
    const now = new Date();
    year = Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'yyyy');
    monthIdx = parseInt(Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'MM'), 10) - 1;
  }

  const monLabel = (monthIdx >= 0 && monthIdx < 12 ? monthNames[monthIdx] : 'Jan') + '_' + year;
  const yearFolder = getOrCreateSubfolder_(root, year);
  return getOrCreateSubfolder_(yearFolder, monLabel);
}

function saveAttendancePhoto_(base64Data, fileName, dateKey) {
  if (!base64Data || !ATT_CONFIG.PHOTO_FOLDER_ID) return '';
  try {
    const clean = String(base64Data).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
    if (!clean) return '';
    const blob = Utilities.newBlob(
      Utilities.base64Decode(clean),
      'image/jpeg',
      fileName || ('ATT_' + Date.now() + '.jpg')
    );
    const folder = getAttendanceMonthFolder_(dateKey);
    const file = folder.createFile(blob);
    // Individual file is VIEW-ONLY via link while parent folders stay Restricted
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return 'https://drive.google.com/uc?export=view&id=' + file.getId();
  } catch (err) {
    Logger.log('Photo save warning: ' + (err && err.message ? err.message : err));
    return '';
  }
}

function handleSync_() {
  const tabs = getOrCreateSheets_();
  const personnel = readRowsAsObjects_(tabs.personnel, function (r) {
    return {
      id: r[0],
      personnelCode: r[1],
      fullName: r[2],
      designation: r[3],
      branchUnit: r[4],
      dutyPost: r[5],
      phone: r[6] || '',
      activeStatus: r[7] || 'ACTIVE',
      notes: r[8] || '',
      createdAt: r[9] || '',
      updatedAt: r[10] || ''
    };
  });

  const attendance = readRowsAsObjects_(tabs.attendance, function (r) {
    const inLat = r[14] !== '' && r[14] !== undefined ? Number(r[14]) : null;
    const inLng = r[15] !== '' && r[15] !== undefined ? Number(r[15]) : null;
    const outLat = r[16] !== '' && r[16] !== undefined ? Number(r[16]) : null;
    const outLng = r[17] !== '' && r[17] !== undefined ? Number(r[17]) : null;
    return {
      id: r[0],
      personnelId: r[1],
      personnelCode: r[2],
      personnelName: r[3],
      dutyPost: r[4],
      dateKey: r[5],
      monthKey: r[6],
      status: r[7] || 'CHECKED_IN',
      checkInTime: r[8] || '',
      checkOutTime: r[9] || '',
      checkInNote: r[10] || '',
      checkOutNote: r[11] || '',
      createdAt: r[12] || '',
      updatedAt: r[13] || '',
      checkInLat: inLat !== null && !isNaN(inLat) ? inLat : null,
      checkInLng: inLng !== null && !isNaN(inLng) ? inLng : null,
      checkOutLat: outLat !== null && !isNaN(outLat) ? outLat : null,
      checkOutLng: outLng !== null && !isNaN(outLng) ? outLng : null,
      checkInPhotoUrl: r[18] || '',
      checkOutPhotoUrl: r[19] || ''
    };
  }).reverse();

  const patrols = readRowsAsObjects_(tabs.patrols, function (r) {
    return {
      id: r[0],
      personnelId: r[1],
      personnelCode: r[2],
      personnelName: r[3],
      dutyPost: r[4],
      routeTitle: r[5],
      patrolType: r[6] || 'ROUTINE',
      status: r[7] || 'IN_PROGRESS',
      summary: r[8] || '',
      dateKey: r[9] || '',
      monthKey: r[10] || '',
      createdAt: r[11] || '',
      updatedAt: r[12] || ''
    };
  }).reverse();

  const settings = readSettingsObject_(tabs.settings);

  return {
    ok: true,
    personnel: personnel,
    attendance: attendance,
    records: attendance,
    patrols: patrols,
    settings: settings,
    syncedAt: new Date().toISOString()
  };
}

function handleCheckIn_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const code = cleanStr_(payload.personnelCode, 32);
    const name = cleanStr_(payload.personnelName, 100);
    const post = cleanStr_(payload.dutyPost, 100);
    const note = cleanStr_(payload.note, 300);
    const personnelId = cleanStr_(payload.personnelId, 64) || sanitizeKey_(code);

    if (code.length < 2 || name.length < 2 || post.length < 2) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Officer Code, Name, and Duty Post are required.' };
    }

    const now = new Date();
    const dateKey = cleanStr_(payload.dateKey, 16) || Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'yyyy-MM-dd');
    const monthKey = dateKey.slice(0, 7);
    const timeLabel = Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'hh:mm a');
    const nowIso = now.toISOString();

    const rows = tabs.attendance.getLastRow() > 1
      ? tabs.attendance.getRange(2, 1, tabs.attendance.getLastRow() - 1, 10).getDisplayValues()
      : [];

    for (let i = 0; i < rows.length; i++) {
      const existingCode = String(rows[i][2] || '').trim().toLowerCase();
      const existingStatus = String(rows[i][7] || '').trim().toUpperCase();
      const existingOut = String(rows[i][9] || '').trim();
      if (existingCode === code.toLowerCase() && existingStatus === 'CHECKED_IN' && !existingOut) {
        return {
          ok: false,
          code: 'ACTIVE_SHIFT_EXISTS',
          message: 'An open duty shift is already active for ' + code + '.'
        };
      }
    }

    const inLat = typeof payload.lat === 'number' && !isNaN(payload.lat) ? payload.lat : '';
    const inLng = typeof payload.lng === 'number' && !isNaN(payload.lng) ? payload.lng : '';
    const id = cleanStr_(payload.attendanceId, 80) || ('ATT_' + sanitizeKey_(code) + '_' + dateKey.replace(/-/g, '') + '_' + now.getTime());
    const inPhotoUrl = payload.photoBase64
      ? saveAttendancePhoto_(payload.photoBase64, sanitizeKey_(code) + '_' + dateKey + '_IN.jpg', dateKey)
      : '';
    tabs.attendance.appendRow([
      id, personnelId, code, name, post, dateKey, monthKey,
      'CHECKED_IN', timeLabel, '', note, '', nowIso, nowIso,
      inLat, inLng, '', '', inPhotoUrl, ''
    ]);
    const newRow = tabs.attendance.getLastRow();
    tabs.attendance.getRange(newRow, 3).setNumberFormat('@').setValue(code);
    SpreadsheetApp.flush();

    return {
      ok: true,
      record: {
        id: id,
        personnelId: personnelId,
        personnelCode: code,
        personnelName: name,
        dutyPost: post,
        dateKey: dateKey,
        monthKey: monthKey,
        status: 'CHECKED_IN',
        checkInTime: timeLabel,
        checkOutTime: '',
        checkInNote: note,
        checkOutNote: '',
        checkInLat: inLat === '' ? null : inLat,
        checkInLng: inLng === '' ? null : inLng,
        checkOutLat: null,
        checkOutLng: null,
        checkInPhotoUrl: inPhotoUrl,
        checkOutPhotoUrl: '',
        createdAt: nowIso,
        updatedAt: nowIso
      }
    };
  } finally {
    lock.releaseLock();
  }
}

function handleCheckOut_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const attendanceId = cleanStr_(payload.attendanceId, 80);
    const note = cleanStr_(payload.note, 300);
    if (!attendanceId) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Attendance ID is required.' };
    }

    const lastRow = tabs.attendance.getLastRow();
    if (lastRow < 2) {
      return { ok: false, code: 'NOT_FOUND', message: 'Attendance record not found.' };
    }

    const ids = tabs.attendance.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    let targetRow = -1;
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || '').trim() === attendanceId) {
        targetRow = i + 2;
        break;
      }
    }
    if (targetRow === -1) {
      return { ok: false, code: 'NOT_FOUND', message: 'Attendance record not found.' };
    }

    const now = new Date();
    const timeLabel = Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'hh:mm a');
    const nowIso = now.toISOString();

    const outLat = typeof payload.lat === 'number' && !isNaN(payload.lat) ? payload.lat : '';
    const outLng = typeof payload.lng === 'number' && !isNaN(payload.lng) ? payload.lng : '';

    const rowDateKey = String(tabs.attendance.getRange(targetRow, 6).getDisplayValue() || '').trim();
    const outPhotoUrl = payload.photoBase64
      ? saveAttendancePhoto_(payload.photoBase64, sanitizeKey_(attendanceId) + '_OUT.jpg', rowDateKey)
      : '';

    tabs.attendance.getRange(targetRow, 8).setValue('CHECKED_OUT');
    tabs.attendance.getRange(targetRow, 10).setValue(timeLabel);
    if (note) {
      tabs.attendance.getRange(targetRow, 12).setValue(note);
    }
    tabs.attendance.getRange(targetRow, 14).setValue(nowIso);
    if (outLat !== '' && outLng !== '') {
      tabs.attendance.getRange(targetRow, 17).setValue(outLat);
      tabs.attendance.getRange(targetRow, 18).setValue(outLng);
    }
    if (outPhotoUrl) {
      tabs.attendance.getRange(targetRow, 20).setValue(outPhotoUrl);
    }
    SpreadsheetApp.flush();

    return {
      ok: true,
      id: attendanceId,
      checkOutTime: timeLabel,
      checkOutLat: outLat === '' ? null : outLat,
      checkOutLng: outLng === '' ? null : outLng,
      checkOutPhotoUrl: outPhotoUrl,
      updatedAt: nowIso
    };
  } finally {
    lock.releaseLock();
  }
}

function handleAutoStop_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const attendanceId = cleanStr_(payload.attendanceId, 80);
    if (!attendanceId) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Attendance ID is required.' };
    }

    const lastRow = tabs.attendance.getLastRow();
    if (lastRow < 2) {
      return { ok: false, code: 'NOT_FOUND', message: 'Attendance record not found.' };
    }

    const rows = tabs.attendance.getRange(2, 1, lastRow - 1, 10).getDisplayValues();
    let targetRow = -1;
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim() === attendanceId) {
        targetRow = i + 2;
        if (String(rows[i][9] || '').trim()) {
          return { ok: true, id: attendanceId, alreadyStopped: true };
        }
        break;
      }
    }
    if (targetRow === -1) {
      return { ok: false, code: 'NOT_FOUND', message: 'Attendance record not found.' };
    }

    const nowIso = new Date().toISOString();
    tabs.attendance.getRange(targetRow, 8).setValue('AUTO_STOPPED');
    tabs.attendance.getRange(targetRow, 12).setValue('Missing Out');
    tabs.attendance.getRange(targetRow, 14).setValue(nowIso);
    SpreadsheetApp.flush();

    return {
      ok: true,
      id: attendanceId,
      status: 'AUTO_STOPPED',
      updatedAt: nowIso
    };
  } finally {
    lock.releaseLock();
  }
}

function handleCreatePatrol_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const code = cleanStr_(payload.personnelCode, 32);
    const name = cleanStr_(payload.personnelName, 100);
    const post = cleanStr_(payload.dutyPost, 100);
    const routeTitle = cleanStr_(payload.routeTitle, 140);
    const patrolType = ['ROUTINE', 'PERIMETER', 'INCIDENT'].indexOf(String(payload.patrolType || '').toUpperCase()) !== -1
      ? String(payload.patrolType).toUpperCase()
      : 'ROUTINE';
    const markCompleted = Boolean(payload.markCompleted);
    const status = markCompleted ? 'COMPLETED' : 'IN_PROGRESS';
    const summary = cleanStr_(payload.summary, 500);
    const personnelId = cleanStr_(payload.personnelId, 64) || sanitizeKey_(code);

    if (code.length < 2 || routeTitle.length < 2) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Officer Code and Patrol Route / Zone are required.' };
    }

    const now = new Date();
    const dateKey = Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'yyyy-MM-dd');
    const monthKey = dateKey.slice(0, 7);
    const nowIso = now.toISOString();
    const id = 'PAT_' + Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'yyyyMMddHHmmss') + '_' + Utilities.getUuid().slice(0, 4).toUpperCase();

    tabs.patrols.appendRow([
      id, personnelId, code, name, post, routeTitle, patrolType,
      status, summary, dateKey, monthKey, nowIso, nowIso
    ]);
    const newRow = tabs.patrols.getLastRow();
    tabs.patrols.getRange(newRow, 3).setNumberFormat('@').setValue(code);
    SpreadsheetApp.flush();

    return {
      ok: true,
      record: {
        id: id,
        personnelId: personnelId,
        personnelCode: code,
        personnelName: name,
        dutyPost: post,
        routeTitle: routeTitle,
        patrolType: patrolType,
        status: status,
        summary: summary,
        dateKey: dateKey,
        monthKey: monthKey,
        createdAt: nowIso,
        updatedAt: nowIso
      }
    };
  } finally {
    lock.releaseLock();
  }
}

function handleCompletePatrol_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const patrolId = cleanStr_(payload.patrolId, 80);
    const summary = cleanStr_(payload.summary, 500);
    if (!patrolId) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Patrol ID is required.' };
    }

    const lastRow = tabs.patrols.getLastRow();
    if (lastRow < 2) {
      return { ok: false, code: 'NOT_FOUND', message: 'Patrol record not found.' };
    }

    const ids = tabs.patrols.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    let targetRow = -1;
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || '').trim() === patrolId) {
        targetRow = i + 2;
        break;
      }
    }
    if (targetRow === -1) {
      return { ok: false, code: 'NOT_FOUND', message: 'Patrol record not found.' };
    }

    const nowIso = new Date().toISOString();
    tabs.patrols.getRange(targetRow, 8).setValue('COMPLETED');
    if (summary) {
      tabs.patrols.getRange(targetRow, 9).setValue(summary);
    }
    tabs.patrols.getRange(targetRow, 13).setValue(nowIso);
    SpreadsheetApp.flush();

    return { ok: true, id: patrolId, updatedAt: nowIso };
  } finally {
    lock.releaseLock();
  }
}

function handleSavePersonnel_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const existingId = cleanStr_(payload.id, 64);
    const code = cleanStr_(payload.personnelCode, 32);
    const fullName = cleanStr_(payload.fullName, 100);
    const designation = cleanStr_(payload.designation, 80) || 'Patrol Officer';
    const branchUnit = cleanStr_(payload.branchUnit, 80) || 'Cumilla Branch';
    const dutyPost = cleanStr_(payload.dutyPost, 100);
    const phone = cleanStr_(payload.phone, 24);
    const activeStatus = String(payload.activeStatus || 'ACTIVE').toUpperCase() === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
    const notes = cleanStr_(payload.notes, 500);

    if (code.length < 2 || fullName.length < 2 || dutyPost.length < 2) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Personnel ID, Full Name, and Duty Post are required.' };
    }

    const nowIso = new Date().toISOString();
    const id = existingId || sanitizeKey_(code);
    const lastRow = tabs.personnel.getLastRow();
    let targetRow = -1;

    if (lastRow >= 2) {
      const ids = tabs.personnel.getRange(2, 1, lastRow - 1, 2).getDisplayValues();
      for (let i = 0; i < ids.length; i++) {
        if (String(ids[i][0] || '').trim() === id || String(ids[i][1] || '').trim().toLowerCase() === code.toLowerCase()) {
          targetRow = i + 2;
          break;
        }
      }
    }

    if (targetRow === -1) {
      tabs.personnel.appendRow([
        id, code, fullName, designation, branchUnit, dutyPost,
        phone, activeStatus, notes, nowIso, nowIso
      ]);
      const newRow = tabs.personnel.getLastRow();
      tabs.personnel.getRange(newRow, 2).setNumberFormat('@').setValue(code);
      if (phone) tabs.personnel.getRange(newRow, 7).setNumberFormat('@').setValue(phone);
    } else {
      tabs.personnel.getRange(targetRow, 2).setNumberFormat('@').setValue(code);
      tabs.personnel.getRange(targetRow, 3).setValue(fullName);
      tabs.personnel.getRange(targetRow, 4).setValue(designation);
      tabs.personnel.getRange(targetRow, 5).setValue(branchUnit);
      tabs.personnel.getRange(targetRow, 6).setValue(dutyPost);
      tabs.personnel.getRange(targetRow, 7).setNumberFormat('@').setValue(phone);
      tabs.personnel.getRange(targetRow, 8).setValue(activeStatus);
      tabs.personnel.getRange(targetRow, 9).setValue(notes);
      tabs.personnel.getRange(targetRow, 11).setValue(nowIso);
    }
    SpreadsheetApp.flush();

    return {
      ok: true,
      record: {
        id: id,
        personnelCode: code,
        fullName: fullName,
        designation: designation,
        branchUnit: branchUnit,
        dutyPost: dutyPost,
        phone: phone,
        activeStatus: activeStatus,
        notes: notes,
        updatedAt: nowIso
      }
    };
  } finally {
    lock.releaseLock();
  }
}

function handleTogglePersonnel_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const id = cleanStr_(payload.personnelId, 64);
    if (!id) {
      return { ok: false, code: 'INVALID_INPUT', message: 'Personnel ID is required.' };
    }

    const lastRow = tabs.personnel.getLastRow();
    if (lastRow < 2) {
      return { ok: false, code: 'NOT_FOUND', message: 'Personnel record not found.' };
    }

    const rows = tabs.personnel.getRange(2, 1, lastRow - 1, 8).getDisplayValues();
    let targetRow = -1;
    let currentStatus = 'ACTIVE';
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim() === id) {
        targetRow = i + 2;
        currentStatus = String(rows[i][7] || 'ACTIVE').trim().toUpperCase();
        break;
      }
    }
    if (targetRow === -1) {
      return { ok: false, code: 'NOT_FOUND', message: 'Personnel record not found.' };
    }

    const nextStatus = currentStatus === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    const nowIso = new Date().toISOString();
    tabs.personnel.getRange(targetRow, 8).setValue(nextStatus);
    tabs.personnel.getRange(targetRow, 11).setValue(nowIso);
    SpreadsheetApp.flush();

    return { ok: true, id: id, activeStatus: nextStatus, updatedAt: nowIso };
  } finally {
    lock.releaseLock();
  }
}

function handleSaveSettings_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const orgName = cleanStr_(payload.organizationName, 100) || 'G4S Cumilla Patrol Operations';
    const shiftHours = clampNum_(payload.shiftDurationHours, 1, 24, 8);
    const patrolMins = clampNum_(payload.patrolIntervalMinutes, 5, 480, 60);
    const retentionDays = clampNum_(payload.archiveRetentionDays, 7, 3650, 90);
    const nowIso = new Date().toISOString();

    const entries = [
      ['organizationName', orgName, nowIso],
      ['shiftDurationHours', String(shiftHours), nowIso],
      ['patrolIntervalMinutes', String(patrolMins), nowIso],
      ['archiveRetentionDays', String(retentionDays), nowIso]
    ];

    if (tabs.settings.getLastRow() > 1) {
      tabs.settings.getRange(2, 1, tabs.settings.getLastRow() - 1, 3).clearContent();
    }
    tabs.settings.getRange(2, 1, entries.length, 3).setValues(entries);
    SpreadsheetApp.flush();

    return {
      ok: true,
      settings: {
        organizationName: orgName,
        shiftDurationHours: shiftHours,
        patrolIntervalMinutes: patrolMins,
        archiveRetentionDays: retentionDays
      }
    };
  } finally {
    lock.releaseLock();
  }
}

function handleSendAttendanceReportEmail_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const tabs = getOrCreateSheets_();
    const toList = normalizeEmailList_(payload.toList, payload.to);
    const ccList = normalizeEmailList_(payload.ccList, payload.cc);
    const bccList = normalizeEmailList_(payload.bccList, payload.bcc);

    if (toList.length === 0) {
      return {
        ok: false,
        code: 'INVALID_RECIPIENT',
        message: 'At least one valid To email address is required.'
      };
    }

    const remainingQuota = getSafeRemainingMailQuota_();
    if (remainingQuota !== null && remainingQuota < 1) {
      return {
        ok: false,
        code: 'QUOTA_EXCEEDED',
        message: 'Daily Gmail/Apps Script email limit reached. Try again tomorrow.'
      };
    }

    const rawFormat = String(payload.format || 'pdf').trim().toLowerCase();
    const format = (rawFormat === 'doc' || rawFormat === 'csv') ? rawFormat : 'pdf';
    const reportTitle = cleanStr_(payload.reportTitle, 140) || 'Branch Attendance Report';
    const scopeName = cleanStr_(payload.scopeName, 120) || 'All Personnel';
    const scopeCode = cleanStr_(payload.scopeCode, 60) || 'Branch-Wide';
    const scopeZone = cleanStr_(payload.scopeZone, 80) || 'All Zones';
    const periodLabel = cleanStr_(payload.periodLabel, 80) || 'Current Period';
    const senderUser = cleanStr_(payload.senderUser, 80) || 'Admin';
    const subject = cleanStr_(payload.subject, 200) || (reportTitle + ' - ' + scopeName + ' (' + periodLabel + ')');
    const summary = (payload.summary && typeof payload.summary === 'object') ? payload.summary : {};
    const records = Array.isArray(payload.records) ? payload.records : [];
    const textBody = String(payload.textBody || '').trim() || buildPlainReportBody_({
      reportTitle, scopeName, scopeCode, scopeZone, periodLabel, summary, records
    });

    const slugScope = sanitizeKey_(scopeCode || scopeName || 'All_Users');
    const slugPeriod = sanitizeKey_(periodLabel || 'Report');
    const baseName = 'G4S_Admin_Attendance_' + slugScope + '_' + slugPeriod;

    const attachmentBlob = buildReportAttachmentBlob_({
      format,
      baseName,
      reportTitle,
      scopeName,
      scopeCode,
      scopeZone,
      periodLabel,
      summary,
      records
    });

    const htmlBody = buildReportHtmlDocument_({
      reportTitle,
      scopeName,
      scopeCode,
      scopeZone,
      periodLabel,
      summary,
      records,
      forWord: false
    });

    const mailOptions = {
      to: toList.join(','),
      subject: subject,
      body: textBody,
      htmlBody: htmlBody,
      name: 'G4S Cumilla Attendance Admin',
      attachments: [attachmentBlob]
    };
    if (ccList.length > 0) {
      mailOptions.cc = ccList.join(',');
    }
    if (bccList.length > 0) {
      mailOptions.bcc = bccList.join(',');
    }

    MailApp.sendEmail(mailOptions);

    const now = new Date();
    const sentAtLabel = Utilities.formatDate(now, ATT_CONFIG.TIMEZONE, 'yyyy-MM-dd hh:mm a');
    const logId = 'MAIL_' + now.getTime();
    tabs.mailLogs.appendRow([
      logId,
      sentAtLabel,
      senderUser,
      format.toUpperCase(),
      toList.join(', '),
      ccList.join(', '),
      bccList.join(', '),
      subject,
      records.length,
      'SENT'
    ]);
    SpreadsheetApp.flush();

    return {
      ok: true,
      id: logId,
      format: format.toUpperCase(),
      attachmentName: attachmentBlob.getName(),
      recipientCount: toList.length + ccList.length + bccList.length,
      remainingQuota: getSafeRemainingMailQuota_()
    };
  } finally {
    lock.releaseLock();
  }
}

function normalizeEmailList_(arrVal, strVal) {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const rawItems = [];
  if (Array.isArray(arrVal)) {
    for (let i = 0; i < arrVal.length; i++) {
      rawItems.push(String(arrVal[i] || ''));
    }
  }
  if (typeof strVal === 'string' && strVal.trim()) {
    const split = strVal.split(/[\s,;]+/);
    for (let j = 0; j < split.length; j++) {
      rawItems.push(split[j]);
    }
  }
  const seen = {};
  const result = [];
  for (let k = 0; k < rawItems.length; k++) {
    const clean = String(rawItems[k] || '').trim();
    const lower = clean.toLowerCase();
    if (clean && emailRegex.test(clean) && !seen[lower]) {
      seen[lower] = true;
      result.push(clean);
    }
  }
  return result;
}

function getSafeRemainingMailQuota_() {
  try {
    return MailApp.getRemainingDailyQuota();
  } catch (_) {
    return null;
  }
}

function buildReportAttachmentBlob_(opts) {
  if (opts.format === 'csv') {
    const header = ['SL', 'Date', 'CL#', 'Officer Name', 'Zone', 'In Time', 'Out Time', 'Total Duty', 'Remarks'];
    const lines = [header.map(escapeCsvCell_).join(',')];
    for (let i = 0; i < opts.records.length; i++) {
      const r = opts.records[i] || {};
      lines.push([
        i + 1,
        r.dateKey || '',
        r.personnelCode || '',
        r.personnelName || '',
        r.dutyPost || '',
        r.checkInTime || '',
        r.checkOutTime || '',
        r.dutyHours || '',
        r.remarks || ''
      ].map(escapeCsvCell_).join(','));
    }
    return Utilities.newBlob('\uFEFF' + lines.join('\r\n'), 'text/csv', opts.baseName + '.csv');
  }

  if (opts.format === 'doc') {
    const docHtml = buildReportHtmlDocument_({
      reportTitle: opts.reportTitle,
      scopeName: opts.scopeName,
      scopeCode: opts.scopeCode,
      scopeZone: opts.scopeZone,
      periodLabel: opts.periodLabel,
      summary: opts.summary,
      records: opts.records,
      forWord: true
    });
    return Utilities.newBlob('\ufeff' + docHtml, 'application/msword', opts.baseName + '.doc');
  }

  const pdfHtml = buildReportHtmlDocument_({
    reportTitle: opts.reportTitle,
    scopeName: opts.scopeName,
    scopeCode: opts.scopeCode,
    scopeZone: opts.scopeZone,
    periodLabel: opts.periodLabel,
    summary: opts.summary,
    records: opts.records,
    forWord: false
  });
  return Utilities.newBlob(pdfHtml, 'text/html', opts.baseName + '.html')
    .getAs('application/pdf')
    .setName(opts.baseName + '.pdf');
}

function buildReportHtmlDocument_(opts) {
  const s = opts.summary || {};
  const officerCount = s.officerCount !== undefined ? s.officerCount : 0;
  const shiftCount = s.shiftCount !== undefined ? s.shiftCount : opts.records.length;
  const completedCount = s.completedCount !== undefined ? s.completedCount : 0;
  const totalHours = s.totalHoursFormatted || '0h 00m';
  const exceptions = s.exceptionCount !== undefined ? s.exceptionCount : 0;
  const nowStr = Utilities.formatDate(new Date(), ATT_CONFIG.TIMEZONE, 'dd-MMM-yyyy, hh:mm a');

  let rowsHtml = '';
  if (!opts.records || opts.records.length === 0) {
    rowsHtml = '<tr><td colspan="8" style="border:1px solid #cbd5e1;padding:12px;text-align:center;color:#64748b;">No attendance records for the selected filters.</td></tr>';
  } else {
    for (let i = 0; i < opts.records.length; i++) {
      const r = opts.records[i] || {};
      const officerStr = r.personnelCode
        ? (String(r.personnelName || 'Officer') + ' (' + r.personnelCode + ')')
        : String(r.personnelName || 'Officer');
      rowsHtml += '<tr>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;text-align:center;">' + (i + 1) + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(r.dateKey || '--') + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(officerStr) + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(r.dutyPost || '--') + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(r.checkInTime || '--') + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(r.checkOutTime || '--') + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(r.dutyHours || '--') + '</td>' +
        '<td style="border:1px solid #cbd5e1;padding:6px 8px;">' + escapeHtml_(r.remarks || '--') + '</td>' +
        '</tr>';
    }
  }

  const htmlOpen = opts.forWord
    ? '<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">'
    : '<!DOCTYPE html><html>';

  return htmlOpen +
    '<head><meta charset="utf-8"><title>' + escapeHtml_(opts.reportTitle) + '</title></head>' +
    '<body style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;margin:24px;font-size:12px;">' +
      '<div style="border-bottom:2px solid #065f46;padding-bottom:10px;margin-bottom:14px;">' +
        '<div style="font-size:11px;font-weight:bold;color:#065f46;letter-spacing:0.4px;">G4S Secure Solutions · Cumilla Branch</div>' +
        '<div style="font-size:18px;font-weight:bold;color:#0f172a;margin-top:3px;">' + escapeHtml_(opts.reportTitle) + '</div>' +
        '<div style="font-size:11px;color:#475569;margin-top:3px;">Period: ' + escapeHtml_(opts.periodLabel) + '</div>' +
      '</div>' +
      '<table style="width:100%;border-collapse:collapse;margin-bottom:14px;font-size:11px;">' +
        '<tr>' +
          '<td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>Scope:</strong> ' + escapeHtml_(opts.scopeName) + '</td>' +
          '<td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>CL#:</strong> ' + escapeHtml_(opts.scopeCode) + '</td>' +
          '<td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>Zone:</strong> ' + escapeHtml_(opts.scopeZone) + '</td>' +
        '</tr>' +
        '<tr>' +
          '<td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>Users:</strong> ' + escapeHtml_(officerCount) + '</td>' +
          '<td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>Shifts:</strong> ' + escapeHtml_(shiftCount) + ' (Completed: ' + escapeHtml_(completedCount) + ')</td>' +
          '<td style="border:1px solid #cbd5e1;padding:6px 8px;background:#f8fafc;"><strong>Total Duty:</strong> ' + escapeHtml_(totalHours) + ' · <strong>Exceptions:</strong> ' + escapeHtml_(exceptions) + '</td>' +
        '</tr>' +
      '</table>' +
      '<table style="width:100%;border-collapse:collapse;font-size:10.5px;">' +
        '<thead>' +
          '<tr style="background:#f1f5f9;">' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">SL</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Date</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Officer</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Zone</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">In Time</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Out Time</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Total Duty</th>' +
            '<th style="border:1px solid #cbd5e1;padding:6px 8px;">Remarks</th>' +
          '</tr>' +
        '</thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>' +
      '<p style="margin-top:16px;font-size:10px;color:#64748b;">Generated via G4S Cumilla Attendance Admin · ' + escapeHtml_(nowStr) + '</p>' +
    '</body></html>';
}

function buildPlainReportBody_(opts) {
  const s = opts.summary || {};
  const lines = [
    'G4S Secure Solutions · Cumilla Branch',
    opts.reportTitle,
    'Scope: ' + opts.scopeName + ' (' + opts.scopeCode + ')',
    'Zone: ' + opts.scopeZone,
    'Period: ' + opts.periodLabel,
    'Summary: Users ' + (s.officerCount || 0) + ' | Shifts ' + (s.shiftCount || opts.records.length) +
      ' | Completed ' + (s.completedCount || 0) + ' | Total Duty ' + (s.totalHoursFormatted || '0h 00m') +
      ' | Exceptions ' + (s.exceptionCount || 0)
  ];
  return lines.join('\n');
}

function escapeHtml_(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCsvCell_(val) {
  const s = String(val === null || val === undefined ? '' : val);
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function readRowsAsObjects_(sheet, mapper) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const lastCol = sheet.getLastColumn();
  const rows = sheet.getRange(2, 1, lastRow - 1, lastCol).getDisplayValues();
  const list = [];
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim()) {
      list.push(mapper(rows[i]));
    }
  }
  return list;
}

function readSettingsObject_(sheet) {
  const defaults = {
    organizationName: 'G4S Cumilla Patrol Operations',
    shiftDurationHours: 8,
    patrolIntervalMinutes: 60,
    archiveRetentionDays: 90
  };
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return defaults;
  const rows = sheet.getRange(2, 1, lastRow - 1, 2).getDisplayValues();
  for (let i = 0; i < rows.length; i++) {
    const k = String(rows[i][0] || '').trim();
    const v = String(rows[i][1] || '').trim();
    if (k === 'organizationName' && v) defaults.organizationName = v;
    if (k === 'shiftDurationHours' && v) defaults.shiftDurationHours = clampNum_(v, 1, 24, 8);
    if (k === 'patrolIntervalMinutes' && v) defaults.patrolIntervalMinutes = clampNum_(v, 5, 480, 60);
    if (k === 'archiveRetentionDays' && v) defaults.archiveRetentionDays = clampNum_(v, 7, 3650, 90);
  }
  return defaults;
}

function cleanStr_(val, maxLen) {
  return String(val === null || val === undefined ? '' : val).trim().slice(0, maxLen || 200);
}

function sanitizeKey_(raw) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || ('REC_' + Date.now());
}

function clampNum_(val, minVal, maxVal, fallback) {
  const num = parseInt(val, 10);
  if (isNaN(num)) return fallback;
  return Math.max(minVal, Math.min(maxVal, num));
}

function parseAttBody_(e) {
  if (!e || !e.postData || !e.postData.contents) return {};
  try {
    return JSON.parse(e.postData.contents);
  } catch (_) {
    return {};
  }
}

function attJsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
