// 外部系統（外勤筋斗雲）匯入：請假轉成本系統的正式請假紀錄（核准後比照系統內的扣抵與計薪），
// 並與「員工直接用本系統」並存。員工的出勤來源為 system 時，只匯入「啟用日」之前的資料。

import { suggestForUnmatched } from './attendanceAccounts.js';

// 這筆外部資料是否該匯入：外部匯入的員工一律匯入；已改用系統的員工只匯入啟用日之前的
export function importAllowed(employee, date) {
  if (employee.attendanceSource !== 'system') return true;
  const since = employee.attendanceSourceSince ? String(employee.attendanceSourceSince).slice(0, 10) : null;
  return since !== null && String(date).slice(0, 10) < since;
}

// 外部狀態是否為已核准；沒有狀態欄視為已核准（匯出檔通常只含已完成的單）
// 外勤筋斗雲的狀態：「已生效」＝已核准；「審核中」等不匯入
export const isApprovedStatus = (status) => !status || /已生效|生效|核准|通過|同意|完成|已准|approved/i.test(String(status));

export async function writeImportLog(pool, { kind, fileName, actor, total, imported, skipped, summary }) {
  try {
    await pool.execute(
      'INSERT INTO import_logs (kind, fileName, actor, total, imported, skipped, summary) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [kind, fileName ?? null, actor ?? null, total, imported, skipped, summary ? JSON.stringify(summary) : null]
    );
  } catch (error) {
    console.error('[import] 寫入匯入紀錄失敗：', error.message);
  }
}

const round3 = (n) => Math.round(n * 1000) / 1000;

// records：parseLeaveXls 的結果。dryRun 只試算、不寫入。
// balanceMode：'apply' 核准時扣抵特休／補休等餘額；'none' 只建立核准紀錄（供薪資與統計使用），不動餘額
export async function importLeaves(pool, records, { dryRun, balanceMode = 'apply', actor, applyLeave }) {
  const [employees] = await pool.execute('SELECT employeeId, attendanceAccount, attendanceSource, attendanceSourceSince FROM employees WHERE attendanceAccount IS NOT NULL');
  const byAccount = new Map(employees.map((e) => [e.attendanceAccount, e]));
  const [types] = await pool.execute('SELECT id, name, code FROM leave_types');
  const typeByName = new Map(types.flatMap((t) => [[t.name, t], [t.code, t]]));

  const unmatchedNames = new Map();
  const items = []; // 會匯入的請假（預覽用，最多 200 筆）
  const result = {
    total: records.length, imported: 0, existing: 0, balanceMode,
    unmatchedAccounts: new Set(), unmatchedTypes: new Set(), skippedSystem: new Set(), skippedStatus: {}, failed: [],
  };

  for (const record of records) {
    const employee = byAccount.get(record.account);
    if (!employee) { result.unmatchedAccounts.add(record.account); if (record.name) unmatchedNames.set(record.account, record.name); continue; }
    const startDate = record.startDateTime.slice(0, 10);
    const endDate = record.endDateTime.slice(0, 10);
    if (!importAllowed(employee, startDate)) { result.skippedSystem.add(employee.employeeId); continue; }
    if (!isApprovedStatus(record.status)) { result.skippedStatus[record.status] = (result.skippedStatus[record.status] ?? 0) + 1; continue; }
    const type = typeByName.get(record.leaveType);
    if (!type) { result.unmatchedTypes.add(record.leaveType); continue; }

    const startTime = record.startDateTime.slice(11, 19);
    const endTime = record.endDateTime.slice(11, 19);
    const [dup] = await pool.execute(
      'SELECT id FROM leave_applications WHERE employeeId = ? AND leaveTypeId = ? AND startDate = ? AND endDate = ? AND startTime = ? AND endTime = ? AND status <> ? LIMIT 1',
      [employee.employeeId, type.id, startDate, endDate, startTime, endTime, 'rejected']
    );
    if (dup[0]) { result.existing += 1; continue; }

    // 補休以小時記錄，其他假別以天
    // 外部系統的時數可能帶分鐘（2 小時 30 分＝2.5 小時）；一天以 8 小時換算，保留三位小數
    const hoursTotal = record.hours !== null || record.minutes !== null ? (record.hours ?? 0) + (record.minutes ?? 0) / 60 : null;
    const amount = type.code === 'COMP'
      ? (hoursTotal ?? (record.days !== null ? record.days * 8 : null))
      : (record.days ?? (hoursTotal !== null ? hoursTotal / 8 : null));
    if (!amount || amount <= 0) { result.failed.push({ account: record.account, date: startDate, reason: '找不到請假天數或時數' }); continue; }
    if (items.length < 200) items.push({ account: record.account, name: record.name ?? null, leaveType: type.name, isHours: type.code === 'COMP', startDate, endDate, startTime: startTime.slice(0, 5), endTime: endTime.slice(0, 5), amount: round3(amount) });
    if (dryRun) { result.imported += 1; continue; }

    const [insert] = await pool.execute(
      `INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, startTime, endTime, days, reason, status, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'import')`,
      [employee.employeeId, type.id, startDate, endDate, startTime, endTime, round3(amount), record.reason || '外部系統匯入']
    );
    try {
      const reviewNote = '由外部系統匯入';
      if (balanceMode === 'apply') await applyLeave(insert.insertId, { status: 'approved', approver: `外部匯入（${actor}）`, reviewNote });
      else await pool.execute("UPDATE leave_applications SET status = 'approved', approver = ?, reviewNote = ? WHERE id = ?", [`外部匯入（${actor}）`, reviewNote, insert.insertId]);
      // 舊的「匯入請假紀錄」表同一筆不再重複統計
      await pool.execute('DELETE FROM imported_leave_records WHERE employeeId = ? AND leaveType = ? AND startDateTime = ? AND endDateTime = ?', [employee.employeeId, record.leaveType, record.startDateTime, record.endDateTime]);
      result.imported += 1;
    } catch (error) {
      await pool.execute('DELETE FROM leave_applications WHERE id = ?', [insert.insertId]);
      result.failed.push({ account: record.account, date: startDate, reason: error.message });
    }
  }
  return {
    ...result, dryRun: !!dryRun, unmatchedAccounts: [...result.unmatchedAccounts], unmatchedTypes: [...result.unmatchedTypes],
    skippedSystem: [...result.skippedSystem], suggestions: await suggestForUnmatched(pool, unmatchedNames), items,
  };
}

