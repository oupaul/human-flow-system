// 員工薪資單：鎖定後的月份由人資發布；員工在「我的薪資單」查看自己的，開啟前要再驗證身分（15 分鐘內有效）。
// 通知信只告知「已發布」，不放任何金額。薪資單不含雇主負擔（公司負擔的勞健退、人事成本）與申報薪資。
import bcrypt from 'bcryptjs';
import { getSnapshot } from './payroll.js';
import { sendPersonal } from './notifications.js';
import { BONUS_NOTE_PREFIX } from './bonus.js';

export class PayslipError extends Error {
  constructor(status, message, code = null) { super(message); this.status = status; this.code = code; }
}

const UNLOCK_MS = 15 * 60 * 1000;
const SSO_FRESH_SECONDS = 30 * 60;
const unlocked = new Map();   // 使用者 id → 驗證有效到什麼時候
const failures = new Map();   // 使用者 id → { count, until }
const MAX_FAILURES = 5;
const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m ?? ''));

export const isUnlocked = (user) => (unlocked.get(user.sub) ?? 0) > Date.now();

function requireEmployee(user) {
  if (!user.employeeId) throw new PayslipError(403, '這個帳號沒有對應的員工資料');
  return user.employeeId;
}

// 再驗證身分：密碼登入的要重新輸入密碼；Microsoft 單一登入的沒有密碼可輸入，改用「登入時間在 30 分鐘內」
export async function unlock(pool, user, password) {
  requireEmployee(user);
  const lock = failures.get(user.sub);
  if (lock && lock.count >= MAX_FAILURES && lock.until > Date.now()) throw new PayslipError(429, '密碼錯誤次數過多，請 10 分鐘後再試');
  if (user.via === 'sso') {
    if (Date.now() / 1000 - Number(user.iat) > SSO_FRESH_SECONDS) throw new PayslipError(403, '為了保護薪資資料，請重新以單一登入（Microsoft 或 Google）登入後再查看', 'REAUTH_SSO');
  } else {
    const [[row]] = await pool.execute('SELECT password_hash FROM users WHERE id = ?', [user.sub]);
    if (!row || !password || !(await bcrypt.compare(String(password), row.password_hash))) {
      const f = failures.get(user.sub) ?? { count: 0, until: 0 };
      failures.set(user.sub, { count: f.count + 1, until: Date.now() + 10 * 60 * 1000 });
      throw new PayslipError(403, '密碼不正確', 'BAD_PASSWORD');
    }
    failures.delete(user.sub);
  }
  unlocked.set(user.sub, Date.now() + UNLOCK_MS);
  return { unlockedUntil: new Date(unlocked.get(user.sub)).toISOString() };
}

// 發布：employeeIds 不給＝發布給整份試算的所有人；給了＝「試行發布」，只有這幾位看得到、只通知這幾位（先測試用）。
// 試行發布之後可以再發布給全部（只會通知還沒被通知過的人）；已經發布給全部就不能縮小範圍，請先撤回
export async function publish(pool, actor, month, payDate, employeeIds) {
  if (!isMonth(month)) throw new PayslipError(400, '月份格式不正確');
  const [[snap]] = await pool.execute('SELECT id, status, publishedAt FROM payroll_snapshots WHERE month = ?', [month]);
  if (!snap) throw new PayslipError(404, '找不到該月份的快照');
  if (snap.status !== 'locked') throw new PayslipError(409, '要先鎖定（覆核通過）這個月份才能發布薪資單');
  const date = payDate && /^\d{4}-\d{2}-\d{2}$/.test(String(payDate)) ? payDate : null;
  if (payDate && !date) throw new PayslipError(400, '發放日格式必須是 YYYY-MM-DD');
  const [items] = await pool.execute('SELECT employeeId FROM payroll_snapshot_items WHERE snapshotId = ?', [snap.id]);
  const all = items.map((i) => i.employeeId);
  const partial = Array.isArray(employeeIds) && employeeIds.length > 0;
  const chosen = partial ? [...new Set(employeeIds.map(String))] : null;
  if (partial && chosen.some((id) => !all.includes(id))) throw new PayslipError(400, '選到不在這個月份試算裡的員工');
  const previous = snap.publishedAt ? await visibleIds(pool, snap.id, all) : [];
  if (snap.publishedAt && previous.length === all.length && partial) throw new PayslipError(409, '已經發布給全部員工，要縮小範圍請先撤回');
  await pool.execute('UPDATE payroll_snapshots SET publishedAt = COALESCE(publishedAt, NOW()), publishedBy = ?, payDate = ? WHERE id = ?', [actor.username, date, snap.id]);
  await pool.execute('DELETE FROM payslip_publish_targets WHERE snapshotId = ?', [snap.id]);
  for (const id of chosen ?? []) await pool.execute('INSERT INTO payslip_publish_targets (snapshotId, employeeId) VALUES (?, ?)', [snap.id, id]);
  const toNotify = (chosen ?? all).filter((id) => !previous.includes(id));
  let people = [];
  if (toNotify.length > 0) {
    [people] = await pool.query(`SELECT e.email FROM employees e WHERE e.employeeId IN (?) AND e.email IS NOT NULL AND e.email <> ''`, [toNotify]);
  }
  const notified = await sendPersonal(pool, people.map((p) => p.email), `${month} 薪資單已發布`, `${month} 的薪資單已經發布${date ? `（發放日 ${date}）` : ''}，請登入系統到「我的薪資單」查看。為了保護你的薪資資料，這封信不含金額。`);
  return { notified, recipients: people.length, partial, visible: (chosen ?? all).length };
}

