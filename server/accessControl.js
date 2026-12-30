// 簽核與部門權限。
//
// 審核規則（請假、加班、補卡、公出）：
//   1. 任何人都不能審核自己的申請（例外：身為管理員的最終簽核者，或尚未設定最終簽核者時的管理員，沒有更高的人可簽）
//   2. 管理員（admin）與主管（manager）的申請，由最終簽核者審核
//   3. 最終簽核者自己的申請，由其他管理員審核
//   4. 其他人的申請：管理員、HR、最終簽核者可審；主管只能審同部門
//   尚未設定最終簽核者時，第 2 項改由其他管理員審核，避免申請卡住
//   代理簽核者：在指定的代理期間內，或最終簽核者當天有已核准的請假時，可行使最終簽核者的審核權限
//
// 主管（manager 且不是最終簽核者）只能查看與處理同部門的資料。
// 資料欄位與程式內的名稱沿用 generalManager／gm，指的就是最終簽核者（不一定是總經理）。

const STAFF_ROLES = ['admin', 'hr', 'manager'];
const ROLE_RANK = { admin: 4, hr: 3, manager: 2, employee: 1 };

export class AccessError extends Error {
  constructor(message, status = 403, code = 'FORBIDDEN') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const REVIEW_BLOCK_MESSAGES = {
  self: '不能審核自己的申請',
  gm_application: '最終簽核者的申請需由其他管理員審核',
  needs_gm: '管理員與主管的申請需由最終簽核者審核',
  needs_admin: '尚未設定最終簽核者，管理員與主管的申請需由管理員審核',
  other_department: '主管只能審核同部門員工的申請',
  not_staff: '權限不足',
  not_your_step: '目前這一關不是由您簽核',
};

export async function ensureApprovalSchema(pool) {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS approval_settings (
      id TINYINT PRIMARY KEY,
      generalManagerEmployeeId VARCHAR(50) NULL,
      updatedBy VARCHAR(100) NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
  for (const column of ['deputyEmployeeId VARCHAR(50) NULL', 'deputyFrom DATE NULL', 'deputyTo DATE NULL', 'reminderDays INT NOT NULL DEFAULT 3', 'lastReminderDate DATE NULL']) {
    await pool.execute(`ALTER TABLE approval_settings ADD COLUMN IF NOT EXISTS ${column}`);
  }
}

// 可以擔任最終簽核者的人：在職、有啟用中的管理端帳號（否則進不了審核畫面）
async function listGmCandidates(pool) {
  const [rows] = await pool.execute(
    `SELECT e.employeeId, e.name, e.department, u.role FROM employees e
     JOIN users u ON u.employee_id = e.employeeId AND u.active = TRUE
     WHERE e.active = TRUE AND u.role IN ('admin', 'hr', 'manager') ORDER BY e.employeeId`
  );
  return rows;
}

async function getStoredSettings(pool) {
  const [rows] = await pool.execute('SELECT * FROM approval_settings WHERE id = 1');
  return rows[0] ?? {};
}

// 目前有效的最終簽核者與代理人；設定的人已離職、停用或被改成一般員工時視為未設定
export async function getApprovalConfig(pool) {
  const stored = await getStoredSettings(pool);
  const candidates = stored.generalManagerEmployeeId || stored.deputyEmployeeId ? await listGmCandidates(pool) : [];
  const valid = (id) => (id && candidates.some((c) => c.employeeId === id) ? id : null);
  const gmId = valid(stored.generalManagerEmployeeId);
  let deputyId = gmId ? valid(stored.deputyEmployeeId) : null;
  if (deputyId === gmId) deputyId = null;
  let deputyActive = false;
  if (deputyId) {
    const [[row]] = await pool.execute(
      `SELECT IFNULL((SELECT CURDATE() BETWEEN deputyFrom AND deputyTo FROM approval_settings WHERE id = 1), 0) AS inPeriod,
              EXISTS(SELECT 1 FROM leave_applications WHERE employeeId = ? AND status = 'approved' AND CURDATE() BETWEEN startDate AND endDate) AS gmOnLeave`,
      [gmId]
    );
    deputyActive = !!Number(row.inPeriod) || !!Number(row.gmOnLeave);
  }
  return { gmId, deputyId, deputyActive };
}

// 登入者目前的權限範圍。員工編號與部門每次從資料庫讀，不用 token 裡的舊值
//   limitedManager：只能「管理與修改」同部門資料的主管
//   restricted：只能「查看」同部門資料（代理簽核期間的主管要看得到全公司的申請，但管理權限不變）
export async function getScope(pool, user) {
  const [rows] = await pool.execute(
    `SELECT u.employee_id AS employeeId, e.department FROM users u
     LEFT JOIN employees e ON e.employeeId = u.employee_id WHERE u.id = ?`, [user.sub]
  );
  const employeeId = rows[0]?.employeeId ?? null;
  const department = rows[0]?.department || null;
  const { gmId, deputyId, deputyActive } = await getApprovalConfig(pool);
  const isGm = !!gmId && employeeId === gmId;
  const isDeputy = deputyActive && employeeId === deputyId;
  const limitedManager = user.role === 'manager' && !isGm;
  const restricted = limitedManager && !isDeputy;
  let allowed = null; // 只有受限的主管需要
  if (limitedManager) {
    allowed = new Set();
    if (department) {
      const [members] = await pool.execute('SELECT employeeId FROM employees WHERE department = ?', [department]);
      for (const m of members) allowed.add(m.employeeId);
    }
    if (employeeId) allowed.add(employeeId); // 沒有部門的主管至少看得到自己
  }
  return { role: user.role, employeeId, department, gmId, deputyId, isGm, isDeputy, limitedManager, restricted, allowed };
}

// 回傳 null 表示可以審核，否則回傳原因代碼
export function reviewBlock(scope, applicant) {
  if (!STAFF_ROLES.includes(scope.role)) return 'not_staff';
  if (scope.employeeId && applicant.employeeId === scope.employeeId && !(scope.role === 'admin' && (scope.isGm || !scope.gmId))) return 'self';
  if (scope.gmId && applicant.employeeId === scope.gmId) return scope.role === 'admin' ? null : 'gm_application';
  if (applicant.role === 'admin' || applicant.role === 'manager') {
    if (scope.gmId) return scope.isGm || scope.isDeputy ? null : 'needs_gm';
    return scope.role === 'admin' ? null : 'needs_admin';
  }
  if (scope.isGm || scope.isDeputy || scope.role === 'admin' || scope.role === 'hr') return null;
  return scope.department && applicant.department === scope.department ? null : 'other_department';
}

// employeeId -> { employeeId, department, role }；一人多個帳號時取權限最高的角色
export async function loadApplicants(pool, employeeIds) {
  const map = new Map(employeeIds.map((id) => [id, { employeeId: id, department: null, role: 'employee' }]));
  if (map.size === 0) return map;
  const [rows] = await pool.query(
    `SELECT e.employeeId, e.department, u.role FROM employees e
     LEFT JOIN users u ON u.employee_id = e.employeeId AND u.active = TRUE WHERE e.employeeId IN (?)`, [[...map.keys()]]
  );
  for (const row of rows) {
    const entry = map.get(row.employeeId);
    if (!entry) continue;
    entry.department = row.department;
    if ((ROLE_RANK[row.role] ?? 0) > ROLE_RANK[entry.role]) entry.role = row.role;
  }
  return map;
}

export async function assertCanReview(pool, user, applicantEmployeeId) {
  const scope = await getScope(pool, user);
  const applicants = await loadApplicants(pool, [applicantEmployeeId]);
  const block = reviewBlock(scope, applicants.get(applicantEmployeeId));
  if (block) throw new AccessError(REVIEW_BLOCK_MESSAGES[block], 403, `REVIEW_${block.toUpperCase()}`);
}

// 在申請清單附上目前登入者能不能審核，讓畫面直接說明原因而不是按了才被拒絕
export async function annotateReviewable(pool, user, rows) {
  if (!STAFF_ROLES.includes(user.role)) return rows;
  const scope = await getScope(pool, user);
  const applicants = await loadApplicants(pool, [...new Set(rows.map((r) => r.employeeId))]);
  return rows.map((row) => {
    const block = reviewBlock(scope, applicants.get(row.employeeId));
    return { ...row, reviewable: !block, reviewBlock: block };
  });
}

// 受限主管只能處理同部門員工；view＝只是查看（代理簽核期間可看全公司）
export async function assertInScope(pool, user, employeeId, { view = false } = {}) {
  if (user.role !== 'manager') return;
  const scope = await getScope(pool, user);
  if ((view ? scope.restricted : scope.limitedManager) && !scope.allowed.has(employeeId)) throw new AccessError('主管只能處理同部門員工的資料');
}

// 調整假別額度、補登打卡這類「直接改資料」的動作：不能改自己的，受限主管限同部門
export async function assertCanAdjust(pool, user, employeeId) {
  const scope = await getScope(pool, user);
  if (scope.employeeId && employeeId === scope.employeeId) throw new AccessError('不能調整自己的資料，請由其他管理人員處理', 403, 'SELF_ADJUST');
  if (scope.limitedManager && !scope.allowed.has(employeeId)) throw new AccessError('主管只能處理同部門員工的資料');
}

// 非管理員對某位員工做管理動作時被擋下的原因（null＝可以）
function manageBlock(scope, target, sensitive) {
  if (scope.role === 'admin') return null;
  const isSelf = !!scope.employeeId && target.employeeId === scope.employeeId;
  if (scope.limitedManager) {
    if (isSelf) return '主管不能修改自己的員工資料，請洽 HR';
    if (!scope.allowed.has(target.employeeId)) return '主管只能管理同部門員工';
    if (target.role !== 'employee') return '主管不能管理具有管理權限的帳號';
    return null;
  }
  // HR 與兼任最終簽核者的主管：不能透過員工功能接管管理員或最終簽核者的帳號
  if (sensitive && !isSelf && (target.role === 'admin' || target.employeeId === scope.gmId || target.employeeId === scope.deputyId)) {
    return '只有管理員可以對管理員、最終簽核者或代理簽核者的帳號執行這個動作';
  }
  return null;
}

// 對某位員工做管理動作（修改、離職、刪除、重設密碼…）的權限。
// sensitive＝會影響對方能否登入或登入身分的動作（重設密碼、改帳號/員工編號、停用、刪除）
export async function assertCanManageEmployee(pool, user, employeeId, { sensitive = true } = {}) {
  if (user.role === 'admin') return;
  const scope = await getScope(pool, user);
  const target = (await loadApplicants(pool, [employeeId])).get(employeeId);
  const block = manageBlock(scope, target, sensitive);
  if (block) throw new AccessError(block);
}

// 彙總查詢（儀表板）用的部門條件：受限主管只算同部門，其他人不加條件
export async function scopeCondition(pool, user, column) {
  const scope = user.role === 'manager' ? await getScope(pool, user) : null;
  if (!scope?.restricted) return { sql: '1 = 1', params: [], department: null };
  const ids = [...scope.allowed];
  if (ids.length === 0) return { sql: '1 = 0', params: [], department: scope.department ?? '' };
  return { sql: `${column} IN (${ids.map(() => '?').join(',')})`, params: ids, department: scope.department ?? '' };
}

// 員工清單附上目前登入者能做哪些管理動作，畫面只顯示能用的按鈕
export async function annotateManageable(pool, user, rows) {
  if (user.role === 'admin') return rows.map((r) => ({ ...r, canEdit: true, canManageAccount: true }));
  const scope = await getScope(pool, user);
  const targets = await loadApplicants(pool, rows.map((r) => r.employeeId));
  return rows.map((row) => {
    const target = targets.get(row.employeeId);
    return { ...row, canEdit: !manageBlock(scope, target, false), canManageAccount: !manageBlock(scope, target, true) };
  });
}

// 全公司層級的設定與匯入：受限主管不可執行
export const companyWide = (pool) => async (req, res, next) => {
  try {
    if (req.user.role === 'manager' && (await getScope(pool, req.user)).limitedManager) {
      return res.status(403).json({ error: '這是全公司層級的操作，主管權限不足' });
    }
    next();
  } catch (error) {
    console.error('檢查權限失敗：', error);
    res.status(500).json({ error: '系統發生錯誤' });
  }
};

// ---- 排班 ------------------------------------------------------------------------------
// admin／HR 可排全公司；主管（含兼任最終簽核者的主管）只能排自己部門。回傳 null 表示不限
export async function scheduleScope(pool, user) {
  if (user.role !== 'manager') return null;
  const { department } = await getScope(pool, user);
  if (!department) throw new AccessError('您的員工資料沒有部門，無法排班');
  const [rows] = await pool.execute('SELECT employeeId FROM employees WHERE department = ?', [department]);
  // 主管不能修改過去日期的班表（今天以後才可改）；today 以台北時間為準
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
  return { department, ids: new Set(rows.map((r) => r.employeeId)), today };
}

export function assertCellsInScope(scope, cells) {
  if (scope && cells.some((c) => !scope.ids.has(c?.employeeId))) throw new AccessError('主管只能排自己部門的班表');
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// 請求裡任何位置出現的日期（格子的 date、區間的 from／to）
function referencedDates(value, found = []) {
  if (Array.isArray(value)) value.forEach((v) => referencedDates(v, found));
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      if (['date', 'from', 'to'].includes(key) && typeof inner === 'string' && DATE_RE.test(inner)) found.push(inner);
      else referencedDates(inner, found);
    }
  }
  return found;
}

// 請求裡任何位置指到的員工
function referencedEmployees(value, found = []) {
  if (Array.isArray(value)) value.forEach((v) => referencedEmployees(v, found));
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      if ((key === 'employeeId' || key === 'startEmployeeId') && inner !== null && inner !== undefined && inner !== '') found.push(inner);
      else if (key === 'employeeIds' && Array.isArray(inner)) found.push(...inner);
      else referencedEmployees(inner, found);
    }
  }
  return found;
}

