// 操作紀錄的「修改前／修改後」：依路由判斷動到哪一筆資料，執行前後各讀一次，只記有變動的欄位。
// 同時記下相關員工編號，讓畫面可以查「這筆紀錄」或「這位員工」的完整歷程。
// 密碼、金鑰等欄位只記「已變更」，不記內容。讀取失敗只略過明細，不影響原本的操作。

const SECRET_RE = /password_hash|smtp_password|smbPassword|secret|token|webhook|hash/i;
const IGNORED_FIELDS = new Set([
  'id', 'created_at', 'updated_at', 'updatedBy', 'heartbeatAt', 'requestedAction', 'requestedAt', 'lastReminderDate',
  'lastBackupAt', 'lastBackupOk', 'lastBackupMessage', 'lastUploadAt', 'lastUploadOk', 'lastUploadMessage',
  'lastTestAt', 'lastTestOk', 'lastTestMessage', 'faviconData', 'settlementRemindedAt', 'employeeCount',
]);
const MAX_VALUE = 200;

// type -> 讀取方式。by：用哪個欄位找資料；key：歷程用的識別值
const ENTITIES = {
  employee: { table: 'employees', key: (r) => r.employeeId, employee: (r) => r.employeeId },
  account: { table: 'users', key: (r) => r.username, employee: (r) => r.employee_id },
  department: { table: 'departments' },
  leave_application: { table: 'leave_applications', employee: (r) => r.employeeId },
  overtime_application: { table: 'overtime_applications', employee: (r) => r.employeeId },
  punch_correction: { table: 'punch_correction_requests', employee: (r) => r.employeeId },
  outing: { table: 'outing_applications', employee: (r) => r.employeeId },
  punch_event: { table: 'punch_events', employee: (r) => r.employeeId },
  leave_balance: { table: 'leave_balances', by: 'employeeId', key: (r) => r.employeeId, employee: (r) => r.employeeId },
  leave_period: { table: 'leave_periods', employee: (r) => r.employeeId },
  leave_grant: { table: 'leave_grants', employee: (r) => r.employeeId },
  compensation: { table: 'employee_compensation', employee: (r) => r.employeeId },
  shift_type: { table: 'shift_types' },
  holiday: { table: 'holidays' },
  seniority_rule: { table: 'seniority_benefit_rules' },
  holiday_benefit_rule: { table: 'holiday_benefit_rules' },
  holiday_benefit_record: { table: 'holiday_benefit_records' },
  allowance_rule: { table: 'shift_allowance_rules' },
  payroll_adjustment: { table: 'payroll_adjustments', employee: (r) => r.employeeId },
  attendance_record: { table: 'attendance_records', employee: (r) => r.employeeId },
  late_grace_rule: { table: 'late_grace_rules' },
  approval_settings: { table: 'approval_settings', single: true },
  notification_settings: { table: 'notification_settings', single: true },
  backup_settings: { table: 'backup_settings', single: true },
  attendance_settings: { table: 'attendance_settings', single: true },
  payroll_settings: { table: 'payroll_settings', single: true },
  approval_flow: { table: 'approval_flows' },
};