// 這份試算目前看得到薪資單的員工（試行發布＝名單內的人；否則是所有人）
async function visibleIds(pool, snapshotId, all) {
  const [rows] = await pool.execute('SELECT employeeId FROM payslip_publish_targets WHERE snapshotId = ?', [snapshotId]);
  return rows.length > 0 ? rows.map((r) => r.employeeId) : all;
}

export async function unpublish(pool, month) {
  const [[snap]] = await pool.execute('SELECT id FROM payroll_snapshots WHERE month = ?', [month]);
  const [result] = await pool.execute('UPDATE payroll_snapshots SET publishedAt = NULL, publishedBy = NULL, payDate = NULL WHERE month = ? AND publishedAt IS NOT NULL', [month]);
  if (result.affectedRows === 0) throw new PayslipError(409, '這個月份還沒有發布');
  await pool.execute('DELETE FROM payslip_publish_targets WHERE snapshotId = ?', [snap.id]);
}

// 人資看：這個月誰看過薪資單
export async function viewStatus(pool, month) {
  if (!isMonth(month)) throw new PayslipError(400, '月份格式不正確');
  const [[snap]] = await pool.execute('SELECT id, publishedAt, publishedBy, payDate FROM payroll_snapshots WHERE month = ?', [month]);
  if (!snap) throw new PayslipError(404, '找不到該月份的快照');
  const [tg] = await pool.execute('SELECT employeeId FROM payslip_publish_targets WHERE snapshotId = ?', [snap.id]);
  const targets = snap.publishedAt && tg.length > 0 ? tg.map((t) => t.employeeId) : null;
  const [rows] = await pool.execute(
    `SELECT i.employeeId, i.employeeName, COUNT(v.id) AS views, MAX(v.viewedAt) AS lastViewedAt
     FROM payroll_snapshot_items i LEFT JOIN payslip_views v ON v.employeeId = i.employeeId AND v.month = ? WHERE i.snapshotId = ? GROUP BY i.employeeId, i.employeeName ORDER BY i.employeeId`, [month, snap.id]);
  return { month, publishedAt: snap.publishedAt, publishedBy: snap.publishedBy, payDate: snap.payDate ? String(snap.payDate).slice(0, 10) : null, targets, rows: rows.map((r) => ({ ...r, views: Number(r.views), visible: !targets || targets.includes(r.employeeId) })) };
}

export async function listMine(pool, user) {
  const employeeId = requireEmployee(user);
  const [rows] = await pool.execute(
    `SELECT s.month, s.payDate, s.publishedAt FROM payroll_snapshots s JOIN payroll_snapshot_items i ON i.snapshotId = s.id
     WHERE s.publishedAt IS NOT NULL AND i.employeeId = ?
       AND (NOT EXISTS (SELECT 1 FROM payslip_publish_targets t WHERE t.snapshotId = s.id) OR EXISTS (SELECT 1 FROM payslip_publish_targets t WHERE t.snapshotId = s.id AND t.employeeId = i.employeeId))
     ORDER BY s.month DESC`, [employeeId]);
  return rows.map((r) => ({ month: r.month, payDate: r.payDate ? String(r.payDate).slice(0, 10) : null, publishedAt: r.publishedAt }));
}