// 排班的寫入與匯出路由：主管指到別部門的員工或部門就拒絕；沒指定部門時一律限定自己部門
export const ownScheduleOnly = (pool) => async (req, res, next) => {
  try {
    const scope = await scheduleScope(pool, req.user);
    if (!scope) return next();
    const asked = [req.body?.department, req.query?.department].filter(Boolean);
    if (asked.some((d) => d !== scope.department)) throw new AccessError('主管只能排自己部門的班表');
    assertCellsInScope(scope, referencedEmployees(req.body).map((employeeId) => ({ employeeId })));
    if (req.method !== 'GET' && referencedDates(req.body).some((d) => d < scope.today)) throw new AccessError('主管不能修改過去日期的班表', 403, 'PAST_LOCKED');
    if (req.method === 'GET') req.query.department = scope.department;
    else req.body = { ...req.body, department: scope.department };
    req.scheduleScope = scope;
    next();
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('檢查排班權限失敗：', error);
    res.status(500).json({ error: '系統發生錯誤' });
  }
};

// 清單裡帶 employeeId 的列，只保留範圍內的
function filterRows(value, allowed) {
  if (Array.isArray(value)) {
    return value
      .filter((item) => !(item && typeof item === 'object' && 'employeeId' in item && !allowed.has(item.employeeId)))
      .map((item) => filterRows(item, allowed));
  }
  if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, filterRows(v, allowed)]));
  }
  return value;
}

