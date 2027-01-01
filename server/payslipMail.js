// 以 email 寄送加密 PDF 薪資單。
//   * 員工在「我的薪資單」自訂 PDF 開啟密碼（可逆加密保存：金鑰由 JWT_SECRET 衍生，不在資料庫裡）
//   * 人資在「發布薪資單」區預覽收件名單、寄測試信、逐人寄送、重寄失敗的
//   * 只寄給：在職、有 email、網域在允許清單內、已設定密碼的員工；信件本文沒有金額也沒有密碼
//   * PDF 只在記憶體產生，不存檔；寄送在背景逐人執行，結果寫在 payslip_mail_log
import crypto from 'crypto';
import { PayslipError, buildPayslip, isUnlocked } from './payslips.js';
import { getSnapshot } from './payroll.js';
import { renderPayslipPdf } from './payslipPdf.js';
import { isSmtpConfigured, sendMailDirect } from './notifications.js';
import { getBranding } from './branding.js';

export const MIN_PASSWORD_LENGTH = 8;
const STALE_QUEUE_MINUTES = 10;       // 排隊超過這麼久（例如寄送途中後端重啟）視為可以重寄
const running = new Set();            // 正在寄送的月份
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m ?? ''));
const validEmail = (e) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(String(e ?? ''));
const domainOf = (e) => String(e).slice(String(e).lastIndexOf('@') + 1).toLowerCase();

export async function ensurePayslipMailSchema(pool) {
  await pool.execute(`CREATE TABLE IF NOT EXISTS payslip_mail_settings (id TINYINT PRIMARY KEY, enabled BOOLEAN NOT NULL DEFAULT FALSE, allowedDomains VARCHAR(500) NOT NULL DEFAULT '', updatedBy VARCHAR(100) NULL, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`);
  await pool.execute('INSERT IGNORE INTO payslip_mail_settings (id) VALUES (1)');
  await pool.execute(`CREATE TABLE IF NOT EXISTS payslip_pdf_passwords (employeeId VARCHAR(50) PRIMARY KEY, passwordEnc VARCHAR(400) NOT NULL, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`);
  await pool.execute(`CREATE TABLE IF NOT EXISTS payslip_mail_log (id BIGINT AUTO_INCREMENT PRIMARY KEY, month CHAR(7) NOT NULL, employeeId VARCHAR(50) NOT NULL, email VARCHAR(255) NULL, status ENUM('queued', 'sent', 'failed') NOT NULL, reason VARCHAR(255) NULL, attempts INT NOT NULL DEFAULT 0, lastAttemptAt DATETIME NULL, sentAt DATETIME NULL, sentBy VARCHAR(100) NULL, UNIQUE KEY uniq_payslip_mail (month, employeeId))`);
}

