// 遲到、早退的寬限：預設寬限（計薪設定的 lateGraceMinutes，預設 0）＋依「考勤地點名稱」含有特定字的例外規則。
// 遲到看「上班打卡的地點」，早退看「下班打卡的地點」。超過寬限的部分才算（例如寬限 10 分，晚 15 分＝遲到 5 分）；
// 規則可指定寬限分鐘，或設為「不算」。依優先順序比對，符合第一條就採用；都不符合用預設寬限。
// 另可設定「辦公室地點關鍵字」：沒符合任何例外規則時，地點不含辦公室關鍵字的打卡視為外出，套用外出處理
// （不算遲到早退，或指定寬限）；地點空白視為辦公室。沒填辦公室關鍵字就不啟用。
import { getSettings } from './payrollVariable.js';
import { toHHMM, workingMinutes } from './leaveTime.js';
import { getFlexSettings } from './flexWork.js';
import { BREAK_AFTER_MINUTES } from './workHours.js';

export class GraceRuleError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const toMinutes = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };

export async function loadGrace(pool) {
  const [rules] = await pool.execute('SELECT * FROM late_grace_rules WHERE active = TRUE ORDER BY priority, id');
  const settings = await getSettings(pool);
  return { defaultGrace: Number(settings.lateGraceMinutes) || 0, offsite: await getOffsiteSettings(pool), mustLeave: await getMustLeaveSettings(pool), rules: rules.map((r) => ({ id: r.id, keyword: r.keyword, graceMinutes: Number(r.graceMinutes), exempt: !!r.exempt })), flex: await getFlexSettings(pool) };
}

// 「幾點後到班需補請假」：enabled 預設關；mode 'mark' 只標示、'abnormal' 當成異常（該日不再計遲到，列入待說明）
export async function getMustLeaveSettings(pool) {
  const [[row]] = await pool.query('SELECT mustLeaveEnabled, mustLeaveAfter, mustLeaveMode FROM late_grace_settings WHERE id = 1');
  return { enabled: !!row?.mustLeaveEnabled, after: row?.mustLeaveAfter || '10:00', mode: row?.mustLeaveMode === 'mark' ? 'mark' : 'abnormal' };
}

export async function saveMustLeaveSettings(pool, body) {
  const enabled = body.enabled === true || body.enabled === 1 || body.enabled === 'true';
  const after = String(body.after ?? '').trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(after)) throw new GraceRuleError(400, '請輸入正確的時間（例如 10:00）');
  const mode = body.mode === 'mark' ? 'mark' : 'abnormal';
  await pool.execute(
    `INSERT INTO late_grace_settings (id, mustLeaveEnabled, mustLeaveAfter, mustLeaveMode) VALUES (1, ?, ?, ?)
     ON DUPLICATE KEY UPDATE mustLeaveEnabled = VALUES(mustLeaveEnabled), mustLeaveAfter = VALUES(mustLeaveAfter), mustLeaveMode = VALUES(mustLeaveMode)`,
    [enabled, after, mode]);
}

// 當天實際在班的分鐘數：下班減上班，扣掉與午休 12:00–13:00 重疊的部分（和請假、遲到的算法一致）；缺卡或下班早於上班回傳 null
export function dayHoursMinutes(record) {
  if (record.status !== 'normal' || !record.clockIn || !record.clockOut) return null;
  const start = toMinutes(record.clockIn);
  const end = toMinutes(record.clockOut);
  if (end <= start) return null;
  return end - start - Math.max(0, Math.min(end, LUNCH_END) - Math.max(start, LUNCH_START));
}

export const OFFSITE_RULE = '__offsite__'; // 給畫面辨識「因為不是辦公室地點」

export async function getOffsiteSettings(pool) {
  const [[row]] = await pool.query('SELECT officeKeywords, offsiteExempt, offsiteGraceMinutes FROM late_grace_settings WHERE id = 1');
  let keywords = [];
  try { keywords = row?.officeKeywords ? JSON.parse(row.officeKeywords) : []; } catch { keywords = []; }
  return { officeKeywords: keywords.map(String).filter(Boolean), exempt: row ? !!row.offsiteExempt : true, graceMinutes: Number(row?.offsiteGraceMinutes ?? 0) };
}

