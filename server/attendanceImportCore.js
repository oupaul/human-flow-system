// 考勤匯入的共用寫入邏輯（Excel 匯入與筋斗雲 API 匯入共用）：把「每人每天一筆」的紀錄對應到員工並寫入。
// 規則：用「考勤帳號」對應員工；來源是免打卡（none）或門禁（door）的人不收；已改用系統打卡的人只收啟用日之前的；
// 已手動修改過的日期不覆蓋。選項：isLocked（薪資已鎖定的日期略過）、keepPunches（對方這天沒有打卡、但本系統已有打卡時不覆蓋）。
import { importAllowed } from './externalImport.js';

// records：[{ account, name?, date, shiftStart, shiftEnd, clockIn, clockOut, status, note, clockInLocation?, clockOutLocation? }]
export async function applyAttendanceRecords(pool, records, { dryRun = false, isLocked = null, keepPunches = false } = {}) {
  const [employeeRows] = await pool.execute('SELECT employeeId, attendanceAccount, attendanceSource, attendanceSourceSince FROM employees WHERE attendanceAccount IS NOT NULL');
  const accountMap = new Map(employeeRows.map((e) => [e.attendanceAccount, e.employeeId]));
  const employeeById = new Map(employeeRows.map((e) => [e.employeeId, e]));
  const skippedSystem = new Set();
  const [editedRows] = await pool.execute('SELECT employeeId, date FROM attendance_records WHERE manualEdited = TRUE');
  const editedKeys = new Set(editedRows.map((r) => `${r.employeeId}|${String(r.date).slice(0, 10)}`));
  const hasPunch = new Set();
  if (keepPunches && records.length > 0) {
    const dates = records.map((r) => r.date).sort();
    const [rows] = await pool.execute('SELECT employeeId, date FROM attendance_records WHERE date BETWEEN ? AND ? AND (clockIn IS NOT NULL OR clockOut IS NOT NULL)', [dates[0], dates.at(-1)]);
    for (const r of rows) hasPunch.add(`${r.employeeId}|${String(r.date).slice(0, 10)}`);
  }
  const result = { imported: 0, skippedEdited: 0, skippedLocked: 0, skippedHasPunch: 0, unmatchedAccounts: new Set(), unmatchedNames: new Map(), skippedSystem };
  for (const record of records) {
    const employeeId = accountMap.get(record.account);
    if (!employeeId) {
      result.unmatchedAccounts.add(record.account);
      if (record.name) result.unmatchedNames.set(record.account, record.name);
      continue;
    }
    const employee = employeeById.get(employeeId);
    if (employee?.attendanceSource === 'none' || employee?.attendanceSource === 'door') { skippedSystem.add(employeeId); continue; }   // 免打卡不收；門禁來源不收筋斗雲考勤，避免互相覆蓋
    if (!importAllowed(employee, record.date)) { skippedSystem.add(employeeId); continue; }
    if (editedKeys.has(`${employeeId}|${record.date}`)) { result.skippedEdited += 1; continue; }
    if (isLocked?.(record.date)) { result.skippedLocked += 1; continue; }
    if (keepPunches && !record.clockIn && !record.clockOut && hasPunch.has(`${employeeId}|${record.date}`)) { result.skippedHasPunch += 1; continue; }
    if (dryRun) { result.imported += 1; continue; }
    await pool.execute(
      `INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status, note, clockInLocation, clockOutLocation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE shiftStart = VALUES(shiftStart), shiftEnd = VALUES(shiftEnd),
         clockIn = VALUES(clockIn), clockOut = VALUES(clockOut), status = VALUES(status), note = VALUES(note),
         clockInLocation = VALUES(clockInLocation), clockOutLocation = VALUES(clockOutLocation)`,
      [employeeId, record.date, record.shiftStart, record.shiftEnd, record.clockIn, record.clockOut, record.status, record.note, record.clockInLocation ?? null, record.clockOutLocation ?? null]
    );
    result.imported += 1;
  }
  return result;
}
