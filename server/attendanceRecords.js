// 考勤紀錄的手動修改（管理員、人資）：可修改匯入或系統的單日紀錄，必填原因。
// 修改後標記「已手動修改」，重新匯入不會覆蓋；保存修改前的原始值，可還原。已鎖定的薪資月份不能改。

export class RecordEditError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const STATUSES = ['normal', 'missing', 'day_off', 'leave'];
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ''));
const timeOrNull = (v) => {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (!/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) throw new RecordEditError(400, '時間格式必須是 HH:MM');
  const [h, m] = s.split(':').map(Number);
  if (h > 23 || m > 59) throw new RecordEditError(400, '時間格式必須是 HH:MM');
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
};
const day = (v) => String(v).slice(0, 10);

// 這一天落在已鎖定的薪資月份（計薪區間或日曆月）就不能改，需先由管理者解除鎖定
async function assertNotLocked(pool, date) {
  const [rows] = await pool.execute(
    `SELECT month FROM payroll_snapshots WHERE status IN ('locked', 'pending_review') AND ((periodStart <= ? AND periodEnd >= ?) OR month = ?) LIMIT 1`,
    [date, date, date.slice(0, 7)]
  );
  if (rows[0]) throw new RecordEditError(409, `${rows[0].month} 的薪資已鎖定，不能修改這一天的考勤，請先由管理者解除鎖定`);
}

function parseBody(body) {
  const status = STATUSES.includes(body.status) ? body.status : null;
  if (!status) throw new RecordEditError(400, '請選擇狀態');
  const reason = String(body.reason ?? '').trim();
  if (!reason) throw new RecordEditError(400, '請填寫修改原因');
  const clockIn = timeOrNull(body.clockIn);
  const clockOut = timeOrNull(body.clockOut);
  if (status === 'normal' && (!clockIn || !clockOut)) throw new RecordEditError(400, '狀態為正常時，上班與下班時間都要填');
  // 時薪人員的單日工時手動覆寫（小時）；留空＝依打卡自動計算
  let workMinutesOverride = null;
  if (body.workHours !== undefined && body.workHours !== null && String(body.workHours).trim() !== '') {
    const h = Number(body.workHours);
    if (!Number.isFinite(h) || h < 0 || h > 24) throw new RecordEditError(400, '單日工時必須介於 0 到 24 小時');
    workMinutesOverride = Math.round(h * 60);
  }
  return {
    workMinutesOverride, status, clockIn, clockOut, shiftStart: timeOrNull(body.shiftStart), shiftEnd: timeOrNull(body.shiftEnd),
    note: String(body.note ?? '').trim().slice(0, 50) || null, reason: reason.slice(0, 255),
  };
}

const load = async (pool, id) => {
  const [rows] = await pool.execute('SELECT * FROM attendance_records WHERE id = ?', [id]);
  if (!rows[0]) throw new RecordEditError(404, '找不到該筆考勤紀錄');
  return rows[0];
};
const snapshotOf = (r) => JSON.stringify({ shiftStart: r.shiftStart, shiftEnd: r.shiftEnd, clockIn: r.clockIn, clockOut: r.clockOut, status: r.status, note: r.note });

export async function createRecord(pool, body, actor) {
  if (!isDate(body.date)) throw new RecordEditError(400, '日期格式必須是 YYYY-MM-DD');
  const [emp] = await pool.execute('SELECT employeeId FROM employees WHERE employeeId = ?', [String(body.employeeId ?? '')]);
  if (!emp[0]) throw new RecordEditError(404, '找不到該員工');
  const v = parseBody(body);
  await assertNotLocked(pool, body.date);
  const [dup] = await pool.execute('SELECT id FROM attendance_records WHERE employeeId = ? AND date = ?', [body.employeeId, body.date]);
  if (dup[0]) throw new RecordEditError(409, '這一天已經有考勤紀錄，請直接修改該筆');
  const [result] = await pool.execute(
    `INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status, note, workMinutesOverride, source, manualEdited, editedBy, editedAt, editReason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'system', TRUE, ?, NOW(), ?)`,
    [body.employeeId, body.date, v.shiftStart, v.shiftEnd, v.clockIn, v.clockOut, v.status, v.note, v.workMinutesOverride, actor, v.reason]
  );
  return result.insertId;
}

export async function updateRecord(pool, id, body, actor) {
  const original = await load(pool, id);
  const v = parseBody(body);
  await assertNotLocked(pool, day(original.date));
  // 第一次手動修改時保存原始值（之後再改不覆蓋，還原一律回到最初匯入的值）
  const snapshot = original.manualEdited ? original.originalSnapshot : snapshotOf(original);
  await pool.execute(
    `UPDATE attendance_records SET shiftStart = ?, shiftEnd = ?, clockIn = ?, clockOut = ?, status = ?, note = ?, workMinutesOverride = ?,
       manualEdited = TRUE, editedBy = ?, editedAt = NOW(), editReason = ?, originalSnapshot = ? WHERE id = ?`,
    [v.shiftStart, v.shiftEnd, v.clockIn, v.clockOut, v.status, v.note, v.workMinutesOverride, actor, v.reason, snapshot, id]
  );
}

// 還原成最初匯入的值；手動新增的紀錄（沒有原始值）改用刪除
export async function restoreRecord(pool, id) {
  const original = await load(pool, id);
  await assertNotLocked(pool, day(original.date));
  if (!original.manualEdited || !original.originalSnapshot) throw new RecordEditError(400, '這筆紀錄沒有可還原的原始值');
  const s = JSON.parse(original.originalSnapshot);
  await pool.execute(
    `UPDATE attendance_records SET shiftStart = ?, shiftEnd = ?, clockIn = ?, clockOut = ?, status = ?, note = ?, workMinutesOverride = NULL,
       manualEdited = FALSE, editedBy = NULL, editedAt = NULL, editReason = NULL, originalSnapshot = NULL WHERE id = ?`,
    [s.shiftStart, s.shiftEnd, s.clockIn, s.clockOut, s.status, s.note, id]
  );
}

// 只能刪除手動新增的紀錄（匯入或系統產生的請用修改或還原）
export async function deleteRecord(pool, id) {
  const original = await load(pool, id);
  await assertNotLocked(pool, day(original.date));
  if (!original.manualEdited || original.originalSnapshot) throw new RecordEditError(400, '只能刪除手動新增的紀錄；匯入的紀錄請用修改或還原');
  await pool.execute('DELETE FROM attendance_records WHERE id = ?', [id]);
}
