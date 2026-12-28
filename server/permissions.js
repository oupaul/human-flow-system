// 權限目錄：每個功能在四種角色（管理員、人資、主管、員工）的存取範圍，是「帳號與權限」頁「權限對照表」的唯一資料來源。
//
// 範圍（level）：
//   all  全部資料      dept  主管只能處理同部門（最終簽核者與代理人不受限）
//   self 只有自己的資料  none  沒有這個功能
//
// 每一列有 probe：自動測試（tests/api.test.mjs「權限目錄」）會用真實的四種角色帳號呼叫它，
// 確認「目錄寫沒有的角色真的被擋（403）、目錄寫有的角色沒有被擋」，所以這張表不是手寫的說明，而是被測試保證的事實。
//   probe.path 的 {month}、{peer}（同部門的另一位員工）會由測試代入
//   scopeSensitive：目標是假的資料，主管可能因為範圍檢查被擋，這種列不驗證「主管／員工應該放行」，只驗證「該擋的有擋」
//   negativeOnly：呼叫會真的做事（例如重新計算、儲存設定），只用在「應該被擋」的角色上
//   沒有 probe：無法安全地自動呼叫（例如送出申請），只靠人工維護
// 說明文字（功能名稱與條件）放在前端的翻譯檔，這裡只放代號，避免後端另外維護三種語言。
import { itemForRoute, itemsWithRoutes } from './permissionRoutes.js';

export const ROLES = ['admin', 'hr', 'manager', 'employee'];
export const LEVELS = ['all', 'dept', 'self', 'none'];
export const NOTES = ['needsEmployee', 'gm', 'flow', 'reviewers', 'taskOwner', 'flowPerson', 'seeTeamSchedule'];

const L = (admin, hr, manager, employee) => ({ admin, hr, manager, employee });
const A = 'all'; const D = 'dept'; const S = 'self'; const N = 'none';