export async function saveOffsiteSettings(pool, body) {
  const keywords = [...new Set((Array.isArray(body.officeKeywords) ? body.officeKeywords : String(body.officeKeywords ?? '').split(/[、,，\n]/)).map((k) => String(k).trim()).filter(Boolean))];
  if (keywords.length > 20 || keywords.some((k) => k.length > 100)) throw new GraceRuleError(400, '辦公室關鍵字最多 20 個，每個 100 字內');
  const exempt = body.exempt === true || body.exempt === 1 || body.exempt === 'true';
  const minutes = Number(body.graceMinutes ?? 0);
  if (!exempt && (!Number.isInteger(minutes) || minutes < 0 || minutes > 600)) throw new GraceRuleError(400, '寬限分鐘必須是 0 到 600 的整數');
  await pool.execute(
    `INSERT INTO late_grace_settings (id, officeKeywords, offsiteExempt, offsiteGraceMinutes) VALUES (1, ?, ?, ?)
     ON DUPLICATE KEY UPDATE officeKeywords = VALUES(officeKeywords), offsiteExempt = VALUES(offsiteExempt), offsiteGraceMinutes = VALUES(offsiteGraceMinutes)`,
    [JSON.stringify(keywords), exempt, exempt ? 0 : minutes]);
}

// 這個地點適用的寬限：{ grace, exempt, rule }；rule 為符合的那條規則（沒有就是 null＝預設）
export function graceFor(location, ctx) {
  const name = String(location ?? '');
  const rule = name ? ctx.rules.find((r) => name.includes(r.keyword)) : undefined;
  if (rule) return { grace: rule.exempt ? 0 : rule.graceMinutes, exempt: rule.exempt, rule };
  const off = ctx.offsite;
  if (off && off.officeKeywords.length > 0 && name && !off.officeKeywords.some((k) => name.includes(k))) {
    return { grace: off.exempt ? 0 : off.graceMinutes, exempt: off.exempt, rule: { id: null, keyword: OFFSITE_RULE } };
  }
  return { grace: ctx.defaultGrace, exempt: false, rule: null };
}

// 員工說明經人資核對為「接受並免計」的日子（attendance_explanations.decision = 'exempt'）：查詢考勤時加上這一欄，evaluateDay 就不計遲到、早退
// 另一欄 flexHourly：當天適用的薪資紀錄是時薪制且工時用「彈性」計算——沒有固定上下班時間，不判定遲到、早退（只有缺卡算異常）
export const exemptColumn = (alias) => `EXISTS (SELECT 1 FROM attendance_explanations x WHERE x.employeeId = ${alias}.employeeId AND x.date = ${alias}.date AND x.decision = 'exempt') AS exempt,
  EXISTS (SELECT 1 FROM employee_compensation c WHERE c.employeeId = ${alias}.employeeId AND c.payType = 'hourly' AND c.hourlyMode = 'flex'
    AND c.effectiveDate = (SELECT MAX(c2.effectiveDate) FROM employee_compensation c2 WHERE c2.employeeId = c.employeeId AND c2.effectiveDate <= ${alias}.date)) AS flexHourly,
  (SELECT e9.flexTime FROM employees e9 WHERE e9.employeeId = ${alias}.employeeId) AS flexTime`;

// 把當天已核准的請假附在每筆考勤上（record.leave）：{ full, minutes, windows, offsetMinutes }。
// 有起訖時間的請假（補休、外部匯入、半天與小時請假）記成時段 windows：遲到早退只免除落在請假時段內的那段時間；
// 沒有時段的部分時數請假（舊資料）退回「請假時數抵銷遲到早退」（offsetMinutes）。
// 整天請假（跨多天、或單日滿 8 小時）那天不列異常。補休沒有時段時，數字是小時。
export async function attachLeave(pool, rows) {
  if (rows.length === 0) return rows;
  const ids = [...new Set(rows.map((r) => r.employeeId))];
  const dates = rows.map((r) => String(r.date).slice(0, 10)).sort();
  const [leaves] = await pool.query(
    `SELECT la.employeeId, la.startDate, la.endDate, la.startTime, la.endTime, la.days, lt.code FROM leave_applications la JOIN leave_types lt ON lt.id = la.leaveTypeId
     WHERE la.employeeId IN (?) AND la.status = 'approved' AND la.startDate <= ? AND la.endDate >= ?`, [ids, dates.at(-1), dates[0]]);
  const byEmployee = new Map();
  for (const l of leaves) { if (!byEmployee.has(l.employeeId)) byEmployee.set(l.employeeId, []); byEmployee.get(l.employeeId).push(l); }
  for (const r of rows) {
    const d = String(r.date).slice(0, 10);
    let full = false;
    let offset = 0;
    const windows = [];
    for (const l of byEmployee.get(r.employeeId) ?? []) {
      const s = String(l.startDate).slice(0, 10);
      const e = String(l.endDate).slice(0, 10);
      if (d < s || d > e) continue;
      if (s !== e) { full = true; continue; }
      if (l.startTime && l.endTime) {
        const start = toMinutes(l.startTime);
        const end = toMinutes(l.endTime);
        windows.push({ start: toHHMM(start), end: toHHMM(end), minutes: workingMinutes(start, end) });
      } else offset += Number(l.days) * (l.code === 'COMP' ? 60 : 480);
    }
    const total = windows.reduce((sum, w) => sum + w.minutes, 0) + offset;
    if (total >= 480) full = true;
    r.leave = full || total > 0 ? { full, minutes: full ? 480 : Math.round(total), windows: full ? [] : windows, offsetMinutes: full ? 0 : Math.round(offset) } : null;
  }
  return rows;
}

