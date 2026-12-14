// 合約與證照到期提醒：員工的定期契約、試用期、工作證、專業證照等有到期日的文件。
//   * 只有人資與管理員能看與改（附件可能含身分證件類資料）；下載附件會寫入操作紀錄
//   * 每天排程：進入「提前提醒天數」就通知 HR 一次、到期後仍未處理再通知一次（用 remindedAt／expiredNotifiedAt 防重複，伺服器停機或重啟都不會漏發或重發）
//   * 試用期到期另外提醒直屬主管填寫考核；勾選「通知本人」則寄給員工（兩者都需要開啟「個人通知」）
//   * 續約、換證：把舊的標成「已處理」，再新增下一份，歷史保留
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { sendNotification, sendPersonal } from './notifications.js';
import { logAudit } from './auditLog.js';

export const DOC_TYPES = ['contract', 'probation', 'work_permit', 'license', 'other'];
export const DOC_TYPE_LABELS = { contract: '定期契約', probation: '試用期', work_permit: '工作證', license: '專業證照', other: '其他' };
export const DOC_ROLES = ['admin', 'hr'];

const UPLOAD_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'uploads', 'employee-documents');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => (ALLOWED_TYPES.includes(file.mimetype) ? cb(null, true) : cb(new Error('僅允許上傳 JPG/PNG/WEBP 圖片或 PDF 檔案'))),
});

class DocError extends Error { constructor(status, message) { super(message); this.status = status; } }

// 狀態：done 已處理、expired 已逾期、soon 進入提醒期、ok 還沒到提醒期
export function docState(row) {
  if (row.status === 'done') return 'done';
  const left = Number(row.daysLeft);
  if (left < 0) return 'expired';
  return left <= Number(row.remindDaysBefore) ? 'soon' : 'ok';
}

const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

function parseBody(body) {
  const docType = String(body.docType ?? '');
  if (!DOC_TYPES.includes(docType)) throw new DocError(400, '文件類型不正確');
  const title = String(body.title ?? '').trim();
  if (!title) throw new DocError(400, '請填寫文件名稱');
  if (title.length > 100) throw new DocError(400, '文件名稱最多 100 個字');
  if (!isDate(body.endDate)) throw new DocError(400, '請填寫正確的到期日');
  const startDate = body.startDate ? String(body.startDate) : null;
  if (startDate && !isDate(startDate)) throw new DocError(400, '起始日格式不正確');
  if (startDate && startDate > body.endDate) throw new DocError(400, '起始日不能晚於到期日');
  const remind = body.remindDaysBefore === undefined || body.remindDaysBefore === '' ? 30 : Number(body.remindDaysBefore);
  if (!Number.isInteger(remind) || remind < 0 || remind > 365) throw new DocError(400, '提前提醒天數必須是 0～365 的整數');
  const notes = body.notes ? String(body.notes).trim() : '';
  if (notes.length > 500) throw new DocError(400, '備註最多 500 個字');
  return { docType, title, startDate, endDate: body.endDate, remindDaysBefore: remind, notifyEmployee: body.notifyEmployee === true || body.notifyEmployee === 1, notes: notes || null };
}

const SELECT = `SELECT d.id, d.employeeId, d.docType, d.title, DATE_FORMAT(d.startDate, '%Y-%m-%d') AS startDate, DATE_FORMAT(d.endDate, '%Y-%m-%d') AS endDate,
    d.remindDaysBefore, d.notifyEmployee, d.attachmentName, (d.attachment IS NOT NULL) AS hasAttachment, d.notes, d.status,
    DATE_FORMAT(d.resolvedAt, '%Y-%m-%d %H:%i') AS resolvedAt, d.resolvedBy, d.resolveNote, DATEDIFF(d.endDate, CURDATE()) AS daysLeft,
    e.name AS employeeName, e.department, e.active AS employeeActive
  FROM employee_documents d JOIN employees e ON e.employeeId = d.employeeId`;
const shape = (row) => ({ ...row, notifyEmployee: !!row.notifyEmployee, hasAttachment: !!row.hasAttachment, employeeActive: !!row.employeeActive, daysLeft: Number(row.daysLeft), state: docState(row) });

