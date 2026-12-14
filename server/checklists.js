// 到職／離職檢查清單：新增員工、辦理離職時，依範本自動產生待辦，指定負責人與期限，漏做的在儀表板與每日通知提醒。
//   * 範本（checklist_templates／items）可依部門；項目的負責人：人資（人資與管理員都能完成）、直屬主管、員工本人、指定人員
//   * 期限＝到職日（到職）或離職日（離職）加上項目的天數（負數＝之前）；項目可帶「前往」連結到對應的功能頁
//   * 實際待辦在 employee_tasks，同一次產生的共用 batchId；負責人在「我的入口」看到自己的待辦
//   * 只有人資與管理員能管理範本與清單；主管、員工只能處理指派給自己的項目
import crypto from 'node:crypto';
import { sendNotification, sendPersonal } from './notifications.js';

export const KINDS = ['onboarding', 'offboarding'];
export const ASSIGNEE_TYPES = ['hr', 'manager', 'employee', 'person'];
const MANAGE_ROLES = ['admin', 'hr'];
const KIND_LABELS = { onboarding: '到職', offboarding: '離職' };
const RECENT_JOIN_DAYS = 60; // 只有最近到職（或未來到職）的新增員工才自動產生，匯入舊員工不會一次冒出一堆逾期待辦

class CheckError extends Error { constructor(status, message) { super(message); this.status = status; } }

// 預設範本（人資可在畫面上「載入預設範本」再自行修改）：[標題, 說明, 負責人, 期限天數, 前往連結]
const DEFAULTS = {
  onboarding: { name: '一般到職流程', items: [
    ['建立登入帳號並交給員工臨時密碼', '員工新增時已自動建立帳號；請確認臨時密碼已安全交給本人。', 'hr', -1, '/employees'],
    ['設定薪資與投保資料', '月薪、勞保與健保投保薪資、勞退提繳工資。', 'hr', 0, '/employees'],
    ['辦理勞保、健保、勞退加保', '依到職日申報加保。', 'hr', 0, null],
    ['建立合約與試用期', '到「合約與證照」建立定期契約或試用期，到期前會自動提醒。', 'hr', 0, '/documents'],
    ['設定直屬主管與班別', '直屬主管決定簽核；排班制人員要排入班表。', 'hr', 0, '/employees'],
    ['準備電腦、門禁卡與座位', '', 'manager', -1, null],
    ['安排新人訓練與帶領人', '', 'manager', 3, null],
    ['閱讀並同意公司規定', '閱讀員工手冊與工作規則。', 'employee', 7, '/help'],
  ] },
  offboarding: { name: '一般離職流程', items: [
    ['工作與文件交接', '', 'manager', -3, null],
    ['離職面談', '', 'hr', -3, null],
    ['歸還公司資產', '電腦、門禁卡、鑰匙、識別證等。', 'manager', 0, null],
    ['撤銷打卡裝置綁定', '離職時登入帳號已自動停用，打卡裝置另外撤銷。', 'hr', 0, '/punch'],
    ['特休與補休結算', '未休完的特休與補休依規定結算。', 'hr', 0, '/leave-management'],
    ['辦理勞保、健保、勞退退保', '依離職日申報退保。', 'hr', 0, null],
    ['確認最後一個月薪資', '含特休折現、按在職天數折算。', 'hr', 5, '/payroll'],
    ['處理合約與證照', '把這位員工的合約與證照標成已處理。', 'hr', 0, '/documents'],
  ] },
};

const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const validLink = (v) => v === null || v === undefined || v === '' || (typeof v === 'string' && v.length <= 100 && /^\/[A-Za-z0-9\-_/?=&%.]*$/.test(v) && !v.includes('//'));

async function assertEmployee(pool, employeeId) {
  const [rows] = await pool.execute('SELECT employeeId, name, department, email, joinDate, terminationDate, managerEmployeeId, active FROM employees WHERE employeeId = ?', [employeeId]);
  if (!rows[0]) throw new CheckError(404, '找不到這位員工');
  return rows[0];
}