// [方法, 路徑, 類型, 模式]。模式：update（預設，路徑第一個參數是識別值）、create（識別值從回應取得）、delete
const ROUTES = [
  ['POST', '/employees', 'employee', 'create'], ['PUT', '/employees/:id', 'employee'], ['DELETE', '/employees/:id', 'employee', 'delete'],
  ['PUT', '/employees/:id/terminate', 'employee'], ['PUT', '/employees/:id/department', 'employee'], ['POST', '/employees/:id/reset-password', 'employee'],
  ['PUT', '/accounts/:id', 'account'], ['POST', '/accounts/:id/reset-password', 'account'],
  ['POST', '/departments', 'department', 'create'], ['PUT', '/departments/:id', 'department'], ['DELETE', '/departments/:id', 'department', 'delete'],
  ['POST', '/leave-applications', 'leave_application', 'create'], ['PUT', '/leave-applications/:id/status', 'leave_application'], ['POST', '/leave-applications/:id/attachment', 'leave_application'],
  ['POST', '/overtime-applications', 'overtime_application', 'create'], ['PUT', '/overtime-applications/:id/status', 'overtime_application'],
  ['POST', '/punch-requests/correction', 'punch_correction', 'create'], ['POST', '/punch-requests/correction/:id/review', 'punch_correction'],
  ['POST', '/punch-requests/outing', 'outing', 'create'], ['POST', '/punch-requests/outing/:id/review', 'outing'],
  ['POST', '/attendance/punch/events/:id/void', 'punch_event'],
  ['PUT', '/leave-balances/:id', 'leave_balance'], ['PUT', '/leave-periods/:id', 'leave_period'], ['POST', '/leave-periods/:id/settle', 'leave_period'],
  ['POST', '/leave-grants', 'leave_grant', 'create'], ['DELETE', '/leave-grants/:id', 'leave_grant', 'delete'],
  ['POST', '/employees/:employeeId/compensation', 'compensation', 'create'], ['PUT', '/compensation/:id', 'compensation'], ['DELETE', '/compensation/:id', 'compensation', 'delete'],
  ['POST', '/schedule/shift-types', 'shift_type', 'create'], ['PUT', '/schedule/shift-types/:id', 'shift_type'], ['DELETE', '/schedule/shift-types/:id', 'shift_type', 'delete'],
  ['POST', '/holidays', 'holiday', 'create'], ['DELETE', '/holidays/:id', 'holiday', 'delete'],
  ['POST', '/seniority-benefits/rules', 'seniority_rule', 'create'], ['PUT', '/seniority-benefits/rules/:id', 'seniority_rule'], ['DELETE', '/seniority-benefits/rules/:id', 'seniority_rule', 'delete'],
  ['POST', '/holiday-benefits/rules', 'holiday_benefit_rule', 'create'], ['PUT', '/holiday-benefits/rules/:id', 'holiday_benefit_rule'], ['DELETE', '/holiday-benefits/rules/:id', 'holiday_benefit_rule', 'delete'],
  ['POST', '/holiday-benefits/records', 'holiday_benefit_record', 'create'], ['PUT', '/holiday-benefits/records/:id', 'holiday_benefit_record'], ['DELETE', '/holiday-benefits/records/:id', 'holiday_benefit_record', 'delete'],
  ['PUT', '/payroll/records/leave/:id', 'leave_application'], ['DELETE', '/payroll/records/leave/:id', 'leave_application', 'delete'], ['PUT', '/payroll/records/overtime/:id', 'overtime_application'], ['DELETE', '/payroll/records/overtime/:id', 'overtime_application', 'delete'],
  ['POST', '/attendance/records', 'attendance_record', 'create'], ['PUT', '/attendance/records/:id', 'attendance_record'], ['POST', '/attendance/records/:id/restore', 'attendance_record'], ['DELETE', '/attendance/records/:id', 'attendance_record', 'delete'],
  ['POST', '/attendance/grace-rules', 'late_grace_rule', 'create'], ['PUT', '/attendance/grace-rules/:id', 'late_grace_rule'], ['DELETE', '/attendance/grace-rules/:id', 'late_grace_rule', 'delete'],
  ['POST', '/payroll/adjustments', 'payroll_adjustment', 'create'], ['PUT', '/payroll/adjustments/:id', 'payroll_adjustment'], ['DELETE', '/payroll/adjustments/:id', 'payroll_adjustment', 'delete'],
  ['POST', '/payroll/allowance-rules', 'allowance_rule', 'create'], ['PUT', '/payroll/allowance-rules/:id', 'allowance_rule'], ['DELETE', '/payroll/allowance-rules/:id', 'allowance_rule', 'delete'],
  ['PUT', '/settings/approval', 'approval_settings'], ['PUT', '/settings/notifications', 'notification_settings'], ['PUT', '/settings/backup', 'backup_settings'],
  ['PUT', '/attendance/settings', 'attendance_settings'],
  ['POST', '/approval-flows', 'approval_flow', 'create'], ['PUT', '/approval-flows/:id', 'approval_flow'], ['DELETE', '/approval-flows/:id', 'approval_flow', 'delete'], ['PUT', '/payroll/settings', 'payroll_settings'],
].map(([method, path, type, mode = 'update']) => ({
  method, type, mode, re: new RegExp(`^${path.replace(/:[A-Za-z]+/g, '([^/]+)')}/?$`),
}));

export const ENTITY_TYPES = Object.keys(ENTITIES);

async function load(pool, entity, id) {
  const sql = entity.single ? `SELECT * FROM ${entity.table} WHERE id = 1` : `SELECT * FROM ${entity.table} WHERE ${entity.by ?? 'id'} = ?`;
  const [rows] = await pool.execute(sql, entity.single ? [] : [id]);
  return rows[0] ?? null;
}

const text = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const s = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > MAX_VALUE ? `${s.slice(0, MAX_VALUE)}…` : s;
};

export function diffRows(before, after) {
  const changes = [];
  for (const field of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
    if (IGNORED_FIELDS.has(field) || Buffer.isBuffer(before?.[field]) || Buffer.isBuffer(after?.[field])) continue;
    const a = text(before?.[field]);
    const b = text(after?.[field]);
    if (a === b) continue;
    changes.push(SECRET_RE.test(field) ? { field, secret: true } : { field, before: a, after: b });
  }
  return changes;
}

// 在路由執行前呼叫；回傳 null 表示這個請求不追蹤。回傳的 finish() 在回應完成後取得明細
export async function trackChanges(pool, req, res) {
  const route = ROUTES.find((r) => r.method === req.method && r.re.test(req.path));
  if (!route) return null;
  const entity = ENTITIES[route.type];
  const param = entity.single ? 1 : route.mode === 'create' ? null : decodeURIComponent(route.re.exec(req.path)[1]);
  const safeLoad = (id) => load(pool, entity, id).catch((error) => {
    console.error('讀取變更明細失敗：', error.message);
    return null;
  });
  const before = param === null ? null : await safeLoad(param);

  let responseBody = null;
  if (route.mode === 'create') {
    const originalJson = res.json.bind(res);
    res.json = (body) => { responseBody = body; return originalJson(body); };
  }

  return async (success) => {
    let after = null;
    if (success && route.mode !== 'delete') {
      const id = route.mode === 'create' ? responseBody?.id : param;
      if (id !== undefined && id !== null) after = await safeLoad(id);
    }
    const row = after ?? before;
    const changes = !success ? [] : route.mode === 'delete' ? diffRows(before, null) : diffRows(before, after);
    // 找不到資料列（例如操作失敗且原本就不存在）時，至少保留網址上的識別值
    const entityId = entity.single ? '1' : row ? (entity.key ? entity.key(row) : row.id) : param;
    return {
      entityType: route.type,
      entityId: entityId === null || entityId === undefined ? null : String(entityId),
      employeeId: row && entity.employee ? entity.employee(row) ?? null : null,
      changes: changes.length ? changes : null,
    };
  };
}