// 和薪資欄位一樣在 API 出口統一過濾，之後新增的清單路由也不會漏出其他部門的資料。
// 注意：只處理「帶 employeeId 的資料列」；彙總數字（儀表板統計等）與檔案下載不在此列
export const departmentFilter = (pool) => async (req, res, next) => {
  if (req.user.role !== 'manager') return next();
  try {
    const scope = await getScope(pool, req.user);
    if (!scope.restricted) return next();
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.locals.unscoped) return originalJson(body); // 待簽清單：簽核流程指定的人可跨部門
      // 整筆拒絕只用在查詢：寫入路由各自在執行前檢查（執行後才擋會變成「已寫入卻回報失敗」）
      if (req.method === 'GET' && res.statusCode < 400 && body && !Array.isArray(body) && typeof body.employeeId === 'string' && !scope.allowed.has(body.employeeId)) {
        res.status(403);
        return originalJson({ error: '主管只能查看同部門員工的資料' });
      }
      return originalJson(filterRows(body, scope.allowed));
    };
    next();
  } catch (error) {
    console.error('檢查部門權限失敗：', error);
    res.status(500).json({ error: '系統發生錯誤' });
  }
};

// 審核者姓名一律由後端依登入身分填寫
export async function reviewerName(pool, user) {
  const [rows] = await pool.execute(
    'SELECT e.name FROM users u LEFT JOIN employees e ON e.employeeId = u.employee_id WHERE u.id = ?', [user.sub]
  );
  return rows[0]?.name || user.username;
}

