// 系統操作紀錄：誰、什麼時候、從哪個 IP、做了什麼、成功或失敗。
//   * 登入成功／失敗由登入端點明確記錄（見 logAudit）
//   * 登入後所有「新增、修改、刪除」類的請求由 auditMiddleware 自動記錄（不用每個路由各自處理）
//   * 少數敏感的查詢（薪資結算、薪資匯出、員工薪資）也會記錄
//   * 主要資料（員工、帳號、申請、假期額度、薪資紀錄、設定等）另記「修改前／修改後」的欄位值（見 auditChanges.js），
//     其中包含個資與薪資；密碼與金鑰只記「已變更」。請求內容本身不記錄
//   * 只能新增、不能修改；超過保留期限（預設 2 年）的紀錄每天自動清理
//   * 寫入失敗不影響主要操作
// 查詢與匯出只有 admin 可用。

import { trackChanges, ENTITY_TYPES } from './auditChanges.js';
import { translate, languageOf } from './i18n/translate.js';

export const AUDIT_RETENTION_DAYS = Math.max(30, Number(process.env.AUDIT_RETENTION_DAYS) || 730);

const CATEGORIES = ['login', 'account', 'employee', 'leave', 'schedule', 'attendance', 'payroll', 'settings', 'other'];

// 路由 → [分類, 說明]。key 是「方法 + 路由樣式」；沒列到的路由會依路徑第一段歸類、說明用路由本身
const CATALOG = {
  'PUT /auth/change-password': ['account', '修改自己的密碼'],
  'PUT /accounts/:id': ['account', '變更帳號角色或啟用狀態'],
  'PUT /accounts/:id/login-alias': ['account', '設定或清除登入簡稱'],
  'POST /accounts/:id/reset-password': ['account', '重設帳號密碼'],
  'POST /employees/:id/reset-password': ['account', '重設員工登入密碼'],

  'POST /departments': ['employee', '新增部門'],
  'PUT /departments/:id': ['employee', '修改部門'],
  'DELETE /departments/:id': ['employee', '刪除部門'],
  'POST /employees': ['employee', '新增員工'],
  'POST /employees/import': ['employee', '批次匯入員工'],
  'PUT /employees/:id': ['employee', '修改員工資料'],
  'DELETE /employees/:id': ['employee', '刪除員工'],
  'PUT /employees/:id/terminate': ['employee', '員工離職／復職'],
  'PUT /employees/:id/department': ['employee', '調整員工部門'],

  'POST /leave-types': ['leave', '新增假別'],
  'PUT /leave-types/:id/limit': ['leave', '修改假別每年上限'],
  'POST /leave-grants': ['leave', '新增假別核給'],
  'DELETE /leave-grants/:id': ['leave', '刪除假別核給'],
  'POST /leave-applications': ['leave', '送出請假申請'],
  'POST /leave-applications/:id/attachment': ['leave', '上傳請假附件'],
  'PUT /leave-applications/:id/status': ['leave', '審核請假申請'],
  'PUT /leave-balances/:employeeId': ['leave', '調整假期餘額'],
  'POST /leave-balances/recalculate': ['leave', '重新計算假期餘額'],
  'PUT /leave-periods/:id': ['leave', '調整特休週年期間'],
  'POST /leave-periods/:id/settle': ['leave', '特休結算'],
  'POST /leaves/import': ['leave', '批次匯入請假'],
  'POST /overtime-applications': ['leave', '送出加班申請'],
  'PUT /overtime-applications/:id/status': ['leave', '審核加班申請'],
  'POST /comp-time-grants/:id/settle': ['leave', '補休結算'],
  'POST /comp-time-grants': ['leave', '手動核給補休'],
  'PUT /attendance/grace-settings': ['attendance', '修改外出打卡寬限設定'],
  'PUT /attendance/fill-no-punch-settings': ['attendance', '修改「整天未打卡自動補」開關'],
  'PUT /settings/sjdc-schedule': ['settings', '修改班表同步到筋斗雲的設定'],
  'POST /schedule/sjdc/push': ['schedule', '同步班表到筋斗雲'],
  'PUT /settings/sjdc-cloud': ['settings', '修改筋斗雲連線設定'],
  'POST /settings/sjdc-cloud/test': ['settings', '測試筋斗雲連線'],
  'POST /attendance/sjdc/preview': ['attendance', '從筋斗雲取回考勤（預覽）'],
  'POST /attendance/sjdc/confirm': ['attendance', '從筋斗雲匯入考勤'],
  'POST /attendance/fill-no-punch': ['attendance', '補齊整天未打卡的上班日'],
  'PUT /settings/login': ['settings', '修改登入方式（是否僅單一登入）'],
  'PUT /permissions/overrides': ['account', '調整權限對照表（收回或還原功能）'],
  'PUT /attendance/must-leave-settings': ['attendance', '修改「幾點後到班需請假」設定'],
  'POST /payroll/snapshots/:month/publish': ['payroll', '發布薪資單'],
  'POST /payroll/snapshots/:month/unpublish': ['payroll', '撤回薪資單'],
  'POST /my-payslips/unlock': ['payroll', '驗證身分以查看薪資單'],
  'POST /my-payslips/:month/open': ['payroll', '查看薪資單'],
  'PUT /leave-types/:id/category': ['leave', '修改假別分類'],
  'PUT /my-attendance/explanations': ['attendance', '填寫考勤異常說明'],
  'PUT /my-attendance/explanations-batch': ['attendance', '批次填寫考勤異常說明'],
  'POST /attendance-confirmations/verify-batch': ['attendance', '批次核對完成考勤確認'],
  'POST /attendance-confirmations/:employeeId/review-batch': ['attendance', '批次核對考勤異常說明'],
  'POST /my-attendance/:month/confirm': ['attendance', '確認本月考勤'],
  'DELETE /my-attendance/:month/confirm': ['attendance', '取消確認考勤'],
  'PUT /attendance-confirmations/:employeeId/explanations/:date': ['attendance', '核對考勤異常說明'],
  'POST /attendance-confirmations/:employeeId/:month/verify': ['attendance', '考勤確認核對完成'],
  'POST /attendance-confirmations/:employeeId/:month/force-verify': ['attendance', '員工逾期未確認，由人資完成考勤核對'],
  'POST /attendance-confirmations/:employeeId/:month/reopen': ['attendance', '重新開放考勤確認'],
  'POST /attendance-confirmations/remind': ['attendance', '寄送考勤確認提醒'],
  'PUT /attendance-confirm-settings': ['attendance', '修改考勤確認設定'],
  'POST /my-attendance/corrections': ['attendance', '提出考勤更正申請'],
  'DELETE /my-attendance/corrections/:id': ['attendance', '取消考勤更正申請'],
  'POST /attendance-confirmations/corrections/:id/approve': ['attendance', '核可考勤更正申請'],
  'POST /attendance-confirmations/corrections/:id/reject': ['attendance', '駁回考勤更正申請'],
  'DELETE /comp-time-grants/:id': ['leave', '刪除手動核給的補休'],

  'POST /schedule/shift-types': ['schedule', '新增班別'],
  'PUT /schedule/shift-types/:id': ['schedule', '修改班別'],
  'DELETE /schedule/shift-types/:id': ['schedule', '刪除班別'],
  'PUT /schedule/cells': ['schedule', '儲存班表格子'],
  'POST /schedule/fill': ['schedule', '快速填入班表'],
  'POST /schedule/pattern': ['schedule', '輪替預排'],
  'POST /schedule/coverage': ['schedule', '依需求人數自動排班'],
  'POST /schedule/duty': ['schedule', '值班輪替排班'],
  'POST /schedule/clear-unpublished': ['schedule', '清空未發布的班表'],
  'POST /schedule/publish': ['schedule', '發布班表'],

  'POST /attendance/import': ['attendance', '匯入考勤紀錄'],
  'POST /attendance/punch/events/:id/void': ['attendance', '作廢打卡紀錄'],
  'POST /attendance/punch/correction': ['attendance', '補登打卡'],
  'PUT /attendance/settings': ['attendance', '修改打卡設定'],
  'POST /attendance/devices/:id/:action(approve|revoke)': ['attendance', '核准／撤銷打卡裝置'],
  'PUT /attendance/source': ['attendance', '切換考勤資料來源'],
  'POST /punch-requests/correction': ['attendance', '送出補打卡申請'],
  'POST /punch-requests/correction/:id/review': ['attendance', '審核補打卡申請'],
  'POST /punch-requests/outing': ['attendance', '送出外出申請'],
  'POST /punch-requests/outing/:id/review': ['attendance', '審核外出申請'],
  'POST /attendance/exceptions/run': ['attendance', '執行打卡異常檢查'],

  'POST /checklist-templates': ['employee', '新增到離職清單範本'],
  'PUT /checklist-templates/:id': ['employee', '修改到離職清單範本'],
  'DELETE /checklist-templates/:id': ['employee', '刪除到離職清單範本'],
  'POST /checklist-templates/defaults': ['employee', '載入到離職清單預設範本'],
  'POST /checklists/generate': ['employee', '產生到離職清單'],
  'POST /checklists/:batchId/tasks': ['employee', '新增到離職清單項目'],
  'PUT /checklist-tasks/:id/status': ['employee', '更新到離職清單項目狀態'],
  'DELETE /checklist-tasks/:id': ['employee', '刪除到離職清單項目'],
  'POST /bonus-sheets': ['payroll', '新增績效獎金表'],
  'PUT /bonus-sheets/:id': ['payroll', '修改績效獎金表'],
  'DELETE /bonus-sheets/:id': ['payroll', '刪除績效獎金表'],
  'POST /bonus-sheets/:id/rows': ['payroll', '績效獎金表加入人員'],
  'PUT /bonus-sheets/:id/rows/:employeeId': ['payroll', '修改績效獎金評比或額外獎勵'],
  'DELETE /bonus-sheets/:id/rows/:employeeId': ['payroll', '績效獎金表移除人員'],
  'POST /attendance-explanation-options': ['attendance', '新增異常說明選項'],
  'PUT /attendance-explanation-options/order': ['attendance', '調整異常說明選項順序'],
  'PUT /attendance-explanation-options/:id': ['attendance', '修改異常說明選項'],
  'POST /bonus-sheets/:id/submit': ['payroll', '績效獎金送審'],
  'POST /bonus-sheets/:id/withdraw': ['payroll', '績效獎金取消送審'],
  'POST /bonus-sheets/:id/return': ['payroll', '績效獎金退回'],
  'POST /bonus-sheets/:id/approve': ['payroll', '核定績效獎金'],
  'POST /bonus-sheets/:id/reopen': ['payroll', '取消核定績效獎金'],
  'POST /training-courses': ['employee', '新增教育訓練課程'],
  'PUT /training-courses/:id': ['employee', '修改教育訓練課程'],
  'DELETE /training-courses/:id': ['employee', '刪除教育訓練課程'],
  'POST /training-records/batch': ['employee', '登錄教育訓練紀錄'],
  'PUT /training-records/:id': ['employee', '修改教育訓練紀錄'],
  'DELETE /training-records/:id': ['employee', '刪除教育訓練紀錄'],
  'POST /training-records/:id/attachment': ['employee', '上傳教育訓練證書'],
  'DELETE /training-records/:id/attachment': ['employee', '移除教育訓練證書'],
  'PUT /asset-source/settings': ['settings', '修改資產來源設定'],
  'POST /asset-source/test': ['settings', '測試資產來源連線'],
  'POST /employee-documents': ['employee', '新增合約與證照'],
  'PUT /employee-documents/:id': ['employee', '修改合約與證照'],
  'DELETE /employee-documents/:id': ['employee', '刪除合約與證照'],
  'POST /employee-documents/:id/resolve': ['employee', '標記合約與證照已處理'],
  'POST /employee-documents/:id/reopen': ['employee', '取消合約與證照已處理'],
  'POST /employee-documents/:id/attachment': ['employee', '上傳合約與證照附件'],
  'DELETE /employee-documents/:id/attachment': ['employee', '移除合約與證照附件'],
  'POST /seniority-benefits/rules': ['payroll', '新增年資福利規則'],
  'PUT /seniority-benefits/rules/:id': ['payroll', '修改年資福利規則'],
  'DELETE /seniority-benefits/rules/:id': ['payroll', '刪除年資福利規則'],
  'PUT /seniority-benefits/records/:id': ['payroll', '修改年資福利紀錄'],
  'POST /seniority-benefits/check': ['payroll', '執行年資福利檢查'],
  'POST /holiday-benefits/rules': ['payroll', '新增節日福利規則'],
  'PUT /holiday-benefits/rules/:id': ['payroll', '修改節日福利規則'],
  'DELETE /holiday-benefits/rules/:id': ['payroll', '刪除節日福利規則'],
  'POST /holiday-benefits/records': ['payroll', '新增節日福利紀錄'],
  'PUT /holiday-benefits/records/:id': ['payroll', '修改節日福利紀錄'],
  'DELETE /holiday-benefits/records/:id': ['payroll', '刪除節日福利紀錄'],
  'POST /holiday-benefits/check': ['payroll', '執行節日福利檢查'],
  'POST /employees/:employeeId/compensation': ['payroll', '新增員工薪資紀錄'],
  'PUT /compensation/:id': ['payroll', '修改員工薪資紀錄'],
  'DELETE /compensation/:id': ['payroll', '刪除員工薪資紀錄'],
  'PUT /payroll/settings': ['payroll', '修改計薪設定'],
  'POST /payroll/overtime-rules/import': ['payroll', '匯入加班費規則'],
  'PUT /payroll/leave-deductions': ['payroll', '修改請假扣薪設定'],
  'POST /payroll/leave-deductions/prefill': ['payroll', '帶入請假扣薪預設'],
  'POST /payroll/records/leave': ['payroll', '在試算明細新增請假'],
  'PUT /payroll/records/leave/:id': ['payroll', '在試算明細修改請假'],
  'DELETE /payroll/records/leave/:id': ['payroll', '在試算明細刪除請假'],
  'POST /payroll/records/overtime': ['payroll', '在試算明細新增加班'],
  'PUT /payroll/records/overtime/:id': ['payroll', '在試算明細修改加班'],
  'DELETE /payroll/records/overtime/:id': ['payroll', '在試算明細刪除加班'],
  'POST /payroll/snapshots/:month/submit': ['payroll', '送出薪資覆核'],
  'POST /payroll/snapshots/:month/withdraw': ['payroll', '取消薪資送審'],
  'POST /payroll/snapshots/:month/approve': ['payroll', '薪資覆核通過並鎖定'],
  'POST /payroll/snapshots/:month/return': ['payroll', '退回薪資覆核'],
  'PUT /payroll/review-settings': ['payroll', '修改薪資覆核設定'],
  'POST /payroll/adjustments': ['payroll', '新增薪資加扣項'],
  'PUT /payroll/adjustments/:id': ['payroll', '修改薪資加扣項'],
  'DELETE /payroll/adjustments/:id': ['payroll', '刪除薪資加扣項'],
  'PUT /payroll/late-overrides': ['payroll', '修改遲到時數'],
  'PUT /payroll/work-hours': ['payroll', '修改時薪人員工時'],
  'POST /leave-balances/reconcile/apply': ['leave', '依請假紀錄核對假別餘額'],
  'POST /attendance/grace-rules': ['attendance', '新增遲到寬限規則'],
  'PUT /attendance/grace-rules/:id': ['attendance', '修改遲到寬限規則'],
  'DELETE /attendance/grace-rules/:id': ['attendance', '刪除遲到寬限規則'],
  'POST /attendance/records': ['attendance', '新增考勤紀錄'],
  'PUT /attendance/records/:id': ['attendance', '修改考勤紀錄'],
  'POST /attendance/records/:id/restore': ['attendance', '還原考勤紀錄'],
  'DELETE /attendance/records/:id': ['attendance', '刪除考勤紀錄'],
  'POST /attendance-accounts/apply': ['employee', '批次設定考勤帳號'],
  'PUT /employees/:employeeId/attendance-account': ['employee', '修改員工考勤帳號'],
  'POST /payroll/adjustment-columns': ['payroll', '新增本月加扣項欄位'],
  'POST /payroll/adjustment-columns/copy': ['payroll', '沿用上月加扣項欄位'],
  'DELETE /payroll/adjustment-columns': ['payroll', '刪除本月加扣項欄位'],
  'PUT /payroll/adjustment-cells': ['payroll', '修改本月加扣項金額'],
  'POST /payroll/allowance-rules': ['payroll', '新增津貼規則'],
  'PUT /payroll/allowance-rules/:id': ['payroll', '修改津貼規則'],
  'DELETE /payroll/allowance-rules/:id': ['payroll', '刪除津貼規則'],
  'POST /payroll/rates/import': ['payroll', '匯入勞健保費率'],
  'POST /payroll/brackets/import': ['payroll', '匯入投保級距'],
  'POST /payroll/snapshots': ['payroll', '產生薪資結算'],
  'POST /payroll/snapshots/:month/lock': ['payroll', '鎖定薪資結算'],
  'POST /payroll/snapshots/:month/unlock': ['payroll', '解除鎖定薪資結算'],
  'DELETE /payroll/snapshots/:month': ['payroll', '刪除薪資結算'],
  // 敏感查詢
  'GET /payroll/snapshots/:month': ['payroll', '查看薪資結算明細'],
  'GET /payroll/snapshots/:month/export': ['payroll', '匯出薪資結算'],
  'GET /employees/:employeeId/compensation': ['payroll', '查看員工薪資紀錄'],

  'PUT /settings/approval': ['settings', '修改簽核設定（最終簽核者）'],
  'PUT /settings/backup': ['settings', '修改備份設定'],
  'POST /payroll/rates/official-import': ['payroll', '從官方開放資料匯入保險費率'],
  'POST /payroll/brackets/official-import': ['payroll', '從官方開放資料匯入投保級距'],
  'POST /approval-flows': ['settings', '新增簽核流程'],
  'PUT /approval-flows/:id': ['settings', '修改簽核流程'],
  'DELETE /approval-flows/:id': ['settings', '刪除簽核流程'],
  'POST /approvals/:kind/:id': ['leave', '簽核（多層流程）'],
  'POST /settings/backup/action': ['settings', '測試備份連線或立即備份'],
  'POST /settings/backup/files/:name/download': ['settings', '下載備份檔'],
  'PUT /my-payslips/pdf-password': ['account', '設定薪資單 PDF 密碼'],
  'DELETE /my-payslips/pdf-password': ['account', '清除薪資單 PDF 密碼'],
  'PUT /payslip-mail/settings': ['settings', '修改薪資單 email 寄送設定'],
  'POST /attendance/door-import': ['attendance', '門禁考勤匯入'],
  'PUT /attendance/flex-settings': ['attendance', '修改彈性工時規則'],
  'PUT /attendance/flex-employees': ['attendance', '設定適用彈性工時的人員'],
  'POST /imports/:kind': ['leave', '通用匯入（請假、加班、已用結餘）'],
  'POST /import-batches/:id/revert': ['leave', '整批還原匯入'],
  'DELETE /attendance/door-import/aliases/:id': ['attendance', '刪除門禁員工對應'],
  'POST /payslip-mail/test': ['payroll', '寄送薪資單 PDF 測試信'],
  'POST /payslip-mail/:month/send': ['payroll', '以 email 寄送加密 PDF 薪資單'],
  'PUT /settings/notifications': ['settings', '修改通知設定'],
  'POST /settings/notifications/test': ['settings', '發送測試通知'],
  'POST /holidays': ['settings', '新增假日'],
  'POST /holidays/sync': ['settings', '同步假日行事曆'],
  'POST /holidays/import': ['settings', '匯入假日'],
  'DELETE /holidays/:id': ['settings', '刪除假日'],
  'PUT /branding/favicon': ['settings', '更新分頁圖示'],
  'PUT /branding/title': ['settings', '更新分頁標題'],
  'DELETE /branding/favicon': ['settings', '還原預設分頁圖示'],
  'GET /audit-logs/export': ['settings', '匯出系統操作紀錄'],
};

