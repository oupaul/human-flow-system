// 每月考勤確認：員工在系統上逐筆說明異常（遲到、早退、缺卡）並確認整個月，再由人資核對。
// 核對時可選「接受並免計」（該日遲到、早退不計入薪資與統計）、「接受但仍計」或「退回」。
// 確認的單位（期間）由設定決定：日曆月（預設），或計薪區間（例如 11/26～12/25，截止日取自「計薪規則」）；要等該期間結束後才能確認。
// 「月份」代號 YYYY-MM 在日曆月基準就是那個月，在計薪區間基準就是「薪資月份」。已鎖定的薪資月份不能再改說明或核對結果。
import { loadGrace, evaluateDay, exemptColumn, attachLeave, dayHoursMinutes } from './graceRules.js';
import { sendPersonal, sendNotification } from './notifications.js';
import { getOption, appliesTo } from './explanationOptions.js';

export class ConfirmError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const CATEGORIES = ['forgot', 'outing', 'traffic', 'system', 'other'];
const day = (v) => String(v).slice(0, 10);
const todayStr = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m ?? ''));
const checkMonth = (m) => { if (!isMonth(m)) throw new ConfirmError(400, '月份格式必須是 YYYY-MM'); };
// 月份可以清掉：只填起日與迄日時（月份空白或 auto），期間以起日所屬的期間為準；月份與起迄日都沒有就沒有東西可以看
// 期間內的總工時與平均每日工時（只算上下班兩筆打卡都有的日子，單位分鐘）
const hoursSummary = (days) => {
  const worked = days.map((d) => d.totalMinutes).filter((m) => typeof m === 'number');
  const total = worked.reduce((sum, m) => sum + m, 0);
  return { totalMinutes: total, avgMinutes: worked.length > 0 ? Math.round(total / worked.length) : null };
};

async function resolveMonth(pool, month, override) {
  if (month === undefined || month === null || month === '' || month === 'auto') {
    if (!override) throw new ConfirmError(400, '請選擇月份，或填寫起日與迄日');
    return keyOfDate(pool, override.from);
  }
  checkMonth(month);
  return month;
}

