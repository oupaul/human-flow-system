// 對執行中的後端做整合測試。會新增與刪除資料，只能在 scripts/test.sh 的獨立測試環境執行
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { runOverdueReminders } from '../approvalNotify.js';

if (process.env.ALLOW_DB_TESTS !== '1' || process.env.DB_NAME !== 'hrms_test') {
  throw new Error('拒絕執行：這個測試會改資料，請用 npm test（獨立測試環境）');
}

const pool = mysql.createPool({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
const PASSWORD = 'Test-password-123';
const people = {
  admin: ['T01', 'TA', 'admin'], admin2: ['T02', 'TB', 'admin'], boss: ['T03', 'TB', 'hr'], hr: ['T04', 'TB', 'hr'],
  mgr: ['T05', 'TA', 'manager'], mgrB: ['T08', 'TB', 'manager'], a: ['T06', 'TA', 'employee'], b: ['T07', 'TB', 'employee'],
};
const who = {};
let leaveTypeId;

// 極簡的假 SMTP：收下信件內容供檢查
const mails = [];
const smtp = net.createServer((socket) => {
  let data = false; let buffer = ''; let message = { to: [], body: '' };
  socket.write('220 test\r\n');
  socket.on('data', (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0, i); buffer = buffer.slice(i + 2);
      if (data) {
        if (line === '.') { data = false; mails.push(message); message = { to: [], body: '' }; socket.write('250 ok\r\n'); } else message.body += `${line}\n`;
      } else if (/^EHLO|^HELO/i.test(line)) socket.write('250-test\r\n250 AUTH PLAIN LOGIN\r\n');
      else if (/^AUTH/i.test(line)) socket.write('235 ok\r\n');
      else if (/^RCPT TO:<(.*)>/i.test(line)) { message.to.push(/<(.*)>/.exec(line)[1]); socket.write('250 ok\r\n'); }
      else if (/^DATA/i.test(line)) { data = true; socket.write('354 go\r\n'); }
      else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
      else socket.write('250 ok\r\n');
    }
  });
  socket.on('error', () => {});
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mailTo = async (...expected) => {
  const want = expected.map((k) => who[k].email).sort();
  for (let i = 0; i < 40 && mails.length < want.length; i += 1) await sleep(100);
  await sleep(300);
  const got = mails.splice(0).flatMap((m) => m.to).sort();
  assert.deepEqual(got, want);
};

async function call(token, method, path, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:3001/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { s: res.status, d: await res.json().catch(() => null) };
}
const as = (k, method, path, body, headers) => call(who[k].token, method, path, body, headers);
const expectStatus = async (promise, status, label) => { const r = await promise; assert.equal(r.s, status, `${label ?? ''} ${JSON.stringify(r.d)?.slice(0, 300)}`); return r.d; };

const applyLeave = async (k, date = '2027-03-01') => (await expectStatus(as(k, 'POST', '/leave-applications', { employeeId: who[k].eid, leaveTypeId, startDate: date, endDate: date, reason: 't' }), 200)).id;
const review = (reviewer, id, status = 'approved') => as(reviewer, 'PUT', `/leave-applications/${id}/status`, { status, approver: '冒名者' });
const approval = (over = {}) => as('admin', 'PUT', '/settings/approval', { generalManagerEmployeeId: who.boss.eid, reminderDays: 3, ...over });

before(async () => {
  await new Promise((r) => smtp.listen(2525, '127.0.0.1', r));
  const hash = await bcrypt.hash(PASSWORD, 4);
  for (const [k, [eid, dept, role]] of Object.entries(people)) {
    const email = `${eid.toLowerCase()}@test.invalid`;
    const [r] = await pool.query(
      'INSERT INTO employees (name, employeeId, department, position, email, joinDate, active, attendanceSource) VALUES (?,?,?,?,?,?,TRUE,?)',
      [`測試${k}`, eid, dept, 'x', email, '2024-01-01', 'system']);
    await pool.query('INSERT INTO users (username,password_hash,role,employee_id,active,mustChangePassword) VALUES (?,?,?,?,TRUE,FALSE)', [email, hash, role, eid]);
    await pool.query('INSERT INTO leave_balances (employeeId) VALUES (?)', [eid]);
    who[k] = { id: r.insertId, eid, dept, email };
  }
  for (const k of Object.keys(people)) who[k].token = (await expectStatus(call(null, 'POST', '/auth/login', { username: who[k].email, password: PASSWORD }), 200, k)).token;
  await pool.query("INSERT IGNORE INTO departments (name, leadName, employeeCount) VALUES ('TA','x',0), ('TB','y',0)");
  [[{ id: leaveTypeId }]] = await pool.query("SELECT id FROM leave_types WHERE code = 'SL' LIMIT 1");
  await expectStatus(as('admin', 'PUT', '/settings/notifications', { channel: 'none', notifyIndividuals: true, smtpHost: '127.0.0.1', smtpPort: 2525, smtpFrom: 'hr@test.invalid', smtpAuthMethod: 'basic' }), 200);
});

after(async () => { smtp.close(); await pool.end(); });

test('未指定最終簽核者：主管的申請由管理員審，不能審自己的', async () => {
  const own = await applyLeave('admin');
  assert.equal((await review('admin', own)).d.code, 'REVIEW_SELF');
  const mgr = await applyLeave('mgr');
  await mailTo('admin', 'admin2', 'admin2'); // admin 自己的單只通知另一位管理員；mgr 的單兩位都通知
  assert.equal((await review('hr', mgr)).d.code, 'REVIEW_NEEDS_ADMIN');
});

test('指定最終簽核者後的審核與通知', async () => {
  await expectStatus(approval(), 200);
  mails.length = 0;
  const mgr = await applyLeave('mgr', '2027-03-02');
  await mailTo('boss');
  assert.equal((await review('admin', mgr)).d.code, 'REVIEW_NEEDS_GM');
  const done = await expectStatus(review('boss', mgr), 200);
  assert.equal(done.approver, '測試boss', '審核者由後端填入');
  await mailTo('mgr');

  const employee = await applyLeave('a', '2027-03-02');
  await mailTo('mgr'); // 同部門主管
  assert.equal((await review('mgrB', employee)).d.code, 'REVIEW_OTHER_DEPARTMENT');
  await expectStatus(review('mgr', employee, 'rejected'), 200);
  await mailTo('a');

  const boss = await applyLeave('boss', '2027-03-02');
  await mailTo('admin', 'admin2');
  assert.equal((await review('hr', boss)).d.code, 'REVIEW_GM_APPLICATION');
});

test('代理簽核：期間內或簽核者請假時生效', async () => {
  const id = await applyLeave('admin2', '2027-04-01');
  mails.length = 0;
  await expectStatus(approval({ deputyEmployeeId: who.boss.eid }), 400, '代理不能是同一人');
  await expectStatus(approval({ deputyEmployeeId: who.mgrB.eid, deputyFrom: '2030-01-01' }), 400, '期間要成對');
  await expectStatus(approval({ deputyEmployeeId: who.mgrB.eid, deputyFrom: '2030-01-01', deputyTo: '2030-01-31' }), 200);
  assert.equal((await review('mgrB', id)).d.code, 'REVIEW_NEEDS_GM');
  let list = await expectStatus(as('mgrB', 'GET', '/leave-applications'), 200);
  assert.ok(list.every((r) => r.employeeId !== who.a.eid), '未代理時只看得到自己部門');

  const [leave] = await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?,?,CURDATE(),CURDATE(),1,'t','approved')", [who.boss.eid, leaveTypeId]);
  list = await expectStatus(as('mgrB', 'GET', '/leave-applications'), 200);
  assert.ok(list.some((r) => r.employeeId === who.a.eid), '代理中看得到全公司申請');
  await expectStatus(as('mgrB', 'POST', '/departments', { name: 'z', leadName: 'z' }), 403, '代理不增加管理權限');
  await expectStatus(as('mgrB', 'PUT', `/leave-balances/${who.a.eid}`, { sickLeave: 1, sickLeaveUsed: 0 }), 403);
  await expectStatus(review('mgrB', id), 200);
  await pool.query('DELETE FROM leave_applications WHERE id = ?', [leave.insertId]);

  await expectStatus(approval({ deputyEmployeeId: who.mgrB.eid, deputyFrom: '2020-01-01', deputyTo: '2099-12-31' }), 200);
  assert.equal((await expectStatus(as('admin', 'GET', '/settings/approval'), 200)).deputyActive, true);
  await expectStatus(as('hr', 'POST', `/employees/${who.mgrB.id}/reset-password`), 403, 'HR 不能重設代理人密碼');
  await expectStatus(approval(), 200);
});

test('逾期提醒：每天最多一次', async () => {
  await applyLeave('b', '2027-05-01');
  await sleep(300); mails.length = 0;
  await pool.query("UPDATE leave_applications SET created_at = NOW() - INTERVAL 10 DAY WHERE employeeId = ? AND status = 'pending'", [who.b.eid]);
  await pool.query('UPDATE approval_settings SET lastReminderDate = NULL');
  const [[{ hour }]] = await pool.query('SELECT HOUR(NOW()) AS hour');
  const first = await runOverdueReminders(pool);
  if (hour < 9) return assert.equal(first, 0, '上午 9 點前不寄');
  assert.ok(first >= 1);
  await sleep(500);
  assert.ok(mails.some((m) => m.to.includes(who.mgrB.email)), '寄給同部門主管');
  assert.equal(await runOverdueReminders(pool), 0);
  mails.length = 0;
});

test('主管只能查看與管理同部門', async () => {
  for (const path of ['/employees', '/leave-applications', '/leave-balances', '/overtime-applications', '/attendance/punch/today', '/schedule?month=2027-03']) {
    const data = await expectStatus(as('mgr', 'GET', path), 200, path);
    assert.ok(!JSON.stringify(data).includes(`"${who.b.eid}"`), `${path} 含其他部門`);
  }
  const stats = await expectStatus(as('mgr', 'GET', '/dashboard/stats'), 200);
  const [[{ n }]] = await pool.query("SELECT COUNT(*) n FROM employees WHERE department = 'TA' AND active = TRUE");
  assert.equal(stats.totalEmployees, n);
  const departments = await expectStatus(as('mgr', 'GET', '/dashboard/attendance'), 200);
  assert.deepEqual(departments.map((d) => d.name), ['TA']);
  await expectStatus(as('mgr', 'GET', '/dashboard/leaves'), 200);
  const list = await expectStatus(as('mgr', 'GET', '/employees'), 200);
  assert.equal(list.find((e) => e.employeeId === who.a.eid).canManageAccount, true);
  assert.equal(list.find((e) => e.employeeId === who.admin.eid).canManageAccount, false);
  await expectStatus(as('mgr', 'POST', `/employees/${who.admin.id}/reset-password`), 403);
  await expectStatus(as('mgr', 'POST', `/employees/${who.b.id}/reset-password`), 403);
  await expectStatus(as('hr', 'POST', `/employees/${who.admin.id}/reset-password`), 403);
  await expectStatus(as('hr', 'PUT', `/leave-balances/${who.hr.eid}`, { sickLeave: 9, sickLeaveUsed: 0 }), 403, '不能改自己的');
  assert.equal((await expectStatus(as('mgr', 'GET', '/auth/me'), 200)).user.restrictedManager, true);
});

test('管理端的我的入口只回傳自己的資料', async () => {
  const self = { 'X-Self-View': '1' };
  for (const path of ['/leave-applications', '/leave-balances', '/overtime-applications', '/punch-requests/outing?all=1']) {
    const data = await expectStatus(as('admin', 'GET', path, undefined, self), 200, path);
    assert.ok(data.every((r) => r.employeeId === who.admin.eid), path);
  }
  await expectStatus(as('admin', 'GET', '/employees', undefined, self), 403);
});

test('新增與重設帳號使用隨機臨時密碼', async () => {
  const body = { name: '新人', employeeId: 'T99', department: 'TA', position: 'x', email: 't99@test.invalid', joinDate: '2027-01-01' };
  const created = await expectStatus(as('hr', 'POST', '/employees', body), 200);
  assert.match(created.temporaryPassword, /^\w{12}$/);
  await expectStatus(call(null, 'POST', '/auth/login', { username: body.email, password: body.employeeId }), 401, '員工編號不能登入');
  const login = await expectStatus(call(null, 'POST', '/auth/login', { username: body.email, password: created.temporaryPassword }), 200);
  assert.equal(login.user.mustChangePassword, true);
  const reset = await expectStatus(as('hr', 'POST', `/employees/${created.id}/reset-password`), 200);
  assert.notEqual(reset.temporaryPassword, created.temporaryPassword);
  const imported = await expectStatus(as('hr', 'POST', '/employees/import', { csv: '姓名,員工編號,部門,職位,電子郵件,到職日\n匯入,T98,TA,x,t98@test.invalid,2027-01-01' }), 200);
  assert.equal(imported.credentials.length, 1);
  const [[account]] = await pool.query("SELECT id FROM users WHERE username = 't98@test.invalid'");
  const byAdmin = await expectStatus(as('admin', 'POST', `/accounts/${account.id}/reset-password`), 200);
  await expectStatus(call(null, 'POST', '/auth/login', { username: 't98@test.invalid', password: byAdmin.temporaryPassword }), 200);
});

test('備份設定：不回傳密碼、換主機需重輸密碼', async () => {
  const config = { smbEnabled: true, smbHost: 'nas', smbShare: 's', smbUsername: 'u', smbPassword: 'secret-value', remoteKeepDays: 30 };
  const saved = await expectStatus(as('admin', 'PUT', '/settings/backup', config), 200);
  assert.ok(!JSON.stringify(saved).includes('secret-value'));
  await expectStatus(as('admin', 'PUT', '/settings/backup', { ...config, smbHost: 'other', smbPassword: '' }), 400);
  await expectStatus(as('hr', 'GET', '/settings/backup'), 403);
});

test('操作紀錄：修改前後明細、歷程查詢、密碼不入紀錄', async () => {
  const body = { name: '稽核人', employeeId: 'T77', department: 'TA', position: '助理', email: 't77@test.invalid', phone: '', joinDate: '2027-01-01' };
  const created = await expectStatus(as('admin', 'POST', '/employees', body), 200);
  await expectStatus(as('admin', 'PUT', `/employees/${created.id}`, { ...body, position: '專員', active: true }), 200);
  await expectStatus(as('admin', 'POST', `/employees/${created.id}/reset-password`), 200);
  const leave = await applyLeave('a', '2027-06-01');
  await expectStatus(review('mgr', leave, 'approved'), 200);
  await expectStatus(as('admin', 'PUT', '/settings/notifications', { channel: 'none', notifyIndividuals: true, smtpHost: '127.0.0.1', smtpPort: 2525, smtpFrom: 'hr@test.invalid', smtpAuthMethod: 'basic', smtpPassword: 'top-secret-value' }), 200);
  await sleep(500);
  mails.length = 0;

  const history = (await expectStatus(as('admin', 'GET', '/audit-logs?employeeId=T77'), 200)).rows;
  const field = (row, name) => row.changes?.find((c) => c.field === name);
  const createRow = history.find((r) => r.action === 'POST /employees');
  assert.equal(field(createRow, 'position').after, '助理');
  const updateRow = history.find((r) => r.action === 'PUT /employees/:id');
  assert.deepEqual(field(updateRow, 'position'), { field: 'position', before: '助理', after: '專員' });
  assert.equal(updateRow.changes.length, 1, JSON.stringify(updateRow.changes));
  assert.ok(history.some((r) => r.action === 'POST /employees/:id/reset-password'));

  const leaveRows = (await expectStatus(as('admin', 'GET', `/audit-logs?entityType=leave_application&entityId=${leave}`), 200)).rows;
  assert.equal(leaveRows.length, 2);
  assert.deepEqual(field(leaveRows[0], 'status'), { field: 'status', before: 'pending', after: 'approved' });
  assert.equal(leaveRows[0].employeeId, who.a.eid);

  const all = JSON.stringify((await expectStatus(as('admin', 'GET', '/audit-logs?pageSize=200'), 200)).rows);
  assert.ok(!all.includes('top-secret-value') && !all.includes('$2a$'), '密碼或雜湊出現在紀錄裡');
  assert.ok(all.includes('"secret":true'));
  await expectStatus(as('hr', 'GET', '/audit-logs?employeeId=T77'), 403);
});

test('API 訊息依畫面語言回傳', async () => {
  const lang = (l) => ({ 'X-Lang': l });
  const en = await call(null, 'POST', '/auth/login', { username: 'nobody@test.invalid', password: 'x' }, lang('en'));
  assert.equal(en.d.error, 'Incorrect username or password');
  const ja = await as('mgr', 'POST', '/departments', { name: 'z', leadName: 'z' }, lang('ja'));
  assert.equal(ja.d.error, '全社レベルの操作のため、マネージャー権限では実行できません');
  assert.equal((await as('mgr', 'POST', '/departments', { name: 'z', leadName: 'z' })).d.error, '這是全公司層級的操作，主管權限不足');
  const logs = await expectStatus(as('admin', 'GET', '/audit-logs?employeeId=T77', undefined, lang('en')), 200);
  assert.ok(logs.rows.some((r) => r.summary.startsWith('Edit employee')), JSON.stringify(logs.rows.map((r) => r.summary)));
});