export function registerDocumentRoutes(api, { pool, requireRole }) {
  const guard = requireRole(...DOC_ROLES);
  const fail = (res, error, fallback) => {
    if (error instanceof DocError) return res.status(error.status).json({ error: error.message });
    console.error(fallback, error);
    return res.status(500).json({ error: fallback });
  };
  const load = async (id) => {
    const [rows] = await pool.execute(`${SELECT} WHERE d.id = ?`, [id]);
    if (!rows[0]) throw new DocError(404, '找不到這份文件');
    return rows[0];
  };
  const rawAttachment = async (id) => {
    const [rows] = await pool.execute('SELECT employeeId, attachment, attachmentName FROM employee_documents WHERE id = ?', [id]);
    if (!rows[0]) throw new DocError(404, '找不到這份文件');
    return rows[0];
  };
  const removeFile = (name) => { if (name) fs.unlink(path.join(UPLOAD_DIR, name), () => {}); };

  api.get('/employee-documents', guard, async (req, res) => {
    try {
      const where = []; const params = [];
      if (req.query.employeeId) { where.push('d.employeeId = ?'); params.push(String(req.query.employeeId)); }
      if (DOC_TYPES.includes(String(req.query.type))) { where.push('d.docType = ?'); params.push(String(req.query.type)); }
      const [rows] = await pool.execute(`${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY (d.status = 'done'), d.endDate, d.id`, params);
      res.json(rows.map(shape));
    } catch (error) { fail(res, error, '讀取合約與證照失敗'); }
  });

  // 儀表板用：已逾期與提醒期內的件數，以及最急的幾筆（不含已離職員工與已處理的）
  api.get('/employee-documents/summary', guard, async (req, res) => {
    try {
      const [rows] = await pool.execute(`${SELECT} WHERE d.status = 'active' AND e.active = TRUE ORDER BY d.endDate, d.id`);
      const urgent = rows.map(shape).filter((r) => r.state === 'expired' || r.state === 'soon');
      res.json({ expired: urgent.filter((r) => r.state === 'expired').length, soon: urgent.filter((r) => r.state === 'soon').length, items: urgent.slice(0, 5) });
    } catch (error) { fail(res, error, '讀取合約與證照摘要失敗'); }
  });

  api.post('/employee-documents', guard, async (req, res) => {
    try {
      const employeeId = String(req.body.employeeId ?? '');
      const [emp] = await pool.execute('SELECT employeeId FROM employees WHERE employeeId = ?', [employeeId]);
      if (!emp[0]) throw new DocError(404, '找不到這位員工');
      const d = parseBody(req.body);
      const [result] = await pool.execute(
        `INSERT INTO employee_documents (employeeId, docType, title, startDate, endDate, remindDaysBefore, notifyEmployee, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [employeeId, d.docType, d.title, d.startDate, d.endDate, d.remindDaysBefore, d.notifyEmployee, d.notes]
      );
      res.status(201).json(shape(await load(result.insertId)));
    } catch (error) { fail(res, error, '新增合約與證照失敗'); }
  });

  api.put('/employee-documents/:id', guard, async (req, res) => {
    try {
      const before = await load(req.params.id);
      const d = parseBody(req.body);
      // 改了到期日或提醒天數，之前的提醒標記就作廢，才會依新的日期重新提醒
      const reset = d.endDate !== before.endDate || d.remindDaysBefore !== Number(before.remindDaysBefore);
      await pool.execute(
        `UPDATE employee_documents SET docType = ?, title = ?, startDate = ?, endDate = ?, remindDaysBefore = ?, notifyEmployee = ?, notes = ?
         ${reset ? ', remindedAt = NULL, expiredNotifiedAt = NULL' : ''} WHERE id = ?`,
        [d.docType, d.title, d.startDate, d.endDate, d.remindDaysBefore, d.notifyEmployee, d.notes, req.params.id]
      );
      res.json(shape(await load(req.params.id)));
    } catch (error) { fail(res, error, '修改合約與證照失敗'); }
  });

  // 標記已處理（已續約、已換證、不再需要）；reopen 取消標記
  api.post('/employee-documents/:id/resolve', guard, async (req, res) => {
    try {
      await load(req.params.id);
      const note = req.body.note ? String(req.body.note).trim().slice(0, 255) : null;
      await pool.execute(`UPDATE employee_documents SET status = 'done', resolvedAt = NOW(), resolvedBy = ?, resolveNote = ? WHERE id = ?`, [req.user.username, note, req.params.id]);
      res.json(shape(await load(req.params.id)));
    } catch (error) { fail(res, error, '標記已處理失敗'); }
  });
  api.post('/employee-documents/:id/reopen', guard, async (req, res) => {
    try {
      await load(req.params.id);
      await pool.execute(`UPDATE employee_documents SET status = 'active', resolvedAt = NULL, resolvedBy = NULL, resolveNote = NULL WHERE id = ?`, [req.params.id]);
      res.json(shape(await load(req.params.id)));
    } catch (error) { fail(res, error, '取消已處理失敗'); }
  });

  api.delete('/employee-documents/:id', guard, async (req, res) => {
    try {
      const file = await rawAttachment(req.params.id);
      await pool.execute('DELETE FROM employee_documents WHERE id = ?', [req.params.id]);
      removeFile(file.attachment);
      res.json({ message: '已刪除' });
    } catch (error) { fail(res, error, '刪除合約與證照失敗'); }
  });

  api.post('/employee-documents/:id/attachment', guard, (req, res, next) => {
    upload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next()));
  }, async (req, res) => {
    try {
      if (!req.file) throw new DocError(400, '請選擇要上傳的檔案');
      let old;
      try { old = await rawAttachment(req.params.id); } catch (e) { removeFile(req.file.filename); throw e; }
      removeFile(old.attachment);
      const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8').slice(0, 255);
      await pool.execute('UPDATE employee_documents SET attachment = ?, attachmentName = ? WHERE id = ?', [req.file.filename, name, req.params.id]);
      res.json(shape(await load(req.params.id)));
    } catch (error) { fail(res, error, '附件上傳失敗'); }
  });

  api.delete('/employee-documents/:id/attachment', guard, async (req, res) => {
    try {
      const old = await rawAttachment(req.params.id);
      await pool.execute('UPDATE employee_documents SET attachment = NULL, attachmentName = NULL WHERE id = ?', [req.params.id]);
      removeFile(old.attachment);
      res.json({ message: '附件已移除' });
    } catch (error) { fail(res, error, '移除附件失敗'); }
  });

  // 下載附件：附件可能是身分證件類資料，每次下載都寫入操作紀錄
  api.get('/employee-documents/:id/attachment', guard, async (req, res) => {
    try {
      const file = await rawAttachment(req.params.id);
      if (!file.attachment) throw new DocError(404, '這份文件沒有附件');
      const filePath = path.join(UPLOAD_DIR, file.attachment);
      if (!fs.existsSync(filePath)) throw new DocError(404, '附件檔案遺失');
      await logAudit(pool, req, { category: 'employee', action: 'GET /employee-documents/:id/attachment', summary: `下載合約與證照附件 ${req.params.id}`, targetId: String(req.params.id), employeeId: file.employeeId, statusCode: 200 });
      res.download(filePath, file.attachmentName || file.attachment);
    } catch (error) { fail(res, error, '下載附件失敗'); }
  });
}

const describe = (row) => {
  const when = row.daysLeft < 0 ? `已於 ${row.endDate} 到期（逾期 ${-row.daysLeft} 天）` : row.daysLeft === 0 ? `今天（${row.endDate}）到期` : `將於 ${row.endDate} 到期（剩 ${row.daysLeft} 天）`;
  return `[${DOC_TYPE_LABELS[row.docType] ?? row.docType}] ${row.name}（${row.employeeId}）${row.department ? ` ${row.department}` : ''}：${row.title} ${when}${row.notes ? `；備註：${row.notes}` : ''}`;
};

// 每日排程：進入提醒期通知 HR 一次、逾期未處理再通知一次。已離職員工與已處理的文件不提醒
export async function checkDocumentReminders(pool) {
  const summary = { reminded: 0, expired: 0 };
  try {
    const [rows] = await pool.execute(
      `SELECT d.id, d.employeeId, d.docType, d.title, DATE_FORMAT(d.endDate, '%Y-%m-%d') AS endDate, d.remindDaysBefore, d.notifyEmployee, d.notes,
              d.remindedAt, d.expiredNotifiedAt, DATEDIFF(d.endDate, CURDATE()) AS daysLeft,
              e.name, e.department, e.email, (SELECT m.email FROM employees m WHERE m.employeeId = e.managerEmployeeId AND m.active = TRUE) AS managerEmail
       FROM employee_documents d JOIN employees e ON e.employeeId = d.employeeId
       WHERE d.status = 'active' AND e.active = TRUE AND DATEDIFF(d.endDate, CURDATE()) <= d.remindDaysBefore
         AND (d.remindedAt IS NULL OR (d.expiredNotifiedAt IS NULL AND d.endDate < CURDATE()))`
    );
    const soon = []; const expired = [];
    for (const row of rows) {
      row.daysLeft = Number(row.daysLeft);
      if (row.daysLeft < 0) { if (!row.expiredNotifiedAt) expired.push(row); } else if (!row.remindedAt) soon.push(row);
    }
    if (soon.length > 0) await sendNotification(pool, '合約與證照即將到期', `以下合約或證照已進入提醒期，請安排續約或更新：\n${soon.map(describe).join('\n')}`);
    if (expired.length > 0) await sendNotification(pool, '合約與證照已到期', `以下合約或證照已到期且尚未處理，請盡快處理：\n${expired.map(describe).join('\n')}`);

    for (const row of [...soon, ...expired]) {
      const late = row.daysLeft < 0;
      // 試用期：提醒直屬主管填寫考核；勾選通知本人時也寄給員工（都需要開啟個人通知）
      if (row.docType === 'probation' && row.managerEmail) {
        await sendPersonal(pool, [row.managerEmail], '試用期即將屆滿，請填寫考核', `${row.name}（${row.employeeId}）的試用期${late ? `已於 ${row.endDate} 屆滿` : `將於 ${row.endDate} 屆滿`}，請提供考核結果給人資。`);
      }
      if (row.notifyEmployee) {
        await sendPersonal(pool, [row.email], late ? '您的文件已到期' : '您的文件即將到期', `您的「${row.title}」${late ? `已於 ${row.endDate} 到期` : `將於 ${row.endDate} 到期`}，請與人資聯絡。`);
      }
      // 逾期才送出的一律兩個標記都蓋上，避免之後又補一次「即將到期」
      await pool.execute(
        late ? 'UPDATE employee_documents SET remindedAt = COALESCE(remindedAt, NOW()), expiredNotifiedAt = NOW() WHERE id = ?' : 'UPDATE employee_documents SET remindedAt = NOW() WHERE id = ?',
        [row.id]
      );
    }
    summary.reminded = soon.length; summary.expired = expired.length;
  } catch (error) {
    console.error('合約與證照提醒檢查失敗：', error.message);
  }
  return summary;
}