// 這些雖然是 POST，但只是試算、預覽或打卡本身（已有專屬紀錄），不記錄
const IGNORED = new Set([
  'POST /schedule/preview', 'POST /approval-flows/preview', 'POST /payroll/brackets/official-preview', 'POST /payroll/rates/official-preview', 'POST /schedule/excel-preview', 'POST /payroll/overtime-rules/template', 'POST /attendance/punch',
]);

const FIRST_SEGMENT_CATEGORY = {
  employees: 'employee', 'employee-documents': 'employee', 'bonus-sheets': 'payroll', 'training-courses': 'employee', 'training-records': 'employee', checklists: 'employee', 'checklist-templates': 'employee', 'checklist-tasks': 'employee', departments: 'employee', 'leave-types': 'leave', 'leave-grants': 'leave', 'leave-applications': 'leave', 'leave-balances': 'leave',
  'leave-periods': 'leave', 'my-attendance': 'attendance', 'attendance-confirmations': 'attendance', 'attendance-confirm-settings': 'attendance', leaves: 'leave', 'overtime-applications': 'leave', 'comp-time-grants': 'leave', schedule: 'schedule',
  attendance: 'attendance', 'punch-requests': 'attendance', payroll: 'payroll', compensation: 'payroll', 'seniority-benefits': 'payroll',
  'holiday-benefits': 'payroll', settings: 'settings', 'asset-source': 'settings', branding: 'settings', holidays: 'settings', accounts: 'account', auth: 'account',
};

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const cut = (v, n) => (v == null ? null : String(v).slice(0, n));

