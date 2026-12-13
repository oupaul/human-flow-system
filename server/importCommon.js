// 各種匯入（門禁考勤、通用請假／加班／已用結餘）共用的部分：員工對應、匯入批次與批次明細。
// 員工對應：人資指定過的別名 → 員編（前導零不計）且姓名相符 → 員編不符時姓名唯一；員編對得上但姓名不同要人資指定。
export class ImportError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const normId = (v) => String(v ?? '').replace(/[\s　]+/g, '').replace(/^0+(?=\d)/, '').toLowerCase();
export const normName = (v) => String(v ?? '').replace(/[\s　]+/g, '');
// 姓名相同；門禁軟體常把罕見字變成「?」，所以「?」與長度相同的任何字都算相符
export function namesMatch(a, b) {
  const x = normName(a); const y = normName(b);
  if (!x || !y || x === y) return true;
  if (x.length !== y.length) return false;
  return [...x].every((c, i) => c === y[i] || c === '?' || y[i] === '?' || c === '�' || y[i] === '�');
}

// requestedAliases：這次請求帶來的對應 [{ externalId, externalName, employeeId }]
export async function loadMatchContext(pool, requestedAliases = []) {
  const [employees] = await pool.execute('SELECT employeeId, name, active, attendanceSource, attendanceSourceSince, joinDate, terminationDate FROM employees');
  const [aliasRows] = await pool.execute('SELECT externalId, externalName, employeeId FROM door_aliases');
  const aliasMap = new Map(aliasRows.map((a) => [`${normId(a.externalId)}|${normName(a.externalName)}`, a.employeeId]));
  const newAliases = [];
  for (const a of requestedAliases ?? []) {
    if (!a?.employeeId || !employees.some((e) => e.employeeId === a.employeeId)) throw new ImportError(400, `員工對應的員工編號不存在：${a?.employeeId ?? ''}`);
    aliasMap.set(`${normId(a.externalId)}|${normName(a.externalName)}`, a.employeeId);
    newAliases.push({ externalId: String(a.externalId ?? ''), externalName: normName(a.externalName), employeeId: a.employeeId });
  }
  const byEmployeeId = new Map(employees.map((e) => [e.employeeId, e]));
  const byNormId = new Map();
  for (const e of employees) { const k = normId(e.employeeId); byNormId.set(k, [...(byNormId.get(k) ?? []), e]); }
  const byName = new Map();
  for (const e of employees.filter((x) => x.active)) { const k = normName(e.name); byName.set(k, [...(byName.get(k) ?? []), e]); }
  return { employees, aliasMap, newAliases, byEmployeeId, byNormId, byName, autoAliases: [] };
}

// g：{ externalId, name }。回傳 { employee, via } 或 { employee: null, reason, suggestions }
export function matchGroup(ctx, g, { matchByName = true } = {}) {
  let reason = 'notFound';
  const aliasId = ctx.aliasMap.get(`${normId(g.externalId)}|${normName(g.name)}`) ?? ctx.aliasMap.get(`${normId(g.externalId)}|`);
  if (aliasId && ctx.byEmployeeId.has(aliasId)) return { employee: ctx.byEmployeeId.get(aliasId), via: 'alias' };
  if (g.externalId && ctx.byNormId.has(normId(g.externalId))) {
    const ok = ctx.byNormId.get(normId(g.externalId)).filter((e) => namesMatch(e.name, g.name));
    if (ok.length === 1) return { employee: ok[0], via: 'id' };
    reason = 'nameMismatch';
  }
  if (reason === 'notFound' && matchByName && g.name) {
    const cands = ctx.byName.get(normName(g.name)) ?? [];
    if (cands.length === 1) {
      ctx.autoAliases.push({ externalId: g.externalId, externalName: normName(g.name), employeeId: cands[0].employeeId });
      return { employee: cands[0], via: 'name' };
    }
    if (cands.length > 1) reason = 'ambiguousName';
  }
  return { employee: null, reason, suggestions: [...(ctx.byName.get(normName(g.name)) ?? [])].slice(0, 3).map((e) => ({ employeeId: e.employeeId, name: e.name })) };
}

export async function saveAliases(pool, ctx, actor) {
  for (const a of [...ctx.newAliases, ...ctx.autoAliases]) {
    await pool.execute('INSERT INTO door_aliases (externalId, externalName, employeeId, createdBy) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE employeeId = VALUES(employeeId)', [a.externalId, a.externalName, a.employeeId, actor ?? null]);
  }
}

// ---- 匯入批次 ----
export async function createBatch(pool, { kind, fileName, actor, total, imported, skipped, summary, revertable = true }) {
  const [r] = await pool.execute(
    'INSERT INTO import_logs (kind, fileName, actor, total, imported, skipped, summary, revertable) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [kind, fileName ?? null, actor ?? null, total, imported, skipped, summary ? JSON.stringify(summary) : null, revertable]);
  return r.insertId;
}
export async function updateBatch(pool, id, { imported, skipped, summary }) {
  await pool.execute('UPDATE import_logs SET imported = ?, skipped = ?, summary = ? WHERE id = ?', [imported, skipped, summary ? JSON.stringify(summary) : null, id]);
}
// items：[{ itemType, itemKey, employeeId, before, after }]（before／after 會轉成 JSON）
export async function addBatchItems(pool, batchId, items) {
  const rows = items.map((i) => [batchId, i.itemType, String(i.itemKey).slice(0, 120), i.employeeId ?? null, i.before === undefined ? null : JSON.stringify(i.before), i.after === undefined ? null : JSON.stringify(i.after)]);
  for (let i = 0; i < rows.length; i += 500) await pool.query('INSERT INTO import_batch_items (batchId, itemType, itemKey, employeeId, beforeValue, afterValue) VALUES ?', [rows.slice(i, i + 500)]);
}
export async function loadBatchItems(pool, batchId) {
  const [rows] = await pool.execute('SELECT itemType, itemKey, employeeId, beforeValue, afterValue FROM import_batch_items WHERE batchId = ? ORDER BY id', [batchId]);
  const parse = (v) => (v === null ? undefined : JSON.parse(v));
  return rows.map((r) => ({ itemType: r.itemType, itemKey: r.itemKey, employeeId: r.employeeId, before: parse(r.beforeValue), after: parse(r.afterValue) }));
}

// 薪資已鎖定（或送審中）的日期不能還原或覆蓋
export async function lockedChecker(pool) {
  const [rows] = await pool.execute("SELECT month, periodStart, periodEnd FROM payroll_snapshots WHERE status IN ('locked', 'pending_review')");
  return (date) => rows.some((r) => (r.periodStart && String(r.periodStart).slice(0, 10) <= date && String(r.periodEnd).slice(0, 10) >= date) || r.month === String(date).slice(0, 7));
}