export const PERMISSIONS = [
  { group: 'my', items: [
    { key: 'punch', levels: L(S, S, S, S), notes: ['needsEmployee'], probe: { method: 'GET', path: '/attendance/punch/status' } },
    { key: 'attendance', levels: L(S, S, S, S), notes: ['needsEmployee'], probe: { method: 'GET', path: '/my-attendance/{month}' } },
    { key: 'apply', levels: L(S, S, S, S), notes: ['flow'] },
    { key: 'corrections', levels: L(S, S, S, S), notes: ['needsEmployee'], probe: { method: 'GET', path: '/punch-requests/correction' } },
    { key: 'schedule', levels: L(S, S, S, S), notes: ['needsEmployee'], probe: { method: 'GET', path: '/schedule/mine?month={month}' } },
    { key: 'payslips', levels: L(S, S, S, S), notes: ['needsEmployee'], probe: { method: 'GET', path: '/my-payslips' } },
    { key: 'tasks', levels: L(S, S, S, S), probe: { method: 'GET', path: '/my-tasks' } },
    { key: 'trainings', levels: L(S, S, S, S), probe: { method: 'GET', path: '/my-trainings' } },
    { key: 'pending', levels: L(S, S, S, S), notes: ['flowPerson'], probe: { method: 'GET', path: '/approvals/pending' } },
    { key: 'password', levels: L(S, S, S, S) },
  ] },
  { group: 'people', items: [
    { key: 'employeesView', levels: L(A, A, D, N), probe: { method: 'GET', path: '/employees' } },
    { key: 'employeesEdit', levels: L(A, A, D, N), probe: { method: 'PUT', path: '/employees/0', body: {}, scopeSensitive: true } },
    { key: 'employeesImport', levels: L(A, A, N, N), notes: ['gm'], probe: { method: 'POST', path: '/employees/import', body: { csv: '' } } },
    { key: 'employeesTransfer', levels: L(A, A, N, N), notes: ['gm'], probe: { method: 'PUT', path: '/employees/0/department', body: {} } },
    { key: 'attendanceAccounts', levels: L(A, A, N, N), notes: ['gm'], probe: { method: 'PUT', path: '/employees/0/attendance-account', body: {} } },
    { key: 'compensation', levels: L(A, A, N, N), probe: { method: 'GET', path: '/employees/{peer}/compensation' } },
    { key: 'departmentsView', levels: L(A, A, D, N), probe: { method: 'GET', path: '/departments' } },
    { key: 'departmentsEdit', levels: L(A, A, N, N), notes: ['gm'], probe: { method: 'PUT', path: '/departments/0', body: {} } },
    { key: 'documents', levels: L(A, A, N, N), probe: { method: 'GET', path: '/employee-documents' } },
    { key: 'checklists', levels: L(A, A, N, N), probe: { method: 'GET', path: '/checklists' } },
    { key: 'checklistTask', levels: L(S, S, S, S), notes: ['taskOwner'], probe: { method: 'PUT', path: '/checklist-tasks/0/status', body: {} } },
    { key: 'training', levels: L(A, A, N, N), probe: { method: 'GET', path: '/training-courses' } },
  ] },
  { group: 'leave', items: [
    { key: 'typesView', levels: L(A, A, A, A), probe: { method: 'GET', path: '/leave-types' } },
    { key: 'typesEdit', levels: L(A, A, N, N), notes: ['gm'], probe: { method: 'PUT', path: '/leave-types/0/limit', body: {} } },
    { key: 'appsView', levels: L(A, A, D, S), probe: { method: 'GET', path: '/leave-applications' } },
    { key: 'review', levels: L(A, A, D, N), notes: ['flow'], probe: { method: 'PUT', path: '/leave-applications/0/status', body: {}, scopeSensitive: true } },
    { key: 'balancesView', levels: L(A, A, D, S), probe: { method: 'GET', path: '/leave-balances' } },
    { key: 'balancesEdit', levels: L(A, A, D, N), probe: { method: 'PUT', path: '/leave-balances/0', body: {}, scopeSensitive: true } },
    { key: 'balancesRecalc', levels: L(A, A, N, N), notes: ['gm'], probe: { method: 'POST', path: '/leave-balances/recalculate', body: {}, negativeOnly: true } },
    { key: 'grantsView', levels: L(A, A, D, S), probe: { method: 'GET', path: '/leave-grants' } },
    { key: 'grantsEdit', levels: L(A, A, D, N), probe: { method: 'POST', path: '/leave-grants', body: {}, scopeSensitive: true } },
    { key: 'settle', levels: L(A, A, N, N), probe: { method: 'POST', path: '/leave-periods/0/settle', body: {} } },
    { key: 'reconcile', levels: L(A, A, N, N), probe: { method: 'GET', path: '/leave-balances/reconcile' } },
    { key: 'compView', levels: L(A, A, D, S), probe: { method: 'GET', path: '/comp-time-grants' } },
    { key: 'compEdit', levels: L(A, A, N, N), probe: { method: 'DELETE', path: '/comp-time-grants/0' } },
    { key: 'import', levels: L(A, A, N, N), notes: ['gm'], probe: { method: 'POST', path: '/leaves/import', body: {} } },
    { key: 'holidaysView', levels: L(A, A, A, A), probe: { method: 'GET', path: '/holidays' } },
    { key: 'holidaysEdit', levels: L(A, A, N, N), notes: ['gm'], probe: { method: 'DELETE', path: '/holidays/0' } },
  ] },
  { group: 'attendance', items: [
    { key: 'scheduleView', levels: L(A, A, D, N), notes: ['seeTeamSchedule'], probe: { method: 'GET', path: '/schedule?month={month}' } },
    { key: 'teamSchedule', levels: L(D, D, D, D), notes: ['needsEmployee'], probe: { method: 'GET', path: '/schedule/team?month={month}' } },
    { key: 'scheduleEdit', levels: L(A, A, D, N), probe: { method: 'PUT', path: '/schedule/cells', body: {}, scopeSensitive: true } },
    { key: 'shiftTypesView', levels: L(A, A, A, N), probe: { method: 'GET', path: '/schedule/shift-types' } },
    { key: 'shiftTypesEdit', levels: L(A, A, N, N), probe: { method: 'DELETE', path: '/schedule/shift-types/0' } },
    { key: 'recordsView', levels: L(A, A, D, N), probe: { method: 'GET', path: '/attendance/records?month={month}' } },
    { key: 'recordsEdit', levels: L(A, A, N, N), probe: { method: 'DELETE', path: '/attendance/records/0' } },
    { key: 'summary', levels: L(A, A, D, N), probe: { method: 'GET', path: '/attendance/exceptions' } },
    { key: 'import', levels: L(A, A, N, N), notes: ['gm'], probe: { method: 'POST', path: '/attendance/import', body: {} } },
    { key: 'fillNoPunch', levels: L(A, A, N, N), notes: [], probe: { method: 'POST', path: '/attendance/fill-no-punch', body: {} } },
    { key: 'settings', levels: L(A, A, N, N), probe: { method: 'GET', path: '/attendance/settings' } },
    { key: 'punchEvents', levels: L(A, A, D, N), probe: { method: 'GET', path: '/attendance/punch/events' } },
    { key: 'voidPunch', levels: L(A, A, N, N), probe: { method: 'POST', path: '/attendance/punch/events/0/void', body: {} } },
    { key: 'punchRequests', levels: L(A, A, D, N), probe: { method: 'POST', path: '/punch-requests/correction/0/review', body: {}, scopeSensitive: true } },
    { key: 'confirmReview', levels: L(A, A, N, N), probe: { method: 'GET', path: '/attendance-confirmations?month={month}' } },
    { key: 'imports', levels: L(A, A, N, N), notes: ['gm'], probe: { method: 'POST', path: '/imports/leave', body: {} } },
    { key: 'importBatches', levels: L(A, A, N, N), probe: { method: 'GET', path: '/import-batches' } },
  ] },
  { group: 'payroll', items: [
    { key: 'view', levels: L(A, A, N, N), probe: { method: 'GET', path: '/payroll/snapshots' } },
    { key: 'edit', levels: L(A, A, N, N), probe: { method: 'DELETE', path: '/payroll/adjustments/0' } },
    { key: 'lock', levels: L(A, A, N, N), probe: { method: 'POST', path: '/payroll/snapshots/0000-00/lock', body: {} } },
    { key: 'review', levels: L(A, A, N, N), notes: ['reviewers'], probe: { method: 'POST', path: '/payroll/snapshots/0000-00/approve', body: {} } },
    { key: 'unlock', levels: L(A, N, N, N), probe: { method: 'POST', path: '/payroll/snapshots/0000-00/unlock', body: {} } },
    { key: 'reviewSettingsView', levels: L(A, A, N, N), probe: { method: 'GET', path: '/payroll/review-settings' } },
    { key: 'reviewSettingsEdit', levels: L(A, N, N, N), probe: { method: 'PUT', path: '/payroll/review-settings', body: {}, negativeOnly: true } },
    { key: 'rates', levels: L(A, A, N, N), probe: { method: 'GET', path: '/payroll/rates' } },
    { key: 'payslipMail', levels: L(A, A, N, N), probe: { method: 'GET', path: '/payslip-mail/settings' } },
    { key: 'payslipMailSettings', levels: L(A, N, N, N), probe: { method: 'PUT', path: '/payslip-mail/settings', body: {}, negativeOnly: true } },
    { key: 'bonus', levels: L(A, A, N, N), probe: { method: 'GET', path: '/bonus-sheets' } },
    { key: 'bonusApprove', levels: L(A, A, N, N), notes: ['reviewers'], probe: { method: 'POST', path: '/bonus-sheets/0/approve', body: {} } },
    { key: 'benefits', levels: L(A, A, N, N), probe: { method: 'GET', path: '/seniority-benefits/rules' } },
  ] },
  { group: 'reports', items: [
    { key: 'dashboard', levels: L(A, A, D, N), probe: { method: 'GET', path: '/dashboard/stats' } },
  ] },
  { group: 'system', items: [
    { key: 'accounts', levels: L(A, N, N, N), probe: { method: 'GET', path: '/accounts' } },
    { key: 'audit', levels: L(A, N, N, N), probe: { method: 'GET', path: '/audit-logs' } },
    { key: 'onlineUsers', levels: L(A, N, N, N), probe: { method: 'GET', path: '/settings/online-users' } },
    { key: 'settings', levels: L(A, N, N, N), probe: { method: 'GET', path: '/settings/notifications' } },
    { key: 'approvalFlows', levels: L(A, N, N, N), probe: { method: 'GET', path: '/approval-flows' } },
    { key: 'status', levels: L(A, N, N, N), probe: { method: 'GET', path: '/system-status' } },
    { key: 'assetView', levels: L(A, A, N, N), probe: { method: 'GET', path: '/asset-source/status' } },
    { key: 'assetSettings', levels: L(A, N, N, N), probe: { method: 'GET', path: '/asset-source/settings' } },
  ] },
];

