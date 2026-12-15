// 教育訓練紀錄：課程目錄、上課紀錄、必修與到期追蹤。
//   * 課程可設為「必修」（全公司或某部門）、「到職後幾天內要完成」、「有效月數（到期要複訓）」
//   * 上課紀錄一場次可一次登錄多位員工；到期日沒填時，依課程有效月數自動算；結果為「未通過」的不算完成
//   * 達成狀態（必修）：ok 有效、expiring 快到期、expired 已過期要複訓、missing 還沒完成（已超過應完成日或不限期）、pending 還在完成期限內（應完成日＝到職日與課程建立日較晚者＋完成天數）
//   * 每天排程：快到期、已過期、必修未完成各通知人資一次（training_notices 去重；員工可收到自己的個人提醒）
//   * 只有人資與管理員能管理；員工看得到自己的紀錄與證書
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { sendNotification, sendPersonal } from './notifications.js';
import { logAudit } from './auditLog.js';
import { addMonths } from './seniorityBenefits.js';

export const CATEGORIES = ['legal', 'safety', 'professional', 'onboarding', 'other'];
export const CATEGORY_LABELS = { legal: '法定訓練', safety: '職業安全衛生', professional: '專業技能', onboarding: '新進人員', other: '其他' };
export const RESULTS = ['pass', 'attended', 'fail'];
const MANAGE = ['admin', 'hr'];
const NO_DUE = '1970-01-01';

const UPLOAD_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'uploads', 'training-certificates');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => (['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.mimetype) ? cb(null, true) : cb(new Error('僅允許上傳 JPG/PNG/WEBP 圖片或 PDF 檔案'))),
});

class TrainError extends Error { constructor(status, message) { super(message); this.status = status; } }
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
const optInt = (v, message, min, max) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new TrainError(400, message);
  return n;
};
const hoursOf = (v) => {
  const n = v === undefined || v === '' || v === null ? 0 : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 999) throw new TrainError(400, '時數必須是 0～999 的數字');
  return Math.round(n * 10) / 10;
};

function parseCourse(b) {
  const name = String(b.name ?? '').trim();
  if (!name) throw new TrainError(400, '請填寫課程名稱');
  if (name.length > 100) throw new TrainError(400, '課程名稱最多 100 個字');
  if (!CATEGORIES.includes(b.category ?? 'other')) throw new TrainError(400, '課程類別不正確');
  const description = b.description ? String(b.description).trim() : '';
  if (description.length > 500) throw new TrainError(400, '課程說明最多 500 個字');
  const mandatory = b.mandatory === true || b.mandatory === 1;
  return {
    name, category: b.category ?? 'other', description: description || null, defaultHours: hoursOf(b.defaultHours), mandatory,
    requiredDepartment: mandatory && b.requiredDepartment ? String(b.requiredDepartment).trim().slice(0, 100) : null,
    dueDays: mandatory ? optInt(b.dueDays, '到職後完成天數必須是 0～730 的整數', 0, 730) : null,
    validMonths: optInt(b.validMonths, '有效月數必須是 1～240 的整數', 1, 240),
    remindDaysBefore: optInt(b.remindDaysBefore ?? 60, '提前提醒天數必須是 0～365 的整數', 0, 365) ?? 60,
    active: b.active !== false,
  };
}

// 必修達成狀態：employees（在職）× 必修課程；records 是通過／出席的紀錄（各人各課取最新一筆）
export function complianceStatus({ course, employee, record, today }) {
  if (record) {
    const expiry = record.expiryDate;
    if (!expiry) return { status: 'ok', daysLeft: null, dueDate: null, lastCompleted: record.completedDate, expiryDate: null };
    const left = daysBetween(expiry, today);
    const status = left < 0 ? 'expired' : left <= course.remindDaysBefore ? 'expiring' : 'ok';
    return { status, daysLeft: left, dueDate: expiry, lastCompleted: record.completedDate, expiryDate: expiry };
  }
  // 應完成日＝「到職日」與「課程建立日」較晚的那天再加完成天數：新進員工從到職起算；課程是後來才設為必修的，既有員工從課程建立起算（不會一建立課程就全部逾期好幾百天）
  const join = String(employee.joinDate).slice(0, 10);
  const base = course.createdDate && course.createdDate > join ? course.createdDate : join;
  const due = course.dueDays === null || course.dueDays === undefined ? null : addDays(base, Number(course.dueDays));
  if (due && daysBetween(due, today) >= 0) return { status: 'pending', daysLeft: daysBetween(due, today), dueDate: due, lastCompleted: null, expiryDate: null };
  return { status: 'missing', daysLeft: due ? daysBetween(due, today) : null, dueDate: due, lastCompleted: null, expiryDate: null };
}