// 單日的遲到、早退（分鐘，已扣掉寬限）；只有狀態正常且有班別時間才算
// 午休 12:00–13:00 不是工作時間（請假時數計算也是這樣扣）。遲到、早退算的是「實際少上的工作時間」，所以要扣掉與午休重疊的部分：
// 例如 09:00 班、13:00 才到，少上的是上午 3 小時（不是 4 小時）；請上午 3 小時的假就剛好抵銷
const LUNCH_START = 12 * 60;
const LUNCH_END = 13 * 60;

// 從 from 到 to 之間實際少上的工作分鐘數：扣掉午休與請假時段（兩者重疊的部分只扣一次）
function uncoveredMinutes(from, to, windows = []) {
  if (to <= from) return 0;
  const blocked = [[LUNCH_START, LUNCH_END], ...windows.map((w) => [toMinutes(w.start), toMinutes(w.end)])].sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [s, e] of blocked) {
    const last = merged.at(-1);
    if (last && s <= last[1]) last[1] = Math.max(last[1], e); else merged.push([s, e]);
  }
  const covered = merged.reduce((sum, [s, e]) => sum + Math.max(0, Math.min(to, e) - Math.max(from, s)), 0);
  return to - from - covered;
}

export function evaluateDay(record, ctx) {
  const result = { lateMinutes: 0, earlyMinutes: 0, lateRaw: 0, earlyRaw: 0, lateRule: null, earlyRule: null, lateGrace: ctx.defaultGrace, earlyGrace: ctx.defaultGrace };
  if (record.status !== 'normal') return result;
  // 彈性工時（指定人員）：看「最晚上班時間」與「每天上足規定時數」，不看固定班別的上下班時間（說明見 flexWork.js）
  const flexible = !!record.flexTime && !!ctx.flex && !!record.shiftStart && !record.flexHourly;
  if (flexible) {
    const f = ctx.flex;
    result.flex = true; result.requiredMinutes = f.requiredMinutes;
    let lateRaw = 0;
    if (record.clockIn) {
      const g = graceFor(record.clockInLocation, ctx);
      lateRaw = Math.max(0, uncoveredMinutes(toMinutes(f.latest), toMinutes(record.clockIn), record.leave?.windows));
      result.lateRaw = lateRaw; result.lateRule = g.rule; result.lateGrace = g.grace;
      result.lateMinutes = g.exempt ? 0 : Math.max(0, lateRaw - g.grace);
    }
    if (record.clockIn && record.clockOut) {
      const start = Math.max(toMinutes(record.clockIn), toMinutes(f.earliest));   // 比最早上班時間早到的部分不算工時
      const span = Math.max(0, toMinutes(record.clockOut) - start);
      const worked = span >= BREAK_AFTER_MINUTES ? Math.max(0, span - f.breakMinutes) : span;
      const leaveMinutes = (record.leave?.windows ?? []).reduce((sum, w) => sum + Math.max(0, toMinutes(w.end) - toMinutes(w.start)), 0);
      // 工時不足要扣掉已算成遲到的分鐘，同一段時間不重複計
      const raw = Math.max(0, f.requiredMinutes - worked - leaveMinutes - lateRaw);
      const g = graceFor(record.clockOutLocation, ctx);
      result.workedMinutes = worked; result.earlyRaw = raw; result.earlyRule = g.rule; result.earlyGrace = g.grace;
      result.earlyMinutes = g.exempt ? 0 : Math.max(0, raw - g.grace);
    }
  } else {
  if (record.shiftStart && record.clockIn) {
    const g = graceFor(record.clockInLocation, ctx);
    const raw = uncoveredMinutes(toMinutes(record.shiftStart), toMinutes(record.clockIn), record.leave?.windows);
    result.lateRaw = Math.max(0, raw); result.lateRule = g.rule; result.lateGrace = g.grace;
    result.lateMinutes = g.exempt ? 0 : Math.max(0, raw - g.grace);
  }
  if (record.shiftEnd && record.shiftStart && toMinutes(record.shiftEnd) > toMinutes(record.shiftStart) && record.clockOut) {
    const g = graceFor(record.clockOutLocation, ctx);
    const raw = uncoveredMinutes(toMinutes(record.clockOut), toMinutes(record.shiftEnd), record.leave?.windows);
    result.earlyRaw = Math.max(0, raw); result.earlyRule = g.rule; result.earlyGrace = g.grace;
    result.earlyMinutes = g.exempt ? 0 : Math.max(0, raw - g.grace);
  }
  }
  if (record.leave) {
    if (record.leave.full) { result.lateMinutes = 0; result.earlyMinutes = 0; }
    else {
      let remain = record.leave.offsetMinutes ?? record.leave.minutes; // 沒有時段的部分時數請假，用時數抵銷
      const lateAbsorbed = Math.min(result.lateMinutes, remain);
      result.lateMinutes -= lateAbsorbed; remain -= lateAbsorbed;
      result.earlyMinutes -= Math.min(result.earlyMinutes, remain);
    }
  }
  if (record.exempt) { result.lateMinutes = 0; result.earlyMinutes = 0; result.exempted = true; }
  else if (record.flexHourly) { result.lateMinutes = 0; result.earlyMinutes = 0; }
  // 到班晚於設定時間，且已核准的請假沒有涵蓋「該到班到實際到班」的缺口 → 需補請假（人資接受並免計、時薪彈性人員不判定）
  const ml = ctx.mustLeave;
  if (ml?.enabled && record.clockIn && !record.exempt && !record.flexHourly && toMinutes(record.clockIn) > toMinutes(ml.after)) {
    const from = flexible ? toMinutes(ctx.flex.latest) : record.shiftStart ? toMinutes(record.shiftStart) : toMinutes(ml.after);
    if (!record.leave?.full && uncoveredMinutes(from, toMinutes(record.clockIn), record.leave?.windows) > 0) {
      result.needLeave = true;
      if (ml.mode === 'abnormal') { result.lateMinutes = 0; result.lateRaw = 0; }   // 當成需補請假處理，不再重複計遲到
    }
  }
  return result;
}