const n = (v) => (v === null || v === undefined ? 0 : Number(v));
const parse = (raw) => { try { return raw ? JSON.parse(raw) : {}; } catch { return {}; } };

// 員工看到的薪資單：只有自己的項目；以結構化資料回傳，畫面依語言翻譯項目名稱
export function buildPayslip(item, snapshot) {
  const d = parse(item.variableDetail);
  const earnings = [];
  const deductions = [];
  earnings.push(item.payType === 'hourly'
    ? { key: 'hourlyPay', amount: n(item.monthlySalary), hourlyRate: n(item.hourlyRate), workHours: n(item.workHours) }
    : { key: 'salary', amount: n(item.monthlySalary) });
  for (const f of d.fixed ?? []) earnings.push({ key: 'fixed', label: f.name, amount: n(f.amount) });
  if (n(item.overtimePay) > 0) earnings.push({ key: 'overtime', amount: n(item.overtimePay), hours: n(item.overtimeHours) });
  if (n(item.allowancePay) > 0) earnings.push({ key: 'allowance', amount: n(item.allowancePay), days: n(item.allowanceDays) });
  // 績效獎金（核定時寫進加項、備註以固定前綴標記）單獨成一行，其他加項仍是「其他」
  const isBonus = (a) => String(a.note ?? '').startsWith(BONUS_NOTE_PREFIX);
  for (const a of d.adjust ?? []) if (a.kind === 'add' && !isBonus(a)) earnings.push({ key: 'adjust', label: a.name, amount: n(a.amount) });
  for (const a of d.adjust ?? []) if (a.kind === 'add' && isBonus(a)) earnings.push({ key: 'bonus', label: a.name, amount: n(a.amount) });
  if (n(item.leaveDeduction) > 0) deductions.push({ key: 'leave', label: [...new Set((d.leave ?? []).filter((l) => n(l.amount) > 0).map((l) => l.leaveType))].join('、'), amount: n(item.leaveDeduction) });
  if (n(item.lateDeduction) > 0) deductions.push({ key: 'late', amount: n(item.lateDeduction), hours: n(item.lateHours) });
  if (n(item.laborEmployee) > 0) deductions.push({ key: 'labor', amount: n(item.laborEmployee) });
  if (n(item.healthEmployee) > 0) deductions.push({ key: 'health', amount: n(item.healthEmployee) });
  if (n(item.pensionEmployee) > 0) deductions.push({ key: 'pensionSelf', amount: n(item.pensionEmployee) });
  for (const a of d.adjust ?? []) if (a.kind === 'deduct') deductions.push({ key: 'adjust', label: a.name, amount: n(a.amount) });
  return {
    month: snapshot.month, payDate: snapshot.payDate ? String(snapshot.payDate).slice(0, 10) : null,
    employeeId: item.employeeId, employeeName: item.employeeName, department: item.department,
    payType: item.payType, earnings, deductions,
    // 應領合計與扣項合計都取自試算欄位（不是把畫面上的各行再加總），所以和實領金額一定對得起來：實領＝應領合計－扣項合計
    totalEarnings: n(item.monthlySalary) + n(item.fixedAllowance) + n(item.overtimePay) + n(item.allowancePay) + n(item.adjustmentAdd),
    totalDeductions: n(item.leaveDeduction) + n(item.lateDeduction) + n(item.employeeInsurance) + n(item.adjustmentDeduct),
    net: n(item.netPay),
    insured: { labor: item.laborInsured ?? null, health: item.healthInsured ?? null, pension: item.pensionWage ?? null },
    serviceDays: item.serviceDays ?? null,
  };
}

export async function openMine(pool, user, month) {
  const employeeId = requireEmployee(user);
  if (!isMonth(month)) throw new PayslipError(400, '月份格式不正確');
  if (!isUnlocked(user)) throw new PayslipError(403, '請先驗證身分才能查看薪資單', 'LOCKED');
  const snapshot = await getSnapshot(pool, month);
  if (!snapshot || !snapshot.publishedAt) throw new PayslipError(404, '這個月份的薪資單還沒有發布');
  const item = snapshot.items.find((i) => i.employeeId === employeeId);
  if (!item || !(await visibleIds(pool, snapshot.id, [employeeId])).includes(employeeId)) throw new PayslipError(404, '找不到你這個月份的薪資單');
  await pool.execute('INSERT INTO payslip_views (employeeId, month) VALUES (?, ?)', [employeeId, month]);
  return buildPayslip(item, snapshot);
}