export async function ensureAuditSchema(pool) {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      actorUsername VARCHAR(100) NULL,
      actorRole VARCHAR(20) NULL,
      category VARCHAR(20) NOT NULL,
      action VARCHAR(150) NOT NULL,
      summary VARCHAR(500) NOT NULL,
      targetId VARCHAR(100) NULL,
      statusCode SMALLINT NULL,
      success BOOLEAN NOT NULL DEFAULT TRUE,
      ip VARCHAR(64) NULL,
      userAgent VARCHAR(255) NULL,
      INDEX idx_audit_created (created_at),
      INDEX idx_audit_actor (actorUsername),
      INDEX idx_audit_category (category)
    )`);
  // 第二階段：修改前後明細與歷程查詢
  for (const column of ['entityType VARCHAR(40) NULL', 'entityId VARCHAR(100) NULL', 'employeeId VARCHAR(50) NULL', 'changes MEDIUMTEXT NULL']) {
    await pool.execute(`ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS ${column}`);
  }
  await pool.execute('ALTER TABLE audit_logs ADD INDEX IF NOT EXISTS idx_audit_entity (entityType, entityId)');
  await pool.execute('ALTER TABLE audit_logs ADD INDEX IF NOT EXISTS idx_audit_employee (employeeId)');
}

// 寫一筆紀錄；失敗只印出錯誤，不丟出
export async function logAudit(pool, req, entry) {
  try {
    await pool.execute(
      `INSERT INTO audit_logs (actorUsername, actorRole, category, action, summary, targetId, statusCode, success, ip, userAgent,
         entityType, entityId, employeeId, changes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        cut(entry.actorUsername ?? req.user?.username, 100), cut(entry.actorRole ?? req.user?.role, 20),
        CATEGORIES.includes(entry.category) ? entry.category : 'other', cut(entry.action, 150), cut(entry.summary, 500) ?? '',
        cut(entry.targetId, 100), entry.statusCode ?? null, entry.success !== false,
        cut(req.ip, 64), cut(req.headers?.['user-agent'], 255),
        entry.entityType ?? null, cut(entry.entityId, 100), cut(entry.employeeId, 50), entry.changes ? JSON.stringify(entry.changes) : null,
      ]
    );
  } catch (error) {
    console.error('寫入系統操作紀錄失敗：', error.message);
  }
}

