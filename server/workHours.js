// 時薪人員依打卡計算工時（只有「上班、下班兩筆打卡都有」才算，缺卡不計）。
// 固定班別：只計「打卡時間」與「班別時間」重疊的部分（提早到、延後走不算，除非另有加班申請）；彈性：整段打卡時間都算。
// 連續工作 6 小時以上才扣休息時間（休息分鐘數每人設定，彈性預設不扣）。精確到分鐘，單日可手動覆寫。
export const BREAK_AFTER_MINUTES = 360;
export const OVERTIME_REMIND_MINUTES = 480;

const toMinutes = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };

// record：{ status, clockIn, clockOut, shiftStart, shiftEnd, workMinutesOverride }；rule：{ mode: 'shift'|'flex', breakMinutes }
export function dayWorkMinutes(record, rule) {
  if (record.workMinutesOverride !== null && record.workMinutesOverride !== undefined) return { minutes: Number(record.workMinutesOverride), source: 'manual', noShift: false };
  if (record.status !== 'normal' || !record.clockIn || !record.clockOut) return { minutes: 0, source: 'missing', noShift: false };
  let start = toMinutes(record.clockIn);
  let end = toMinutes(record.clockOut);
  if (end < start) end += 1440; // 跨夜
  let noShift = false;
  if (rule.mode === 'shift') {
    if (record.shiftStart && record.shiftEnd) {
      const s = toMinutes(record.shiftStart);
      let e = toMinutes(record.shiftEnd);
      if (e <= s) e += 1440;
      start = Math.max(start, s);
      end = Math.min(end, e);
    } else noShift = true; // 沒有班別資料，退回整段打卡時間
  }
  let minutes = Math.max(0, end - start);
  if (rule.breakMinutes > 0 && minutes >= BREAK_AFTER_MINUTES) minutes = Math.max(0, minutes - rule.breakMinutes);
  return { minutes, source: 'punch', noShift };
}

// 某段日期內，每位時薪人員的逐日工時與合計。rules：Map(employeeId → { mode, breakMinutes })
export async function loadHourlyWorkMinutes(pool, rules, from, to) {
  const result = new Map();
  const ids = [...rules.keys()];
  if (ids.length === 0) return result;
  const [rows] = await pool.query(
    `SELECT employeeId, date, status, clockIn, clockOut, shiftStart, shiftEnd, workMinutesOverride FROM attendance_records
     WHERE employeeId IN (?) AND date BETWEEN ? AND ? ORDER BY date`, [ids, from, to]);
  for (const r of rows) {
    const entry = result.get(r.employeeId) ?? { minutes: 0, days: [], over: [], missing: [], noShift: 0 };
    const d = dayWorkMinutes(r, rules.get(r.employeeId));
    const date = String(r.date).slice(0, 10);
    entry.minutes += d.minutes;
    if (d.minutes > 0 || d.source !== 'missing') entry.days.push({ date, minutes: d.minutes, source: d.source });
    if (d.source === 'missing' && (r.clockIn || r.clockOut)) entry.missing.push(date);
    if (d.minutes > OVERTIME_REMIND_MINUTES) entry.over.push(date);
    if (d.noShift) entry.noShift += 1;
    result.set(r.employeeId, entry);
  }
  return result;
}

export const minutesToHours = (m) => Math.round((m / 60) * 1000) / 1000;
