// 權限目錄的功能 → 路由對照：管理員在「權限對照表」收回某功能時，後端依這張表找出該功能包含哪些路由並擋下（回 403）。
// 格式：[功能代號 '群組.key', [[方法或 '*', 路徑樣式], ...]]。路徑樣式：:參數 代表一段，結尾 /* 代表後面任意；依順序比對，先符合者優先（所以具體的要寫在前面）。
// 沒有列在這裡的功能不能被收回（畫面上不開放調整）；新增路由時要記得補，自動測試會檢查有哪些「主管或人資能用的路由」沒有對應到任何功能。
export const ITEM_ROUTES = [
  // ── 人員與部門 ──
  ['people.compensation', [['*', '/employees/:id/compensation'], ['*', '/compensation/*']]],
  ['people.employeesImport', [['POST', '/employees/import']]],
  ['people.employeesTransfer', [['PUT', '/employees/:id/department']]],
  ['people.attendanceAccounts', [['*', '/employees/:id/attendance-account'], ['*', '/attendance-accounts/*']]],
  ['people.employeesView', [['GET', '/employees']]],
  ['people.employeesEdit', [['POST', '/employees'], ['PUT', '/employees/:id'], ['DELETE', '/employees/:id'], ['PUT', '/employees/:id/terminate'], ['POST', '/employees/:id/reset-password']]],
  ['people.departmentsView', [['GET', '/departments']]],
  ['people.departmentsEdit', [['*', '/departments'], ['*', '/departments/*']]],
  ['people.documents', [['*', '/employee-documents'], ['*', '/employee-documents/*']]],
  ['people.checklists', [['*', '/checklists'], ['*', '/checklists/*'], ['*', '/checklist-templates'], ['*', '/checklist-templates/*'], ['DELETE', '/checklist-tasks/:id']]],
  ['people.training', [['*', '/training-courses'], ['*', '/training-courses/*'], ['*', '/training-records'], ['POST', '/training-records/batch'], ['PUT', '/training-records/:id'], ['DELETE', '/training-records/:id'], ['POST', '/training-records/:id/attachment'], ['DELETE', '/training-records/:id/attachment'], ['*', '/training-compliance'], ['*', '/training-compliance/*']]],
  // ── 請假與餘額 ──
  ['leave.typesEdit', [['POST', '/leave-types'], ['PUT', '/leave-types/*']]],
  ['leave.review', [['PUT', '/leave-applications/:id/status'], ['PUT', '/overtime-applications/:id/status']]],
  ['leave.balancesEdit', [['PUT', '/leave-balances/:id'], ['PUT', '/leave-used/:id']]],
  ['leave.balancesRecalc', [['POST', '/leave-balances/recalculate']]],
  ['leave.reconcile', [['*', '/leave-balances/reconcile'], ['*', '/leave-balances/reconcile/*']]],
  ['leave.balancesView', [['GET', '/leave-adjustments']]],
  ['leave.grantsEdit', [['POST', '/leave-grants'], ['DELETE', '/leave-grants/:id']]],
  ['leave.settle', [['*', '/leave-periods'], ['*', '/leave-periods/*']]],
  ['leave.compView', [['GET', '/comp-time-grants/expiring-soon'], ['GET', '/comp-time-grants/pending-settlement']]],
  ['leave.compEdit', [['POST', '/comp-time-grants'], ['DELETE', '/comp-time-grants/:id'], ['POST', '/comp-time-grants/:id/settle']]],
  ['leave.holidaysEdit', [['POST', '/holidays'], ['POST', '/holidays/*'], ['DELETE', '/holidays/:id']]],
  ['leave.import', [['*', '/leaves/*'], ['POST', '/overtime/import']]],
  // ── 考勤與排班 ──
  ['attendance.shiftTypesView', [['GET', '/schedule/shift-types']]],
  ['attendance.shiftTypesEdit', [['*', '/schedule/shift-types'], ['*', '/schedule/shift-types/*']]],
  ['attendance.scheduleView', [['GET', '/schedule']]],
  ['attendance.scheduleEdit', [['PUT', '/schedule/cells'], ['POST', '/schedule/preview'], ['POST', '/schedule/fill'], ['POST', '/schedule/pattern'], ['POST', '/schedule/coverage'], ['POST', '/schedule/duty'], ['GET', '/schedule/excel-template'], ['POST', '/schedule/excel-preview'], ['POST', '/schedule/clear-unpublished'], ['POST', '/schedule/publish'], ['*', '/schedule/sjdc/*']]],
  ['attendance.recordsView', [['GET', '/attendance/records']]],
  ['attendance.recordsEdit', [['POST', '/attendance/records'], ['*', '/attendance/records/*']]],
  ['attendance.summary', [['GET', '/attendance/summary'], ['GET', '/attendance/exceptions'], ['GET', '/attendance/compliance'], ['GET', '/attendance/stats']]],
  ['attendance.fillNoPunch', [['*', '/attendance/fill-no-punch'], ['*', '/attendance/fill-no-punch-settings']]],
  ['attendance.import', [['*', '/attendance/import'], ['*', '/attendance/import-template'], ['*', '/attendance/import-detail-template'], ['*', '/attendance/door-import'], ['*', '/attendance/door-import/*'], ['*', '/attendance/sjdc/*']]],
  ['attendance.punchEvents', [['GET', '/attendance/punch/today'], ['GET', '/attendance/punch/events']]],
  ['attendance.voidPunch', [['POST', '/attendance/punch/events/:id/void'], ['POST', '/attendance/punch/correction']]],
  ['attendance.punchRequests', [['*', '/punch-requests/correction/:id/review'], ['*', '/punch-requests/outing/:id/review']]],
  ['attendance.confirmReview', [['*', '/attendance-confirmations'], ['*', '/attendance-confirmations/*'], ['*', '/attendance-confirm-settings'], ['POST', '/attendance-explanation-options'], ['PUT', '/attendance-explanation-options/*']]],
  ['attendance.importBatches', [['*', '/import-batches'], ['*', '/import-batches/*'], ['GET', '/import-logs']]],
  ['attendance.imports', [['*', '/imports/:kind'], ['*', '/imports/:kind/*']]],
  ['attendance.settings', [['*', '/attendance/settings'], ['*', '/attendance/devices'], ['*', '/attendance/devices/*'], ['*', '/attendance/source'], ['*', '/attendance/grace-rules'], ['*', '/attendance/grace-rules/*'], ['*', '/attendance/grace-settings'], ['*', '/attendance/must-leave-settings'], ['*', '/attendance/flex-settings'], ['*', '/attendance/flex-employees'], ['POST', '/attendance/exceptions/run']]],
  // ── 薪資與福利 ──
  ['payroll.lock', [['POST', '/payroll/snapshots/:month/lock']]],
  ['payroll.review', [['POST', '/payroll/snapshots/:month/submit'], ['POST', '/payroll/snapshots/:month/withdraw'], ['POST', '/payroll/snapshots/:month/approve'], ['POST', '/payroll/snapshots/:month/return']]],
  ['payroll.reviewSettingsView', [['GET', '/payroll/review-settings']]],
  ['payroll.rates', [['*', '/payroll/rates'], ['*', '/payroll/rates/*'], ['*', '/payroll/brackets/*'], ['*', '/payroll/official-pending']]],
  ['payroll.view', [['GET', '/payroll/*']]],
  ['payroll.edit', [['*', '/payroll/*']]],
  ['payroll.payslipMail', [['*', '/payslip-mail/*']]],
  ['payroll.bonusApprove', [['POST', '/bonus-sheets/:id/approve'], ['POST', '/bonus-sheets/:id/return'], ['POST', '/bonus-sheets/:id/reopen']]],
  ['payroll.bonus', [['*', '/bonus-sheets'], ['*', '/bonus-sheets/*']]],
  ['payroll.benefits', [['*', '/seniority-benefits/*'], ['*', '/holiday-benefits/*'], ['GET', '/benefits/due']]],
  // ── 報表與系統 ──
  ['reports.dashboard', [['GET', '/dashboard/*']]],
  ['system.assetView', [['GET', '/asset-source/*']]],
];


const compile = (pattern) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z_]+/g, '[^/]+').replace(/\/\*$/, '(?:/.*)?')}/?$`);
const compiled = () => ITEM_ROUTES.flatMap(([item, routes]) => routes.map(([method, pattern]) => ({ item, method, regex: compile(pattern) })));
let table = null;

// 這個請求屬於哪個功能（沒有對應回 null）
export function itemForRoute(method, path) {
  table ??= compiled();
  const hit = table.find((r) => (r.method === '*' || r.method === method) && r.regex.test(path));
  return hit?.item ?? null;
}
export const itemsWithRoutes = () => new Set(ITEM_ROUTES.map(([item]) => item));