// ---- 密碼：規則與加密保存 ----
export function validatePdfPassword(password) {
  const p = String(password ?? '');
  if (p.length < MIN_PASSWORD_LENGTH) throw new PayslipError(400, `密碼至少 ${MIN_PASSWORD_LENGTH} 個字元`);
  if (p.length > 100) throw new PayslipError(400, '密碼最多 100 個字元');   // AES-256 PDF 上限是 127；加密後的密文遠小於資料欄位 400
  if (!/^[\x21-\x7e]+$/.test(p)) throw new PayslipError(400, '密碼只能用英文字母、數字與符號（不能有空白或中文），避免有些 PDF 閱讀器打不開');
  if (/^\d+$/.test(p)) throw new PayslipError(400, '密碼不能全部是數字，請加入英文字母');
  if (new Set(p).size < 3) throw new PayslipError(400, '密碼太簡單，請使用更多種不同的字元');
  return p;
}
const key = () => {
  if (!process.env.JWT_SECRET) throw new Error('缺少 JWT_SECRET，無法加密 PDF 密碼');
  return Buffer.from(crypto.hkdfSync('sha256', process.env.JWT_SECRET, 'hrms', 'payslip-pdf-password', 32));
};
export function encryptPassword(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}
export function decryptPassword(stored) {
  const raw = Buffer.from(String(stored), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

// ---- 設定 ----
export function normalizeDomains(input) {
  const list = (Array.isArray(input) ? input : String(input ?? '').split(/[\s,;，、；]+/)).map((d) => String(d).trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
  for (const d of list) if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)) throw new PayslipError(400, `網域格式不正確：${d}（請填像 example.com 這樣的網域）`);
  if (list.length > 20) throw new PayslipError(400, '允許的網域最多 20 個');
  return [...new Set(list)];
}
async function readSettings(pool) {
  const [[row]] = await pool.execute('SELECT enabled, allowedDomains FROM payslip_mail_settings WHERE id = 1');
  return { enabled: !!row?.enabled, domains: row?.allowedDomains ? row.allowedDomains.split(',').filter(Boolean) : [] };
}
async function settingsView(pool) {
  const s = await readSettings(pool);
  const [rows] = await pool.execute(
    `SELECT LOWER(SUBSTRING_INDEX(email, '@', -1)) AS domain, COUNT(*) AS n FROM employees WHERE active = TRUE AND email LIKE '%@%' GROUP BY domain ORDER BY n DESC LIMIT 5`);
  return { enabled: s.enabled, allowedDomains: s.domains, smtpReady: await isSmtpConfigured(pool), suggestedDomains: rows.map((r) => ({ domain: r.domain, count: Number(r.n) })), minPasswordLength: MIN_PASSWORD_LENGTH };
}

// ---- 員工：自己的 PDF 密碼 ----
const requireEmployee = (user) => { if (!user.employeeId) throw new PayslipError(403, '這個帳號沒有對應的員工資料'); return user.employeeId; };
async function passwordStatus(pool, user) {
  const employeeId = requireEmployee(user);
  const s = await readSettings(pool);
  const [[row]] = await pool.execute('SELECT updatedAt FROM payslip_pdf_passwords WHERE employeeId = ?', [employeeId]);
  return { enabled: s.enabled, set: !!row, updatedAt: row?.updatedAt ?? null, minLength: MIN_PASSWORD_LENGTH };
}
async function setPassword(pool, user, password) {
  const employeeId = requireEmployee(user);
  if (!(await readSettings(pool)).enabled) throw new PayslipError(409, '公司尚未啟用以 email 寄送 PDF 薪資單');
  if (!isUnlocked(user)) throw new PayslipError(403, '請先驗證身分才能設定 PDF 密碼', 'LOCKED');
  const plain = validatePdfPassword(password);
  await pool.execute('INSERT INTO payslip_pdf_passwords (employeeId, passwordEnc) VALUES (?, ?) ON DUPLICATE KEY UPDATE passwordEnc = VALUES(passwordEnc)', [employeeId, encryptPassword(plain)]);
}
async function clearPassword(pool, user) {
  const employeeId = requireEmployee(user);
  if (!isUnlocked(user)) throw new PayslipError(403, '請先驗證身分才能清除 PDF 密碼', 'LOCKED');
  await pool.execute('DELETE FROM payslip_pdf_passwords WHERE employeeId = ?', [employeeId]);
}

// ---- 人資：收件名單 ----
async function loadPublished(pool, month) {
  if (!isMonth(month)) throw new PayslipError(400, '月份格式不正確');
  const snapshot = await getSnapshot(pool, month);
  if (!snapshot) throw new PayslipError(404, '找不到該月份的快照');
  if (!snapshot.publishedAt) throw new PayslipError(409, '要先發布這個月份的薪資單，才能用 email 寄送');
  return snapshot;
}
async function buildRows(pool, month, snapshot) {
  const s = await readSettings(pool);
  const ids = snapshot.items.map((i) => i.employeeId);
  if (ids.length === 0) return { settings: s, rows: [] };
  const mark = ids.map(() => '?').join(',');
  const [emps] = await pool.execute(`SELECT employeeId, name, department, email, active FROM employees WHERE employeeId IN (${mark})`, ids);
  const [pw] = await pool.execute(`SELECT employeeId FROM payslip_pdf_passwords WHERE employeeId IN (${mark})`, ids);
  const [logs] = await pool.execute(
    "SELECT employeeId, status, reason, attempts, DATE_FORMAT(sentAt, '%Y-%m-%d %H:%i') AS sentAt, TIMESTAMPDIFF(MINUTE, lastAttemptAt, NOW()) AS minutesAgo FROM payslip_mail_log WHERE month = ?", [month]);
  const [tg] = await pool.execute('SELECT employeeId FROM payslip_publish_targets WHERE snapshotId = ?', [snapshot.id]);
  const targetSet = tg.length > 0 ? new Set(tg.map((t) => t.employeeId)) : null;   // 試行發布：只有名單內的人能寄
  const empBy = new Map(emps.map((e) => [e.employeeId, e]));
  const hasPw = new Set(pw.map((r) => r.employeeId));
  const logBy = new Map(logs.map((l) => [l.employeeId, l]));
  const rows = snapshot.items.map((item) => {
    const e = empBy.get(item.employeeId);
    const log = logBy.get(item.employeeId);
    let state = 'ready';
    let reason = null;
    if (log?.status === 'sent') state = 'sent';
    else if (!e || !e.active) { state = 'inactive'; reason = '已離職或停用'; }
    else if (targetSet && !targetSet.has(item.employeeId)) { state = 'notPublished'; reason = '試行發布，尚未發布給這位'; }
    else if (!validEmail(e.email)) { state = 'noEmail'; reason = '沒有 email'; }
    else if (s.domains.length === 0 || !s.domains.includes(domainOf(e.email))) { state = 'badDomain'; reason = `網域 ${domainOf(e.email)} 不在允許清單`; }
    else if (!hasPw.has(item.employeeId)) { state = 'noPassword'; reason = '員工還沒設定 PDF 密碼'; }
    else if (log?.status === 'failed') { state = 'failed'; reason = log.reason; }
    else if (log?.status === 'queued' && Number(log.minutesAgo) < STALE_QUEUE_MINUTES) state = 'queued';
    return { employeeId: item.employeeId, name: e?.name ?? item.employeeName, department: e?.department ?? item.department ?? null, email: e?.email ?? null, state, reason, sentAt: log?.sentAt ?? null, attempts: Number(log?.attempts ?? 0) };
  });
  return { settings: s, rows };
}
export async function preview(pool, month) {
  const snapshot = await loadPublished(pool, month);
  const { settings, rows } = await buildRows(pool, month, snapshot);
  const counts = {};
  for (const r of rows) counts[r.state] = (counts[r.state] ?? 0) + 1;
  return { month, enabled: settings.enabled, smtpReady: await isSmtpConfigured(pool), domainsConfigured: settings.domains.length > 0, running: running.has(month), counts, rows };
}

// ---- 寄送 ----
function mailText(name, month) {
  return `${name} 您好：\n\n${month} 的薪資單已寄出，請見附件（加密 PDF）。\n\n開啟密碼是你在系統「我的薪資單」設定的「PDF 密碼」。這封信裡沒有密碼，也沒有金額。忘記密碼的話，請登入系統重新設定，再請人資補寄。\n\n這份文件屬於個人機密，請勿轉寄給他人；看完後建議刪除信件與檔案。\n\n如有疑問請洽人資。`;
}
async function sendOne(pool, month, snapshot, row, company) {
  const [[pwRow]] = await pool.execute('SELECT passwordEnc FROM payslip_pdf_passwords WHERE employeeId = ?', [row.employeeId]);
  if (!pwRow) throw new Error('員工還沒設定 PDF 密碼');
  const item = snapshot.items.find((i) => i.employeeId === row.employeeId);
  const pdf = await renderPayslipPdf(buildPayslip(item, snapshot), { password: decryptPassword(pwRow.passwordEnc), company });
  await sendMailDirect(pool, { to: row.email, subject: `${month} 薪資單（加密 PDF）`, text: mailText(row.name, month), attachments: [{ filename: `payslip-${month}.pdf`, content: pdf, contentType: 'application/pdf' }] });
}
async function runSend(pool, month, snapshot, targets, actor) {
  try {
    const company = (await getBranding(pool)).siteTitle || '';
    const delay = Number(process.env.PAYSLIP_MAIL_DELAY_MS ?? 400);
    for (const [i, row] of targets.entries()) {
      try {
        await sendOne(pool, month, snapshot, row, company);
        await pool.execute("UPDATE payslip_mail_log SET status = 'sent', reason = NULL, sentAt = NOW(), attempts = attempts + 1, lastAttemptAt = NOW() WHERE month = ? AND employeeId = ?", [month, row.employeeId]);
      } catch (error) {
        await pool.execute("UPDATE payslip_mail_log SET status = 'failed', reason = ?, attempts = attempts + 1, lastAttemptAt = NOW() WHERE month = ? AND employeeId = ?", [String(error.message).slice(0, 250), month, row.employeeId]).catch(() => {});
      }
      if (i < targets.length - 1) await sleep(delay);   // 每封之間稍微間隔，避免被郵件伺服器擋；最後一封不用等
    }
  } catch (error) { console.error('寄送薪資單失敗：', error.message); }
  finally { running.delete(month); }
}
export async function startSend(pool, actor, month, { employeeIds, resend } = {}) {
  const s = await readSettings(pool);
  if (!s.enabled) throw new PayslipError(409, '尚未啟用以 email 寄送 PDF 薪資單（系統設定 → 薪資單 PDF 寄送）');
  if (s.domains.length === 0) throw new PayslipError(409, '請先在系統設定指定允許寄送的 email 網域');
  if (!(await isSmtpConfigured(pool))) throw new PayslipError(409, '尚未設定郵件寄送（系統設定 → 通知）');
  if (running.has(month)) throw new PayslipError(409, '這個月份正在寄送中，請稍後');
  const snapshot = await loadPublished(pool, month);
  const { rows } = await buildRows(pool, month, snapshot);
  const wanted = Array.isArray(employeeIds) && employeeIds.length > 0 ? new Set(employeeIds.map(String)) : null;
  const sendable = new Set(resend ? ['ready', 'failed', 'sent'] : ['ready', 'failed']);
  const targets = rows.filter((r) => (!wanted || wanted.has(r.employeeId)) && sendable.has(r.state) && (r.state !== 'sent' || wanted));
  if (targets.length === 0) throw new PayslipError(400, '沒有可以寄送的人（沒有 email、網域不符、沒設密碼或已寄出的都會略過）');
  running.add(month);
  try {
    for (const r of targets) {
      await pool.execute(
        `INSERT INTO payslip_mail_log (month, employeeId, email, status, lastAttemptAt, sentBy) VALUES (?, ?, ?, 'queued', NOW(), ?)
         ON DUPLICATE KEY UPDATE email = VALUES(email), status = 'queued', reason = NULL, lastAttemptAt = NOW(), sentBy = VALUES(sentBy)`, [month, r.employeeId, r.email, actor.username]);
    }
  } catch (error) { running.delete(month); throw error; }
  runSend(pool, month, snapshot, targets, actor);   // 背景逐人寄送，畫面用預覽 API 查進度
  return { queued: targets.length, skipped: rows.length - targets.length };
}

// 測試信：用虛構資料，寄給操作者自己（網域也要在允許清單內），確認郵件伺服器、附件與密碼都正常。
// 操作者自己設定過 PDF 密碼就用那組（可順便驗證自己的密碼打得開，也不會在畫面上顯示）；沒設定才用隨機密碼並顯示在畫面上
export async function sendTest(pool, user) {
  const s = await readSettings(pool);
  if (s.domains.length === 0) throw new PayslipError(409, '請先在系統設定指定允許寄送的 email 網域');
  if (!(await isSmtpConfigured(pool))) throw new PayslipError(409, '尚未設定郵件寄送（系統設定 → 通知）');
  const [[me]] = await pool.execute('SELECT e.email, e.name, e.employeeId FROM users u JOIN employees e ON e.employeeId = u.employee_id WHERE u.id = ?', [user.sub]);
  if (!me || !validEmail(me.email)) throw new PayslipError(400, '你的帳號沒有對應的員工 email，無法寄測試信');
  if (!s.domains.includes(domainOf(me.email))) throw new PayslipError(400, `你的 email 網域 ${domainOf(me.email)} 不在允許清單內`);
  const [[own]] = me.employeeId ? await pool.execute('SELECT passwordEnc FROM payslip_pdf_passwords WHERE employeeId = ?', [me.employeeId]) : [[null]];
  const usedOwnPassword = !!own;
  const password = usedOwnPassword ? decryptPassword(own.passwordEnc) : `Test${crypto.randomBytes(4).toString('hex')}`;
  const slip = { month: '2000-01', payDate: null, employeeId: 'SAMPLE', employeeName: '範例員工', department: '範例部門', earnings: [{ key: 'salary', amount: 40000 }, { key: 'overtime', amount: 1200, hours: 2 }], deductions: [{ key: 'labor', amount: 970 }, { key: 'health', amount: 622 }], totalEarnings: 41200, totalDeductions: 1592, net: 39608, insured: { labor: 40100, health: 40100, pension: 40100 }, serviceDays: null };
  const pdf = await renderPayslipPdf(slip, { password, company: (await getBranding(pool)).siteTitle || '' });
  await sendMailDirect(pool, { to: me.email, subject: '【測試】薪資單（加密 PDF）', text: `${mailText(me.name, '範例')}\n\n※ 這是測試信，內容是虛構的範例資料。`, attachments: [{ filename: 'payslip-sample.pdf', content: pdf, contentType: 'application/pdf' }] });
  return { sentTo: me.email, password: usedOwnPassword ? null : password, usedOwnPassword };
}

export function registerPayslipMailRoutes(api, { pool, requireRole, salaryRoles }) {
  const fail = (res, error, fallback) => {
    if (error instanceof PayslipError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error(fallback, error);
    return res.status(500).json({ error: fallback });
  };
  const hr = requireRole(...salaryRoles);
  api.get('/my-payslips/pdf-password', async (req, res) => { try { res.json(await passwordStatus(pool, req.user)); } catch (e) { fail(res, e, '讀取 PDF 密碼狀態失敗'); } });
  api.put('/my-payslips/pdf-password', async (req, res) => { try { await setPassword(pool, req.user, req.body?.password); res.json({ message: 'PDF 密碼已設定', ...(await passwordStatus(pool, req.user)) }); } catch (e) { fail(res, e, '設定 PDF 密碼失敗'); } });
  api.delete('/my-payslips/pdf-password', async (req, res) => { try { await clearPassword(pool, req.user); res.json({ message: 'PDF 密碼已清除' }); } catch (e) { fail(res, e, '清除 PDF 密碼失敗'); } });

  api.get('/payslip-mail/settings', hr, async (req, res) => { try { res.json(await settingsView(pool)); } catch (e) { fail(res, e, '讀取薪資單寄送設定失敗'); } });
  api.put('/payslip-mail/settings', requireRole('admin'), async (req, res) => {
    try {
      const domains = normalizeDomains(req.body?.allowedDomains);
      const enabled = !!req.body?.enabled;
      if (enabled && domains.length === 0) throw new PayslipError(400, '啟用前請先填寫允許寄送的 email 網域');
      await pool.execute('UPDATE payslip_mail_settings SET enabled = ?, allowedDomains = ?, updatedBy = ? WHERE id = 1', [enabled, domains.join(','), req.user.username]);
      res.json({ message: '薪資單寄送設定已儲存', ...(await settingsView(pool)) });
    } catch (e) { fail(res, e, '儲存薪資單寄送設定失敗'); }
  });
  api.post('/payslip-mail/test', hr, async (req, res) => { try { res.json({ message: '測試信已寄出', ...(await sendTest(pool, req.user)) }); } catch (e) { fail(res, e, '寄送測試信失敗'); } });
  api.get('/payslip-mail/:month', hr, async (req, res) => { try { res.json(await preview(pool, req.params.month)); } catch (e) { fail(res, e, '讀取收件名單失敗'); } });
  api.post('/payslip-mail/:month/send', hr, async (req, res) => { try { res.json({ message: '已開始寄送', ...(await startSend(pool, req.user, req.params.month, req.body ?? {})) }); } catch (e) { fail(res, e, '寄送薪資單失敗'); } });
}
