// 請假與加班申請的列表查詢（管理端）：依狀態、員工、部門、假別、日期篩選並分頁，避免筆數多了每次整批載入。
// 權限與原本的列表一致：員工只看到自己的，其餘角色看全公司。
const PAGE_SIZE_DEFAULT = 50;
const PAGE_SIZE_MAX = 200;
const EXPORT_MAX = 5000;
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ''));

function paging(query) {
  const exportAll = query.export === '1';
  const pageSize = exportAll ? EXPORT_MAX : Math.min(PAGE_SIZE_MAX, Math.max(1, Number(query.pageSize) || PAGE_SIZE_DEFAULT));
  const page = Math.max(1, Number(query.page) || 1);
  return { pageSize, offset: (page - 1) * pageSize, page };
}

// kind：leave（la、lt）或 overtime（o）；回傳 WHERE 條件與參數
function filters(kind, query, user) {
  const a = kind === 'leave' ? 'la' : 'o';
  const where = [];
  const params = [];
  if (user.role === 'employee') { where.push(`${a}.employeeId = ?`); params.push(user.employeeId); }
  if (['pending', 'approved', 'rejected', 'cancelled'].includes(query.status)) { where.push(`${a}.status = ?`); params.push(query.status); }
  const q = String(query.q ?? '').trim();
  if (q) { where.push(`(e.name LIKE ? OR ${a}.employeeId LIKE ?)`); params.push(`%${q}%`, `%${q}%`); }
  if (query.department) { where.push('e.department = ?'); params.push(String(query.department)); }
  if (kind === 'leave' && Number.isInteger(Number(query.leaveTypeId)) && Number(query.leaveTypeId) > 0) { where.push('la.leaveTypeId = ?'); params.push(Number(query.leaveTypeId)); }
  const from = isDate(query.from) ? query.from : null;
  const to = isDate(query.to) ? query.to : null;
  if (kind === 'leave') {
    if (to) { where.push('la.startDate <= ?'); params.push(to); }
    if (from) { where.push('la.endDate >= ?'); params.push(from); }
  } else {
    if (from) { where.push('o.date >= ?'); params.push(from); }
    if (to) { where.push('o.date <= ?'); params.push(to); }
  }
  return { where: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '', params };
}

export async function searchLeaveApplications(pool, user, query) {
  const { where, params } = filters('leave', query, user);
  const { pageSize, offset, page } = paging(query);
  const from = 'FROM leave_applications la LEFT JOIN employees e ON la.employeeId = e.employeeId LEFT JOIN leave_types lt ON la.leaveTypeId = lt.id';
  const [[{ total }]] = await pool.execute(`SELECT COUNT(*) AS total ${from} ${where}`, params);
  const [rows] = await pool.execute(
    `SELECT la.*, e.name AS employee, e.department, lt.name AS type ${from} ${where}
     ORDER BY (la.status = 'pending') DESC, la.created_at DESC, la.id DESC LIMIT ${pageSize} OFFSET ${offset}`, params);
  return { rows, total: Number(total), page, pageSize };
}

export async function searchOvertimeApplications(pool, user, query) {
  const { where, params } = filters('overtime', query, user);
  const { pageSize, offset, page } = paging(query);
  const from = 'FROM overtime_applications o LEFT JOIN employees e ON o.employeeId = e.employeeId';
  const [[{ total }]] = await pool.execute(`SELECT COUNT(*) AS total ${from} ${where}`, params);
  const [rows] = await pool.execute(
    `SELECT o.*, e.name AS employee, e.department ${from} ${where}
     ORDER BY (o.status = 'pending') DESC, o.created_at DESC, o.id DESC LIMIT ${pageSize} OFFSET ${offset}`, params);
  return { rows, total: Number(total), page, pageSize };
}

// 待審筆數（不受其他篩選影響），給分頁標籤與群組按鈕的徽章用
export async function pendingCounts(pool, user) {
  const own = user.role === 'employee';
  const [[leave]] = await pool.execute(`SELECT COUNT(*) AS n FROM leave_applications WHERE status = 'pending'${own ? ' AND employeeId = ?' : ''}`, own ? [user.employeeId] : []);
  const [[overtime]] = await pool.execute(`SELECT COUNT(*) AS n FROM overtime_applications WHERE status = 'pending'${own ? ' AND employeeId = ?' : ''}`, own ? [user.employeeId] : []);
  return { leave: Number(leave.n), overtime: Number(overtime.n) };
}
