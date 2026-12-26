// 補齊「整天沒打卡」的上班日：匯入（Excel、門禁）來源的員工，整天沒來的日子匯入檔裡沒有那一天，考勤紀錄就不會有那筆；
// 這裡替它補一筆「缺卡（未打卡）」，讓考勤紀錄、考勤核對、缺卡統計都看得到。系統打卡來源的每日缺卡偵測（punchExceptions.js）已經會補，
// 這裡的人工補齊也涵蓋系統打卡來源（可補更久以前的區間）。
// 「該上班」的判斷和缺卡偵測一致：有班表看排班（排休不算）；沒有班表的固定制是週一到週五且不是放假日；排班制沒排班不判斷。
// 不補的情況：時薪人員（兼職沒有固定上班日）、已核准的請假或公出涵蓋、不在職期間、薪資已鎖定、考勤已確認（或核對完成）的期間、
// 已經有任何一筆考勤紀錄。匯入來源只補到「資料截止日」（該來源最後一天有打卡資料的日期）之前，否則還沒匯入的日子會被誤判成沒來。
import { getAttendanceSettings, taipeiNow } from './punch.js';
import { getScheduleMap } from './schedule.js';
import { lockedChecker } from './importCommon.js';
import { keyOfDate } from './attendanceConfirm.js';

export class FillError extends Error { constructor(status, message) { super(message); this.status = status; } }