// 負責人解析：主管找不到或已離職、指定的人不在職，就交給人資，避免待辦沒人看
async function resolveAssignee(pool, item, emp) {
  const active = async (id) => { if (!id) return null; const [r] = await pool.execute('SELECT employeeId FROM employees WHERE employeeId = ? AND active = TRUE', [id]); return r[0]?.employeeId ?? null; };
  if (item.assigneeType === 'employee') return { type: 'employee', id: emp.employeeId };
  if (item.assigneeType === 'manager') { const id = await active(emp.managerEmployeeId); if (id) return { type: 'manager', id }; }
  if (item.assigneeType === 'person') { const id = await active(item.assigneeEmployeeId); if (id) return { type: 'person', id }; }
  return { type: 'hr', id: null };
}

export async function generateChecklist(pool, employeeId, kind, { anchorDate, force = false } = {}) {
  if (!KINDS.includes(kind)) throw new CheckError(400, '清單類型不正確');
  const emp = await assertEmployee(pool, employeeId);
  const anchor = anchorDate ?? String(kind === 'onboarding' ? emp.joinDate : emp.terminationDate ?? '').slice(0, 10);
  if (!isDate(anchor)) throw new CheckError(400, kind === 'onboarding' ? '這位員工沒有到職日' : '請填寫離職日');
  const [open] = await pool.execute(`SELECT 1 FROM employee_tasks WHERE employeeId = ? AND kind = ? AND status = 'open' LIMIT 1`, [employeeId, kind]);
  if (open[0] && !force) throw new CheckError(409, '這位員工已經有進行中的清單');

  const [templates] = await pool.execute('SELECT id FROM checklist_templates WHERE kind = ? AND active = TRUE AND (department IS NULL OR department = ?) ORDER BY id', [kind, emp.department]);
  if (templates.length === 0) return { batchId: null, created: 0 };
  const [items] = await pool.query('SELECT * FROM checklist_template_items WHERE templateId IN (?) ORDER BY templateId, sortOrder, id', [templates.map((t) => t.id)]);

  const batchId = crypto.randomUUID();
  const created = [];
  let order = 0;
  for (const item of items) {
    const who = await resolveAssignee(pool, item, emp);
    const dueDate = addDays(anchor, item.dueOffsetDays);
    await pool.execute(
      `INSERT INTO employee_tasks (batchId, employeeId, kind, title, description, assigneeType, assigneeEmployeeId, anchorDate, dueDate, actionLink, sortOrder) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [batchId, employeeId, kind, item.title, item.description, who.type, who.id, anchor, dueDate, item.actionLink, order]
    );
    created.push({ title: item.title, dueDate, assigneeId: who.id, type: who.type });
    order += 1;
  }

  // 通知：人資走通知通道，指定給主管、員工本人、指定人員的另外寄個人通知（需開啟）
  const label = KIND_LABELS[kind];
  await sendNotification(pool, `已建立${label}清單`, `${emp.name}（${emp.employeeId}）的${label}清單已建立，共 ${created.length} 項，基準日 ${anchor}。請到「到離職清單」查看。`);
  const byPerson = new Map();
  for (const c of created) if (c.assigneeId) byPerson.set(c.assigneeId, [...(byPerson.get(c.assigneeId) ?? []), c]);
  for (const [id, list] of byPerson) {
    const [[person]] = await pool.execute('SELECT email FROM employees WHERE employeeId = ?', [id]);
    if (person?.email) await sendPersonal(pool, [person.email], `${label}待辦：${emp.name}`, `以下項目指派給您，請到「我的入口」處理：\n${list.map((c) => `・${c.title}（期限 ${c.dueDate}）`).join('\n')}`);
  }
  return { batchId, created: created.length };
}

// 新增員工時呼叫（失敗只記錄，絕不影響新增）：只有最近到職或未來到職的才自動產生
export async function generateOnboardingForNewEmployee(pool, employeeId, joinDate) {
  try {
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
    if (String(joinDate).slice(0, 10) < addDays(today, -RECENT_JOIN_DAYS)) return;
    const [existing] = await pool.execute(`SELECT 1 FROM employee_tasks WHERE employeeId = ? AND kind = 'onboarding' LIMIT 1`, [employeeId]);
    if (existing[0]) return;
    await generateChecklist(pool, employeeId, 'onboarding');
  } catch (error) { console.error('產生到職清單失敗：', error.message); }
}

// 辦理離職時呼叫：已有進行中的離職清單就不重複產生
export async function generateOffboardingForTerminated(pool, employeeId, terminationDate) {
  try { await generateChecklist(pool, employeeId, 'offboarding', { anchorDate: String(terminationDate).slice(0, 10) }); }
  catch (error) { if (!(error instanceof CheckError && error.status === 409)) console.error('產生離職清單失敗：', error.message); }
}

// 復職時：進行中的離職項目不再需要
export async function cancelOffboardingTasks(pool, employeeId) {
  try { await pool.execute(`UPDATE employee_tasks SET status = 'skipped', note = '員工已復職', doneAt = NOW() WHERE employeeId = ? AND kind = 'offboarding' AND status = 'open'`, [employeeId]); }
  catch (error) { console.error('取消離職清單失敗：', error.message); }
}

const SELECT_TASKS = `SELECT t.id, t.batchId, t.employeeId, t.kind, t.title, t.description, t.assigneeType, t.assigneeEmployeeId, DATE_FORMAT(t.anchorDate, '%Y-%m-%d') AS anchorDate,
    DATE_FORMAT(t.dueDate, '%Y-%m-%d') AS dueDate, t.actionLink, t.status, DATE_FORMAT(t.doneAt, '%Y-%m-%d %H:%i') AS doneAt, t.doneBy, t.note, t.sortOrder,
    DATE_FORMAT(t.created_at, '%Y-%m-%d') AS createdAt, DATEDIFF(CURDATE(), t.dueDate) AS overdueDays,
    e.name AS employeeName, e.department, e.active AS employeeActive, a.name AS assigneeName
  FROM employee_tasks t JOIN employees e ON e.employeeId = t.employeeId LEFT JOIN employees a ON a.employeeId = t.assigneeEmployeeId`;
const shapeTask = (r) => ({ ...r, employeeActive: !!r.employeeActive, overdueDays: Number(r.overdueDays), overdue: r.status === 'open' && Number(r.overdueDays) > 0 });

function parseItems(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw new CheckError(400, '至少要有一個項目');
  if (raw.length > 30) throw new CheckError(400, '一份範本最多 30 個項目');
  return raw.map((it) => {
    const title = String(it.title ?? '').trim();
    if (!title) throw new CheckError(400, '每個項目都要填寫名稱');
    if (title.length > 100) throw new CheckError(400, '項目名稱最多 100 個字');
    const description = it.description ? String(it.description).trim() : '';
    if (description.length > 500) throw new CheckError(400, '項目說明最多 500 個字');
    if (!ASSIGNEE_TYPES.includes(it.assigneeType)) throw new CheckError(400, '負責人類型不正確');
    if (it.assigneeType === 'person' && !it.assigneeEmployeeId) throw new CheckError(400, '請指定負責的人員');
    const offset = Number(it.dueOffsetDays ?? 0);
    if (!Number.isInteger(offset) || offset < -90 || offset > 365) throw new CheckError(400, '期限天數必須是 -90～365 的整數');
    if (!validLink(it.actionLink)) throw new CheckError(400, '前往連結必須是系統內的網址（以 / 開頭）');
    return { title, description: description || null, assigneeType: it.assigneeType, assigneeEmployeeId: it.assigneeType === 'person' ? String(it.assigneeEmployeeId) : null, dueOffsetDays: offset, actionLink: it.actionLink || null };
  });
}

export function registerChecklistRoutes(api, { pool, requireRole }) {
  const manage = requireRole(...MANAGE_ROLES);
  const fail = (res, error, fallback) => {
    if (error instanceof CheckError) return res.status(error.status).json({ error: error.message });
    console.error(fallback, error);
    return res.status(500).json({ error: fallback });
  };

  // ---- 範本 ----
  const loadTemplates = async (where = '', params = []) => {
    const [templates] = await pool.execute(`SELECT id, kind, name, department, active FROM checklist_templates ${where} ORDER BY kind DESC, id`, params);
    if (templates.length === 0) return [];
    const [items] = await pool.query('SELECT id, templateId, sortOrder, title, description, assigneeType, assigneeEmployeeId, dueOffsetDays, actionLink FROM checklist_template_items WHERE templateId IN (?) ORDER BY sortOrder, id', [templates.map((t) => t.id)]);
    return templates.map((t) => ({ ...t, active: !!t.active, items: items.filter((i) => i.templateId === t.id) }));
  };
  const saveItems = async (templateId, items) => {
    await pool.execute('DELETE FROM checklist_template_items WHERE templateId = ?', [templateId]);
    for (const [index, it] of items.entries()) {
      await pool.execute('INSERT INTO checklist_template_items (templateId, sortOrder, title, description, assigneeType, assigneeEmployeeId, dueOffsetDays, actionLink) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [templateId, index, it.title, it.description, it.assigneeType, it.assigneeEmployeeId, it.dueOffsetDays, it.actionLink]);
    }
  };
  const parseTemplate = async (body) => {
    if (!KINDS.includes(body.kind)) throw new CheckError(400, '清單類型不正確');
    const name = String(body.name ?? '').trim();
    if (!name) throw new CheckError(400, '請填寫範本名稱');
    if (name.length > 60) throw new CheckError(400, '範本名稱最多 60 個字');
    const department = body.department ? String(body.department).trim().slice(0, 100) : null;
    const items = parseItems(body.items);
    for (const it of items) if (it.assigneeEmployeeId) await assertEmployee(pool, it.assigneeEmployeeId);
    return { kind: body.kind, name, department, active: body.active !== false, items };
  };

  api.get('/checklist-templates', manage, async (req, res) => { try { res.json(await loadTemplates()); } catch (e) { fail(res, e, '讀取清單範本失敗'); } });
  api.post('/checklist-templates', manage, async (req, res) => {
    try {
      const t = await parseTemplate(req.body);
      const [r] = await pool.execute('INSERT INTO checklist_templates (kind, name, department, active) VALUES (?, ?, ?, ?)', [t.kind, t.name, t.department, t.active]);
      await saveItems(r.insertId, t.items);
      res.status(201).json((await loadTemplates('WHERE id = ?', [r.insertId]))[0]);
    } catch (e) { fail(res, e, '新增清單範本失敗'); }
  });
  api.put('/checklist-templates/:id', manage, async (req, res) => {
    try {
      const [[found]] = await pool.execute('SELECT id FROM checklist_templates WHERE id = ?', [req.params.id]);
      if (!found) throw new CheckError(404, '找不到這份範本');
      const t = await parseTemplate(req.body);
      await pool.execute('UPDATE checklist_templates SET kind = ?, name = ?, department = ?, active = ? WHERE id = ?', [t.kind, t.name, t.department, t.active, req.params.id]);
      await saveItems(req.params.id, t.items);
      res.json((await loadTemplates('WHERE id = ?', [req.params.id]))[0]);
    } catch (e) { fail(res, e, '修改清單範本失敗'); }
  });
  api.delete('/checklist-templates/:id', manage, async (req, res) => {
    try {
      const [r] = await pool.execute('DELETE FROM checklist_templates WHERE id = ?', [req.params.id]);
      if (r.affectedRows === 0) throw new CheckError(404, '找不到這份範本');
      res.json({ message: '已刪除' });
    } catch (e) { fail(res, e, '刪除清單範本失敗'); }
  });
  // 載入預設範本：只補上還沒有任何範本的類型
  api.post('/checklist-templates/defaults', manage, async (req, res) => {
    try {
      let created = 0;
      for (const kind of KINDS) {
        const [[has]] = await pool.execute('SELECT COUNT(*) AS n FROM checklist_templates WHERE kind = ?', [kind]);
        if (has.n > 0) continue;
        const d = DEFAULTS[kind];
        const [r] = await pool.execute('INSERT INTO checklist_templates (kind, name, department, active) VALUES (?, ?, NULL, TRUE)', [kind, d.name]);
        await saveItems(r.insertId, d.items.map(([title, description, assigneeType, dueOffsetDays, actionLink]) => ({ title, description: description || null, assigneeType, assigneeEmployeeId: null, dueOffsetDays, actionLink })));
        created += 1;
      }
      if (created === 0) throw new CheckError(409, '已經有範本了，不會覆蓋');
      res.status(201).json(await loadTemplates());
    } catch (e) { fail(res, e, '載入預設範本失敗'); }
  });

  // ---- 清單 ----
  api.get('/checklists', manage, async (req, res) => {
    try {
      const where = []; const params = [];
      if (KINDS.includes(String(req.query.kind))) { where.push('t.kind = ?'); params.push(String(req.query.kind)); }
      if (req.query.employeeId) { where.push('t.employeeId = ?'); params.push(String(req.query.employeeId)); }
      const [rows] = await pool.execute(`${SELECT_TASKS} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY t.created_at DESC, t.batchId, t.sortOrder, t.id`, params);
      const runs = new Map();
      for (const task of rows.map(shapeTask)) {
        if (!runs.has(task.batchId)) runs.set(task.batchId, { batchId: task.batchId, employeeId: task.employeeId, employeeName: task.employeeName, department: task.department, employeeActive: task.employeeActive, kind: task.kind, anchorDate: task.anchorDate, createdAt: task.createdAt, tasks: [] });
        runs.get(task.batchId).tasks.push(task);
      }
      let list = [...runs.values()].map((r) => {
        const finished = r.tasks.filter((t) => t.status !== 'open').length;
        return { ...r, total: r.tasks.length, finished, overdue: r.tasks.filter((t) => t.overdue).length, complete: finished === r.tasks.length };
      });
      if (req.query.state === 'open') list = list.filter((r) => !r.complete);
      if (req.query.state === 'done') list = list.filter((r) => r.complete);
      res.json(list);
    } catch (e) { fail(res, e, '讀取到離職清單失敗'); }
  });

  api.get('/checklists/summary', manage, async (req, res) => {
    try {
      const [rows] = await pool.execute(`${SELECT_TASKS} WHERE t.status = 'open' ORDER BY t.dueDate, t.id`);
      const tasks = rows.map(shapeTask);
      const soon = tasks.filter((t) => !t.overdue && t.overdueDays >= -7);
      res.json({ open: tasks.length, overdue: tasks.filter((t) => t.overdue).length, soon: soon.length, items: tasks.filter((t) => t.overdue || t.overdueDays >= -7).slice(0, 5) });
    } catch (e) { fail(res, e, '讀取到離職清單摘要失敗'); }
  });

  api.post('/checklists/generate', manage, async (req, res) => {
    try {
      const anchor = req.body.anchorDate ? String(req.body.anchorDate) : undefined;
      if (anchor && !isDate(anchor)) throw new CheckError(400, '基準日格式不正確');
      const r = await generateChecklist(pool, String(req.body.employeeId ?? ''), String(req.body.kind ?? ''), { anchorDate: anchor });
      if (r.created === 0) throw new CheckError(400, '沒有符合的範本，請先到「範本」建立或載入預設範本');
      res.status(201).json(r);
    } catch (e) { fail(res, e, '產生清單失敗'); }
  });

  api.post('/checklists/:batchId/tasks', manage, async (req, res) => {
    try {
      const [[first]] = await pool.execute('SELECT employeeId, kind, anchorDate FROM employee_tasks WHERE batchId = ? LIMIT 1', [req.params.batchId]);
      if (!first) throw new CheckError(404, '找不到這份清單');
      const [item] = parseItems([{ title: req.body.title, description: req.body.description, assigneeType: req.body.assigneeType, assigneeEmployeeId: req.body.assigneeEmployeeId, dueOffsetDays: 0, actionLink: req.body.actionLink }]);
      if (!isDate(req.body.dueDate)) throw new CheckError(400, '請填寫正確的期限');
      const emp = await assertEmployee(pool, first.employeeId);
      const who = await resolveAssignee(pool, item, emp);
      const [[{ next }]] = await pool.execute('SELECT COALESCE(MAX(sortOrder), 0) + 1 AS next FROM employee_tasks WHERE batchId = ?', [req.params.batchId]);
      const [r] = await pool.execute(
        `INSERT INTO employee_tasks (batchId, employeeId, kind, title, description, assigneeType, assigneeEmployeeId, anchorDate, dueDate, actionLink, sortOrder) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [req.params.batchId, first.employeeId, first.kind, item.title, item.description, who.type, who.id, first.anchorDate, req.body.dueDate, item.actionLink, next]
      );
      res.status(201).json(shapeTask((await pool.execute(`${SELECT_TASKS} WHERE t.id = ?`, [r.insertId]))[0][0]));
    } catch (e) { fail(res, e, '新增項目失敗'); }
  });

  // 完成、略過、還原：人資與管理員可處理所有項目；其他人只能處理指派給自己的，而且不能略過
  api.put('/checklist-tasks/:id/status', async (req, res) => {
    try {
      const [[task]] = await pool.execute('SELECT id, assigneeEmployeeId, assigneeType FROM employee_tasks WHERE id = ?', [req.params.id]);
      if (!task) throw new CheckError(404, '找不到這個項目');
      const isManager = MANAGE_ROLES.includes(req.user.role);
      const mine = !!req.user.employeeId && task.assigneeEmployeeId === req.user.employeeId;
      if (!isManager && !mine) return res.status(403).json({ error: '權限不足' });
      const status = String(req.body.status ?? '');
      if (!['open', 'done', 'skipped'].includes(status)) throw new CheckError(400, '狀態不正確');
      if (status === 'skipped' && !isManager) return res.status(403).json({ error: '權限不足' });
      const note = req.body.note ? String(req.body.note).trim().slice(0, 255) : null;
      await pool.execute(
        status === 'open' ? 'UPDATE employee_tasks SET status = ?, doneAt = NULL, doneBy = NULL, note = ? WHERE id = ?' : 'UPDATE employee_tasks SET status = ?, doneAt = NOW(), doneBy = ?, note = ? WHERE id = ?',
        status === 'open' ? [status, note, req.params.id] : [status, req.user.username, note, req.params.id]
      );
      res.json(shapeTask((await pool.execute(`${SELECT_TASKS} WHERE t.id = ?`, [req.params.id]))[0][0]));
    } catch (e) { fail(res, e, '更新項目失敗'); }
  });

  api.delete('/checklist-tasks/:id', manage, async (req, res) => {
    try {
      const [r] = await pool.execute('DELETE FROM employee_tasks WHERE id = ?', [req.params.id]);
      if (r.affectedRows === 0) throw new CheckError(404, '找不到這個項目');
      res.json({ message: '已刪除' });
    } catch (e) { fail(res, e, '刪除項目失敗'); }
  });

  // 「我的入口」的待辦：指派給我的項目（人資型的在「到離職清單」頁處理）
  api.get('/my-tasks', async (req, res) => {
    try {
      if (!req.user.employeeId) return res.json([]);
      const [rows] = await pool.execute(`${SELECT_TASKS} WHERE t.status = 'open' AND t.assigneeEmployeeId = ? ORDER BY t.dueDate, t.id`, [req.user.employeeId]);
      res.json(rows.map(shapeTask));
    } catch (e) { fail(res, e, '讀取我的待辦失敗'); }
  });
}