// 同一組裡 key 不能重複（前端用「組別＋key」找翻譯）；啟動時檢查，寫錯馬上發現
for (const g of PERMISSIONS) {
  const seen = new Set();
  for (const item of g.items) {
    if (seen.has(item.key)) throw new Error(`permission catalog: duplicate key ${g.group}.${item.key}`);
    seen.add(item.key);
    for (const r of ROLES) if (!LEVELS.includes(item.levels[r])) throw new Error(`permission catalog: invalid level ${g.group}.${item.key}.${r}`);
    for (const n of item.notes ?? []) if (!NOTES.includes(n)) throw new Error(`permission catalog: invalid note ${g.group}.${item.key}.${n}`);
  }
}

// ---- 管理員微調：只能「收回」（主管、人資的某功能關閉），不能放寬；程式原本寫死的檢查仍然有效，所以只會更嚴格 ----
export const ADJUSTABLE_ROLES = ['hr', 'manager'];
export const itemId = (group, key) => `${group}.${key}`;
const catalogItems = () => PERMISSIONS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.group, id: itemId(g.group, i.key) })));

// 這個功能對這個角色能不能調整：要有對應的路由，且預設是「全部」或「同部門」（自己的資料與沒有的功能不開放調整）
export const isAdjustable = (item, role) => itemsWithRoutes().has(item.id) && ['all', 'dept'].includes(item.levels[role]);