const SELECT_RECORD = `SELECT r.id, r.courseId, r.employeeId, r.batchId, DATE_FORMAT(r.completedDate, '%Y-%m-%d') AS completedDate, r.hours, r.result, r.score, r.certificateNo, r.provider,
    DATE_FORMAT(r.expiryDate, '%Y-%m-%d') AS expiryDate, r.notes, (r.attachment IS NOT NULL) AS hasAttachment, r.attachmentName, DATE_FORMAT(r.created_at, '%Y-%m-%d') AS createdAt,
    c.name AS courseName, c.category, e.name AS employeeName, e.department, e.active AS employeeActive
  FROM training_records r JOIN training_courses c ON c.id = r.courseId JOIN employees e ON e.employeeId = r.employeeId`;
const shapeRecord = (r) => ({ ...r, hours: Number(r.hours), hasAttachment: !!r.hasAttachment, employeeActive: !!r.employeeActive });

// 所有必修達成列（含 ok）；呼叫端再依需要過濾
export async function loadCompliance(pool, { courseId, department, employeeId } = {}) {
  const [[{ today }]] = await pool.execute(`SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today`);
  const [courses] = await pool.execute(`SELECT id, name, category, mandatory, requiredDepartment, dueDays, validMonths, remindDaysBefore, DATE_FORMAT(created_at, '%Y-%m-%d') AS createdDate FROM training_courses WHERE mandatory = TRUE AND active = TRUE${courseId ? ' AND id = ?' : ''}`, courseId ? [courseId] : []);
  if (courses.length === 0) return { today, rows: [] };
  const [employees] = await pool.execute(`SELECT employeeId, name, department, DATE_FORMAT(joinDate, '%Y-%m-%d') AS joinDate FROM employees WHERE active = TRUE AND joinDate <= CURDATE()${employeeId ? ' AND employeeId = ?' : ''}`, employeeId ? [employeeId] : []);
  const [records] = await pool.query(`SELECT courseId, employeeId, DATE_FORMAT(completedDate, '%Y-%m-%d') AS completedDate, DATE_FORMAT(expiryDate, '%Y-%m-%d') AS expiryDate, id
    FROM training_records WHERE result IN ('pass', 'attended') AND courseId IN (?) ORDER BY completedDate, id`, [courses.map((c) => c.id)]);
  const latest = new Map();
  for (const r of records) latest.set(`${r.courseId}|${r.employeeId}`, r); // 日期由小到大，後面的覆蓋前面的＝最新
  const rows = [];
  for (const course of courses) {
    for (const employee of employees) {
      if (course.requiredDepartment && employee.department !== course.requiredDepartment) continue;
      if (department && employee.department !== department) continue;
      const result = complianceStatus({ course, employee, record: latest.get(`${course.id}|${employee.employeeId}`), today });
      rows.push({ courseId: course.id, courseName: course.name, category: course.category, employeeId: employee.employeeId, employeeName: employee.name, department: employee.department, ...result });
    }
  }
  return { today, rows };
}