// ---- 加班匯入（外勤筋斗雲「員工加班查詢」） ---------------------------------------------

// records：{ account, date, startTime, endTime, hours, reason, status, compensation, compHours, dayType }
// 已核准的加班建立為正式紀錄；換補休的會開立補休額度（balanceMode 'none' 時不開立）
export async function importOvertime(pool, records, { dryRun, balanceMode = 'apply', actor, applyOvertime, calculateCompHours }) {
  const [employees] = await pool.execute('SELECT employeeId, attendanceAccount, attendanceSource, attendanceSourceSince FROM employees WHERE attendanceAccount IS NOT NULL');
  const byAccount = new Map(employees.map((e) => [e.attendanceAccount, e]));
  const unmatchedNames = new Map();
  const result = { total: records.length, imported: 0, existing: 0, balanceMode, unmatchedAccounts: new Set(), skippedSystem: new Set(), skippedStatus: {}, failed: [] };

  for (const record of records) {
    const employee = byAccount.get(record.account);
    if (!employee) { result.unmatchedAccounts.add(record.account); if (record.name) unmatchedNames.set(record.account, record.name); continue; }
    if (!importAllowed(employee, record.date)) { result.skippedSystem.add(employee.employeeId); continue; }
    if (!isApprovedStatus(record.status)) { result.skippedStatus[record.status] = (result.skippedStatus[record.status] ?? 0) + 1; continue; }
    if (!(record.hours > 0)) { result.failed.push({ account: record.account, date: record.date, reason: '找不到加班時數' }); continue; }

    const [dup] = await pool.execute(
      'SELECT id FROM overtime_applications WHERE employeeId = ? AND date = ? AND startTime = ? AND endTime = ? AND status <> ? LIMIT 1',
      [employee.employeeId, record.date, record.startTime, record.endTime, 'rejected']
    );
    if (dup[0]) { result.existing += 1; continue; }
    if (dryRun) { result.imported += 1; continue; }

    const comp = record.compensation === 'comp';
    const compHours = comp ? (record.compHours > 0 ? record.compHours : record.hours) : calculateCompHours(record.hours);
    const [insert] = await pool.execute(
      `INSERT INTO overtime_applications (employeeId, date, startTime, endTime, hours, reason, onHoliday, compensationType, compHours, status, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'import')`,
      [employee.employeeId, record.date, record.startTime, record.endTime, record.hours, record.reason || '外部系統匯入', record.onHoliday, comp ? 'comp' : 'pay', compHours]
    );
    try {
      const reviewNote = '由外部系統匯入';
      if (balanceMode === 'apply' || !comp) await applyOvertime(insert.insertId, { status: 'approved', approver: `外部匯入（${actor}）`, reviewNote });
      else await pool.execute("UPDATE overtime_applications SET status = 'approved', approver = ?, reviewNote = ? WHERE id = ?", [`外部匯入（${actor}）`, reviewNote, insert.insertId]);
      result.imported += 1;
    } catch (error) {
      await pool.execute('DELETE FROM overtime_applications WHERE id = ?', [insert.insertId]);
      result.failed.push({ account: record.account, date: record.date, reason: error.message });
    }
  }
  return { ...result, dryRun: !!dryRun, unmatchedAccounts: [...result.unmatchedAccounts], skippedSystem: [...result.skippedSystem], unmatchedTypes: [], suggestions: await suggestForUnmatched(pool, unmatchedNames) };
}
