// 每月一次性加扣項、遲到時數（自動依打卡計算，可人工覆寫）。
// 每月固定的加扣項放在員工薪資紀錄的固定項目（有生效日），這裡只放「當月才有」的。
import { loadHourlyWorkMinutes, minutesToHours } from './workHours.js';
import { loadGrace, evaluateDay, exemptColumn } from './graceRules.js';

const isValidMonth = (month) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(month));

export class AdjustError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// 計薪區間內每位員工的遲到：上班打卡晚於班別開始時間且超過寬限分鐘，整段分鐘數都算
export async function loadAutoLateness(pool, period, employeeIds, _legacyGraceMinutes) {
  const result = new Map();
  if (employeeIds.length === 0) return result;
  const grace = await loadGrace(pool);
  const [rows] = await pool.query(
    `SELECT employeeId, date, status, shiftStart, shiftEnd, clockIn, clockOut, clockInLocation, clockOutLocation, ${exemptColumn('attendance_records')} FROM attendance_records
     WHERE employeeId IN (?) AND date BETWEEN ? AND ? AND status = 'normal' AND shiftStart IS NOT NULL AND clockIn IS NOT NULL
     ORDER BY date`,
    [employeeIds, period.start, period.end]
  );
  // 當天有已核准的請假（例如請上午半天、下午才到）不算遲到，避免把請假時段當成遲到
  const [leaves] = await pool.query(
    `SELECT employeeId, startDate, endDate FROM leave_applications WHERE employeeId IN (?) AND status = 'approved' AND startDate <= ? AND endDate >= ?`,
    [employeeIds, period.end, period.start]
  );
  const onLeave = (employeeId, date) => leaves.some((l) => l.employeeId === employeeId && String(l.startDate).slice(0, 10) <= date && String(l.endDate).slice(0, 10) >= date);
  for (const r of rows) {
    const date = String(r.date).slice(0, 10);
    if (onLeave(r.employeeId, date)) continue;
    const day = evaluateDay(r, grace);
    if (day.lateMinutes <= 0) continue;
    const entry = result.get(r.employeeId) ?? { minutes: 0, days: [] };
    entry.minutes += day.lateMinutes;
    // 只算超過寬限的部分；rule＝符合的地點規則（沒有就是預設寬限）
    entry.days.push({ date, minutes: day.lateMinutes, rawMinutes: day.lateRaw, grace: day.lateGrace, rule: day.lateRule?.keyword ?? null });
    result.set(r.employeeId, entry);
  }
  return result;
}

export async function loadLateOverrides(pool, month) {
  const [rows] = await pool.execute('SELECT employeeId, hours, note FROM payroll_late_overrides WHERE month = ?', [month]);
  return new Map(rows.map((r) => [r.employeeId, { hours: Number(r.hours), note: r.note }]));
}

export async function loadWorkHours(pool, month) {
  const [rows] = await pool.execute('SELECT employeeId, hours, note FROM payroll_work_hours WHERE month = ?', [month]);
  return new Map(rows.map((r) => [r.employeeId, { hours: Number(r.hours), note: r.note }]));
}

export async function loadAdjustments(pool, month) {
  const [rows] = await pool.execute('SELECT * FROM payroll_adjustments WHERE month = ? ORDER BY employeeId, id', [month]);
  const byEmployee = new Map();
  for (const r of rows) {
    const list = byEmployee.get(r.employeeId) ?? [];
    list.push({ id: r.id, kind: r.kind, name: r.name, amount: Number(r.amount), note: r.note });
    byEmployee.set(r.employeeId, list);
  }
  return byEmployee;
}

async function assertEditable(pool, month) {
  if (!isValidMonth(month)) throw new AdjustError(400, '月份格式不正確（需 YYYY-MM）');
  const [rows] = await pool.execute("SELECT status FROM payroll_snapshots WHERE month = ?", [month]);
  if (rows[0]?.status === 'locked') throw new AdjustError(409, `${month} 已鎖定，如需修改請先由管理者解除鎖定`);
  if (rows[0]?.status === 'pending_review') throw new AdjustError(409, `${month} 已送審、等待覆核，請先退回或取消送審再修改`);
}

function parseAdjustment(body) {
  const name = String(body.name ?? '').trim();
  const amount = Number(body.amount);
  if (!name || name.length > 100) throw new AdjustError(400, '請輸入項目名稱（100 字內）');
  if (!['add', 'deduct'].includes(body.kind)) throw new AdjustError(400, '請選擇加項或扣項');
  if (!Number.isInteger(amount) || amount <= 0) throw new AdjustError(400, '金額必須是大於 0 的整數');
  return { name, amount, kind: body.kind, note: body.note ? String(body.note).slice(0, 255) : null };
}