let cache = null; let cachedAt = 0;
async function loadOverrides(pool) {
  if (cache && Date.now() - cachedAt < 30000) return cache;
  const [rows] = await pool.query('SELECT itemKey, role FROM permission_overrides');
  cache = new Set(rows.map((r) => `${r.itemKey}|${r.role}`)); cachedAt = Date.now();
  return cache;
}
const invalidate = () => { cache = null; };

// 放在登入驗證之後、所有路由之前：這個角色的這個功能被收回就擋下
export const createPermissionGate = (pool) => async (req, res, next) => {
  try {
    const role = req.user?.role;
    if (!ADJUSTABLE_ROLES.includes(role)) return next();
    const item = itemForRoute(req.method, req.path);
    if (!item || !(await loadOverrides(pool)).has(`${item}|${role}`)) return next();
    res.status(403).json({ error: '這個功能已被管理員關閉', code: 'PERMISSION_REVOKED', item });
  } catch (error) { next(error); }
};

// 給前端：不含 probe；附上哪些格子可調整、哪些已被收回
export const catalogForClient = (revoked = new Set()) => ({
  roles: ROLES,
  adjustableRoles: ADJUSTABLE_ROLES,
  groups: PERMISSIONS.map((g) => ({ key: g.group, items: g.items.map((i) => {
    const id = itemId(g.group, i.key);
    return {
      key: i.key, levels: i.levels, notes: i.notes ?? [],
      adjustable: Object.fromEntries(ADJUSTABLE_ROLES.map((r) => [r, isAdjustable({ ...i, id }, r)])),
      revoked: Object.fromEntries(ADJUSTABLE_ROLES.map((r) => [r, revoked.has(`${id}|${r}`)])),
    };
  }) })),
});

export function registerPermissionRoutes(api, { requireRole, pool }) {
  const fail = (res, error, fallback) => { console.error(`${fallback}:`, error); res.status(500).json({ error: fallback, detail: error.message }); };
  api.get('/permissions', requireRole('admin'), async (req, res) => {
    try { invalidate(); res.json(catalogForClient(await loadOverrides(pool))); } catch (error) { fail(res, error, '讀取權限對照表失敗'); }
  });
  // 目前登入者被收回的功能（前端用來隱藏選單與按鈕）；只有人資與主管會有
  api.get('/permissions/me', async (req, res) => {
    try {
      const role = req.user.role;
      const revoked = ADJUSTABLE_ROLES.includes(role) ? [...(await loadOverrides(pool))].filter((k) => k.endsWith(`|${role}`)).map((k) => k.split('|')[0]) : [];
      res.json({ revoked });
    } catch (error) { fail(res, error, '讀取我的權限失敗'); }
  });
  // 收回或還原：body { item: '群組.key', role: 'hr'|'manager', revoked: true|false }；{ reset: true } 全部還原
  api.put('/permissions/overrides', requireRole('admin'), async (req, res) => {
    try {
      if (req.body?.reset === true) { await pool.execute('DELETE FROM permission_overrides'); invalidate(); return res.json({ message: '已還原全部預設' }); }
      const { item, role, revoked } = req.body ?? {};
      const found = catalogItems().find((i) => i.id === item);
      if (!found || !ADJUSTABLE_ROLES.includes(role)) return res.status(400).json({ error: '找不到這個功能或角色' });
      if (!isAdjustable(found, role)) return res.status(400).json({ error: '這個功能不開放調整' });
      if (revoked) await pool.execute('INSERT INTO permission_overrides (itemKey, role, updatedBy) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE updatedBy = VALUES(updatedBy), updatedAt = NOW()', [item, role, req.user.username ?? null]);
      else await pool.execute('DELETE FROM permission_overrides WHERE itemKey = ? AND role = ?', [item, role]);
      invalidate();
      res.json({ message: revoked ? '已收回' : '已還原' });
    } catch (error) { fail(res, error, '儲存權限調整失敗'); }
  });
  // 自動測試用：列出每支路由允許的角色與對應的功能，找出「主管或人資能用、卻沒有對應功能」的路由
  api.get('/permissions/coverage', requireRole('admin'), (req, res) => {
    const routes = [];
    for (const layer of api.stack) {
      if (!layer.route) continue;
      const roles = [...new Set(layer.route.stack.flatMap((l) => l.handle?.roles ?? []))];
      for (const method of Object.keys(layer.route.methods)) {
        const path = typeof layer.route.path === 'string' ? layer.route.path : String(layer.route.path);
        routes.push({ method: method.toUpperCase(), path, roles, item: typeof layer.route.path === 'string' ? itemForRoute(method.toUpperCase(), path.replace(/:[A-Za-z_]+\([^)]*\)/g, ':p')) : null });
      }
    }
    res.json({ routes });
  });
}
