// 匯入批次：列表、明細與整批還原。只有「新的匯入」（門禁考勤、通用請假／加班／已用結餘）有還原明細（revertable）；
// 外勤筋斗雲匯入的紀錄只顯示，不能在這裡還原。還原的原則：只動這批匯入寫下的東西；之後被人手動改過的不覆蓋、列為衝突；
// 薪資已鎖定的日期不能還原；請假、加班走系統原本的核准邏輯退回餘額。
import { ImportError, loadBatchItems, lockedChecker } from './importCommon.js';

const parseJson = (v) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
const day = (v) => String(v).slice(0, 10);

export async function listBatches(pool, { kind, limit = 50, offset = 0 } = {}) {
  const where = kind ? 'WHERE kind = ?' : '';
  const params = kind ? [kind] : [];
  const [[{ total }]] = await pool.execute(`SELECT COUNT(*) AS total FROM import_logs ${where}`, params);
  const [rows] = await pool.query(
    `SELECT id, kind, fileName, actor, total, imported, skipped, summary, revertable, revertedAt, revertedBy, created_at FROM import_logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [...params, Math.min(Number(limit) || 50, 200), Math.max(Number(offset) || 0, 0)]);
  return { total: Number(total), rows: rows.map((r) => ({ ...r, summary: parseJson(r.summary), revertable: !!r.revertable })) };
}

export async function getBatch(pool, id) {
  const [[row]] = await pool.execute('SELECT * FROM import_logs WHERE id = ?', [id]);
  if (!row) throw new ImportError(404, '找不到這筆匯入紀錄');
  const [counts] = await pool.execute('SELECT itemType, COUNT(*) AS n FROM import_batch_items WHERE batchId = ? GROUP BY itemType', [id]);
  return { ...row, summary: parseJson(row.summary), revertable: !!row.revertable, items: Object.fromEntries(counts.map((c) => [c.itemType, Number(c.n)])) };
}

const same = (a, b) => (a === null || a === undefined ? b === null || b === undefined : String(a) === String(b));
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.0005;

// deps：{ applyLeave, applyOvertime }。回傳 { done, reverted, conflicts: [{ item, reason }] }
export async function revertBatch(pool, id, actor, deps) {
  const batch = await getBatch(pool, id);
  if (!batch.revertable) throw new ImportError(400, '這批匯入沒有可還原的明細（外勤筋斗雲的匯入不支援整批還原）');
  if (batch.revertedAt) throw new ImportError(409, '這批匯入已經還原過了');
  const items = await loadBatchItems(pool, id);
  const isLocked = await lockedChecker(pool);

  // 先檢查：這批動到的日期若薪資已鎖定，整批都不還原
  const dates = [];
  for (const it of items) {
    if (it.itemType === 'attendance') dates.push(it.itemKey.split('|')[1]);
    else if (it.itemType === 'leave') { const [[a]] = await pool.execute('SELECT startDate FROM leave_applications WHERE id = ?', [it.itemKey]); if (a) dates.push(day(a.startDate)); }
    else if (it.itemType === 'overtime') { const [[a]] = await pool.execute('SELECT date FROM overtime_applications WHERE id = ?', [it.itemKey]); if (a) dates.push(day(a.date)); }
  }
  const lockedMonths = [...new Set(dates.filter((d) => isLocked(d)).map((d) => d.slice(0, 7)))];
  if (lockedMonths.length > 0) throw new ImportError(409, `這批匯入涉及的 ${lockedMonths.join('、')} 薪資已鎖定，不能還原。要還原請先解除鎖定。`);

  const approver = `還原匯入（${actor.username}）`;
  const conflicts = []; let reverted = 0;
  const conflict = (it, reason) => conflicts.push({ itemType: it.itemType, employeeId: it.employeeId, key: it.itemKey, reason });

  for (const it of items) {
    try {
      if (it.itemType === 'attendance') {
        const [empId, date] = it.itemKey.split('|');
        const [[cur]] = await pool.execute('SELECT id, shiftStart, shiftEnd, clockIn, clockOut, status, note, source, manualEdited FROM attendance_records WHERE employeeId = ? AND date = ?', [empId, date]);
        if (!cur) { continue; }
        const a = it.after;
        const bf = it.before;
        if (bf && ['shiftStart', 'shiftEnd', 'clockIn', 'clockOut', 'status', 'note', 'source'].every((k) => same(cur[k], bf[k]))) continue;   // 已經是匯入前的樣子（上次還原過了）
        if (cur.manualEdited || !['shiftStart', 'shiftEnd', 'clockIn', 'clockOut', 'status', 'note', 'source'].every((k) => same(cur[k], a[k]))) { conflict(it, `${date} 的考勤在匯入後又被修改，未還原`); continue; }
        if (it.before === undefined || it.before === null) await pool.execute('DELETE FROM attendance_records WHERE id = ?', [cur.id]);
        else await pool.execute('UPDATE attendance_records SET shiftStart = ?, shiftEnd = ?, clockIn = ?, clockOut = ?, status = ?, note = ?, source = ? WHERE id = ?', [it.before.shiftStart, it.before.shiftEnd, it.before.clockIn, it.before.clockOut, it.before.status, it.before.note, it.before.source, cur.id]);
        reverted += 1;
      } else if (it.itemType === 'leave' || it.itemType === 'overtime') {
        const table = it.itemType === 'leave' ? 'leave_applications' : 'overtime_applications';
        const [[app]] = await pool.execute(`SELECT id FROM ${table} WHERE id = ? AND importId = ?`, [it.itemKey, id]);
        if (!app) continue;
        await (it.itemType === 'leave' ? deps.applyLeave : deps.applyOvertime)(app.id, { status: 'rejected', approver, reviewNote: '整批還原匯入' });
        await pool.execute(`DELETE FROM ${table} WHERE id = ?`, [app.id]);
        reverted += 1;
      } else if (it.itemType === 'annual_used') {
        const periodId = Number(it.itemKey.split(':')[1]);
        const [[p]] = await pool.execute('SELECT usedDays, usedBaseDays FROM leave_periods WHERE id = ?', [periodId]);
        if (!p) continue;
        if (near(p.usedDays, it.before.usedDays) && near(p.usedBaseDays, it.before.usedBaseDays)) continue;   // 已經還原過了
        if (!near(p.usedDays, it.after.usedDays) || !near(p.usedBaseDays, it.after.usedBaseDays)) { conflict(it, '特休已用天數在匯入後又被調整，未還原'); continue; }
        await pool.execute('UPDATE leave_periods SET usedDays = ?, usedBaseDays = ? WHERE id = ?', [it.before.usedDays, it.before.usedBaseDays, periodId]);
        reverted += 1;
      } else if (it.itemType === 'sick_used') {
        const [[b]] = await pool.execute('SELECT sickLeaveBase, sickLeaveBaseYear FROM leave_balances WHERE employeeId = ?', [it.employeeId]);
        if (!b) continue;
        if (near(b.sickLeaveBase ?? 0, it.before.sickLeaveBase ?? 0) && same(b.sickLeaveBaseYear, it.before.sickLeaveBaseYear)) continue;   // 已經還原過了
        if (!near(b.sickLeaveBase ?? 0, it.after.sickLeaveBase) || Number(b.sickLeaveBaseYear) !== Number(it.after.sickLeaveBaseYear)) { conflict(it, '病假已用天數在匯入後又被調整，未還原'); continue; }
        await pool.execute('UPDATE leave_balances SET sickLeaveBase = ?, sickLeaveBaseYear = ? WHERE employeeId = ?', [it.before.sickLeaveBase ?? 0, it.before.sickLeaveBaseYear ?? null, it.employeeId]);
        reverted += 1;
      } else if (it.itemType === 'leave_used') {
        const [empId, typeId, year] = it.itemKey.split('|');
        const [[b]] = await pool.execute('SELECT baseDays FROM leave_used_base WHERE employeeId = ? AND leaveTypeId = ? AND year = ?', [empId, typeId, year]);
        if (!b) continue;
        if (it.before && near(b.baseDays, it.before.baseDays)) continue;   // 已經還原過了
        if (!near(b.baseDays, it.after.baseDays)) { conflict(it, '假別已用天數在匯入後又被調整，未還原'); continue; }
        if (!it.before) await pool.execute('DELETE FROM leave_used_base WHERE employeeId = ? AND leaveTypeId = ? AND year = ?', [empId, typeId, year]);
        else await pool.execute('UPDATE leave_used_base SET baseDays = ? WHERE employeeId = ? AND leaveTypeId = ? AND year = ?', [it.before.baseDays, empId, typeId, year]);
        reverted += 1;
      } else if (it.itemType === 'bonus_row') {
        const [sheetId, empId] = it.itemKey.split('|');
        const [[sheet]] = await pool.execute('SELECT status FROM bonus_sheets WHERE id = ?', [sheetId]);
        if (!sheet) continue;
        const [[cur]] = await pool.execute('SELECT ratio, extraAmount FROM bonus_rows WHERE sheetId = ? AND employeeId = ?', [sheetId, empId]);
        if (!cur) continue;
        if (sheet.status !== 'draft') { conflict(it, '這張獎金表已核定，未還原；請先取消核定'); continue; }
        const a = it.after;
        if (!near(cur.ratio ?? 0, a.ratio) || (a.extra !== null && a.extra !== undefined && !near(cur.extraAmount, a.extra))) { conflict(it, '這位的績效評比在匯入後又被修改，未還原'); continue; }
        if (!it.before) await pool.execute('DELETE FROM bonus_rows WHERE sheetId = ? AND employeeId = ?', [sheetId, empId]);
        else await pool.execute('UPDATE bonus_rows SET ratio = ?, extraAmount = ? WHERE sheetId = ? AND employeeId = ?', [it.before.ratio, it.before.extraAmount, sheetId, empId]);
        reverted += 1;
      } else if (it.itemType === 'training_record') {
        const [[rec]] = await pool.execute(`SELECT completedDate, hours, result, expiryDate, attachment FROM training_records WHERE id = ?`, [it.itemKey]);
        if (!rec) continue;   // 已經刪掉了（上次還原過、或被人手動刪除）
        const a = it.after;
        if (rec.attachment || day(rec.completedDate) !== a.completedDate || !near(rec.hours, a.hours) || rec.result !== a.result || !same(rec.expiryDate ? day(rec.expiryDate) : null, a.expiryDate)) { conflict(it, '這筆上課紀錄在匯入後又被修改或上傳了證書，未還原'); continue; }
        await pool.execute('DELETE FROM training_records WHERE id = ?', [it.itemKey]);
        reverted += 1;
      } else if (it.itemType === 'comp_grant') {
        const [[g]] = await pool.execute('SELECT usedHours, settledAt FROM comp_time_grants WHERE id = ?', [it.itemKey]);
        if (!g) continue;
        if (Number(g.usedHours) > 0 || g.settledAt) { conflict(it, '這筆補休結餘已被請假使用或結算，未還原'); continue; }
        await pool.execute('DELETE FROM comp_time_grants WHERE id = ?', [it.itemKey]);
        reverted += 1;
      }
    } catch (error) { conflict(it, error.message); }
  }

  // 這批自動建立的課程：沒有其他上課紀錄才刪除（還有紀錄的課程保留，不算衝突）
  for (const it of items.filter((x) => x.itemType === 'training_course')) {
    const [[left]] = await pool.execute('SELECT COUNT(*) AS n FROM training_records WHERE courseId = ?', [it.itemKey]);
    if (Number(left.n) === 0) await pool.execute('DELETE FROM training_courses WHERE id = ?', [it.itemKey]);
  }

  // 門禁匯入：刪除這批寫入的原始刷卡；員工若已沒有任何門禁來源的考勤，來源改回外部匯入
  if (batch.kind === 'door') {
    await pool.execute('DELETE FROM door_punches WHERE importId = ?', [id]);
    for (const it of items.filter((x) => x.itemType === 'source_switch')) {
      const [[left]] = await pool.execute("SELECT COUNT(*) AS n FROM attendance_records WHERE employeeId = ? AND source = 'door'", [it.employeeId]);
      if (Number(left.n) === 0) await pool.execute("UPDATE employees SET attendanceSource = 'import', attendanceSourceSince = NULL WHERE employeeId = ? AND attendanceSource = 'door'", [it.employeeId]);
    }
  }
  const done = conflicts.length === 0;
  if (done) await pool.execute('UPDATE import_logs SET revertedAt = NOW(), revertedBy = ? WHERE id = ?', [actor.username, id]);
  return { done, reverted, conflicts: conflicts.slice(0, 50), conflictCount: conflicts.length };
}