export const FILL_NOTE = '未打卡（系統補）';
const MAX_DAYS = 366;
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const isoWeekday = (ymd) => { const d = new Date(`${ymd}T00:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; };
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

// sources：要處理的考勤來源；自動排程只處理 import、door（system 由缺卡偵測負責）
export async function fillNoPunchDays(pool, { from, to, dryRun = false, sources = ['import', 'door', 'system'] } = {}) {
  if (!isDate(from) || !isDate(to) || from > to) throw new FillError(400, '請選擇正確的日期區間');
  if ((Date.parse(to) - Date.parse(from)) / 86400000 + 1 > MAX_DAYS) throw new FillError(400, '一次最多補 366 天');
  const now = taipeiNow();
  const lastSystemDay = Number(now.time.slice(0, 2)) < 10 ? addDays(now.date, -2) : addDays(now.date, -1);   // 昨天要等早上 10 點後才算，避免跨夜班被誤判

  // 各來源的資料截止日
  const cutoff = { system: lastSystemDay };
  for (const source of ['import', 'door']) {
    const [[row]] = await pool.query(
      `SELECT MAX(a.date) AS d FROM attendance_records a JOIN employees e ON e.employeeId = a.employeeId
       WHERE e.attendanceSource = ? AND (a.clockIn IS NOT NULL OR a.clockOut IS NOT NULL)`, [source]);
    cutoff[source] = row?.d ? String(row.d).slice(0, 10) : null;
  }

  const [employees] = await pool.query(
    `SELECT employeeId, name, department, joinDate, terminationDate, scheduleMode, attendanceSource, attendanceSourceSince FROM employees
     WHERE attendanceSource IN (?) AND (active = TRUE OR terminationDate IS NOT NULL)`, [sources]);
  const result = { created: 0, employees: [], skipped: { locked: 0, confirmed: 0 }, cutoff, dryRun };
  if (employees.length === 0) return result;
  const ids = employees.map((e) => e.employeeId);

  const settings = await getAttendanceSettings(pool);
  const schedules = await getScheduleMap(pool, ids, from, to);
  const [holidayRows] = await pool.query('SELECT date FROM holidays WHERE isHoliday = TRUE AND date BETWEEN ? AND ?', [from, to]);
  const holidays = new Set(holidayRows.map((h) => String(h.date).slice(0, 10)));
  const [leaves] = await pool.query("SELECT employeeId, startDate, endDate FROM leave_applications WHERE status = 'approved' AND employeeId IN (?) AND startDate <= ? AND endDate >= ?", [ids, to, from]);
  const [outings] = await pool.query("SELECT employeeId, startDate, endDate FROM outing_applications WHERE status = 'approved' AND employeeId IN (?) AND startDate <= ? AND endDate >= ?", [ids, to, from]);
  const covered = (rows, id, date) => rows.some((r) => r.employeeId === id && String(r.startDate).slice(0, 10) <= date && String(r.endDate).slice(0, 10) >= date);
  const [existing] = await pool.query('SELECT employeeId, date FROM attendance_records WHERE employeeId IN (?) AND date BETWEEN ? AND ?', [ids, from, to]);
  const has = new Set(existing.map((r) => `${r.employeeId}|${String(r.date).slice(0, 10)}`));
  const [comps] = await pool.query('SELECT employeeId, effectiveDate, payType FROM employee_compensation WHERE employeeId IN (?) ORDER BY effectiveDate', [ids]);
  const hourlyOn = (id, date) => { let type = null; for (const c of comps) if (c.employeeId === id && String(c.effectiveDate).slice(0, 10) <= date) type = c.payType; return type === 'hourly'; };
  const [confirms] = await pool.query("SELECT employeeId, month FROM attendance_confirmations WHERE employeeId IN (?) AND status <> 'open'", [ids]);
  const confirmed = new Set(confirms.map((c) => `${c.employeeId}|${c.month}`));
  const isLocked = await lockedChecker(pool);
  const keyCache = new Map();
  const keyOf = async (date) => { if (!keyCache.has(date)) keyCache.set(date, await keyOfDate(pool, date)); return keyCache.get(date); };

  for (const e of employees) {
    const limit = cutoff[e.attendanceSource];
    if (!limit) continue;
    const since = e.attendanceSource === 'system' && e.attendanceSourceSince ? String(e.attendanceSourceSince).slice(0, 10) : null;
    const join = e.joinDate ? String(e.joinDate).slice(0, 10) : null;
    const term = e.terminationDate ? String(e.terminationDate).slice(0, 10) : null;
    const dates = [];
    for (let date = from; date <= to && date <= limit; date = addDays(date, 1)) {
      if ((join && join > date) || (term && term < date) || (since && date < since)) continue;
      if (has.has(`${e.employeeId}|${date}`)) continue;
      const sched = schedules.get(e.employeeId)?.get(date);
      let expected;
      if (sched) expected = sched.kind === 'shift';
      else if ((e.scheduleMode ?? 'fixed') === 'rotating') continue;
      else expected = isoWeekday(date) <= 5 && !holidays.has(date);
      if (!expected || hourlyOn(e.employeeId, date)) continue;
      if (covered(leaves, e.employeeId, date) || covered(outings, e.employeeId, date)) continue;
      if (isLocked(date)) { result.skipped.locked += 1; continue; }
      if (confirmed.has(`${e.employeeId}|${await keyOf(date)}`)) { result.skipped.confirmed += 1; continue; }
      dates.push(date);
      if (!dryRun) {
        await pool.execute(
          `INSERT IGNORE INTO attendance_records (employeeId, date, shiftStart, shiftEnd, status, note, source) VALUES (?, ?, ?, ?, 'missing', ?, 'system')`,
          [e.employeeId, date, sched?.startTime ? `${sched.startTime}:00` : `${settings.defaultShiftStart}:00`, sched?.endTime ? `${sched.endTime}:00` : `${settings.defaultShiftEnd}:00`, FILL_NOTE]);
      }
    }
    if (dates.length > 0) { result.created += dates.length; result.employees.push({ employeeId: e.employeeId, name: e.name, department: e.department, dates }); }
  }
  return result;
}

export async function getAutoFill(pool) {
  const [[row]] = await pool.query('SELECT noPunchAutoFill FROM late_grace_settings WHERE id = 1');
  return !!row?.noPunchAutoFill;
}

// 自動排程：開關打開才補，回傳執行結果給工作追蹤
export async function autoFillNoPunchDays(pool, { from, to }) {
  if (!(await getAutoFill(pool))) return { skipped: 'off' };
  return fillNoPunchDays(pool, { from, to, sources: ['import', 'door'] });
}

export function registerNoPunchFillRoutes(api, { pool, requireRole }) {
  api.get('/attendance/fill-no-punch-settings', requireRole('admin', 'hr'), async (req, res) => {
    try { res.json({ autoFill: await getAutoFill(pool) }); } catch (error) { res.status(500).json({ error: '讀取自動補設定失敗', detail: error.message }); }
  });
  api.put('/attendance/fill-no-punch-settings', requireRole('admin', 'hr'), async (req, res) => {
    try {
      await pool.execute('INSERT INTO late_grace_settings (id, noPunchAutoFill) VALUES (1, ?) ON DUPLICATE KEY UPDATE noPunchAutoFill = VALUES(noPunchAutoFill)', [req.body?.autoFill === true]);
      res.json({ message: '自動補設定已儲存' });
    } catch (error) { res.status(500).json({ error: '儲存自動補設定失敗', detail: error.message }); }
  });
  api.post('/attendance/fill-no-punch', requireRole('admin', 'hr'), async (req, res) => {
    try {
      const out = await fillNoPunchDays(pool, { from: req.body?.from, to: req.body?.to, dryRun: req.body?.dryRun === true });
      res.json(out);
    } catch (error) {
      if (error instanceof FillError) return res.status(error.status).json({ error: error.message });
      console.error('補齊未打卡失敗:', error);
      res.status(500).json({ error: '補齊未打卡失敗', detail: error.message });
    }
  });
}