export function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}
const addDays = (dateStr, n) => new Date(Date.parse(`${dateStr}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const prevMonthOf = (month) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };
const nextMonthOf = (month) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7); };

export async function getConfirmSettings(pool) {
  const [[row]] = await pool.query('SELECT deadlineDays, basis, payPeriodFrom, correctionEnabled, correctionDisabledNote FROM attendance_confirm_settings WHERE id = 1');
  return {
    deadlineDays: Number(row?.deadlineDays ?? 3), basis: row?.basis === 'payPeriod' ? 'payPeriod' : 'calendar', payPeriodFrom: row?.payPeriodFrom ?? null,
    correctionEnabled: row ? !!row.correctionEnabled : true, correctionDisabledNote: row?.correctionDisabledNote ?? '',
  };
}
const getCutoffDay = async (pool) => {
  const [[row]] = await pool.query('SELECT cutoffDay FROM payroll_settings WHERE id = 1');
  return Number(row?.cutoffDay ?? 25);
};

// 計薪區間：薪資月份 M 的區間是「上月 (cutoff+1) 日 ～ 本月 cutoff 日」（與薪資計算一致）
function payPeriodOf(month, cutoffDay) {
  const [y, m] = month.split('-').map(Number);
  const end = new Date(Date.UTC(y, m - 1, cutoffDay));
  const start = new Date(Date.UTC(y, m - 2, cutoffDay) + 86400000);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}
// 期間代號 → 實際日期範圍（純函式，測試用）。第一期（payPeriodFrom 那個月）的起日是上一個日曆月的隔天，避免和日曆月已確認的日子重複
export function rangeFor(month, settings, cutoffDay = 25) {
  const cal = monthRange(month);
  if (settings.basis !== 'payPeriod' || !settings.payPeriodFrom || month < settings.payPeriodFrom) return { ...cal, kind: 'calendar' };
  const p = payPeriodOf(month, cutoffDay);
  const from = month === settings.payPeriodFrom ? addDays(monthRange(prevMonthOf(month)).to, 1) : p.from;
  return { from, to: p.to, kind: 'payPeriod' };
}
export async function confirmRange(pool, month, settings = null) {
  const s = settings ?? await getConfirmSettings(pool);
  return rangeFor(month, s, s.basis === 'payPeriod' ? await getCutoffDay(pool) : 25);
}
// 某一天屬於哪個期間代號（確認、說明、核對都以期間為單位）
export function keyOfDateFor(date, settings, cutoffDay = 25) {
  const m = String(date).slice(0, 7);
  for (const k of [m, nextMonthOf(m), prevMonthOf(m)]) { const r = rangeFor(k, settings, cutoffDay); if (date >= r.from && date <= r.to) return k; }
  return m;
}
export async function keyOfDate(pool, date) {
  const s = await getConfirmSettings(pool);
  return keyOfDateFor(date, s, s.basis === 'payPeriod' ? await getCutoffDay(pool) : 25);
}
// 和某段日期有交集的所有期間代號（月結檢查用：薪資區間涵蓋哪些確認期間）
export function keysOverlappingFor(from, to, settings, cutoffDay = 25) {
  const keys = [];
  for (let k = prevMonthOf(from.slice(0, 7)); k <= nextMonthOf(to.slice(0, 7)); k = nextMonthOf(k)) {
    const r = rangeFor(k, settings, cutoffDay);
    if (r.from <= to && r.to >= from) keys.push(k);
  }
  return keys;
}
export async function keysOverlapping(pool, from, to) {
  const s = await getConfirmSettings(pool);
  return keysOverlappingFor(from, to, s, s.basis === 'payPeriod' ? await getCutoffDay(pool) : 25);
}
// 已經結束（今天之前）的最近一個期間：畫面預設選它，提醒排程也以它為準
export function latestEndedKeyFor(today, settings, cutoffDay = 25) {
  const m = today.slice(0, 7);
  for (const k of [nextMonthOf(m), m, prevMonthOf(m), prevMonthOf(prevMonthOf(m))]) if (rangeFor(k, settings, cutoffDay).to < today) return k;
  return prevMonthOf(prevMonthOf(m));
}
export async function latestEndedKey(pool) {
  const s = await getConfirmSettings(pool);
  return latestEndedKeyFor(todayStr(), s, s.basis === 'payPeriod' ? await getCutoffDay(pool) : 25);
}

// 快速選取用：包含今天的那一期（本期）與再前一期（上一期），不管確認基準是什麼，都是依計薪規則的截止日算出的薪資區間
export function currentPeriodsFor(today, cutoffDay = 25) {
  const m = today.slice(0, 7);
  const key = Number(today.slice(8, 10)) <= cutoffDay ? m : nextMonthOf(m);
  const prevKey = prevMonthOf(key);
  return { current: { key, ...payPeriodOf(key, cutoffDay) }, previous: { key: prevKey, ...payPeriodOf(prevKey, cutoffDay) } };
}

export async function saveConfirmSettings(pool, body) {
  const deadlineDays = Number(body.deadlineDays);
  if (!Number.isInteger(deadlineDays) || deadlineDays < 0 || deadlineDays > 30) throw new ConfirmError(400, '確認期限必須是 0 到 30 天的整數');
  const current = await getConfirmSettings(pool);
  const basis = body.basis === undefined ? current.basis : body.basis;
  if (!['calendar', 'payPeriod'].includes(basis)) throw new ConfirmError(400, '確認基準必須是日曆月或計薪區間');
  let payPeriodFrom = body.payPeriodFrom === undefined ? current.payPeriodFrom : (body.payPeriodFrom || null);
  if (basis === 'payPeriod') {
    if (!isMonth(payPeriodFrom)) throw new ConfirmError(400, '請指定從哪個薪資月份開始使用計薪區間（YYYY-MM）');
  } else payPeriodFrom = null;
  const changed = basis !== current.basis || payPeriodFrom !== current.payPeriodFrom;
  if (changed) {
    // 只能從「之後的月份」開始，已經有確認紀錄的月份不能被重新解讀成別的區間
    if (basis === 'payPeriod' && payPeriodFrom <= todayStr().slice(0, 7)) throw new ConfirmError(400, '開始月份必須是未來的月份（已經開始或結束的月份不能改變確認基準）');
    const earliest = [current.basis === 'payPeriod' ? current.payPeriodFrom : null, basis === 'payPeriod' ? payPeriodFrom : null].filter(Boolean).sort()[0] ?? '9999-12';
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM attendance_confirmations WHERE month >= ?', [earliest]);
    if (Number(n) > 0) throw new ConfirmError(409, `${earliest} 之後已經有 ${n} 筆確認紀錄，不能變更確認基準`);
  }
  const correctionEnabled = body.correctionEnabled === undefined ? current.correctionEnabled : !!body.correctionEnabled;
  const note = body.correctionDisabledNote === undefined ? current.correctionDisabledNote : String(body.correctionDisabledNote ?? '').trim().slice(0, 200);
  await pool.execute('INSERT INTO attendance_confirm_settings (id, deadlineDays, basis, payPeriodFrom, correctionEnabled, correctionDisabledNote) VALUES (1, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE deadlineDays = VALUES(deadlineDays), basis = VALUES(basis), payPeriodFrom = VALUES(payPeriodFrom), correctionEnabled = VALUES(correctionEnabled), correctionDisabledNote = VALUES(correctionDisabledNote)', [deadlineDays, basis, payPeriodFrom, correctionEnabled, note || null]);
}
const deadlineOf = async (pool, month) => addDays((await confirmRange(pool, month)).to, (await getConfirmSettings(pool)).deadlineDays);

// 這一天落在已鎖定（或待覆核）的薪資月份，說明與核對結果都不能再動
export async function assertNotLocked(pool, date) {
  const [rows] = await pool.execute(
    `SELECT month FROM payroll_snapshots WHERE status IN ('locked', 'pending_review') AND ((periodStart <= ? AND periodEnd >= ?) OR month = ?) LIMIT 1`,
    [date, date, date.slice(0, 7)]);
  if (rows[0]) throw new ConfirmError(409, `${rows[0].month} 的薪資已鎖定，不能再修改這一天的說明或核對結果`);
}

const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };

// 請假與打卡不一致：整天請假卻有打卡；請了 1 小時以上的部分時數假，上下班打卡卻涵蓋整個班別（可能是請假填錯，或當天其實有上班）。只提示，不自動判定哪邊才對
function leaveMismatch(r) {
  if (!r.leave) return null;
  if (r.leave.full) return r.clockIn || r.clockOut ? 'fullDayPunched' : null;
  // 有請假時段：請假在班別開頭，上班卻在請假結束前打卡；請假在班別結尾，下班卻在請假開始後才打卡（容許 15 分鐘）。中間時段請假不要求打卡，無法判斷
  if (r.leave.windows?.length > 0 && r.shiftStart && r.shiftEnd) {
    const ss = toMin(r.shiftStart);
    const se = toMin(r.shiftEnd);
    for (const w of r.leave.windows) {
      const ws = toMin(w.start);
      const we = toMin(w.end);
      if (ws <= ss && r.clockIn && toMin(r.clockIn) < we - 15) return 'presentDuringLeave';
      if (we >= se && r.clockOut && toMin(r.clockOut) > ws + 15) return 'presentDuringLeave';
    }
    if (!(r.leave.offsetMinutes > 0)) return null;
  }
  if ((r.leave.offsetMinutes ?? r.leave.minutes) >= 60 && r.shiftStart && r.shiftEnd && r.clockIn && r.clockOut && toMin(r.clockIn) <= toMin(r.shiftStart) && toMin(r.clockOut) >= toMin(r.shiftEnd)) return 'wholeShiftPresent';
  return null;
}

// 一次載入某月（指定員工或全部有紀錄的在職員工）的逐日資料、異常判定、說明與確認狀態
async function loadMonth(pool, month, employeeIds = null, override = null) {
  const { from, to } = override ?? await confirmRange(pool, month);
  const params = [from, to];
  let filter = '';
  if (employeeIds) { filter = ' AND a.employeeId IN (?)'; params.push(employeeIds); }
  const [records] = await pool.query(
    `SELECT a.*, ${exemptColumn('a')}, e.name AS employeeName, e.department FROM attendance_records a JOIN employees e ON e.employeeId = a.employeeId
     WHERE a.date BETWEEN ? AND ? AND e.active = TRUE AND e.attendanceSource <> 'none'${filter} ORDER BY a.employeeId, a.date`, params);
  const ids = [...new Set(records.map((r) => r.employeeId))];
  const byEmployee = new Map(ids.map((id) => [id, []]));
  if (ids.length === 0) return { people: [], confirmations: new Map() };
  const [explanations] = await pool.query('SELECT * FROM attendance_explanations WHERE employeeId IN (?) AND date BETWEEN ? AND ?', [ids, from, to]);
  const explainedBy = new Map(explanations.map((x) => [`${x.employeeId}|${day(x.date)}`, x]));
  const [corrections] = await pool.query('SELECT * FROM attendance_corrections WHERE employeeId IN (?) AND date BETWEEN ? AND ? ORDER BY id', [ids, from, to]);
  const correctionBy = new Map(corrections.map((c) => [`${c.employeeId}|${day(c.date)}`, c])); // 同一天取最新一筆
  const [confirms] = await pool.query('SELECT * FROM attendance_confirmations WHERE employeeId IN (?) AND month = ?', [ids, month]);
  const confirmations = new Map(confirms.map((c) => [c.employeeId, c]));
  const grace = await loadGrace(pool);
  await attachLeave(pool, records);
  const meta = new Map();
  for (const r of records) {
    meta.set(r.employeeId, { employeeId: r.employeeId, employeeName: r.employeeName, department: r.department });
    const g = evaluateDay({ ...r, exempt: false }, grace);
    const kinds = [];
    if (r.status === 'missing' && !r.leave?.full) kinds.push('missing'); // 整天請假就不用打卡
    if (g.lateMinutes > 0) kinds.push('late');
    if (g.needLeave && grace.mustLeave.mode === 'abnormal') kinds.push('needLeave');
    if (g.earlyMinutes > 0) kinds.push('early');
    const x = explainedBy.get(`${r.employeeId}|${day(r.date)}`);
    const c = correctionBy.get(`${r.employeeId}|${day(r.date)}`);
    byEmployee.get(r.employeeId).push({
      date: day(r.date), status: r.status, shiftStart: r.shiftStart, shiftEnd: r.shiftEnd, clockIn: r.clockIn, clockOut: r.clockOut,
      clockInLocation: r.clockInLocation ?? null, clockOutLocation: r.clockOutLocation ?? null,
      lateMinutes: g.lateMinutes, earlyMinutes: g.earlyMinutes, flex: !!g.flex, workedMinutes: g.workedMinutes ?? null, totalMinutes: dayHoursMinutes(r), needLeave: !!g.needLeave, kinds,
      leave: r.leave ?? null, mismatch: leaveMismatch(r),
      correction: c ? { id: c.id, clockIn: c.clockIn, clockOut: c.clockOut, reason: c.reason, status: c.status, reviewNote: c.reviewNote, reviewedAt: c.reviewedAt } : null,
      explanation: x ? { category: x.category, reason: x.reason, status: x.status, decision: x.decision, reviewNote: x.reviewNote, submittedAt: x.submittedAt, reviewedBy: x.reviewedBy, reviewedAt: x.reviewedAt } : null,
    });
  }
  const people = ids.map((id) => {
    const days = byEmployee.get(id);
    const abnormal = days.filter((d) => d.kinds.length > 0);
    const has = (d, s) => d.explanation?.status === s;
    return {
      ...meta.get(id), days, abnormalDays: abnormal.length, ...hoursSummary(days),
      unexplained: abnormal.filter((d) => !d.explanation || has(d, 'returned')).length,
      pendingReview: abnormal.filter((d) => has(d, 'pending')).length,
      pendingCorrections: days.filter((d) => d.correction?.status === 'pending').length,
      mismatchDays: days.filter((d) => d.mismatch).length,
      accepted: abnormal.filter((d) => has(d, 'accepted')).length,
      status: confirmations.get(id)?.status ?? 'open',
      confirmedAt: confirmations.get(id)?.confirmedAt ?? null, verifiedBy: confirmations.get(id)?.verifiedBy ?? null, verifiedAt: confirmations.get(id)?.verifiedAt ?? null,
      forced: !!confirmations.get(id)?.byHr, forceNote: confirmations.get(id)?.note ?? null,
    };
  });
  return { people, confirmations };
}

export const personDetail = async (pool, employeeId, month, override = null) => {
  const { people } = await loadMonth(pool, month, [employeeId], override);
  const person = people[0];
  const range = override ?? await confirmRange(pool, month);
  const deadline = await deadlineOf(pool, month);
  const period = override ? await confirmRange(pool, month) : range;
  const base = { month, deadline, from: range.from, to: range.to, custom: !!override, periodFrom: period.from, periodTo: period.to };
  if (!person) {
    const [[emp]] = await pool.query('SELECT employeeId, name AS employeeName, department FROM employees WHERE employeeId = ?', [employeeId]);
    return { ...base, ...(emp ?? { employeeId }), days: [], abnormalDays: 0, unexplained: 0, pendingReview: 0, pendingCorrections: 0, mismatchDays: 0, accepted: 0, status: 'open', confirmedAt: null, verifiedBy: null, verifiedAt: null, forced: false, forceNote: null, overdue: false };
  }
  return { ...base, ...person, overdue: todayStr() > deadline && person.status !== 'verified' };
};

// 自訂查看區間（只供查看與逐日說明／核對；確認與核對完成仍以期間為單位）：起迄日都要填，最多 93 天
export function parseOverride(from, to) {
  const f = String(from ?? '').trim(); const t = String(to ?? '').trim();
  if (!f && !t) return null;
  if (!f || !t) throw new ConfirmError(400, '請同時填寫起日與迄日');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new ConfirmError(400, '日期格式必須是 YYYY-MM-DD');
  if (f > t) throw new ConfirmError(400, '起日不能晚於迄日');
  if ((Date.parse(t) - Date.parse(f)) / 86400000 > 92) throw new ConfirmError(400, '區間最多 93 天');
  return { from: f, to: t, kind: 'custom' };
}

// ---- 員工（自己的資料）----
export const myMonth = async (pool, user, month, override = null) => personDetail(pool, requireEmployee(user), await resolveMonth(pool, month, override), override);
const requireEmployee = (user) => {
  if (!user.employeeId) throw new ConfirmError(403, '這個帳號沒有對應的員工資料');
  return user.employeeId;
};

export async function saveExplanation(pool, user, body) {
  const employeeId = requireEmployee(user);
  const date = String(body.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ConfirmError(400, '日期格式必須是 YYYY-MM-DD');
  // 選項由人資在「考勤核對」自訂：必須是啟用中的；該選項要求填寫說明時一定要填；沒要求時說明是選填備註
  const option = await getOption(pool, body.category);
  if (!option || !option.active) throw new ConfirmError(400, '請選擇原因類別');
  const reason = String(body.reason ?? '').trim();
  if (option.requireReason && !reason) throw new ConfirmError(400, '請填寫說明');
  const detail = await personDetail(pool, employeeId, await keyOfDate(pool, date));
  if (detail.status !== 'open') throw new ConfirmError(409, '這個期間的考勤已經確認，要修改請先取消確認');
  const day0 = detail.days.find((d) => d.date === date);
  if (!day0 || day0.kinds.length === 0) throw new ConfirmError(400, '這一天沒有需要說明的異常');
  if (!appliesTo(option, day0.kinds)) throw new ConfirmError(400, '這個選項不適用於這一天的異常');
  await assertNotLocked(pool, date);
  await pool.execute(
    `INSERT INTO attendance_explanations (employeeId, date, category, reason, status) VALUES (?, ?, ?, ?, 'pending')
     ON DUPLICATE KEY UPDATE category = VALUES(category), reason = VALUES(reason), status = 'pending', decision = NULL, reviewNote = NULL,
       submittedAt = NOW(), reviewedBy = NULL, reviewedAt = NULL`,
    [employeeId, date, option.code, reason.slice(0, 255)]);
}

export async function confirmMonth(pool, user, month) {
  checkMonth(month);
  const employeeId = requireEmployee(user);
  const range = await confirmRange(pool, month);
  if (range.to >= todayStr()) throw new ConfirmError(409, `要等這個期間（${range.from} ～ ${range.to}）結束後才能確認考勤`);
  const detail = await personDetail(pool, employeeId, month);
  if (detail.status !== 'open') throw new ConfirmError(409, '這個期間的考勤已經確認過了');
  if (detail.days.length === 0) throw new ConfirmError(400, '這個期間沒有考勤紀錄');
  const missing = detail.days.filter((d) => d.kinds.length > 0 && (!d.explanation || d.explanation.status === 'returned')).map((d) => d.date);
  if (missing.length > 0) throw new ConfirmError(400, `還有異常沒有說明（或被退回需要重填）：${missing.join('、')}`);
  await pool.execute("INSERT INTO attendance_confirmations (employeeId, month, status) VALUES (?, ?, 'confirmed')", [employeeId, month]);
}

export async function unconfirmMonth(pool, user, month) {
  checkMonth(month);
  const employeeId = requireEmployee(user);
  const [[row]] = await pool.query('SELECT status FROM attendance_confirmations WHERE employeeId = ? AND month = ?', [employeeId, month]);
  if (!row) throw new ConfirmError(409, '這個期間還沒有確認');
  if (row.status === 'verified') throw new ConfirmError(409, '人資已經核對完成，不能取消確認');
  await pool.execute('DELETE FROM attendance_confirmations WHERE employeeId = ? AND month = ?', [employeeId, month]);
}

// ---- 人資／管理員 ----
export async function listMonth(pool, monthInput, override = null) {
  const month = await resolveMonth(pool, monthInput, override);
  const { people } = await loadMonth(pool, month, null, override);
  const range = override ?? await confirmRange(pool, month);
  const deadline = await deadlineOf(pool, month);
  const settings = await getConfirmSettings(pool);
  return {
    month, deadline, from: range.from, to: range.to, custom: !!override, kind: range.kind, ...(override ? { periodFrom: (await confirmRange(pool, month)).from, periodTo: (await confirmRange(pool, month)).to } : { periodFrom: range.from, periodTo: range.to }), ...settings,
    rows: people.map(({ days, ...p }) => ({ ...p, overdue: todayStr() > deadline && p.status !== 'verified' })).sort((a, b) => String(a.department ?? '').localeCompare(String(b.department ?? '')) || a.employeeId.localeCompare(b.employeeId)),
  };
}
export const employeeMonth = async (pool, employeeId, month, override = null) => personDetail(pool, employeeId, await resolveMonth(pool, month, override), override);

const emailOf = async (pool, employeeId) => (await pool.query('SELECT email FROM employees WHERE employeeId = ?', [employeeId]))[0][0]?.email;

export async function reviewExplanation(pool, actor, employeeId, date, body, { notify = true } = {}) {
  const decision = String(body.decision ?? '');
  if (!['exempt', 'counted', 'returned'].includes(decision)) throw new ConfirmError(400, '請選擇核對結果');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new ConfirmError(400, '日期格式必須是 YYYY-MM-DD');
  const note = String(body.note ?? '').trim().slice(0, 255);
  if (decision === 'returned' && !note) throw new ConfirmError(400, '退回請填寫原因');
  const [[x]] = await pool.execute('SELECT * FROM attendance_explanations WHERE employeeId = ? AND date = ?', [employeeId, date]);
  await assertNotLocked(pool, date);
  if (!x) {
    // 員工沒寫說明：人資可以直接判定免計或仍計（留下「人資直接判定」的紀錄）；沒有說明就沒有東西可以退回
    if (decision === 'returned') throw new ConfirmError(404, '這一天員工還沒寫說明，沒有東西可以退回；可以直接判定免計或仍計');
    const detail = await personDetail(pool, employeeId, await keyOfDate(pool, date));
    if (!detail.days.some((d) => d.date === date && d.kinds.length > 0)) throw new ConfirmError(400, '這一天沒有需要說明的異常');
    await pool.execute(
      "INSERT INTO attendance_explanations (employeeId, date, category, reason, status, decision, reviewNote, reviewedBy, reviewedAt) VALUES (?, ?, 'hr', '人資直接判定', 'accepted', ?, ?, ?, NOW())",
      [employeeId, date, decision, note || null, actor.username]);
    return;
  }
  if (decision === 'returned') {
    await pool.execute("UPDATE attendance_explanations SET status = 'returned', decision = NULL, reviewNote = ?, reviewedBy = ?, reviewedAt = NOW() WHERE id = ?", [note, actor.username, x.id]);
    await pool.execute('DELETE FROM attendance_confirmations WHERE employeeId = ? AND month = ?', [employeeId, await keyOfDate(pool, date)]); // 退回就要重填、重新確認
    if (notify) await sendPersonal(pool, [await emailOf(pool, employeeId)], `考勤說明被退回：${date}`, `${date} 的考勤說明被退回，原因：${note}。請到系統「我的考勤」修改後重新確認。`);
  } else {
    await pool.execute("UPDATE attendance_explanations SET status = 'accepted', decision = ?, reviewNote = ?, reviewedBy = ?, reviewedAt = NOW() WHERE id = ?", [decision, note || null, actor.username, x.id]);
  }
}

const cleanDates = (dates) => {
  const list = [...new Set(Array.isArray(dates) ? dates.map(String) : [])];
  if (list.length === 0) throw new ConfirmError(400, '請先勾選要處理的日子');
  if (list.length > 62) throw new ConfirmError(400, '一次最多處理 62 筆');
  return list;
};
const messageOf = (error) => (error instanceof ConfirmError ? error.message : '處理失敗');

// 員工批次套用同一個原因與說明：已被人資接受的日子不覆蓋，沒有異常、已確認或已鎖定的略過並回報原因
export async function saveExplanationsBatch(pool, user, body) {
  const dates = cleanDates(body.dates);
  const done = [];
  const skipped = [];
  const cache = new Map();
  for (const date of dates) {
    try {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ConfirmError(400, '日期格式必須是 YYYY-MM-DD');
      const month = await keyOfDate(pool, date);
      if (!cache.has(month)) cache.set(month, await personDetail(pool, requireEmployee(user), month));
      const day0 = cache.get(month).days.find((d) => d.date === date);
      if (day0?.explanation?.status === 'accepted') throw new ConfirmError(409, '人資已經接受這一天的說明，不會被覆蓋');
      await saveExplanation(pool, user, { date, category: body.category, reason: body.reason });
      done.push(date);
    } catch (error) {
      if (!(error instanceof ConfirmError)) throw error;
      // 選項本身錯誤（類別、說明）整批都會一樣，直接回報，不要每筆重複
      if (/原因類別|請填寫說明|沒有對應的員工/.test(error.message)) throw error;
      skipped.push({ date, reason: error.message });
    }
  }
  return { saved: done.length, skipped };
}

// 人資批次核對同一位員工的多筆說明（接受並免計／接受但仍計／退回，備註共用）；退回只寄一封信
export async function reviewExplanationsBatch(pool, actor, employeeId, body) {
  const dates = cleanDates(body.dates);
  const decision = String(body.decision ?? '');
  if (!['exempt', 'counted', 'returned'].includes(decision)) throw new ConfirmError(400, '請選擇核對結果');
  if (decision === 'returned' && !String(body.note ?? '').trim()) throw new ConfirmError(400, '退回請填寫原因');
  const done = [];
  const skipped = [];
  for (const date of dates) {
    try {
      await reviewExplanation(pool, actor, employeeId, date, { decision, note: body.note }, { notify: false });
      done.push(date);
    } catch (error) {
      if (!(error instanceof ConfirmError)) throw error;
      skipped.push({ date, reason: error.message });
    }
  }
  if (decision === 'returned' && done.length > 0) {
    await sendPersonal(pool, [await emailOf(pool, employeeId)], `考勤說明被退回（${done.length} 筆）`, `以下日期的考勤說明被退回：${done.join('、')}。原因：${String(body.note).trim()}。請到系統「我的考勤」修改後重新確認。`);
  }
  return { reviewed: done.length, skipped };
}

// 批次核對完成：不符合條件的略過並回報原因，不會因為一位不符合就整批失敗
export async function verifyMonthsBatch(pool, actor, month, employeeIds, { force = false, note } = {}) {
  checkMonth(month);
  const ids = [...new Set(Array.isArray(employeeIds) ? employeeIds.map(String) : [])];
  if (ids.length === 0) throw new ConfirmError(400, '請先勾選要處理的員工');
  if (ids.length > 200) throw new ConfirmError(400, '一次最多處理 200 位');
  const verified = [];
  const skipped = [];
  for (const employeeId of ids) {
    try { await (force ? forceVerifyMonth(pool, actor, employeeId, month, note) : verifyMonth(pool, actor, employeeId, month)); verified.push(employeeId); }
    catch (error) {
      if (!(error instanceof ConfirmError)) throw error;
      skipped.push({ employeeId, reason: error.message });
    }
  }
  return { verified: verified.length, skipped };
}

// 員工逾期沒確認：人資代為完成核對。限已超過確認期限；所有異常都要先判定、沒有待處理的更正申請；標註由人資完成與原因
export async function forceVerifyMonth(pool, actor, employeeId, month, note) {
  checkMonth(month);
  const detail = await personDetail(pool, employeeId, month);
  if (detail.status === 'verified') throw new ConfirmError(409, '這個期間已經核對完成');
  if (!(todayStr() > detail.deadline)) throw new ConfirmError(409, `還沒超過確認期限（${detail.deadline}），請等員工確認，或期限後再由人資完成`);
  if (detail.days.length === 0) throw new ConfirmError(400, '這個期間沒有考勤紀錄');
  if (detail.pendingCorrections > 0) throw new ConfirmError(400, '還有打卡更正申請沒處理，請先核可或駁回');
  const todo = detail.days.filter((d) => d.kinds.length > 0 && d.explanation?.status !== 'accepted').map((d) => d.date);
  if (todo.length > 0) throw new ConfirmError(400, `還有異常沒有判定：${todo.join('、')}`);
  const reason = String(note ?? '').trim().slice(0, 255) || '員工逾期未確認，由人資完成';
  await pool.execute(
    `INSERT INTO attendance_confirmations (employeeId, month, status, verifiedBy, verifiedAt, byHr, note) VALUES (?, ?, 'verified', ?, NOW(), ?, ?)
     ON DUPLICATE KEY UPDATE status = 'verified', verifiedBy = VALUES(verifiedBy), verifiedAt = NOW(), byHr = VALUES(byHr), note = VALUES(note)`,
    [employeeId, month, actor.username, detail.status === 'open', reason]);
}

export async function verifyMonth(pool, actor, employeeId, month) {
  checkMonth(month);
  const detail = await personDetail(pool, employeeId, month);
  if (detail.status === 'open') throw new ConfirmError(409, '員工還沒確認這個期間的考勤');
  if (detail.status === 'verified') throw new ConfirmError(409, '這個期間已經核對完成');
  const todo = detail.days.filter((d) => d.kinds.length > 0 && d.explanation?.status !== 'accepted').map((d) => d.date);
  if (detail.pendingCorrections > 0) throw new ConfirmError(400, '還有打卡更正申請沒處理，請先核可或駁回');
  if (todo.length > 0) throw new ConfirmError(400, `還有異常沒有核對：${todo.join('、')}`);
  await pool.execute("UPDATE attendance_confirmations SET status = 'verified', verifiedBy = ?, verifiedAt = NOW() WHERE employeeId = ? AND month = ?", [actor.username, employeeId, month]);
}

export async function reopenMonth(pool, actor, employeeId, month, note) {
  checkMonth(month);
  const reason = String(note ?? '').trim().slice(0, 255);
  if (!reason) throw new ConfirmError(400, '重新開放請填寫原因');
  const [result] = await pool.execute('DELETE FROM attendance_confirmations WHERE employeeId = ? AND month = ?', [employeeId, month]);
  if (result.affectedRows === 0) throw new ConfirmError(409, '這個期間還沒有確認，不需要重新開放');
  await sendPersonal(pool, [await emailOf(pool, employeeId)], `考勤確認被重新開放：${month}`, `${month} 的考勤確認被重新開放，原因：${reason}。請到系統「我的考勤」確認後重新送出。`);
}

// 提醒還沒確認的員工（人資手動按，或排程在月初與截止日各寄一次）
export async function remindUnconfirmed(pool, month) {
  checkMonth(month);
  const { people } = await loadMonth(pool, month);
  const todo = people.filter((p) => p.status === 'open');
  const emails = (await Promise.all(todo.map((p) => emailOf(pool, p.employeeId)))).filter(Boolean);
  const deadline = await deadlineOf(pool, month);
  const range = await confirmRange(pool, month);
  const label = range.kind === 'payPeriod' ? `${month} 薪資（${range.from} ～ ${range.to}）` : month;
  const sent = await sendPersonal(pool, emails, `請確認 ${label} 的考勤`, `請在 ${deadline} 前到系統「我的考勤」說明 ${label} 的遲到、早退、缺卡並確認考勤。`);
  return { pending: todo.length, sent };
}

// 排程：每天檢查上個月；月初（月底後第一天）與截止日各提醒員工一次，截止日隔天通知人資還有誰沒確認
export async function checkConfirmReminders(pool) {
  try {
    const today = todayStr();
    const prev = await latestEndedKey(pool);   // 最近一個已結束的期間（日曆月基準就是上個月）
    const { to } = await confirmRange(pool, prev);
    const deadline = await deadlineOf(pool, prev);
    const [[state]] = await pool.query('SELECT lastRemindedOn FROM attendance_confirm_settings WHERE id = 1');
    if (state?.lastRemindedOn && day(state.lastRemindedOn) === today) return;
    if (today === addDays(to, 1) || today === deadline) await remindUnconfirmed(pool, prev);
    else if (today === addDays(deadline, 1)) {
      const { rows } = await listMonth(pool, prev);
      const open = rows.filter((r) => r.status === 'open');
      if (open.length > 0) await sendNotification(pool, `${prev} 考勤確認逾期`, `${prev} 的考勤確認已超過期限（${deadline}），還有 ${open.length} 人沒確認：${open.map((r) => r.employeeName).join('、')}`);
    } else return;
    await pool.execute('INSERT INTO attendance_confirm_settings (id, deadlineDays, lastRemindedOn) VALUES (1, 3, ?) ON DUPLICATE KEY UPDATE lastRemindedOn = VALUES(lastRemindedOn)', [today]);
  } catch (error) {
    console.error('[attendanceConfirm] 提醒排程失敗：', error.message);
  }
}

export function registerAttendanceConfirmRoutes(api, { pool, requireRole }) {
  const hr = requireRole('admin', 'hr');
  const fail = (res, error, fallback) => {
    if (error instanceof ConfirmError) return res.status(error.status).json({ error: error.message });
    console.error(fallback, error);
    return res.status(500).json({ error: fallback, detail: error.message });
  };
  const rangeOf = (req) => parseOverride(req.query.from, req.query.to);
  // 畫面用的背景資訊（任何登入者都能讀）：確認基準、預設要看的期間（最近一個已結束的）
  api.get('/attendance-confirm/context', async (req, res) => {
    try { const s = await getConfirmSettings(pool); const defaultMonth = await latestEndedKey(pool); const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date ?? '')) ? String(req.query.date) : null; res.json({ ...s, defaultMonth, defaultRange: await confirmRange(pool, defaultMonth, s), dateKey: date ? await keyOfDate(pool, date) : null, periods: currentPeriodsFor(todayStr(), await getCutoffDay(pool)), correctionEnabled: s.correctionEnabled, correctionDisabledNote: s.correctionDisabledNote }); }
    catch (e) { fail(res, e, '讀取考勤確認設定失敗'); }
  });
  api.get('/my-attendance/:month', async (req, res) => { try { res.json(await myMonth(pool, req.user, req.params.month, rangeOf(req))); } catch (e) { fail(res, e, '讀取我的考勤失敗'); } });
  api.put('/my-attendance/explanations', async (req, res) => { try { await saveExplanation(pool, req.user, req.body); res.json({ message: '說明已儲存' }); } catch (e) { fail(res, e, '儲存說明失敗'); } });
  api.post('/my-attendance/:month/confirm', async (req, res) => { try { await confirmMonth(pool, req.user, req.params.month); res.json({ message: '已確認本月考勤' }); } catch (e) { fail(res, e, '確認考勤失敗'); } });
  api.delete('/my-attendance/:month/confirm', async (req, res) => { try { await unconfirmMonth(pool, req.user, req.params.month); res.json({ message: '已取消確認' }); } catch (e) { fail(res, e, '取消確認失敗'); } });

  api.put('/my-attendance/explanations-batch', async (req, res) => { try { res.json({ message: '已套用說明', ...(await saveExplanationsBatch(pool, req.user, req.body)) }); } catch (e) { fail(res, e, '批次儲存說明失敗'); } });
  api.post('/attendance-confirmations/verify-batch', hr, async (req, res) => { try { res.json({ message: '批次核對完成', ...(await verifyMonthsBatch(pool, req.user, String(req.body.month ?? ''), req.body.employeeIds, { force: req.body.force === true, note: req.body.note })) }); } catch (e) { fail(res, e, '批次核對完成失敗'); } });
  api.post('/attendance-confirmations/:employeeId/review-batch', hr, async (req, res) => { try { res.json({ message: '已記錄核對結果', ...(await reviewExplanationsBatch(pool, req.user, req.params.employeeId, req.body)) }); } catch (e) { fail(res, e, '批次核對失敗'); } });
  api.get('/attendance-confirm-settings', hr, async (req, res) => { try { res.json(await getConfirmSettings(pool)); } catch (e) { fail(res, e, '讀取設定失敗'); } });
  api.put('/attendance-confirm-settings', hr, async (req, res) => { try { await saveConfirmSettings(pool, req.body); res.json({ message: '考勤確認設定已儲存' }); } catch (e) { fail(res, e, '儲存設定失敗'); } });
  api.get('/attendance-confirmations', hr, async (req, res) => { try { res.json(await listMonth(pool, String(req.query.month ?? ''), rangeOf(req))); } catch (e) { fail(res, e, '讀取考勤確認清單失敗'); } });
  api.post('/attendance-confirmations/remind', hr, async (req, res) => { try { res.json({ message: '已寄出提醒', ...(await remindUnconfirmed(pool, String(req.body.month ?? ''))) }); } catch (e) { fail(res, e, '寄送提醒失敗'); } });
  api.get('/attendance-confirmations/:employeeId', hr, async (req, res) => { try { res.json(await employeeMonth(pool, req.params.employeeId, String(req.query.month ?? ''), rangeOf(req))); } catch (e) { fail(res, e, '讀取員工考勤失敗'); } });
  api.put('/attendance-confirmations/:employeeId/explanations/:date', hr, async (req, res) => { try { await reviewExplanation(pool, req.user, req.params.employeeId, req.params.date, req.body); res.json({ message: '已記錄核對結果' }); } catch (e) { fail(res, e, '核對失敗'); } });
  api.post('/attendance-confirmations/:employeeId/:month/verify', hr, async (req, res) => { try { await verifyMonth(pool, req.user, req.params.employeeId, req.params.month); res.json({ message: '核對完成' }); } catch (e) { fail(res, e, '核對完成失敗'); } });
  api.post('/attendance-confirmations/:employeeId/:month/force-verify', hr, async (req, res) => { try { await forceVerifyMonth(pool, req.user, req.params.employeeId, req.params.month, req.body.note); res.json({ message: '已由人資完成核對' }); } catch (e) { fail(res, e, '人資完成核對失敗'); } });
  api.post('/attendance-confirmations/:employeeId/:month/reopen', hr, async (req, res) => { try { await reopenMonth(pool, req.user, req.params.employeeId, req.params.month, req.body.note); res.json({ message: '已重新開放' }); } catch (e) { fail(res, e, '重新開放失敗'); } });
}