// 每日排程：逾期未完成的項目，通知人資一次（並個別通知負責人，需開啟個人通知）
export async function checkChecklistOverdue(pool) {
  const summary = { notified: 0 };
  try {
    const [rows] = await pool.execute(`${SELECT_TASKS} WHERE t.status = 'open' AND t.dueDate < CURDATE() AND t.overdueNotifiedAt IS NULL`);
    if (rows.length === 0) return summary;
    const lines = rows.map((r) => `[${KIND_LABELS[r.kind]}] ${r.employeeName}（${r.employeeId}）：${r.title}，期限 ${r.dueDate}，負責人 ${r.assigneeName ?? '人資'}`);
    await sendNotification(pool, '到離職清單有項目逾期', `以下項目已逾期尚未完成：\n${lines.join('\n')}`);
    const byPerson = new Map();
    for (const r of rows) if (r.assigneeEmployeeId) byPerson.set(r.assigneeEmployeeId, [...(byPerson.get(r.assigneeEmployeeId) ?? []), r]);
    for (const [id, list] of byPerson) {
      const [[person]] = await pool.execute('SELECT email FROM employees WHERE employeeId = ? AND active = TRUE', [id]);
      if (person?.email) await sendPersonal(pool, [person.email], '您有逾期的到離職待辦', list.map((r) => `・${r.employeeName}：${r.title}（期限 ${r.dueDate}）`).join('\n'));
    }
    await pool.query('UPDATE employee_tasks SET overdueNotifiedAt = NOW() WHERE id IN (?)', [rows.map((r) => r.id)]);
    summary.notified = rows.length;
  } catch (error) { console.error('到離職清單逾期檢查失敗：', error.message); }
  return summary;
}
