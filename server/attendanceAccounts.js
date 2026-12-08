// 批次設定「考勤帳號」（比對外部打卡系統匯出資料用）：
// 來源可以是貼上的兩欄文字（姓名／員工編號／Email、考勤帳號），或外部系統匯出檔（自動取出帳號與姓名）。
// 先預覽比對結果，確認後才寫入。
import * as XLSX from 'xlsx';

export class AccountMapError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// 匯出檔（請假、考勤明細、加班都適用）：找出「人員帳號／員工帳號」與「人員姓名／員工姓名」兩欄，同一組只取一次
export function parseAccountPairs(buffer) {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, raw: false, defval: '' });
  const header = (rows[0] ?? []).map((c) => String(c ?? '').trim());
  const find = (names) => header.findIndex((c) => names.includes(c));
  const account = find(['人員帳號', '員工帳號']);
  const name = find(['人員姓名', '員工姓名']);
  if (account === -1 || name === -1) throw new AccountMapError(400, '檔案需包含「人員帳號（或員工帳號）」與「人員姓名（或員工姓名）」欄位');
  const seen = new Map();
  for (const row of rows.slice(1)) {
    const a = String(row[account] ?? '').trim();
    const n = String(row[name] ?? '').trim();
    if (a && n && !seen.has(`${a}|${n}`)) seen.set(`${a}|${n}`, { key: n, account: a });
  }
  return [...seen.values()];
}

// 貼上的文字：每行「識別 [Tab、逗號或空白] 考勤帳號」，識別可以是姓名、員工編號或 Email
export function parsePastedPairs(text) {
  const entries = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const parts = line.trim().split(/\t|,|，|\s{2,}/).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) entries.push({ key: parts[0], account: parts[1] });
    else if (parts.length === 1 && /\s/.test(parts[0])) { const [k, a] = parts[0].split(/\s+/); if (k && a) entries.push({ key: k, account: a }); }
  }
  return entries;
}

// 逐筆比對員工，並判斷狀態：
// ok＝可設定；same＝已經是這個帳號；changed＝會取代原本不同的帳號；unmatched＝找不到員工；ambiguous＝同名多人；conflict＝這個帳號已被別人使用
export async function previewMapping(pool, entries) {
  if (!Array.isArray(entries) || entries.length === 0) throw new AccountMapError(400, '沒有可比對的資料');
  if (entries.length > 1000) throw new AccountMapError(400, '一次最多 1000 筆');
  const [employees] = await pool.execute('SELECT employeeId, name, email, active, attendanceAccount FROM employees ORDER BY active DESC, employeeId');
  const byAccount = new Map(employees.filter((e) => e.attendanceAccount).map((e) => [e.attendanceAccount, e]));
  const find = (key) => {
    const k = String(key).trim();
    const byId = employees.filter((e) => e.employeeId === k);
    if (byId.length === 1) return byId;
    const byEmail = employees.filter((e) => e.email && e.email.toLowerCase() === k.toLowerCase());
    if (byEmail.length === 1) return byEmail;
    const byName = employees.filter((e) => e.name === k);
    const active = byName.filter((e) => e.active);
    return active.length === 1 ? active : byName; // 同名時優先在職者
  };
  const claimed = new Map(); // 這批裡同一帳號指定給誰，避免兩人用同一帳號
  return entries.map((entry) => {
    const account = String(entry.account ?? '').trim();
    const base = { key: String(entry.key ?? '').trim(), account };
    if (!base.key || !account || account.length > 100) return { ...base, status: 'unmatched' };
    const matches = find(base.key);
    if (matches.length === 0) return { ...base, status: 'unmatched' };
    if (matches.length > 1) return { ...base, status: 'ambiguous' };
    const employee = matches[0];
    const result = { ...base, employeeId: employee.employeeId, employeeName: employee.name, current: employee.attendanceAccount };
    const holder = byAccount.get(account);
    if (holder && holder.employeeId !== employee.employeeId) return { ...result, status: 'conflict', heldBy: holder.name };
    if (claimed.has(account) && claimed.get(account) !== employee.employeeId) return { ...result, status: 'conflict', heldBy: '（本批其他列）' };
    claimed.set(account, employee.employeeId);
    if (employee.attendanceAccount === account) return { ...result, status: 'same' };
    return { ...result, status: employee.attendanceAccount ? 'changed' : 'ok' };
  });
}

// assignments：[{ employeeId, account }]，全部成功或全部不寫入
export async function applyMapping(pool, assignments) {
  if (!Array.isArray(assignments) || assignments.length === 0) throw new AccountMapError(400, '沒有要設定的項目');
  const accounts = new Set();
  const employeeIds = new Set();
  for (const a of assignments) {
    const account = String(a.account ?? '').trim();
    if (!a.employeeId || !account || account.length > 100) throw new AccountMapError(400, '考勤帳號不能是空白，且最多 100 字');
    if (accounts.has(account)) throw new AccountMapError(400, `考勤帳號「${account}」重複指定給多位員工`);
    if (employeeIds.has(a.employeeId)) throw new AccountMapError(400, '同一位員工重複指定');
    accounts.add(account); employeeIds.add(a.employeeId);
  }
  const [known] = await pool.query('SELECT employeeId FROM employees WHERE employeeId IN (?)', [[...employeeIds]]);
  if (known.length !== employeeIds.size) throw new AccountMapError(404, '找不到該員工');
  const [taken] = await pool.query('SELECT employeeId, attendanceAccount FROM employees WHERE attendanceAccount IN (?)', [[...accounts]]);
  const conflict = taken.find((t) => !employeeIds.has(t.employeeId));
  if (conflict) throw new AccountMapError(409, `考勤帳號「${conflict.attendanceAccount}」已被其他員工使用`);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    for (const a of assignments) await connection.execute('UPDATE employees SET attendanceAccount = ? WHERE employeeId = ?', [String(a.account).trim(), a.employeeId]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return assignments.length;
}

// 匯入時找不到考勤帳號的項目，依檔案裡的姓名建議對應的員工（只建議，不寫入）
export async function suggestForUnmatched(pool, namesByAccount) {
  const entries = [...namesByAccount].filter(([, name]) => name).map(([account, name]) => ({ key: name, account }));
  if (entries.length === 0) return [];
  return previewMapping(pool, entries.slice(0, 200));
}

// 在職且出勤來源為外部匯入、但還沒設定考勤帳號的員工
export async function listMissing(pool) {
  const [rows] = await pool.execute(
    `SELECT employeeId, name FROM employees WHERE active = TRUE AND attendanceSource = 'import' AND (attendanceAccount IS NULL OR attendanceAccount = '') ORDER BY employeeId`);
  return rows;
}

// 單一員工設定或清除考勤帳號
export async function setSingle(pool, employeeId, account) {
  const value = String(account ?? '').trim();
  if (!value) {
    const [result] = await pool.execute('UPDATE employees SET attendanceAccount = NULL WHERE employeeId = ?', [employeeId]);
    if (result.affectedRows === 0) throw new AccountMapError(404, '找不到該員工');
    return;
  }
  await applyMapping(pool, [{ employeeId, account: value }]);
}