export function registerTrainingRoutes(api, { pool, requireRole }) {
  const manage = requireRole(...MANAGE);
  const fail = (res, error, fallback) => {
    if (error instanceof TrainError) return res.status(error.status).json({ error: error.message });
    console.error(fallback, error);
    return res.status(500).json({ error: fallback });
  };
  const course = async (id) => {
    const [[row]] = await pool.execute('SELECT * FROM training_courses WHERE id = ?', [id]);
    if (!row) throw new TrainError(404, '找不到這門課程');
    return row;
  };
  const shapeCourse = (c) => ({ ...c, mandatory: !!c.mandatory, active: !!c.active, defaultHours: Number(c.defaultHours) });

  // ---- 課程 ----
  api.get('/training-courses', manage, async (req, res) => {
    try {
      const [rows] = await pool.execute(`SELECT c.*, (SELECT COUNT(*) FROM training_records r WHERE r.courseId = c.id) AS recordCount FROM training_courses c ORDER BY c.mandatory DESC, c.name`);
      res.json(rows.map((r) => ({ ...shapeCourse(r), recordCount: Number(r.recordCount) })));
    } catch (e) { fail(res, e, '讀取課程失敗'); }
  });
  api.post('/training-courses', manage, async (req, res) => {
    try {
      const c = parseCourse(req.body);
      const [dup] = await pool.execute('SELECT 1 FROM training_courses WHERE name = ?', [c.name]);
      if (dup[0]) throw new TrainError(409, '已經有同名的課程');
      const [r] = await pool.execute(`INSERT INTO training_courses (name, category, description, defaultHours, mandatory, requiredDepartment, dueDays, validMonths, remindDaysBefore, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [c.name, c.category, c.description, c.defaultHours, c.mandatory, c.requiredDepartment, c.dueDays, c.validMonths, c.remindDaysBefore, c.active]);
      res.status(201).json(shapeCourse(await course(r.insertId)));
    } catch (e) { fail(res, e, '新增課程失敗'); }
  });
  api.put('/training-courses/:id', manage, async (req, res) => {
    try {
      await course(req.params.id);
      const c = parseCourse(req.body);
      const [dup] = await pool.execute('SELECT 1 FROM training_courses WHERE name = ? AND id <> ?', [c.name, req.params.id]);
      if (dup[0]) throw new TrainError(409, '已經有同名的課程');
      await pool.execute(`UPDATE training_courses SET name = ?, category = ?, description = ?, defaultHours = ?, mandatory = ?, requiredDepartment = ?, dueDays = ?, validMonths = ?, remindDaysBefore = ?, active = ? WHERE id = ?`,
        [c.name, c.category, c.description, c.defaultHours, c.mandatory, c.requiredDepartment, c.dueDays, c.validMonths, c.remindDaysBefore, c.active, req.params.id]);
      res.json(shapeCourse(await course(req.params.id)));
    } catch (e) { fail(res, e, '修改課程失敗'); }
  });
  api.delete('/training-courses/:id', manage, async (req, res) => {
    try {
      await course(req.params.id);
      const [[{ n }]] = await pool.execute('SELECT COUNT(*) AS n FROM training_records WHERE courseId = ?', [req.params.id]);
      if (n > 0) throw new TrainError(409, '這門課程已有上課紀錄，不能刪除；請改為停用');
      await pool.execute('DELETE FROM training_courses WHERE id = ?', [req.params.id]);
      res.json({ message: '已刪除' });
    } catch (e) { fail(res, e, '刪除課程失敗'); }
  });

  // ---- 上課紀錄 ----
  api.get('/training-records', manage, async (req, res) => {
    try {
      const where = []; const params = [];
      if (req.query.employeeId) { where.push('r.employeeId = ?'); params.push(String(req.query.employeeId)); }
      if (req.query.courseId) { where.push('r.courseId = ?'); params.push(Number(req.query.courseId)); }
      const [rows] = await pool.execute(`${SELECT_RECORD} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY r.completedDate DESC, r.id DESC LIMIT 2000`, params);
      res.json(rows.map(shapeRecord));
    } catch (e) { fail(res, e, '讀取上課紀錄失敗'); }
  });

  // 一場次登錄多位員工：同一門課、日期、時數、結果；到期日沒填就依課程有效月數算
  api.post('/training-records/batch', manage, async (req, res) => {
    try {
      const c = await course(req.body.courseId);
      if (!isDate(req.body.completedDate)) throw new TrainError(400, '請填寫正確的上課日期');
      const ids = [...new Set((Array.isArray(req.body.employeeIds) ? req.body.employeeIds : []).map(String))];
      if (ids.length === 0) throw new TrainError(400, '請至少選擇一位員工');
      if (ids.length > 500) throw new TrainError(400, '一次最多登錄 500 位員工');
      const result = req.body.result ?? 'pass';
      if (!RESULTS.includes(result)) throw new TrainError(400, '結果不正確');
      const hours = req.body.hours === undefined || req.body.hours === '' ? Number(c.defaultHours) : hoursOf(req.body.hours);
      let expiry = req.body.expiryDate || null;
      if (expiry && !isDate(expiry)) throw new TrainError(400, '到期日格式不正確');
      if (!expiry && c.validMonths && result !== 'fail') expiry = addMonths(req.body.completedDate, Number(c.validMonths));
      const notes = req.body.notes ? String(req.body.notes).trim().slice(0, 500) : null;
      const provider = req.body.provider ? String(req.body.provider).trim().slice(0, 100) : null;
      const [found] = await pool.query('SELECT employeeId FROM employees WHERE employeeId IN (?)', [ids]);
      if (found.length !== ids.length) throw new TrainError(404, '有員工找不到');
      const batchId = crypto.randomUUID();
      for (const id of ids) {
        await pool.execute(`INSERT INTO training_records (courseId, employeeId, batchId, completedDate, hours, result, provider, expiryDate, notes, createdBy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [c.id, id, batchId, req.body.completedDate, hours, result, provider, result === 'fail' ? null : expiry, notes, req.user.username]);
      }
      res.status(201).json({ created: ids.length, batchId });
    } catch (e) { fail(res, e, '登錄上課紀錄失敗'); }
  });

  api.put('/training-records/:id', manage, async (req, res) => {
    try {
      const [[before]] = await pool.execute('SELECT id FROM training_records WHERE id = ?', [req.params.id]);
      if (!before) throw new TrainError(404, '找不到這筆紀錄');
      if (!isDate(req.body.completedDate)) throw new TrainError(400, '請填寫正確的上課日期');
      if (!RESULTS.includes(req.body.result)) throw new TrainError(400, '結果不正確');
      const expiry = req.body.expiryDate || null;
      if (expiry && !isDate(expiry)) throw new TrainError(400, '到期日格式不正確');
      const cut = (v, n) => (v ? String(v).trim().slice(0, n) || null : null);
      await pool.execute(`UPDATE training_records SET completedDate = ?, hours = ?, result = ?, score = ?, certificateNo = ?, provider = ?, expiryDate = ?, notes = ? WHERE id = ?`,
        [req.body.completedDate, hoursOf(req.body.hours), req.body.result, cut(req.body.score, 20), cut(req.body.certificateNo, 60), cut(req.body.provider, 100), expiry, cut(req.body.notes, 500), req.params.id]);
      res.json(shapeRecord((await pool.execute(`${SELECT_RECORD} WHERE r.id = ?`, [req.params.id]))[0][0]));
    } catch (e) { fail(res, e, '修改上課紀錄失敗'); }
  });
  api.delete('/training-records/:id', manage, async (req, res) => {
    try {
      const [[row]] = await pool.execute('SELECT attachment FROM training_records WHERE id = ?', [req.params.id]);
      if (!row) throw new TrainError(404, '找不到這筆紀錄');
      await pool.execute('DELETE FROM training_records WHERE id = ?', [req.params.id]);
      if (row.attachment) fs.unlink(path.join(UPLOAD_DIR, row.attachment), () => {});
      res.json({ message: '已刪除' });
    } catch (e) { fail(res, e, '刪除上課紀錄失敗'); }
  });

  // ---- 證書附件：人資與管理員可上傳與下載；員工只能下載自己的 ----
  api.post('/training-records/:id/attachment', manage, (req, res, next) => {
    upload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next()));
  }, async (req, res) => {
    try {
      if (!req.file) throw new TrainError(400, '請選擇要上傳的檔案');
      const [[row]] = await pool.execute('SELECT attachment FROM training_records WHERE id = ?', [req.params.id]);
      if (!row) { fs.unlink(req.file.path, () => {}); throw new TrainError(404, '找不到這筆紀錄'); }
      if (row.attachment) fs.unlink(path.join(UPLOAD_DIR, row.attachment), () => {});
      const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8').slice(0, 255);
      await pool.execute('UPDATE training_records SET attachment = ?, attachmentName = ? WHERE id = ?', [req.file.filename, name, req.params.id]);
      res.json(shapeRecord((await pool.execute(`${SELECT_RECORD} WHERE r.id = ?`, [req.params.id]))[0][0]));
    } catch (e) { fail(res, e, '附件上傳失敗'); }
  });
  api.delete('/training-records/:id/attachment', manage, async (req, res) => {
    try {
      const [[row]] = await pool.execute('SELECT attachment FROM training_records WHERE id = ?', [req.params.id]);
      if (!row) throw new TrainError(404, '找不到這筆紀錄');
      await pool.execute('UPDATE training_records SET attachment = NULL, attachmentName = NULL WHERE id = ?', [req.params.id]);
      if (row.attachment) fs.unlink(path.join(UPLOAD_DIR, row.attachment), () => {});
      res.json({ message: '附件已移除' });
    } catch (e) { fail(res, e, '移除附件失敗'); }
  });
  api.get('/training-records/:id/attachment', async (req, res) => {
    try {
      const [[row]] = await pool.execute('SELECT employeeId, attachment, attachmentName FROM training_records WHERE id = ?', [req.params.id]);
      if (!row) throw new TrainError(404, '找不到這筆紀錄');
      const mine = !!req.user.employeeId && row.employeeId === req.user.employeeId;
      if (!MANAGE.includes(req.user.role) && !mine) return res.status(403).json({ error: '權限不足' });
      if (!row.attachment) throw new TrainError(404, '這筆紀錄沒有附件');
      const filePath = path.join(UPLOAD_DIR, row.attachment);
      if (!fs.existsSync(filePath)) throw new TrainError(404, '附件檔案遺失');
      await logAudit(pool, req, { category: 'employee', action: 'GET /training-records/:id/attachment', summary: `下載教育訓練證書 ${req.params.id}`, targetId: String(req.params.id), employeeId: row.employeeId, statusCode: 200 });
      res.download(filePath, row.attachmentName || row.attachment);
    } catch (e) { fail(res, e, '下載附件失敗'); }
  });

  // ---- 必修達成 ----
  api.get('/training-compliance', manage, async (req, res) => {
    try {
      const { rows } = await loadCompliance(pool, { courseId: req.query.courseId ? Number(req.query.courseId) : undefined, department: req.query.department ? String(req.query.department) : undefined, employeeId: req.query.employeeId ? String(req.query.employeeId) : undefined });
      const counts = { ok: 0, expiring: 0, expired: 0, missing: 0, pending: 0 };
      for (const r of rows) counts[r.status] += 1;
      res.json({ counts, rows: req.query.all === '1' ? rows : rows.filter((r) => r.status !== 'ok') });
    } catch (e) { fail(res, e, '讀取必修達成失敗'); }
  });
  api.get('/training-compliance/summary', manage, async (req, res) => {
    try {
      const { rows } = await loadCompliance(pool);
      const urgent = rows.filter((r) => ['expired', 'missing', 'expiring'].includes(r.status));
      const order = { expired: 0, missing: 1, expiring: 2 };
      urgent.sort((a, b) => order[a.status] - order[b.status] || (a.daysLeft ?? 0) - (b.daysLeft ?? 0));
      res.json({ expired: urgent.filter((r) => r.status === 'expired').length, missing: urgent.filter((r) => r.status === 'missing').length, expiring: urgent.filter((r) => r.status === 'expiring').length, items: urgent.slice(0, 5) });
    } catch (e) { fail(res, e, '讀取教育訓練摘要失敗'); }
  });

  // 我的教育訓練：自己的紀錄、今年時數、自己的必修狀態（所有人）
  api.get('/my-trainings', async (req, res) => {
    try {
      if (!req.user.employeeId) return res.json({ records: [], yearHours: 0, outstanding: [] });
      const [rows] = await pool.execute(`${SELECT_RECORD} WHERE r.employeeId = ? ORDER BY r.completedDate DESC, r.id DESC LIMIT 200`, [req.user.employeeId]);
      const records = rows.map(shapeRecord);
      const year = String(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })).slice(0, 4);
      const yearHours = records.filter((r) => r.completedDate.startsWith(year) && r.result !== 'fail').reduce((s, r) => s + r.hours, 0);
      const { rows: comp } = await loadCompliance(pool, { employeeId: req.user.employeeId });
      res.json({ records, yearHours: Math.round(yearHours * 10) / 10, outstanding: comp.filter((r) => r.status !== 'ok') });
    } catch (e) { fail(res, e, '讀取我的教育訓練失敗'); }
  });
}