// ---- 規則維護 ----
function parseRule(body) {
  const keyword = String(body.keyword ?? '').trim();
  if (!keyword || keyword.length > 100) throw new GraceRuleError(400, '請輸入地點關鍵字（100 字內）');
  const exempt = body.exempt === true || body.exempt === 1 || body.exempt === 'true';
  const graceMinutes = Number(body.graceMinutes ?? 0);
  if (!exempt && (!Number.isInteger(graceMinutes) || graceMinutes < 0 || graceMinutes > 600)) throw new GraceRuleError(400, '寬限分鐘必須是 0 到 600 的整數');
  const priority = Number(body.priority ?? 100);
  if (!Number.isInteger(priority) || priority < 0 || priority > 9999) throw new GraceRuleError(400, '優先順序必須是 0 到 9999 的整數');
  return [keyword, exempt ? 0 : graceMinutes, exempt, priority, body.active !== false, body.note ? String(body.note).slice(0, 255) : null];
}

export async function listRules(pool) {
  const [rows] = await pool.execute('SELECT * FROM late_grace_rules ORDER BY priority, id');
  return rows.map((r) => ({ ...r, exempt: !!r.exempt, active: !!r.active, graceMinutes: Number(r.graceMinutes) }));
}
export async function createRule(pool, body) {
  const [result] = await pool.execute('INSERT INTO late_grace_rules (keyword, graceMinutes, exempt, priority, active, note) VALUES (?, ?, ?, ?, ?, ?)', parseRule(body));
  return result.insertId;
}
export async function updateRule(pool, id, body) {
  const [result] = await pool.execute('UPDATE late_grace_rules SET keyword = ?, graceMinutes = ?, exempt = ?, priority = ?, active = ?, note = ? WHERE id = ?', [...parseRule(body), id]);
  if (result.affectedRows === 0) throw new GraceRuleError(404, '找不到該條規則');
}
export async function deleteRule(pool, id) {
  const [result] = await pool.execute('DELETE FROM late_grace_rules WHERE id = ?', [id]);
  if (result.affectedRows === 0) throw new GraceRuleError(404, '找不到該條規則');
}