export function registerApprovalRoutes(api, { pool, requireRole }) {
  const view = async () => {
    const stored = await getStoredSettings(pool);
    const config = await getApprovalConfig(pool);
    return {
      generalManagerEmployeeId: config.gmId,
      storedEmployeeId: stored.generalManagerEmployeeId ?? null,
      deputyEmployeeId: config.deputyId,
      deputyFrom: stored.deputyFrom ?? null,
      deputyTo: stored.deputyTo ?? null,
      deputyActive: config.deputyActive,
      reminderDays: stored.reminderDays ?? 3,
      candidates: await listGmCandidates(pool),
    };
  };

  api.get('/settings/approval', requireRole('admin'), async (req, res) => {
    try {
      res.json(await view());
    } catch (error) {
      console.error('Error fetching approval settings:', error);
      res.status(500).json({ error: '取得簽核設定失敗' });
    }
  });

  api.put('/settings/approval', requireRole('admin'), async (req, res) => {
    try {
      const id = req.body.generalManagerEmployeeId || null;
      const deputy = req.body.deputyEmployeeId || null;
      const from = req.body.deputyFrom || null;
      const to = req.body.deputyTo || null;
      const reminderDays = Number(req.body.reminderDays ?? 3);
      const bad = (message) => res.status(400).json({ error: message });
      const candidates = await listGmCandidates(pool);
      const isCandidate = (v) => candidates.some((c) => c.employeeId === v);
      if (id && !isCandidate(id)) return bad('最終簽核者必須是在職、且有管理端帳號（管理員、HR 或主管）的員工');
      if (deputy && !id) return bad('請先指定最終簽核者，才能設定代理簽核者');
      if (deputy && !isCandidate(deputy)) return bad('代理簽核者必須是在職、且有管理端帳號的員工');
      if (deputy && deputy === id) return bad('代理簽核者不能和最終簽核者是同一人');
      const dateRe = /^\d{4}-\d{2}-\d{2}$/;
      if (!!from !== !!to || (from && (!dateRe.test(from) || !dateRe.test(to) || from > to))) return bad('代理期間請同時填寫起訖日期，且起日不可晚於迄日');
      if (!Number.isInteger(reminderDays) || reminderDays < 0 || reminderDays > 30) return bad('逾期提醒天數需為 0 到 30（0 代表不提醒）');
      await pool.execute(
        `INSERT INTO approval_settings (id, generalManagerEmployeeId, deputyEmployeeId, deputyFrom, deputyTo, reminderDays, updatedBy) VALUES (1, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE generalManagerEmployeeId = VALUES(generalManagerEmployeeId), deputyEmployeeId = VALUES(deputyEmployeeId),
           deputyFrom = VALUES(deputyFrom), deputyTo = VALUES(deputyTo), reminderDays = VALUES(reminderDays), updatedBy = VALUES(updatedBy)`,
        [id, deputy, deputy ? from : null, deputy ? to : null, reminderDays, req.user.username]
      );
      res.json({ message: '簽核設定已儲存', ...(await view()) });
    } catch (error) {
      console.error('Error saving approval settings:', error);
      res.status(500).json({ error: '儲存簽核設定失敗' });
    }
  });
}
