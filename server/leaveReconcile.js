// 核對假別餘額：把「已核准的請假紀錄」與「目前的已用天數」比對，列出差異，確認後才套用。
// 特休：目前（尚未結算）特休期間內，已核准特休（假別代碼 AL）的天數合計 vs 該期間的已用天數；
// 病假：今年已核准病假（假別代碼 SL）的天數合計 vs 病假已用天數。
// 匯入時沒扣到餘額、或當初人工調整過基準值的員工，這裡會看到差異；人工基準值（例如上線前已休的天數）不在紀錄裡，
// 所以「紀錄合計比目前少」的列預設不勾選，由人資判斷。
import { logLeaveAdjustment } from './leaveAudit.js';

export class ReconcileError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const round3 = (n) => Math.round(Number(n) * 1000) / 1000;
const day = (v) => String(v).slice(0, 10);

export async function reconcileRows(pool) {
  const [periods] = await pool.execute(
    `SELECT lp.id, lp.employeeId, lp.periodStart, lp.periodEnd, lp.usedDays, e.name
     FROM leave_periods lp JOIN employees e ON e.employeeId = lp.employeeId
     WHERE lp.settledAt IS NULL AND lp.periodStart = (SELECT MAX(p2.periodStart) FROM leave_periods p2 WHERE p2.employeeId = lp.employeeId AND p2.settledAt IS NULL)
       AND e.active = TRUE`);
  const rows = [];
  for (const p of periods) {
    const [[sum]] = await pool.execute(
      `SELECT COALESCE(SUM(la.days), 0) AS days FROM leave_applications la JOIN leave_types lt ON lt.id = la.leaveTypeId
       WHERE la.employeeId = ? AND la.status = 'approved' AND lt.code = 'AL' AND la.startDate BETWEEN ? AND ?`,
      [p.employeeId, day(p.periodStart), day(p.periodEnd)]);
    const current = round3(p.usedDays); const computed = round3(sum.days);
    if (Math.abs(current - computed) > 0.0005) rows.push({ type: 'annual', employeeId: p.employeeId, name: p.name, current, computed, from: day(p.periodStart), to: day(p.periodEnd) });
  }
  const year = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 4);
  const [balances] = await pool.execute(
    `SELECT lb.employeeId, lb.sickLeaveUsed, e.name FROM leave_balances lb JOIN employees e ON e.employeeId = lb.employeeId WHERE e.active = TRUE`);
  for (const b of balances) {
    const [[sum]] = await pool.execute(
      `SELECT COALESCE(SUM(la.days), 0) AS days FROM leave_applications la JOIN leave_types lt ON lt.id = la.leaveTypeId
       WHERE la.employeeId = ? AND la.status = 'approved' AND lt.code = 'SL' AND la.startDate BETWEEN ? AND ?`,
      [b.employeeId, `${year}-01-01`, `${year}-12-31`]);
    const current = round3(b.sickLeaveUsed); const computed = round3(sum.days);
    if (Math.abs(current - computed) > 0.0005) rows.push({ type: 'sick', employeeId: b.employeeId, name: b.name, current, computed, from: `${year}-01-01`, to: `${year}-12-31` });
  }
  return rows.sort((a, b) => (a.employeeId + a.type).localeCompare(b.employeeId + b.type));
}

// items：[{ employeeId, type }]；以「現在重新計算的紀錄合計」為準，不信任前端送來的數字
export async function applyReconcile(pool, items, actor) {
  if (!Array.isArray(items) || items.length === 0) throw new ReconcileError(400, '沒有要套用的項目');
  const rows = await reconcileRows(pool);
  const byKey = new Map(rows.map((r) => [`${r.employeeId}|${r.type}`, r]));
  let applied = 0;
  for (const item of items) {
    const row = byKey.get(`${item.employeeId}|${item.type}`);
    if (!row) continue; // 已經一致或不存在
    if (row.type === 'annual') {
      await pool.execute(
        `UPDATE leave_periods SET usedDays = ? WHERE employeeId = ? AND settledAt IS NULL AND periodStart = ?`, [row.computed, row.employeeId, row.from]);
      await logLeaveAdjustment(pool, actor, { employeeId: row.employeeId, action: 'annual_used', before: row.current, after: row.computed, detail: '依請假紀錄核對餘額' });
    } else {
      await pool.execute('UPDATE leave_balances SET sickLeaveUsed = ? WHERE employeeId = ?', [row.computed, row.employeeId]);
      await logLeaveAdjustment(pool, actor, { employeeId: row.employeeId, action: 'sick_balance', before: row.current, after: row.computed, detail: '依請假紀錄核對病假已用' });
    }
    applied += 1;
  }
  return applied;
}