// 某月份的所有加扣項、遲到覆寫，以及（啟用時）自動計算的遲到時數，供編輯畫面使用
export async function listMonthInputs(pool, month, period, employeeIds, settings) {
  if (!isValidMonth(month)) throw new AdjustError(400, '月份格式不正確（需 YYYY-MM）');
  const [rows] = await pool.execute('SELECT * FROM payroll_adjustments WHERE month = ? ORDER BY employeeId, id', [month]);
  const overrides = await loadLateOverrides(pool, month);
  const auto = settings.lateEnabled ? await loadAutoLateness(pool, period, employeeIds, settings.lateGraceMinutes) : new Map();
  // 時薪人員：該月仍有效的薪資紀錄為時薪者，附上人工工時與打卡累計（供參考，不扣休息時間）
  const [first, last] = [`${month}-01`, new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10)];
  const [hourlyRows] = await pool.execute(
    `SELECT c.employeeId, c.hourlyRate, c.hourlyMode, c.hourlyBreakMinutes FROM employee_compensation c
     WHERE c.payType = 'hourly' AND c.effectiveDate = (SELECT MAX(c2.effectiveDate) FROM employee_compensation c2 WHERE c2.employeeId = c.employeeId AND c2.effectiveDate <= ?)`,
    [last]
  );
  const manualHours = await loadWorkHours(pool, month);
  const autoWork = await loadHourlyWorkMinutes(pool, new Map(hourlyRows.map((h) => [h.employeeId, { mode: h.hourlyMode === 'shift' ? 'shift' : 'flex', breakMinutes: Number(h.hourlyBreakMinutes) || 0 }])), first, last);
  const hourly = hourlyRows.map((h) => ({
    employeeId: h.employeeId, hourlyRate: Number(h.hourlyRate), mode: h.hourlyMode, autoHours: minutesToHours(autoWork.get(h.employeeId)?.minutes ?? 0),
    hours: manualHours.get(h.employeeId)?.hours ?? null, note: manualHours.get(h.employeeId)?.note ?? null,
  }));
  const [colRows] = await pool.execute('SELECT kind, name FROM payroll_adjustment_columns WHERE month = ? ORDER BY created_at, name', [month]);
  const seen = new Set(colRows.map((c) => `${c.kind}|${c.name}`));
  const columns = colRows.map((c) => ({ kind: c.kind, name: c.name }));
  for (const r of rows) if (!seen.has(`${r.kind}|${r.name}`)) { seen.add(`${r.kind}|${r.name}`); columns.push({ kind: r.kind, name: r.name }); }
  return {
    hourly, columns,
    adjustments: rows.map((r) => ({ id: r.id, month: r.month, employeeId: r.employeeId, kind: r.kind, name: r.name, amount: Number(r.amount), note: r.note })),
    lateOverrides: [...overrides].map(([employeeId, v]) => ({ employeeId, hours: v.hours, note: v.note })),
    lateAuto: Object.fromEntries([...auto].map(([id, v]) => [id, Math.round(v.minutes / 60 * 100) / 100])),
    lateEnabled: settings.lateEnabled,
  };
}

export async function createAdjustment(pool, month, employeeId, body, username) {
  await assertEditable(pool, month);
  const [emp] = await pool.execute('SELECT employeeId FROM employees WHERE employeeId = ?', [employeeId]);
  if (!emp[0]) throw new AdjustError(404, '找不到該員工');
  const v = parseAdjustment(body);
  const [result] = await pool.execute(
    'INSERT INTO payroll_adjustments (month, employeeId, kind, name, amount, note, createdBy) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [month, employeeId, v.kind, v.name, v.amount, v.note, username]
  );
  return result.insertId;
}

export async function updateAdjustment(pool, id, body) {
  const [rows] = await pool.execute('SELECT month FROM payroll_adjustments WHERE id = ?', [id]);
  if (!rows[0]) throw new AdjustError(404, '找不到該筆加扣項');
  await assertEditable(pool, rows[0].month);
  const v = parseAdjustment(body);
  await pool.execute('UPDATE payroll_adjustments SET kind = ?, name = ?, amount = ?, note = ? WHERE id = ?', [v.kind, v.name, v.amount, v.note, id]);
}

export async function deleteAdjustment(pool, id) {
  const [rows] = await pool.execute('SELECT month FROM payroll_adjustments WHERE id = ?', [id]);
  if (!rows[0]) throw new AdjustError(404, '找不到該筆加扣項');
  await assertEditable(pool, rows[0].month);
  await pool.execute('DELETE FROM payroll_adjustments WHERE id = ?', [id]);
}

// hours 為 null 代表清除覆寫、回到自動計算
export async function setLateOverride(pool, month, employeeId, hours, note, username) {
  await assertEditable(pool, month);
  const [emp] = await pool.execute('SELECT employeeId FROM employees WHERE employeeId = ?', [employeeId]);
  if (!emp[0]) throw new AdjustError(404, '找不到該員工');
  if (hours === null || hours === undefined || hours === '') {
    await pool.execute('DELETE FROM payroll_late_overrides WHERE month = ? AND employeeId = ?', [month, employeeId]);
    return;
  }
  const h = Number(hours);
  if (!Number.isFinite(h) || h < 0 || h > 300) throw new AdjustError(400, '遲到時數必須介於 0 到 300');
  await pool.execute(
    `INSERT INTO payroll_late_overrides (month, employeeId, hours, note, updatedBy) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE hours = VALUES(hours), note = VALUES(note), updatedBy = VALUES(updatedBy)`,
    [month, employeeId, Math.round(h * 100) / 100, note ? String(note).slice(0, 255) : null, username]
  );
}