// 登入後的 api 路由自動記錄。放在驗證之後（才知道是誰）、路由之前
export function auditMiddleware(pool) {
  return async (req, res, next) => {
    const track = await trackChanges(pool, req, res).catch((error) => {
      console.error('追蹤資料變更失敗：', error.message);
      return null;
    });
    res.on('finish', async () => {
      const routePath = req.route?.path;
      if (typeof routePath !== 'string') return;
      const key = `${req.method} ${routePath}`;
      if (IGNORED.has(key)) return;
      const known = CATALOG[key];
      if (!known && !WRITE_METHODS.has(req.method)) return; // 查詢只記錄名單內的敏感項目
      const first = routePath.split('/').filter(Boolean)[0];
      const category = known?.[0] ?? FIRST_SEGMENT_CATEGORY[first] ?? 'other';
      const label = known?.[1] ?? key;

      const params = Object.values(req.params ?? {}).filter((v) => typeof v === 'string' && !['approve', 'revoke'].includes(v));
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const targetId = params[0] ?? (typeof body.employeeId === 'string' ? body.employeeId : null) ?? (typeof body.month === 'string' ? body.month : null);
      const extras = [];
      if (typeof body.from === 'string' && typeof body.to === 'string') extras.push(`${body.from}~${body.to}`);
      if (Array.isArray(body.employeeIds)) extras.push(`${body.employeeIds.length} 人`);
      if (typeof body.department === 'string' && body.department) extras.push(`部門 ${body.department}`);
      const ok = res.statusCode < 400;
      const summary = [label, targetId, extras.length ? `（${extras.join('，')}）` : '', ok ? '' : `失敗（${res.statusCode}）`].filter(Boolean).join(' ');
      const detail = track ? await track(ok).catch((error) => { console.error('整理變更明細失敗：', error.message); return null; }) : null;
      logAudit(pool, req, { category, action: key, summary, targetId, statusCode: res.statusCode, success: ok, ...detail });
    });
    next();
  };
}

