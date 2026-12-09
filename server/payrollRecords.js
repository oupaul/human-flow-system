// 在試算明細直接新增、修改、刪除某位員工當月的請假與加班（人事操作，不走簽核）。
// 一律經過原本的核准邏輯（applyLeaveStatus／applyOvertimeStatus），所以特休、補休餘額與薪資會自動連動：
// 修改＝先退回原本的核准（還原餘額）→ 更新內容 → 重新核准；刪除＝先退回再刪除。
import { getSettings, payPeriodFor } from './payrollVariable.js';

export class RecordError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ''));
const isTime = (v) => /^\d{2}:\d{2}$/.test(String(v ?? ''));
const day = (v) => String(v).slice(0, 10);

// 日期必須落在該月的計薪區間內，且該月份沒有鎖定
async function assertEditable(pool, month, date) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month))) throw new RecordError(400, '月份格式不正確（需 YYYY-MM）');
  const [snap] = await pool.execute('SELECT status FROM payroll_snapshots WHERE month = ?', [month]);
  if (snap[0]?.status === 'locked') throw new RecordError(409, `${month} 已鎖定，如需修改請先由管理者解除鎖定`);
  if (snap[0]?.status === 'pending_review') throw new RecordError(409, `${month} 已送審、等待覆核，請先退回或取消送審再修改`);
  const period = payPeriodFor(month, (await getSettings(pool)).cutoffDay);
  if (date < period.start || date > period.end) throw new RecordError(400, `日期必須在 ${month} 的計薪區間 ${period.start} ～ ${period.end} 內`);
  return period;
}

export async function listRecords(pool, month, employeeId) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month))) throw new RecordError(400, '月份格式不正確（需 YYYY-MM）');
  const period = payPeriodFor(month, (await getSettings(pool)).cutoffDay);
  const [leaves] = await pool.execute(
    `SELECT la.id, la.leaveTypeId, lt.name AS leaveType, lt.code AS leaveTypeCode, la.startDate, la.endDate, la.days, la.reason, la.source
     FROM leave_applications la JOIN leave_types lt ON lt.id = la.leaveTypeId
     WHERE la.employeeId = ? AND la.status = 'approved' AND la.startDate BETWEEN ? AND ? ORDER BY la.startDate, la.id`, [employeeId, period.start, period.end]);
  const [overtime] = await pool.execute(
    `SELECT id, date, startTime, endTime, hours, compensationType, compHours, onHoliday, reason, source
     FROM overtime_applications WHERE employeeId = ? AND status = 'approved' AND date BETWEEN ? AND ? ORDER BY date, id`, [employeeId, period.start, period.end]);
  return {
    period,
    leaves: leaves.map((l) => ({ ...l, startDate: day(l.startDate), endDate: day(l.endDate), days: Number(l.days) })),
    overtime: overtime.map((o) => ({ ...o, date: day(o.date), startTime: String(o.startTime).slice(0, 5), endTime: String(o.endTime).slice(0, 5), hours: Number(o.hours), compHours: o.compHours === null ? null : Number(o.compHours), onHoliday: !!o.onHoliday })),
  };
}

function parseLeave(body) {
  const days = Number(body.days);
  if (!Number.isInteger(Number(body.leaveTypeId)) || Number(body.leaveTypeId) <= 0) throw new RecordError(400, '請選擇假別');
  if (!isDate(body.startDate) || !isDate(body.endDate) || body.endDate < body.startDate) throw new RecordError(400, '請假起訖日期不正確');
  if (!Number.isFinite(days) || days <= 0 || days > 99) throw new RecordError(400, '請假天數（補休為小時）必須大於 0');
  return { leaveTypeId: Number(body.leaveTypeId), startDate: body.startDate, endDate: body.endDate, days: Math.round(days * 10) / 10, reason: String(body.reason || '').trim() || '由人事在試算明細新增' };
}