// 每日排程：快到期、已過期、必修未完成，各通知人資一次；員工另收個人提醒（需開啟個人通知）
export async function checkTrainingReminders(pool) {
  const summary = { notified: 0 };
  try {
    const { rows } = await loadCompliance(pool);
    const fresh = [];
    for (const r of rows) {
      const kind = r.status === 'expiring' ? 'expiring' : r.status === 'expired' ? 'expired' : r.status === 'missing' ? 'missing' : null;
      if (!kind) continue;
      const refDate = kind === 'missing' ? (r.dueDate ?? NO_DUE) : r.expiryDate;
      const [ins] = await pool.execute('INSERT IGNORE INTO training_notices (courseId, employeeId, kind, refDate, notifiedAt) VALUES (?, ?, ?, ?, NOW())', [r.courseId, r.employeeId, kind, refDate]);
      if (ins.affectedRows > 0) fresh.push({ ...r, kind });
    }
    if (fresh.length === 0) return summary;
    const line = (r) => {
      const when = r.kind === 'missing' ? (r.dueDate ? `應於 ${r.dueDate} 前完成，已逾期` : '尚未完成') : r.kind === 'expired' ? `已於 ${r.expiryDate} 到期，需複訓` : `將於 ${r.expiryDate} 到期（剩 ${r.daysLeft} 天）`;
      return `${r.employeeName}（${r.employeeId}）${r.department ? ` ${r.department}` : ''}：${r.courseName} ${when}`;
    };
    const group = (k) => fresh.filter((r) => r.kind === k);
    if (group('missing').length) await sendNotification(pool, '必修教育訓練尚未完成', `以下員工的必修課程尚未完成：\n${group('missing').map(line).join('\n')}`);
    if (group('expired').length) await sendNotification(pool, '教育訓練已到期需複訓', `以下員工的訓練已過期：\n${group('expired').map(line).join('\n')}`);
    if (group('expiring').length) await sendNotification(pool, '教育訓練即將到期', `以下員工的訓練即將到期，請安排複訓：\n${group('expiring').map(line).join('\n')}`);
    const byEmployee = new Map();
    for (const r of fresh) byEmployee.set(r.employeeId, [...(byEmployee.get(r.employeeId) ?? []), r]);
    for (const [id, list] of byEmployee) {
      const [[emp]] = await pool.execute('SELECT email FROM employees WHERE employeeId = ?', [id]);
      if (emp?.email) await sendPersonal(pool, [emp.email], '教育訓練提醒', `您有教育訓練需要處理：\n${list.map((r) => `・${r.courseName}（${r.kind === 'missing' ? '尚未完成' : r.kind === 'expired' ? `已於 ${r.expiryDate} 到期` : `${r.expiryDate} 到期`}）`).join('\n')}\n請與人資聯絡安排。`);
    }
    summary.notified = fresh.length;
  } catch (error) { console.error('教育訓練提醒檢查失敗：', error.message); }
  return summary;
}