// 時薪人員的當月工時（小時，最多三位小數）；hours 為 null 代表清除
export async function setWorkHours(pool, month, employeeId, hours, note, username) {
  await assertEditable(pool, month);
  const [emp] = await pool.execute('SELECT employeeId FROM employees WHERE employeeId = ?', [employeeId]);
  if (!emp[0]) throw new AdjustError(404, '找不到該員工');
  if (hours === null || hours === undefined || hours === '') {
    await pool.execute('DELETE FROM payroll_work_hours WHERE month = ? AND employeeId = ?', [month, employeeId]);
    return;
  }
  const h = Number(hours);
  if (!Number.isFinite(h) || h < 0 || h > 744) throw new AdjustError(400, '工時必須介於 0 到 744 小時');
  await pool.execute(
    `INSERT INTO payroll_work_hours (month, employeeId, hours, note, updatedBy) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE hours = VALUES(hours), note = VALUES(note), updatedBy = VALUES(updatedBy)`,
    [month, employeeId, Math.round(h * 1000) / 1000, note ? String(note).slice(0, 255) : null, username]
  );
}

// ---- 本月輸入表：欄位與儲存格 --------------------------------------------------------

const parseColumn = (kind, name) => {
  const n = String(name ?? '').trim();
  if (!n || n.length > 100) throw new AdjustError(400, '請輸入項目名稱（100 字內）');
  if (!['add', 'deduct'].includes(kind)) throw new AdjustError(400, '請選擇加項或扣項');
  return { kind, name: n };
};

export async function addColumn(pool, month, kind, name) {
  await assertEditable(pool, month);
  const c = parseColumn(kind, name);
  await pool.execute('INSERT IGNORE INTO payroll_adjustment_columns (month, kind, name) VALUES (?, ?, ?)', [month, c.kind, c.name]);
}

// 刪除欄位，同時刪除該欄所有人的金額
export async function removeColumn(pool, month, kind, name) {
  await assertEditable(pool, month);
  const c = parseColumn(kind, name);
  await pool.execute('DELETE FROM payroll_adjustment_columns WHERE month = ? AND kind = ? AND name = ?', [month, c.kind, c.name]);
  await pool.execute('DELETE FROM payroll_adjustments WHERE month = ? AND kind = ? AND name = ?', [month, c.kind, c.name]);
}

// 沿用上個月的欄位名稱（只複製欄位，不複製金額）
export async function copyColumns(pool, month) {
  await assertEditable(pool, month);
  const [y, m] = month.split('-').map(Number);
  const previous = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const [rows] = await pool.execute(
    `SELECT kind, name FROM payroll_adjustment_columns WHERE month = ?
     UNION SELECT kind, name FROM payroll_adjustments WHERE month = ?`, [previous, previous]);
  for (const r of rows) await pool.execute('INSERT IGNORE INTO payroll_adjustment_columns (month, kind, name) VALUES (?, ?, ?)', [month, r.kind, r.name]);
  return { previous, copied: rows.length };
}

// 一次寫入多個儲存格（點格子輸入或從 Excel 貼上）：金額留空或 0 代表清除；全部成功或全部不寫入
export async function setAdjustmentCells(pool, month, cells, username) {
  await assertEditable(pool, month);
  if (!Array.isArray(cells) || cells.length === 0 || cells.length > 2000) throw new AdjustError(400, '儲存格資料格式不正確');
  const parsed = cells.map((cell) => {
    const col = parseColumn(cell.kind, cell.name);
    const raw = cell.amount;
    const empty = raw === null || raw === undefined || raw === '';
    const amount = empty ? 0 : Number(raw);
    if (!Number.isInteger(amount) || amount < 0) throw new AdjustError(400, '金額必須是 0 以上的整數');
    return { employeeId: String(cell.employeeId ?? ''), ...col, amount };
  });
  const ids = [...new Set(parsed.map((c) => c.employeeId))];
  const [known] = await pool.query('SELECT employeeId FROM employees WHERE employeeId IN (?)', [ids]);
  if (known.length !== ids.length) throw new AdjustError(404, '找不到該員工');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    for (const c of parsed) {
      await connection.execute('DELETE FROM payroll_adjustments WHERE month = ? AND employeeId = ? AND kind = ? AND name = ?', [month, c.employeeId, c.kind, c.name]);
      if (c.amount > 0) {
        await connection.execute('INSERT INTO payroll_adjustments (month, employeeId, kind, name, amount, createdBy) VALUES (?, ?, ?, ?, ?, ?)', [month, c.employeeId, c.kind, c.name, c.amount, username]);
      }
      await connection.execute('INSERT IGNORE INTO payroll_adjustment_columns (month, kind, name) VALUES (?, ?, ?)', [month, c.kind, c.name]);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