// deps：{ applyLeave, applyOvertime, calculateWorkingHours, calculateCompHours }
export function createRecordService(pool, deps) {
  const note = (action, username) => ({ approver: `${username}（試算明細）`, reviewNote: `由人事在試算明細${action}` });
  const approveLeave = (id, username, action) => deps.applyLeave(id, { status: 'approved', ...note(action, username) });
  const revertLeave = (id) => deps.applyLeave(id, { status: 'pending', approver: null, reviewNote: null });
  const approveOvertime = (id, username, action) => deps.applyOvertime(id, { status: 'approved', ...note(action, username) });
  const revertOvertime = (id) => deps.applyOvertime(id, { status: 'pending', approver: null, reviewNote: null });

  const loadOwned = async (table, id, employeeId) => {
    const [rows] = await pool.execute(`SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (!rows[0] || rows[0].employeeId !== employeeId) throw new RecordError(404, '找不到該筆紀錄');
    return rows[0];
  };

  async function employeeExists(employeeId) {
    const [rows] = await pool.execute('SELECT employeeId FROM employees WHERE employeeId = ?', [employeeId]);
    if (!rows[0]) throw new RecordError(404, '找不到該員工');
  }

  // ---- 請假 ----
  async function createLeave(month, employeeId, body, username) {
    await employeeExists(employeeId);
    const v = parseLeave(body);
    await assertEditable(pool, month, v.startDate);
    const [insert] = await pool.execute(
      `INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status, source) VALUES (?, ?, ?, ?, ?, ?, 'pending', 'payroll')`,
      [employeeId, v.leaveTypeId, v.startDate, v.endDate, v.days, v.reason]);
    try {
      await approveLeave(insert.insertId, username, '新增');
    } catch (error) {
      await pool.execute('DELETE FROM leave_applications WHERE id = ?', [insert.insertId]);
      throw error;
    }
    return insert.insertId;
  }

  async function updateLeave(month, employeeId, id, body, username) {
    const original = await loadOwned('leave_applications', id, employeeId);
    const v = parseLeave(body);
    await assertEditable(pool, month, day(original.startDate));
    await assertEditable(pool, month, v.startDate);
    if (original.status === 'approved') await revertLeave(id);
    await pool.execute('UPDATE leave_applications SET leaveTypeId = ?, startDate = ?, endDate = ?, days = ?, reason = ? WHERE id = ?', [v.leaveTypeId, v.startDate, v.endDate, v.days, v.reason, id]);
    try {
      await approveLeave(id, username, '修改');
    } catch (error) {
      // 新內容無法核准（例如餘額不足）：還原成原本的內容與核准狀態
      await pool.execute('UPDATE leave_applications SET leaveTypeId = ?, startDate = ?, endDate = ?, days = ?, reason = ? WHERE id = ?', [original.leaveTypeId, day(original.startDate), day(original.endDate), original.days, original.reason, id]);
      if (original.status === 'approved') await approveLeave(id, username, '還原');
      throw error;
    }
  }

  async function deleteLeave(month, employeeId, id) {
    const original = await loadOwned('leave_applications', id, employeeId);
    await assertEditable(pool, month, day(original.startDate));
    if (original.status === 'approved') await revertLeave(id);
    await pool.execute("DELETE FROM approval_steps WHERE requestType = 'leave' AND requestId = ?", [id]);
    await pool.execute('DELETE FROM leave_applications WHERE id = ?', [id]);
  }

  // ---- 加班 ----
  async function parseOvertime(body) {
    if (!isDate(body.date) || !isTime(body.startTime) || !isTime(body.endTime)) throw new RecordError(400, '加班日期與起訖時間不正確');
    const hours = deps.calculateWorkingHours(body.startTime, body.endTime);
    if (!(hours > 0)) throw new RecordError(400, '扣除午休時段後時數需大於 0，請確認開始與結束時間');
    const [holiday] = await pool.execute('SELECT isHoliday FROM holidays WHERE date = ?', [body.date]);
    const weekday = new Date(body.date).getUTCDay();
    const onHoliday = holiday.length > 0 ? Boolean(holiday[0].isHoliday) : (weekday === 0 || weekday === 6);
    const compensationType = body.compensationType === 'comp' ? 'comp' : 'pay';
    return { date: body.date, startTime: body.startTime, endTime: body.endTime, hours, onHoliday, compensationType, compHours: deps.calculateCompHours(hours), reason: String(body.reason || '').trim() || '由人事在試算明細新增' };
  }

  async function createOvertime(month, employeeId, body, username) {
    await employeeExists(employeeId);
    const v = await parseOvertime(body);
    await assertEditable(pool, month, v.date);
    const [insert] = await pool.execute(
      `INSERT INTO overtime_applications (employeeId, date, startTime, endTime, hours, reason, onHoliday, compensationType, compHours, status, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'payroll')`,
      [employeeId, v.date, v.startTime, v.endTime, v.hours, v.reason, v.onHoliday, v.compensationType, v.compHours]);
    try {
      await approveOvertime(insert.insertId, username, '新增');
    } catch (error) {
      await pool.execute('DELETE FROM overtime_applications WHERE id = ?', [insert.insertId]);
      throw error;
    }
    return insert.insertId;
  }

  const overtimeSet = 'date = ?, startTime = ?, endTime = ?, hours = ?, reason = ?, onHoliday = ?, compensationType = ?, compHours = ?';
  const overtimeValues = (v) => [v.date, v.startTime, v.endTime, v.hours, v.reason, v.onHoliday, v.compensationType, v.compHours];

  async function updateOvertime(month, employeeId, id, body, username) {
    const original = await loadOwned('overtime_applications', id, employeeId);
    const v = await parseOvertime(body);
    await assertEditable(pool, month, day(original.date));
    await assertEditable(pool, month, v.date);
    if (original.status === 'approved') await revertOvertime(id); // 換補休的加班若補休已被使用，這裡會擋下並提示
    await pool.execute(`UPDATE overtime_applications SET ${overtimeSet} WHERE id = ?`, [...overtimeValues(v), id]);
    try {
      await approveOvertime(id, username, '修改');
    } catch (error) {
      await pool.execute(`UPDATE overtime_applications SET ${overtimeSet} WHERE id = ?`, [...overtimeValues({ ...original, date: day(original.date), onHoliday: !!original.onHoliday }), id]);
      if (original.status === 'approved') await approveOvertime(id, username, '還原');
      throw error;
    }
  }

  async function deleteOvertime(month, employeeId, id) {
    const original = await loadOwned('overtime_applications', id, employeeId);
    await assertEditable(pool, month, day(original.date));
    if (original.status === 'approved') await revertOvertime(id);
    await pool.execute("DELETE FROM approval_steps WHERE requestType = 'overtime' AND requestId = ?", [id]);
    await pool.execute('DELETE FROM overtime_applications WHERE id = ?', [id]);
  }

  return { createLeave, updateLeave, deleteLeave, createOvertime, updateOvertime, deleteOvertime };
}