export async function purgeOldAuditLogs(pool) {
  try {
    const [r] = await pool.execute('DELETE FROM audit_logs WHERE created_at < DATE_SUB(NOW(), INTERVAL ? DAY)', [AUDIT_RETENTION_DAYS]);
    if (r.affectedRows > 0) console.log(`已清理 ${r.affectedRows} 筆超過 ${AUDIT_RETENTION_DAYS} 天的系統操作紀錄`);
  } catch (error) {
    console.error('清理系統操作紀錄失敗：', error.message);
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const like = (s) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;

function buildFilter(query) {
  const where = [];
  const params = [];
  const from = String(query.from || '');
  const to = String(query.to || '');
  if (DATE_RE.test(from)) { where.push('created_at >= ?'); params.push(`${from} 00:00:00`); }
  if (DATE_RE.test(to)) { where.push('created_at < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(to); }
  const actor = String(query.actor || '').trim();
  if (actor) { where.push('actorUsername LIKE ?'); params.push(like(actor)); }
  const category = String(query.category || '');
  if (CATEGORIES.includes(category)) { where.push('category = ?'); params.push(category); }
  if (query.success === 'true' || query.success === 'false') { where.push('success = ?'); params.push(query.success === 'true'); }
  if (ENTITY_TYPES.includes(query.entityType) && query.entityId) {
    where.push('entityType = ? AND entityId = ?');
    params.push(String(query.entityType), String(query.entityId));
  }
  const employeeId = String(query.employeeId || '').trim();
  if (employeeId) { where.push('employeeId = ?'); params.push(employeeId); }
  const q = String(query.q || '').trim();
  if (q) { where.push('(summary LIKE ? OR targetId LIKE ? OR ip LIKE ?)'); params.push(like(q), like(q), like(q)); }
  return { clause: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // 避免用 Excel 開啟時被當成公式
  return `"${s.replace(/"/g, '""')}"`;
};

// 紀錄以中文儲存，顯示時依畫面語言翻譯：說明＝「動作名稱 對象 （附註） 失敗（代碼）」
function summaryFor(row, lang) {
  if (lang === 'zh-TW') return row.summary;
  const label = CATALOG[row.action]?.[1];
  if (!label || !row.summary.startsWith(label)) return translate(row.summary, lang);
  const rest = row.summary.slice(label.length)
    .replace(/失敗（(\d+)）/, lang === 'ja' ? '失敗（$1）' : 'failed ($1)')
    .replace(/(\d+) 人/, lang === 'ja' ? '$1 人' : '$1 people')
    .replace(/部門 /, lang === 'ja' ? '部門 ' : 'department ')
    .replace(/\s*（/g, ' (').replace(/）/g, ')').replace(/，/g, ', ');
  return translate(label, lang) + rest;
}

const parseChanges = (raw) => {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
};

export function registerAuditRoutes(api, { pool, requireRole }) {
  const adminOnly = requireRole('admin');

  api.get('/audit-logs', adminOnly, async (req, res) => {
    try {
      const pageSize = Math.min(Math.max(Number(req.query.pageSize) || 50, 1), 200);
      const page = Math.max(Number(req.query.page) || 1, 1);
      const { clause, params } = buildFilter(req.query);
      const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM audit_logs ${clause}`, params);
      const [rows] = await pool.query(
        `SELECT id, created_at AS createdAt, actorUsername, actorRole, category, action, summary, targetId, statusCode, success, ip,
           entityType, entityId, employeeId, changes
         FROM audit_logs ${clause} ORDER BY id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params
      );
      const lang = languageOf(req);
      res.json({ rows: rows.map((r) => ({ ...r, summary: summaryFor(r, lang), changes: parseChanges(r.changes) })), total, page, pageSize, retentionDays: AUDIT_RETENTION_DAYS });
    } catch (error) {
      console.error('Error fetching audit logs:', error);
      res.status(500).json({ error: '獲取系統操作紀錄失敗', detail: error.message });
    }
  });

  api.get('/audit-logs/export', adminOnly, async (req, res) => {
    try {
      const { clause, params } = buildFilter(req.query);
      const [rows] = await pool.query(
        `SELECT created_at AS createdAt, actorUsername, actorRole, category, summary, targetId, statusCode, success, ip, changes
         FROM audit_logs ${clause} ORDER BY id DESC LIMIT 20000`, params
      );
      const header = ['時間', '操作者', '角色', '分類', '說明', '對象', '狀態碼', '結果', 'IP', '變更內容'];
      const describe = (changes) => (parseChanges(changes) ?? [])
        .map((c) => (c.secret ? `${c.field}：已變更` : `${c.field}：${c.before ?? '（空白）'} → ${c.after ?? '（空白）'}`)).join('；');
      const lines = [header, ...rows.map((r) => [r.createdAt, r.actorUsername, r.actorRole, r.category, r.summary, r.targetId, r.statusCode, r.success ? '成功' : '失敗', r.ip, describe(r.changes)])]
        .map((r) => r.map(csvCell).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="audit-logs.csv"');
      res.send(`﻿${lines.join('\r\n')}`);
    } catch (error) {
      console.error('Error exporting audit logs:', error);
      res.status(500).json({ error: '匯出系統操作紀錄失敗', detail: error.message });
    }
  });
}
