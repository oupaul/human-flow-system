// 對執行中的後端做整合測試。會新增與刪除資料，只能在 scripts/test.sh 的獨立測試環境執行
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import * as XLSX from 'xlsx';
import { runOverdueReminders } from '../approvalNotify.js';
import { checkDocumentReminders } from '../employeeDocuments.js';
import { checkChecklistOverdue } from '../checklists.js';
import { checkTrainingReminders, complianceStatus } from '../training.js';
import { parseTrainingResult } from '../genericImport.js';
import { allocate, defaultPayoutMonth } from '../bonus.js';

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

test('未指定最終簽核者：主管的申請由管理員審；管理員沒有更高的人可簽，可以簽自己的，其他人不行', async () => {
  const own = await applyLeave('admin');
  assert.equal((await review('hr', own)).d.code, 'REVIEW_NEEDS_ADMIN', 'HR 不能審管理員的申請');
  assert.equal((await review('admin', own)).s, 200, '管理員（最高管理者）可以審自己的申請');
  await sleep(800); mails.length = 0;   // 等自審的結果通知信寄完再清掉
  const mgr = await applyLeave('mgr');
  await mailTo('admin', 'admin2');   // mgr 的單兩位管理員都通知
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

// ---- 多層簽核 -----------------------------------------------------------------------
const employeeBody = async (k, extra = {}) => {
  const [[e]] = await pool.query('SELECT * FROM employees WHERE id = ?', [who[k].id]);
  return { ...e, phone: e.phone ?? '', active: !!e.active, ...extra };
};
const setManagerOf = async (k, manager, status = 200) => expectStatus(as('admin', 'PUT', `/employees/${who[k].id}`, await employeeBody(k, { managerEmployeeId: manager ? who[manager].eid : '' })), status, `manager ${k}->${manager}`);
const flow = (over) => ({ name: '長假', requestType: 'leave', minAmount: 3, steps: [{ type: 'manager' }, { type: 'hr' }], priority: 10, ...over });
const longLeave = async (k, date, end) => (await expectStatus(as(k, 'POST', '/leave-applications', { employeeId: who[k].eid, leaveTypeId, startDate: date, endDate: end, reason: '長假' }), 200)).id;
const statusOf = async (id) => (await pool.query('SELECT status, approver FROM leave_applications WHERE id = ?', [id]))[0][0];
const act = (k, id, action = 'approve', kind = 'leave') => as(k, 'POST', `/approvals/${kind}/${id}`, { action, note: 'n' });

test('多層簽核：設定與檢查', async () => {
  await expectStatus(as('hr', 'POST', '/approval-flows', flow()), 403);
  for (const bad of [{ name: '' }, { requestType: 'x' }, { steps: [] }, { steps: [{ type: 'boss' }] }, { steps: [{ type: 'person', employeeIds: ['NOPE'] }] }, { minAmount: 5, maxAmount: 3 }]) {
    await expectStatus(as('admin', 'POST', '/approval-flows', flow(bad)), 400, JSON.stringify(bad));
  }
  await setManagerOf('a', 'a', 400);
  await setManagerOf('a', 'b'); // 直屬主管可以是一般員工、跨部門
  await setManagerOf('b', 'a', 400); // 循環
  await expectStatus(approval(), 200);
});

test('多層簽核：依序簽核、跨部門員工當直屬主管、核准後才扣抵', async () => {
  const flowId = (await expectStatus(as('admin', 'POST', '/approval-flows', flow()), 201)).id;
  const preview = await expectStatus(as('admin', 'POST', '/approval-flows/preview', { employeeId: who.a.eid, requestType: 'leave', leaveTypeId, amount: 3 }), 200);
  assert.deepEqual(preview.steps.map((s) => s.type), ['manager', 'hr']);
  assert.equal((await expectStatus(as('admin', 'POST', '/approval-flows/preview', { employeeId: who.a.eid, requestType: 'leave', amount: 2 }), 200)).flowName, null);

  mails.length = 0;
  const id = await longLeave('a', '2027-07-05', '2027-07-07');
  await mailTo('b');
  const inbox = await expectStatus(as('b', 'GET', '/approvals/pending'), 200);
  assert.ok(inbox.some((i) => i.id === id && i.stepNo === 1 && i.total === 2));
  assert.equal((await expectStatus(as('hr', 'GET', '/approvals/pending'), 200)).filter((i) => i.id === id).length, 0, '還沒輪到 HR');
  assert.equal((await act('hr', id)).d.code, 'NOT_YOUR_STEP');
  assert.equal((await review('admin', id)).d.code, 'NOT_YOUR_STEP', '管理員也不能跳關');
  assert.equal((await act('a', id)).d.code, 'REVIEW_SELF');
  let listRow = (await expectStatus(as('hr', 'GET', '/leave-applications'), 200)).find((r) => r.id === id);
  assert.deepEqual([listRow.reviewable, listRow.approvalProgress.stepNo, listRow.approvalProgress.total], [false, 1, 2]);

  // 同時送兩次只算一次
  const both = await Promise.all([act('b', id), act('b', id)]);
  assert.deepEqual(both.map((r) => r.s).sort(), [200, 403]);
  assert.equal((await statusOf(id)).status, 'pending');
  await mailTo('boss', 'hr', 'mgrB').catch(() => {}); // HR 角色帳號收到下一關通知（人數依資料而定）
  mails.length = 0;
  await expectStatus(review('hr', id), 200); // 原本的審核畫面也能簽目前這一關
  const done = await statusOf(id);
  assert.equal(done.status, 'approved');
  assert.equal(done.approver, '測試b、測試hr');
  await mailTo('a');

  // 完成後要改：只有管理員或最後一關
  assert.equal((await review('mgr', id, 'rejected')).s, 403);
  await expectStatus(review('admin', id, 'rejected'), 200);

  // 退回即結束
  const second = await longLeave('a', '2027-07-12', '2027-07-14');
  await expectStatus(act('b', second, 'reject'), 200);
  assert.equal((await statusOf(second)).status, 'rejected');
  assert.equal((await expectStatus(as('hr', 'GET', '/approvals/pending'), 200)).filter((i) => i.id === second).length, 0);

  // 短假不走流程
  const short = await applyLeave('a', '2027-07-20');
  assert.equal((await act('b', short)).s, 404);
  await expectStatus(review('mgr', short), 200);

  // 進行中的單不受流程修改影響
  const third = await longLeave('a', '2027-08-02', '2027-08-04');
  await expectStatus(as('admin', 'DELETE', `/approval-flows/${flowId}`), 200);
  await expectStatus(act('b', third), 200);
  assert.equal((await statusOf(third)).status, 'pending');
  await expectStatus(act('hr', third), 200);
  assert.equal((await statusOf(third)).status, 'approved');
});

test('多層簽核：找不到主管交給最終簽核者、指定人會簽、合併相鄰關卡', async () => {
  await setManagerOf('b', null);
  const created = await expectStatus(as('admin', 'POST', '/approval-flows', flow({
    name: '會簽', minAmount: null, department: 'TB',
    steps: [{ type: 'manager' }, { type: 'final' }, { type: 'person', employeeIds: [who.a.eid, who.mgr.eid], mode: 'all' }],
  })), 201);
  const id = await longLeave('b', '2027-09-01', '2027-09-02');
  const [steps] = await pool.query('SELECT stepType, fallback, mode FROM approval_steps WHERE requestType = ? AND requestId = ? ORDER BY stepNo', ['leave', id]);
  assert.deepEqual(steps.map((s) => s.stepType), ['final', 'person'], '缺主管併入最終簽核');
  await expectStatus(act('boss', id), 200);
  await expectStatus(act('a', id), 200);
  assert.equal((await statusOf(id)).status, 'pending', '會簽要兩人都簽');
  assert.equal((await act('a', id)).s, 403, '同一人不能簽兩次');
  await expectStatus(act('mgr', id), 200);
  assert.equal((await statusOf(id)).status, 'approved');
  await expectStatus(as('admin', 'DELETE', `/approval-flows/${created.id}`), 200);
});

test('多層簽核：加班流程與非流程簽核人', async () => {
  await setManagerOf('a', null);
  await setManagerOf('b', 'a');
  const created = await expectStatus(as('admin', 'POST', '/approval-flows', flow({ name: '加班', requestType: 'overtime', minAmount: null, steps: [{ type: 'manager' }] })), 201);
  const ot = (await expectStatus(as('b', 'POST', '/overtime-applications', { date: '2027-10-04', startTime: '18:00', endTime: '20:00', reason: 't', compensationType: 'comp' }), 200)).id;
  assert.equal((await act('mgrB', ot, 'approve', 'overtime')).d.code, 'NOT_YOUR_STEP');
  await expectStatus(act('a', ot, 'approve', 'overtime'), 200);
  const [[grant]] = await pool.query('SELECT hours FROM comp_time_grants WHERE overtimeApplicationId = ?', [ot]);
  assert.equal(Number(grant.hours), 2, '最後一關通過才開立補休');
  await expectStatus(as('admin', 'DELETE', `/approval-flows/${created.id}`), 200);
});

test('排班：主管只能排自己部門', async () => {
  const shift = (await expectStatus(as('admin', 'POST', '/schedule/shift-types', { name: '早班', shortName: '早', startTime: '09:00', endTime: '18:00', breakMinutes: 60 }), 201)).id;
  const cell = (k, date = '2027-11-01') => ({ employeeId: who[k].eid, date, kind: 'shift', shiftTypeId: shift });
  const count = async (k) => Number((await pool.query("SELECT COUNT(*) n FROM work_schedules WHERE employeeId = ? AND date BETWEEN '2027-11-01' AND '2027-11-30'", [who[k].eid]))[0][0].n);
  const range = { from: '2027-11-08', to: '2027-11-14' };

  await expectStatus(as('mgr', 'PUT', '/schedule/cells', { cells: [cell('a')] }), 200);
  await expectStatus(as('mgr', 'PUT', '/schedule/cells', { cells: [cell('a', '2027-11-02'), cell('b')] }), 403, '混入別部門整批拒絕');
  assert.equal(await count('a'), 1);
  assert.equal(await count('b'), 0);
  const fill = (ids) => ({ employeeIds: ids, ...range, weekdays: [1, 2, 3], kind: 'shift', shiftTypeId: shift });
  await expectStatus(as('mgr', 'POST', '/schedule/fill', fill([who.a.eid])), 200);
  await expectStatus(as('mgr', 'POST', '/schedule/fill', fill([who.a.eid, who.b.eid])), 403);
  await expectStatus(as('mgr', 'POST', '/schedule/pattern', { employeeIds: [who.b.eid], ...range, pattern: [{ kind: 'shift', shiftTypeId: shift }] }), 403);
  await expectStatus(as('mgr', 'POST', '/schedule/coverage', { employeeIds: [who.b.eid], ...range, demand: [] }), 403);
  await expectStatus(as('mgr', 'POST', '/schedule/duty', { employeeIds: [who.a.eid, who.b.eid], ...range, dutyShiftTypeId: shift }), 403);
  await expectStatus(as('mgr', 'POST', '/schedule/duty', { employeeIds: [who.a.eid, who.mgr.eid], startEmployeeId: who.b.eid, ...range, dutyShiftTypeId: shift }), 403);
  await expectStatus(as('mgr', 'POST', '/schedule/preview', { scenarios: [{ key: 'x', cells: [cell('b')] }] }), 403);
  await expectStatus(as('mgr', 'POST', '/schedule/preview', { scenarios: [{ key: 'x', fill: fill([who.a.eid]) }] }), 200);

  // 發布與清空只影響自己部門
  await expectStatus(as('admin', 'PUT', '/schedule/cells', { cells: [cell('b')] }), 200);
  await expectStatus(as('mgr', 'POST', '/schedule/publish', { month: '2027-11', department: 'TB' }), 403);
  await expectStatus(as('mgr', 'POST', '/schedule/publish', { month: '2027-11' }), 200);
  const published = async (k) => Number((await pool.query("SELECT COUNT(*) n FROM work_schedules WHERE employeeId = ? AND published = TRUE AND date >= '2027-11-01'", [who[k].eid]))[0][0].n);
  assert.ok((await published('a')) > 0);
  assert.equal(await published('b'), 0);
  await expectStatus(as('mgr', 'PUT', '/schedule/cells', { cells: [cell('a', '2027-11-25')] }), 200);
  await expectStatus(as('mgr', 'POST', '/schedule/clear-unpublished', { month: '2027-11' }), 200);
  assert.equal(await count('b'), 1, '別部門的草稿不受影響');

  // Excel：範本限自己部門
  await expectStatus(as('mgr', 'GET', '/schedule/excel-template?month=2027-11&department=TB'), 403);
  const file = await fetch('http://127.0.0.1:3001/api/schedule/excel-template?month=2027-11', { headers: { Authorization: `Bearer ${who.mgr.token}` } });
  assert.equal(file.status, 200);
  const all = await fetch('http://127.0.0.1:3001/api/schedule/excel-template?month=2027-11', { headers: { Authorization: `Bearer ${who.admin.token}` } });
  const form = new FormData();
  form.append('month', '2027-11');
  form.append('file', new Blob([await all.arrayBuffer()]), 's.xlsx');
  const preview = await fetch('http://127.0.0.1:3001/api/schedule/excel-preview', { method: 'POST', headers: { Authorization: `Bearer ${who.mgr.token}` }, body: form }).then((r) => r.json());
  assert.ok(preview.cells.every((c) => c.employeeId !== who.b.eid), JSON.stringify(preview).slice(0, 300));
  assert.ok(preview.skippedOtherDepartment >= 1);

  // 主管不能修改過去日期；管理員與 HR 可以
  const past = { employeeId: who.a.eid, date: '2020-01-06', kind: 'shift', shiftTypeId: shift };
  assert.equal((await as('mgr', 'PUT', '/schedule/cells', { cells: [past] })).d.code, 'PAST_LOCKED');
  assert.equal((await as('mgr', 'PUT', '/schedule/cells', { cells: [cell('a', '2027-11-26'), past] })).s, 403, '混入過去日期整批拒絕');
  await expectStatus(as('mgr', 'POST', '/schedule/fill', { ...fill([who.a.eid]), from: '2020-01-06', to: '2020-01-12' }), 403);
  await expectStatus(as('mgr', 'POST', '/schedule/duty', { employeeIds: [who.a.eid, who.mgr.eid], from: '2020-01-06', to: '2020-01-12', dutyShiftTypeId: shift }), 403);
  await expectStatus(as('hr', 'PUT', '/schedule/cells', { cells: [past] }), 200);
  await expectStatus(as('mgr', 'POST', '/schedule/clear-unpublished', { month: '2020-01' }), 200);
  assert.equal(Number((await pool.query("SELECT COUNT(*) n FROM work_schedules WHERE employeeId = ? AND date = '2020-01-06'", [who.a.eid]))[0][0].n), 1, '主管清空草稿不刪過去日期');
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
  await expectStatus(as('mgr', 'PUT', '/schedule/cells', { cells: [{ ...past, date: today }] }), 200);

  // 班別仍由 admin／HR 管理；一般員工不能排班
  await expectStatus(as('mgr', 'POST', '/schedule/shift-types', { name: 'x', startTime: '09:00', endTime: '18:00' }), 403);
  await expectStatus(as('a', 'PUT', '/schedule/cells', { cells: [cell('a')] }), 403);
  assert.equal((await expectStatus(as('mgr', 'GET', '/auth/me'), 200)).user.department, 'TA');
});

test('投保級距官方資料：權限、預覽格式、指紋不符不寫入', async () => {
  await expectStatus(as('mgr', 'POST', '/payroll/brackets/official-preview'), 403);
  await expectStatus(as('a', 'POST', '/payroll/brackets/official-import', { selections: [{ type: 'labor', hash: 'x' }] }), 403);
  const before = Number((await pool.query('SELECT COUNT(*) n FROM insurance_brackets'))[0][0].n);
  // 預覽會連到政府網站；網路不通時每項回傳錯誤訊息，仍是合法的回應
  const { results } = await expectStatus(as('hr', 'POST', '/payroll/brackets/official-preview'), 200);
  assert.deepEqual(results.map((r) => r.type), ['labor', 'health', 'pension']);
  for (const r of results) assert.ok(r.ok ? r.count > 0 && r.hash && ['new', 'imported', 'differs', 'older'].includes(r.status) : typeof r.error === 'string', JSON.stringify(r));
  await expectStatus(as('hr', 'POST', '/payroll/brackets/official-import', { selections: [] }), 400);
  assert.notEqual((await as('hr', 'POST', '/payroll/brackets/official-import', { selections: [{ type: 'labor', hash: 'wrong' }] })).s, 200);
  assert.equal(Number((await pool.query('SELECT COUNT(*) n FROM insurance_brackets'))[0][0].n), before, '指紋不符不寫入');
  // 預覽正常時，用正確指紋匯入後再預覽應為已匯入
  const labor = results.find((r) => r.type === 'labor' && r.ok);
  if (labor) {
    await expectStatus(as('hr', 'POST', '/payroll/brackets/official-import', { selections: [{ type: 'labor', hash: labor.hash }] }), 200);
    const again = (await expectStatus(as('hr', 'POST', '/payroll/brackets/official-preview'), 200)).results.find((r) => r.type === 'labor');
    assert.equal(again.status, 'imported');
  }
});

test('保險費率官方資料：權限、預覽格式、指紋不符不寫入', async () => {
  await expectStatus(as('mgr', 'POST', '/payroll/rates/official-preview'), 403);
  await expectStatus(as('a', 'POST', '/payroll/rates/official-import', { selections: [] }), 403);
  const count = async () => Number((await pool.query('SELECT COUNT(*) n FROM insurance_rates'))[0][0].n);
  const before = await count();
  const preview = await expectStatus(as('hr', 'POST', '/payroll/rates/official-preview'), 200);
  assert.deepEqual(preview.groups.map((g) => g.group), ['labor', 'health']);
  assert.deepEqual(preview.manual.map((m) => m.key), ['pensionEmployerRate', 'laborEmployerOnlyRate']);
  for (const g of preview.groups) {
    assert.ok(g.ok ? g.items.length >= 3 && g.hash && g.items.every((i) => ['direct', 'derived'].includes(i.basis) && Number.isFinite(i.value)) : typeof g.error === 'string', JSON.stringify(g));
  }
  await expectStatus(as('hr', 'POST', '/payroll/rates/official-import', { selections: [] }), 400);
  assert.notEqual((await as('hr', 'POST', '/payroll/rates/official-import', { selections: [{ group: 'labor', hash: 'wrong', keys: ['laborRate'] }] })).s, 200);
  assert.equal(await count(), before, '指紋不符不寫入');
  const labor = preview.groups.find((g) => g.group === 'labor' && g.ok);
  if (labor) {
    await expectStatus(as('hr', 'POST', '/payroll/rates/official-import', { selections: [{ group: 'labor', hash: labor.hash, keys: ['laborRate'] }] }), 200);
    assert.equal(await count(), before + 1, '只匯入勾選的項目');
    const again = (await expectStatus(as('hr', 'POST', '/payroll/rates/official-preview'), 200)).groups.find((g) => g.group === 'labor');
    assert.equal(again.items.find((i) => i.key === 'laborRate').status, 'imported');
    assert.equal(again.items.find((i) => i.key === 'laborEmployeeShare').status, 'new');
  }
});

test('保險費率：官方資料沒有的項目可手動一起匯入', async () => {
  const manual = (values, effectiveDate = '2026-01-01') => ({ selections: [], manual: { effectiveDate, values } });
  await expectStatus(as('hr', 'POST', '/payroll/rates/official-import', manual({ pensionEmployerRate: 'abc' })), 400);
  await expectStatus(as('hr', 'POST', '/payroll/rates/official-import', manual({ pensionEmployerRate: 101 })), 400);
  await expectStatus(as('hr', 'POST', '/payroll/rates/official-import', manual({ healthRate: 5 })), 400, '只能手動輸入官方資料沒有的項目');
  await expectStatus(as('hr', 'POST', '/payroll/rates/official-import', manual({ pensionEmployerRate: 6 }, 'x')), 400);
  await expectStatus(as('hr', 'POST', '/payroll/rates/official-import', manual({})), 400);
  const done = await expectStatus(as('hr', 'POST', '/payroll/rates/official-import', manual({ pensionEmployerRate: 6, laborEmployerOnlyRate: '0.23' })), 200);
  assert.equal(done.imported, 2);
  const [rows] = await pool.query("SELECT rateKey, value, note FROM insurance_rates WHERE effectiveDate = '2026-01-01' AND rateKey IN ('pensionEmployerRate', 'laborEmployerOnlyRate') ORDER BY rateKey");
  assert.deepEqual(rows.map((r) => [r.rateKey, Number(r.value)]), [['laborEmployerOnlyRate', 0.23], ['pensionEmployerRate', 6]]);
  assert.match(rows[0].note, /手動輸入/);
  const preview = await expectStatus(as('hr', 'POST', '/payroll/rates/official-preview'), 200);
  assert.equal(Number(preview.manual.find((m) => m.key === 'pensionEmployerRate').current.value), 6);
});

test('每月試算：可選擇要試算的人員', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  await pool.query('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage) VALUES (?, ?, ?, ?, ?, ?)', [who.a.eid, '2024-01-01', 40000, 40100, 40100, 40100]);

  await expectStatus(as('mgr', 'GET', `/payroll/employees?month=${month}`), 403);
  await expectStatus(as('hr', 'GET', '/payroll/employees?month=bad'), 400);
  const list = await expectStatus(as('hr', 'GET', `/payroll/employees?month=${month}`), 200);
  const byId = Object.fromEntries(list.employees.map((e) => [e.employeeId, e]));
  assert.ok(byId[who.a.eid] && byId[who.b.eid], '符合條件的在職員工都在清單裡');
  assert.equal(byId[who.a.eid].hasCompensation, true);
  assert.equal(byId[who.b.eid].hasCompensation, false);
  assert.deepEqual(list.previous, []);
  const total = list.employees.length;

  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [] }), 400);
  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: ['NOPE'] }), 400);
  await expectStatus(as('mgr', 'POST', '/payroll/snapshots', { month, employeeIds: [who.a.eid] }), 403);

  const some = await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [who.a.eid, who.b.eid] }), 201);
  assert.deepEqual([some.headcount, some.eligibleCount], [2, total]);
  let snapshot = await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200);
  assert.deepEqual(snapshot.items.map((i) => i.employeeId).sort(), [who.a.eid, who.b.eid].sort());
  assert.equal(snapshot.eligibleCount, total);
  assert.equal(snapshot.totals.salary, 40000, '合計只含選到的人');
  assert.deepEqual((await expectStatus(as('hr', 'GET', `/payroll/employees?month=${month}`), 200)).previous.sort(), [who.a.eid, who.b.eid].sort());

  // 重新產生會以這次選的人取代草稿
  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [who.a.eid] }), 201);
  snapshot = await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200);
  assert.deepEqual(snapshot.items.map((i) => i.employeeId), [who.a.eid]);
  assert.equal((await expectStatus(as('hr', 'GET', '/payroll/snapshots'), 200)).find((s) => s.month === month).headcount, 1);

  // 不帶人員代表全部；鎖定後不能重新產生
  const all = await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month }), 201);
  assert.deepEqual([all.headcount, all.eligibleCount], [total, total]);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/lock`), 200);
  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [who.a.eid] }), 409);
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/unlock`), 200);
  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
});

test('津貼：規則可選適用對象，固定制值班也能算', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const start = addDays(new Date(Date.UTC(y, m - 2, 25)).toISOString().slice(0, 10), 1); // 計薪區間起日：上月 26 日
  let saturday = start;
  while (new Date(`${saturday}T00:00:00Z`).getUTCDay() !== 6) saturday = addDays(saturday, 1);
  const sunday = addDays(saturday, 1);
  const [shiftRow] = await pool.query("INSERT INTO shift_types (name, shortName, startTime, endTime, breakMinutes) VALUES ('值班測試','Z','09:00','18:00',60)");
  const shiftId = shiftRow.insertId;
  const cell = (k, date) => pool.query("INSERT INTO work_schedules (employeeId, date, kind, shiftTypeId) VALUES (?, ?, 'shift', ?)", [who[k].eid, date, shiftId]);
  await cell('a', saturday); await cell('a', sunday); await cell('b', saturday);
  await pool.query("UPDATE employees SET scheduleMode = 'rotating' WHERE employeeId = ?", [who.b.eid]);

  const rule = (name, amount, appliesTo) => expectStatus(as('hr', 'POST', '/payroll/allowance-rules', { name, weekdays: [6, 7], includeNationalHolidays: false, amount, requireAttendance: false, active: true, appliesTo }), 201);
  const ids = [(await rule('排班制津貼', 1000, 'rotating')).id, (await rule('固定制津貼', 500, 'fixed')).id, (await rule('全部津貼', 100, 'all')).id];
  const listed = (await expectStatus(as('hr', 'GET', '/payroll/rules'), 200)).allowanceRules;
  assert.deepEqual(listed.filter((r) => ids.includes(r.id)).map((r) => r.appliesTo), ['rotating', 'fixed', 'all']);
  const legacy = await expectStatus(as('hr', 'POST', '/payroll/allowance-rules', { name: '舊格式', weekdays: [6], amount: 1 }), 201);
  assert.equal((await expectStatus(as('hr', 'GET', '/payroll/rules'), 200)).allowanceRules.find((r) => r.id === legacy.id).appliesTo, 'rotating', '沒帶適用對象維持舊行為');
  await expectStatus(as('hr', 'DELETE', `/payroll/allowance-rules/${legacy.id}`), 200);

  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [who.a.eid, who.b.eid, who.mgr.eid] }), 201);
  const items = Object.fromEntries((await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200)).items.map((i) => [i.employeeId, i]));
  // 只看這個測試自己的規則與日期（其他測試可能在今天，例如週末，也建立了班表）
  const mine = (eid) => JSON.parse(items[eid].variableDetail).allowance.filter((l) => ['排班制津貼', '固定制津貼', '全部津貼'].includes(l.rule) && [saturday, sunday].includes(l.date));
  assert.deepEqual([mine(who.a.eid).length, mine(who.a.eid).reduce((t, l) => t + l.amount, 0)], [4, 1200], '固定制：固定制津貼＋全部津貼，各 2 天');
  assert.deepEqual([mine(who.b.eid).length, mine(who.b.eid).reduce((t, l) => t + l.amount, 0)], [2, 1100], '排班制：排班制津貼＋全部津貼，1 天');
  assert.equal(items[who.mgr.eid].allowancePay, null, '沒有排班的固定制員工不顯示津貼');
  const detail = mine(who.a.eid);
  assert.deepEqual(detail.map((l) => [l.date, l.rule, l.amount]).sort(), [[saturday, '全部津貼', 100], [saturday, '固定制津貼', 500], [sunday, '全部津貼', 100], [sunday, '固定制津貼', 500]].sort());

  for (const id of ids) await expectStatus(as('hr', 'DELETE', `/payroll/allowance-rules/${id}`), 200);
  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  await pool.query("UPDATE employees SET scheduleMode = NULL WHERE employeeId = ?", [who.b.eid]);
  await pool.query('DELETE FROM work_schedules WHERE shiftTypeId = ?', [shiftId]);
});

test('固定津貼項目：存在薪資紀錄、算進應發、建議投保金額、不計入加班基礎', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  await pool.query('DELETE FROM insurance_brackets WHERE effectiveDate = ?', ['2020-01-01']);
  for (const type of ['labor', 'health', 'pension']) for (const amount of [40100, 41100, 42000, 43900]) await pool.query('INSERT INTO insurance_brackets (effectiveDate, bracketType, amount) VALUES (?, ?, ?)', ['2020-01-01', type, amount]);
  const eid = who.mgr.eid;

  await expectStatus(as('mgr', 'POST', '/compensation/suggest', { monthlySalary: 40000 }), 403);
  await expectStatus(as('hr', 'POST', '/compensation/suggest', { monthlySalary: 0 }), 400);
  const bad = (items) => expectStatus(as('hr', 'POST', `/employees/${eid}/compensation`, { effectiveDate: '2024-01-01', monthlySalary: 40000, fixedItems: items }), 400);
  await bad([{ name: '', amount: 1500 }]);
  await bad([{ name: '筆電', amount: 0 }]);

  // 月薪 40,000＋筆電補助 1,500（計入投保）＋伙食 500（不計入）→ 投保基礎 41,500 → 級距 42,000
  const items = [{ name: '自備筆電補助', amount: 1500, includeInInsured: true }, { name: '伙食津貼', amount: 500, includeInInsured: false }];
  const suggestion = await expectStatus(as('hr', 'POST', '/compensation/suggest', { monthlySalary: 40000, fixedItems: items }), 200);
  assert.deepEqual([suggestion.base, suggestion.fixedTotal, suggestion.fixedInsured, suggestion.labor, suggestion.health, suggestion.pension], [41500, 2000, 1500, 42000, 42000, 42000]);

  const created = await expectStatus(as('hr', 'POST', `/employees/${eid}/compensation`, { effectiveDate: '2024-01-01', monthlySalary: 40000, laborInsuredSalary: 41100, healthInsuredSalary: 42000, pensionWage: 42000, fixedItems: items }), 201);
  const listed = await expectStatus(as('hr', 'GET', `/employees/${eid}/compensation`), 200);
  assert.deepEqual(listed[0].fixedItems.map(({ name, amount, includeInInsured }) => ({ name, amount, includeInInsured })), items);
  assert.deepEqual(listed[0].fixedItems.map((i) => [i.kind, i.includeInHourly, i.taxable]), [['add', false, true], ['add', false, true]], '未指定的屬性有預設值');

  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [eid] }), 201);
  const snapshot = await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200);
  const item = snapshot.items.find((i) => i.employeeId === eid);
  assert.equal(Number(item.fixedAllowance), 2000);
  assert.equal(Number(item.grossPay), 42000, '應發＝月薪＋固定津貼');
  assert.match(item.warnings, /勞保投保薪資 41100 低於月薪加固定津貼 41500 對應的級距 42000/);
  assert.deepEqual(JSON.parse(item.variableDetail).fixed.map((l) => [l.name, l.amount]), [['自備筆電補助', 1500], ['伙食津貼', 500]]);
  assert.equal(Number(snapshot.totals.fixedAllowance) >= 2000, true);

  // 修改紀錄可以清空固定津貼
  await expectStatus(as('hr', 'PUT', `/compensation/${created.id}`, { effectiveDate: '2024-01-01', monthlySalary: 40000, fixedItems: [] }), 200);
  assert.deepEqual((await expectStatus(as('hr', 'GET', `/employees/${eid}/compensation`), 200))[0].fixedItems, []);

  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  await pool.query('DELETE FROM employee_compensation WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM insurance_brackets WHERE effectiveDate = ?', ['2020-01-01']);
});

test('薪資權限：員工與主管看不到任何人的薪資，薪資路由一律 403', async () => {
  const SALARY = 83457;
  await pool.query('UPDATE employees SET monthlySalary = ? WHERE employeeId IN (?, ?)', [SALARY, who.a.eid, who.b.eid]);
  await pool.query('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage, fixedItems) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [who.b.eid, '2024-01-01', SALARY, 83457, 83457, 83457, JSON.stringify([{ name: '筆電補助', amount: 1500, includeInInsured: true }])]);

  // 對照組：HR 與管理員確實讀得到，確認下面的「沒看到」不是因為測試資料不存在
  for (const k of ['hr', 'admin']) {
    assert.match(JSON.stringify(await expectStatus(as(k, 'GET', '/employees'), 200)), new RegExp(`"monthlySalary":"?${SALARY}`), `${k} 看得到月薪`);
  }
  const comp = await expectStatus(as('hr', 'GET', `/employees/${who.b.eid}/compensation`), 200);
  assert.equal(comp[0].fixedItems[0].name, '筆電補助');

  const readable = ['/employees', `/employees/${who.a.eid}`, '/leave-periods', '/leave-periods/pending-settlement', '/comp-time-grants',
    '/comp-time-grants/pending-settlement', '/auth/me', '/leave-applications', '/overtime-applications'];
  for (const k of ['a', 'b', 'mgr', 'mgrB']) {
    for (const path of readable) {
      const r = await as(k, 'GET', path);
      assert.ok([200, 403, 404].includes(r.s), `${k} ${path} → ${r.s}`);
      const text = JSON.stringify(r.d);
      assert.ok(!text.includes('monthlySalary') && !text.includes(String(SALARY)) && !text.includes('cashOutAmount'), `${k} 讀 ${path} 不應含薪資`);
    }
  }
  // 管理員改用「我的入口」（X-Self-View）時，等同一般員工
  const selfView = await as('admin', 'GET', '/employees', null, { 'X-Self-View': '1' });
  assert.equal(selfView.s, 403);

  // 薪資、投保與人事成本的路由：員工與主管一律 403（包含看自己）
  const salaryRoutes = [
    ['GET', `/employees/${who.a.eid}/compensation`], ['GET', `/employees/${who.b.eid}/compensation`],
    ['POST', `/employees/${who.a.eid}/compensation`, { effectiveDate: '2024-01-01', monthlySalary: 1 }],
    ['PUT', '/compensation/1', { effectiveDate: '2024-01-01', monthlySalary: 1 }], ['DELETE', '/compensation/1'],
    ['POST', '/compensation/suggest', { monthlySalary: 40000 }],
    ['GET', '/payroll/rules'], ['GET', '/payroll/rates'], ['GET', '/payroll/snapshots'], ['GET', '/payroll/snapshots/2026-01'],
    ['POST', '/payroll/snapshots', { month: '2026-01' }], ['GET', '/payroll/employees?month=2026-01'],
    ['POST', '/payroll/allowance-rules', { name: 'x', weekdays: [6], amount: 1 }], ['GET', '/payroll/snapshots/2026-01/export'],
  ];
  for (const k of ['a', 'b', 'mgr', 'mgrB']) {
    for (const [method, path, body] of salaryRoutes) {
      const r = await as(k, method, path, body);
      assert.ok(r.s === 403 || r.s === 404, `${k} ${method} ${path} → ${r.s}`);
      assert.ok(!JSON.stringify(r.d).includes(String(SALARY)), `${k} ${method} ${path} 不應含薪資`);
    }
  }

  await pool.query('DELETE FROM employee_compensation WHERE employeeId = ?', [who.b.eid]);
  await pool.query('UPDATE employees SET monthlySalary = NULL WHERE employeeId IN (?, ?)', [who.a.eid, who.b.eid]);
});

test('薪資項目屬性、遲到扣薪（自動＋人工覆寫）、當月加扣項', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  const eid = who.mgrB.eid;
  // 月薪 45,000（含免稅伙食費 3,000，不額外加給）＋職務加給 3,000（計入時薪基礎）＋電腦補助 1,500（不計入）－公司代付款 2,000（每月固定扣項）
  const items = [
    { name: '職務加給', amount: 3000, includeInInsured: true, includeInHourly: true, taxable: true },
    { name: '電腦補助', amount: 1500, includeInInsured: true, includeInHourly: false, taxable: true },
    { name: '公司代付款', amount: 2000, kind: 'deduct' },
  ];
  await expectStatus(as('hr', 'POST', `/employees/${eid}/compensation`, { effectiveDate: '2024-01-01', monthlySalary: 45000, laborInsuredSalary: 45800, healthInsuredSalary: 48200, pensionWage: 48200, voluntaryPensionRate: 6, fixedItems: items, mealExempt: 3000 }), 201);
  await expectStatus(as('hr', 'POST', `/employees/${who.mgr.eid}/compensation`, { effectiveDate: '2024-01-01', monthlySalary: 40000, mealExempt: 50000 }), 400);
  const stored = (await expectStatus(as('hr', 'GET', `/employees/${eid}/compensation`), 200))[0].fixedItems;
  assert.deepEqual(stored.map((i) => [i.kind, i.includeInHourly, i.includeInInsured, i.taxable]), [['add', true, true, true], ['add', false, true, true], ['deduct', false, false, true]]);

  // 時薪基礎＝45,000＋3,000＝48,000；時薪＝48,000÷30÷8＝200
  const lateDay = new Date(Date.UTC(y, m - 1, 5)).toISOString().slice(0, 10);
  await pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', '10:30', '18:00', 'normal')", [eid, lateDay]);
  const settings = await expectStatus(as('hr', 'GET', '/payroll/rules'), 200);
  const original = settings.settings;
  const save = (patch) => expectStatus(as('hr', 'PUT', '/payroll/settings', { ...original, ...patch }), 200);
  const generate = async () => {
    await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [eid] }), 201);
    return (await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200)).items.find((i) => i.employeeId === eid);
  };
  const detail = async () => (await expectStatus(as('hr', 'GET', `/payroll/adjustments?month=${month}`), 200));

  // 沒啟用遲到扣薪時不扣
  await save({ lateEnabled: false });
  let item = await generate();
  assert.equal(item.lateDeduction, null);

  // 啟用：遲到 90 分鐘＝1.5 小時 × 200＝300；寬限 120 分鐘以上就不算
  await save({ lateEnabled: true, lateGraceMinutes: 0 });
  assert.equal((await detail()).lateAuto[eid], 1.5);
  item = await generate();
  assert.deepEqual([Number(item.lateHours), Number(item.lateDeduction)], [1.5, 300]);
  await save({ lateEnabled: true, lateGraceMinutes: 120 });
  assert.equal((await generate()).lateDeduction, null, '超過寬限才算，沒超過就不扣');
  await save({ lateEnabled: true, lateGraceMinutes: 0 });

  // 人工覆寫時數：2 小時 × 200＝400；清除後回到自動
  await expectStatus(as('mgr', 'PUT', '/payroll/late-overrides', { month, employeeId: eid, hours: 2 }), 403);
  await expectStatus(as('hr', 'PUT', '/payroll/late-overrides', { month, employeeId: eid, hours: -1 }), 400);
  await expectStatus(as('hr', 'PUT', '/payroll/late-overrides', { month, employeeId: eid, hours: 2, note: '核對打卡' }), 200);
  item = await generate();
  assert.deepEqual([Number(item.lateHours), Number(item.lateDeduction)], [2, 400]);
  assert.equal(JSON.parse(item.variableDetail).late.source, 'manual');
  await expectStatus(as('hr', 'PUT', '/payroll/late-overrides', { month, employeeId: eid, hours: null }), 200);
  assert.equal(Number((await generate()).lateDeduction), 300);

  // 加班費倍率（三種日別都 1.34）；放在這裡是為了讓後面的加班費計算可用
  await pool.query("INSERT INTO overtime_pay_rules (dayType, fromHours, toHours, multiplier) VALUES ('weekday', 0, NULL, 1.34), ('rest_day', 0, NULL, 1.34), ('holiday', 0, NULL, 1.34)");

  // 當月一次性加扣項
  const bad = (body) => expectStatus(as('hr', 'POST', '/payroll/adjustments', { month, employeeId: eid, ...body }), 400);
  await bad({ kind: 'add', name: '', amount: 100 });
  await bad({ kind: 'oops', name: 'x', amount: 100 });
  await bad({ kind: 'add', name: 'x', amount: 0 });
  await expectStatus(as('mgr', 'POST', '/payroll/adjustments', { month, employeeId: eid, kind: 'add', name: 'x', amount: 1 }), 403);
  const bonus = await expectStatus(as('hr', 'POST', '/payroll/adjustments', { month, employeeId: eid, kind: 'add', name: '久任獎金', amount: 1000 }), 201);
  await expectStatus(as('hr', 'POST', '/payroll/adjustments', { month, employeeId: eid, kind: 'deduct', name: '借支', amount: 500 }), 201);
  item = await generate();
  assert.deepEqual([Number(item.adjustmentAdd), Number(item.adjustmentDeduct)], [1000, 2500], '一次性借支 500＋每月固定的公司代付款 2,000');
  // 應發＝45,000＋4,500＋1,000－300（遲到）；實領＝應發－勞健退自付－其他扣項 2,500
  assert.equal(Number(item.grossPay), 45000 + 4500 + 1000 - 300);
  assert.equal(Number(item.netPay), Number(item.grossPay) - Number(item.employeeInsurance) - 2500);
  assert.equal(Number(item.mealExempt), 3000);
  assert.equal(Number(item.pensionEmployee), 2892, '自提勞退 48,200 × 6%');
  assert.equal(Number(item.reportedSalary), 45000 - 3000 + 4500 + 1000 - 300 - 2892, '申報薪資＝月薪－免稅伙食費＋應稅固定項目＋其他加項－遲到－自提勞退，不含加班費');
  assert.equal(Number(item.grossPay), 45000 + 4500 + 1000 - 300, '伙食費是月薪的拆分，不影響應發');
  assert.deepEqual(JSON.parse(item.variableDetail).adjust.map((a) => [a.name, a.kind, a.source]).sort(), [['久任獎金', 'add', 'once'], ['借支', 'deduct', 'once'], ['公司代付款', 'deduct', 'recurring']].sort());

  // 鎖定後不能改加扣項
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/lock`), 200);
  await expectStatus(as('hr', 'PUT', `/payroll/adjustments/${bonus.id}`, { kind: 'add', name: '久任獎金', amount: 2000 }), 409);
  await expectStatus(as('hr', 'DELETE', `/payroll/adjustments/${bonus.id}`), 409);
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/unlock`), 200);
  await expectStatus(as('hr', 'DELETE', `/payroll/adjustments/${bonus.id}`), 200);

  // 時薪基礎用在加班費：平日加班 1 小時＝200（不是用月薪 45,000 的 187.5）
  const ot = await pool.query("INSERT INTO overtime_applications (employeeId, date, startTime, endTime, hours, reason, onHoliday, compensationType, status) VALUES (?, ?, '18:00', '19:00', 1, 't', 0, 'pay', 'approved')", [eid, lateDay]);
  item = await generate();
  const lines = JSON.parse(item.variableDetail).overtime;
  assert.deepEqual(lines.map((l) => l.amount), [268], `加班費＝1 小時 × 時薪 200 × 1.34：${JSON.stringify(lines)}`);

  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  await save({ lateEnabled: original.lateEnabled, lateGraceMinutes: original.lateGraceMinutes });
  await pool.query('DELETE FROM overtime_applications WHERE id = ?', [ot[0].insertId]);
  await pool.query('DELETE FROM overtime_pay_rules');
  await pool.query('DELETE FROM attendance_records WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM payroll_adjustments WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM employee_compensation WHERE employeeId = ?', [eid]);
});

test('當月到職與離職：月薪、固定項目、勞健退按在職天數折算', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  const [joiner, leaver, full] = [who.a.eid, who.b.eid, who.mgr.eid];
  const comp = (eid) => pool.query('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage, fixedItems, mealExempt) VALUES (?, ?, 30000, 30000, 30000, 30000, ?, 3000)',
    [eid, '2025-01-01', JSON.stringify([{ name: '職務加給', amount: 3000, includeInHourly: true }, { name: '公司代付款', amount: 600, kind: 'deduct' }])]);
  for (const eid of [joiner, leaver, full]) await comp(eid);
  // 當月 2 日到職：未在職 1 天，在職 29/30；當月 20 日離職：未在職（月底－20）天
  await pool.query('UPDATE employees SET joinDate = ? WHERE employeeId = ?', [`${month}-02`, joiner]);
  const notEmployed = lastDay - 20;
  await pool.query('UPDATE employees SET terminationDate = ? WHERE employeeId = ?', [`${month}-20`, leaver]);

  const generate = async () => {
    await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [joiner, leaver, full] }), 201);
    return Object.fromEntries((await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200)).items.map((i) => [i.employeeId, i]));
  };
  let items = await generate();
  const n = (v) => Number(v);
  // 全月對照：月薪 30,000；固定加項 3,000；免稅伙食費 3,000；勞保員工 30,000×12.5%×20%＝750
  assert.deepEqual([items[full].serviceDays, n(items[full].monthlySalary), n(items[full].fixedAllowance), n(items[full].laborEmployee)], [null, 30000, 3000, 750]);
  assert.equal(n(items[full].adjustmentDeduct), 600);
  // 到職：29/30
  assert.equal(items[joiner].serviceDays, 29);
  assert.deepEqual([n(items[joiner].monthlySalary), n(items[joiner].fixedAllowance), n(items[joiner].mealExempt), n(items[joiner].laborEmployee)], [29000, 2900, 2900, 725]);
  assert.equal(n(items[joiner].adjustmentDeduct), 600, '每月固定扣項不折算');
  assert.equal(JSON.parse(items[joiner].variableDetail).proration.fullSalary, 30000);
  assert.match(items[joiner].warnings, /當月到職，在職 29／30 天/);
  // 離職
  const days = 30 - notEmployed;
  assert.equal(items[leaver].serviceDays, days);
  assert.equal(n(items[leaver].monthlySalary), Math.round(30000 * days / 30));
  assert.match(items[leaver].warnings, /當月離職/);

  // 健保不折算的設定
  const rules = (await expectStatus(as('hr', 'GET', '/payroll/rules'), 200)).settings;
  assert.deepEqual([rules.prorateLabor, rules.prorateHealth, rules.prorateRetirement], [true, true, true]);
  await expectStatus(as('hr', 'PUT', '/payroll/settings', { ...rules, prorateHealth: false }), 200);
  const health = (await generate())[joiner].healthEmployee;
  assert.equal(n(health), n(items[full].healthEmployee), '健保設為不折算時維持整月');
  assert.equal(n((await generate())[joiner].laborEmployee), 725);
  await expectStatus(as('hr', 'PUT', '/payroll/settings', { ...rules, prorateHealth: true }), 200);

  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  await pool.query('UPDATE employees SET joinDate = ?, terminationDate = NULL WHERE employeeId IN (?, ?)', ['2024-01-01', joiner, leaver]);
  await pool.query('DELETE FROM employee_compensation WHERE effectiveDate = ? AND employeeId IN (?, ?, ?)', ['2025-01-01', joiner, leaver, full]);
});

test('時薪制員工：時薪 × 當月工時，請假與遲到不另扣，勞健退手動投保金額', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  const eid = who.mgrB.eid;
  const post = (body) => as('hr', 'POST', `/employees/${eid}/compensation`, { effectiveDate: '2025-01-01', ...body });
  await expectStatus(post({ payType: 'hourly' }), 400);
  await expectStatus(post({ payType: 'hourly', hourlyRate: 0 }), 400);
  await expectStatus(post({ payType: 'hourly', hourlyRate: 600.123 }), 400);
  await expectStatus(post({ payType: 'hourly', hourlyRate: 600, laborInsuredSalary: 12540, healthInsuredSalary: 0, pensionWage: 12540 }), 201);
  const stored = (await expectStatus(as('hr', 'GET', `/employees/${eid}/compensation`), 200)).find((c) => c.effectiveDate === '2025-01-01');
  assert.deepEqual([stored.payType, Number(stored.hourlyRate), Number(stored.monthlySalary)], ['hourly', 600, 144000], '參考月薪＝時薪 × 30 × 8');

  const generate = async () => {
    await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [eid] }), 201);
    return (await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200)).items.find((i) => i.employeeId === eid);
  };
  let item = await generate();
  assert.equal(Number(item.monthlySalary), 0);
  assert.match(item.warnings, /沒有打卡紀錄也沒有填寫工時/);

  const inputs = await expectStatus(as('hr', 'GET', `/payroll/adjustments?month=${month}`), 200);
  assert.deepEqual(inputs.hourly.map((h) => [h.employeeId, h.hourlyRate, h.hours]), [[eid, 600, null]]);
  await expectStatus(as('mgr', 'PUT', '/payroll/work-hours', { month, employeeId: eid, hours: 10 }), 403);
  await expectStatus(as('hr', 'PUT', '/payroll/work-hours', { month, employeeId: eid, hours: -1 }), 400);
  await expectStatus(as('hr', 'PUT', '/payroll/work-hours', { month, employeeId: eid, hours: 31.075 }), 200);
  item = await generate();
  assert.deepEqual([item.payType, Number(item.hourlyRate), Number(item.workHours), Number(item.monthlySalary), Number(item.grossPay)], ['hourly', 600, 31.075, 18645, 18645]);
  assert.equal(Number(item.laborEmployee), 314, '12,540 × 12.5% × 20%＝313.5，四捨五入');
  assert.equal(item.healthEmployee, null, '健保投保金額填 0 或未填時不計');

  // 請假不另扣（假別設為全扣，月薪人員會扣；時薪人員依工時不另扣）
  await pool.query('INSERT INTO leave_type_deductions (leaveTypeId, deductRatio) VALUES (?, 1) ON DUPLICATE KEY UPDATE deductRatio = 1', [leaveTypeId]);
  await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, ?, ?, 1, 't', 'approved')", [eid, leaveTypeId, `${month}-02`, `${month}-02`]);
  item = await generate();
  assert.equal(Number(item.leaveDeduction ?? 0), 0);
  assert.match(item.warnings, /請假不另扣款/);
  await pool.query('DELETE FROM leave_applications WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM leave_type_deductions WHERE leaveTypeId = ?', [leaveTypeId]);

  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  await pool.query('DELETE FROM payroll_work_hours WHERE employeeId = ?', [eid]);
  await pool.query("DELETE FROM employee_compensation WHERE employeeId = ? AND effectiveDate = '2025-01-01'", [eid]);
});

test('本月輸入表：欄位、儲存格批次寫入、沿用上月欄位、鎖定', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  const [e1, e2] = [who.a.eid, who.b.eid];
  await pool.query('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary) VALUES (?, ?, 30000), (?, ?, 30000)', [e1, '2025-02-01', e2, '2025-02-01']);
  const cell = (employeeId, kind, name, amount) => ({ employeeId, kind, name, amount });
  const put = (body) => as('hr', 'PUT', '/payroll/adjustment-cells', { month, ...body });

  // 權限與驗證
  await expectStatus(as('mgr', 'PUT', '/payroll/adjustment-cells', { month, cells: [cell(e1, 'add', '獎金', 1)] }), 403);
  await expectStatus(as('mgr', 'POST', '/payroll/adjustment-columns', { month, kind: 'add', name: 'x' }), 403);
  await expectStatus(as('hr', 'POST', '/payroll/adjustment-columns', { month, kind: 'oops', name: 'x' }), 400);
  await expectStatus(as('hr', 'POST', '/payroll/adjustment-columns', { month, kind: 'add', name: '' }), 400);

  // 新增欄位（沒有人填值也會保留），再批次寫入
  await expectStatus(as('hr', 'POST', '/payroll/adjustment-columns', { month, kind: 'add', name: '久任獎金' }), 201);
  await expectStatus(as('hr', 'POST', '/payroll/adjustment-columns', { month, kind: 'add', name: '久任獎金' }), 201);
  let inputs = await expectStatus(as('hr', 'GET', `/payroll/adjustments?month=${month}`), 200);
  assert.deepEqual(inputs.columns, [{ kind: 'add', name: '久任獎金' }]);

  // 整批全有或全無：有一格金額不合法，其他格也不能寫入
  await expectStatus(put({ cells: [cell(e1, 'add', '久任獎金', 1000), cell(e2, 'add', '久任獎金', -5)] }), 400);
  assert.equal((await expectStatus(as('hr', 'GET', `/payroll/adjustments?month=${month}`), 200)).adjustments.length, 0);
  await expectStatus(put({ cells: [cell(e1, 'add', '久任獎金', 1000), cell(e2, 'add', '久任獎金', 2000), cell(e2, 'deduct', '借支', 500)] }), 200);
  inputs = await expectStatus(as('hr', 'GET', `/payroll/adjustments?month=${month}`), 200);
  assert.deepEqual(inputs.adjustments.map((a) => [a.employeeId, a.kind, a.name, a.amount]).sort(), [[e1, 'add', '久任獎金', 1000], [e2, 'add', '久任獎金', 2000], [e2, 'deduct', '借支', 500]].sort());
  assert.deepEqual(inputs.columns.map((c) => c.name).sort(), ['久任獎金', '借支'], '寫入儲存格時欄位自動建立');

  // 覆寫與清除（空白或 0 即清除）
  await expectStatus(put({ cells: [cell(e1, 'add', '久任獎金', 1500), cell(e2, 'add', '久任獎金', ''), cell(e2, 'deduct', '借支', 0)] }), 200);
  inputs = await expectStatus(as('hr', 'GET', `/payroll/adjustments?month=${month}`), 200);
  assert.deepEqual(inputs.adjustments.map((a) => [a.employeeId, a.amount]), [[e1, 1500]]);

  // 試算帶入輸入表的金額
  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [e1, e2] }), 201);
  const items = Object.fromEntries((await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200)).items.map((i) => [i.employeeId, i]));
  assert.deepEqual([Number(items[e1].adjustmentAdd), items[e2].adjustmentAdd], [1500, null]);

  // 沿用上月欄位：只複製欄位名稱，不複製金額
  await pool.query("INSERT INTO payroll_adjustment_columns (month, kind, name) VALUES (?, 'deduct', '代墊款')", [prev]);
  const copied = await expectStatus(as('hr', 'POST', '/payroll/adjustment-columns/copy', { month }), 200);
  assert.equal(copied.previous, prev);
  inputs = await expectStatus(as('hr', 'GET', `/payroll/adjustments?month=${month}`), 200);
  assert.ok(inputs.columns.some((c) => c.name === '代墊款' && c.kind === 'deduct'));
  assert.equal(inputs.adjustments.some((a) => a.name === '代墊款'), false);

  // 刪除欄位會一併刪除該欄的金額
  await expectStatus(as('hr', 'DELETE', '/payroll/adjustment-columns', { month, kind: 'add', name: '久任獎金' }), 200);
  inputs = await expectStatus(as('hr', 'GET', `/payroll/adjustments?month=${month}`), 200);
  assert.equal(inputs.columns.some((c) => c.name === '久任獎金'), false);
  assert.equal(inputs.adjustments.length, 0);

  // 鎖定後不能改
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/lock`), 200);
  await expectStatus(put({ cells: [cell(e1, 'add', '獎金', 1)] }), 409);
  await expectStatus(as('hr', 'POST', '/payroll/adjustment-columns', { month, kind: 'add', name: 'x' }), 409);
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/unlock`), 200);

  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  await pool.query('DELETE FROM payroll_adjustment_columns WHERE month IN (?, ?)', [month, prev]);
  await pool.query('DELETE FROM payroll_adjustments WHERE employeeId IN (?, ?)', [e1, e2]);
  await pool.query("DELETE FROM employee_compensation WHERE effectiveDate = '2025-02-01' AND employeeId IN (?, ?)", [e1, e2]);
});

test('外部系統匯入：請假轉正式紀錄、預覽、系統啟用日、餘額扣抵、重複與紀錄', async () => {
  const [[annual]] = await pool.query("SELECT id, name FROM leave_types WHERE code = 'AL' LIMIT 1");
  await pool.query("UPDATE employees SET attendanceAccount = 'EXT-A', attendanceSource = 'import', attendanceSourceSince = NULL WHERE employeeId = ?", [who.a.eid]);
  await pool.query("UPDATE employees SET attendanceAccount = 'EXT-B', attendanceSource = 'system', attendanceSourceSince = '2027-06-01' WHERE employeeId = ?", [who.b.eid]);
  const header = ['人員帳號', '人員姓名', '假別', '請假開始時間', '請假結束時間', '請假天數', '請假時數', '請假分鐘數', '狀態', '請假原因'];
  const row = (account, type, start, days, status = '核准') => [account, 'x', type, `${start} 09:00:00`, `${start} 18:00:00`, days, days * 8, days * 480, status, '外部'];
  const file = (rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...rows]), 'Sheet1'); return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }); };
  const upload = async (k, rows, fields = {}) => {
    const form = new FormData();
    form.append('file', new Blob([file(rows)]), 'leave.xlsx');
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    const res = await fetch('http://127.0.0.1:3001/api/leaves/import', { method: 'POST', headers: { Authorization: `Bearer ${who[k].token}` }, body: form });
    return { s: res.status, d: await res.json() };
  };
  const rows = [
    row('EXT-A', annual.name, '2027-03-01', 1), row('EXT-A', annual.name, '2027-03-02', 1, '退回'),
    row('EXT-B', annual.name, '2027-05-10', 1), row('EXT-B', annual.name, '2027-06-15', 1),
    row('NOPE', annual.name, '2027-03-03', 1), row('EXT-A', '不存在的假', '2027-03-04', 1),
  ];
  const used = async (k) => Number((await pool.query('SELECT COALESCE(SUM(usedDays), 0) AS n FROM leave_periods WHERE employeeId = ?', [who[k].eid]))[0][0].n);
  const formal = async () => (await pool.query("SELECT employeeId, startDate, status, source FROM leave_applications WHERE source = 'import' AND employeeId IN (?, ?) ORDER BY startDate", [who.a.eid, who.b.eid]))[0];
  const usedBefore = [await used('a'), await used('b')];

  assert.equal((await upload('mgr', rows)).s, 403, '全公司層級的匯入，受限主管不能做');
  // 預覽：不寫入
  const preview = (await upload('hr', rows, { dryRun: '1' })).d;
  assert.deepEqual([preview.dryRun, preview.total, preview.imported, preview.existing], [true, 6, 2, 0]);
  assert.deepEqual(preview.unmatchedAccounts, ['NOPE']);
  assert.deepEqual(preview.unmatchedTypes, ['不存在的假']);
  assert.deepEqual(preview.skippedSystem, [who.b.eid], '已改用系統的員工只匯入啟用日之前的資料');
  assert.deepEqual(preview.skippedStatus, { 退回: 1 });
  assert.equal((await formal()).length, 0);

  // 正式匯入：建立已核准的正式請假，並扣抵特休
  const done = (await upload('hr', rows)).d;
  assert.equal(done.imported, 2);
  assert.deepEqual((await formal()).map((r) => [r.employeeId, String(r.startDate).slice(0, 10), r.status]), [[who.a.eid, '2027-03-01', 'approved'], [who.b.eid, '2027-05-10', 'approved']]);
  assert.deepEqual([await used('a'), await used('b')], [usedBefore[0] + 1, usedBefore[1] + 1], '特休已用天數連動');

  // 重複匯入同一份檔案不會重複建立
  const again = (await upload('hr', rows)).d;
  assert.deepEqual([again.imported, again.existing], [0, 2]);
  assert.equal(await used('a'), usedBefore[0] + 1);

  // 只納入計薪、不扣餘額
  const none = (await upload('hr', [row('EXT-A', annual.name, '2027-03-05', 1)], { balanceMode: 'none' })).d;
  assert.equal(none.imported, 1);
  assert.equal(await used('a'), usedBefore[0] + 1, '不扣餘額');
  assert.equal((await formal()).length, 3);

  // 匯入紀錄
  const logs = await expectStatus(as('hr', 'GET', '/import-logs'), 200);
  assert.ok(logs.length >= 3 && logs[0].kind === 'leave' && logs[0].imported === 1);
  await expectStatus(as('mgr', 'GET', '/import-logs'), 403);

  await pool.query("DELETE FROM leave_applications WHERE source = 'import' AND employeeId IN (?, ?)", [who.a.eid, who.b.eid]);
  await pool.query('UPDATE leave_periods SET usedDays = 0 WHERE employeeId IN (?, ?)', [who.a.eid, who.b.eid]);
  await pool.query("DELETE FROM import_logs");
  await pool.query("UPDATE employees SET attendanceAccount = NULL, attendanceSource = 'system', attendanceSourceSince = NULL WHERE employeeId IN (?, ?)", [who.a.eid, who.b.eid]);
});

test('試算明細直接修改請假與加班：連動特休、補休餘額，日期與鎖定限制', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const [[annual]] = await pool.query("SELECT id FROM leave_types WHERE code = 'AL' LIMIT 1");
  const [[comp]] = await pool.query("SELECT id FROM leave_types WHERE code = 'COMP' LIMIT 1");
  const eid = who.a.eid;
  const list = () => expectStatus(as('hr', 'GET', `/payroll/records?month=${month}&employeeId=${eid}`), 200);
  const used = async () => Number((await pool.query('SELECT COALESCE(SUM(usedDays), 0) AS n FROM leave_periods WHERE employeeId = ?', [eid]))[0][0].n);
  const grants = async () => (await pool.query('SELECT hours FROM comp_time_grants WHERE employeeId = ? ORDER BY id', [eid]))[0].map((g) => Number(g.hours));

  await expectStatus(as('mgr', 'GET', `/payroll/records?month=${month}&employeeId=${eid}`), 403);
  const start = (await list()).period.start;
  const beforeUsed = await used();
  const leave = (body) => ({ month, employeeId: eid, leaveTypeId: annual.id, startDate: start, endDate: start, days: 1, ...body });

  // 新增：已核准、來源標示為試算明細，特休已用天數連動
  await expectStatus(as('mgr', 'POST', '/payroll/records/leave', leave({})), 403);
  const created = await expectStatus(as('hr', 'POST', '/payroll/records/leave', leave({})), 200);
  let records = await list();
  assert.deepEqual(records.leaves.map((l) => [l.id, l.days, l.source]), [[created.id, 1, 'payroll']]);
  assert.equal(await used(), beforeUsed + 1);
  assert.ok(records.balance, '回傳餘額供畫面顯示');

  // 修改：先退回再重新扣抵
  await expectStatus(as('hr', 'PUT', `/payroll/records/leave/${created.id}`, leave({ days: 2 })), 200);
  assert.equal(await used(), beforeUsed + 2);
  await expectStatus(as('hr', 'PUT', `/payroll/records/leave/${created.id}`, leave({ startDate: '2000-01-03', endDate: '2000-01-03' })), 400);
  assert.equal(await used(), beforeUsed + 2, '失敗不改變餘額');
  await expectStatus(as('hr', 'POST', '/payroll/records/leave', leave({ days: 0 })), 400);
  await expectStatus(as('hr', 'POST', '/payroll/records/leave', leave({ leaveTypeId: 0 })), 400);

  // 刪除：退回餘額
  await expectStatus(as('hr', 'DELETE', `/payroll/records/leave/${created.id}`, { month, employeeId: eid }), 200);
  assert.equal(await used(), beforeUsed);
  assert.equal((await list()).leaves.length, 0);
  await expectStatus(as('hr', 'DELETE', `/payroll/records/leave/${created.id}`, { month, employeeId: eid }), 404);

  // 補休額度不足：新增失敗且不留下紀錄
  const short = await as('hr', 'POST', '/payroll/records/leave', leave({ leaveTypeId: comp.id, days: 4 }));
  assert.equal(short.s, 400, JSON.stringify(short.d));
  assert.equal((await list()).leaves.length, 0);

  // 加班換補休：新增開立補休額度，修改時數跟著變，刪除移除額度
  const ot = (body) => ({ month, employeeId: eid, date: start, startTime: '18:00', endTime: '20:00', compensationType: 'comp', ...body });
  const baseGrants = await grants();
  const overtime = await expectStatus(as('hr', 'POST', '/payroll/records/overtime', ot({})), 200);
  assert.deepEqual((await grants()).slice(baseGrants.length), [2]);
  assert.equal((await list()).overtime[0].source, 'payroll');
  await expectStatus(as('hr', 'PUT', `/payroll/records/overtime/${overtime.id}`, ot({ endTime: '21:00' })), 200);
  assert.deepEqual((await grants()).slice(baseGrants.length), [3]);
  await expectStatus(as('hr', 'POST', '/payroll/records/overtime', ot({ startTime: '20:00', endTime: '18:00' })), 400);

  // 補休已被請假使用後，不能再改或刪該筆加班
  const useComp = await expectStatus(as('hr', 'POST', '/payroll/records/leave', leave({ leaveTypeId: comp.id, days: 1 })), 200);
  const blocked = await as('hr', 'DELETE', `/payroll/records/overtime/${overtime.id}`, { month, employeeId: eid });
  assert.deepEqual([blocked.s, blocked.d.code], [400, 'COMP_USED']);
  await expectStatus(as('hr', 'PUT', `/payroll/records/overtime/${overtime.id}`, ot({ endTime: '19:00' })), 400);
  assert.equal((await list()).overtime.length, 1, '失敗時保留原本的加班');
  assert.deepEqual((await grants()).slice(baseGrants.length), [3], '失敗時補休額度不變');
  await expectStatus(as('hr', 'DELETE', `/payroll/records/leave/${useComp.id}`, { month, employeeId: eid }), 200);
  await expectStatus(as('hr', 'DELETE', `/payroll/records/overtime/${overtime.id}`, { month, employeeId: eid }), 200);
  assert.equal((await list()).overtime.length, 0);

  // 鎖定的月份不能改
  await pool.query("INSERT INTO payroll_snapshots (month, status) VALUES (?, 'locked') ON DUPLICATE KEY UPDATE status = 'locked'", [month]);
  await expectStatus(as('hr', 'POST', '/payroll/records/leave', leave({})), 409);
  await pool.query('DELETE FROM payroll_snapshots WHERE month = ?', [month]);

  await pool.query('DELETE FROM leave_applications WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM comp_time_grants WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM overtime_applications WHERE employeeId = ?', [eid]);
  await pool.query('UPDATE leave_periods SET usedDays = 0 WHERE employeeId = ?', [eid]);
});

test('外勤筋斗雲實際匯出格式：請假（已生效、小時）、加班、考勤明細', async () => {
  const [[annual]] = await pool.query("SELECT id, name FROM leave_types WHERE code = 'AL' LIMIT 1");
  await pool.query("UPDATE employees SET attendanceAccount = 'EXT-A', attendanceSource = 'import', attendanceSourceSince = NULL WHERE employeeId = ?", [who.a.eid]);
  const sheet = (rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1'); return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }); };
  const upload = async (path, buffer, fields = {}) => {
    const form = new FormData();
    form.append('file', new Blob([buffer]), 'x.xlsx');
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const res = await fetch(`http://127.0.0.1:3001/api${path}`, { method: 'POST', headers: { Authorization: `Bearer ${who.hr.token}` }, body: form });
    return { s: res.status, d: await res.json() };
  };

  // 請假：狀態「已生效」才匯入；以小時計的假單換算成天（3 小時＝0.375 天、2 小時 30 分＝0.313 天）
  const leaveHeader = ['人員帳號', '人員姓名', '假別', '請假開始時間', '請假結束時間', '請假天數', '請假時數', '請假分鐘數', '狀態', '請假原因'];
  const leave = await upload('/leaves/import', sheet([leaveHeader,
    ['EXT-A', 'x', annual.name, '2027-04-01 09:00:00', '2027-04-01 13:00:00', '', '3', '', '已生效', 'a'],
    ['EXT-A', 'x', annual.name, '2027-04-02 09:00:00', '2027-04-02 11:30:00', '', '2', '30', '已生效', 'b'],
    ['EXT-A', 'x', annual.name, '2027-04-03 09:00:00', '2027-04-03 18:00:00', '1', '', '', '審核中', 'c'],
  ]), { balanceMode: 'none' });
  assert.deepEqual([leave.d.imported, leave.d.skippedStatus], [2, { 審核中: 1 }]);
  const days = (await pool.query("SELECT days FROM leave_applications WHERE employeeId = ? AND source = 'import' ORDER BY startDate", [who.a.eid]))[0].map((r) => Number(r.days));
  assert.deepEqual(days, [0.375, 0.313]);

  // 加班：採用「認定」的時間與時數；加班費與換補休；重複不重建；預覽不寫入
  const otHeader = ['部門名稱', '員工帳號', '員工姓名', '加班類型', '開始時間', '結束時間', '休息時數', '加班時數', '認定開始時間', '認定結束時間', '認定加班時數', '加班原因', '單據來源', '單據狀態', '補償方式', '可補休時數'];
  const ot = (account, date, s, e, hours, status, pay, comp) => ['部', account, 'x', '工作日加班', `${date} ${s}`, `${date} ${e}`, '0', String(hours), `${date} ${s}`, `${date} ${e}`, String(hours), '原因', '加班申請單', status, pay, String(comp)];
  const otRows = [otHeader,
    ot('EXT-A', '2027-04-05', '18:00', '19:30', 1.5, '已生效', '加班費', 0),
    ot('EXT-A', '2027-04-06', '18:00', '20:00', 2, '已生效', '補休', 2),
    ot('EXT-A', '2027-04-07', '18:00', '19:00', 1, '審核中', '加班費', 0),
    ot('NOPE', '2027-04-05', '18:00', '19:00', 1, '已生效', '加班費', 0)];
  const grantsBefore = Number((await pool.query('SELECT COUNT(*) n FROM comp_time_grants WHERE employeeId = ?', [who.a.eid]))[0][0].n);
  const preview = await upload('/overtime/import', sheet(otRows), { dryRun: '1' });
  assert.deepEqual([preview.d.dryRun, preview.d.imported, preview.d.skippedStatus, preview.d.unmatchedAccounts], [true, 2, { 審核中: 1 }, ['NOPE']]);
  assert.equal(Number((await pool.query("SELECT COUNT(*) n FROM overtime_applications WHERE source = 'import'"))[0][0].n), 0);
  const done = await upload('/overtime/import', sheet(otRows));
  assert.equal(done.d.imported, 2);
  const rows = (await pool.query("SELECT date, startTime, endTime, hours, compensationType, status FROM overtime_applications WHERE employeeId = ? AND source = 'import' ORDER BY date", [who.a.eid]))[0];
  assert.deepEqual(rows.map((r) => [String(r.date).slice(0, 10), String(r.startTime).slice(0, 5), Number(r.hours), r.compensationType, r.status]), [['2027-04-05', '18:00', 1.5, 'pay', 'approved'], ['2027-04-06', '18:00', 2, 'comp', 'approved']]);
  assert.equal(Number((await pool.query('SELECT COUNT(*) n FROM comp_time_grants WHERE employeeId = ?', [who.a.eid]))[0][0].n), grantsBefore + 1, '換補休的加班開立補休額度');
  assert.deepEqual([(await upload('/overtime/import', sheet(otRows))).d.imported, (await upload('/overtime/import', sheet(otRows))).d.existing], [0, 2]);

  // 考勤明細（一次打卡一列）：同一天多筆合併、缺簽退標記為缺卡、異常文字記在備註
  const attHeader = ['部門', '人員帳號', '人員姓名', '出勤日期', '出勤時段', '打卡時間', '考勤地點名稱', '打卡地址', '打卡照片', '打卡說明', '異常', '備註'];
  const att = (date, punch, abnormal = '') => ['部', 'EXT-A', 'x', date, '09:00-18:00', punch, '', '', '', '', abnormal, 'APP打卡'];
  const attendance = await upload('/attendance/import', sheet([attHeader,
    att('2027/04/05', '簽到：09:00'), att('2027/04/05', '簽退：18:22'),
    att('2027/04/06', '簽到：09:34', '遲到'), att('2027/04/06', '簽到：09:40', '遲到'), att('2027/04/06', '簽退：18:00'),
    att('2027/04/07', '簽到：09:00'),
  ]));
  assert.equal(attendance.s, 200, JSON.stringify(attendance.d));
  assert.equal(attendance.d.imported, 3);
  const days2 = (await pool.query("SELECT date, shiftStart, clockIn, clockOut, status, note FROM attendance_records WHERE employeeId = ? AND date >= '2027-04-05' ORDER BY date", [who.a.eid]))[0];
  assert.deepEqual(days2.map((d) => [String(d.date).slice(0, 10), String(d.shiftStart).slice(0, 5), String(d.clockIn).slice(0, 5), d.clockOut && String(d.clockOut).slice(0, 5), d.status, d.note]),
    [['2027-04-05', '09:00', '09:00', '18:22', 'normal', null], ['2027-04-06', '09:00', '09:34', '18:00', 'normal', '遲到'], ['2027-04-07', '09:00', '09:00', null, 'missing', null]]);

  await pool.query("DELETE FROM leave_applications WHERE employeeId = ? AND source = 'import'", [who.a.eid]);
  await pool.query("DELETE FROM comp_time_grants WHERE employeeId = ?", [who.a.eid]);
  await pool.query("DELETE FROM overtime_applications WHERE employeeId = ? AND source = 'import'", [who.a.eid]);
  await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date >= '2027-04-01'", [who.a.eid]);
  await pool.query('DELETE FROM import_logs');
  await pool.query("UPDATE employees SET attendanceAccount = NULL, attendanceSource = 'system' WHERE employeeId = ?", [who.a.eid]);
});

test('自動遲到：當天有已核准請假（半天）不算遲到', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const eid = who.mgrB.eid;
  const [[type]] = await pool.query("SELECT id FROM leave_types WHERE code = 'AL' LIMIT 1");
  const original = (await expectStatus(as('hr', 'GET', '/payroll/rules'), 200)).settings;
  await expectStatus(as('hr', 'PUT', '/payroll/settings', { ...original, lateEnabled: true, lateGraceMinutes: 0 }), 200);
  const day = (n) => `${month}-${String(n).padStart(2, '0')}`;
  const [{ start }] = [(await expectStatus(as('hr', 'GET', `/payroll/records?month=${month}&employeeId=${eid}`), 200)).period];
  const inPeriod = (d) => d >= start;
  const lateDay = [10, 11, 12, 13, 14].map(day).find(inPeriod) ?? day(14);
  const leaveDay = [15, 16, 17, 18, 19].map(day).find(inPeriod) ?? day(19);
  await pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', '09:30', '18:00', 'normal'), (?, ?, '09:00', '18:00', '13:00', '18:00', 'normal')", [eid, lateDay, eid, leaveDay]);
  await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, ?, ?, 0.5, 't', 'approved')", [eid, type.id, leaveDay, leaveDay]);
  const inputs = await expectStatus(as('hr', 'GET', `/payroll/adjustments?month=${month}`), 200);
  assert.equal(inputs.lateAuto[eid], 0.5, '只算 09:30 的 30 分鐘；請假那天的 13:00 不算');
  await expectStatus(as('hr', 'PUT', '/payroll/settings', { ...original, lateEnabled: original.lateEnabled, lateGraceMinutes: original.lateGraceMinutes }), 200);
  await pool.query('DELETE FROM attendance_records WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM leave_applications WHERE employeeId = ?', [eid]);
});

test('批次設定考勤帳號：貼上文字、外部匯出檔、衝突與全有全無', async () => {
  const sheet = (rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1'); return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }); };
  const preview = async (k, { text, rows } = {}) => {
    const form = new FormData();
    if (text !== undefined) form.append('text', text);
    if (rows) form.append('file', new Blob([sheet(rows)]), 'x.xlsx');
    const res = await fetch('http://127.0.0.1:3001/api/attendance-accounts/preview', { method: 'POST', headers: { Authorization: `Bearer ${who[k].token}` }, body: form });
    return { s: res.status, d: await res.json() };
  };
  const apply = (k, assignments) => as(k, 'POST', '/attendance-accounts/apply', { assignments });
  const account = async (k) => (await pool.query('SELECT attendanceAccount a FROM employees WHERE employeeId = ?', [who[k].eid]))[0][0].a;
  await pool.query('UPDATE employees SET attendanceAccount = NULL WHERE employeeId IN (?, ?, ?)', [who.a.eid, who.b.eid, who.mgr.eid]);

  assert.equal((await preview('mgr', { text: '測試a\tX1' })).s, 403, '受限主管不能批次設定');
  // 貼上：姓名、員工編號、Email 都能比對；找不到的標示出來
  const text = `測試a\tBATCH-A\n${who.b.eid},BATCH-B\n${who.mgr.email}  BATCH-M\n查無此人\tNOBODY`;
  const p = (await preview('hr', { text })).d.rows;
  assert.deepEqual(p.map((r) => [r.account, r.status, r.employeeId ?? null]), [['BATCH-A', 'ok', who.a.eid], ['BATCH-B', 'ok', who.b.eid], ['BATCH-M', 'ok', who.mgr.eid], ['NOBODY', 'unmatched', null]]);

  // 套用
  await expectStatus(apply('mgr', [{ employeeId: who.a.eid, account: 'BATCH-A' }]), 403);
  await expectStatus(apply('hr', p.filter((r) => r.status === 'ok').map((r) => ({ employeeId: r.employeeId, account: r.account }))), 200);
  assert.deepEqual([await account('a'), await account('b'), await account('mgr')], ['BATCH-A', 'BATCH-B', 'BATCH-M']);

  // 再預覽：相同＝same、不同＝changed、被別人用＝conflict
  const again = (await preview('hr', { text: `測試a\tBATCH-A\n測試b\tNEW-B\n測試mgr\tBATCH-A` })).d.rows;
  assert.deepEqual(again.map((r) => r.status), ['same', 'changed', 'conflict']);
  assert.equal(again[1].current, 'BATCH-B');

  // 全有全無：有一筆被其他員工使用就整批不寫入
  await expectStatus(apply('hr', [{ employeeId: who.b.eid, account: 'NEW-B' }, { employeeId: who.a.eid, account: 'BATCH-M' }]), 409);
  assert.equal(await account('b'), 'BATCH-B');
  await expectStatus(apply('hr', [{ employeeId: who.a.eid, account: 'DUP' }, { employeeId: who.b.eid, account: 'DUP' }]), 400);
  await expectStatus(apply('hr', []), 400);

  // 外部匯出檔：自動取出帳號與姓名，同一組只出現一次
  const file = (await preview('hr', { rows: [['部門名稱', '人員帳號', '人員姓名', '假別'], ['x', 'FILE-A', '測試a', '特休'], ['x', 'FILE-A', '測試a', '病假'], ['x', 'FILE-NEW', '測試c', '特休']] })).d.rows;
  assert.deepEqual(file.map((r) => [r.account, r.status]), [['FILE-A', 'changed'], ['FILE-NEW', 'unmatched']]);
  assert.equal((await preview('hr', { rows: [['a', 'b'], ['1', '2']] })).s, 400);

  await pool.query('UPDATE employees SET attendanceAccount = NULL WHERE employeeId IN (?, ?, ?)', [who.a.eid, who.b.eid, who.mgr.eid]);
});

test('考勤帳號：單人設定與清除、未設定名單、匯入預覽依姓名建議對應', async () => {
  const sheet = (rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1'); return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }); };
  const upload = async (path, rows, fields = {}) => {
    const form = new FormData();
    form.append('file', new Blob([sheet(rows)]), 'x.xlsx');
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const res = await fetch(`http://127.0.0.1:3001/api${path}`, { method: 'POST', headers: { Authorization: `Bearer ${who.hr.token}` }, body: form });
    return { s: res.status, d: await res.json() };
  };
  await pool.query("UPDATE employees SET attendanceAccount = NULL, attendanceSource = 'import' WHERE employeeId IN (?, ?)", [who.a.eid, who.b.eid]);
  await pool.query("UPDATE employees SET attendanceAccount = NULL, attendanceSource = 'system' WHERE employeeId = ?", [who.mgr.eid]);

  // 未設定名單只含「在職、出勤來源為外部匯入、沒有考勤帳號」的員工
  const missing = await expectStatus(as('hr', 'GET', '/attendance-accounts/missing'), 200);
  assert.ok(missing.employees.some((e) => e.employeeId === who.a.eid) && missing.employees.some((e) => e.employeeId === who.b.eid));
  assert.ok(!missing.employees.some((e) => e.employeeId === who.mgr.eid), '改用系統打卡的不需要');

  // 單人設定、改、清除
  await expectStatus(as('mgr', 'PUT', `/employees/${who.a.eid}/attendance-account`, { account: 'ONE-A' }), 403);
  await expectStatus(as('hr', 'PUT', `/employees/${who.a.eid}/attendance-account`, { account: 'ONE-A' }), 200);
  assert.equal((await pool.query('SELECT attendanceAccount a FROM employees WHERE employeeId = ?', [who.a.eid]))[0][0].a, 'ONE-A');
  await expectStatus(as('hr', 'PUT', `/employees/${who.b.eid}/attendance-account`, { account: 'ONE-A' }), 409);
  await expectStatus(as('hr', 'PUT', `/employees/${who.a.eid}/attendance-account`, { account: '' }), 200);
  assert.equal((await pool.query('SELECT attendanceAccount a FROM employees WHERE employeeId = ?', [who.a.eid]))[0][0].a, null);
  await expectStatus(as('hr', 'PUT', '/employees/NOPE/attendance-account', { account: '' }), 404);

  // 匯入預覽：找不到帳號時，依檔案裡的姓名建議對應的員工
  const leaveHeader = ['人員帳號', '人員姓名', '假別', '請假開始時間', '請假結束時間', '請假天數', '請假時數', '請假分鐘數', '狀態', '請假原因'];
  const preview = await upload('/leaves/import', [leaveHeader, ['SUG-A', '測試a', '特休', '2027-05-03 09:00:00', '2027-05-03 18:00:00', '1', '', '', '已生效', 'x'], ['SUG-X', '查無此人', '特休', '2027-05-03 09:00:00', '2027-05-03 18:00:00', '1', '', '', '已生效', 'x']], { dryRun: '1' });
  assert.deepEqual(preview.d.unmatchedAccounts.sort(), ['SUG-A', 'SUG-X']);
  assert.deepEqual(preview.d.suggestions.map((s) => [s.account, s.status, s.employeeId ?? null]), [['SUG-A', 'ok', who.a.eid], ['SUG-X', 'unmatched', null]]);
  // 設定後再預覽，就能對應
  await expectStatus(as('hr', 'POST', '/attendance-accounts/apply', { assignments: [{ employeeId: who.a.eid, account: 'SUG-A' }] }), 200);
  const again = await upload('/leaves/import', [leaveHeader, ['SUG-A', '測試a', '特休', '2027-05-03 09:00:00', '2027-05-03 18:00:00', '1', '', '', '已生效', 'x']], { dryRun: '1' });
  assert.deepEqual([again.d.unmatchedAccounts, again.d.imported], [[], 1]);

  await pool.query("UPDATE employees SET attendanceAccount = NULL, attendanceSource = 'system' WHERE employeeId IN (?, ?, ?)", [who.a.eid, who.b.eid, who.mgr.eid]);
});

test('病假已用＝當年已核准病假即時合計＋人工基準；核對餘額只剩特休', async () => {
  const [[sick]] = await pool.query("SELECT id, name FROM leave_types WHERE code = 'SL' LIMIT 1");
  const [[annual]] = await pool.query("SELECT id, name FROM leave_types WHERE code = 'AL' LIMIT 1");
  const eid = who.a.eid;
  const year = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 4);
  const balance = async () => (await expectStatus(as('hr', 'GET', '/leave-balances'), 200)).find((b) => b.employeeId === eid);
  await pool.query('UPDATE leave_balances SET sickLeaveBase = 0, sickLeaveBaseYear = NULL WHERE employeeId = ?', [eid]);

  // 核准病假（3 小時＝0.375 天）→ 已用由紀錄即時合計；退回核准 → 自動還原，不需要任何累計動作
  const [insert] = await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, ?, ?, 0.375, 't', 'pending')", [eid, sick.id, `${year}-02-03`, `${year}-02-03`]);
  assert.equal(Number((await balance()).sickLeaveUsed), 0, '待審不算');
  await expectStatus(as('admin', 'PUT', `/leave-applications/${insert.insertId}/status`, { status: 'approved' }), 200);
  assert.equal(Number((await balance()).sickLeaveUsed), 0.375);
  await expectStatus(as('admin', 'PUT', `/leave-applications/${insert.insertId}/status`, { status: 'rejected' }), 200);
  assert.equal(Number((await balance()).sickLeaveUsed), 0);
  await expectStatus(as('admin', 'PUT', `/leave-applications/${insert.insertId}/status`, { status: 'approved' }), 200);
  await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, ?, ?, 2, 't', 'approved')", [eid, sick.id, `${Number(year) - 1}-12-30`, `${Number(year) - 1}-12-30`]);
  assert.equal(Number((await balance()).sickLeaveUsed), 0.375, '去年的不算');

  // 人工調整的是基準：希望的已用天數 － 紀錄合計；不能比紀錄合計少
  await expectStatus(as('hr', 'PUT', `/leave-balances/${eid}`, { sickLeave: 30, sickLeaveUsed: 0.1 }), 400);
  await expectStatus(as('hr', 'PUT', `/leave-balances/${eid}`, { sickLeave: 30, sickLeaveUsed: 5 }), 200);
  assert.equal(Number((await balance()).sickLeaveUsed), 5);
  assert.equal(Number((await pool.query('SELECT sickLeaveBase b FROM leave_balances WHERE employeeId = ?', [eid]))[0][0].b), 4.625);
  const limit = (await expectStatus(as('hr', 'GET', '/leave-limits'), 200)).find((r) => r.employeeId === eid && r.leaveTypeCode === 'SL');
  assert.equal(limit.usedDays, 5, '年度用量表同樣包含人工基準');
  // 基準只在設定的那一年有效
  await pool.query('UPDATE leave_balances SET sickLeaveBaseYear = ? WHERE employeeId = ?', [Number(year) - 1, eid]);
  assert.equal(Number((await balance()).sickLeaveUsed), 0.375);

  // 核對餘額只剩特休：沒扣到的特休會列出，病假不再出現
  await pool.query('DELETE FROM leave_periods WHERE employeeId = ?', [eid]);
  await pool.query("INSERT INTO leave_periods (employeeId, periodStart, periodEnd, grantedDays, carriedInDays, usedDays) VALUES (?, ?, ?, 10, 0, 0)", [eid, `${year}-01-01`, `${year}-12-31`]);
  await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status, source) VALUES (?, ?, ?, ?, 1, 't', 'approved', 'import'), (?, ?, ?, ?, 0.5, 't', 'approved', 'import')", [eid, annual.id, `${year}-03-02`, `${year}-03-02`, eid, annual.id, `${year}-04-06`, `${year}-04-06`]);
  await expectStatus(as('mgr', 'GET', '/leave-balances/reconcile'), 403);
  const rows = (await expectStatus(as('hr', 'GET', '/leave-balances/reconcile'), 200)).rows.filter((r) => r.employeeId === eid);
  assert.deepEqual(rows.map((r) => [r.type, r.current, r.computed]), [['annual', 0, 1.5]]);
  await expectStatus(as('mgr', 'POST', '/leave-balances/reconcile/apply', { items: [{ employeeId: eid, type: 'annual' }] }), 403);
  await expectStatus(as('hr', 'POST', '/leave-balances/reconcile/apply', { items: [] }), 400);
  const applied = await expectStatus(as('hr', 'POST', '/leave-balances/reconcile/apply', { items: [{ employeeId: eid, type: 'annual', computed: 999 }] }), 200);
  assert.equal(applied.count, 1);
  assert.equal(Number((await pool.query('SELECT usedDays u FROM leave_periods WHERE employeeId = ?', [eid]))[0][0].u), 1.5);
  assert.deepEqual((await expectStatus(as('hr', 'GET', '/leave-balances/reconcile'), 200)).rows.filter((r) => r.employeeId === eid), []);

  // 導入前已休：人工把已用調成 6（紀錄合計 1.5）→ 多出的 4.5 存成基準；核對餘額不會洗掉，之後新增的紀錄會累加在基準上
  const periodId = (await pool.query('SELECT id FROM leave_periods WHERE employeeId = ?', [eid]))[0][0].id;
  await expectStatus(as('hr', 'PUT', `/leave-periods/${periodId}`, { usedDays: 6 }), 200);
  assert.equal(Number((await pool.query('SELECT usedBaseDays b FROM leave_periods WHERE id = ?', [periodId]))[0][0].b), 4.5);
  assert.deepEqual((await expectStatus(as('hr', 'GET', '/leave-balances/reconcile'), 200)).rows.filter((r) => r.employeeId === eid), [], '調整後與基準＋紀錄一致，不算差異');
  await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status, source) SELECT ?, id, ?, ?, 1, 't', 'approved', 'import' FROM leave_types WHERE code = 'AL'", [eid, `${year}-09-01`, `${year}-09-01`]);
  const again = (await expectStatus(as('hr', 'GET', '/leave-balances/reconcile'), 200)).rows.filter((r) => r.employeeId === eid);
  assert.deepEqual(again.map((r) => [r.current, r.computed]), [[6, 7]], '新匯入沒扣到的 1 天，應是 基準 4.5＋紀錄 2.5');
  await expectStatus(as('hr', 'POST', '/leave-balances/reconcile/apply', { items: [{ employeeId: eid, type: 'annual' }] }), 200);
  assert.equal(Number((await pool.query('SELECT usedDays u FROM leave_periods WHERE id = ?', [periodId]))[0][0].u), 7, '導入前已休的 4.5 天還在');

  await pool.query('DELETE FROM leave_applications WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM leave_periods WHERE employeeId = ?', [eid]);
  await pool.query('UPDATE leave_balances SET sickLeaveBase = 0, sickLeaveBaseYear = NULL WHERE employeeId = ?', [eid]);
});

test('假別每年上限：事假已用由已核准請假即時合計，員工只看自己，可修改上限', async () => {
  const [[personal]] = await pool.query("SELECT id, annualLimitDays FROM leave_types WHERE code = 'PL' LIMIT 1");
  assert.equal(Number(personal.annualLimitDays), 14, '事假預設上限 14 日');
  const year = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 4);
  const ins = (eid, date, days, status) => pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, ?, ?, ?, 't', ?)", [eid, personal.id, date, date, days, status]);
  await ins(who.a.eid, `${year}-02-03`, 1, 'approved');
  await ins(who.a.eid, `${year}-03-04`, 0.375, 'approved');
  await ins(who.a.eid, `${year}-04-05`, 5, 'pending'); // 未核准不算
  await ins(who.a.eid, `${Number(year) - 1}-12-30`, 3, 'approved'); // 去年不算
  await ins(who.b.eid, `${year}-02-03`, 2, 'approved');

  const own = await expectStatus(as('a', 'GET', '/leave-limits'), 200);
  assert.ok(own.every((r) => r.employeeId === who.a.eid), '員工只看得到自己的');
  const pl = own.find((r) => r.leaveTypeCode === 'PL');
  assert.deepEqual([pl.limitDays, pl.usedDays], [14, 1.375]);
  const all = await expectStatus(as('hr', 'GET', '/leave-limits'), 200);
  assert.equal(all.find((r) => r.employeeId === who.b.eid && r.leaveTypeCode === 'PL').usedDays, 2);
  assert.equal((await expectStatus(as('hr', 'GET', `/leave-limits?year=${Number(year) - 1}`), 200)).find((r) => r.employeeId === who.a.eid && r.leaveTypeCode === 'PL').usedDays, 3);

  // 修改上限；留空代表不限（該假別就不再出現）
  await expectStatus(as('mgr', 'PUT', `/leave-types/${personal.id}/limit`, { annualLimitDays: 10 }), 403);
  await expectStatus(as('hr', 'PUT', `/leave-types/${personal.id}/limit`, { annualLimitDays: 0 }), 400);
  await expectStatus(as('hr', 'PUT', `/leave-types/${personal.id}/limit`, { annualLimitDays: 10 }), 200);
  assert.equal((await expectStatus(as('a', 'GET', '/leave-limits'), 200)).find((r) => r.leaveTypeCode === 'PL').limitDays, 10);
  await expectStatus(as('hr', 'PUT', `/leave-types/${personal.id}/limit`, { annualLimitDays: null }), 200);
  assert.ok(!(await expectStatus(as('a', 'GET', '/leave-limits'), 200)).some((r) => r.leaveTypeCode === 'PL'));
  await expectStatus(as('hr', 'PUT', '/leave-types/99999/limit', { annualLimitDays: 3 }), 404);

  await pool.query('UPDATE leave_types SET annualLimitDays = 14 WHERE id = ?', [personal.id]);
  await pool.query('DELETE FROM leave_applications WHERE employeeId IN (?, ?)', [who.a.eid, who.b.eid]);
});

test('試算明細：請假扣款依事假、病假、其他分組，Excel 也分欄', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  const eid = who.mgrB.eid;
  const type = async (code) => (await pool.query('SELECT id FROM leave_types WHERE code = ?', [code]))[0][0].id;
  const [pl, sl, ml, al] = [await type('PL'), await type('SL'), await type('MSL'), await type('AL')];
  for (const [id, ratio] of [[pl, 1], [sl, 0.5], [ml, 0.5], [al, 0]]) await pool.query('INSERT INTO leave_type_deductions (leaveTypeId, deductRatio) VALUES (?, ?) ON DUPLICATE KEY UPDATE deductRatio = VALUES(deductRatio)', [id, ratio]);
  await pool.query('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage) VALUES (?, ?, 30000, 30000, 30000, 30000)', [eid, '2025-03-01']);
  const start = (await expectStatus(as('hr', 'GET', `/payroll/records?month=${month}&employeeId=${eid}`), 200)).period.start;
  // 日薪 1,000：事假 0.5 天（扣 500）、病假 1 天半薪（扣 500）、生理假 1 天半薪（扣 500）、特休不扣
  const leave = (typeId, days) => expectStatus(as('hr', 'POST', '/payroll/records/leave', { month, employeeId: eid, leaveTypeId: typeId, startDate: start, endDate: start, days }), 200);
  await leave(pl, 0.5); await leave(sl, 1); await leave(ml, 1); await leave(al, 1);
  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [eid] }), 201);
  const snapshot = await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200);
  const item = snapshot.items.find((i) => i.employeeId === eid);
  const lines = JSON.parse(item.variableDetail).leave;
  assert.deepEqual(lines.map((l) => [l.leaveType, l.amount]).sort(), [['事假', 500], ['病假', 500], ['特休', 0], ['生理假', 500]].sort());
  assert.equal(Number(item.leaveDeduction), 1500);

  const res = await fetch(`http://127.0.0.1:3001/api/payroll/snapshots/${month}/export`, { headers: { Authorization: `Bearer ${who.hr.token}` } });
  const wb = XLSX.read(Buffer.from(await res.arrayBuffer()), { type: 'buffer' });
  const sheet = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
  const header = sheet[0];
  const row = sheet.find((r) => r[0] === eid);
  const at = (name) => row[header.indexOf(name)];
  assert.deepEqual([at('請假扣款'), at('事假扣款'), at('病假扣款'), at('其他請假扣款')], [1500, 500, 500, 500]);

  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  await pool.query('DELETE FROM leave_applications WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM leave_type_deductions WHERE leaveTypeId IN (?, ?, ?, ?)', [pl, sl, ml, al]);
  await pool.query("DELETE FROM employee_compensation WHERE employeeId = ? AND effectiveDate = '2025-03-01'", [eid]);
  await pool.query('UPDATE leave_periods SET usedDays = 0 WHERE employeeId = ?', [eid]);
  await pool.query('UPDATE leave_balances SET sickLeaveBase = 0, sickLeaveBaseYear = NULL WHERE employeeId = ?', [eid]);
});

test('考勤紀錄手動修改：修改、還原、重新匯入不覆蓋、新增與刪除、鎖定月份不能改', async () => {
  const sheet = (rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1'); return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }); };
  const importFile = async (rows, fields = {}) => {
    const form = new FormData();
    form.append('file', new Blob([sheet(rows)]), 'x.xlsx');
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const res = await fetch('http://127.0.0.1:3001/api/attendance/import', { method: 'POST', headers: { Authorization: `Bearer ${who.hr.token}` }, body: form });
    return { s: res.status, d: await res.json() };
  };
  const eid = who.a.eid;
  await pool.query("UPDATE employees SET attendanceAccount = 'EXT-A', attendanceSource = 'import', attendanceSourceSince = NULL WHERE employeeId = ?", [eid]);
  const header = ['部門', '人員帳號', '人員姓名', '出勤日期', '出勤時段', '打卡時間', '考勤地點名稱', '打卡地址', '打卡照片', '打卡說明', '異常', '備註'];
  const att = (date, punch, abnormal = '') => ['部', 'EXT-A', 'x', date, '09:00-18:00', punch, '', '', '', '', abnormal, 'APP打卡'];
  const imported = (inTime) => [header, att('2027-06-07', `簽到：${inTime}`, '遲到'), att('2027-06-07', '簽退：18:00')];
  const records = async () => (await expectStatus(as('hr', 'GET', '/attendance/records?year=2027&month=06'), 200)).filter((r) => r.employeeId === eid);
  await expectStatus(importFile(imported('09:34')), 200);
  let [rec] = await records();
  assert.deepEqual([String(rec.clockIn).slice(0, 5), !!rec.manualEdited, rec.canRestore], ['09:34', false, false]);

  // 修改：必填原因；管理員與人資才能改
  const edit = (k, body) => as(k, 'PUT', `/attendance/records/${rec.id}`, body);
  const ok = { status: 'normal', clockIn: '09:00', clockOut: '18:00', shiftStart: '09:00', shiftEnd: '18:00', note: '', reason: '補打卡更正' };
  await expectStatus(edit('mgr', ok), 403);
  await expectStatus(edit('hr', { ...ok, reason: '' }), 400);
  await expectStatus(edit('hr', { ...ok, status: 'oops' }), 400);
  await expectStatus(edit('hr', { ...ok, clockIn: '25:00' }), 400);
  await expectStatus(edit('hr', { ...ok, clockIn: '' }), 400);
  await expectStatus(edit('hr', ok), 200);
  [rec] = await records();
  assert.deepEqual([String(rec.clockIn).slice(0, 5), !!rec.manualEdited, rec.editReason, rec.canRestore], ['09:00', true, '補打卡更正', true]);
  assert.equal(rec.originalSnapshot, undefined, '原始值不回傳給畫面');

  // 重新匯入不覆蓋已手動修改的日期，預覽也會列出
  const preview = await importFile(imported('09:41'), { dryRun: '1' });
  assert.deepEqual([preview.d.imported, preview.d.skippedEdited], [0, 1]);
  assert.equal((await importFile(imported('09:41'))).d.skippedEdited, 1);
  assert.equal(String((await records())[0].clockIn).slice(0, 5), '09:00');

  // 再改一次後還原，仍回到最初匯入的值
  await expectStatus(edit('hr', { ...ok, clockIn: '08:50', reason: '再更正' }), 200);
  await expectStatus(as('hr', 'POST', `/attendance/records/${rec.id}/restore`), 200);
  [rec] = await records();
  assert.deepEqual([String(rec.clockIn).slice(0, 5), !!rec.manualEdited, rec.canRestore], ['09:34', false, false]);
  await expectStatus(as('hr', 'POST', `/attendance/records/${rec.id}/restore`), 400);
  await expectStatus(as('hr', 'DELETE', `/attendance/records/${rec.id}`), 400);

  // 新增整天缺漏的紀錄（手動新增）可以刪除；重複的日期不能再新增
  const add = (date) => as('hr', 'POST', '/attendance/records', { employeeId: eid, date, ...ok });
  await expectStatus(as('mgr', 'POST', '/attendance/records', { employeeId: eid, date: '2027-06-08', ...ok }), 403);
  const created = await expectStatus(add('2027-06-08'), 201);
  await expectStatus(add('2027-06-08'), 409);
  await expectStatus(as('hr', 'DELETE', `/attendance/records/${created.id}`), 200);

  // 鎖定的薪資月份（計薪區間或日曆月涵蓋這一天）不能改
  await pool.query("INSERT INTO payroll_snapshots (month, status, periodStart, periodEnd) VALUES ('2027-06', 'locked', '2027-05-26', '2027-06-25') ON DUPLICATE KEY UPDATE status = 'locked', periodStart = '2027-05-26', periodEnd = '2027-06-25'");
  const locked = await edit('hr', ok);
  assert.equal(locked.s, 409, JSON.stringify(locked.d));
  await expectStatus(add('2027-06-09'), 409);
  await pool.query("DELETE FROM payroll_snapshots WHERE month = '2027-06'");

  await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date >= '2027-06-01'", [eid]);
  await pool.query('DELETE FROM import_logs');
  await pool.query("UPDATE employees SET attendanceAccount = NULL, attendanceSource = 'system' WHERE employeeId = ?", [eid]);
});

test('時薪人員依打卡計算工時：固定班別、彈性、缺卡不算、扣休息、單日與整月覆寫、超過 8 小時提醒', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  const [shiftEmp, flexEmp] = [who.mgrB.eid, who.mgr.eid];
  const post = (eid, body) => expectStatus(as('hr', 'POST', `/employees/${eid}/compensation`, { effectiveDate: '2025-04-01', payType: 'hourly', hourlyRate: 600, ...body }), 201);
  await expectStatus(as('hr', 'POST', `/employees/${shiftEmp}/compensation`, { effectiveDate: '2025-04-01', payType: 'hourly', hourlyRate: 600, hourlyBreakMinutes: 999 }), 400);
  await post(shiftEmp, { hourlyMode: 'shift' }); // 固定班別：休息預設扣 60 分鐘
  await post(flexEmp, { hourlyMode: 'flex' });  // 彈性：預設不扣
  const comp = (await expectStatus(as('hr', 'GET', `/employees/${shiftEmp}/compensation`), 200)).find((c) => c.effectiveDate === '2025-04-01');
  assert.deepEqual([comp.hourlyMode, comp.hourlyBreakMinutes], ['shift', 60]);

  const day = (n) => `${month}-${String(n).padStart(2, '0')}`;
  const rec = (eid, date, extra) => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, ?, ?, ?, ?, ?)", [eid, date, extra.shift?.[0] ?? null, extra.shift?.[1] ?? null, extra.in ?? null, extra.out ?? null, extra.status ?? 'normal']);
  // 固定班別 09:00-18:00：08:30-18:20 只算 09:00-18:00＝540 分，扣休息 60＝480 分（8 小時）；缺下班卡＝0；09:30-17:30＝480 分扣休息＝420 分
  await rec(shiftEmp, day(2), { shift: ['09:00', '18:00'], in: '08:30', out: '18:20' });
  await rec(shiftEmp, day(3), { shift: ['09:00', '18:00'], in: '09:00', status: 'missing' });
  await rec(shiftEmp, day(4), { shift: ['09:00', '18:00'], in: '09:30', out: '17:30' });
  // 彈性：10:00-21:00＝660 分、不扣休息＝11 小時（超過 8 小時只提醒）
  await rec(flexEmp, day(2), { in: '10:00', out: '21:00' });

  const generate = async (ids) => {
    await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: ids }), 201);
    return Object.fromEntries((await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200)).items.map((i) => [i.employeeId, i]));
  };
  let items = await generate([shiftEmp, flexEmp]);
  assert.deepEqual([Number(items[shiftEmp].workHours), Number(items[shiftEmp].monthlySalary)], [15, 9000], '固定班別：8 + 0（缺卡）+ 7 ＝ 15 小時');
  assert.deepEqual([Number(items[flexEmp].workHours), Number(items[flexEmp].monthlySalary)], [11, 6600], '彈性：整段打卡 11 小時，不扣休息');
  assert.match(items[shiftEmp].warnings, /缺卡 1 天不計工時/);
  assert.match(items[flexEmp].warnings, /工時超過 8 小時/);
  const detail = JSON.parse(items[shiftEmp].variableDetail).hours;
  assert.deepEqual([detail.source, detail.mode, detail.breakMinutes], ['punch', 'shift', 60]);

  // 考勤紀錄頁：每天的工時與超過 8 小時標示；單日手動覆寫（5 小時）後月工時跟著變
  const [yy, mm] = month.split('-');
  const list = async () => (await expectStatus(as('hr', 'GET', `/attendance/records?year=${yy}&month=${mm}`), 200));
  const flexDay = (await list()).find((r) => r.employeeId === flexEmp && String(r.date).slice(0, 10) === day(2));
  assert.deepEqual([flexDay.workMinutes, flexDay.workOver], [660, true]);
  const shiftDay = (await list()).find((r) => r.employeeId === shiftEmp && String(r.date).slice(0, 10) === day(4));
  assert.deepEqual([shiftDay.workMinutes, shiftDay.workOver], [420, false]);
  await expectStatus(as('hr', 'PUT', `/attendance/records/${shiftDay.id}`, { status: 'normal', clockIn: '09:30', clockOut: '17:30', shiftStart: '09:00', shiftEnd: '18:00', workHours: 5, reason: '實際只做 5 小時' }), 200);
  await expectStatus(as('hr', 'PUT', `/attendance/records/${shiftDay.id}`, { status: 'normal', clockIn: '09:30', clockOut: '17:30', workHours: 30, reason: 'x' }), 400);
  items = await generate([shiftEmp, flexEmp]);
  assert.equal(Number(items[shiftEmp].workHours), 13, '8 + 5');

  // 整月工時人工填寫優先於自動計算；清除後回到自動
  const input = (hours) => expectStatus(as('hr', 'PUT', '/payroll/work-hours', { month, employeeId: shiftEmp, hours }), 200);
  const hourlyInfo = async () => (await expectStatus(as('hr', 'GET', `/payroll/adjustments?month=${month}`), 200)).hourly.find((h) => h.employeeId === shiftEmp);
  assert.deepEqual([(await hourlyInfo()).autoHours, (await hourlyInfo()).mode], [13, 'shift']);
  await input(20);
  assert.equal(Number((await generate([shiftEmp]))[shiftEmp].workHours), 20);
  await input(null);
  assert.equal(Number((await generate([shiftEmp]))[shiftEmp].workHours), 13);

  // 沒有打卡也沒填工時：月薪 0 並提示
  await pool.query('DELETE FROM attendance_records WHERE employeeId = ?', [flexEmp]);
  assert.match((await generate([flexEmp]))[flexEmp].warnings, /沒有打卡紀錄也沒有填寫工時/);

  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  await pool.query('DELETE FROM attendance_records WHERE employeeId IN (?, ?)', [shiftEmp, flexEmp]);
  await pool.query('DELETE FROM payroll_work_hours WHERE employeeId IN (?, ?)', [shiftEmp, flexEmp]);
  await pool.query("DELETE FROM employee_compensation WHERE effectiveDate = '2025-04-01' AND employeeId IN (?, ?)", [shiftEmp, flexEmp]);
});

test('遲到早退寬限：預設寬限、只算超過的部分、依考勤地點名稱的例外規則、匯入存打卡地點', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const [yy, mm] = month.split('-');
  const eid = who.mgrB.eid;
  const rule = (body) => as('hr', 'POST', '/attendance/grace-rules', body);

  // 規則維護：驗證與權限
  await expectStatus(as('mgr', 'POST', '/attendance/grace-rules', { keyword: '甲公司', graceMinutes: 30 }), 403);
  await expectStatus(rule({ keyword: '', graceMinutes: 30 }), 400);
  await expectStatus(rule({ keyword: 'x', graceMinutes: -1 }), 400);
  await expectStatus(rule({ keyword: 'x', graceMinutes: 30, priority: 'a' }), 400);
  const partner = (await expectStatus(rule({ keyword: '甲公司', graceMinutes: 30, priority: 10 }), 201)).id;
  const client = (await expectStatus(rule({ keyword: '客戶', exempt: true, priority: 20 }), 201)).id;
  assert.deepEqual((await expectStatus(as('hr', 'GET', '/attendance/grace-rules'), 200)).map((r) => [r.keyword, r.graceMinutes, r.exempt]), [['甲公司', 30, true === false], ['客戶', 0, true]]);

  const original = (await expectStatus(as('hr', 'GET', '/payroll/rules'), 200)).settings;
  const save = (patch) => expectStatus(as('hr', 'PUT', '/payroll/settings', { ...original, ...patch }), 200);
  await save({ lateEnabled: true, lateGraceMinutes: 0 });

  const d = (n) => `${month}-${String(n).padStart(2, '0')}`;
  const rec = (date, inTime, inPlace, out, outPlace) => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status, clockInLocation, clockOutLocation) VALUES (?, ?, '09:00', '18:00', ?, ?, 'normal', ?, ?)", [eid, date, inTime, out, inPlace, outPlace]);
  await rec(d(2), '09:15', '總公司辦公室', '18:00', '總公司辦公室');       // 預設寬限 0：遲到 15 分
  await rec(d(3), '09:15', '甲公司股份有限公司', '18:00', '總公司辦公室');   // 規則「甲公司」寬限 30：不算
  await rec(d(4), '09:45', '甲公司股份有限公司', '18:00', '總公司辦公室');   // 超過寬限 30 的部分：15 分
  await rec(d(5), '09:20', '客戶現場', '18:00', '總公司辦公室');          // 規則「客戶」不算遲到
  await rec(d(6), '09:00', '總公司辦公室', '17:40', '總公司辦公室');        // 早退 20 分
  await rec(d(7), '09:00', '總公司辦公室', '17:40', '甲公司股份有限公司');     // 下班地點符合「甲公司」，寬限 30：不算早退

  const rows = (await expectStatus(as('hr', 'GET', `/attendance/records?year=${yy}&month=${mm}`), 200)).filter((r) => r.employeeId === eid);
  const at = (n) => rows.find((r) => String(r.date).slice(0, 10) === d(n));
  assert.deepEqual([2, 3, 4, 5].map((n) => at(n).lateMinutes), [15, 0, 15, 0]);
  assert.deepEqual([6, 7].map((n) => at(n).earlyMinutes), [20, 0]);
  assert.deepEqual([at(3).lateRule, at(2).lateRule], ['甲公司', null]);
  assert.equal(at(4).isLate, true);
  assert.equal(at(3).isLate, false);

  // 報表統計與薪資遲到都用同一套：遲到 15 + 15 ＝ 30 分＝0.5 小時
  const summary = (await expectStatus(as('hr', 'GET', `/attendance/summary?year=${yy}&month=${mm}`), 200)).find((s) => s.employeeId === eid);
  assert.deepEqual([Number(summary.lateCount), Number(summary.earlyLeaveCount)], [2, 1]);
  assert.equal((await expectStatus(as('hr', 'GET', `/payroll/adjustments?month=${month}`), 200)).lateAuto[eid], 0.5);

  // 預設寬限 20 分：沒有規則的那天 15 分就不算；規則 30 分的仍用規則；停用規則後回到預設
  await save({ lateEnabled: true, lateGraceMinutes: 20 });
  const again = (await expectStatus(as('hr', 'GET', `/attendance/records?year=${yy}&month=${mm}`), 200)).filter((r) => r.employeeId === eid);
  assert.deepEqual([2, 3, 4].map((n) => again.find((r) => String(r.date).slice(0, 10) === d(n)).lateMinutes), [0, 0, 15]);
  await expectStatus(as('hr', 'PUT', `/attendance/grace-rules/${partner}`, { keyword: '甲公司', graceMinutes: 30, priority: 10, active: false }), 200);
  const off = (await expectStatus(as('hr', 'GET', `/attendance/records?year=${yy}&month=${mm}`), 200)).filter((r) => r.employeeId === eid);
  assert.equal(off.find((r) => String(r.date).slice(0, 10) === d(4)).lateMinutes, 25, '停用規則後用預設寬限 20 分：晚 45 分算 25 分');

  // 外出打卡：只認辦公室，其餘地點視為外出（預設不算遲到早退）；地點空白視為辦公室；關鍵字例外規則優先
  const offsite = (body) => as('hr', 'PUT', '/attendance/grace-settings', body);
  await expectStatus(as('mgr', 'GET', '/attendance/grace-settings'), 403);
  await expectStatus(offsite({ officeKeywords: ['x'], exempt: false, graceMinutes: -1 }), 400);
  await expectStatus(offsite({ officeKeywords: Array.from({ length: 21 }, (_, i) => `k${i}`), exempt: true }), 400);
  await rec(d(8), '09:50', '某某公司大樓', '18:00', '某某公司大樓');
  await rec(d(9), '09:30', null, '18:00', null);
  await rec(d(10), '09:45', '某某公司大樓', '18:00', '總公司辦公室');
  const lateOf = async (n) => (await expectStatus(as('hr', 'GET', `/attendance/records?year=${yy}&month=${mm}`), 200)).filter((r) => r.employeeId === eid).find((r) => String(r.date).slice(0, 10) === d(n));
  assert.equal((await lateOf(8)).lateMinutes, 30, '沒設辦公室關鍵字＝不啟用，照預設寬限 20 分：晚 50 分算 30 分');
  await expectStatus(offsite({ officeKeywords: '總公司辦公室', exempt: true }), 200);
  assert.deepEqual((await expectStatus(as('hr', 'GET', '/attendance/grace-settings'), 200)), { officeKeywords: ['總公司辦公室'], exempt: true, graceMinutes: 0 });
  assert.deepEqual([(await lateOf(8)).lateMinutes, (await lateOf(8)).lateRule], [0, '__offsite__'], '非辦公室地點＝外出，不算遲到');
  assert.equal((await lateOf(9)).lateMinutes, 10, '地點空白視為辦公室，用預設寬限 20 分：晚 30 分算 10 分');
  assert.equal((await lateOf(2)).lateMinutes, 0, '辦公室地點照預設寬限 20 分');
  assert.equal((await lateOf(5)).lateRule, '客戶', '關鍵字例外規則優先於外出判斷');
  await expectStatus(offsite({ officeKeywords: ['總公司辦公室'], exempt: false, graceMinutes: 5 }), 200);
  assert.equal((await lateOf(10)).lateMinutes, 40, '外出寬限 5 分：晚 45 分算 40 分');
  assert.equal((await lateOf(10)).earlyMinutes, 0);
  await pool.query('DELETE FROM late_grace_settings');

  // 匯入考勤明細時把「考勤地點名稱」存起來
  const sheet = (rows2) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows2), 'Sheet1'); return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }); };
  await pool.query("UPDATE employees SET attendanceAccount = 'EXT-A', attendanceSource = 'import', attendanceSourceSince = NULL WHERE employeeId = ?", [who.a.eid]);
  const header = ['部門', '人員帳號', '人員姓名', '出勤日期', '出勤時段', '打卡時間', '考勤地點名稱', '打卡地址', '打卡照片', '打卡說明', '異常', '備註'];
  const line = (punch, place) => ['部', 'EXT-A', 'x', '2027-07-05', '09:00-18:00', punch, place, '', '', '', '', ''];
  const form = new FormData();
  form.append('file', new Blob([sheet([header, line('簽到：09:10', '甲公司股份有限公司'), line('簽退：18:00', '總公司辦公室')])]), 'x.xlsx');
  const res = await fetch('http://127.0.0.1:3001/api/attendance/import', { method: 'POST', headers: { Authorization: `Bearer ${who.hr.token}` }, body: form });
  assert.equal(res.status, 200);
  const stored = (await pool.query("SELECT clockInLocation a, clockOutLocation b FROM attendance_records WHERE employeeId = ? AND date = '2027-07-05'", [who.a.eid]))[0][0];
  assert.deepEqual([stored.a, stored.b], ['甲公司股份有限公司', '總公司辦公室']);

  // 刪除規則
  await expectStatus(as('hr', 'DELETE', `/attendance/grace-rules/${partner}`), 200);
  await expectStatus(as('hr', 'DELETE', `/attendance/grace-rules/${client}`), 200);
  await expectStatus(as('hr', 'DELETE', `/attendance/grace-rules/${client}`), 404);
  await save({ lateEnabled: original.lateEnabled, lateGraceMinutes: original.lateGraceMinutes });
  await pool.query('DELETE FROM attendance_records WHERE employeeId IN (?, ?)', [eid, who.a.eid]);
  await pool.query('DELETE FROM import_logs');
  await pool.query("UPDATE employees SET attendanceAccount = NULL, attendanceSource = 'system' WHERE employeeId = ?", [who.a.eid]);
});

test('年資福利階梯金額：規則驗證、檢查後產生帶參考金額的紀錄', async () => {
  const eid = who.a.eid;
  const [[today]] = await pool.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS d");
  const [y, m, d] = today.d.split('-').map(Number);
  // 到職日設在剛好滿 3 年的前 10 天，且已滿 1、2 年：階梯 1/2/3 年，提前提醒 30 天
  const join = new Date(Date.UTC(y - 3, m - 1, d + 10)).toISOString().slice(0, 10);
  await pool.query('UPDATE employees SET joinDate = ? WHERE employeeId = ?', [join, eid]);
  const body = { name: '旅遊補助', type: 'travel_subsidy', remindDaysBefore: 30, tiers: [{ years: 3, amount: 10000 }, { years: 1, amount: 3600 }, { years: 2, amount: 6000 }], tierRepeatEveryYears: 1 };
  await expectStatus(as('mgr', 'POST', '/seniority-benefits/rules', body), 403);
  await expectStatus(as('hr', 'POST', '/seniority-benefits/rules', { ...body, tiers: [{ years: 1, amount: 1 }, { years: 1, amount: 2 }] }), 400);
  await expectStatus(as('hr', 'POST', '/seniority-benefits/rules', { ...body, tiers: [{ years: -1, amount: 1 }] }), 400);
  await expectStatus(as('hr', 'POST', '/seniority-benefits/rules', { ...body, tierRepeatEveryYears: 0 }), 400);
  const rule = (await expectStatus(as('hr', 'POST', '/seniority-benefits/rules', body), 201)).id;

  const listed = (await expectStatus(as('hr', 'GET', '/seniority-benefits/rules'), 200)).find((r) => r.id === rule);
  assert.deepEqual(listed.tiers.map((t) => [t.years, t.amount]), [[1, 3600], [2, 6000], [3, 10000]], '依年資排序');
  assert.equal(listed.startYears, 1);

  // 執行檢查：滿 3 年那一次（10 天後）在提醒範圍內，帶出 10,000；過去的 1、2 年超過補提醒天數不會產生
  await expectStatus(as('hr', 'POST', '/seniority-benefits/check'), 200);
  const records = (await expectStatus(as('hr', 'GET', '/seniority-benefits/records'), 200)).filter((r) => r.ruleId === rule && r.employeeId === eid);
  assert.deepEqual(records.map((r) => [Number(r.ruleAmount)]), [[10000]]);
  // 改規則金額不會改到已產生的紀錄
  await expectStatus(as('hr', 'PUT', `/seniority-benefits/rules/${rule}`, { ...body, tiers: [{ years: 3, amount: 99999 }] }), 200);
  assert.equal(Number((await expectStatus(as('hr', 'GET', '/seniority-benefits/records'), 200)).find((r) => r.ruleId === rule).ruleAmount), 10000);

  await pool.query('DELETE FROM seniority_benefit_records WHERE ruleId = ?', [rule]);
  await pool.query('DELETE FROM seniority_benefit_rules WHERE id = ?', [rule]);
  await pool.query("UPDATE employees SET joinDate = '2024-01-01' WHERE employeeId = ?", [eid]);
});

test('年資福利分期：產生每一期的紀錄、驗證分期、更新尚未發放的金額', async () => {
  const eid = who.a.eid;
  const [[today]] = await pool.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS d");
  const [y, m, d] = today.d.split('-').map(Number);
  // 滿 1 年的資格日在 5 天後，第二期是 3 個月後（提前提醒 120 天，兩期都在提醒範圍內）
  const join = new Date(Date.UTC(y - 1, m - 1, d + 5)).toISOString().slice(0, 10);
  await pool.query('UPDATE employees SET joinDate = ? WHERE employeeId = ?', [join, eid]);
  const tier = (extra = {}) => ({ years: 1, amount: 12000, note: '主管致詞、留任對談', splits: [{ percent: 70, afterMonths: 0 }, { percent: 30, afterMonths: 3 }], ...extra });
  const body = (t) => ({ name: '留任獎金', type: 'retention_bonus', remindDaysBefore: 120, tiers: [t] });
  await expectStatus(as('hr', 'POST', '/seniority-benefits/rules', body(tier({ splits: [{ percent: 60, afterMonths: 0 }, { percent: 30, afterMonths: 3 }] }))), 400);
  await expectStatus(as('hr', 'POST', '/seniority-benefits/rules', body(tier({ splits: [{ percent: 70, afterMonths: 1 }, { percent: 30, afterMonths: 3 }] }))), 400);
  await expectStatus(as('hr', 'POST', '/seniority-benefits/rules', body(tier({ splits: [{ percent: 70, afterMonths: 0 }, { percent: 30, afterMonths: 0 }] }))), 400);
  const rule = (await expectStatus(as('hr', 'POST', '/seniority-benefits/rules', body(tier())), 201)).id;
  const stored = (await expectStatus(as('hr', 'GET', '/seniority-benefits/rules'), 200)).find((r) => r.id === rule).tiers[0];
  assert.deepEqual([stored.note, stored.splits.length], ['主管致詞、留任對談', 2]);

  await expectStatus(as('hr', 'POST', '/seniority-benefits/check'), 200);
  const records = async () => (await expectStatus(as('hr', 'GET', '/seniority-benefits/records'), 200)).filter((r) => r.ruleId === rule && r.employeeId === eid).sort((a, b) => a.installmentNo - b.installmentNo);
  let rows = await records();
  assert.deepEqual(rows.map((r) => [r.installmentNo, r.installmentTotal, Number(r.ruleAmount), r.tierNote, r.tierYears]), [[1, 2, 8400, '主管致詞、留任對談', 1], [2, 2, 3600, '主管致詞、留任對談', 1]]);
  assert.ok(String(rows[1].eligibleDate).slice(0, 10) > String(rows[0].eligibleDate).slice(0, 10), '第二期在第一期之後');

  // 規則金額微調 → 更新尚未發放的紀錄；已發放的不動
  await expectStatus(as('hr', 'PUT', `/seniority-benefits/records/${rows[0].id}`, { status: 'paid', paidAt: today.d, paidAmount: 8400 }), 200);
  await expectStatus(as('hr', 'PUT', `/seniority-benefits/rules/${rule}`, body(tier({ amount: 15000 }))), 200);
  await expectStatus(as('mgr', 'POST', `/seniority-benefits/rules/${rule}/refresh-records`), 403);
  assert.equal((await expectStatus(as('hr', 'POST', `/seniority-benefits/rules/${rule}/refresh-records`), 200)).updated, 1);
  rows = await records();
  assert.deepEqual(rows.map((r) => [r.status, Number(r.ruleAmount)]), [['paid', 8400], ['notified', 4500]], '已發放那期不變，未發放的第二期變成 15,000 × 30%');

  await pool.query('DELETE FROM seniority_benefit_records WHERE ruleId = ?', [rule]);
  await pool.query('DELETE FROM seniority_benefit_rules WHERE id = ?', [rule]);
  await pool.query("UPDATE employees SET joinDate = '2024-01-01' WHERE employeeId = ?", [eid]);
});

test('節日福利：年資階梯分階明細、固定月日提醒（績效獎金）、待發放福利清單', async () => {
  const [[today]] = await pool.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS d, MONTH(CURDATE()) AS m, DAY(CURDATE()) AS day, YEAR(CURDATE()) AS y");
  await expectStatus(as('mgr', 'POST', '/holiday-benefits/rules', { name: 'x', dateSource: 'fixed', fixedMonth: 8 }), 403);
  const bad = (body) => expectStatus(as('hr', 'POST', '/holiday-benefits/rules', { name: 'x', dateSource: 'manual', ...body }), 400);
  await bad({ tiers: [{ minMonths: 3, amount: 1 }, { minMonths: 3, amount: 2 }] });
  await bad({ tiers: [{ minMonths: -1, amount: 1 }] });
  await expectStatus(as('hr', 'POST', '/holiday-benefits/rules', { name: 'x', dateSource: 'fixed', fixedMonth: 13, fixedDay: 1 }), 400);

  // 年資階梯：節日設在今天（手動日期規則），讓員工分別落在不同階
  const tiers = [{ minMonths: 3, amount: 1000 }, { minMonths: 12, amount: 2000 }, { minMonths: 36, amount: 3000 }];
  const dragon = (await expectStatus(as('hr', 'POST', '/holiday-benefits/rules', { name: '端午禮金', dateSource: 'manual', remindDaysBefore: 0, tiers }), 201)).id;
  const join = (years, months = 0) => new Date(Date.UTC(today.y - years, today.m - 1 - months, today.day)).toISOString().slice(0, 10);
  await pool.query("UPDATE employees SET joinDate = ? WHERE employeeId = ?", [join(5), who.a.eid]);        // 滿 3 年
  await pool.query("UPDATE employees SET joinDate = ? WHERE employeeId = ?", [join(0, 1), who.b.eid]);     // 未滿 3 個月
  const record = (await expectStatus(as('hr', 'POST', '/holiday-benefits/records', { ruleId: dragon, eventDate: today.d }), 201));
  // 固定月日提醒（績效獎金，只提醒、無金額）：今天這個月的 1 號，提前 0 天；用 31 天內補提醒的視窗就位
  const perf = (await expectStatus(as('hr', 'POST', '/holiday-benefits/rules', { name: '第一季績效獎金', dateSource: 'fixed', fixedMonth: today.m, fixedDay: today.day, remindDaysBefore: 0, notes: '依績效評比分配獎金池' }), 201)).id;
  assert.deepEqual((await expectStatus(as('hr', 'GET', '/holiday-benefits/rules'), 200)).find((r) => r.id === dragon).tiers, tiers);

  await expectStatus(as('hr', 'POST', '/holiday-benefits/check'), 200);
  const records = (await expectStatus(as('hr', 'GET', '/holiday-benefits/records'), 200));
  const dragonRecord = records.find((r) => r.id === record.id);
  assert.equal(dragonRecord.status, 'notified');
  const rowOf = (id) => dragonRecord.breakdown.employees.find((e) => e.employeeId === id);
  assert.equal(rowOf(who.a.eid).amount, 3000, '滿 3 年');
  assert.equal(rowOf(who.b.eid), undefined, '未滿 3 個月不發');
  assert.equal(dragonRecord.breakdown.notEligible >= 1, true);
  assert.equal(Number(dragonRecord.estimatedTotal), dragonRecord.breakdown.employees.reduce((s, e) => s + e.amount, 0));
  const perfRecord = records.find((r) => r.ruleId === perf);
  assert.deepEqual([perfRecord.status, String(perfRecord.eventDate).slice(0, 10), perfRecord.estimatedTotal], ['notified', today.d, null], '績效獎金只提醒，沒有金額');

  // 每月試算頁的「待發放福利」：到期日在該月底之前、尚未發放的
  const due = await expectStatus(as('hr', 'GET', `/benefits/due?month=${today.d.slice(0, 7)}`), 200);
  assert.ok(due.holiday.some((r) => r.name === '第一季績效獎金') && due.holiday.some((r) => r.name === '端午禮金'));
  await expectStatus(as('mgr', 'GET', '/benefits/due'), 403);
  await expectStatus(as('hr', 'PUT', `/holiday-benefits/records/${perfRecord.id}`, { status: 'paid', paidAt: today.d, paidAmount: 0 }), 200);
  assert.ok(!(await expectStatus(as('hr', 'GET', `/benefits/due?month=${today.d.slice(0, 7)}`), 200)).holiday.some((r) => r.name === '第一季績效獎金'), '標記已發放後不再列為待發放');

  await pool.query('DELETE FROM holiday_benefit_records WHERE ruleId IN (?, ?)', [dragon, perf]);
  await pool.query('DELETE FROM holiday_benefit_rules WHERE id IN (?, ?)', [dragon, perf]);
  await pool.query("UPDATE employees SET joinDate = '2024-01-01' WHERE employeeId IN (?, ?)", [who.a.eid, who.b.eid]);
});

test('薪資覆核流程：指定覆核人員、送審凍結、核准即鎖定、退回、取消送審、製表與覆核不同人', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  const eid = who.mgrB.eid;
  await pool.query('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage) VALUES (?, ?, 30000, 30000, 30000, 30000)', [eid, '2025-05-01']);
  const generate = () => expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [eid] }), 201);
  const detail = (k) => expectStatus(as(k, 'GET', `/payroll/snapshots/${month}`), 200);
  const setReviewers = (ids, k = 'admin') => as(k, 'PUT', '/payroll/review-settings', { reviewerEmployeeIds: ids, signLabels: ['製表人', '覆核', '財務部'], companyName: '測試公司' });

  // 設定：只有管理員能改；覆核人員必須是在職、有管理員或人資帳號的員工
  await expectStatus(setReviewers([who.boss.eid], 'hr'), 403);
  await expectStatus(setReviewers([who.a.eid]), 400);
  await expectStatus(setReviewers(['NOPE']), 400);
  await expectStatus(as('admin', 'PUT', '/payroll/review-settings', { reviewerEmployeeIds: [], signLabels: Array(9).fill('x') }), 400);

  // 沒有指定覆核人員：維持原本的直接鎖定
  await expectStatus(setReviewers([]), 200);
  await generate();
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/submit`), 409);
  assert.equal((await detail('hr')).review.directLock, true);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/lock`), 200);
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/unlock`), 200);

  // 指定覆核人員（boss 與 hr）：不能跳過覆核直接鎖定
  await expectStatus(setReviewers([who.boss.eid, who.hr.eid]), 200);
  const settings = await expectStatus(as('hr', 'GET', '/payroll/review-settings'), 200);
  assert.deepEqual([settings.reviewers.map((r) => r.employeeId).sort(), settings.signLabels, settings.companyName], [[who.boss.eid, who.hr.eid].sort(), ['製表人', '覆核', '財務部'], '測試公司']);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/lock`), 409);
  let d = await detail('hr');
  assert.deepEqual([d.review.canSubmit, d.review.directLock], [true, false]);

  // 送審（hr 製表）→ 待覆核，整份凍結
  await expectStatus(as('mgr', 'POST', `/payroll/snapshots/${month}/submit`), 403);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/submit`), 200);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/submit`), 409);
  d = await detail('hr');
  assert.deepEqual([d.status, d.submittedBy, d.review.canReview, d.review.canWithdraw], ['pending_review', who.hr.email, false, true]);
  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [eid] }), 409);
  await expectStatus(as('hr', 'PUT', '/payroll/adjustment-cells', { month, cells: [{ employeeId: eid, kind: 'add', name: 'x', amount: 1 }] }), 409);
  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 409);
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/lock`), 409);

  // 覆核：製表人不能覆核自己的、非指定人員不能覆核
  assert.equal((await detail('boss')).review.canReview, true);
  assert.equal((await detail('admin')).review.canReview, false, '管理員不在覆核名單');
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/approve`), 403);
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/approve`), 403);

  // 退回：必須寫原因，回到草稿並保留原因
  await expectStatus(as('boss', 'POST', `/payroll/snapshots/${month}/return`, {}), 400);
  await expectStatus(as('boss', 'POST', `/payroll/snapshots/${month}/return`, { note: '請補上獎金' }), 200);
  d = await detail('hr');
  assert.deepEqual([d.status, d.returnNote, d.returnedBy, d.submittedBy], ['draft', '請補上獎金', who.boss.email, null]);

  // 例外：被指定為覆核人員的管理員，可以覆核自己送審的（人資不行，上面已驗證）
  await expectStatus(setReviewers([who.boss.eid, who.hr.eid, who.admin.eid]), 200);
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/submit`), 200);
  assert.equal((await detail('admin')).review.canReview, true, '管理員送審後自己也能覆核');
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/return`, { note: '自己退回重做' }), 200);
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/submit`), 200);
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/approve`, { note: '最高管理者自行覆核' }), 200);
  assert.equal((await detail('admin')).status, 'locked');
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/unlock`), 200);
  await expectStatus(setReviewers([who.boss.eid, who.hr.eid]), 200);

  // 取消送審：製表人自己或管理員
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/submit`), 200);
  await expectStatus(as('boss', 'POST', `/payroll/snapshots/${month}/withdraw`), 403);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/withdraw`), 200);
  assert.equal((await detail('hr')).status, 'draft');

  // 核准：另一位指定人員核准即鎖定；之後仍凍結，只有管理員能解除
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/submit`), 200);
  await expectStatus(as('boss', 'POST', `/payroll/snapshots/${month}/approve`, { note: '核對無誤' }), 200);
  d = await detail('hr');
  assert.deepEqual([d.status, d.lockedBy, d.reviewedBy, d.reviewNote], ['locked', who.boss.email, who.boss.email, '核對無誤']);
  assert.equal(d.names.reviewedBy, '測試boss', '回傳覆核人的姓名供列印簽核欄使用');
  await expectStatus(as('boss', 'POST', `/payroll/snapshots/${month}/approve`), 409);
  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [eid] }), 409);

  // 解除鎖定回到草稿，並清掉覆核紀錄
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/unlock`), 200);
  d = await detail('hr');
  assert.deepEqual([d.status, d.reviewedBy, d.submittedBy], ['draft', null, null]);

  await expectStatus(setReviewers([]), 200);
  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  await pool.query('DELETE FROM payroll_review_settings');
  await pool.query("DELETE FROM employee_compensation WHERE employeeId = ? AND effectiveDate = '2025-05-01'", [eid]);
});

test('調整其他假別已用天數：以基準補上系統外已休的天數，不能少於紀錄合計，權限與不適用的假別會擋', async () => {
  const [[pl]] = await pool.query("SELECT id FROM leave_types WHERE code = 'PL'");
  const [[sl]] = await pool.query("SELECT id FROM leave_types WHERE code = 'SL'");
  const year = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 4);
  const eid = who.a.eid;
  await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, ?, ?, 1, 't', 'approved')", [eid, pl.id, `${year}-02-03`, `${year}-02-03`]);
  const used = async () => (await expectStatus(as('hr', 'GET', '/leave-limits'), 200)).find((r) => r.employeeId === eid && r.leaveTypeCode === 'PL').usedDays;
  assert.equal(await used(), 1);

  await expectStatus(as('a', 'PUT', `/leave-used/${eid}`, { leaveTypeId: pl.id, usedDays: 5 }), 403);
  await expectStatus(as('hr', 'PUT', `/leave-used/${eid}`, { leaveTypeId: pl.id, usedDays: 0.5 }), 400);
  await expectStatus(as('hr', 'PUT', `/leave-used/${eid}`, { leaveTypeId: pl.id, usedDays: -1 }), 400);
  await expectStatus(as('hr', 'PUT', `/leave-used/${eid}`, { leaveTypeId: sl.id, usedDays: 5 }), 400);
  await expectStatus(as('hr', 'PUT', `/leave-used/${eid}`, { leaveTypeId: 999999, usedDays: 5 }), 404);

  // 小時：3 小時 ＝ 0.375 天；總共已休 5.375（紀錄 1 ＋ 系統外 4.375）
  await expectStatus(as('hr', 'PUT', `/leave-used/${eid}`, { leaveTypeId: pl.id, usedDays: 5.375 }), 200);
  assert.equal(await used(), 5.375);
  // 之後新增紀錄會累加在基準上；再次調整以總數為準
  await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, ?, ?, 2, 't', 'approved')", [eid, pl.id, `${year}-03-03`, `${year}-03-04`]);
  assert.equal(await used(), 7.375);
  await expectStatus(as('hr', 'PUT', `/leave-used/${eid}`, { leaveTypeId: pl.id, usedDays: 6 }), 200);
  assert.equal(await used(), 6);
  const logs = await pool.query("SELECT beforeValue b, afterValue a FROM leave_adjustment_logs WHERE employeeId = ? AND action = 'leave_used' ORDER BY id", [eid]);
  assert.deepEqual(logs[0].map((r) => [r.b, r.a]), [['1.000', '5.375'], ['7.375', '6.000']].map(([b, a]) => [String(Number(b)), String(Number(a))]));

  await pool.query('DELETE FROM leave_applications WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM leave_used_base WHERE employeeId = ?', [eid]);
});

test('補休手動核給：只有人資／管理員、需期限與原因，可被請假補休扣抵，未使用可刪除，已使用與加班換來的不能刪', async () => {
  const eid = who.a.eid;
  const future = new Date(Date.now() + 90 * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
  const body = { employeeId: eid, hours: 6.5, deadline: future, note: '導入前累積' };
  await expectStatus(as('a', 'POST', '/comp-time-grants', body), 403);
  await expectStatus(as('mgr', 'POST', '/comp-time-grants', body), 403);
  await expectStatus(as('hr', 'POST', '/comp-time-grants', { ...body, hours: 0 }), 400);
  await expectStatus(as('hr', 'POST', '/comp-time-grants', { ...body, deadline: '' }), 400);
  await expectStatus(as('hr', 'POST', '/comp-time-grants', { ...body, note: ' ' }), 400);
  await expectStatus(as('hr', 'POST', '/comp-time-grants', { ...body, employeeId: 'NOPE' }), 404);

  const created = await expectStatus(as('hr', 'POST', '/comp-time-grants', body), 201);
  const list = await expectStatus(as('hr', 'GET', `/comp-time-grants?employeeId=${eid}`), 200);
  const grant = list.find((g) => g.id === created.id);
  assert.deepEqual([grant.overtimeApplicationId, Number(grant.hours), grant.note], [null, 6.5, '導入前累積']);
  const balance = (await expectStatus(as('hr', 'GET', '/leave-balances'), 200)).find((b) => b.employeeId === eid);
  assert.equal(Number(balance.compensatoryLeave), 6.5, '手動核給的補休進入餘額');
  const logs = (await pool.query("SELECT detail FROM leave_adjustment_logs WHERE employeeId = ? AND action = 'comp_grant'", [eid]))[0];
  assert.equal(logs.length, 1);

  // 被使用過就不能刪
  await pool.query('UPDATE comp_time_grants SET usedHours = 1 WHERE id = ?', [created.id]);
  await expectStatus(as('hr', 'DELETE', `/comp-time-grants/${created.id}`), 400);
  await pool.query('UPDATE comp_time_grants SET usedHours = 0 WHERE id = ?', [created.id]);
  await expectStatus(as('a', 'DELETE', `/comp-time-grants/${created.id}`), 403);
  await expectStatus(as('hr', 'DELETE', `/comp-time-grants/${created.id}`), 200);
  await expectStatus(as('hr', 'DELETE', `/comp-time-grants/${created.id}`), 404);
  await pool.query("DELETE FROM leave_adjustment_logs WHERE employeeId = ? AND action = 'comp_grant'", [eid]);
});

test('請假分布只統計已核准的請假，待審與駁回不算', async () => {
  const [[pl]] = await pool.query("SELECT id, name FROM leave_types WHERE code = 'PL'");
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
  const eid = who.a.eid;
  const ins = (days, status) => pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, ?, ?, ?, 't', ?)", [eid, pl.id, today, today, days, status]);
  const total = async () => Number((await expectStatus(as('hr', 'GET', '/dashboard/leaves'), 200)).find((r) => r.name === pl.name)?.value ?? 0);
  const detail = async () => (await expectStatus(as('hr', 'GET', `/dashboard/leaves/detail?name=${encodeURIComponent(pl.name)}`), 200)).filter((r) => r.employeeId === eid);
  const before = await total();
  await ins(1, 'pending'); await ins(2, 'rejected');
  assert.equal(await total(), before, '待審、駁回不算');
  assert.equal((await detail()).length, 0, '明細也不列');
  await ins(0.5, 'approved');
  assert.equal(await total(), before + 0.5);
  assert.deepEqual((await detail()).map((r) => Number(r.value)), [0.5]);
  await pool.query('DELETE FROM leave_applications WHERE employeeId = ?', [eid]);
});

test('排班制臨時加班沒有班表：用行事曆判斷日別照常計入並提示，不會因為缺倍率設定而被擋', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const eid = who.mgrB.eid;
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  await pool.query("INSERT INTO overtime_pay_rules (dayType, fromHours, toHours, multiplier) VALUES ('weekday', 0, NULL, 1.34), ('rest_day', 0, NULL, 1.34), ('holiday', 0, NULL, 2)");
  await pool.query('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage) VALUES (?, ?, 24000, 24000, 24000, 24000)', [eid, '2025-06-01']);
  await pool.query("UPDATE employees SET scheduleMode = 'rotating' WHERE employeeId = ?", [eid]);
  // 計薪區間內要有別天的考勤（否則排班制整個月沒資料會被擋）；加班那天沒有班表也沒有考勤
  await pool.query("INSERT INTO attendance_records (employeeId, date, status) VALUES (?, ?, 'normal')", [eid, `${month}-10`]);
  const [ot] = await pool.query("INSERT INTO overtime_applications (employeeId, date, startTime, endTime, hours, reason, onHoliday, compensationType, status) VALUES (?, ?, '19:00', '21:00', 2, 't', 0, 'pay', 'approved')", [eid, `${month}-15`]);

  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [eid] }), 201);
  const item = (await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200)).items.find((i) => i.employeeId === eid);
  assert.ok(Number(item.overtimePay) > 0, '沒有班表的臨時加班照常計入');
  assert.equal(JSON.parse(item.variableDetail).overtime[0].dayType, 'weekday');
  assert.match(item.warnings, /沒有班表或考勤，依行事曆判斷為平日計入/);

  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  await pool.query('DELETE FROM overtime_applications WHERE id = ?', [ot.insertId]);
  await pool.query('DELETE FROM overtime_pay_rules');
  await pool.query('DELETE FROM attendance_records WHERE employeeId = ?', [eid]);
  await pool.query("UPDATE employees SET scheduleMode = NULL WHERE employeeId = ?", [eid]);
  await pool.query("DELETE FROM employee_compensation WHERE employeeId = ? AND effectiveDate = '2025-06-01'", [eid]);
});

test('每小時工資額進位方式：預設不進位，可切換成四捨五入或無條件進位，影響加班費與遲到扣款', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const eid = who.mgrB.eid;
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  await pool.query("INSERT INTO overtime_pay_rules (dayType, fromHours, toHours, multiplier) VALUES ('weekday', 0, NULL, 1.34), ('rest_day', 0, NULL, 1.34), ('holiday', 0, NULL, 2)");
  await pool.query('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage) VALUES (?, ?, 38000, 38000, 38000, 38000)', [eid, '2025-07-01']);
  const [ot] = await pool.query("INSERT INTO overtime_applications (employeeId, date, startTime, endTime, hours, reason, onHoliday, compensationType, status) VALUES (?, ?, '18:00', '20:00', 2, 't', 0, 'pay', 'approved')", [eid, `${month}-15`]);
  const original = (await expectStatus(as('hr', 'GET', '/payroll/rules'), 200)).settings;
  assert.equal(original.hourlyRounding, 'none', '預設不進位');
  const overtimeWith = async (mode) => {
    await expectStatus(as('hr', 'PUT', '/payroll/settings', { ...original, hourlyRounding: mode }), 200);
    await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [eid] }), 201);
    const item = (await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200)).items.find((i) => i.employeeId === eid);
    await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
    return Number(item.overtimePay);
  };
  assert.equal(await overtimeWith('none'), 424, '158.33 × 1.34 × 2 ＝ 424.33');
  assert.equal(await overtimeWith('round'), 423, '時薪先取 158：158 × 1.34 × 2 ＝ 423.44');
  assert.equal(await overtimeWith('ceil'), 426, '時薪先進位 159：159 × 1.34 × 2 ＝ 426.12');
  assert.equal((await expectStatus(as('hr', 'GET', '/payroll/rules'), 200)).settings.hourlyRounding, 'ceil');
  await expectStatus(as('hr', 'PUT', '/payroll/settings', { ...original, hourlyRounding: 'weird' }), 200);
  assert.equal((await expectStatus(as('hr', 'GET', '/payroll/rules'), 200)).settings.hourlyRounding, 'none', '不認得的值退回不進位');

  await expectStatus(as('hr', 'PUT', '/payroll/settings', { ...original, hourlyRounding: original.hourlyRounding }), 200);
  await pool.query('DELETE FROM overtime_applications WHERE id = ?', [ot.insertId]);
  await pool.query('DELETE FROM overtime_pay_rules');
  await pool.query("DELETE FROM employee_compensation WHERE employeeId = ? AND effectiveDate = '2025-07-01'", [eid]);
});

test('每月考勤確認：員工說明異常並確認、人資核對，免計的日子不計遲到，退回與重新開放，鎖定月份不能改', async () => {
  const month = '2025-03';
  const eid = who.a.eid;
  const rec = (date, inTime, status = 'normal') => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', ?, ?, ?)", [eid, date, status === 'missing' ? null : inTime, status === 'missing' ? null : '18:00', status]);
  await rec('2025-03-03', '09:15');          // 遲到 15 分
  await rec('2025-03-04', null, 'missing');  // 缺卡
  await rec('2025-03-05', '09:00');          // 正常
  const mine = () => expectStatus(as('a', 'GET', `/my-attendance/${month}`), 200);
  const recordOf = async (date) => (await expectStatus(as('hr', 'GET', `/attendance/records?year=2025&month=3`), 200)).find((r) => r.employeeId === eid && String(r.date).slice(0, 10) === date);
  const explain = (date, body = {}) => as('a', 'PUT', '/my-attendance/explanations', { date, category: 'traffic', reason: '塞車', ...body });
  const review = (date, body) => as('hr', 'PUT', `/attendance-confirmations/${eid}/explanations/${date}`, body);

  let d = await mine();
  assert.deepEqual([d.abnormalDays, d.unexplained, d.status], [2, 2, 'open']);
  assert.deepEqual(d.days.find((x) => x.date === '2025-03-03').kinds, ['late']);
  assert.deepEqual(d.days.find((x) => x.date === '2025-03-04').kinds, ['missing']);

  // 說明的驗證
  await expectStatus(explain('2025-03-05'), 400);                       // 這天沒異常
  await expectStatus(explain('2025-03-03', { category: 'x' }), 400);
  await expectStatus(explain('2025-03-03', { reason: ' ' }), 400);
  // 沒說明完不能確認；當月（還沒結束）不能確認
  await expectStatus(as('a', 'POST', `/my-attendance/${month}/confirm`), 400);
  const thisMonth = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  await expectStatus(as('a', 'POST', `/my-attendance/${thisMonth}/confirm`), 409);
  await expectStatus(explain('2025-03-03'), 200);
  await expectStatus(explain('2025-03-04', { category: 'forgot', reason: '忘記打卡' }), 200);
  assert.notEqual((await expectStatus(as('hr', 'GET', `/my-attendance/${month}`), 200)).employeeId, eid, '員工端點永遠只回傳自己的資料');

  // 確認後不能改說明，取消確認後可以
  await expectStatus(as('a', 'POST', `/my-attendance/${month}/confirm`), 200);
  await expectStatus(as('a', 'POST', `/my-attendance/${month}/confirm`), 409);
  await expectStatus(explain('2025-03-03'), 409);
  await expectStatus(as('a', 'DELETE', `/my-attendance/${month}/confirm`), 200);
  await expectStatus(explain('2025-03-03', { reason: '塞車三十分鐘' }), 200);
  await expectStatus(as('a', 'POST', `/my-attendance/${month}/confirm`), 200);

  // 權限：員工不能用人資端點
  await expectStatus(as('a', 'GET', `/attendance-confirmations?month=${month}`), 403);
  await expectStatus(as('mgr', 'PUT', `/attendance-confirmations/${eid}/explanations/2025-03-03`, { decision: 'exempt' }), 403);
  const list = await expectStatus(as('hr', 'GET', `/attendance-confirmations?month=${month}`), 200);
  const row = list.rows.find((r) => r.employeeId === eid);
  assert.deepEqual([row.status, row.abnormalDays, row.pendingReview, list.deadline], ['confirmed', 2, 2, '2025-04-03']);
  assert.equal((await recordOf('2025-03-03')).lateMinutes, 15, '還沒核對前照常計算遲到');
  const originalSettings = (await expectStatus(as('hr', 'GET', '/payroll/rules'), 200)).settings;
  await expectStatus(as('hr', 'PUT', '/payroll/settings', { ...originalSettings, lateEnabled: true, lateGraceMinutes: 0 }), 200);
  const lateAuto = async () => (await expectStatus(as('hr', 'GET', '/payroll/adjustments?month=2025-03'), 200)).lateAuto[eid] ?? 0;
  assert.equal(await lateAuto(), 0.25, '薪資自動遲到：15 分＝0.25 小時');

  // 核對：驗證、免計、仍計；沒核對完不能完成
  await expectStatus(review('2025-03-03', { decision: 'oops' }), 400);
  await expectStatus(review('2025-03-03', { decision: 'returned' }), 400);
  await expectStatus(review('2025-03-09', { decision: 'exempt' }), 400);  // 這天沒有異常，也沒有說明
  await expectStatus(review('2025-03-03', { decision: 'exempt' }), 200);
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/${month}/verify`), 400);
  await expectStatus(review('2025-03-04', { decision: 'counted', note: '已補打卡' }), 200);
  const exempted = await recordOf('2025-03-03');
  assert.deepEqual([exempted.lateMinutes, exempted.isLate, !!exempted.exempt], [0, false, true], '免計：該日不計遲到');
  const summary = (await expectStatus(as('hr', 'GET', '/attendance/summary?year=2025&month=3'), 200)).find((s) => s.employeeId === eid);
  assert.equal(Number(summary.lateCount), 0, '統計也排除免計的遲到');
  assert.equal(await lateAuto(), 0, '薪資自動遲到也排除免計的日子');
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/${month}/verify`), 200);
  await expectStatus(as('a', 'DELETE', `/my-attendance/${month}/confirm`), 409, '核對完成後員工不能取消');

  // 重新開放：必填原因；員工重寫說明後，原本的免計失效
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/${month}/reopen`, {}), 400);
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/${month}/reopen`, { note: '說明要補充' }), 200);
  await expectStatus(explain('2025-03-03', { reason: '重寫的說明' }), 200);
  assert.equal((await recordOf('2025-03-03')).lateMinutes, 15, '說明被改寫後要重新核對，免計失效');

  // 退回：回到要重填，確認被撤銷
  await expectStatus(as('a', 'POST', `/my-attendance/${month}/confirm`), 200);
  await expectStatus(review('2025-03-03', { decision: 'returned', note: '請寫明塞車地點' }), 200);
  d = await mine();
  assert.deepEqual([d.status, d.days.find((x) => x.date === '2025-03-03').explanation.status], ['open', 'returned']);
  await expectStatus(as('a', 'POST', `/my-attendance/${month}/confirm`), 400, '被退回的要重填才能確認');

  // 鎖定的薪資月份：不能再改說明與核對結果
  await pool.query("INSERT INTO payroll_snapshots (month, status, headcount) VALUES ('2025-03', 'locked', 0)");
  await expectStatus(explain('2025-03-03'), 409);
  await expectStatus(review('2025-03-04', { decision: 'exempt' }), 409);
  await pool.query("DELETE FROM payroll_snapshots WHERE month = '2025-03'");

  // 設定與提醒
  assert.equal((await expectStatus(as('hr', 'GET', '/attendance-confirm-settings'), 200)).deadlineDays, 3);
  await expectStatus(as('hr', 'PUT', '/attendance-confirm-settings', { deadlineDays: 99 }), 400);
  await expectStatus(as('hr', 'PUT', '/attendance-confirm-settings', { deadlineDays: 5 }), 200);
  assert.equal((await expectStatus(as('hr', 'GET', `/attendance-confirmations?month=${month}`), 200)).deadline, '2025-04-05');
  const reminded = await expectStatus(as('hr', 'POST', '/attendance-confirmations/remind', { month }), 200);
  assert.ok(reminded.pending >= 1);
  await expectStatus(as('a', 'POST', '/attendance-confirmations/remind', { month }), 403);

  await pool.query('DELETE FROM attendance_explanations WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM attendance_confirmations WHERE employeeId = ?', [eid]);
  await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date LIKE '2025-03-%'", [eid]);
  await pool.query('DELETE FROM attendance_confirm_settings');
  await expectStatus(as('hr', 'PUT', '/payroll/settings', originalSettings), 200);
});

test('員工更正打卡申請：異常日才能申請，人資核可後套用到紀錄（可還原），駁回要原因，待處理的擋住核對完成，鎖定月份不能套用', async () => {
  const eid = who.a.eid;
  const rec = (date, inTime, outTime, status = 'normal') => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', ?, ?, ?)", [eid, date, inTime, outTime, status]);
  await rec('2025-04-02', '09:30', '18:00');          // 遲到 30 分
  await rec('2025-04-03', '09:00', '17:00');          // 早退 60 分
  await rec('2025-04-04', null, null, 'missing');     // 缺卡
  await rec('2025-04-07', '09:00', '18:00');          // 正常
  const request = (body) => as('a', 'POST', '/my-attendance/corrections', { reason: '打卡機沒讀到', ...body });
  const detail = async () => (await expectStatus(as('a', 'GET', '/my-attendance/2025-04'), 200)).days;
  const record = async (date) => (await pool.query('SELECT clockIn, clockOut, status, manualEdited, editReason FROM attendance_records WHERE employeeId = ? AND date = ?', [eid, date]))[0][0];

  // 驗證
  await expectStatus(request({ date: '2025-04-07', clockIn: '08:55' }), 400);       // 正常的日子不能申請
  await expectStatus(request({ date: '2025-04-02' }), 400);                           // 沒填時間
  await expectStatus(request({ date: '2025-04-02', clockIn: '25:00' }), 400);
  await expectStatus(request({ date: '2025-04-02', clockIn: '08:55', reason: ' ' }), 400);
  await expectStatus(as('hr', 'POST', '/attendance-confirmations/corrections/1/approve', {}), 404);

  const first = (await expectStatus(request({ date: '2025-04-02', clockIn: '08:55' }), 201)).id;
  const replaced = (await expectStatus(request({ date: '2025-04-02', clockIn: '08:50', reason: '重送' }), 201)).id;
  assert.notEqual(first, replaced);
  assert.equal((await detail()).find((d) => d.date === '2025-04-02').correction.id, replaced, '重送取代待處理的申請');
  const list = await expectStatus(as('hr', 'GET', '/attendance-confirmations?month=2025-04'), 200);
  assert.equal(list.rows.find((r) => r.employeeId === eid).pendingCorrections, 1);

  // 權限與別人的申請
  await expectStatus(as('a', 'POST', `/attendance-confirmations/corrections/${replaced}/approve`, {}), 403);
  await expectStatus(as('b', 'DELETE', `/my-attendance/corrections/${replaced}`), 404);

  // 待處理的更正擋住「核對完成」
  await expectStatus(as('a', 'PUT', '/my-attendance/explanations', { date: '2025-04-02', category: 'system', reason: '打卡機異常' }), 200);
  await expectStatus(as('a', 'PUT', '/my-attendance/explanations', { date: '2025-04-03', category: 'outing', reason: '外出' }), 200);
  await expectStatus(as('a', 'PUT', '/my-attendance/explanations', { date: '2025-04-04', category: 'forgot', reason: '忘了' }), 200);
  await expectStatus(as('a', 'POST', '/my-attendance/2025-04/confirm'), 200);
  await expectStatus(request({ date: '2025-04-03', clockOut: '18:00' }), 409);        // 已確認不能再申請
  for (const d of ['2025-04-02', '2025-04-03', '2025-04-04']) await expectStatus(as('hr', 'PUT', `/attendance-confirmations/${eid}/explanations/${d}`, { decision: 'counted' }), 200);
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/2025-04/verify`), 400);

  // 核可：套用到考勤紀錄（遲到消失、標示已手動修改，原因含申請原因）
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/corrections/${replaced}/approve`, { note: '核對打卡機紀錄' }), 200);
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/corrections/${replaced}/approve`, {}), 409);
  const fixed = await record('2025-04-02');
  assert.deepEqual([String(fixed.clockIn), String(fixed.clockOut), fixed.status, !!fixed.manualEdited], ['08:50:00', '18:00:00', 'normal', true]);
  assert.match(fixed.editReason, /員工更正申請核可：重送/);
  assert.equal((await expectStatus(as('hr', 'GET', '/attendance/records?year=2025&month=4'), 200)).find((r) => String(r.date).slice(0, 10) === '2025-04-02' && r.employeeId === eid).isLate, false);
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/2025-04/verify`), 200);

  // 重新開放後：缺卡補上下班（兩邊都有 → 正常）；駁回要原因；員工可取消待處理的
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/2025-04/reopen`, { note: '補更正' }), 200);
  const missing = (await expectStatus(request({ date: '2025-04-04', clockIn: '09:00', clockOut: '18:00' }), 201)).id;
  const early = (await expectStatus(request({ date: '2025-04-03', clockOut: '18:00' }), 201)).id;
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/corrections/${missing}/approve`, {}), 200);
  assert.deepEqual([String((await record('2025-04-04')).clockIn), (await record('2025-04-04')).status], ['09:00:00', 'normal']);
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/corrections/${early}/reject`, {}), 400);
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/corrections/${early}/reject`, { note: '紀錄顯示 17:00 就離開' }), 200);
  assert.equal((await detail()).find((d) => d.date === '2025-04-03').correction.status, 'rejected');
  assert.equal(String((await record('2025-04-03')).clockOut), '17:00:00', '駁回不改紀錄');
  const again = (await expectStatus(request({ date: '2025-04-03', clockOut: '18:00', reason: '補充證明' }), 201)).id;
  await expectStatus(as('a', 'DELETE', `/my-attendance/corrections/${again}`), 200);
  await expectStatus(as('a', 'DELETE', `/my-attendance/corrections/${again}`), 404);

  // 鎖定的薪資月份不能套用
  const locked = (await expectStatus(request({ date: '2025-04-03', clockOut: '18:00', reason: '再申請' }), 201)).id;
  await pool.query("INSERT INTO payroll_snapshots (month, status, headcount) VALUES ('2025-04', 'locked', 0)");
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/corrections/${locked}/approve`, {}), 409);
  await pool.query("DELETE FROM payroll_snapshots WHERE month = '2025-04'");

  await pool.query('DELETE FROM attendance_corrections WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM attendance_explanations WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM attendance_confirmations WHERE employeeId = ?', [eid]);
  await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date LIKE '2025-04-%'", [eid]);
});

test('免打卡（出勤來源 none）：不進排班、考勤確認，薪資照算不被排班制擋下，沒申請加班就沒有加班費，時薪制不能選', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const k = 'mgrB';
  const eid = who[k].eid;
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  await pool.query("INSERT INTO overtime_pay_rules (dayType, fromHours, toHours, multiplier) VALUES ('weekday', 0, NULL, 1.34), ('rest_day', 0, NULL, 1.34), ('holiday', 0, NULL, 2)");
  await pool.query('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage) VALUES (?, ?, 120000, 45800, 45800, 45800)', [eid, '2025-08-01']);
  await pool.query("UPDATE employees SET scheduleMode = 'rotating', attendanceSource = 'import' WHERE employeeId = ?", [eid]);
  const generate = (status) => expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [eid] }), status);

  // 排班制又沒有班表：原本會被擋下
  await generate(400);
  // 設成免打卡後：當成固定制，照常算薪
  await pool.query("UPDATE employees SET attendanceSource = 'none' WHERE employeeId = ?", [eid]);
  await generate(201);
  const item = (await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200)).items.find((i) => i.employeeId === eid);
  assert.equal(Number(item.monthlySalary), 120000);
  assert.equal(Number(item.overtimePay ?? 0), 0, '沒申請加班就沒有加班費');
  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  // 有核准的加班申請才算（日別依行事曆）
  const [ot] = await pool.query("INSERT INTO overtime_applications (employeeId, date, startTime, endTime, hours, reason, onHoliday, compensationType, status) VALUES (?, ?, '19:00', '21:00', 2, 't', 0, 'pay', 'approved')", [eid, `${month}-15`]);
  await generate(201);
  assert.ok(Number((await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200)).items.find((i) => i.employeeId === eid).overtimePay) > 0);
  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);

  // 排班頁不列免打卡的人；考勤確認清單也不列
  assert.ok(!(await expectStatus(as('hr', 'GET', `/schedule?month=${month}`), 200)).employees.some((e) => e.employeeId === eid));
  await pool.query("INSERT INTO attendance_records (employeeId, date, status) VALUES (?, '2025-05-06', 'missing')", [eid]);
  assert.ok(!(await expectStatus(as('hr', 'GET', '/attendance-confirmations?month=2025-05'), 200)).rows.some((r) => r.employeeId === eid));

  // 時薪制不能免打卡：薪資紀錄與員工資料兩個方向都擋
  await expectStatus(as('hr', 'POST', `/employees/${eid}/compensation`, { effectiveDate: '2026-01-01', payType: 'hourly', hourlyRate: 200, laborInsuredSalary: 30000, healthInsuredSalary: 30000, pensionWage: 30000 }), 400);
  await pool.query("UPDATE employees SET attendanceSource = 'import' WHERE employeeId = ?", [eid]);
  await expectStatus(as('hr', 'POST', `/employees/${eid}/compensation`, { effectiveDate: '2026-01-01', payType: 'hourly', hourlyRate: 200, hourlyMode: 'flex', laborInsuredSalary: 30000, healthInsuredSalary: 30000, pensionWage: 30000 }), 201);
  await expectStatus(as('admin', 'PUT', `/employees/${who[k].id}`, await employeeBody(k, { attendanceSource: 'none' })), 400);

  await pool.query('DELETE FROM overtime_applications WHERE id = ?', [ot.insertId]);
  await pool.query('DELETE FROM overtime_pay_rules');
  await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date = '2025-05-06'", [eid]);
  await pool.query("DELETE FROM employee_compensation WHERE employeeId = ? AND effectiveDate IN ('2025-08-01', '2026-01-01')", [eid]);
  await pool.query("UPDATE employees SET scheduleMode = NULL, attendanceSource = 'import' WHERE employeeId = ?", [eid]);
});

test('彈性工時的時薪人員不判定遲到早退（只有缺卡算異常），固定班別的仍照班別判定', async () => {
  const eid = who.a.eid;
  await pool.query("INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage, payType, hourlyRate, hourlyMode) VALUES (?, '2025-01-01', 28800, 29500, 29500, 29500, 'hourly', 120, 'flex')", [eid]);
  await pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, '2025-06-03', '09:00', '18:00', '11:05', '14:50', 'normal'), (?, '2025-06-04', '09:00', '18:00', NULL, NULL, 'missing')", [eid, eid]);
  const row = async () => (await expectStatus(as('hr', 'GET', '/attendance/records?year=2025&month=6'), 200)).find((r) => r.employeeId === eid && String(r.date).slice(0, 10) === '2025-06-03');
  assert.deepEqual([(await row()).lateMinutes, (await row()).earlyMinutes, (await row()).isLate], [0, 0, false], '彈性：沒有固定上下班時間');
  const summary = async () => (await expectStatus(as('hr', 'GET', '/attendance/summary?year=2025&month=6'), 200)).find((s) => s.employeeId === eid);
  assert.deepEqual([Number((await summary()).lateCount), Number((await summary()).earlyLeaveCount), Number((await summary()).missingDays)], [0, 0, 1], '統計只剩缺卡');
  const mine = await expectStatus(as('a', 'GET', '/my-attendance/2025-06'), 200);
  assert.deepEqual(mine.days.filter((d) => d.kinds.length > 0).map((d) => [d.date, d.kinds]), [['2025-06-04', ['missing']]], '考勤確認只列缺卡');

  await pool.query("UPDATE employee_compensation SET hourlyMode = 'shift' WHERE employeeId = ? AND effectiveDate = '2025-01-01'", [eid]);
  assert.equal((await row()).lateMinutes, 125, '固定班別仍照班別判定');

  await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date LIKE '2025-06-%'", [eid]);
  await pool.query("DELETE FROM employee_compensation WHERE employeeId = ? AND effectiveDate = '2025-01-01'", [eid]);
});

test('不列入薪資計算：標記後不進試算與人員清單，只有人資與管理員能設定', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const k = 'mgrB';
  const eid = who[k].eid;
  const names = async () => (await expectStatus(as('hr', 'GET', `/payroll/employees?month=${month}`), 200)).employees?.map((e) => e.employeeId) ?? [];
  assert.ok((await names()).includes(eid), '預設會列入');
  await expectStatus(as('admin', 'PUT', `/employees/${who[k].id}`, await employeeBody(k, { excludeFromPayroll: true })), 200);
  assert.equal(!!(await pool.query('SELECT excludeFromPayroll x FROM employees WHERE employeeId = ?', [eid]))[0][0].x, true);
  assert.ok(!(await names()).includes(eid), '標記後不在人員清單');
  // 主管送來的表單不能改這個欄位（不論主管能不能編輯這位員工，旗標都不會被改掉）
  await as('mgr', 'PUT', `/employees/${who[k].id}`, await employeeBody(k, { excludeFromPayroll: false }));
  assert.equal(!!(await pool.query('SELECT excludeFromPayroll x FROM employees WHERE employeeId = ?', [eid]))[0][0].x, true, '主管改不動');
  await pool.query('UPDATE employees SET excludeFromPayroll = FALSE WHERE employeeId = ?', [eid]);
  assert.ok((await names()).includes(eid), '取消標記後回來');
});

test('考勤確認批次：員工一次套用同一說明、人資批次核對（免計／仍計／退回共用原因）與批次核對完成，不符合的略過並回報', async () => {
  const month = '2025-07';
  const eid = who.a.eid;
  const rec = (date, inTime, status = 'normal') => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', ?, ?, ?)", [eid, date, status === 'missing' ? null : inTime, status === 'missing' ? null : '18:00', status]);
  await rec('2025-07-01', '09:20'); await rec('2025-07-02', '09:30'); await rec('2025-07-03', null, 'missing'); await rec('2025-07-04', '09:00');
  const mineBatch = (body) => as('a', 'PUT', '/my-attendance/explanations-batch', body);
  const reviewBatch = (body) => as('hr', 'POST', `/attendance-confirmations/${eid}/review-batch`, body);
  const detail = async () => (await expectStatus(as('a', 'GET', `/my-attendance/${month}`), 200)).days;
  const lateOf = async (date) => (await expectStatus(as('hr', 'GET', '/attendance/records?year=2025&month=7'), 200)).find((r) => r.employeeId === eid && String(r.date).slice(0, 10) === date).lateMinutes;

  // 員工批次：驗證與略過
  await expectStatus(mineBatch({ dates: [], category: 'traffic', reason: 'x' }), 400);
  await expectStatus(mineBatch({ dates: ['2025-07-01'], category: 'oops', reason: 'x' }), 400);
  await expectStatus(mineBatch({ dates: ['2025-07-01'], category: 'traffic', reason: ' ' }), 400);
  const first = await expectStatus(mineBatch({ dates: ['2025-07-01', '2025-07-02', '2025-07-03', '2025-07-04'], category: 'outing', reason: '拜訪客戶' }), 200);
  assert.deepEqual([first.saved, first.skipped.map((s) => s.date)], [3, ['2025-07-04']], '正常的日子略過');
  assert.ok((await detail()).filter((d) => d.kinds.length > 0).every((d) => d.explanation?.reason === '拜訪客戶' && d.explanation.status === 'pending'));

  // 人資先單筆接受一天；員工再批次時，已接受的不覆蓋
  await expectStatus(as('hr', 'PUT', `/attendance-confirmations/${eid}/explanations/2025-07-03`, { decision: 'counted' }), 200);
  const second = await expectStatus(mineBatch({ dates: ['2025-07-01', '2025-07-02', '2025-07-03'], category: 'traffic', reason: '改過的說明' }), 200);
  assert.deepEqual([second.saved, second.skipped.map((s) => s.date)], [2, ['2025-07-03']]);
  assert.equal((await detail()).find((d) => d.date === '2025-07-03').explanation.reason, '拜訪客戶', '已接受的說明沒被蓋掉');
  await expectStatus(as('a', 'POST', `/my-attendance/${month}/confirm`), 200);
  await expectStatus(mineBatch({ dates: ['2025-07-01'], category: 'traffic', reason: '確認後不能改' }), 200); // 回傳 200，但整筆被略過
  assert.equal((await detail()).find((d) => d.date === '2025-07-01').explanation.reason, '改過的說明');

  // 人資批次：權限、驗證、免計、退回共用原因
  await expectStatus(as('a', 'POST', `/attendance-confirmations/${eid}/review-batch`, { dates: ['2025-07-01'], decision: 'exempt' }), 403);
  await expectStatus(reviewBatch({ dates: [], decision: 'exempt' }), 400);
  await expectStatus(reviewBatch({ dates: ['2025-07-01'], decision: 'oops' }), 400);
  await expectStatus(reviewBatch({ dates: ['2025-07-01'], decision: 'returned' }), 400);
  assert.equal(await lateOf('2025-07-01'), 20);
  const exempt = await expectStatus(reviewBatch({ dates: ['2025-07-01', '2025-07-02', '2025-07-08'], decision: 'exempt', note: '公務外出' }), 200);
  assert.deepEqual([exempt.reviewed, exempt.skipped.map((s) => s.date)], [2, ['2025-07-08']], '沒有說明的日子略過');
  assert.deepEqual([await lateOf('2025-07-01'), await lateOf('2025-07-02')], [0, 0], '批次免計：這兩天不計遲到');
  const back = await expectStatus(reviewBatch({ dates: ['2025-07-01', '2025-07-02'], decision: 'returned', note: '請寫明客戶名稱' }), 200);
  assert.equal(back.reviewed, 2);
  const after = await detail();
  assert.deepEqual(['2025-07-01', '2025-07-02'].map((d) => after.find((x) => x.date === d).explanation.status), ['returned', 'returned']);
  assert.equal((await expectStatus(as('a', 'GET', `/my-attendance/${month}`), 200)).status, 'open', '退回後確認被撤銷');
  assert.deepEqual([await lateOf('2025-07-01'), await lateOf('2025-07-02')], [20, 30], '退回後免計失效');

  // 批次核對完成：符合的完成，不符合的略過並回報
  await expectStatus(as('a', 'PUT', '/my-attendance/explanations-batch', { dates: ['2025-07-01', '2025-07-02'], category: 'outing', reason: '客戶是某某公司' }), 200);
  await expectStatus(as('a', 'POST', `/my-attendance/${month}/confirm`), 200);
  await expectStatus(reviewBatch({ dates: ['2025-07-01', '2025-07-02'], decision: 'counted' }), 200);
  const verify = (employeeIds) => as('hr', 'POST', '/attendance-confirmations/verify-batch', { month, employeeIds });
  await expectStatus(verify([]), 400);
  await expectStatus(as('a', 'POST', '/attendance-confirmations/verify-batch', { month, employeeIds: [eid] }), 403);
  const done = await expectStatus(verify([eid, who.b.eid]), 200);
  assert.deepEqual([done.verified, done.skipped.map((s) => s.employeeId)], [1, [who.b.eid]], '沒確認的人略過，不影響其他人');
  assert.equal((await expectStatus(as('a', 'GET', `/my-attendance/${month}`), 200)).status, 'verified');

  await pool.query('DELETE FROM attendance_explanations WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM attendance_confirmations WHERE employeeId = ?', [eid]);
  await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date LIKE '2025-07-%'", [eid]);
});

test('請假比對：部分時數請假抵銷遲到早退、整天請假不算異常，薪資自動遲到一致，請假與打卡不一致會標示', async () => {
  const eid = who.a.eid;
  const [[al]] = await pool.query("SELECT id FROM leave_types WHERE code = 'PL'");
  const rec = (date, inTime, outTime, status = 'normal') => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', ?, ?, ?)", [eid, date, inTime, outTime, status]);
  const leave = (start, end, days) => pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, ?, ?, ?, 't', 'approved')", [eid, al.id, start, end, days]);
  await rec('2025-08-04', '09:30', '18:00');   // 遲到 30 分，沒請假
  await rec('2025-08-05', '09:30', '18:00');   // 遲到 30 分，請 1 小時 → 抵銷
  await rec('2025-08-06', '10:30', '17:00');   // 遲到 90＋早退 60，請 1 小時 → 剩遲到 30、早退 60
  await rec('2025-08-07', null, null, 'missing'); // 缺卡，整天請假 → 不算異常
  await rec('2025-08-08', '09:00', '18:00');   // 整天請假卻有打卡 → 不一致
  await rec('2025-08-11', '09:00', '18:00');   // 請 2 小時卻整個班別都在 → 不一致
  await leave('2025-08-05', '2025-08-05', 0.125); await leave('2025-08-06', '2025-08-06', 0.125);
  await leave('2025-08-07', '2025-08-07', 1); await leave('2025-08-08', '2025-08-08', 1); await leave('2025-08-11', '2025-08-11', 0.25);
  const rows = async () => (await expectStatus(as('hr', 'GET', '/attendance/records?year=2025&month=8'), 200)).filter((r) => r.employeeId === eid);
  const at = async (d) => (await rows()).find((r) => String(r.date).slice(0, 10) === d);

  assert.deepEqual([(await at('2025-08-04')).lateMinutes, (await at('2025-08-05')).lateMinutes], [30, 0], '請假 1 小時抵銷遲到 30 分');
  const six = await at('2025-08-06');
  assert.deepEqual([six.lateMinutes, six.earlyMinutes], [30, 60], '遲到先抵銷：90−60＝30，早退不變');
  assert.deepEqual((await at('2025-08-05')).leave, { full: false, minutes: 60, windows: [], offsetMinutes: 60 }, '沒有時段的舊資料用時數抵銷');
  assert.equal((await at('2025-08-07')).leave.full, true);

  // 統計與薪資自動遲到用同一套：只剩 8/4 的 30 分與 8/6 的 30 分
  const summary = (await expectStatus(as('hr', 'GET', '/attendance/summary?year=2025&month=8'), 200)).find((s) => s.employeeId === eid);
  assert.deepEqual([Number(summary.lateCount), Number(summary.earlyLeaveCount)], [2, 1]);
  const late = (await import('../payrollAdjust.js')).loadAutoLateness;
  const auto = (await late(pool, { start: '2025-08-01', end: '2025-08-31' }, [eid])).get(eid);
  assert.deepEqual([auto.minutes, auto.days.map((d) => d.date)], [60, ['2025-08-04', '2025-08-06']]);

  // 考勤確認：整天請假的缺卡不列異常；請假但有打卡、請假又整個班別都在，標示不一致
  const mine = await expectStatus(as('a', 'GET', '/my-attendance/2025-08'), 200);
  assert.deepEqual(mine.days.filter((d) => d.kinds.length > 0).map((d) => d.date), ['2025-08-04', '2025-08-06']);
  assert.deepEqual(mine.days.filter((d) => d.mismatch).map((d) => [d.date, d.mismatch]), [['2025-08-08', 'fullDayPunched'], ['2025-08-11', 'wholeShiftPresent']]);
  assert.equal(mine.mismatchDays, 2);
  const list = await expectStatus(as('hr', 'GET', '/attendance-confirmations?month=2025-08'), 200);
  assert.equal(list.rows.find((r) => r.employeeId === eid).mismatchDays, 2);

  await pool.query('DELETE FROM leave_applications WHERE employeeId = ?', [eid]);
  await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date LIKE '2025-08-%'", [eid]);
});

test('值班津貼計算區間：預設用計薪區間，可改成整個日曆月，只影響值班津貼', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  const prev = new Date(Date.UTC(y, m - 2, 1));
  const inPeriodOnly = `${prev.getUTCFullYear()}-${pad(prev.getUTCMonth() + 1)}-28`; // 計薪區間內、但不在當月日曆月
  const inCalendarOnly = `${month}-27`;                                              // 當月日曆月內、但超過 25 日截止
  const [shiftRow] = await pool.query("INSERT INTO shift_types (name, shortName, startTime, endTime, breakMinutes) VALUES ('津貼區間測試','Q','09:00','18:00',60)");
  const cell = (date) => pool.query("INSERT INTO work_schedules (employeeId, date, kind, shiftTypeId) VALUES (?, ?, 'shift', ?)", [who.a.eid, date, shiftRow.insertId]);
  await cell(inPeriodOnly); await cell(inCalendarOnly);
  const rule = await expectStatus(as('hr', 'POST', '/payroll/allowance-rules', { name: '區間測試津貼', weekdays: [1, 2, 3, 4, 5, 6, 7], includeNationalHolidays: false, amount: 700, requireAttendance: false, active: true, appliesTo: 'all' }), 201);
  const original = (await expectStatus(as('hr', 'GET', '/payroll/rules'), 200)).settings;
  assert.equal(original.allowancePeriod, 'payPeriod', '預設維持計薪區間');
  const datesWith = async (allowancePeriod) => {
    await expectStatus(as('hr', 'PUT', '/payroll/settings', { ...original, allowancePeriod }), 200);
    await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [who.a.eid] }), 201);
    const item = (await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}`), 200)).items.find((i) => i.employeeId === who.a.eid);
    await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
    // 只看這個測試自己建立的兩天（資料庫裡可能有其他測試留下的班表）
    return JSON.parse(item.variableDetail).allowance.map((l) => l.date).filter((d) => d === inPeriodOnly || d === inCalendarOnly);
  };
  assert.deepEqual(await datesWith('payPeriod'), [inPeriodOnly], '計薪區間：只算 26 日以前那一天');
  assert.deepEqual(await datesWith('calendar'), [inCalendarOnly], '日曆月：只算當月那一天');
  await expectStatus(as('hr', 'PUT', '/payroll/settings', { ...original, allowancePeriod: 'weird' }), 200);
  assert.equal((await expectStatus(as('hr', 'GET', '/payroll/rules'), 200)).settings.allowancePeriod, 'payPeriod', '不認得的值退回計薪區間');

  await expectStatus(as('hr', 'PUT', '/payroll/settings', original), 200);
  await expectStatus(as('hr', 'DELETE', `/payroll/allowance-rules/${rule.id}`), 200);
  await pool.query('DELETE FROM work_schedules WHERE shiftTypeId = ?', [shiftRow.insertId]);
});

test('遲到早退扣掉午休：13:00 才到的上午假剛好抵銷，下午才到或中午前離開不多算午休那一小時', async () => {
  const eid = who.a.eid;
  const [[pl]] = await pool.query("SELECT id FROM leave_types WHERE code = 'PL'");
  const rec = (date, inTime, outTime) => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', ?, ?, 'normal')", [eid, date, inTime, outTime]);
  await rec('2025-09-01', '13:00', '18:00');   // 少上上午 3 小時；請上午 3 小時的假 → 0
  await rec('2025-09-02', '13:30', '18:00');   // 沒請假：少上 3.5 小時（不是 4.5）
  await rec('2025-09-03', '09:00', '12:30');   // 12:30 就走：少上 12:30–18:00 扣午休 30 分 ＝ 300
  await rec('2025-09-04', '11:18', '18:00');   // 午休之前到：138 分，不受影響
  await rec('2025-09-05', '09:00', '14:00');   // 14:00 走：少 4 小時（午休已過，不扣）
  await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, '2025-09-01', '2025-09-01', 0.375, 't', 'approved')", [eid, pl.id]);
  const rows = (await expectStatus(as('hr', 'GET', '/attendance/records?year=2025&month=9'), 200)).filter((r) => r.employeeId === eid);
  const at = (d) => rows.find((r) => String(r.date).slice(0, 10) === d);
  assert.equal(at('2025-09-01').lateMinutes, 0, '13:00 到班 ＋ 上午請假 3 小時＝不算遲到（少上上午 3 小時，剛好被請假抵銷）');
  assert.equal(at('2025-09-02').lateMinutes, 210);
  assert.equal(at('2025-09-03').earlyMinutes, 300);
  assert.equal(at('2025-09-04').lateMinutes, 138);
  assert.equal(at('2025-09-05').earlyMinutes, 240);
  await pool.query('DELETE FROM leave_applications WHERE employeeId = ?', [eid]);
  await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date LIKE '2025-09-%'", [eid]);
});

test('部分時數請假：半天由系統帶入上午下午、小時 30 分鐘一格並記時段；有時段的請假精確免除遲到早退與判斷打卡不一致', async () => {
  const eid = who.a.eid;
  const [[pl]] = await pool.query("SELECT id FROM leave_types WHERE code = 'PL'");
  const apply = (body) => as('a', 'POST', '/leave-applications', { employeeId: eid, leaveTypeId: pl.id, reason: '測試', startDate: '2025-10-06', endDate: '2025-10-06', ...body });
  const stored = async (id) => (await pool.query('SELECT days, startTime, endTime FROM leave_applications WHERE id = ?', [id]))[0][0];

  const presets = await expectStatus(as('a', 'GET', '/leave-time-presets'), 200);
  assert.deepEqual([presets.am, presets.pm, presets.slotMinutes], [{ start: '09:00', end: '12:00', hours: 3 }, { start: '13:00', end: '18:00', hours: 5 }, 30]);

  // 半天：只能選上午或下午
  const am = await expectStatus(apply({ unit: 'halfDay', startTime: '09:00', endTime: '12:00' }), 200);
  assert.deepEqual([Number((await stored(am.id)).days), String((await stored(am.id)).startTime)], [0.375, '09:00:00'], '上午 3 小時＝0.375 天');
  const pm = await expectStatus(apply({ unit: 'halfDay', startTime: '13:00', endTime: '18:00', startDate: '2025-10-07', endDate: '2025-10-07' }), 200);
  assert.equal(Number((await stored(pm.id)).days), 0.625, '下午 5 小時＝0.625 天');
  await expectStatus(apply({ unit: 'halfDay', startTime: '09:00', endTime: '13:00' }), 400);
  // 小時：30 分鐘一格、同一天、扣午休
  const hour = await expectStatus(apply({ unit: 'hour', startTime: '10:00', endTime: '11:30', startDate: '2025-10-08', endDate: '2025-10-08' }), 200);
  assert.equal(Number((await stored(hour.id)).days), 0.188, '1.5 小時 ≒ 0.188 天（三位小數）');
  const span = await expectStatus(apply({ unit: 'hour', startTime: '11:00', endTime: '13:30', startDate: '2025-10-09', endDate: '2025-10-09' }), 200);
  assert.equal(Number((await stored(span.id)).days), 0.188, '跨午休：11:00–12:00＋13:00–13:30＝1.5 小時');
  await expectStatus(apply({ unit: 'hour', startTime: '10:10', endTime: '11:00' }), 400);
  await expectStatus(apply({ unit: 'hour', startTime: '11:00', endTime: '10:00' }), 400);
  await expectStatus(apply({ unit: 'hour', startTime: '12:00', endTime: '13:00' }), 400);
  await expectStatus(apply({ unit: 'hour', startTime: '07:00', endTime: '20:00' }), 400);
  await expectStatus(apply({ unit: 'hour', startTime: '10:00', endTime: '11:00', endDate: '2025-10-07' }), 400);
  await expectStatus(apply({ unit: 'hour' }), 400);
  const whole = await expectStatus(apply({ unit: 'day', startTime: '10:00', endTime: '11:00' }), 200);
  assert.deepEqual([Number((await stored(whole.id)).days), (await stored(whole.id)).startTime], [1, null], '整天請假不記時間');
  await pool.query('DELETE FROM leave_applications WHERE employeeId = ?', [eid]);

  // 有時段的請假：遲到早退只免除落在請假時段內的部分
  const rec = (date, inTime, outTime) => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', ?, ?, 'normal')", [eid, date, inTime, outTime]);
  const leave = (date, start, end, days) => pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, startTime, endTime, days, reason, status) VALUES (?, ?, ?, ?, ?, ?, ?, 't', 'approved')", [eid, pl.id, date, date, start, end, days]);
  await rec('2025-10-13', '10:20', '18:00'); await leave('2025-10-13', '09:00:00', '10:00:00', 0.125);   // 請 09–10，10:20 到 → 遲到 20
  await rec('2025-10-14', '10:00', '18:00'); await leave('2025-10-14', '09:00:00', '10:00:00', 0.125);   // 剛好 → 0
  await rec('2025-10-15', '13:00', '18:00'); await leave('2025-10-15', '09:00:00', '12:00:00', 0.375);   // 上午假 13:00 到 → 0
  await rec('2025-10-16', '09:10', '18:00'); await leave('2025-10-16', '14:00:00', '16:00:00', 0.25);    // 下午中段請假，早上遲到 10 → 照算
  await rec('2025-10-17', '09:30', '18:00'); await leave('2025-10-17', '09:00:00', '10:00:00', 0.125);   // 請 09–10 卻 09:30 就打卡 → 不一致
  await rec('2025-10-20', '09:00', '15:30'); await leave('2025-10-20', '16:00:00', '18:00:00', 0.25);    // 請 16–18，15:30 下班 → 早退 30 分被免除？（15:30–16:00 仍算）
  const rows = (await expectStatus(as('hr', 'GET', '/attendance/records?year=2025&month=10'), 200)).filter((r) => r.employeeId === eid);
  const at = (d) => rows.find((r) => String(r.date).slice(0, 10) === d);
  assert.deepEqual(['2025-10-13', '2025-10-14', '2025-10-15', '2025-10-16'].map((d) => at(d).lateMinutes), [20, 0, 0, 10]);
  assert.equal(at('2025-10-20').earlyMinutes, 30, '請假時段之外的 15:30–16:00 照算早退');
  assert.deepEqual(at('2025-10-13').leave.windows, [{ start: '09:00', end: '10:00', minutes: 60 }]);
  const mine = await expectStatus(as('a', 'GET', '/my-attendance/2025-10'), 200);
  assert.deepEqual(mine.days.filter((d) => d.mismatch).map((d) => [d.date, d.mismatch]), [['2025-10-17', 'presentDuringLeave']]);

  await pool.query('DELETE FROM leave_applications WHERE employeeId = ?', [eid]);
  await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date LIKE '2025-10-%'", [eid]);
});

test('月結檢查：列出待審請假加班、缺薪資紀錄，草稿產生後的資料變動；只有人資與管理員能看', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1));
  const date = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}-28`; // 計薪區間內
  const k = 'mgrB';
  const eid = who[k].eid;
  const [[pl]] = await pool.query("SELECT id FROM leave_types WHERE code = 'PL'");
  const rates = { laborRate: 12.5, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  const check = async () => expectStatus(as('hr', 'GET', `/payroll/checklist?month=${month}`), 200);
  const itemOf = (c, key) => c.items.find((i) => i.key === key);

  await expectStatus(as('mgr', 'GET', `/payroll/checklist?month=${month}`), 403);
  await expectStatus(as('hr', 'GET', '/payroll/checklist?month=oops'), 400);

  // 沒有薪資紀錄的員工（排除已標記不列入薪資的）
  assert.ok(itemOf(await check(), 'missingCompensation').details.some((d) => d.includes(eid)), '沒有薪資紀錄會被列出');
  await pool.query('UPDATE employees SET excludeFromPayroll = TRUE WHERE employeeId = ?', [eid]);
  assert.ok(!itemOf(await check(), 'missingCompensation').details.some((d) => d.includes(eid)), '標記不列入薪資的不列');
  await pool.query('UPDATE employees SET excludeFromPayroll = FALSE WHERE employeeId = ?', [eid]);

  // 待審請假與加班
  await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, ?, ?, 1, 't', 'pending')", [eid, pl.id, date, date]);
  const [ot] = await pool.query("INSERT INTO overtime_applications (employeeId, date, startTime, endTime, hours, reason, onHoliday, compensationType, status) VALUES (?, ?, '19:00', '21:00', 2, 't', 0, 'pay', 'pending')", [eid, date]);
  const c1 = await check();
  assert.ok(itemOf(c1, 'pendingLeave').count >= 1 && itemOf(c1, 'pendingLeave').details.some((d) => d.includes(date.slice(5))));
  assert.ok(itemOf(c1, 'pendingOvertime').count >= 1);
  assert.ok(c1.warnings >= 2);

  // 產生草稿後，資料又有變動 → 提示重新計算
  await pool.query('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage) VALUES (?, ?, 30000, 30300, 30300, 30300)', [eid, '2025-09-01']);
  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [eid] }), 201);
  assert.equal(itemOf(await check(), 'staleDraft').count, 0, '剛產生的草稿沒有過期');
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await pool.query("UPDATE leave_applications SET status = 'approved' WHERE employeeId = ? AND startDate = ?", [eid, date]);
  const stale = itemOf(await check(), 'staleDraft');
  assert.ok(stale.count >= 1 && stale.details.some((d) => d.startsWith('請假')), '核准請假後，草稿提示要重新計算');
  assert.equal(itemOf(await check(), 'snapshot').status, 'draft');

  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  await pool.query('DELETE FROM leave_applications WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM overtime_applications WHERE id = ?', [ot.insertId]);
  await pool.query("DELETE FROM employee_compensation WHERE employeeId = ? AND effectiveDate = '2025-09-01'", [eid]);
});

test('假別分類：既有假別有預設分類、列表依分類排序、可修改，不認得的分類擋下', async () => {
  const types = await expectStatus(as('hr', 'GET', '/leave-types'), 200);
  const catOf = (code) => types.find((t) => t.code === code)?.category;
  assert.deepEqual(['AL', 'PL', 'SL', 'BL', 'COMP', 'WALK'].map(catOf), ['statutory', 'statutory', 'statutory', 'statutory', 'comp', 'company']);
  const order = types.map((t) => ['statutory', 'company', 'comp', 'other'].indexOf(t.category));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), '依分類排序：法定假、公司福利假、補休、其他');

  const walk = types.find((t) => t.code === 'WALK');
  await expectStatus(as('hr', 'PUT', `/leave-types/${walk.id}/category`, { category: 'oops' }), 400);
  await expectStatus(as('hr', 'PUT', '/leave-types/999999/category', { category: 'other' }), 404);
  await expectStatus(as('a', 'PUT', `/leave-types/${walk.id}/category`, { category: 'other' }), 403);
  await expectStatus(as('hr', 'PUT', `/leave-types/${walk.id}/category`, { category: 'other' }), 200);
  assert.equal((await expectStatus(as('hr', 'GET', '/leave-types'), 200)).find((t) => t.code === 'WALK').category, 'other');
  await expectStatus(as('hr', 'PUT', `/leave-types/${walk.id}/category`, { category: 'company' }), 200);

  const created = await expectStatus(as('hr', 'POST', '/leave-types', { name: '分類測試假', code: 'CAT1', unit: '天', needProof: false, affectAttendance: false, isPaid: true, maxDays: '依核給', advanceApply: '當天', canSplit: true, category: 'company' }), 200);
  assert.equal(created.category, 'company');
  const noCat = await expectStatus(as('hr', 'POST', '/leave-types', { name: '無分類測試假', code: 'CAT2', unit: '天', needProof: false, affectAttendance: false, isPaid: true, maxDays: '依核給', advanceApply: '當天', canSplit: true }), 200);
  assert.equal(noCat.category, 'other', '沒帶分類就是其他');
  await pool.query("DELETE FROM leave_types WHERE code IN ('CAT1', 'CAT2')");
});

test('請假與加班申請列表：依狀態、員工、假別、日期篩選並分頁，待審排最前，員工只看到自己的', async () => {
  const [[pl]] = await pool.query("SELECT id FROM leave_types WHERE code = 'PL'");
  const [[sl]] = await pool.query("SELECT id FROM leave_types WHERE code = 'SL'");
  const ins = (eid, typeId, date, status) => pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, ?, ?, 1, 'filter-test', ?)", [eid, typeId, date, date, status]);
  await ins(who.a.eid, pl.id, '2031-01-05', 'approved'); await ins(who.a.eid, pl.id, '2031-02-10', 'pending'); await ins(who.a.eid, sl.id, '2031-03-15', 'rejected');
  await ins(who.b.eid, pl.id, '2031-02-20', 'pending'); await ins(who.b.eid, sl.id, '2031-04-01', 'approved');
  const search = (user, qs) => {
    const params = new URLSearchParams({ from: '2031-01-01', to: '2031-12-31' });
    for (const [k, v] of new URLSearchParams(qs)) params.set(k, v); // 後面的條件覆蓋預設的日期範圍
    return expectStatus(as(user, 'GET', `/leave-applications/search?${params}`), 200);
  };

  const all = await search('hr', 'pageSize=100');
  assert.equal(all.total, 5);
  assert.deepEqual(all.rows.slice(0, 2).map((r) => r.status), ['pending', 'pending'], '待審排最前面');
  assert.equal((await search('hr', 'status=pending')).total, 2);
  assert.equal((await search('hr', 'status=approved')).total, 2);
  assert.equal((await search('hr', `status=pending&q=${encodeURIComponent(who.a.eid)}`)).total, 1, '員工編號搜尋');
  assert.equal((await search('hr', `leaveTypeId=${sl.id}`)).total, 2);
  assert.equal((await search('hr', 'from=2031-03-01&to=2031-03-31')).total, 1, '日期範圍：只剩 3 月那筆');
  const dept = (await pool.query('SELECT department FROM employees WHERE employeeId = ?', [who.a.eid]))[0][0].department;
  assert.ok((await search('hr', `department=${encodeURIComponent(dept)}`)).rows.every((r) => r.department === dept));

  // 分頁
  const p1 = await search('hr', 'pageSize=2&page=1');
  const p3 = await search('hr', 'pageSize=2&page=3');
  assert.deepEqual([p1.rows.length, p1.total, p1.pageSize, p3.rows.length], [2, 5, 2, 1]);
  assert.equal((await search('hr', 'export=1')).rows.length, 5, '匯出一次給全部');

  // 員工只看到自己的；待審筆數
  const mine = await search('a', 'pageSize=100');
  assert.deepEqual([mine.total, mine.rows.every((r) => r.employeeId === who.a.eid)], [3, true]);
  const counts = await expectStatus(as('hr', 'GET', '/applications/pending-counts'), 200);
  assert.ok(counts.leave >= 2 && Number.isInteger(counts.overtime));
  assert.equal((await expectStatus(as('a', 'GET', '/applications/pending-counts'), 200)).leave, 1, '員工只算自己的待審');

  // 加班
  const ot = (eid, date, status) => pool.query("INSERT INTO overtime_applications (employeeId, date, startTime, endTime, hours, reason, onHoliday, compensationType, status) VALUES (?, ?, '19:00', '21:00', 2, 'filter-test', 0, 'pay', ?)", [eid, date, status]);
  await ot(who.a.eid, '2031-05-05', 'pending'); await ot(who.b.eid, '2031-05-06', 'approved');
  const otAll = await expectStatus(as('hr', 'GET', '/overtime-applications/search?from=2031-05-01&to=2031-05-31'), 200);
  assert.deepEqual([otAll.total, otAll.rows[0].status], [2, 'pending']);
  assert.equal((await expectStatus(as('hr', 'GET', `/overtime-applications/search?from=2031-05-01&to=2031-05-31&q=${encodeURIComponent(who.b.eid)}`), 200)).total, 1);
  assert.equal((await expectStatus(as('a', 'GET', '/overtime-applications/search?from=2031-05-01&to=2031-05-31'), 200)).total, 1);

  await pool.query("DELETE FROM leave_applications WHERE reason = 'filter-test'");
  await pool.query("DELETE FROM overtime_applications WHERE reason = 'filter-test'");
});

test('薪資單：鎖定後才能發布、員工要再驗證身分才能看自己的、實領對得起來、撤回與解除鎖定會收回', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const eid = who.a.eid;
  const rates = { laborRate: 12.5, laborEmploymentRate: 1, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0.445, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [key, value] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', key, value]);
  await pool.query("INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage, fixedItems) VALUES (?, '2025-10-01', 40000, 40100, 40100, 40100, ?)", [eid, JSON.stringify([{ name: '自備筆電', amount: 1500, kind: 'add', includeInInsured: true, includeInHourly: false, taxable: true }])]);
  const other = who.mgr.eid;   // 第二位：用來測試「只發布給指定人員」
  await pool.query("INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage) VALUES (?, '2025-10-01', 30000, 30300, 30300, 30300)", [other]);
  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [eid, other] }), 201);

  // 還沒鎖定不能發布；只有人資與管理員能發布
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/publish`, {}), 409);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/lock`), 200);
  await expectStatus(as('a', 'POST', `/payroll/snapshots/${month}/publish`, {}), 403);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/publish`, { payDate: 'oops' }), 400);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/publish`, { employeeIds: ['NOPE'] }), 400);

  // 試行發布：只發布給指定的人（先測試用），其他人看不到也開不了，人資看得到誰可見
  const trial = await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/publish`, { employeeIds: [eid] }), 200);
  assert.deepEqual([trial.partial, trial.visible], [true, 1]);
  assert.equal((await expectStatus(as('a', 'GET', '/my-payslips'), 200)).payslips.length, 1);
  assert.deepEqual((await expectStatus(as('mgr', 'GET', '/my-payslips'), 200)).payslips, [], '沒被選到的人看不到');
  await expectStatus(as('mgr', 'POST', '/my-payslips/unlock', { password: PASSWORD }), 200);
  await expectStatus(as('mgr', 'POST', `/my-payslips/${month}/open`), 404, '沒被選到的人也開不了');
  const tStatus = await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}/payslip-status`), 200);
  assert.deepEqual([tStatus.targets, tStatus.rows.map((r) => [r.employeeId, r.visible]).sort()], [[eid], [[eid, true], [other, false]].sort()]);
  // 試行發布期間寄信：沒被選到的人不能寄
  const trialMail = await expectStatus(as('hr', 'GET', `/payslip-mail/${month}`), 200);
  assert.equal(trialMail.rows.find((r) => r.employeeId === other).state, 'notPublished');
  // 再發布給全部：另一位這時才看得到
  const everyone = await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/publish`, { payDate: `${month}-05` }), 200);
  assert.deepEqual([everyone.partial, everyone.visible], [false, 2]);
  assert.equal((await expectStatus(as('mgr', 'GET', '/my-payslips'), 200)).payslips.length, 1);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/publish`, { employeeIds: [eid] }), 409);   // 已發布給全部，不能縮小
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/unpublish`), 200);


  // 發布前員工看不到
  assert.deepEqual((await expectStatus(as('a', 'GET', '/my-payslips'), 200)).payslips, []);
  await expectStatus(as('a', 'POST', `/my-payslips/${month}/open`), 403, '沒驗證身分不能開');
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/publish`, { payDate: `${month}-05` }), 200);
  const list = await expectStatus(as('a', 'GET', '/my-payslips'), 200);
  assert.deepEqual([list.payslips.map((p) => p.month), list.payslips[0].payDate, list.unlocked], [[month], `${month}-05`, false]);

  // 再驗證身分：密碼錯誤、正確
  await expectStatus(as('a', 'POST', '/my-payslips/unlock', { password: 'wrong' }), 403);
  await expectStatus(as('a', 'POST', '/my-payslips/unlock', { password: PASSWORD }), 200);
  assert.equal((await expectStatus(as('a', 'GET', '/my-payslips'), 200)).unlocked, true);

  // 薪資單內容：自己的、不含雇主負擔、實領＝應領合計－扣項合計
  const slip = await expectStatus(as('a', 'POST', `/my-payslips/${month}/open`), 200);
  assert.equal(slip.employeeId, eid);
  assert.ok(slip.earnings.some((e) => e.key === 'salary' && e.amount === 40000) && slip.earnings.some((e) => e.key === 'fixed' && e.label === '自備筆電' && e.amount === 1500));
  assert.ok(slip.deductions.some((d) => d.key === 'labor') && slip.deductions.some((d) => d.key === 'health'));
  assert.equal(slip.totalEarnings - slip.totalDeductions, slip.net, '實領對得起來');
  const text = JSON.stringify(slip);
  assert.ok(!/laborEmployer|healthEmployer|pensionEmployer|reportedSalary|totalCost/.test(text), '不含雇主負擔與申報薪資');
  // 別人不能看別人的：沒有該員工項目的帳號開不出來
  await expectStatus(as('a', 'POST', '/my-payslips/2020-01/open'), 404);

  // 人資看得到誰看過
  const status = await expectStatus(as('hr', 'GET', `/payroll/snapshots/${month}/payslip-status`), 200);
  assert.deepEqual([status.rows.find((r) => r.employeeId === eid).views >= 1, !!status.publishedAt], [true, true]);
  await expectStatus(as('a', 'GET', `/payroll/snapshots/${month}/payslip-status`), 403);

  // 撤回後員工看不到；解除鎖定也會收回發布
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/unpublish`), 200);
  assert.deepEqual((await expectStatus(as('a', 'GET', '/my-payslips'), 200)).payslips, []);
  await expectStatus(as('a', 'POST', `/my-payslips/${month}/open`), 404);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/unpublish`), 409);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/publish`, {}), 200);
  await expectStatus(as('admin', 'POST', `/payroll/snapshots/${month}/unlock`), 200);
  assert.deepEqual((await expectStatus(as('a', 'GET', '/my-payslips'), 200)).payslips, [], '解除鎖定就收回發布');

  await expectStatus(as('hr', 'DELETE', `/payroll/snapshots/${month}`), 200);
  await pool.query('DELETE FROM payslip_views WHERE employeeId IN (?, ?)', [eid, other]);
  await pool.query("DELETE FROM employee_compensation WHERE employeeId IN (?, ?) AND effectiveDate = '2025-10-01'", [eid, other]);
});

test('官方費率與級距待更新：記錄在狀態表、畫面提示讀得到、月結檢查會提醒，匯入後清掉', async () => {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  const year = month.slice(0, 4);
  const save = (key, value) => pool.query('INSERT INTO official_sync_state (syncKey, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [key, value]);
  await pool.query("DELETE FROM official_sync_state WHERE syncKey LIKE 'pending:%' OR syncKey LIKE 'checked:%'");
  const check = async () => (await expectStatus(as('hr', 'GET', `/payroll/checklist?month=${month}`), 200)).items.find((i) => i.key === 'ratesVersion');

  await expectStatus(as('a', 'GET', '/payroll/official-pending'), 403);
  const empty = await expectStatus(as('hr', 'GET', '/payroll/official-pending'), 200);
  assert.deepEqual([empty.rates, empty.brackets, empty.ratesCheckedAt], [[], [], null]);

  // 官方有新版本還沒匯入
  await save('pending:rates', `labor@${year}-01-01;health@${year}-01-01`);
  await save('pending:brackets', `labor@${year}-01-01`);
  const pending = await expectStatus(as('hr', 'GET', '/payroll/official-pending'), 200);
  assert.deepEqual([pending.rates.map((r) => r.id), pending.rates[0].effectiveDate, pending.brackets.map((b) => b.id)], [['labor', 'health'], `${year}-01-01`, ['labor']]);
  assert.ok(pending.rates[0].label.length > 0);
  const flagged = await check();
  assert.ok(flagged.level === 'warn' && flagged.count === 3 && flagged.details.every((d) => d.includes('還沒匯入')));

  // 沒有新版本、但這一年的官方資料還沒確認過（舊費率照用不會報錯）→ 提醒；確認過就不提醒
  await pool.query("DELETE FROM official_sync_state WHERE syncKey LIKE 'pending:%'");
  const unchecked = await check();
  assert.ok(unchecked.count === 1 && unchecked.details[0].includes(`還沒確認 ${year} 年的官方版本`), JSON.stringify(unchecked));
  await save('checked:rates', new Date().toISOString());
  await save('checked:brackets', new Date().toISOString());
  assert.equal((await check()).count, 0, '今年檢查過、沒有新版本 → 不提醒');

  await pool.query("DELETE FROM official_sync_state WHERE syncKey LIKE 'pending:%' OR syncKey LIKE 'checked:%'");
});

test('考勤核對：員工沒寫說明時人資可以直接判定，員工逾期沒確認時人資可以代為完成並標註', async () => {
  const month = '2025-11';
  const eid = who.a.eid;
  const rec = (date, inTime, status = 'normal') => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', ?, ?, ?)", [eid, date, status === 'missing' ? null : inTime, status === 'missing' ? null : '18:00', status]);
  await rec('2025-11-03', '09:30'); await rec('2025-11-04', '09:20'); await rec('2025-11-05', null, 'missing'); await rec('2025-11-06', '09:00');
  const review = (date, body) => as('hr', 'PUT', `/attendance-confirmations/${eid}/explanations/${date}`, body);
  const detail = async () => (await expectStatus(as('hr', 'GET', `/attendance-confirmations/${eid}?month=${month}`), 200));
  const lateOf = async (d) => (await expectStatus(as('hr', 'GET', '/attendance/records?year=2025&month=11'), 200)).find((r) => r.employeeId === eid && String(r.date).slice(0, 10) === d).lateMinutes;

  // 人資直接判定：沒說明可以免計或仍計，沒說明沒有東西可以退回，正常日不能判定
  await expectStatus(review('2025-11-03', { decision: 'returned', note: 'x' }), 404);
  await expectStatus(review('2025-11-06', { decision: 'exempt' }), 400);
  assert.equal(await lateOf('2025-11-03'), 30);
  await expectStatus(review('2025-11-03', { decision: 'exempt', note: '公務外出' }), 200);
  assert.equal(await lateOf('2025-11-03'), 0, '人資判定免計：該日不計遲到');
  let d = await detail();
  const judged = d.days.find((x) => x.date === '2025-11-03').explanation;
  assert.deepEqual([judged.category, judged.status, judged.decision, judged.reviewedBy], ['hr', 'accepted', 'exempt', who.hr.email]);
  await expectStatus(review('2025-11-04', { decision: 'counted' }), 200);

  // 逾期由人資完成：還有異常沒判定不行；判定完才行
  assert.equal(d.overdue, true, '2025-11 早就過了確認期限');
  await expectStatus(as('a', 'POST', `/attendance-confirmations/${eid}/${month}/force-verify`, {}), 403);
  const todo = await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/${month}/force-verify`, {}), 400);
  assert.match(todo.error, /2025-11-05/);
  await expectStatus(review('2025-11-05', { decision: 'counted', note: '缺卡人資確認' }), 200);
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/${month}/verify`), 409, '員工沒確認時，一般的核對完成仍然不行');
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/${month}/force-verify`, { note: '員工多次提醒未確認' }), 200);
  d = await detail();
  assert.deepEqual([d.status, d.forced, d.forceNote, d.verifiedBy], ['verified', true, '員工多次提醒未確認', who.hr.email]);
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/${month}/force-verify`, {}), 409, '已經完成');
  await expectStatus(as('a', 'DELETE', `/my-attendance/${month}/confirm`), 409, '核對完成後員工不能取消');

  // 期限內不能代為完成（當月還沒結束）
  const thisMonth = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/${thisMonth}/force-verify`, {}), 409);

  // 人資代為完成的月份也能重新開放（原本的重新開放規則）
  await expectStatus(as('hr', 'POST', `/attendance-confirmations/${eid}/${month}/reopen`, { note: '重來' }), 200);
  assert.deepEqual([(await detail()).status, (await detail()).forced], ['open', false]);
  await pool.query('DELETE FROM attendance_explanations WHERE employeeId = ?', [eid]);
  await pool.query('DELETE FROM attendance_confirmations WHERE employeeId = ?', [eid]);
  await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date LIKE '2025-11-%'", [eid]);
});

test('考勤紀錄日期範圍：可篩到單日或跨月區間，範圍錯誤與過長會擋下', async () => {
  const eid = who.a.eid;
  const rec = (date) => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', '09:00', '18:00', 'normal')", [eid, date]);
  for (const d of ['2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02', '2026-01-20']) await rec(d);
  const dates = async (qs) => (await expectStatus(as('hr', 'GET', `/attendance/records?year=2026&month=1&${qs}`), 200)).filter((r) => r.employeeId === eid).map((r) => String(r.date).slice(0, 10));

  assert.deepEqual(await dates(''), ['2026-01-01', '2026-01-02', '2026-01-20'], '沒給範圍＝整個月');
  assert.deepEqual(await dates('from=2026-01-02&to=2026-01-02'), ['2026-01-02'], '單日');
  assert.deepEqual(await dates('from=2025-12-31&to=2026-01-02'), ['2025-12-31', '2026-01-01', '2026-01-02'], '跨月區間');
  await expectStatus(as('hr', 'GET', '/attendance/records?year=2026&month=1&from=2026-01-05&to=2026-01-01'), 400);
  await expectStatus(as('hr', 'GET', '/attendance/records?year=2026&month=1&from=2025-01-01&to=2026-01-01'), 400);
  assert.equal((await expectStatus(as('hr', 'GET', '/attendance/records?from=2026-01-01&to=2026-01-31'), 200)).filter((r) => r.employeeId === eid).length, 3, '只給範圍、不給年月也行');

  await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND (date LIKE '2025-12-3%' OR date LIKE '2026-01-%')", [eid]);
});

test('備份紀錄：每天有沒有備份、健康狀態、檔案清單，下載要再驗證身分且只限備份檔名', async () => {
  const run = (kind, ok, hoursAgo, size = null, msg = '測試') => pool.query(
    'INSERT INTO backup_runs (kind, ok, message, sizeBytes, createdAt) VALUES (?, ?, ?, ?, DATE_SUB(NOW(), INTERVAL ? HOUR))', [kind, ok, msg, size, hoursAgo]);
  await pool.query('DELETE FROM backup_runs');
  await pool.query('UPDATE backup_settings SET heartbeatAt = NOW() WHERE id = 1');

  // 權限：只有管理員
  for (const k of ['hr', 'mgr', 'a']) {
    await expectStatus(as(k, 'GET', '/settings/backup/history'), 403);
    await expectStatus(as(k, 'GET', '/settings/backup/summary'), 403);
    await expectStatus(as(k, 'POST', '/settings/backup/files/db-20250101-000000.sql.gz/download', { password: PASSWORD }), 403);
  }

  // 沒有執行紀錄、磁碟上只有 2025 年的範例檔：整體是「已中斷」（太久沒備份），30 天內每天都沒有備份
  let h = await expectStatus(as('admin', 'GET', '/settings/backup/history'), 200);
  assert.equal(h.state, 'down');
  assert.deepEqual(h.problems, ['stale']);
  assert.match(h.lastSuccessAt, /^2025-01-01 /);
  assert.equal(h.days.length, 30);
  assert.ok(h.days.every((d) => d.local.status === 'none'));

  // 最近 3 天成功、其中一天另有一次失敗；40 小時前只有失敗
  await run('local', true, 1, 2048); await run('local', true, 25, 4096); await run('local', false, 26, null, '磁碟已滿'); await run('local', true, 49, 1024); await run('local', false, 100, null, 'x');
  h = await expectStatus(as('admin', 'GET', '/settings/backup/history'), 200);
  assert.equal(h.state, 'ok');
  assert.equal(h.problems.length, 0);
  assert.ok(h.streakDays >= 2, `連續成功天數 ${h.streakDays}`);
  assert.equal(h.days[0].local.status, 'ok');
  assert.equal(h.days[0].local.sizeBytes, 2048);
  assert.equal(Math.max(...h.days.map((d) => d.local.attempts)), 2, '同一天一次失敗一次成功＝這天算成功，顯示兩次嘗試');
  const failedOnly = h.days.find((d) => d.local.status === 'failed');
  assert.equal(failedOnly.local.message, 'x');

  // 備份服務沒心跳：警示；NAS 啟用且連兩天上傳失敗：警示（本機仍正常所以是 warn）
  await pool.query('UPDATE backup_settings SET heartbeatAt = DATE_SUB(NOW(), INTERVAL 10 MINUTE) WHERE id = 1');
  h = await expectStatus(as('admin', 'GET', '/settings/backup/history'), 200);
  assert.deepEqual([h.state, h.problems], ['down', ['workerDown']]);
  await pool.query('UPDATE backup_settings SET heartbeatAt = NOW(), smbEnabled = TRUE WHERE id = 1');
  await run('upload', false, 2, null, 'NAS 連不上');
  h = await expectStatus(as('admin', 'GET', '/settings/backup/history'), 200);
  assert.deepEqual([h.state, h.problems], ['warn', ['uploadFailed']]);
  await pool.query('UPDATE backup_settings SET smbEnabled = FALSE WHERE id = 1');

  // 太久沒成功：只留 40 小時前的成功
  await pool.query('DELETE FROM backup_runs'); await run('local', true, 40, 100);
  h = await expectStatus(as('admin', 'GET', '/settings/backup/history'), 200);
  assert.deepEqual([h.state, h.problems], ['down', ['stale']]);
  assert.equal((await expectStatus(as('admin', 'GET', '/settings/backup/summary'), 200)).state, 'down');

  // 月結檢查多一項「備份」，有問題時是警示
  const check = await expectStatus(as('hr', 'GET', '/payroll/checklist?month=2027-01'), 200);
  const item = check.items.find((i) => i.key === 'backup');
  assert.deepEqual([item.level, item.count], ['warn', 1]);
  await run('local', true, 1, 100);
  assert.equal((await expectStatus(as('hr', 'GET', '/payroll/checklist?month=2027-01'), 200)).items.find((i) => i.key === 'backup').level, 'ok');

  // 主機上實際存在的檔案（測試環境掛了一個範例檔）
  h = await expectStatus(as('admin', 'GET', '/settings/backup/history'), 200);
  const file = h.files.find((f) => f.name === 'db-20250101-000000.sql.gz');
  assert.ok(file && file.kind === 'db' && file.sizeBytes > 0, JSON.stringify(h.files));

  // 下載：要密碼；密碼錯、檔名不對、檔案不存在都不行；成功會留下操作紀錄
  const dl = (token, name, password) => fetch(`http://127.0.0.1:3001/api/settings/backup/files/${name}/download`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ password }) });
  assert.equal((await dl(who.admin.token, file.name, undefined)).status, 403, '沒給密碼');
  assert.equal((await dl(who.admin.token, file.name, 'wrong')).status, 403);
  assert.equal((await dl(who.admin.token, 'passwd', PASSWORD)).status, 400, '不是備份檔名');
  assert.equal((await dl(who.admin.token, '..%2F..%2Fetc%2Fpasswd', PASSWORD)).status, 400, '路徑跳脫');
  assert.equal((await dl(who.admin.token, 'db-19990101-000000.sql.gz', PASSWORD)).status, 404, '檔案不存在（可能已過保留天數）');
  const ok = await dl(who.admin.token, file.name, PASSWORD);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-disposition'), /attachment; filename="db-20250101-000000\.sql\.gz"/);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  const { gunzipSync } = await import('node:zlib');
  assert.equal(gunzipSync(Buffer.from(await ok.arrayBuffer())).toString(), 'hello');
  await sleep(300);
  const rows = (await expectStatus(as('admin', 'GET', '/audit-logs?pageSize=50'), 200)).rows;
  assert.ok(rows.some((r) => r.action === 'POST /settings/backup/files/:name/download'), '下載要留下操作紀錄');
  assert.ok(!JSON.stringify(rows).includes(PASSWORD), '密碼不能進操作紀錄');

  // 密碼錯誤太多次暫時鎖住（用另一位管理員，不影響前面的使用者）
  for (let i = 0; i < 5; i += 1) assert.equal((await dl(who.admin2.token, file.name, `bad${i}`)).status, 403);
  assert.equal((await dl(who.admin2.token, file.name, PASSWORD)).status, 429, '連續錯誤後連正確密碼都先擋');

  await pool.query('DELETE FROM backup_runs');
});

test('今日使用者：記錄每個人今天的使用時間，5 分鐘內算線上，只有管理員看得到', async () => {
  const list = async (qs = '') => expectStatus(as('admin', 'GET', `/settings/online-users${qs}`), 200);

  // 權限
  for (const k of ['hr', 'mgr', 'a']) await expectStatus(as(k, 'GET', '/settings/online-users'), 403);

  // 員工呼叫 API 就會有今天的一筆（同一分鐘內只寫一次，所以前面的測試已經寫過也沒關係）
  await expectStatus(as('a', 'GET', '/auth/me'), 200);
  await sleep(300);
  let r = await list();
  let me = r.people.find((p) => p.username === who.a.email);
  assert.ok(me, JSON.stringify(r.people.map((p) => p.username)));
  assert.equal(me.name, '測試a');
  assert.equal(me.via, 'password');
  assert.match(me.firstSeenAt, /^\d{2}:\d{2}$/);
  assert.equal(r.isToday, true);

  // 最後動作時間：3 分鐘前＝線上，10 分鐘前＝離線
  await pool.query('UPDATE user_activity SET lastSeenAt = DATE_SUB(NOW(), INTERVAL 3 MINUTE) WHERE username = ? AND day = CURDATE()', [who.a.email]);
  assert.equal((await list()).people.find((p) => p.username === who.a.email).online, true);
  await pool.query('UPDATE user_activity SET lastSeenAt = DATE_SUB(NOW(), INTERVAL 10 MINUTE) WHERE username = ? AND day = CURDATE()', [who.a.email]);
  r = await list();
  assert.equal(r.people.find((p) => p.username === who.a.email).online, false);
  assert.equal(r.online, r.people.filter((p) => p.online).length);
  assert.equal(r.total, r.people.length);

  // 過去的日期：沒有「線上」；未來日期、格式錯誤擋下
  await pool.query("DELETE FROM user_activity WHERE day = DATE_SUB(CURDATE(), INTERVAL 3 DAY)");
  await pool.query("INSERT INTO user_activity (userId, day, username, role, firstSeenAt, lastSeenAt, lastIp, via) VALUES (?, DATE_SUB(CURDATE(), INTERVAL 3 DAY), 'old@test.invalid', 'employee', '2026-01-01 09:00:00', '2026-01-01 17:30:00', '10.0.0.9', 'sso')", [who.b.id]);
  r = await list(`?date=${new Date(Date.now() - 3 * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })}`);
  assert.deepEqual([r.isToday, r.online, r.total, r.people[0].via, r.people[0].lastSeenAt, r.people[0].online], [false, 0, 1, 'sso', '17:30', false]);
  await expectStatus(as('admin', 'GET', '/settings/online-users?date=2999-01-01'), 400);
  await expectStatus(as('admin', 'GET', '/settings/online-users?date=oops'), 400);
  await pool.query('DELETE FROM user_activity WHERE day = DATE_SUB(CURDATE(), INTERVAL 3 DAY)');
});

test('以 email 寄送加密 PDF 薪資單：員工自訂密碼、網域限制、測試信、逐人寄送、失敗重寄', async () => {
  const { decryptPassword } = await import('../payslipMail.js');
  const month = '2025-08';
  const [a, b, mgr, mgrB] = [who.a, who.b, who.mgr, who.mgrB];
  const takeMails = async (n) => { for (let i = 0; i < 60 && mails.length < n; i += 1) await sleep(100); await sleep(200); return mails.splice(0); };
  const pdfOf = (mail) => {
    const lines = mail.body.split('\n');
    const at = lines.findIndex((l) => /^Content-Type: application\/pdf/i.test(l));
    assert.ok(at >= 0, '信裡要有 PDF 附件');
    const start = lines.findIndex((l, i) => i > at && l.trim() === '');
    const data = [];
    for (let i = start + 1; i < lines.length && !lines[i].startsWith('--'); i += 1) data.push(lines[i].trim());
    return Buffer.from(data.join(''), 'base64');
  };

  await expectStatus(as('admin', 'PUT', '/settings/notifications', { channel: 'none', notifyIndividuals: true, smtpHost: '127.0.0.1', smtpPort: 2525, smtpFrom: 'hr@test.invalid', smtpAuthMethod: 'basic', smtpPassword: 'top-secret-value' }), 200);
  const rates = { laborRate: 12.5, laborEmploymentRate: 1, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0.445, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
  for (const [k, v] of Object.entries(rates)) await pool.query('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', k, v]);
  for (const p of [a, b, mgr, mgrB]) await pool.query("INSERT IGNORE INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage) VALUES (?, '2025-07-01', 40000, 40100, 40100, 40100)", [p.eid]);
  await pool.query("UPDATE employees SET email = 't07@other.invalid' WHERE employeeId = ?", [b.eid]);   // 網域不在允許清單
  await pool.query("UPDATE employees SET email = '' WHERE employeeId = ?", [mgrB.eid]);                  // 沒有 email
  await expectStatus(as('hr', 'POST', '/payroll/snapshots', { month, employeeIds: [a.eid, b.eid, mgr.eid, mgrB.eid] }), 201);
  await expectStatus(as('hr', 'GET', `/payslip-mail/${month}`), 409, '還沒發布不能寄');
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/lock`), 200);
  await expectStatus(as('hr', 'POST', `/payroll/snapshots/${month}/publish`, {}), 200);
  mails.length = 0;

  // 還沒啟用：不能寄、員工不能設定密碼
  assert.equal((await expectStatus(as('hr', 'GET', `/payslip-mail/${month}`), 200)).enabled, false);
  await expectStatus(as('hr', 'POST', `/payslip-mail/${month}/send`, {}), 409);
  await expectStatus(as('a', 'POST', '/my-payslips/unlock', { password: PASSWORD }), 200);
  await expectStatus(as('a', 'PUT', '/my-payslips/pdf-password', { password: 'Secret-pass1' }), 409);

  // 設定：只有管理員能改；網域格式、啟用前必須有網域
  await expectStatus(as('hr', 'PUT', '/payslip-mail/settings', { enabled: true, allowedDomains: 'test.invalid' }), 403);
  await expectStatus(as('admin', 'PUT', '/payslip-mail/settings', { enabled: true, allowedDomains: '' }), 400);
  await expectStatus(as('admin', 'PUT', '/payslip-mail/settings', { enabled: true, allowedDomains: 'not a domain' }), 400);
  const saved = await expectStatus(as('admin', 'PUT', '/payslip-mail/settings', { enabled: true, allowedDomains: 'Test.Invalid' }), 200);
  assert.deepEqual([saved.enabled, saved.allowedDomains, saved.smtpReady], [true, ['test.invalid'], true]);
  assert.ok(saved.suggestedDomains.some((d) => d.domain === 'test.invalid'));
  await expectStatus(as('a', 'GET', '/payslip-mail/settings'), 403);

  // 員工設定自己的 PDF 密碼：要先驗證身分、規則、保存的是密文
  await expectStatus(as('b', 'PUT', '/my-payslips/pdf-password', { password: 'Secret-pass1' }), 403, '沒驗證身分');
  for (const bad of ['short1A', '12345678', 'has space1', '密碼密碼密碼密碼ab', 'Ab1'.repeat(34)]) await expectStatus(as('a', 'PUT', '/my-payslips/pdf-password', { password: bad }), 400, bad);
  const longPw = ('Ab1!'.repeat(25));   // 100 字元：剛好是上限，要能存、也能還原
  await expectStatus(as('a', 'PUT', '/my-payslips/pdf-password', { password: longPw }), 200);
  assert.equal(decryptPassword((await pool.query('SELECT passwordEnc FROM payslip_pdf_passwords WHERE employeeId = ?', [a.eid]))[0][0].passwordEnc), longPw);
  await expectStatus(as('a', 'PUT', '/my-payslips/pdf-password', { password: 'Secret-pass1' }), 200);
  assert.equal((await expectStatus(as('a', 'GET', '/my-payslips/pdf-password'), 200)).set, true);
  const [[stored]] = await pool.query('SELECT passwordEnc FROM payslip_pdf_passwords WHERE employeeId = ?', [a.eid]);
  assert.ok(!stored.passwordEnc.includes('Secret-pass1'));
  assert.equal(decryptPassword(stored.passwordEnc), 'Secret-pass1');
  await expectStatus(as('b', 'POST', '/my-payslips/unlock', { password: PASSWORD }), 200);
  await expectStatus(as('b', 'PUT', '/my-payslips/pdf-password', { password: 'Secret-pass2' }), 200);

  // 收件名單：可寄、網域不符、沒設密碼、沒有 email
  await expectStatus(as('a', 'GET', `/payslip-mail/${month}`), 403);
  let pv = await expectStatus(as('hr', 'GET', `/payslip-mail/${month}`), 200);
  const stateOf = (id) => pv.rows.find((r) => r.employeeId === id).state;
  assert.deepEqual([stateOf(a.eid), stateOf(b.eid), stateOf(mgr.eid), stateOf(mgrB.eid)], ['ready', 'badDomain', 'noPassword', 'noEmail']);
  assert.deepEqual([pv.enabled, pv.smtpReady, pv.domainsConfigured], [true, true, true]);
  await expectStatus(as('hr', 'GET', '/payslip-mail/2099-01'), 404);

  // 測試信：寄給操作者自己，附件是加密 PDF，密碼只在畫面回應裡、不在信裡
  const test = await expectStatus(as('hr', 'POST', '/payslip-mail/test'), 200);
  assert.equal(test.sentTo, who.hr.email);
  assert.match(test.password, /^Test[0-9a-f]{8}$/);
  const [testMail] = await takeMails(1);
  assert.deepEqual(testMail.to, [who.hr.email]);
  const testPdf = pdfOf(testMail);
  assert.equal(testPdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(testPdf.includes('/Encrypt'));
  assert.ok(!testMail.body.includes(test.password), '密碼不能在信裡');
  assert.equal(test.usedOwnPassword, false);
  // 操作者自己設定過 PDF 密碼：測試信改用那組（回應不再帶密碼）
  await expectStatus(as('hr', 'POST', '/my-payslips/unlock', { password: PASSWORD }), 200);
  await expectStatus(as('hr', 'PUT', '/my-payslips/pdf-password', { password: 'HrOwn-pass-1' }), 200);
  const ownTest = await expectStatus(as('hr', 'POST', '/payslip-mail/test'), 200);
  assert.equal(ownTest.password, null);
  assert.equal(ownTest.usedOwnPassword, true);
  const [ownMail] = await takeMails(1);
  assert.ok(pdfOf(ownMail).includes('/Encrypt'));
  assert.ok(!ownMail.body.includes('HrOwn-pass-1'));
  await expectStatus(as('hr', 'DELETE', '/my-payslips/pdf-password'), 200);

  // 寄送：只寄給可寄的人；信裡沒有密碼；員工的密碼不會出現在信或回應
  const sent = await expectStatus(as('hr', 'POST', `/payslip-mail/${month}/send`, {}), 200);
  assert.deepEqual([sent.queued, sent.skipped], [1, 3]);
  const [mailA] = await takeMails(1);
  assert.deepEqual(mailA.to, [a.email]);
  assert.match(mailA.body, /filename="?payslip-2025-08\.pdf/);
  assert.ok(pdfOf(mailA).includes('/Encrypt'));
  assert.ok(!mailA.body.includes('Secret-pass1'));
  for (let i = 0; i < 30; i += 1) { pv = await expectStatus(as('hr', 'GET', `/payslip-mail/${month}`), 200); if (!pv.running && stateOf(a.eid) === 'sent') break; await sleep(200); }
  assert.equal(stateOf(a.eid), 'sent');
  assert.ok(pv.rows.find((r) => r.employeeId === a.eid).sentAt);
  await expectStatus(as('hr', 'POST', `/payslip-mail/${month}/send`, {}), 400, '已寄出的不會重複寄');
  await expectStatus(as('hr', 'POST', `/payslip-mail/${month}/send`, { employeeIds: [a.eid], resend: true }), 200);
  assert.equal((await takeMails(1)).length, 1, '指定重寄');
  for (let i = 0; i < 30; i += 1) { pv = await expectStatus(as('hr', 'GET', `/payslip-mail/${month}`), 200); if (!pv.running) break; await sleep(200); }
  await expectStatus(as('a', 'POST', `/payslip-mail/${month}/send`, {}), 403);

  // 失敗：郵件伺服器連不上 → 記為失敗並寫原因；恢復後只重寄失敗的
  await expectStatus(as('mgr', 'POST', '/my-payslips/unlock', { password: PASSWORD }), 200);
  await expectStatus(as('mgr', 'PUT', '/my-payslips/pdf-password', { password: 'Secret-pass3' }), 200);
  await pool.query('UPDATE notification_settings SET smtp_port = 1 WHERE id = 1');
  await expectStatus(as('hr', 'POST', `/payslip-mail/${month}/send`, {}), 200);
  for (let i = 0; i < 40; i += 1) { pv = await expectStatus(as('hr', 'GET', `/payslip-mail/${month}`), 200); if (stateOf(mgr.eid) === 'failed' && !pv.running) break; await sleep(200); }
  assert.equal(stateOf(mgr.eid), 'failed');
  assert.ok(pv.rows.find((r) => r.employeeId === mgr.eid).reason);
  await pool.query('UPDATE notification_settings SET smtp_port = 2525 WHERE id = 1');
  assert.equal((await expectStatus(as('hr', 'POST', `/payslip-mail/${month}/send`, {}), 200)).queued, 1);
  const [mailMgr] = await takeMails(1);
  assert.deepEqual(mailMgr.to, [mgr.email]);
  for (let i = 0; i < 30; i += 1) { pv = await expectStatus(as('hr', 'GET', `/payslip-mail/${month}`), 200); if (stateOf(mgr.eid) === 'sent') break; await sleep(200); }
  assert.deepEqual([stateOf(mgr.eid), pv.rows.find((r) => r.employeeId === mgr.eid).attempts], ['sent', 2]);

  // 員工清除自己的密碼
  await expectStatus(as('a', 'DELETE', '/my-payslips/pdf-password'), 200);
  assert.equal((await expectStatus(as('a', 'GET', '/my-payslips/pdf-password'), 200)).set, false);

  // 操作紀錄有留，但沒有密碼
  const audit = JSON.stringify((await expectStatus(as('admin', 'GET', '/audit-logs?pageSize=100'), 200)).rows);
  assert.ok(audit.includes('POST /payslip-mail/:month/send') && audit.includes('PUT /my-payslips/pdf-password'));
  assert.ok(!audit.includes('Secret-pass'));

  await pool.query("UPDATE employees SET email = ? WHERE employeeId = ?", [`${b.eid.toLowerCase()}@test.invalid`, b.eid]);
  await pool.query("UPDATE employees SET email = ? WHERE employeeId = ?", [`${mgrB.eid.toLowerCase()}@test.invalid`, mgrB.eid]);
  await pool.query('DELETE FROM payslip_mail_log'); await pool.query('DELETE FROM payslip_pdf_passwords');
  await pool.query('UPDATE payslip_mail_settings SET enabled = FALSE, allowedDomains = ""');
});

test('Google 單一登入：只接受 Google 簽發、公司網域、信箱已驗證、nonce 吻合的 id_token，並對應既有帳號', async () => {
  const { default: jwt } = await import('jsonwebtoken');
  const crypto = await import('node:crypto');
  const http = await import('node:http');
  const CLIENT_ID = 'test-client.apps.googleusercontent.com';
  const makeKey = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const good = makeKey();
  const other = makeKey();
  const jwk = { ...good.publicKey.export({ format: 'jwk' }), kid: 'test-kid', alg: 'RS256', use: 'sig' };
  const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ keys: [jwk] })); });
  await new Promise((r) => server.listen(2527, '127.0.0.1', r));
  try {
    const sign = (claims = {}, { key = good, kid = 'test-kid', alg = 'RS256', expiresIn = '10m' } = {}) => jwt.sign(
      { iss: 'https://accounts.google.com', aud: CLIENT_ID, email: who.a.email, email_verified: true, hd: 'test.invalid', nonce: 'n-1', ...claims },
      key.privateKey, { algorithm: alg, keyid: kid, expiresIn });
    const login = (idToken, nonce = 'n-1') => call(null, 'POST', '/auth/google/token', { idToken, nonce });
    const fails = async (label, idToken, status, code, nonce) => { const r = await login(idToken, nonce); assert.equal(r.s, status, `${label} ${JSON.stringify(r.d)}`); assert.equal(r.d.code, code, label); assert.ok(!r.d.token); };

    // 狀態：啟用、公司網域
    const st = await expectStatus(call(null, 'GET', '/auth/google/status'), 200);
    assert.deepEqual([st.enabled, st.clientId, st.hostedDomain], [true, CLIENT_ID, 'test.invalid']);

    // 成功：換到系統登入 token，身分是既有帳號、登入方式是 SSO
    const ok = await expectStatus(login(sign()), 200);
    const me = await expectStatus(call(ok.token, 'GET', '/auth/me'), 200);
    assert.equal(me.username ?? me.user?.username, who.a.email);
    const list = await expectStatus(call(ok.token, 'GET', '/my-payslips'), 200);
    assert.equal(list.via, 'sso', '薪資單再驗證要走 SSO 的「30 分鐘內登入過」');
    // 信箱大小寫不影響
    await expectStatus(login(sign({ email: who.a.email.toUpperCase() })), 200);

    // 失敗情境
    await fails('nonce 不符', sign(), 401, 'invalid_state', 'other-nonce');
    await fails('沒有 nonce', sign(), 401, 'invalid_state', '');
    await fails('已過期', sign({}, { expiresIn: -60 }), 401, 'invalid_state');
    await fails('audience 不符', sign({ aud: 'someone-else.apps.googleusercontent.com' }), 401, 'token_exchange_failed');
    await fails('issuer 不符', sign({ iss: 'https://evil.example.com' }), 401, 'token_exchange_failed');
    await fails('別人的金鑰簽的', sign({}, { key: other }), 401, 'token_exchange_failed');
    await fails('找不到金鑰 kid', sign({}, { kid: 'unknown-kid' }), 401, 'token_exchange_failed');
    await fails('不是 id_token', 'abc', 401, 'token_exchange_failed');
    await fails('HS256 偽造', jwt.sign({ iss: 'https://accounts.google.com', aud: CLIENT_ID, email: who.a.email, email_verified: true, hd: 'test.invalid', nonce: 'n-1' }, 'secret', { algorithm: 'HS256', keyid: 'test-kid' }), 401, 'token_exchange_failed');
    await fails('信箱未驗證', sign({ email_verified: false }), 403, 'email_not_verified');
    await fails('個人 Gmail（沒有 hd）', sign({ hd: undefined, email: 'someone@gmail.com' }), 403, 'wrong_domain');
    await fails('其他 Workspace 網域', sign({ hd: 'other.invalid', email: 'x@other.invalid' }), 403, 'wrong_domain');
    await fails('hd 對但信箱是別的網域', sign({ email: 'x@other.invalid' }), 403, 'wrong_domain');
    await fails('沒有這個系統帳號', sign({ email: 'nobody@test.invalid' }), 403, 'no_account');

    // 停用的帳號不能用 Google 登入
    await pool.query('UPDATE users SET active = FALSE WHERE username = ?', [who.b.email]);
    await fails('帳號已停用', sign({ email: who.b.email }), 403, 'no_account');
    await pool.query('UPDATE users SET active = TRUE WHERE username = ?', [who.b.email]);

    // 操作紀錄：成功與失敗都有
    const rows = (await expectStatus(as('admin', 'GET', '/audit-logs?category=login&pageSize=100'), 200)).rows;
    assert.ok(rows.some((r) => r.action === 'login_sso_success' && /Google/.test(r.summary)));
    assert.ok(rows.some((r) => r.action === 'login_sso_failed' && /Google/.test(r.summary)));
  } finally { await new Promise((r) => server.close(r)); }
});

test('門禁匯入：欄位辨識、清理、員工對應、來源保護、重複匯入、手動修改與鎖定不覆蓋，結果與筋斗雲匯入一致', async () => {
  const sheet = (rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '報表'); return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }); };
  const post = async (path, buffer, fields = {}, who2 = 'hr') => {
    const form = new FormData();
    form.append('file', new Blob([buffer]), 'door.xlsx');
    for (const [k, v] of Object.entries(fields)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
    const res = await fetch(`http://127.0.0.1:3001/api${path}`, { method: 'POST', headers: { Authorization: `Bearer ${who[who2].token}` }, body: form });
    return { s: res.status, d: await res.json() };
  };
  const door = (rows, fields) => post('/attendance/door-import', sheet(rows), fields);
  const header = [' 序 號 ', ' 門 別 ', ' 狀 態 ', ' 員 編 ', ' 姓 名 ', ' 部 門 ', ' 日期 ', ' 時間 '];
  const row = (id, name, date, time, status = '指紋辨識正確', doorName = '大門') => ['1', doorName, status, id, name, '部門', date, time];
  const mk = async (id, name, source = 'import') => pool.query("INSERT INTO employees (name, employeeId, department, position, email, joinDate, active, attendanceSource) VALUES (?, ?, '部門', 'x', ?, '2020-01-01', TRUE, ?)", [name, id, `door${id}@test.invalid`, source]);
  const IDS = "'70001','70002','70003','70004','70005','70006','70011','70012'";
  await pool.query(`DELETE FROM attendance_records WHERE employeeId IN (${IDS})`);
  await pool.query(`DELETE FROM employees WHERE employeeId IN (${IDS})`);
  for (const [id, name] of [['70001', '範例甲'], ['70002', '範例乙'], ['70003', '範例丙']]) await mk(id, name);
  await mk('70004', '範例丁', 'system'); await mk('70005', '範例戊', 'none'); await mk('70006', '範例己', 'import');
  await pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status, source) VALUES ('70006', '2025-04-07', '09:00:00', '18:00:00', '09:00:00', '18:00:00', 'normal', 'import')");
  const records = async (id) => (await pool.query("SELECT DATE_FORMAT(date, '%Y-%m-%d') d, clockIn, clockOut, status, source, shiftStart FROM attendance_records WHERE employeeId = ? ORDER BY date", [id]))[0];

  const rows = [
    row('0070001', '範例甲', '2025/04/07', '08:55:00'), row('0070001', '範例甲', '2025/04/07', '08:55:00'), row('0070001', '範例甲', '2025/04/07', '18:05:10'),
    row('0070001', '範例甲', '2025/04/08', '09:30:00'),
    row('0070001', '範例甲', '2025/04/09', '08:00:00', '指紋辨識失敗'),
    row('0070002', '範例乙', '2025/04/07', '10:20:00'), row('0070002', '範例乙', '2025/04/07', '19:00:00'),
    row('0099999', '路人', '2025/04/07', '09:00:00'),                      // 對不上
    row('0070002', '另一人', '2025/04/07', '09:00:00'), row('0070002', '另一人', '2025/04/07', '18:00:00'),   // 員編對得上、姓名不同
    row('5555', '範例丙', '2025/04/07', '09:05:00'), row('5555', '範例丙', '2025/04/07', '18:00:00'),        // 員編不同、姓名唯一
    row('0070004', '範例丁', '2025/04/07', '09:00:00'), row('0070005', '範例戊', '2025/04/07', '09:00:00'), row('0070006', '範例己', '2025/04/08', '09:00:00'),
    row('', '', '2025/04/07', '09:00:00'), row('0070001', '範例甲', '壞日期', '09:00:00'),
  ];

  // 權限與範本
  await expectStatus(as('a', 'GET', '/attendance/door-import/settings'), 403);
  assert.equal((await post('/attendance/door-import', sheet([header, row('0070001', '範例甲', '2025/04/07', '09:00:00')]), {}, 'a')).s, 403);
  const tpl = await fetch('http://127.0.0.1:3001/api/attendance/door-import/template', { headers: { Authorization: `Bearer ${who.hr.token}` } });
  assert.equal(tpl.status, 200);
  assert.equal(Buffer.from(await tpl.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  const noFile = await fetch('http://127.0.0.1:3001/api/attendance/door-import', { method: 'POST', headers: { Authorization: `Bearer ${who.hr.token}` }, body: new FormData() });
  assert.equal(noFile.status, 400);
  assert.equal((await post('/attendance/door-import', Buffer.from('not a sheet'), {})).s, 400);

  // 預覽：自動辨識欄位、清理、對應；預設不改來源，所以來源是外部匯入的員工要先勾選才會收
  let p = await expectStatus(door([header, ...rows]), 200);
  assert.deepEqual(p.mapping, { employeeNo: '員編', name: '姓名', date: '日期', time: '時間', door: '門別', status: '狀態' });
  assert.equal(p.dryRun, true);
  assert.deepEqual([p.rows.filteredStatus, p.rows.invalidCount, p.rows.blank], [1, 2, 0]);
  assert.equal(p.rows.mergedDuplicates, 1, '同一秒重複的刷卡');
  assert.deepEqual(p.statuses.map((s) => [s.value, s.included]), [['指紋辨識正確', true], ['指紋辨識失敗', false]]);
  assert.deepEqual(p.employees.unmatched.map((u) => [u.externalId, u.reason]).sort(), [['0070002', 'nameMismatch'], ['0099999', 'notFound']]);
  assert.equal(p.employees.matched, 6);
  assert.equal(p.employees.viaName, 1);
  assert.deepEqual(p.employees.conflicts.map((c) => [c.employeeId, c.reason]).sort(), [['70001', 'needSwitch'], ['70002', 'needSwitch'], ['70003', 'needSwitch'], ['70004', 'system'], ['70005', 'none'], ['70006', 'hasImportData']]);
  assert.equal(p.days.total, 0);
  assert.equal((await records('70001')).length, 0, '預覽不寫入');
  assert.equal((await pool.query('SELECT COUNT(*) n FROM door_punches'))[0][0].n, 0);

  p = await expectStatus(door([header, ...rows], { switchSource: '1' }), 200);
  assert.deepEqual([p.employees.eligible, p.days.total, p.days.normal, p.days.missing], [3, 4, 3, 1]);
  assert.deepEqual(p.sample.filter((d) => d.employeeId === '70001').map((d) => [d.date, d.clockIn, d.clockOut, d.status, d.shiftStart]), [['2025-04-07', '08:55:00', '18:05:10', 'normal', '09:00:00'], ['2025-04-08', '09:30:00', null, 'missing', '09:00:00']]);

  // 寫入：員工改成門禁來源、考勤與刷卡紀錄、自動記住依姓名對應的員工、匯入紀錄
  const applied = await expectStatus(door([header, ...rows], { dryRun: '0', switchSource: '1' }), 200);
  assert.equal(applied.dryRun, false);
  assert.deepEqual(await records('70001'), [
    { d: '2025-04-07', clockIn: '08:55:00', clockOut: '18:05:10', status: 'normal', source: 'door', shiftStart: '09:00:00' },
    { d: '2025-04-08', clockIn: '09:30:00', clockOut: null, status: 'missing', source: 'door', shiftStart: '09:00:00' }]);
  assert.equal((await pool.query("SELECT attendanceSource s FROM employees WHERE employeeId = '70001'"))[0][0].s, 'door');
  assert.equal((await pool.query("SELECT attendanceSource s FROM employees WHERE employeeId = '70004'"))[0][0].s, 'system', '來源是系統打卡的不動');
  assert.equal((await records('70004')).length + (await records('70005')).length, 0);
  assert.equal((await records('70006'))[0].source, 'import', '有筋斗雲考勤資料的不覆蓋');
  const punchCount = (await pool.query('SELECT COUNT(*) n FROM door_punches'))[0][0].n;
  assert.equal(punchCount, 7);
  const aliases = await expectStatus(as('hr', 'GET', '/attendance/door-import/aliases'), 200);
  assert.deepEqual(aliases.map((a) => [a.externalId, a.employeeId]), [['5555', '70003']]);
  const logs = await expectStatus(as('hr', 'GET', '/import-logs'), 200);
  assert.ok(logs.some((l) => l.kind === 'door' && l.fileName === 'door.xlsx'));
  // 設定記住了：下次不傳欄位對應也能用
  assert.equal((await expectStatus(as('hr', 'GET', '/attendance/door-import/settings'), 200)).mapping.employeeNo, '員編');

  // 重複匯入同一份檔案：結果相同、不會重複
  const again = await expectStatus(door([header, ...rows], { dryRun: '0', switchSource: '1' }), 200);
  assert.equal(again.newPunches, 0);
  assert.equal((await pool.query('SELECT COUNT(*) n FROM door_punches'))[0][0].n, punchCount);
  assert.equal((await records('70001')).length, 2);

  // 人資指定對應：員編對得上但姓名不同，指定後這些刷卡算給範例乙；之後記住
  const withAlias = await expectStatus(door([header, ...rows], { dryRun: '0', switchSource: '1', aliases: [{ externalId: '0070002', externalName: '另一人', employeeId: '70002' }] }), 200);
  assert.deepEqual(withAlias.employees.unmatched.map((u) => u.externalId), ['0099999']);
  assert.deepEqual((await records('70002')).map((r) => [r.d, r.clockIn, r.clockOut]), [['2025-04-07', '09:00:00', '19:00:00']], '範例乙當天最早 09:00（姓名不同那筆）、最晚 19:00');
  const bad = await door([header, ...rows], { aliases: [{ externalId: 'x', employeeId: 'NOPE' }] });
  assert.equal(bad.s, 400);
  const remembered = await expectStatus(door([header, ...rows], {}), 200);
  assert.deepEqual(remembered.employees.unmatched.map((u) => u.externalId), ['0099999'], '下次不用再指定');
  const aliasRows = await expectStatus(as('hr', 'GET', '/attendance/door-import/aliases'), 200);
  await expectStatus(as('hr', 'DELETE', `/attendance/door-import/aliases/${aliasRows.find((a) => a.externalId === '0070002').id}`), 200);
  await expectStatus(as('hr', 'DELETE', '/attendance/door-import/aliases/999999'), 404);

  // 規則：只收指定的狀態、指定的門、關閉依姓名對應
  const onlyFail = await expectStatus(door([header, ...rows], { rules: { statusInclude: ['指紋辨識失敗'] } }), 200);
  assert.equal(onlyFail.rows.used, 1);
  const doorRows = [header, row('0070001', '範例甲', '2025/04/10', '08:00:00', '指紋辨識正確', '後門'), row('0070001', '範例甲', '2025/04/10', '18:00:00', '指紋辨識正確', '大門')];
  const doorFilter = await expectStatus(door(doorRows, { rules: { doorsInclude: ['大門'] } }), 200);
  assert.deepEqual([doorFilter.rows.filteredDoor, doorFilter.rows.used], [1, 1]);
  const noName = await expectStatus(door([header, row('6666', '範例丙', '2025/04/12', '09:00:00')], { rules: { matchByName: false } }), 200);
  assert.deepEqual(noName.employees.unmatched.map((u) => u.externalId), ['6666'], '關閉依姓名對應時，員編不同就對不上');

  // 手動修改過的日期不會被覆蓋
  await pool.query("UPDATE attendance_records SET clockIn = '10:00:00', manualEdited = TRUE WHERE employeeId = '70001' AND date = '2025-04-07'");
  const edited = await expectStatus(door([header, ...rows], { dryRun: '0', switchSource: '1' }), 200);
  assert.equal(edited.days.skippedEdited, 1);
  assert.equal((await records('70001'))[0].clockIn, '10:00:00');

  // 已鎖定的薪資月份不能被覆蓋
  await pool.query("INSERT INTO payroll_snapshots (month, status, periodStart, periodEnd) VALUES ('2024-11', 'locked', '2024-10-26', '2024-11-25')");
  const locked = await expectStatus(door([header, row('0070001', '範例甲', '2024/11/05', '09:00:00'), row('0070001', '範例甲', '2024/11/05', '18:00:00')], { dryRun: '0' }), 200);
  assert.deepEqual([locked.days.skippedLocked, locked.days.total], [1, 0]);
  assert.equal((await records('70001')).some((r) => r.d === '2024-11-05'), false);
  await pool.query("DELETE FROM payroll_snapshots WHERE month = '2024-11'");

  // 筋斗雲匯入不會碰門禁來源的員工
  await pool.query("UPDATE employees SET attendanceAccount = 'EXT-DOOR1' WHERE employeeId = '70001'");
  const extHeader = ['部門', '人員帳號', '人員姓名', '出勤日期', '出勤時段', '打卡時間', '考勤地點名稱', '打卡地址', '打卡照片', '打卡說明', '異常', '備註'];
  const ext = await post('/attendance/import', sheet([extHeader, ['部', 'EXT-DOOR1', 'x', '2025-04-07', '09:00-18:00', '簽到：09:00', '', '', '', '', '', ''], ['部', 'EXT-DOOR1', 'x', '2025-04-07', '09:00-18:00', '簽退：18:00', '', '', '', '', '', '']]), {});
  assert.equal(ext.s, 200);
  assert.deepEqual(ext.d.skippedSystemEmployees, ['70001']);
  assert.equal((await records('70001'))[0].source, 'door');

  // 來源不同、同樣的時間：遲到、早退的結果必須一樣（筋斗雲匯入 vs 門禁匯入）
  await mk('70011', '對照甲', 'import'); await mk('70012', '對照乙', 'import');
  await pool.query("UPDATE employees SET attendanceAccount = 'EXT-CMP' WHERE employeeId = '70011'");
  const extCmp = await post('/attendance/import', sheet([extHeader,
    ['部', 'EXT-CMP', 'x', '2025-04-14', '09:00-18:00', '簽到：10:20', '', '', '', '', '', ''], ['部', 'EXT-CMP', 'x', '2025-04-14', '09:00-18:00', '簽退：17:30', '', '', '', '', '', ''],
    ['部', 'EXT-CMP', 'x', '2025-04-15', '09:00-18:00', '簽到：08:50', '', '', '', '', '', ''], ['部', 'EXT-CMP', 'x', '2025-04-15', '09:00-18:00', '簽退：18:10', '', '', '', '', '', '']]), {});
  assert.equal(extCmp.s, 200);
  await expectStatus(door([header, row('70012', '對照乙', '2025/04/14', '10:20:00'), row('70012', '對照乙', '2025/04/14', '17:30:00'), row('70012', '對照乙', '2025/04/15', '08:50:00'), row('70012', '對照乙', '2025/04/15', '18:10:00')], { dryRun: '0', switchSource: '1' }), 200);
  const lateOf = async (id) => (await expectStatus(as('hr', 'GET', `/attendance/records?year=2025&month=4&employeeId=${id}`), 200)).map((r) => [String(r.date).slice(0, 10), r.clockIn, r.clockOut, r.status, r.lateMinutes, r.earlyMinutes, r.isLate, r.isEarlyLeave]);
  const viaExt = await lateOf('70011'); const viaDoor = await lateOf('70012');
  assert.equal(viaExt.length, 2);
  assert.deepEqual(viaDoor, viaExt, '同樣的上下班時間，兩種來源算出的遲到早退要完全相同');
  assert.ok(viaDoor[0][4] > 0 && viaDoor[0][5] > 0, '這組資料確實有遲到也有早退，比較才有意義');

  // 月結檢查：門禁來源的在職員工這個計薪區間完全沒有考勤，會提醒
  const check = await expectStatus(as('hr', 'GET', '/payroll/checklist?month=2025-06'), 200);
  const item = check.items.find((i) => i.key === 'doorCoverage');
  assert.equal(item.level, 'warn');
  assert.ok(item.details.some((d) => d.includes('範例甲')));

  await pool.query(`DELETE FROM attendance_records WHERE employeeId IN (${IDS})`);
  await pool.query(`DELETE FROM employees WHERE employeeId IN (${IDS})`);
  await pool.query('DELETE FROM door_punches'); await pool.query('DELETE FROM door_aliases'); await pool.query("DELETE FROM import_logs WHERE kind = 'door'");
  await pool.query('UPDATE door_import_settings SET mapping = NULL, rules = NULL WHERE id = 1');
});

test('考勤匯入範例檔：逐日總表與考勤紀錄明細兩種範例都能下載，明細範例能被原本的筋斗雲匯入正確辨識與解析', async () => {
  const { isAttendanceDetail, parseAttendanceDetail } = await import('../externalParsers.js');
  const get = async (path, token = who.hr.token) => fetch(`http://127.0.0.1:3001/api${path}`, { headers: { Authorization: `Bearer ${token}` } });
  // 原本的逐日總表範例不變
  const legacy = await get('/attendance/import-template');
  assert.equal(legacy.status, 200);
  const legacyBuf = Buffer.from(await legacy.arrayBuffer());
  assert.equal(isAttendanceDetail(legacyBuf), false, '逐日總表不是明細格式');
  assert.equal(XLSX.read(legacyBuf, { type: 'buffer' }).Sheets['考勤紀錄範例']['A1'].v, '部門');

  // 新增的明細範例：欄位與筋斗雲匯出一致，原本的解析器認得，且每天最早簽到、最晚簽退
  const detail = await get('/attendance/import-detail-template');
  assert.equal(detail.status, 200);
  assert.match(detail.headers.get('content-disposition'), /attendance-detail-import-template\.xlsx/);
  const buf = Buffer.from(await detail.arrayBuffer());
  assert.equal(isAttendanceDetail(buf), true);
  const header = XLSX.utils.sheet_to_json(XLSX.read(buf, { type: 'buffer' }).Sheets['考勤紀錄明細範例'], { header: 1 })[0];
  assert.deepEqual(header, ['部門', '人員帳號', '人員姓名', '出勤日期', '出勤時段', '打卡時間', '考勤地點名稱', '打卡地址', '打卡照片', '打卡說明', '異常', '備註']);
  const days = parseAttendanceDetail(buf);
  assert.deepEqual(days.map((d) => [d.account, d.date, d.shiftStart, d.shiftEnd, d.clockIn, d.clockOut, d.status]), [
    ['employee01', '2026-01-05', '09:00', '18:00', '08:55', '18:03', 'normal'],
    ['employee01', '2026-01-06', '09:00', '18:00', '09:12', '18:00', 'normal'],
    ['employee02', '2026-01-05', '09:00', '18:00', '09:00', '17:40', 'normal']]);
  assert.equal(days[2].clockInLocation, '範例客戶公司');
  assert.equal((await get('/attendance/import-detail-template', who.a.token)).status, 403);

  // 用範例檔實際匯入（預覽）：帳號對得上就能辨識，不用指定年度
  await pool.query("UPDATE employees SET attendanceAccount = 'employee01', attendanceSource = 'import', attendanceSourceSince = NULL WHERE employeeId = ?", [who.a.eid]);
  const form = new FormData();
  form.append('file', new Blob([buf]), 'detail.xlsx');
  form.append('dryRun', '1');
  const res = await fetch('http://127.0.0.1:3001/api/attendance/import', { method: 'POST', headers: { Authorization: `Bearer ${who.hr.token}` }, body: form });
  assert.equal(res.status, 200);
  const preview = await res.json();
  assert.equal(preview.total, 3);
  assert.deepEqual(preview.unmatchedAccounts, ['employee02']);
  await pool.query('UPDATE employees SET attendanceAccount = NULL WHERE employeeId = ?', [who.a.eid]);
});

test('通用匯入（請假、加班、已用結餘）：預覽不寫入、寫入走系統核准邏輯、重複不會重複、整批還原與衝突、鎖定月份不能還原', async () => {
  const sheet = (rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'x'); return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }); };
  const post = async (path, rows, fields = {}, who2 = 'hr') => {
    const form = new FormData();
    form.append('file', new Blob([sheet(rows)]), 'data.xlsx');
    for (const [k, v] of Object.entries(fields)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
    const res = await fetch(`http://127.0.0.1:3001/api${path}`, { method: 'POST', headers: { Authorization: `Bearer ${who[who2].token}` }, body: form });
    return { s: res.status, d: await res.json() };
  };
  const imp = (kind, rows, fields, who2) => post(`/imports/${kind}`, rows, fields, who2);
  const IDS = "'71001','71002','71003'";
  const clean = async () => {
    await pool.query(`DELETE FROM import_batch_items`); await pool.query("DELETE FROM import_logs WHERE kind IN ('leave','overtime','balance','door')");
    await pool.query(`DELETE FROM comp_time_grants WHERE employeeId IN (${IDS})`);
    await pool.query(`DELETE FROM leave_applications WHERE employeeId IN (${IDS})`); await pool.query(`DELETE FROM overtime_applications WHERE employeeId IN (${IDS})`);
    await pool.query(`DELETE FROM leave_periods WHERE employeeId IN (${IDS})`); await pool.query(`DELETE FROM leave_used_base WHERE employeeId IN (${IDS})`);
    await pool.query(`DELETE FROM attendance_records WHERE employeeId IN (${IDS})`); await pool.query(`DELETE FROM door_punches`);
    await pool.query(`DELETE FROM leave_balances WHERE employeeId IN (${IDS})`); await pool.query(`DELETE FROM employees WHERE employeeId IN (${IDS})`);
    await pool.query("DELETE FROM payroll_snapshots WHERE month = '2025-05'");
  };
  await clean();
  for (const [id, name, join] of [['71001', '範例子', '2022-03-01'], ['71002', '範例丑', '2020-01-01'], ['71003', '範例寅', '2020-01-01']]) {
    await pool.query("INSERT INTO employees (name, employeeId, department, position, email, joinDate, active, attendanceSource) VALUES (?, ?, '部門', 'x', ?, ?, TRUE, 'import')", [name, id, `gen${id}@test.invalid`, join]);
    await pool.query('INSERT IGNORE INTO leave_balances (employeeId) VALUES (?)', [id]);
  }
  const leaveRows = (rows) => [['員編', '姓名', '假別', '開始日期', '結束日期', '開始時間', '結束時間', '天數', '事由', '狀態'], ...rows];
  const usedOf = async (id) => Number((await pool.query('SELECT usedDays FROM leave_periods WHERE employeeId = ? ORDER BY periodStart DESC LIMIT 1', [id]))[0][0]?.usedDays ?? 0);

  // 範本與權限
  for (const kind of ['leave', 'overtime', 'balance']) {
    const r = await fetch(`http://127.0.0.1:3001/api/imports/${kind}/template`, { headers: { Authorization: `Bearer ${who.hr.token}` } });
    assert.equal(r.status, 200);
    assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  }
  assert.equal((await fetch('http://127.0.0.1:3001/api/imports/nope/template', { headers: { Authorization: `Bearer ${who.hr.token}` } })).status, 404);
  assert.equal((await imp('leave', leaveRows([['71001', '範例子', '特休', '2025/05/05', '2025/05/06', '', '', 2, '旅遊', '已核准']]), {}, 'a')).s, 403);
  assert.equal((await imp('balance', [['員編', '假別', '已用天數'], ['71001', '特休', 1]], {}, 'mgr')).s, 403, '已用／結餘只有人資與管理員');
  assert.equal((await post('/imports/leave', [['x'], [1]])).s, 400);

  // ---- 請假 ----
  const rows = leaveRows([
    ['71001', '範例子', '特休', '2025/05/05', '2025/05/06', '', '', 2, '旅遊', '已核准'],
    ['71001', '範例子', '事假', '2025/05/12', '2025/05/12', '09:00', '13:00', 0.5, '私事', ''],
    ['71002', '範例丑', '病假', '2025/05/08', '', '', '', '', '就醫', '已核准'],            // 單日沒填天數＝1 天
    ['71002', '範例丑', '外星假', '2025/05/09', '', '', '', 1, '', ''],
    ['71002', '範例丑', '特休', '2025/05/20', '2025/05/22', '', '', '', '', ''],            // 多天沒填天數
    ['71001', '範例子', '事假', '2025/05/13', '', '', '', 1, '', '審核中'],
    ['99999', '路人', '事假', '2025/05/14', '', '', '', 1, '', ''],
  ]);
  let p = await expectStatus(imp('leave', rows), 200);
  assert.deepEqual([p.dryRun, p.imported, p.existing], [true, 3, 0]);
  assert.deepEqual(p.unmatchedTypes, ['外星假']);
  assert.deepEqual(p.skippedStatus, { 審核中: 1 });
  assert.equal(p.failed.length, 1);
  assert.deepEqual(p.employees.unmatched.map((u) => u.externalId), ['99999']);
  assert.equal((await pool.query(`SELECT COUNT(*) n FROM leave_applications WHERE employeeId IN (${IDS})`))[0][0].n, 0, '預覽不寫入');

  const applied = await expectStatus(imp('leave', rows, { dryRun: '0' }), 200);
  assert.deepEqual([applied.imported, applied.dryRun], [3, false]);
  const apps = (await pool.query(`SELECT employeeId, status, source, days, importId, DATE_FORMAT(startDate, '%Y-%m-%d') d FROM leave_applications WHERE employeeId IN (${IDS}) ORDER BY startDate`))[0];
  assert.deepEqual(apps.map((a) => [a.employeeId, a.d, a.status, a.source, Number(a.days), a.importId === applied.logId]), [['71001', '2025-05-05', 'approved', 'import', 2, true], ['71002', '2025-05-08', 'approved', 'import', 1, true], ['71001', '2025-05-12', 'approved', 'import', 0.5, true]]);
  assert.equal(await usedOf('71001'), 2, '特休核准後照系統邏輯計入已用');
  assert.equal((await imp('leave', rows, { dryRun: '0' })).d.imported, 0, '同一份檔案重複匯入不會重複');
  assert.equal((await imp('leave', rows)).d.existing, 3);

  // 員工對應：指定後記住
  const withAlias = await expectStatus(imp('leave', [...rows, ['99999', '路人', '事假', '2025/05/14', '', '', '', 1, '', '']], { dryRun: '0', aliases: [{ externalId: '99999', externalName: '路人', employeeId: '71003' }] }), 200);
  assert.equal(withAlias.imported, 1);
  assert.equal((await pool.query("SELECT COUNT(*) n FROM leave_applications WHERE employeeId = '71003'"))[0][0].n, 1);

  // 批次列表與明細
  const list = await expectStatus(as('hr', 'GET', '/import-batches?kind=leave'), 200);
  assert.ok(list.total >= 2 && list.rows.every((r) => r.kind === 'leave'));
  const batch = await expectStatus(as('hr', 'GET', `/import-batches/${applied.logId}`), 200);
  assert.deepEqual([batch.revertable, batch.revertedAt, batch.items.leave], [true, null, 3]);
  await expectStatus(as('hr', 'GET', '/import-batches/999999'), 404);
  await expectStatus(as('a', 'GET', '/import-batches'), 403);

  // 整批還原：只有人資與管理員；鎖定月份不能還原；還原後請假刪除、特休已用退回
  await expectStatus(as('mgr', 'POST', `/import-batches/${applied.logId}/revert`), 403);
  await pool.query("INSERT INTO payroll_snapshots (month, status, periodStart, periodEnd) VALUES ('2025-05', 'locked', '2025-04-26', '2025-05-25')");
  const blocked = await expectStatus(as('hr', 'POST', `/import-batches/${applied.logId}/revert`), 409);
  assert.match(blocked.error, /2025-05/);
  assert.equal((await pool.query(`SELECT COUNT(*) n FROM leave_applications WHERE importId = ${applied.logId}`))[0][0].n, 3, '被擋下時什麼都沒動');
  await pool.query("DELETE FROM payroll_snapshots WHERE month = '2025-05'");
  const rev = await expectStatus(as('hr', 'POST', `/import-batches/${applied.logId}/revert`), 200);
  assert.deepEqual([rev.done, rev.reverted, rev.conflictCount], [true, 3, 0]);
  assert.equal((await pool.query(`SELECT COUNT(*) n FROM leave_applications WHERE importId = ${applied.logId}`))[0][0].n, 0);
  assert.equal(await usedOf('71001'), 0, '特休已用退回');
  await expectStatus(as('hr', 'POST', `/import-batches/${applied.logId}/revert`), 409);
  assert.ok((await expectStatus(as('hr', 'GET', `/import-batches/${applied.logId}`), 200)).revertedAt);
  assert.equal((await pool.query("SELECT COUNT(*) n FROM leave_applications WHERE employeeId = '71003'"))[0][0].n, 1, '別批匯入的不受影響');

  // ---- 加班 ----
  const otHeader = ['員編', '姓名', '日期', '開始時間', '結束時間', '時數', '補償方式', '日別', '事由', '狀態'];
  const otRows = [otHeader, ['71001', '範例子', '2025/05/07', '18:30', '20:30', '', '加班費', '平日', '趕工', '已核准'], ['71002', '範例丑', '2025/05/10', '09:00', '13:00', 4, '補休', '休息日', '支援', '']];
  assert.deepEqual((({ imported, existing }) => [imported, existing])((await imp('overtime', otRows)).d), [2, 0]);
  const ot = await expectStatus(imp('overtime', otRows, { dryRun: '0' }), 200);
  assert.equal(ot.imported, 2);
  const otApps = (await pool.query(`SELECT employeeId, status, compensationType, hours, source, importId FROM overtime_applications WHERE employeeId IN (${IDS}) ORDER BY date`))[0];
  assert.deepEqual(otApps.map((o) => [o.employeeId, o.status, o.compensationType, Number(o.hours), o.source, o.importId === ot.logId]), [['71001', 'approved', 'pay', 2, 'import', true], ['71002', 'approved', 'comp', 4, 'import', true]]);
  assert.equal(Number((await pool.query("SELECT hours FROM comp_time_grants WHERE employeeId = '71002'"))[0][0].hours), 4, '換補休的加班核准後開立補休額度');
  assert.equal((await imp('overtime', otRows, { dryRun: '0' })).d.imported, 0);
  // 補休已被使用就不能還原：列為衝突，其他還是還原
  await pool.query("UPDATE comp_time_grants SET usedHours = 1 WHERE employeeId = '71002'");
  const otRev = await expectStatus(as('hr', 'POST', `/import-batches/${ot.logId}/revert`), 200);
  assert.deepEqual([otRev.done, otRev.reverted, otRev.conflictCount], [false, 1, 1]);
  assert.match(otRev.conflicts[0].reason, /補休已被請假使用/);
  assert.equal((await expectStatus(as('hr', 'GET', `/import-batches/${ot.logId}`), 200)).revertedAt, null, '有衝突就還沒算還原完成');
  await pool.query("UPDATE comp_time_grants SET usedHours = 0 WHERE employeeId = '71002'");
  assert.equal((await expectStatus(as('hr', 'POST', `/import-batches/${ot.logId}/revert`), 200)).done, true, '排除衝突後再還原一次即可');
  assert.equal((await pool.query(`SELECT COUNT(*) n FROM overtime_applications WHERE importId = ${ot.logId}`))[0][0].n, 0);

  // ---- 已用／結餘 ----
  const year = Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 4));
  const balRows = [['員編', '姓名', '假別', '已用天數', '補休結餘', '應休畢期限'], ['71001', '範例子', '特休', 3.5, '', ''], ['71001', '範例子', '事假', 2, '', ''], ['71001', '範例子', '病假', 1, '', ''],
    ['71002', '範例丑', '補休', '', 8, '2099/06/30'], ['71002', '範例丑', '補休', 2, '', ''], ['71002', '範例丑', '喪假', 1, '', '']];
  const bp = await expectStatus(imp('balance', balRows), 200);
  assert.deepEqual([bp.imported, bp.failed.length], [4, 2], '補休已用與沒有每年上限的假別會失敗');
  const bal = await expectStatus(imp('balance', balRows, { dryRun: '0' }), 200);
  assert.equal(bal.imported, 4);
  const period = (await pool.query("SELECT usedDays, usedBaseDays FROM leave_periods WHERE employeeId = '71001' ORDER BY periodStart DESC LIMIT 1"))[0][0];
  assert.deepEqual([Number(period.usedDays), Number(period.usedBaseDays)], [3.5, 3.5]);
  assert.equal(Number((await pool.query('SELECT baseDays FROM leave_used_base WHERE employeeId = ? AND year = ?', ['71001', year]))[0][0].baseDays), 2);
  const sick = (await pool.query("SELECT sickLeaveBase b, sickLeaveBaseYear y FROM leave_balances WHERE employeeId = '71001'"))[0][0];
  assert.deepEqual([Number(sick.b), Number(sick.y)], [1, year]);
  assert.equal(Number((await pool.query("SELECT hours FROM comp_time_grants WHERE employeeId = '71002'"))[0][0].hours), 8);
  assert.ok((await pool.query("SELECT COUNT(*) n FROM leave_adjustment_logs WHERE employeeId = '71001'"))[0][0].n >= 3, '也會留下假期異動記錄');
  // 之後有人又調整特休已用：那一筆列為衝突，其他照還原
  await pool.query("UPDATE leave_periods SET usedDays = 5 WHERE employeeId = '71001'");
  const balRev = await expectStatus(as('hr', 'POST', `/import-batches/${bal.logId}/revert`), 200);
  assert.deepEqual([balRev.done, balRev.reverted, balRev.conflictCount], [false, 3, 1]);
  assert.match(balRev.conflicts[0].reason, /特休已用天數在匯入後又被調整/);
  assert.equal((await pool.query('SELECT COUNT(*) n FROM leave_used_base WHERE employeeId = ?', ['71001']))[0][0].n, 0);
  assert.equal((await pool.query("SELECT COUNT(*) n FROM comp_time_grants WHERE employeeId = '71002'"))[0][0].n, 0);
  await pool.query("UPDATE leave_periods SET usedDays = 3.5 WHERE employeeId = '71001'");
  assert.equal((await expectStatus(as('hr', 'POST', `/import-batches/${bal.logId}/revert`), 200)).done, true);
  assert.equal(await usedOf('71001'), 0);

  // ---- 門禁考勤的還原：新建的天刪除、覆蓋的天還原成原本的、來源改回、刷卡紀錄刪除；之後又被手動改過的不動 ----
  await pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status, source) VALUES ('71003', '2025-04-07', '09:00:00', '18:00:00', '08:30:00', '17:30:00', 'normal', 'system')");
  const doorHeader = ['員編', '姓名', '日期', '時間'];
  const doorRows = [doorHeader, ['71003', '範例寅', '2025/04/07', '09:05:00'], ['71003', '範例寅', '2025/04/07', '18:10:00'], ['71003', '範例寅', '2025/04/08', '09:00:00'], ['71003', '範例寅', '2025/04/08', '18:00:00']];
  const door = await expectStatus(post('/attendance/door-import', doorRows, { dryRun: '0', switchSource: '1' }), 200);
  assert.equal(door.days.total, 2);
  const door71003 = async () => (await pool.query("SELECT DATE_FORMAT(date, '%Y-%m-%d') d, clockIn, source FROM attendance_records WHERE employeeId = '71003' ORDER BY date"))[0];
  assert.deepEqual(await door71003(), [{ d: '2025-04-07', clockIn: '09:05:00', source: 'door' }, { d: '2025-04-08', clockIn: '09:00:00', source: 'door' }]);
  await pool.query("UPDATE attendance_records SET clockIn = '10:00:00', manualEdited = TRUE WHERE employeeId = '71003' AND date = '2025-04-08'");
  const doorRev = await expectStatus(as('hr', 'POST', `/import-batches/${door.logId}/revert`), 200);
  assert.deepEqual([doorRev.done, doorRev.reverted, doorRev.conflictCount], [false, 1, 1]);
  assert.deepEqual(await door71003(), [{ d: '2025-04-07', clockIn: '08:30:00', source: 'system' }, { d: '2025-04-08', clockIn: '10:00:00', source: 'door' }], '覆蓋的那天還原成原本的；後來手動修改的不動');
  assert.equal((await pool.query('SELECT COUNT(*) n FROM door_punches'))[0][0].n, 0);
  assert.equal((await pool.query("SELECT attendanceSource s FROM employees WHERE employeeId = '71003'"))[0][0].s, 'door', '還有門禁來源的考勤時，來源不改回');
  await pool.query("DELETE FROM attendance_records WHERE employeeId = '71003' AND date = '2025-04-08'");
  assert.equal((await expectStatus(as('hr', 'POST', `/import-batches/${door.logId}/revert`), 200)).reverted, 0);

  // 外勤筋斗雲的匯入紀錄只顯示，不能還原
  await pool.query("INSERT INTO import_logs (kind, fileName, actor, total, imported, skipped) VALUES ('leave', 'ext.xls', 'x', 1, 1, 0)");
  const extId = (await pool.query("SELECT id FROM import_logs WHERE fileName = 'ext.xls'"))[0][0].id;
  assert.equal((await expectStatus(as('hr', 'GET', `/import-batches/${extId}`), 200)).revertable, false);
  assert.match((await expectStatus(as('hr', 'POST', `/import-batches/${extId}/revert`), 400)).error, /筋斗雲/);
  await pool.query("DELETE FROM import_logs WHERE fileName = 'ext.xls'");

  await clean();
  await pool.query('DELETE FROM door_aliases');
});

test('彈性工時（指定人員）：規則設定與驗證、指定人員、考勤判定與固定班別不同、其他人完全不受影響', async () => {
  const flex = who.a; const fixed = who.mgr;
  const oldGrace = (await pool.query('SELECT lateGraceMinutes g FROM payroll_settings WHERE id = 1'))[0][0]?.g ?? 0;
  await pool.query('UPDATE payroll_settings SET lateGraceMinutes = 0 WHERE id = 1');
  await pool.query('UPDATE employees SET flexTime = FALSE');

  // 權限與預設值
  for (const k of ['a', 'mgr']) { await expectStatus(as(k, 'GET', '/attendance/flex-settings'), 403); await expectStatus(as(k, 'PUT', '/attendance/flex-employees', { employeeIds: [flex.eid], enabled: true }), 403); }
  let s = await expectStatus(as('hr', 'GET', '/attendance/flex-settings'), 200);
  assert.deepEqual([s.earliest, s.latest, s.requiredMinutes, s.breakMinutes], ['08:00', '10:00', 480, 90]);
  assert.ok(s.employees.length >= 2 && s.employees.every((e) => e.flexTime === false));

  // 驗證
  const put = (body) => as('hr', 'PUT', '/attendance/flex-settings', body);
  const base = { earliest: '08:00', latest: '10:00', requiredMinutes: 480, breakMinutes: 90 };
  await expectStatus(put({ ...base, earliest: '8點' }), 400);
  await expectStatus(put({ ...base, earliest: '10:00', latest: '08:00' }), 400);
  await expectStatus(put({ ...base, requiredMinutes: 30 }), 400);
  await expectStatus(put({ ...base, breakMinutes: 300 }), 400);
  await expectStatus(put({ ...base, latest: '15:00' }), 400);   // 15:00 + 8 小時 + 90 分超過 24:00
  assert.deepEqual((await expectStatus(put(base), 200)).requiredMinutes, 480);
  await expectStatus(as('hr', 'PUT', '/attendance/flex-employees', { employeeIds: [], enabled: true }), 400);

  // 同樣的打卡時間：指定彈性的人與固定班別的人判定不同
  const dates = ['2025-04-21', '2025-04-22', '2025-04-23'];
  const punches = [['09:50:00', '18:00:00'], ['07:40:00', '17:30:00'], ['10:30:00', '19:30:00']];
  for (const p of [flex, fixed]) {
    await pool.query('DELETE FROM attendance_records WHERE employeeId = ?', [p.eid]);
    for (const [i, d] of dates.entries()) await pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status, source) VALUES (?, ?, '09:00:00', '18:00:00', ?, ?, 'normal', 'system')", [p.eid, d, punches[i][0], punches[i][1]]);
  }
  const eval_ = async (p) => (await expectStatus(as('hr', 'GET', `/attendance/records?year=2025&month=4&employeeId=${p.eid}`), 200)).map((r) => [r.lateMinutes, r.earlyMinutes, r.flexShort]);
  assert.deepEqual(await eval_(flex), [[50, 0, false], [0, 30, false], [90, 0, false]], '還沒指定彈性：固定班別判定');
  assert.deepEqual((await expectStatus(as('hr', 'PUT', '/attendance/flex-employees', { employeeIds: [flex.eid], enabled: true }), 200)).updated, 1);
  assert.deepEqual(await eval_(flex), [[0, 80, true], [0, 0, true], [30, 0, true]], '指定彈性後：09:50 到工時不足 80 分、07:40 到不算早退、10:30 到遲到 30 分');
  assert.deepEqual(await eval_(fixed), [[50, 0, false], [0, 30, false], [90, 0, false]], '沒指定的人完全不變');
  s = await expectStatus(as('hr', 'GET', '/attendance/flex-settings'), 200);
  assert.deepEqual(s.employees.filter((e) => e.flexTime).map((e) => e.employeeId), [flex.eid]);
  const withHours = (await expectStatus(as('hr', 'GET', `/attendance/records?year=2025&month=4&employeeId=${flex.eid}`), 200))[0];
  assert.deepEqual([withHours.workedMinutes, withHours.requiredMinutes, withHours.flexTime], [400, 480, true]);

  // 考勤確認：工時不足以「早退」類異常列出，並標示是彈性工時
  const conf = await expectStatus(as('hr', 'GET', `/attendance-confirmations/${flex.eid}?month=2025-04`), 200);
  const d1 = conf.days.find((d) => d.date === '2025-04-21');
  assert.deepEqual([d1.kinds, d1.flex, d1.earlyMinutes], [['early'], true, 80]);
  assert.deepEqual(conf.days.find((d) => d.date === '2025-04-22').kinds, []);

  // 規則改了立刻生效：最晚改成 09:30，10:30 到變成遲到 60 分
  await expectStatus(put({ ...base, latest: '09:30' }), 200);
  assert.equal((await eval_(flex))[2][0], 60);
  await expectStatus(put(base), 200);

  // 取消指定：回到固定班別
  await expectStatus(as('hr', 'PUT', '/attendance/flex-employees', { employeeIds: [flex.eid], enabled: false }), 200);
  assert.deepEqual(await eval_(flex), [[50, 0, false], [0, 30, false], [90, 0, false]]);

  await pool.query('DELETE FROM attendance_records WHERE employeeId IN (?, ?)', [flex.eid, fixed.eid]);
  await pool.query('UPDATE payroll_settings SET lateGraceMinutes = ? WHERE id = 1', [oldGrace]);
  await pool.query('UPDATE employees SET flexTime = FALSE');
});

test('登入帳號簡稱：可輸入完整 Email 或 @ 前面的部分；重複簡稱、停用帳號、萬用字元都不會誤登入，鎖定與紀錄用正式帳號', async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const mk = (username, active = true) => pool.query('INSERT INTO users (username, password_hash, role, employee_id, active, mustChangePassword) VALUES (?, ?, ?, NULL, ?, FALSE)', [username, hash, 'employee', active]);
  const login = (username, password = PASSWORD) => call(null, 'POST', '/auth/login', { username, password });
  const names = ['dup1@a.invalid', 'dup1@b.invalid', 'off1@test.invalid', 'lock1@test.invalid', 'solo1@test.invalid'];
  await pool.query('DELETE FROM users WHERE username IN (?)', [names]);
  for (const n of names) await mk(n, n !== 'off1@test.invalid');

  // 完整 Email 照舊；簡稱（不分大小寫、前後空白）也可以，登入後的帳號是正式帳號
  const full = await expectStatus(login(who.a.email), 200);
  const short = await expectStatus(login(who.a.email.split('@')[0]), 200);
  assert.equal(short.user.username, who.a.email);
  assert.equal(short.user.id, full.user.id);
  assert.equal((await expectStatus(login(`  ${who.a.email.split('@')[0].toUpperCase()}  `), 200)).user.id, full.user.id);
  assert.equal((await expectStatus(login('solo1'), 200)).user.username, 'solo1@test.invalid');
  // 簡稱登入的 token 就是一般的登入 token
  const me = await expectStatus(call(short.token, 'GET', '/auth/me'), 200);
  assert.equal(me.username ?? me.user?.username, who.a.email);

  // 簡稱對不上就是一般的登入失敗（訊息不洩漏原因）
  for (const bad of ['dup1', 'off1', 'nobody', 't0_', '%', '_', 't06@wrong.invalid', 'dup1@']) {
    const r = await login(bad);
    assert.equal(r.s, 401, bad);
    assert.equal(r.d.error, '帳號或密碼錯誤', bad);
  }
  // 重複的簡稱，完整 Email 仍然可以登入；停用帳號用完整 Email 也不行
  await expectStatus(login('dup1@a.invalid'), 200);
  await expectStatus(login('dup1@b.invalid'), 200);
  assert.equal((await login('off1@test.invalid')).s, 401);
  // 密碼錯誤照樣失敗
  assert.equal((await login('solo1', 'wrong-password')).s, 401);
  assert.equal((await login('solo1@', PASSWORD)).s, 401);

  // 完整帳號永遠優先：admin 這種沒有 @ 的帳號不受影響
  await pool.query("DELETE FROM users WHERE username = 'solo2'");
  await mk('solo2');
  assert.equal((await expectStatus(login('solo2'), 200)).user.username, 'solo2');
  await pool.query("DELETE FROM users WHERE username = 'solo2'");

  // 用簡稱與完整 Email 輪流猜密碼，共用同一份失敗次數：5 次後兩種寫法都被鎖
  for (let i = 0; i < 3; i += 1) assert.equal((await login('lock1', `wrong${i}`)).s, 401);
  for (let i = 0; i < 2; i += 1) assert.equal((await login('lock1@test.invalid', `wrong${i}`)).s, 401);
  assert.equal((await login('lock1@test.invalid')).s, 429, '完整 Email 被鎖');
  assert.equal((await login('lock1')).s, 429, '簡稱也被鎖');

  // 操作紀錄記的是正式帳號
  const rows = (await expectStatus(as('admin', 'GET', '/audit-logs?category=login&pageSize=100'), 200)).rows;
  assert.ok(rows.some((r) => r.action === 'login_success' && r.actorUsername === 'solo1@test.invalid'), JSON.stringify(rows.slice(0, 3)));
  assert.ok(!rows.some((r) => r.actorUsername === 'solo1' || r.actorUsername === 'lock1'), '紀錄不會出現簡稱');

  await pool.query('DELETE FROM users WHERE username IN (?)', [names]);
});

test('登入簡稱（管理員替帳號設定）：可以用簡稱登入、各種衝突都擋下、優先順序、停用或清除後失效、留下紀錄', async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const mk = async (username, active = true) => (await pool.query('INSERT INTO users (username, password_hash, role, employee_id, active, mustChangePassword) VALUES (?, ?, ?, NULL, ?, FALSE)', [username, hash, 'employee', active]))[0].insertId;
  const login = (username, password = PASSWORD) => call(null, 'POST', '/auth/login', { username, password });
  const names = ['monica.lu@alias.invalid', 'monica.chen@alias.invalid', 'jay@alias.invalid', 'off@alias.invalid', 'kate@alias.invalid', 'kate@other.invalid', 'plain'];
  await pool.query('DELETE FROM users WHERE username IN (?)', [names]);
  const monica = await mk('monica.lu@alias.invalid'); const chen = await mk('monica.chen@alias.invalid'); const jay = await mk('jay@alias.invalid');
  const off = await mk('off@alias.invalid', false); await mk('kate@alias.invalid'); await mk('kate@other.invalid'); const plain = await mk('plain');
  const setAlias = (id, alias, who2 = 'admin') => as(who2, 'PUT', `/accounts/${id}/login-alias`, { alias });

  // 權限
  for (const k of ['hr', 'mgr', 'a']) await expectStatus(setAlias(monica, 'monica', k), 403);
  await expectStatus(setAlias(999999, 'x1'), 404);

  // 格式：太短、太長、含 @、含空白、符號、中文、不是英數字開頭
  for (const bad of ['m', 'a'.repeat(31), 'mo@nica', 'mo nica', 'mo!nica', '莫妮卡', '.monica', '-monica', '_monica']) await expectStatus(setAlias(monica, bad), 400, bad);

  // 設定：只想用 monica（@ 前面是 monica.lu，簡稱 monica 本來登入不了）
  assert.equal((await login('monica')).s, 401, '還沒設定前，monica 登入不了');
  assert.equal((await expectStatus(setAlias(monica, '  Monica '), 200)).loginAlias, 'monica', '前後空白與大小寫會整理成小寫');
  const m = await expectStatus(login('monica'), 200);
  assert.equal(m.user.username, 'monica.lu@alias.invalid');
  assert.equal((await expectStatus(login('MONICA'), 200)).user.id, m.user.id);
  await expectStatus(login('monica.lu@alias.invalid'), 200);          // 完整 Email 照舊
  await expectStatus(login('monica.lu'), 200);                        // @ 前面的部分也照舊
  assert.equal((await login('monica', 'wrong-password')).s, 401);
  assert.equal((await expectStatus(as('admin', 'GET', '/accounts'), 200)).find((a) => a.id === monica).loginAlias, 'monica');
  assert.equal((await expectStatus(setAlias(monica, 'monica'), 200)).message, '沒有變更');

  // 衝突：與別人的簡稱、別人的完整帳號、別人 Email @ 前面的部分都不行；自己的 @ 前面可以（沒有意義但無害）
  assert.match((await expectStatus(setAlias(jay, 'monica'), 409)).error, /已經被其他帳號使用/);
  assert.match((await expectStatus(setAlias(jay, 'plain'), 409)).error, /完整帳號相同/);
  assert.match((await expectStatus(setAlias(jay, 'monica.chen'), 409)).error, /monica\.chen@alias\.invalid/);
  await expectStatus(setAlias(jay, 'jay'), 200);
  await expectStatus(setAlias(jay, null), 200);

  // 優先順序：簡稱 > @ 前面的部分。kate 在兩個網域都有（簡稱重複）；替其中一位設簡稱 kate 後，簡稱只對到他
  assert.equal((await login('kate')).s, 401, '兩位 kate：簡稱對不上');
  const kates = (await pool.query("SELECT id FROM users WHERE username = 'kate@alias.invalid'"))[0][0].id;
  assert.match((await expectStatus(setAlias(kates, 'kate'), 409)).error, /kate@other\.invalid/, '另一位 kate 的 @ 前面也是 kate，不能設成簡稱');

  // 簡稱優先於別人的「@ 前面」：chen 的簡稱設成 monica2；之後 jay 的簡稱不能是 monica2
  await expectStatus(setAlias(chen, 'monica2'), 200);
  assert.equal((await expectStatus(login('monica2'), 200)).user.username, 'monica.chen@alias.invalid');

  // 停用的帳號：簡稱失效（完整 Email 也不行）；清除後簡稱失效，完整帳號仍可用
  await expectStatus(setAlias(off, 'offline'), 200);
  assert.equal((await login('offline')).s, 401);
  assert.equal((await login('off@alias.invalid')).s, 401);
  await expectStatus(setAlias(monica, ''), 200);
  assert.equal((await login('monica')).s, 401);
  await expectStatus(login('monica.lu@alias.invalid'), 200);

  // 沒有 @ 的帳號也能設簡稱；萬用字元不會誤對
  await expectStatus(setAlias(plain, 'plain-user'), 200);
  assert.equal((await expectStatus(login('plain-user'), 200)).user.username, 'plain');
  assert.equal((await login('pl%')).s, 401, '%  不是萬用字元');

  // （失敗鎖定與簡稱共用同一份計數，已在上一個測試驗證；這裡不再重複，避免超過整套測試共用的單一 IP 失敗上限）

  // 異動記錄
  const audit = (await expectStatus(as('admin', 'GET', '/accounts/audit?q=monica'), 200)).rows.filter((r) => r.action === 'login_alias');
  assert.ok(audit.some((r) => r.targetUsername === 'monica.lu@alias.invalid' && r.beforeValue === null && r.afterValue === 'monica'));
  assert.ok(audit.some((r) => r.targetUsername === 'monica.lu@alias.invalid' && r.beforeValue === 'monica' && r.afterValue === null));
  const opLog = JSON.stringify((await expectStatus(as('admin', 'GET', '/audit-logs?pageSize=100'), 200)).rows);
  assert.ok(opLog.includes('PUT /accounts/:id/login-alias'));

  await pool.query('DELETE FROM users WHERE username IN (?)', [names]);
});

test('員工列表：人資看得到薪資與投保摘要（含是否完整），主管看不到', async () => {
  const eid = who.a.eid;
  const find = async (role) => (await expectStatus(as(role, 'GET', '/employees'), 200)).find((e) => e.employeeId === eid);
  await pool.query('DELETE FROM employee_compensation WHERE employeeId = ?', [eid]);
  assert.equal((await find('hr')).compSummary.status, 'none', '沒有薪資紀錄');

  await pool.query('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage) VALUES (?, ?, ?, ?, ?, NULL)', [eid, '2024-01-01', 40000, 40100, 40100]);
  const incomplete = (await find('hr')).compSummary;
  assert.equal(incomplete.status, 'incomplete', '缺勞退提繳工資');
  assert.equal(incomplete.monthlySalary, 40000);
  assert.equal(incomplete.pensionWage, null);

  await pool.query('UPDATE employee_compensation SET pensionWage = 40100 WHERE employeeId = ?', [eid]);
  assert.equal((await find('hr')).compSummary.status, 'ok');

  // 未來才生效的紀錄不算目前的
  await pool.query('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary) VALUES (?, ?, ?)', [eid, '2099-01-01', 99999]);
  assert.equal((await find('hr')).compSummary.monthlySalary, 40000);

  assert.equal((await find('mgr')).compSummary, undefined, '主管看不到薪資摘要');
  await pool.query('DELETE FROM employee_compensation WHERE employeeId = ?', [eid]);
});

test('合約與證照：只有人資與管理員、驗證、狀態、已處理與刪除', async () => {
  const day = (offset) => new Date(Date.now() + offset * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
  const body = (over = {}) => ({ employeeId: who.a.eid, docType: 'contract', title: '定期契約', startDate: day(-300), endDate: day(20), remindDaysBefore: 30, ...over });

  for (const k of ['a', 'mgr']) {
    await expectStatus(as(k, 'GET', '/employee-documents'), 403, k);
    await expectStatus(as(k, 'POST', '/employee-documents', body()), 403, k);
  }
  const bad = (over, msg) => expectStatus(as('hr', 'POST', '/employee-documents', body(over)), 400, msg);
  await bad({ docType: 'xxx' }, '類型');
  await bad({ title: '  ' }, '名稱');
  await bad({ endDate: '2027-02-30' }, '不存在的日期');
  await bad({ endDate: day(5), startDate: day(10) }, '起始晚於到期');
  await bad({ remindDaysBefore: -1 }, '提醒天數');
  await expectStatus(as('hr', 'POST', '/employee-documents', body({ employeeId: 'NOPE' })), 404);

  const soon = await expectStatus(as('hr', 'POST', '/employee-documents', body()), 201);
  const ok = await expectStatus(as('hr', 'POST', '/employee-documents', body({ title: '遠期', endDate: day(200) })), 201);
  const late = await expectStatus(as('hr', 'POST', '/employee-documents', body({ title: '逾期', endDate: day(-3) })), 201);
  assert.deepEqual([soon.state, ok.state, late.state], ['soon', 'ok', 'expired']);
  assert.equal(soon.daysLeft, 20);

  let summary = await expectStatus(as('admin', 'GET', '/employee-documents/summary'), 200);
  assert.equal(summary.expired >= 1 && summary.soon >= 1, true);
  assert.deepEqual(summary.items.map((i) => i.state).every((st) => st === 'expired' || st === 'soon'), true);

  const filtered = await expectStatus(as('hr', 'GET', `/employee-documents?employeeId=${who.a.eid}&type=contract`), 200);
  assert.equal(filtered.length, 3);
  assert.equal((await expectStatus(as('hr', 'GET', '/employee-documents?type=license'), 200)).filter((r) => r.employeeId === who.a.eid).length, 0);

  // 標記已處理後不再算提醒；取消後回來
  const done = await expectStatus(as('hr', 'POST', `/employee-documents/${late.id}/resolve`, { note: '已續約' }), 200);
  assert.equal(done.state, 'done');
  assert.equal(done.resolveNote, '已續約');
  summary = await expectStatus(as('hr', 'GET', '/employee-documents/summary'), 200);
  assert.equal(summary.items.some((i) => i.id === late.id), false);
  assert.equal((await expectStatus(as('hr', 'POST', `/employee-documents/${late.id}/reopen`), 200)).state, 'expired');

  // 離職員工的文件不進儀表板摘要
  await pool.query('UPDATE employees SET active = FALSE WHERE employeeId = ?', [who.a.eid]);
  summary = await expectStatus(as('hr', 'GET', '/employee-documents/summary'), 200);
  assert.equal(summary.items.some((i) => i.employeeId === who.a.eid), false);
  await pool.query('UPDATE employees SET active = TRUE WHERE employeeId = ?', [who.a.eid]);

  // 操作紀錄有寫入
  const logs = JSON.stringify((await expectStatus(as('admin', 'GET', '/audit-logs?pageSize=100'), 200)).rows);
  assert.ok(logs.includes('POST /employee-documents'));

  await expectStatus(as('hr', 'DELETE', `/employee-documents/${soon.id}`), 200);
  await expectStatus(as('hr', 'DELETE', `/employee-documents/${soon.id}`), 404);
  await pool.query('DELETE FROM employee_documents WHERE employeeId = ?', [who.a.eid]);
});

test('合約與證照：附件權限與操作紀錄、改到期日會重置提醒', async () => {
  const day = (offset) => new Date(Date.now() + offset * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
  const doc = await expectStatus(as('hr', 'POST', '/employee-documents', { employeeId: who.a.eid, docType: 'license', title: '專業證照', endDate: day(10), remindDaysBefore: 30 }), 201);
  const upload = async (token, name = '證照.pdf', type = 'application/pdf') => {
    const form = new FormData();
    form.append('file', new Blob(['%PDF-1.4 test'], { type }), name);
    const res = await fetch(`http://127.0.0.1:3001/api/employee-documents/${doc.id}/attachment`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    return { s: res.status, d: await res.json().catch(() => null) };
  };
  assert.equal((await upload(who.a.token)).s, 403);
  assert.equal((await upload(who.mgr.token)).s, 403);
  assert.equal((await upload(who.hr.token, 'x.exe', 'application/x-msdownload')).s, 400);
  const up = await upload(who.hr.token);
  assert.equal(up.s, 200);
  assert.equal(up.d.hasAttachment, true);
  assert.equal(up.d.attachmentName, '證照.pdf');

  for (const k of ['a', 'mgr']) assert.equal((await fetch(`http://127.0.0.1:3001/api/employee-documents/${doc.id}/attachment`, { headers: { Authorization: `Bearer ${who[k].token}` } })).status, 403);
  const dl = await fetch(`http://127.0.0.1:3001/api/employee-documents/${doc.id}/attachment`, { headers: { Authorization: `Bearer ${who.hr.token}` } });
  assert.equal(dl.status, 200);
  assert.match(await dl.text(), /%PDF-1.4 test/);
  await sleep(300);
  const logs = JSON.stringify((await expectStatus(as('admin', 'GET', '/audit-logs?pageSize=100'), 200)).rows);
  assert.ok(logs.includes('GET /employee-documents/:id/attachment'), '下載附件會寫入操作紀錄');

  // 提醒：進入提醒期通知一次；改到期日後重置
  mails.length = 0;
  await pool.query('UPDATE employee_documents SET notifyEmployee = TRUE WHERE id = ?', [doc.id]);
  const first = await checkDocumentReminders(pool);
  assert.ok(first.reminded >= 1);
  await sleep(400);
  assert.ok(mails.some((m) => m.to.includes(who.a.email)), '勾選通知本人時寄給員工');
  assert.equal((await checkDocumentReminders(pool)).reminded, 0, '同一份不重複提醒');
  await expectStatus(as('hr', 'PUT', `/employee-documents/${doc.id}`, { employeeId: who.a.eid, docType: 'license', title: '專業證照', endDate: day(15), remindDaysBefore: 30 }), 200);
  assert.ok((await checkDocumentReminders(pool)).reminded >= 1, '改了到期日就重新提醒');

  // 逾期未處理再通知一次，之後不再重複
  await pool.query('UPDATE employee_documents SET endDate = ? WHERE id = ?', [day(-2), doc.id]);
  assert.ok((await checkDocumentReminders(pool)).expired >= 1);
  assert.equal((await checkDocumentReminders(pool)).expired, 0);

  // 試用期提醒直屬主管
  await pool.query('UPDATE employees SET managerEmployeeId = ? WHERE employeeId = ?', [who.mgr.eid, who.a.eid]);
  const probation = await expectStatus(as('hr', 'POST', '/employee-documents', { employeeId: who.a.eid, docType: 'probation', title: '試用期', endDate: day(7), remindDaysBefore: 14 }), 201);
  mails.length = 0;
  await checkDocumentReminders(pool);
  await sleep(400);
  assert.ok(mails.some((m) => m.to.includes(who.mgr.email)), '試用期提醒直屬主管');

  await expectStatus(as('hr', 'DELETE', `/employee-documents/${doc.id}`), 200);
  await expectStatus(as('hr', 'DELETE', `/employee-documents/${probation.id}`), 200);
  await pool.query('UPDATE employees SET managerEmployeeId = NULL WHERE employeeId = ?', [who.a.eid]);
  mails.length = 0;
});

test('到離職清單：權限、範本驗證、依範本產生、負責人解析、完成與略過、逾期提醒、復職', async () => {
  const day = (offset) => new Date(Date.now() + offset * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
  await pool.query('DELETE FROM checklist_templates');

  for (const k of ['a', 'mgr']) {
    await expectStatus(as(k, 'GET', '/checklist-templates'), 403, k);
    await expectStatus(as(k, 'GET', '/checklists'), 403, k);
    await expectStatus(as(k, 'POST', '/checklists/generate', { employeeId: who.a.eid, kind: 'onboarding' }), 403, k);
  }
  const item = (over = {}) => ({ title: '項目', assigneeType: 'hr', dueOffsetDays: 0, ...over });
  const bad = (over, label) => expectStatus(as('hr', 'POST', '/checklist-templates', { kind: 'onboarding', name: '範本', items: [item()], ...over }), 400, label);
  await bad({ kind: 'x' }, '類型');
  await bad({ name: ' ' }, '名稱');
  await bad({ items: [] }, '沒有項目');
  await bad({ items: [item({ title: '' })] }, '項目名稱');
  await bad({ items: [item({ assigneeType: 'boss' })] }, '負責人類型');
  await bad({ items: [item({ assigneeType: 'person' })] }, '沒指定人');
  await bad({ items: [item({ dueOffsetDays: 999 })] }, '天數');
  await bad({ items: [item({ actionLink: 'https://evil.example' })] }, '外部連結');

  // 預設範本只補上沒有的類型
  const defaults = await expectStatus(as('hr', 'POST', '/checklist-templates/defaults'), 201);
  assert.equal(defaults.length, 2);
  await expectStatus(as('hr', 'POST', '/checklist-templates/defaults'), 409);
  // 只給 TB 部門的額外範本：TA 的員工不該套到
  await expectStatus(as('hr', 'POST', '/checklist-templates', { kind: 'onboarding', name: '只給 TB', department: 'TB', items: [item({ title: 'TB 專屬' })] }), 201);

  // 新增員工（最近到職）→ 自動產生到職清單；主管是 mgr
  const body = { name: '清單新人', employeeId: 'T90', department: 'TA', position: 'x', email: 't90@test.invalid', joinDate: day(3), managerEmployeeId: who.mgr.eid };
  await expectStatus(as('hr', 'POST', '/employees', body), 200);
  const runs = await expectStatus(as('hr', 'GET', '/checklists?employeeId=T90'), 200);
  assert.equal(runs.length, 1);
  const run = runs[0];
  assert.equal(run.kind, 'onboarding');
  assert.equal(run.tasks.some((t) => t.title === 'TB 專屬'), false, '部門不符的範本不套用');
  assert.equal(run.total, 8);
  const byTitle = (title) => run.tasks.find((t) => t.title === title);
  assert.equal(byTitle('設定薪資與投保資料').dueDate, day(3), '期限＝到職日＋0');
  assert.equal(byTitle('建立登入帳號並交給員工臨時密碼').dueDate, day(2), '到職前一天');
  assert.equal(byTitle('準備電腦、門禁卡與座位').assigneeEmployeeId, who.mgr.eid, '直屬主管');
  assert.equal(byTitle('閱讀並同意公司規定').assigneeEmployeeId, 'T90', '員工本人');
  assert.equal(byTitle('設定薪資與投保資料').assigneeEmployeeId, null, '人資型沒有指定的人');
  await expectStatus(as('hr', 'POST', '/checklists/generate', { employeeId: 'T90', kind: 'onboarding' }), 409);

  // 負責人只能處理自己的；不能略過
  const mine = await expectStatus(as('mgr', 'GET', '/my-tasks'), 200);
  assert.deepEqual(mine.map((t) => t.title).sort(), ['安排新人訓練與帶領人', '準備電腦、門禁卡與座位']);
  const hrTask = byTitle('設定薪資與投保資料');
  const mgrTask = byTitle('準備電腦、門禁卡與座位');
  await expectStatus(as('a', 'PUT', `/checklist-tasks/${mgrTask.id}/status`, { status: 'done' }), 403, '別人');
  await expectStatus(as('mgr', 'PUT', `/checklist-tasks/${hrTask.id}/status`, { status: 'done' }), 403, '人資的項目');
  await expectStatus(as('mgr', 'PUT', `/checklist-tasks/${mgrTask.id}/status`, { status: 'skipped' }), 403, '不能略過');
  const done = await expectStatus(as('mgr', 'PUT', `/checklist-tasks/${mgrTask.id}/status`, { status: 'done', note: '已備妥' }), 200);
  assert.equal(done.status, 'done');
  assert.equal((await expectStatus(as('mgr', 'GET', '/my-tasks'), 200)).length, 1);
  assert.equal((await expectStatus(as('hr', 'PUT', `/checklist-tasks/${hrTask.id}/status`, { status: 'skipped' }), 200)).status, 'skipped');
  await expectStatus(as('hr', 'PUT', `/checklist-tasks/${hrTask.id}/status`, { status: 'open' }), 200);

  // 手動加項目、摘要
  const extra = await expectStatus(as('hr', 'POST', `/checklists/${run.batchId}/tasks`, { title: '臨時：拍大頭照', assigneeType: 'hr', dueDate: day(1) }), 201);
  assert.equal(extra.employeeId, 'T90');
  await expectStatus(as('hr', 'POST', `/checklists/${run.batchId}/tasks`, { title: '', assigneeType: 'hr', dueDate: day(1) }), 400);
  const summary = await expectStatus(as('hr', 'GET', '/checklists/summary'), 200);
  assert.ok(summary.open >= 1);

  // 逾期：通知一次
  await pool.query('UPDATE employee_tasks SET dueDate = ? WHERE id = ?', [day(-2), mgrTask.id]);
  await pool.query("UPDATE employee_tasks SET status = 'open', doneAt = NULL WHERE id = ?", [mgrTask.id]);
  mails.length = 0;
  assert.ok((await checkChecklistOverdue(pool)).notified >= 1);
  await sleep(400);
  assert.ok(mails.some((m) => m.to.includes(who.mgr.email)), '逾期通知負責人');
  assert.equal((await checkChecklistOverdue(pool)).notified, 0, '同一項只通知一次');
  assert.equal((await expectStatus(as('hr', 'GET', '/checklists?employeeId=T90'), 200))[0].overdue, 1);

  // 離職 → 離職清單（期限相對離職日）；復職 → 進行中的離職項目略過
  const [[emp]] = await pool.query("SELECT id FROM employees WHERE employeeId = 'T90'");
  await expectStatus(as('hr', 'PUT', `/employees/${emp.id}/terminate`, { terminationDate: day(10), terminationReason: '測試' }), 200);
  const off = (await expectStatus(as('hr', 'GET', '/checklists?employeeId=T90&kind=offboarding'), 200))[0];
  assert.equal(off.total, 8);
  assert.equal(off.tasks.find((t) => t.title === '確認最後一個月薪資').dueDate, day(15), '離職日＋5');
  assert.equal(off.tasks.find((t) => t.title === '離職面談').dueDate, day(7), '離職日－3');
  await expectStatus(as('hr', 'PUT', `/employees/${emp.id}/terminate`, { terminationDate: day(10), terminationReason: '再按一次' }), 200);
  assert.equal((await expectStatus(as('hr', 'GET', '/checklists?employeeId=T90&kind=offboarding'), 200)).length, 1, '已有進行中的就不重複產生');
  const full = (await pool.query('SELECT * FROM employees WHERE id = ?', [emp.id]))[0][0];
  await expectStatus(as('hr', 'PUT', `/employees/${emp.id}`, { name: full.name, employeeId: 'T90', department: 'TA', position: 'x', email: 't90@test.invalid', phone: '', joinDate: day(3), active: true }), 200);
  const [[{ openOff }]] = await pool.query("SELECT COUNT(*) AS openOff FROM employee_tasks WHERE employeeId = 'T90' AND kind = 'offboarding' AND status = 'open'");
  assert.equal(openOff, 0, '復職後離職項目不再需要');

  // 舊員工（到職很久以前）新增時不自動產生
  await expectStatus(as('hr', 'POST', '/employees', { name: '老員工', employeeId: 'T91', department: 'TA', position: 'x', email: 't91@test.invalid', joinDate: '2015-01-01' }), 200);
  assert.equal((await expectStatus(as('hr', 'GET', '/checklists?employeeId=T91'), 200)).length, 0);
  await expectStatus(as('hr', 'POST', '/checklists/generate', { employeeId: 'T91', kind: 'onboarding' }), 201);

  // 刪除項目與範本
  await expectStatus(as('hr', 'DELETE', `/checklist-tasks/${extra.id}`), 200);
  await expectStatus(as('hr', 'DELETE', `/checklist-tasks/${extra.id}`), 404);
  const templates = await expectStatus(as('hr', 'GET', '/checklist-templates'), 200);
  for (const t of templates) await expectStatus(as('hr', 'DELETE', `/checklist-templates/${t.id}`), 200);
  await pool.query("DELETE FROM employee_tasks WHERE employeeId IN ('T90', 'T91')");
  mails.length = 0;
});

test('資產來源：權限、金鑰加密、連線測試、查詢借用設備、失敗時不擋流程', async () => {
  const KEY = 'invk_test_key_for_asset_source_123456';
  const requests = [];
  const provider = http.createServer((req, res) => {
    requests.push({ url: req.url, auth: req.headers.authorization });
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { ok: false, error: 'unauthorized' });
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/integrations/v1/ping') return send(200, { ok: true, service: 'inventory', version: '1.1.0' });
    if (url.pathname === '/api/integrations/v1/holdings') {
      const email = url.searchParams.get('email');
      const items = email === who.a.email ? [{ partNumber: 'NB-001', partName: '筆記型電腦', quantity: 1, outDate: '2026-12-01', dueDate: '2020-01-01', overdue: true, secret: 'x' }, { partNumber: 'PB-1', partName: '行動電源', quantity: 2, outDate: '2026-12-02', dueDate: null, overdue: false }] : [];
      return send(200, { ok: true, email, count: items.length, items });
    }
    if (url.pathname === '/api/integrations/v1/holdings/summary') return send(200, { ok: true, people: [{ email: who.a.email.toUpperCase(), count: 2, overdueCount: 1 }] });
    return send(404, { ok: false });
  });
  await new Promise((r) => provider.listen(2727, '127.0.0.1', r));
  try {
    for (const k of ['a', 'mgr']) {
      await expectStatus(as(k, 'GET', '/asset-source/status'), 403, k);
      await expectStatus(as(k, 'GET', `/asset-source/holdings?employeeId=${who.a.eid}`), 403, k);
    }
    await expectStatus(as('hr', 'GET', '/asset-source/settings'), 403, 'hr 不能看設定');
    await expectStatus(as('hr', 'PUT', '/asset-source/settings', { mode: 'http', baseUrl: 'http://127.0.0.1:2727', apiKey: KEY }), 403);

    // 沒設定：功能關閉
    assert.equal((await expectStatus(as('hr', 'GET', '/asset-source/status'), 200)).enabled, false);
    assert.deepEqual(await expectStatus(as('hr', 'GET', `/asset-source/holdings?employeeId=${who.a.eid}`), 200), { enabled: false });
    assert.deepEqual(await expectStatus(as('hr', 'GET', '/asset-source/summary'), 200), { enabled: false });

    // 驗證輸入
    const save = (body, status) => expectStatus(as('admin', 'PUT', '/asset-source/settings', body), status, JSON.stringify(body));
    await save({ mode: 'x' }, 400);
    await save({ mode: 'http', baseUrl: '', apiKey: KEY }, 400);
    await save({ mode: 'http', baseUrl: 'ftp://127.0.0.1', apiKey: KEY }, 400);
    await save({ mode: 'http', baseUrl: 'http://user:pw@127.0.0.1:2727', apiKey: KEY }, 400);
    await save({ mode: 'http', baseUrl: 'http://127.0.0.1:2727', apiKey: '' }, 400);
    await save({ mode: 'http', baseUrl: 'http://127.0.0.1:2727', apiKey: 'short' }, 400);

    // 儲存：網址正規化、金鑰加密、不回傳金鑰
    const saved = await save({ mode: 'http', baseUrl: 'http://127.0.0.1:2727/api/integrations/v1/', apiKey: KEY }, 200);
    assert.deepEqual(saved, { mode: 'http', baseUrl: 'http://127.0.0.1:2727', hasKey: true, enabled: true });
    assert.equal(JSON.stringify(saved).includes(KEY), false);
    const [[row]] = await pool.query('SELECT keyEnc FROM asset_source_settings WHERE id = 1');
    assert.ok(row.keyEnc && !row.keyEnc.includes(KEY) && !Buffer.from(row.keyEnc, 'base64').toString('utf8').includes(KEY), '金鑰加密存放');
    assert.equal((await expectStatus(as('admin', 'GET', '/asset-source/settings'), 200)).hasKey, true);
    assert.equal(JSON.stringify(await expectStatus(as('admin', 'GET', '/asset-source/status'), 200)).includes(KEY), false);

    // 測試連線與查詢
    assert.equal((await expectStatus(as('admin', 'POST', '/asset-source/test'), 200)).service, 'inventory');
    const held = await expectStatus(as('hr', 'GET', `/asset-source/holdings?employeeId=${who.a.eid}`), 200);
    assert.equal(held.enabled, true);
    assert.equal(held.count, 2);
    assert.equal(held.overdueCount, 1);
    assert.equal(held.items[0].partName, '筆記型電腦');
    assert.equal('secret' in held.items[0], false, '只轉出約定的欄位');
    assert.ok(requests.some((r) => r.url.includes(`email=${encodeURIComponent(who.a.email)}`)), '用員工 Email 查詢');
    assert.equal((await expectStatus(as('hr', 'GET', `/asset-source/holdings?employeeId=${who.b.eid}`), 200)).count, 0);
    await expectStatus(as('hr', 'GET', '/asset-source/holdings?employeeId=NOPE'), 404);
    const summary = await expectStatus(as('hr', 'GET', '/asset-source/summary'), 200);
    assert.deepEqual(summary.people[who.a.email], { count: 2, overdueCount: 1 }, 'Email 轉小寫');
    await expectStatus(as('mgr', 'GET', '/asset-source/summary'), 403);

    // 金鑰被對方換掉：回可讀的原因，HTTP 仍是 200（不擋流程）
    await save({ mode: 'http', baseUrl: 'http://127.0.0.1:2727', apiKey: 'invk_a_different_key_not_valid_999' }, 200);
    const denied = await expectStatus(as('hr', 'GET', `/asset-source/holdings?employeeId=${who.mgr.eid}`), 200);
    assert.equal(denied.enabled, true);
    assert.match(denied.error, /不接受這把金鑰/);
    await expectStatus(as('admin', 'POST', '/asset-source/test'), 502);
  } finally { await new Promise((r) => provider.close(r)); }

  // 對方沒開機：連不到，同樣不擋
  await expectStatus(as('admin', 'PUT', '/asset-source/settings', { mode: 'http', baseUrl: 'http://127.0.0.1:2727', apiKey: KEY }), 200);
  const down = await expectStatus(as('hr', 'GET', `/asset-source/holdings?employeeId=${who.hr.eid}`), 200);
  assert.match(down.error, /連不到庫存系統/);

  // 關閉
  await expectStatus(as('admin', 'PUT', '/asset-source/settings', { mode: 'none', baseUrl: '' }), 200);
  assert.equal((await expectStatus(as('hr', 'GET', '/asset-source/status'), 200)).enabled, false);
});

test('教育訓練：權限、課程驗證、批次登錄、到期自動計算、必修達成狀態、我的訓練、證書權限、提醒不重複', async () => {
  const day = (offset) => new Date(Date.now() + offset * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
  await pool.query('DELETE FROM training_records'); await pool.query('DELETE FROM training_courses');

  for (const k of ['a', 'mgr']) {
    await expectStatus(as(k, 'GET', '/training-courses'), 403, k);
    await expectStatus(as(k, 'POST', '/training-records/batch', {}), 403, k);
    await expectStatus(as(k, 'GET', '/training-compliance'), 403, k);
    await expectStatus(as(k, 'GET', '/my-trainings'), 200, k);
  }

  // 課程驗證與重名
  const bad = (over) => expectStatus(as('hr', 'POST', '/training-courses', { name: '課', category: 'legal', ...over }), 400);
  await bad({ name: ' ' }); await bad({ category: 'x' }); await bad({ defaultHours: -1 }); await bad({ validMonths: 0 }); await bad({ mandatory: true, dueDays: -5 });
  const safety = await expectStatus(as('hr', 'POST', '/training-courses', { name: '職安衛教育', category: 'safety', defaultHours: 3, mandatory: true, dueDays: 30, validMonths: 12, remindDaysBefore: 60 }), 201);
  await expectStatus(as('hr', 'POST', '/training-courses', { name: '職安衛教育', category: 'safety' }), 409);
  await pool.query('UPDATE training_courses SET created_at = NOW() - INTERVAL 60 DAY WHERE id = ?', [safety.id]); // 課程建立已超過 60 天，完成期限（30 天）已過
  const deptCourse = await expectStatus(as('hr', 'POST', '/training-courses', { name: 'TA 部門專用', category: 'professional', mandatory: true, requiredDepartment: 'TA' }), 201);
  const optional = await expectStatus(as('hr', 'POST', '/training-courses', { name: '選修：簡報技巧', category: 'professional', defaultHours: 2, validMonths: 24 }), 201);
  assert.equal(optional.mandatory, false);
  assert.equal(optional.dueDays, null, '非必修不存完成期限');

  // 批次登錄驗證
  const rec = (body, status = 201) => expectStatus(as('hr', 'POST', '/training-records/batch', body), status, JSON.stringify(body));
  await rec({ courseId: safety.id, completedDate: 'bad', employeeIds: [who.a.eid] }, 400);
  await rec({ courseId: safety.id, completedDate: day(0), employeeIds: [] }, 400);
  await rec({ courseId: safety.id, completedDate: day(0), employeeIds: ['NOPE'] }, 404);
  await rec({ courseId: safety.id, completedDate: day(0), employeeIds: [who.a.eid], result: 'x' }, 400);
  await rec({ courseId: 99999, completedDate: day(0), employeeIds: [who.a.eid] }, 404);

  // a：今天完成（ok）；b：11 個月前完成（快到期）；mgr：13 個月前（已過期）；hr：未通過（不算完成）
  const monthsAgo = (n) => { const d = new Date(`${day(0)}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10); };
  await rec({ courseId: safety.id, completedDate: day(0), employeeIds: [who.a.eid] });
  await rec({ courseId: safety.id, completedDate: monthsAgo(11), employeeIds: [who.b.eid], hours: 4.5 });
  await rec({ courseId: safety.id, completedDate: monthsAgo(13), employeeIds: [who.mgr.eid] });
  await rec({ courseId: safety.id, completedDate: day(0), employeeIds: [who.hr.eid], result: 'fail' });
  const records = await expectStatus(as('hr', 'GET', `/training-records?courseId=${safety.id}`), 200);
  const byEmp = (id) => records.find((r) => r.employeeId === id);
  assert.equal(byEmp(who.a.eid).hours, 3, '時數預設取課程預設值');
  assert.equal(byEmp(who.b.eid).hours, 4.5);
  assert.equal(byEmp(who.a.eid).expiryDate > day(300), true, '依有效月數自動算到期日');
  assert.equal(byEmp(who.hr.eid).expiryDate, null, '未通過不算到期日');

  const comp = await expectStatus(as('hr', 'GET', '/training-compliance?all=1'), 200);
  const status = (course, id) => comp.rows.find((r) => r.courseId === course && r.employeeId === id)?.status;
  assert.equal(status(safety.id, who.a.eid), 'ok');
  assert.equal(status(safety.id, who.b.eid), 'expiring');
  assert.equal(status(safety.id, who.mgr.eid), 'expired');
  assert.equal(status(safety.id, who.hr.eid), 'missing', '未通過不算完成');
  assert.equal(status(deptCourse.id, who.a.eid), 'missing');
  assert.equal(status(deptCourse.id, who.b.eid), undefined, '部門不符的人不在必修名單');
  assert.equal(comp.rows.some((r) => r.courseId === optional.id), false, '選修不列入');
  const open = await expectStatus(as('hr', 'GET', '/training-compliance'), 200);
  assert.equal(open.rows.some((r) => r.status === 'ok'), false, '預設只列需處理的');

  // 到職寬限期：剛到職的人，必修有 30 天可以完成
  const fresh = complianceStatus({ course: { dueDays: 30, remindDaysBefore: 60 }, employee: { joinDate: day(-5) }, record: null, today: day(0) });
  assert.equal(fresh.status, 'pending');
  assert.equal(fresh.daysLeft, 25);
  assert.equal(complianceStatus({ course: { dueDays: 30, remindDaysBefore: 60 }, employee: { joinDate: day(-40) }, record: null, today: day(0) }).status, 'missing');
  // 課程是後來才建立的：既有員工從課程建立日起算，不是從好幾年前的到職日
  const lateCourse = complianceStatus({ course: { dueDays: 30, remindDaysBefore: 60, createdDate: day(-2) }, employee: { joinDate: '2020-01-01' }, record: null, today: day(0) });
  assert.equal(lateCourse.status, 'pending');
  assert.equal(lateCourse.daysLeft, 28);

  const summary = await expectStatus(as('hr', 'GET', '/training-compliance/summary'), 200);
  assert.ok(summary.expired >= 1 && summary.missing >= 1 && summary.expiring >= 1);
  assert.equal(summary.items.length <= 5, true);

  // 我的教育訓練
  const mine = await expectStatus(as('a', 'GET', '/my-trainings'), 200);
  assert.equal(mine.records.length, 1);
  assert.equal(mine.yearHours >= 3, true);
  assert.ok(mine.outstanding.some((r) => r.courseId === deptCourse.id), '自己的必修未完成');
  assert.equal((await expectStatus(as('b', 'GET', '/my-trainings'), 200)).records[0].employeeId, who.b.eid, '只看得到自己的');

  // 證書附件：人資上傳，本人可下載，別人不行；下載寫操作紀錄
  const aRec = byEmp(who.a.eid);
  const upload = async (token, id) => {
    const form = new FormData(); form.append('file', new Blob(['%PDF-1.4 cert'], { type: 'application/pdf' }), '證書.pdf');
    const res = await fetch(`http://127.0.0.1:3001/api/training-records/${id}/attachment`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    return res.status;
  };
  assert.equal(await upload(who.a.token, aRec.id), 403, '員工不能上傳');
  assert.equal(await upload(who.hr.token, aRec.id), 200);
  const get = (k) => fetch(`http://127.0.0.1:3001/api/training-records/${aRec.id}/attachment`, { headers: { Authorization: `Bearer ${who[k].token}` } });
  assert.equal((await get('a')).status, 200, '本人可下載');
  assert.equal((await get('hr')).status, 200);
  assert.equal((await get('b')).status, 403, '別人不能下載');
  assert.equal((await get('mgr')).status, 403);
  await sleep(300);
  assert.ok(JSON.stringify((await expectStatus(as('admin', 'GET', '/audit-logs?pageSize=100'), 200)).rows).includes('GET /training-records/:id/attachment'));

  // 修改與刪除；已有紀錄的課程不能刪
  const edited = await expectStatus(as('hr', 'PUT', `/training-records/${aRec.id}`, { completedDate: day(0), hours: 5, result: 'pass', score: '95', certificateNo: 'C-001', provider: '外部講師', expiryDate: day(400) }), 200);
  assert.equal(edited.certificateNo, 'C-001');
  await expectStatus(as('hr', 'PUT', `/training-records/${aRec.id}`, { completedDate: 'x', hours: 5, result: 'pass' }), 400);
  await expectStatus(as('hr', 'DELETE', `/training-courses/${safety.id}`), 409);
  await expectStatus(as('hr', 'DELETE', `/training-courses/${optional.id}`), 200);

  // 提醒：只通知一次；續訓（到期日改變）後才會再提醒
  mails.length = 0;
  const first = await checkTrainingReminders(pool);
  assert.ok(first.notified >= 3);
  assert.equal((await checkTrainingReminders(pool)).notified, 0, '同一情況只通知一次');
  await rec({ courseId: safety.id, completedDate: day(0), employeeIds: [who.mgr.eid] });
  await expectStatus(as('hr', 'GET', '/training-compliance?all=1'), 200);
  assert.equal((await expectStatus(as('hr', 'GET', '/training-compliance?all=1'), 200)).rows.find((r) => r.courseId === safety.id && r.employeeId === who.mgr.eid).status, 'ok', '補訓後恢復正常');

  await pool.query('DELETE FROM training_notices'); await pool.query('DELETE FROM training_records'); await pool.query('DELETE FROM training_courses');
  mails.length = 0;
});

test('教育訓練匯入：結果文字判讀、預覽不寫入、自動建立課程、到期日自動算、重複略過、整批還原與衝突', async () => {
  const sheet = (rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'x'); return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }); };
  const post = async (path, rows, fields = {}, who2 = 'hr') => {
    const form = new FormData(); form.append('file', new Blob([sheet(rows)]), 'training.xlsx');
    for (const [k, v] of Object.entries(fields)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
    const res = await fetch(`http://127.0.0.1:3001/api${path}`, { method: 'POST', headers: { Authorization: `Bearer ${who[who2].token}` }, body: form });
    return { s: res.status, d: await res.json() };
  };
  const imp = (rows, fields, who2) => post('/imports/training', rows, fields, who2);
  await pool.query('DELETE FROM training_records'); await pool.query('DELETE FROM training_courses');
  await pool.query("DELETE FROM import_batch_items"); await pool.query("DELETE FROM import_logs WHERE kind = 'training'");

  assert.deepEqual(['通過', '合格', '', 'pass', '出席', '參加', '完成', '未通過', '不合格', '否', 'FAIL', '是'].map(parseTrainingResult), ['pass', 'pass', 'pass', 'pass', 'attended', 'attended', 'attended', 'fail', 'fail', 'fail', 'fail', 'pass']);

  // 範本與權限：只有人資與管理員
  const tpl = await fetch('http://127.0.0.1:3001/api/imports/training/template', { headers: { Authorization: `Bearer ${who.hr.token}` } });
  assert.equal(tpl.status, 200);
  for (const k of ['mgr', 'a']) assert.equal((await fetch('http://127.0.0.1:3001/api/imports/training/template', { headers: { Authorization: `Bearer ${who[k].token}` } })).status, 403, k);
  const header = ['員編', '姓名', '課程', '上課日期', '時數', '結果', '成績', '證書編號', '講師或機構', '到期日', '備註'];
  assert.equal((await imp([header], {}, 'mgr')).s, 403);

  const safety = await expectStatus(as('hr', 'POST', '/training-courses', { name: '匯入測試職安', category: 'safety', defaultHours: 3, validMonths: 12 }), 201);
  const rows = [header,
    [who.a.eid, '', '匯入測試職安', '2025/03/10', 3, '通過', '', '', '外部機構', '', ''],
    [who.b.eid, '', '匯入測試職安', '2025/03/10', '', '', '', '', '', '', ''],
    [who.a.eid, '', '匯入測試新課程', '2024/11/20', 18, '通過', '92', 'C-001', '認可機構', '2027/11/19', '備註'],
    [who.b.eid, '', '匯入測試職安', '不是日期', 3, '通過', '', '', '', '', ''],
    ['NOBODY', '查無此人', '匯入測試職安', '2025/03/10', 3, '通過', '', '', '', '', ''],
    [who.a.eid, '', '匯入測試職安', '2025/03/10', 3, '通過', '', '', '', '', ''],
    [who.b.eid, '', '匯入測試新課程', '2024/11/21', 2, '未通過', '', '', '', '', ''],
  ];

  const dry = await imp(rows);
  assert.equal(dry.s, 200);
  assert.equal(dry.d.dryRun, true);
  assert.deepEqual(dry.d.unmatchedTypes, ['匯入測試新課程'], '找不到的課程');
  assert.equal(dry.d.imported, 2, '只有課程存在的兩筆會匯入');
  assert.equal(dry.d.existing, 1, '檔案內重複');
  assert.equal(dry.d.rows.invalidCount, 1);
  assert.equal(dry.d.employees.unmatched.length, 1);
  assert.equal((await pool.query('SELECT COUNT(*) AS n FROM training_records'))[0][0].n, 0, '預覽不寫入');

  const dry2 = await imp(rows, { createCourses: '1' });
  assert.deepEqual(dry2.d.coursesToCreate, ['匯入測試新課程']);
  assert.equal(dry2.d.imported, 4);
  assert.equal((await pool.query('SELECT COUNT(*) AS n FROM training_courses'))[0][0].n, 1, '預覽也不建立課程');

  const done = await imp(rows, { createCourses: '1', dryRun: '0' });
  assert.equal(done.s, 200);
  assert.equal(done.d.imported, 4);
  assert.ok(done.d.logId);
  const rec = async (eid, course) => (await expectStatus(as('hr', 'GET', `/training-records?employeeId=${eid}`), 200)).find((r) => r.courseName === course);
  const a1 = await rec(who.a.eid, '匯入測試職安'); const b1 = await rec(who.b.eid, '匯入測試職安');
  assert.equal(a1.expiryDate, '2026-03-10', '依課程有效月數自動算到期日');
  assert.equal(b1.hours, 3, '時數沒填用課程預設');
  assert.equal(b1.result, 'pass', '結果沒填視為通過');
  const a2 = await rec(who.a.eid, '匯入測試新課程');
  assert.deepEqual([a2.hours, a2.score, a2.certificateNo, a2.provider, a2.expiryDate], [18, '92', 'C-001', '認可機構', '2027-11-19']);
  assert.equal((await rec(who.b.eid, '匯入測試新課程')).expiryDate, null, '未通過沒有到期日');
  const created = (await expectStatus(as('hr', 'GET', '/training-courses'), 200)).find((c) => c.name === '匯入測試新課程');
  assert.equal(created.mandatory, false, '自動建立的課程是選修');

  // 再匯入一次：全部已存在
  const again = await imp(rows, { createCourses: '1', dryRun: '0' });
  assert.equal(again.d.imported, 0);
  assert.ok(again.d.existing >= 4);

  // 匯入紀錄與整批還原：被修改過的紀錄不覆蓋，課程仍有紀錄就保留
  const batch = await expectStatus(as('hr', 'GET', `/import-batches/${done.d.logId}`), 200);
  assert.equal(batch.revertable, true);
  assert.deepEqual([batch.items.training_record, batch.items.training_course], [4, 1]);
  await expectStatus(as('hr', 'PUT', `/training-records/${a2.id}`, { completedDate: '2024-11-20', hours: 20, result: 'pass', expiryDate: '2027-11-19' }), 200);
  const partial = await expectStatus(as('hr', 'POST', `/import-batches/${done.d.logId}/revert`), 200);
  assert.equal(partial.done, false);
  assert.equal(partial.reverted, 3);
  assert.equal(partial.conflictCount, 1);
  assert.ok((await expectStatus(as('hr', 'GET', '/training-courses'), 200)).some((c) => c.name === '匯入測試新課程'), '還有紀錄的課程保留');
  await expectStatus(as('hr', 'DELETE', `/training-records/${a2.id}`), 200);
  const final = await expectStatus(as('hr', 'POST', `/import-batches/${done.d.logId}/revert`), 200);
  assert.equal(final.done, true);
  assert.equal((await expectStatus(as('hr', 'GET', '/training-courses'), 200)).some((c) => c.name === '匯入測試新課程'), false, '沒有紀錄了，自動建立的課程一併刪除');
  assert.ok((await expectStatus(as('hr', 'GET', '/training-courses'), 200)).some((c) => c.id === safety.id), '原本的課程不動');

  await pool.query('DELETE FROM training_records'); await pool.query('DELETE FROM training_courses');
  await pool.query("DELETE FROM import_batch_items"); await pool.query("DELETE FROM import_logs WHERE kind = 'training'");
});

test('績效獎金：最大餘數分配、發放月份預設、評比與額外獎勵、不發與離職、核定寫入薪資加項、鎖定月份、取消核定', async () => {
  // 分配：合計一定等於獎金池
  assert.deepEqual(allocate(100000, [1, 1, 1]), [33334, 33333, 33333]);
  assert.equal(allocate(100001, [50, 30, 20]).reduce((a, b) => a + b, 0), 100001);
  assert.deepEqual(allocate(100, [0, 0]), [0, 0]);
  assert.deepEqual(allocate(0, [5, 5]), [0, 0]);
  // 公司規則：Q1→8 月、Q2→11 月、Q3→次年 2 月、Q4→次年 5 月
  assert.deepEqual([1, 2, 3, 4].map((q) => defaultPayoutMonth(2026, q)), ['2026-08', '2026-11', '2027-02', '2027-05']);

  await pool.query('DELETE FROM bonus_sheets');
  await pool.query("DELETE FROM payroll_adjustments WHERE month = '2090-08'");
  await pool.query("DELETE FROM payroll_snapshots WHERE month = '2090-08'");
  for (const k of ['a', 'mgr']) { await expectStatus(as(k, 'GET', '/bonus-sheets'), 403, k); await expectStatus(as(k, 'POST', '/bonus-sheets', { year: 2090, quarter: 1 }), 403, k); }
  const bad = (over, st = 400) => expectStatus(as('hr', 'POST', '/bonus-sheets', { year: 2090, quarter: 1, poolAmount: 1000, ...over }), st, JSON.stringify(over));
  await bad({ year: 1999 }); await bad({ quarter: 5 }); await bad({ poolAmount: -1 }); await bad({ poolAmount: 1.5 }); await bad({ payoutMonth: '2090-13' });

  const created = await expectStatus(as('hr', 'POST', '/bonus-sheets', { year: 2090, quarter: 1, poolAmount: 100001, employeeIds: [who.a.eid, who.b.eid, who.mgr.eid, who.hr.eid] }), 201);
  const id = created.sheet.id;
  assert.equal(created.sheet.payoutMonth, '2090-08', '預設發放月份');
  assert.equal(created.rows.length, 4);
  assert.equal(created.rows.every((r) => r.reason === 'noRatio'), true, '還沒填評比');
  await bad({}, 409);

  const setRow = (k, body) => expectStatus(as('hr', 'PUT', `/bonus-sheets/${id}/rows/${who[k].eid}`, body), 200);
  await setRow('a', { ratio: 50 }); await setRow('b', { ratio: 30 }); await setRow('mgr', { ratio: 20 });
  await expectStatus(as('hr', 'PUT', `/bonus-sheets/${id}/rows/${who.a.eid}`, { ratio: -1 }), 400);
  await expectStatus(as('hr', 'PUT', `/bonus-sheets/${id}/rows/NOPE`, { ratio: 1 }), 404);
  let sheet = await expectStatus(as('hr', 'GET', `/bonus-sheets/${id}`), 200);
  const amount = (k) => sheet.rows.find((r) => r.employeeId === who[k].eid);
  assert.deepEqual([amount('a').baseAmount, amount('b').baseAmount, amount('mgr').baseAmount], [50001, 30000, 20000]);
  assert.equal(sheet.totals.baseTotal, 100001, '分配合計剛好等於獎金池');
  assert.equal(sheet.totals.unallocated, 0);
  assert.equal(amount('hr').finalAmount, 0, '沒有評比不發');

  // 額外獎勵疊加；設為不發 → 比例重新分配
  await setRow('a', { ratio: 50, extraAmount: 5000, extraNote: '專案救援' });
  await setRow('b', { ratio: 30, excluded: true, excludeReason: '考核期間留職停薪' });
  sheet = await expectStatus(as('hr', 'GET', `/bonus-sheets/${id}`), 200);
  assert.equal(amount('b').reason, 'excluded');
  assert.equal(amount('b').finalAmount, 0);
  assert.deepEqual([amount('a').baseAmount, amount('mgr').baseAmount], [71429, 28572]);
  assert.equal(amount('a').finalAmount, 76429, '分配＋額外獎勵');
  assert.equal(sheet.totals.baseTotal, 100001);
  assert.equal(sheet.totals.extraTotal, 5000);

  // 不重新分配：沒發的那份保留
  await expectStatus(as('hr', 'PUT', `/bonus-sheets/${id}`, { redistribute: false }), 200);
  sheet = await expectStatus(as('hr', 'GET', `/bonus-sheets/${id}`), 200);
  assert.ok(sheet.totals.unallocated > 0, '不重新分配時有保留金額');
  assert.equal(amount('a').baseAmount, 50001);
  await expectStatus(as('hr', 'PUT', `/bonus-sheets/${id}`, { redistribute: true }), 200);

  // 離職的人不發（只在職才發）
  await pool.query('UPDATE employees SET active = FALSE WHERE employeeId = ?', [who.mgr.eid]);
  sheet = await expectStatus(as('hr', 'GET', `/bonus-sheets/${id}`), 200);
  assert.equal(amount('mgr').reason, 'left');
  assert.equal(amount('a').baseAmount, 100001, '只剩一人時獨拿整個獎金池');
  await pool.query('UPDATE employees SET active = TRUE WHERE employeeId = ?', [who.mgr.eid]);

  // 發放月份薪資已鎖定：不能核定
  await pool.query("INSERT INTO payroll_snapshots (month, status) VALUES ('2090-08', 'locked')");
  await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/approve`), 409);
  await pool.query("DELETE FROM payroll_snapshots WHERE month = '2090-08'");

  // 核定：凍結金額、寫入薪資加項
  const approved = await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/approve`), 200);
  assert.equal(approved.sheet.status, 'approved');
  const [adj] = await pool.query("SELECT employeeId, amount, name FROM payroll_adjustments WHERE month = '2090-08' ORDER BY employeeId");
  assert.deepEqual(adj.map((r) => [r.employeeId, Number(r.amount), r.name]).sort(), [[who.a.eid, 76429, '2090 Q1 績效獎金'], [who.mgr.eid, 28572, '2090 Q1 績效獎金']].sort());
  const [[col]] = await pool.query("SELECT COUNT(*) AS n FROM payroll_adjustment_columns WHERE month = '2090-08' AND name = '2090 Q1 績效獎金'");
  assert.equal(col.n, 1, '批次輸入表出現這個欄位');
  await expectStatus(as('hr', 'PUT', `/bonus-sheets/${id}/rows/${who.a.eid}`, { ratio: 1 }), 409);
  await expectStatus(as('hr', 'DELETE', `/bonus-sheets/${id}`), 409);
  await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/approve`), 409);
  // 核定後員工離職也不改變已核定的金額
  await pool.query('UPDATE employees SET active = FALSE WHERE employeeId = ?', [who.mgr.eid]);
  sheet = await expectStatus(as('hr', 'GET', `/bonus-sheets/${id}`), 200);
  assert.equal(amount('mgr').finalAmount, 28572);
  await pool.query('UPDATE employees SET active = TRUE WHERE employeeId = ?', [who.mgr.eid]);

  // 薪資鎖定後不能取消核定；解除後可以，加項一併移除
  await pool.query("INSERT INTO payroll_snapshots (month, status) VALUES ('2090-08', 'locked')");
  await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/reopen`), 409);
  await pool.query("DELETE FROM payroll_snapshots WHERE month = '2090-08'");
  const reopened = await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/reopen`), 200);
  assert.equal(reopened.sheet.status, 'draft');
  assert.equal((await pool.query("SELECT COUNT(*) AS n FROM payroll_adjustments WHERE month = '2090-08'"))[0][0].n, 0);
  await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/reopen`), 409);

  // 草稿可以刪除
  await expectStatus(as('hr', 'DELETE', `/bonus-sheets/${id}/rows/${who.hr.eid}`), 200);
  await expectStatus(as('hr', 'DELETE', `/bonus-sheets/${id}`), 200);
  await expectStatus(as('hr', 'GET', `/bonus-sheets/${id}`), 404);
});

test('績效獎金匯入（績效評比系統匯出的 Excel）：欄位辨識、依姓名對應、預覽不寫入、重複匯入、整批還原', async () => {
  const sheetFile = (rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '績效總覽'); return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }); };
  const post = async (path, rows, fields = {}, who2 = 'hr') => {
    const form = new FormData(); form.append('file', new Blob([sheetFile(rows)]), 'performance.xlsx');
    for (const [k, v] of Object.entries(fields)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
    const res = await fetch(`http://127.0.0.1:3001/api${path}`, { method: 'POST', headers: { Authorization: `Bearer ${who[who2].token}` }, body: form });
    return { s: res.status, d: await res.json() };
  };
  await pool.query('DELETE FROM bonus_sheets'); await pool.query("DELETE FROM import_batch_items"); await pool.query("DELETE FROM import_logs WHERE kind = 'bonus'");
  const tpl = await fetch('http://127.0.0.1:3001/api/imports/bonus/template', { headers: { Authorization: `Bearer ${who.hr.token}` } });
  assert.equal(tpl.status, 200);
  const created = await expectStatus(as('hr', 'POST', '/bonus-sheets', { year: 2091, quarter: 2, poolAmount: 100000 }), 201);
  const sheetId = created.sheet.id;
  const header = ['工程人員', '績效排名', '綜合績效分數', '獎金分配比例(%)', '純工單數分配(%)'];
  // 姓名用系統裡的員工姓名（測試員工名稱是「測試a」這類）
  const rows = [header, [`測試a`, 1, 90, 55.5, 40], [`測試b`, 2, 70, 44.5, 60], ['查無此人', 3, 10, 0, 0]];

  assert.equal((await post('/imports/bonus', rows, {}, 'mgr')).s, 403);
  assert.equal((await post('/imports/bonus', rows, {})).s, 400, '沒選獎金表');
  const dry = await post('/imports/bonus', rows, { sheetId: String(sheetId) });
  assert.equal(dry.s, 200);
  assert.equal(dry.d.mapping.ratio, '獎金分配比例%', '辨識「獎金分配比例(%)」欄（對應值是去掉括號的標準化名稱）');
  assert.equal(dry.d.imported, 2);
  assert.equal(dry.d.employees.unmatched.length, 1);
  assert.equal((await pool.query('SELECT COUNT(*) AS n FROM bonus_rows'))[0][0].n, 0, '預覽不寫入');

  const done = await post('/imports/bonus', rows, { sheetId: String(sheetId), dryRun: '0' });
  assert.equal(done.d.imported, 2);
  let sheet = await expectStatus(as('hr', 'GET', `/bonus-sheets/${sheetId}`), 200);
  assert.deepEqual(sheet.rows.map((r) => [r.employeeId, r.ratio]).sort(), [[who.a.eid, 55.5], [who.b.eid, 44.5]].sort());
  assert.equal(sheet.rows.find((r) => r.employeeId === who.a.eid).baseAmount, 55500, '依比例分配獎金池');

  // 再匯入：覆蓋評比（同一人不會重複一列）
  const again = await post('/imports/bonus', [header, ['測試a', 1, 90, 60, 40], ['測試b', 2, 70, 40, 60]], { sheetId: String(sheetId), dryRun: '0' });
  assert.equal(again.d.imported, 2);
  sheet = await expectStatus(as('hr', 'GET', `/bonus-sheets/${sheetId}`), 200);
  assert.equal(sheet.rows.length, 2);
  assert.equal(sheet.rows.find((r) => r.employeeId === who.a.eid).ratio, 60);

  // 整批還原：最近一批還原成上一次的評比；第一批還原會移除新增的列
  const r2 = await expectStatus(as('hr', 'POST', `/import-batches/${again.d.logId}/revert`), 200);
  assert.equal(r2.done, true);
  sheet = await expectStatus(as('hr', 'GET', `/bonus-sheets/${sheetId}`), 200);
  assert.equal(sheet.rows.find((r) => r.employeeId === who.a.eid).ratio, 55.5);
  const r1 = await expectStatus(as('hr', 'POST', `/import-batches/${done.d.logId}/revert`), 200);
  assert.equal(r1.done, true);
  assert.equal((await expectStatus(as('hr', 'GET', `/bonus-sheets/${sheetId}`), 200)).rows.length, 0);

  // 已核定的獎金表不能匯入
  await expectStatus(as('hr', 'POST', `/bonus-sheets/${sheetId}/rows`, { employeeIds: [who.a.eid] }), 201);
  await expectStatus(as('hr', 'PUT', `/bonus-sheets/${sheetId}/rows/${who.a.eid}`, { ratio: 10 }), 200);
  await expectStatus(as('hr', 'POST', `/bonus-sheets/${sheetId}/approve`), 200);
  assert.equal((await post('/imports/bonus', rows, { sheetId: String(sheetId) })).s, 409);
  await expectStatus(as('hr', 'POST', `/bonus-sheets/${sheetId}/reopen`), 200);
  await pool.query('DELETE FROM bonus_sheets'); await pool.query("DELETE FROM import_batch_items"); await pool.query("DELETE FROM import_logs WHERE kind = 'bonus'");
  await pool.query("DELETE FROM payroll_adjustments WHERE month LIKE '2091-%'");
});

test('主管送出月薪一律明確拒絕（403），沒帶月薪的一般編輯照常運作', async () => {
  const [[before]] = await pool.query('SELECT monthlySalary FROM employees WHERE id = ?', [who.a.id]);
  const body = await employeeBody('a');
  // 主管畫面看不到月薪欄位，所以正常編輯不會帶月薪
  const { monthlySalary: _omit, ...plain } = body;
  await expectStatus(as('mgr', 'PUT', `/employees/${who.a.id}`, { ...plain, notes: '主管備註' }), 200);
  // 帶了月薪（不論是不是改變）就拒絕，而且不會有任何副作用
  await expectStatus(as('mgr', 'PUT', `/employees/${who.a.id}`, { ...plain, monthlySalary: 99999, notes: '不該存進去' }), 403);
  const [[after]] = await pool.query('SELECT monthlySalary, notes FROM employees WHERE id = ?', [who.a.id]);
  assert.equal(Number(after.monthlySalary), Number(before.monthlySalary));
  assert.equal(after.notes, '主管備註');
  await expectStatus(as('mgr', 'POST', '/employees', { name: '主管新增', employeeId: 'T97', department: 'TA', position: 'x', email: 't97@test.invalid', joinDate: '2026-01-05', monthlySalary: 50000 }), 403);
  const [[created]] = await pool.query("SELECT COUNT(*) AS n FROM employees WHERE employeeId = 'T97'");
  assert.equal(Number(created.n), 0);
  await pool.query('UPDATE employees SET notes = ? WHERE id = ?', [body.notes ?? null, who.a.id]);
});

test('績效獎金簽核：有覆核人員就要先送審、由別人核准；退回、取消送審；薪資單單獨顯示獎金', async () => {
  const setReviewers = (ids) => expectStatus(as('admin', 'PUT', '/payroll/review-settings', { reviewerEmployeeIds: ids, signLabels: ['製表人', '覆核'], companyName: '測試' }), 200);
  const created = await expectStatus(as('hr', 'POST', '/bonus-sheets', { year: 2092, quarter: 1, poolAmount: 10000, employeeIds: [who.a.eid, who.b.eid] }), 201);
  const id = created.sheet.id;
  const rate = (k, ratio) => expectStatus(as('hr', 'PUT', `/bonus-sheets/${id}/rows/${who[k].eid}`, { ratio, extraAmount: 0, extraNote: '', excluded: false, excludeReason: '' }), 200);
  await rate('a', 60); await rate('b', 40);
  try {
    // 沒有覆核人員：人資直接核定的規則維持
    let sheet = await expectStatus(as('hr', 'GET', `/bonus-sheets/${id}`), 200);
    assert.equal(sheet.review.directApprove, true);
    await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/submit`), 409);

    // 指定覆核人員後：不能直接核定，要先送審
    await setReviewers([who.boss.eid]);
    await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/approve`), 409);
    sheet = await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/submit`), 200);
    assert.equal(sheet.sheet.status, 'pending_review');
    assert.equal(sheet.review.canWithdraw, true);
    assert.equal(sheet.review.canReview, false, '送審人自己不能覆核');
    // 送審中不能修改，也不能再次送審
    await expectStatus(as('hr', 'PUT', `/bonus-sheets/${id}/rows/${who.a.eid}`, { ratio: 1 }), 409);
    await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/submit`), 409);
    // 不是被指定的覆核人員（人資自己、其他管理員）一律不行
    await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/approve`), 403);
    await expectStatus(as('admin', 'POST', `/bonus-sheets/${id}/approve`), 403);
    await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/return`, { note: 'x' }), 403);
    assert.equal((await expectStatus(as('boss', 'GET', `/bonus-sheets/${id}`), 200)).review.canReview, true);

    // 退回要寫原因，退回後回草稿並留下原因，可以修改
    await expectStatus(as('boss', 'POST', `/bonus-sheets/${id}/return`, { note: ' ' }), 400);
    sheet = await expectStatus(as('boss', 'POST', `/bonus-sheets/${id}/return`, { note: '比例要再確認' }), 200);
    assert.equal(sheet.sheet.status, 'draft'); assert.equal(sheet.sheet.returnNote, '比例要再確認');
    await rate('a', 55);
    // 取消送審
    await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/submit`), 200);
    sheet = await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/withdraw`), 200);
    assert.equal(sheet.sheet.status, 'draft');

    // 重新送審、覆核人員核准：金額凍結並寫入薪資加項
    await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/submit`), 200);
    sheet = await expectStatus(as('boss', 'POST', `/bonus-sheets/${id}/approve`, { note: '確認無誤' }), 200);
    assert.equal(sheet.sheet.status, 'approved'); assert.ok(sheet.sheet.approvedBy); assert.equal(sheet.sheet.reviewNote, '確認無誤');
    const [adj] = await pool.query("SELECT employeeId, amount, note FROM payroll_adjustments WHERE month = '2092-08' AND name = '2092 Q1 績效獎金' ORDER BY employeeId");
    assert.equal(adj.length, 2); assert.equal(adj.reduce((s, r) => s + Number(r.amount), 0), 10000);
    // 取消核定仍然可以，並清掉加項
    await expectStatus(as('hr', 'POST', `/bonus-sheets/${id}/reopen`), 200);
    const [gone] = await pool.query("SELECT COUNT(*) AS n FROM payroll_adjustments WHERE month = '2092-08'");
    assert.equal(Number(gone[0].n), 0);

    // 薪資單：獎金單獨一行（key = bonus），其他加項仍是 adjust
    const { buildPayslip } = await import('../payslips.js');
    const slip = buildPayslip({ employeeId: 'X', employeeName: 'X', payType: 'monthly', monthlySalary: 30000, adjustmentAdd: 5300, netPay: 35300,
      variableDetail: JSON.stringify({ adjust: [{ name: '全勤', kind: 'add', amount: 300, note: '' }, { name: '2092 Q1 績效獎金', kind: 'add', amount: 5000, note: '績效獎金表 1' }] }) }, { month: '2092-08' });
    assert.deepEqual(slip.earnings.filter((l) => l.key === 'bonus').map((l) => [l.label, l.amount]), [['2092 Q1 績效獎金', 5000]]);
    assert.deepEqual(slip.earnings.filter((l) => l.key === 'adjust').map((l) => [l.label, l.amount]), [['全勤', 300]]);
  } finally {
    await pool.query("UPDATE payroll_review_settings SET reviewerEmployeeIds = '[]' WHERE id = 1");
    await pool.query('DELETE FROM bonus_sheets WHERE year = 2092');
    await pool.query("DELETE FROM payroll_adjustments WHERE month = '2092-08'");
    await pool.query("DELETE FROM payroll_adjustment_columns WHERE month = '2092-08'");
  }
});

test('系統狀態：只有管理員看得到；背景工作停擺與失敗會被標出；公開健康端點只回正常或異常', async () => {
  for (const k of ['hr', 'mgr', 'a']) { await expectStatus(as(k, 'GET', '/system-status'), 403, k); await expectStatus(as(k, 'GET', '/system-status/summary'), 403, k); }
  const status = await expectStatus(as('admin', 'GET', '/system-status?force=1'), 200);
  const byKey = Object.fromEntries(status.items.map((i) => [i.key, i]));
  assert.equal(byKey['core.api'].status, 'ok');
  assert.equal(byKey['core.database'].status, 'ok');
  assert.ok(Number.isFinite(byKey['core.database'].params.ms));
  assert.ok(status.items.some((i) => i.key.startsWith('job:')), '定時工作有登記');
  assert.equal(byKey['notify.channel'].status, 'warn'); // 測試環境沒有設定通知通道
  assert.ok(['ok', 'warn', 'error'].includes(status.overall));

  // 假的背景工作：剛跑過＝正常；超過間隔兩倍沒跑＝停擺；最近一次失敗＝失敗
  await pool.query("DELETE FROM system_jobs WHERE name LIKE 'test-job-%'");
  await pool.query("INSERT INTO system_jobs (name, label, intervalMinutes, lastRunAt, lastOk, runCount) VALUES ('test-job-ok', '測試正常', 60, NOW(), 1, 1), ('test-job-stalled', '測試停擺', 60, DATE_SUB(NOW(), INTERVAL 300 MINUTE), 1, 1)");
  await pool.query("INSERT INTO system_jobs (name, label, intervalMinutes, lastRunAt, lastOk, lastError, runCount, failCount) VALUES ('test-job-failed', '測試失敗', 60, NOW(), 0, 'boom', 1, 1)");
  try {
    const again = await expectStatus(as('admin', 'GET', '/system-status?force=1'), 200);
    const j = Object.fromEntries(again.items.map((i) => [i.key, i]));
    assert.equal(j['job:test-job-ok'].status, 'ok');
    assert.deepEqual([j['job:test-job-stalled'].status, j['job:test-job-stalled'].code], ['error', 'stalled']);
    assert.deepEqual([j['job:test-job-failed'].status, j['job:test-job-failed'].code, j['job:test-job-failed'].params.error], ['error', 'failed', 'boom']);
    assert.equal(again.overall, 'error');
    const summary = await expectStatus(as('admin', 'GET', '/system-status/summary'), 200);
    assert.ok(summary.errorCount >= 2 && summary.overall === 'error');
    // 公開端點：不需登入，有異常就 503，內容只有 status，不透露內部細節
    const res = await fetch('http://127.0.0.1:3001/api/health/status');
    assert.equal(res.status, 503);
    assert.deepEqual(Object.keys(await res.json()), ['status']);
  } finally { await pool.query("DELETE FROM system_jobs WHERE name LIKE 'test-job-%'"); }
});

test('系統狀態警示：變成異常通知一次、持續異常 24 小時內不重複、恢復再通知一次；沒有通道就不記狀態', async () => {
  const { planAlerts, runStatusAlerts, resetStatusCache } = await import('../systemStatus.js');
  const bad = (key, over = {}) => ({ key, status: 'error', alert: true, alertText: `${key} 壞了`, label: key, ...over });
  const good = (key) => ({ key, status: 'ok', alert: true, label: key });
  // 純規則
  assert.deepEqual(planAlerts([bad('a')], []).notify.map((i) => i.key), ['a'], '新的異常要通知');
  assert.equal(planAlerts([bad('a')], [{ checkKey: 'a', notifiedMinutesAgo: 30 }]).notify.length, 0, '24 小時內不重複');
  assert.equal(planAlerts([bad('a')], [{ checkKey: 'a', notifiedMinutesAgo: 1500 }]).notify.length, 1, '超過 24 小時再通知一次');
  assert.deepEqual(planAlerts([good('a')], [{ checkKey: 'a', notifiedMinutesAgo: 30 }]).recovered.map((i) => i.key), ['a'], '恢復要通知');
  assert.equal(planAlerts([{ ...bad('b'), alert: false }], []).notify.length, 0, '不要求警示的項目（如備份，已有專用警示）不通知');
  assert.deepEqual(planAlerts([], [{ checkKey: 'gone', notifiedMinutesAgo: 1 }]).stale, ['gone'], '項目消失就清掉狀態');

  // 實際流程：設好通知通道，製造一個停擺的工作
  await pool.query("DELETE FROM system_jobs WHERE name LIKE 'test-job-%'"); await pool.query('DELETE FROM system_alert_state');
  await pool.query("INSERT INTO system_jobs (name, label, intervalMinutes, lastRunAt, lastOk, runCount) VALUES ('test-job-stalled', '測試停擺', 60, DATE_SUB(NOW(), INTERVAL 300 MINUTE), 1, 1)");
  try {
    resetStatusCache();
    assert.deepEqual(await runStatusAlerts(pool), { skipped: 'noChannel' }, '通知通道沒設定');
    const [none] = await pool.query('SELECT COUNT(*) AS n FROM system_alert_state'); assert.equal(Number(none[0].n), 0);
    await expectStatus(as('admin', 'PUT', '/settings/notifications', { channel: 'smtp', notificationToEmails: 'admin@test.invalid', notifyIndividuals: false, smtpHost: '127.0.0.1', smtpPort: 2525, smtpFrom: 'hr@test.invalid', smtpAuthMethod: 'basic' }), 200);
    mails.length = 0;
    const first = await runStatusAlerts(pool);
    assert.ok(first.notified >= 1);
    for (let i = 0; i < 40 && mails.length < 1; i += 1) await sleep(100);
    const mailText = (m) => { const part = m.body.split('\n\n').slice(1).join('\n\n'); return `${m.body}\n${Buffer.from(part.replace(/\s/g, ''), 'base64').toString('utf8')}`; };
    assert.ok(mails.some((m) => mailText(m).includes('測試停擺')), '警示信要列出異常的項目');
    const subjectsBefore = mails.length;
    const second = await runStatusAlerts(pool);
    assert.equal(second.notified, 0, '同一項 24 小時內不重複通知');
    await sleep(300); assert.equal(mails.length, subjectsBefore);
    // 恢復
    await pool.query("UPDATE system_jobs SET lastRunAt = NOW() WHERE name = 'test-job-stalled'");
    const third = await runStatusAlerts(pool);
    assert.equal(third.recovered, 1);
    for (let i = 0; i < 40 && mails.length <= subjectsBefore; i += 1) await sleep(100);
    assert.ok(mails.some((m) => mailText(m).includes('已恢復正常')), '恢復要通知');
    const [left] = await pool.query("SELECT COUNT(*) AS n FROM system_alert_state WHERE checkKey = 'job:test-job-stalled'"); assert.equal(Number(left[0].n), 0);
    // 通道寄送結果有記錄（系統狀態的「通知」項目）
    const after = await expectStatus(as('admin', 'GET', '/system-status?force=1'), 200);
    assert.equal(after.items.find((i) => i.key === 'notify.channel').status, 'ok');
  } finally {
    await pool.query("DELETE FROM system_jobs WHERE name LIKE 'test-job-%'"); await pool.query('DELETE FROM system_alert_state');
    await expectStatus(as('admin', 'PUT', '/settings/notifications', { channel: 'none', notifyIndividuals: true, smtpHost: '127.0.0.1', smtpPort: 2525, smtpFrom: 'hr@test.invalid', smtpAuthMethod: 'basic' }), 200);
  }
});

test('權限目錄：每個功能實際擋與放行的角色，和「帳號與權限」的權限對照表一致', async () => {
  const { PERMISSIONS, ROLES } = await import('../permissions.js');
  const sub = (p) => p.replace('{month}', '2027-01').replace('{peer}', who.a.eid);
  const asRole = { admin: 'admin', hr: 'hr', manager: 'mgr', employee: 'a' };
  const problems = [];
  let probed = 0;
  for (const g of PERMISSIONS) {
    for (const item of g.items) {
      const p = item.probe;
      if (!p) continue;
      for (const role of ROLES) {
        const level = item.levels[role];
        if (level !== 'none' && p.negativeOnly) continue;                                   // 會真的做事，只在該被擋的角色上試
        if (level !== 'none' && p.scopeSensitive && role !== 'admin' && role !== 'hr') continue; // 目標是假資料，主管可能被範圍檢查擋
        const r = await as(asRole[role], p.method, sub(p.path), p.body);
        probed += 1;
        const blocked = r.s === 403 || r.s === 401;
        if ((level === 'none') !== blocked) problems.push(`${g.group}.${item.key} / ${role}：目錄寫「${level}」，實際 HTTP ${r.s}（${p.method} ${p.path}）`);
      }
    }
  }
  assert.ok(probed > 150, `只驗證了 ${probed} 個組合`);
  assert.deepEqual(problems, []);

  // 權限對照表的 API：只有管理員看得到，而且不透露測試用的 probe
  for (const k of ['hr', 'mgr', 'a']) await expectStatus(as(k, 'GET', '/permissions'), 403, k);
  const catalog = await expectStatus(as('admin', 'GET', '/permissions'), 200);
  assert.deepEqual(catalog.roles, ['admin', 'hr', 'manager', 'employee']);
  assert.equal(JSON.stringify(catalog).includes('probe'), false);
  assert.ok(catalog.groups.length >= 6 && catalog.groups.every((g) => g.items.length > 0));
});

test('考勤確認基準：計薪區間的期間、日期歸屬、涵蓋的期間（含切換當月的銜接）', async () => {
  const { rangeFor, keyOfDateFor, keysOverlappingFor, latestEndedKeyFor } = await import('../attendanceConfirm.js');
  const cal = { basis: 'calendar', payPeriodFrom: null };
  const per = { basis: 'payPeriod', payPeriodFrom: '2025-02' };
  // 日曆月：維持原本的做法
  assert.deepEqual(rangeFor('2025-03', cal), { from: '2025-03-01', to: '2025-03-31', kind: 'calendar' });
  // 計薪區間（截止日 25）：薪資月份 2025-03 ＝ 02/26 ～ 03/25；切換的第一期（2025-02）從上一個日曆月的隔天開始，不和日曆月已確認的日子重複
  assert.deepEqual(rangeFor('2025-03', per, 25), { from: '2025-02-26', to: '2025-03-25', kind: 'payPeriod' });
  assert.deepEqual(rangeFor('2025-02', per, 25), { from: '2025-02-01', to: '2025-02-25', kind: 'payPeriod' });
  assert.deepEqual(rangeFor('2025-01', per, 25), { from: '2025-01-01', to: '2025-01-31', kind: 'calendar' });   // 切換之前仍是日曆月
  assert.deepEqual(rangeFor('2025-01', per, 25).kind, 'calendar');
  assert.deepEqual(rangeFor('2025-04', per, 20), { from: '2025-03-21', to: '2025-04-20', kind: 'payPeriod' });   // 截止日取自計薪規則，不是寫死 25
  // 跨年
  assert.deepEqual(rangeFor('2026-01', { basis: 'payPeriod', payPeriodFrom: '2025-02' }, 25), { from: '2025-12-26', to: '2026-01-25', kind: 'payPeriod' });
  // 每一天都剛好屬於一個期間（不漏、不重複）
  for (let d = Date.parse('2025-01-01T00:00:00Z'); d <= Date.parse('2025-06-30T00:00:00Z'); d += 86400000) {
    const date = new Date(d).toISOString().slice(0, 10);
    const key = keyOfDateFor(date, per, 25);
    const r = rangeFor(key, per, 25);
    assert.ok(date >= r.from && date <= r.to, `${date} 不在 ${key}（${r.from}～${r.to}）`);
    const owners = ['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06', '2025-07'].filter((k) => { const x = rangeFor(k, per, 25); return date >= x.from && date <= x.to; });
    assert.equal(owners.length, 1, `${date} 屬於 ${owners.join('、')}`);
  }
  assert.equal(keyOfDateFor('2025-03-25', per, 25), '2025-03');
  assert.equal(keyOfDateFor('2025-03-26', per, 25), '2025-04');
  assert.equal(keyOfDateFor('2025-01-30', per, 25), '2025-01');   // 切換之前
  assert.equal(keyOfDateFor('2025-02-26', per, 25), '2025-03');
  // 薪資區間涵蓋哪些確認期間：計薪區間基準只有這一期；日曆月基準是跨到的兩個月；切換當月要同時含日曆月與第一期
  assert.deepEqual(keysOverlappingFor('2025-02-26', '2025-03-25', per, 25), ['2025-03']);
  assert.deepEqual(keysOverlappingFor('2025-02-26', '2025-03-25', cal, 25), ['2025-02', '2025-03']);
  assert.deepEqual(keysOverlappingFor('2025-01-26', '2025-02-25', per, 25), ['2025-01', '2025-02']);
  // 預設要看的期間＝最近一個已經結束的：12/26 起 12 月薪資（11/26～12/25）就結束了；12/25 當天還沒
  const dec = { basis: 'payPeriod', payPeriodFrom: '2025-02' };
  assert.equal(latestEndedKeyFor('2026-12-26', dec, 25), '2026-12');
  assert.equal(latestEndedKeyFor('2026-12-25', dec, 25), '2026-11');
  assert.equal(latestEndedKeyFor('2026-12-25', cal, 25), '2026-11');
  assert.equal(latestEndedKeyFor('2026-12-31', cal, 25), '2026-11');
  assert.equal(latestEndedKeyFor('2027-01-01', cal, 25), '2026-12');
});

test('考勤確認基準：設定的驗證、期間與自訂查看區間的 API', async () => {
  const save = (body) => as('hr', 'PUT', '/attendance-confirm-settings', { deadlineDays: 3, ...body });
  try {
    const ctx = await expectStatus(as('a', 'GET', '/attendance-confirm/context'), 200);   // 員工也能讀（畫面要用它決定預設期間）
    assert.equal(ctx.basis, 'calendar'); assert.ok(/^\d{4}-\d{2}$/.test(ctx.defaultMonth));
    // 切換基準的驗證：要指定開始月份、必須是未來的月份
    await expectStatus(save({ basis: 'weekly' }), 400);
    await expectStatus(save({ basis: 'payPeriod' }), 400);
    await expectStatus(save({ basis: 'payPeriod', payPeriodFrom: '2020-01' }), 400);
    await expectStatus(save({ basis: 'payPeriod', payPeriodFrom: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7) }), 400);
    await expectStatus(save({ basis: 'payPeriod', payPeriodFrom: '2091-01' }), 200);
    let settings = await expectStatus(as('hr', 'GET', '/attendance-confirm-settings'), 200);
    assert.deepEqual([settings.basis, settings.payPeriodFrom], ['payPeriod', '2091-01']);
    await expectStatus(save({ basis: 'calendar' }), 200);
    settings = await expectStatus(as('hr', 'GET', '/attendance-confirm-settings'), 200);
    assert.deepEqual([settings.basis, settings.payPeriodFrom], ['calendar', null]);
    await expectStatus(as('mgr', 'PUT', '/attendance-confirm-settings', { deadlineDays: 3, basis: 'payPeriod', payPeriodFrom: '2091-01' }), 403);

    // 期間（直接寫資料庫模擬「已經切換」，過去的月份才能驗證確認的限制）
    await pool.query("UPDATE attendance_confirm_settings SET basis = 'payPeriod', payPeriodFrom = '2025-02' WHERE id = 1");
    const list = await expectStatus(as('hr', 'GET', '/attendance-confirmations?month=2025-03'), 200);
    assert.deepEqual([list.from, list.to, list.kind, list.basis], ['2025-02-26', '2025-03-25', 'payPeriod', 'payPeriod']);
    assert.equal(list.deadline, '2025-03-28', '截止日＝期間結束後再加確認期限天數');
    const first = await expectStatus(as('hr', 'GET', '/attendance-confirmations?month=2025-02'), 200);
    assert.deepEqual([first.from, first.to], ['2025-02-01', '2025-02-25']);
    const before = await expectStatus(as('hr', 'GET', '/attendance-confirmations?month=2025-01'), 200);
    assert.deepEqual([before.from, before.to, before.kind], ['2025-01-01', '2025-01-31', 'calendar']);
    // 還沒結束的期間不能確認；已結束但沒有紀錄也不能
    await expectStatus(as('a', 'POST', '/my-attendance/2091-03/confirm', {}), 409);
    await expectStatus(as('a', 'POST', '/my-attendance/2025-03/confirm', {}), 400);
    // 已經有確認紀錄的月份，不能再改基準
    await pool.query("INSERT INTO attendance_confirmations (employeeId, month, status) VALUES (?, '2091-05', 'confirmed')", [who.a.eid]);
    await expectStatus(save({ basis: 'payPeriod', payPeriodFrom: '2091-02' }), 409);
    await pool.query("DELETE FROM attendance_confirmations WHERE month = '2091-05'");

    // 自訂查看區間（只供查看與逐日處理）：起迄日要一起填、起日不晚於迄日、最多 93 天
    await expectStatus(as('hr', 'GET', '/attendance-confirmations?month=2025-03&from=2025-03-01'), 400);
    await expectStatus(as('hr', 'GET', '/attendance-confirmations?month=2025-03&from=2025-03-10&to=2025-03-01'), 400);
    await expectStatus(as('hr', 'GET', '/attendance-confirmations?month=2025-03&from=2025-01-01&to=2025-06-30'), 400);
    const custom = await expectStatus(as('hr', 'GET', '/attendance-confirmations?month=2025-03&from=2025-03-10&to=2025-03-20'), 200);
    assert.deepEqual([custom.custom, custom.from, custom.to], [true, '2025-03-10', '2025-03-20']);
    const mine = await expectStatus(as('a', 'GET', '/my-attendance/2025-03?from=2025-03-10&to=2025-03-20'), 200);
    assert.deepEqual([mine.custom, mine.from, mine.to], [true, '2025-03-10', '2025-03-20']);
    const mineDefault = await expectStatus(as('a', 'GET', '/my-attendance/2025-03'), 200);
    assert.deepEqual([mineDefault.custom, mineDefault.from, mineDefault.to], [false, '2025-02-26', '2025-03-25']);
  } finally {
    await pool.query("UPDATE attendance_confirm_settings SET basis = 'calendar', payPeriodFrom = NULL WHERE id = 1");
    await pool.query("DELETE FROM attendance_confirmations WHERE month >= '2091-01'");
  }
});

test('考勤確認：月份可以清掉，只填起迄日時以起日所屬的期間為準；都沒有就提示', async () => {
  // 月份清掉也沒有起迄日：沒有東西可以看
  await expectStatus(as('hr', 'GET', '/attendance-confirmations?month='), 400);
  await expectStatus(as('hr', 'GET', '/attendance-confirmations'), 400);
  await expectStatus(as('a', 'GET', '/my-attendance/auto'), 400);
  // 只填起迄日（月份空白或 auto）：期間以起日所屬為準，仍是自訂查看區間
  const list = await expectStatus(as('hr', 'GET', '/attendance-confirmations?month=&from=2025-03-10&to=2025-03-20'), 200);
  assert.deepEqual([list.month, list.custom, list.from, list.to, list.periodFrom, list.periodTo], ['2025-03', true, '2025-03-10', '2025-03-20', '2025-03-01', '2025-03-31']);
  const mine = await expectStatus(as('a', 'GET', '/my-attendance/auto?from=2025-03-10&to=2025-03-20'), 200);
  assert.deepEqual([mine.month, mine.custom], ['2025-03', true]);
  const person = await expectStatus(as('hr', 'GET', `/attendance-confirmations/${who.a.eid}?month=auto&from=2025-03-10&to=2025-03-20`), 200);
  assert.equal(person.month, '2025-03');
  // 格式錯的月份仍然擋下
  await expectStatus(as('hr', 'GET', '/attendance-confirmations?month=2025-3'), 400);
});

test('快速選取薪資區間：本期與上一期依計薪規則的截止日算出（不寫死 25）', async () => {
  const { currentPeriodsFor } = await import('../attendanceConfirm.js');
  const at = (today, cutoff) => { const p = currentPeriodsFor(today, cutoff); return [p.current.key, p.current.from, p.current.to, p.previous.key, p.previous.from, p.previous.to]; };
  // 截止日當天，本期還沒結束；隔天本期就變成剛開始的下一期，剛結束的變成「上一期」
  assert.deepEqual(at('2026-12-25', 25), ['2026-12', '2026-11-26', '2026-12-25', '2026-11', '2026-10-26', '2026-11-25']);
  assert.deepEqual(at('2026-12-26', 25), ['2027-01', '2026-12-26', '2027-01-25', '2026-12', '2026-11-26', '2026-12-25']);
  assert.deepEqual(at('2026-12-01', 25), ['2026-12', '2026-11-26', '2026-12-25', '2026-11', '2026-10-26', '2026-11-25']);
  // 跨年
  assert.deepEqual(at('2027-01-10', 25), ['2027-01', '2026-12-26', '2027-01-25', '2026-12', '2026-11-26', '2026-12-25']);
  // 截止日不是 25：取自計薪規則
  assert.deepEqual(at('2026-03-05', 20), ['2026-03', '2026-02-21', '2026-03-20', '2026-02', '2026-01-21', '2026-02-20']);
  assert.deepEqual(at('2026-03-21', 20), ['2026-04', '2026-03-21', '2026-04-20', '2026-03', '2026-02-21', '2026-03-20']);
  // 閏年的二月
  assert.deepEqual(at('2028-03-10', 25), ['2028-03', '2028-02-26', '2028-03-25', '2028-02', '2028-01-26', '2028-02-25']);
  // API：任何登入者都拿得到；日期和計薪規則的截止日一致
  const ctx = await expectStatus(as('a', 'GET', '/attendance-confirm/context'), 200);
  const [[row]] = await pool.query('SELECT cutoffDay FROM payroll_settings WHERE id = 1');
  assert.ok(ctx.periods.current.to.endsWith(`-${String(row?.cutoffDay ?? 25).padStart(2, '0')}`) || ctx.periods.current.to.slice(8) === String(row?.cutoffDay ?? 25));
  assert.equal(ctx.periods.previous.to < ctx.periods.current.from, true, '上一期在本期之前，沒有重疊');
});

test('異常說明選項可自訂：必須填寫說明、適用的異常、停用、順序與至少保留的選項', async () => {
  const eid = who.a.eid;
  const rec = (date, inTime, outTime, status = 'normal') => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', ?, ?, ?)", [eid, date, inTime, outTime, status]);
  await rec('2093-03-04', '09:20', '18:00');              // 遲到
  await rec('2093-03-05', '09:00', '17:00');              // 早退
  await rec('2093-03-06', null, null, 'missing');         // 缺卡
  const explain = (date, body = {}) => as('a', 'PUT', '/my-attendance/explanations', { date, category: 'traffic', reason: '塞車', ...body });
  const opts = () => expectStatus(as('a', 'GET', '/attendance-explanation-options'), 200);   // 員工也讀得到（做下拉選單、顯示歷史名稱）
  const byCode = (list, code) => list.find((o) => o.code === code);
  try {
    let list = await opts();
    assert.deepEqual(list.filter((o) => o.isBuiltin).map((o) => o.code), ['forgot', 'outing', 'traffic', 'system', 'other']);
    assert.ok(list.every((o) => o.requireReason && o.active), '預設行為和以前一樣：全部啟用、全部必填');
    // 權限：只有人資與管理員能改
    await expectStatus(as('a', 'POST', '/attendance-explanation-options', { labelZh: '偷改' }), 403);
    await expectStatus(as('mgr', 'PUT', `/attendance-explanation-options/${byCode(list, 'traffic').id}`, { requireReason: false }), 403);

    // 預設必填：沒寫說明被擋；改成選填後可以只選選項、不寫說明
    await expectStatus(explain('2093-03-04', { reason: '' }), 400);
    await expectStatus(as('hr', 'PUT', `/attendance-explanation-options/${byCode(list, 'traffic').id}`, { requireReason: false }), 200);
    await expectStatus(explain('2093-03-04', { reason: '' }), 200);
    let day = (await expectStatus(as('a', 'GET', '/my-attendance/2093-03'), 200)).days.find((x) => x.date === '2093-03-04');
    assert.deepEqual([day.explanation.category, day.explanation.reason, day.explanation.status], ['traffic', '', 'pending']);
    // 其他選項仍然必填
    await expectStatus(explain('2093-03-04', { category: 'other', reason: ' ' }), 400);

    // 新增自訂選項：名稱必填、不能重複；只適用於缺卡
    await expectStatus(as('hr', 'POST', '/attendance-explanation-options', { labelZh: ' ' }), 400);
    await expectStatus(as('hr', 'POST', '/attendance-explanation-options', { labelZh: '其他' }), 409);
    const created = await expectStatus(as('hr', 'POST', '/attendance-explanation-options', { labelZh: '請喪假中', labelEn: 'Bereavement', requireReason: false, appliesLate: false, appliesEarly: false, appliesMissing: true }), 201);
    const custom = byCode(created.options, `c${created.id}`);
    assert.deepEqual([custom.labelZh, custom.labelEn, custom.requireReason, custom.isBuiltin, custom.active], ['請喪假中', 'Bereavement', false, false, true]);
    await expectStatus(explain('2093-03-06', { category: custom.code, reason: '' }), 200);          // 缺卡：適用、選填
    await expectStatus(explain('2093-03-04', { category: custom.code, reason: '' }), 400);          // 遲到：不適用
    // 停用的選項員工不能選，歷史說明仍找得到它的名稱
    await expectStatus(as('hr', 'PUT', `/attendance-explanation-options/${custom.id}`, { active: false }), 200);
    await expectStatus(explain('2093-03-06', { category: custom.code, reason: '' }), 400);
    day = (await expectStatus(as('a', 'GET', '/my-attendance/2093-03'), 200)).days.find((x) => x.date === '2093-03-06');
    assert.equal(day.explanation.category, custom.code);
    assert.equal(byCode(await opts(), custom.code).labelZh, '請喪假中');
    await expectStatus(as('hr', 'PUT', `/attendance-explanation-options/${custom.id}`, { labelZh: '' }), 400);

    // 排序：要提供完整清單；改完順序生效
    list = await opts();
    await expectStatus(as('hr', 'PUT', '/attendance-explanation-options/order', { ids: list.map((o) => o.id).slice(1) }), 400);
    const reversed = list.map((o) => o.id).reverse();
    assert.deepEqual((await expectStatus(as('hr', 'PUT', '/attendance-explanation-options/order', { ids: reversed }), 200)).map((o) => o.id), reversed);

    // 遲到、早退、缺卡每一種至少要有一個啟用的選項：把能選的都停用，最後一個會被擋下並還原
    list = await opts();
    const lateOnes = list.filter((o) => o.active && o.appliesLate);
    for (const o of lateOnes.slice(0, -1)) await expectStatus(as('hr', 'PUT', `/attendance-explanation-options/${o.id}`, { active: false }), 200);
    const last = lateOnes.at(-1);
    await expectStatus(as('hr', 'PUT', `/attendance-explanation-options/${last.id}`, { active: false }), 409);
    assert.equal(byCode(await opts(), last.code).active, true, '被擋下的變更要還原');
  } finally {
    await pool.query("DELETE FROM attendance_explanations WHERE employeeId = ? AND date LIKE '2093-03-%'", [eid]);
    await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date LIKE '2093-03-%'", [eid]);
    await pool.query('DELETE FROM attendance_explanation_options WHERE isBuiltin = FALSE');
    await pool.query("UPDATE attendance_explanation_options SET requireReason = TRUE, active = TRUE, appliesLate = TRUE, appliesEarly = TRUE, appliesMissing = TRUE, sortOrder = FIELD(code, 'forgot', 'outing', 'traffic', 'system', 'other') * 10");
  }
});

test('更正打卡申請可以停用：停用後擋下新申請（後端），已送出的待處理申請仍可取消與處理', async () => {
  const eid = who.a.eid;
  await pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, '2093-04-02', '09:00', '18:00', NULL, NULL, 'missing')", [eid]);
  const save = (body) => as('hr', 'PUT', '/attendance-confirm-settings', { deadlineDays: 3, ...body });
  const request = () => as('a', 'POST', '/my-attendance/corrections', { date: '2093-04-02', clockIn: '09:00', clockOut: '18:00', reason: '打卡機沒讀到' });
  try {
    assert.equal((await expectStatus(as('a', 'GET', '/attendance-confirm/context'), 200)).correctionEnabled, true, '預設啟用');
    const first = await expectStatus(request(), 201);                                       // 啟用時可以申請
    await expectStatus(save({ correctionEnabled: false, correctionDisabledNote: '請直接找人資補登' }), 200);
    const ctx = await expectStatus(as('a', 'GET', '/attendance-confirm/context'), 200);
    assert.deepEqual([ctx.correctionEnabled, ctx.correctionDisabledNote], [false, '請直接找人資補登']);
    await expectStatus(request(), 403);                                                      // 停用：新申請被擋下
    await expectStatus(as('a', 'DELETE', `/my-attendance/corrections/${first.id}`), 200);    // 已送出的待處理申請仍可取消
    await expectStatus(as('mgr', 'PUT', '/attendance-confirm-settings', { deadlineDays: 3, correctionEnabled: true }), 403);
    await expectStatus(save({ correctionEnabled: true }), 200);
    assert.equal((await expectStatus(as('a', 'GET', '/attendance-confirm/context'), 200)).correctionEnabled, true);
    await expectStatus(request(), 201);
  } finally {
    await pool.query("DELETE FROM attendance_corrections WHERE employeeId = ? AND date = '2093-04-02'", [eid]);
    await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date = '2093-04-02'", [eid]);
    await pool.query('UPDATE attendance_confirm_settings SET correctionEnabled = TRUE, correctionDisabledNote = NULL WHERE id = 1');
  }
});

test('幾點後到班需請假：開關、兩種模式、補請假後消失，以及每日工時', async () => {
  const eid = who.a.eid;
  const rec = (date, inTime, outTime) => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', ?, ?, 'normal')", [eid, date, inTime, outTime]);
  await rec('2093-05-04', '10:30', '19:00');   // 晚於 10:00
  await rec('2093-05-05', '09:20', '18:00');   // 一般遲到
  await rec('2093-05-06', '13:32', '18:40');   // 下午才到
  const records = async () => (await expectStatus(as('hr', 'GET', '/attendance/records?year=2093&month=5'), 200)).filter((r) => r.employeeId === eid);
  const at = async (day) => (await records()).find((r) => String(r.date).slice(0, 10) === `2093-05-0${day}`);
  const kindsOf = async (day) => (await expectStatus(as('a', 'GET', '/my-attendance/2093-05'), 200)).days.find((x) => x.date === `2093-05-0${day}`)?.kinds;
  const put = (body) => as('hr', 'PUT', '/attendance/must-leave-settings', body);
  try {
    // 權限與驗證；預設關閉
    await expectStatus(as('mgr', 'GET', '/attendance/must-leave-settings'), 403);
    assert.deepEqual(await expectStatus(as('hr', 'GET', '/attendance/must-leave-settings'), 200), { enabled: false, after: '10:00', mode: 'abnormal' });
    await expectStatus(put({ enabled: true, after: '25:00', mode: 'mark' }), 400);
    await expectStatus(put({ enabled: true, after: '9:5', mode: 'mark' }), 400);

    // 每日工時：下班減上班，扣掉與午休 12:00–13:00 重疊的部分；沒碰到午休就不扣
    assert.deepEqual([(await at(4)).totalMinutes, (await at(5)).totalMinutes, (await at(6)).totalMinutes], [450, 520 - 60, 308]);
    // 關閉時完全不影響：沒有需請假標示，遲到照算
    assert.equal((await at(4)).needLeave, false);
    assert.equal((await at(4)).lateMinutes, 90 - 0);

    // 模式「只標示」：標示需請假，遲到照算、不列入異常
    await expectStatus(put({ enabled: true, after: '10:00', mode: 'mark' }), 200);
    assert.deepEqual([(await at(4)).needLeave, (await at(5)).needLeave, (await at(6)).needLeave], [true, false, true]);
    assert.equal((await at(4)).lateMinutes, 90);
    assert.ok(!(await kindsOf(4)).includes('needLeave'));

    // 模式「當成異常」：該日不再計遲到，列入待說明；一般遲到不受影響
    await expectStatus(put({ enabled: true, after: '10:00', mode: 'abnormal' }), 200);
    assert.equal((await at(4)).lateMinutes, 0);
    assert.equal((await at(5)).lateMinutes, 20);
    assert.ok((await kindsOf(4)).includes('needLeave'));
    assert.ok(!(await kindsOf(5)).includes('needLeave'));
    // 可以用「遲到」適用的選項說明；人資接受並免計後不再標示
    await expectStatus(as('a', 'PUT', '/my-attendance/explanations', { date: '2093-05-04', category: 'traffic', reason: '塞車' }), 200);

    // 補了涵蓋缺口（09:00 到 10:30）的請假就消失；只補一半仍然需請假
    const [[type]] = await pool.query('SELECT id FROM leave_types LIMIT 1');
    const [leave] = await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, startTime, endTime, days, reason, status) VALUES (?, ?, '2093-05-04', '2093-05-04', '09:00', '10:00', 0.125, 't', 'approved')", [eid, type.id]);
    assert.equal((await at(4)).needLeave, true, '只請到 10:00，10:00 到 10:30 仍有缺口');
    await pool.query("UPDATE leave_applications SET endTime = '10:30' WHERE id = ?", [leave.insertId]);
    assert.equal((await at(4)).needLeave, false);
    assert.equal((await at(4)).lateMinutes, 0);
    await pool.query('DELETE FROM leave_applications WHERE id = ?', [leave.insertId]);

    // 時間改成 11:00：10:30 到班不算；13:32 仍算
    await expectStatus(put({ enabled: true, after: '11:00', mode: 'abnormal' }), 200);
    assert.deepEqual([(await at(4)).needLeave, (await at(6)).needLeave], [false, true]);
  } finally {
    await pool.query('DELETE FROM late_grace_settings');
    await pool.query("DELETE FROM attendance_explanations WHERE employeeId = ? AND date LIKE '2093-05%'", [eid]);
    await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date LIKE '2093-05%'", [eid]);
  }
});

test('補齊整天未打卡的上班日：只補該上班的日子、補到資料截止日、預覽不寫入、重複執行不會重複', async () => {
  const eid = who.a.eid;
  const [[orig]] = await pool.query('SELECT attendanceSource, attendanceSourceSince, joinDate FROM employees WHERE employeeId = ?', [eid]);
  await pool.query("UPDATE employees SET attendanceSource = 'import', attendanceSourceSince = NULL, joinDate = '2090-01-01' WHERE employeeId = ?", [eid]);
  await pool.query('DELETE FROM employee_compensation WHERE employeeId = ? AND payType = ?', [eid, 'hourly']);
  const punch = (date) => pool.query("INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status) VALUES (?, ?, '09:00', '18:00', '09:00', '18:00', 'normal')", [eid, date]);
  const rows = async () => (await pool.query("SELECT DATE_FORMAT(date, '%Y-%m-%d') d, status, note FROM attendance_records WHERE employeeId = ? AND date LIKE '2093-06%' ORDER BY date", [eid]))[0];
  const [[type]] = await pool.query('SELECT id FROM leave_types LIMIT 1');
  try {
    await punch('2093-06-10'); await punch('2093-06-25');                       // 資料到 6/25 為止
    await pool.query("INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, days, reason, status) VALUES (?, ?, '2093-06-16', '2093-06-16', 1, 't', 'approved')", [eid, type.id]);
    await pool.query("INSERT INTO holidays (date, name, isHoliday) VALUES ('2093-06-17', '測試假日', TRUE) ON DUPLICATE KEY UPDATE isHoliday = TRUE");
    const fill = (body) => as('hr', 'POST', '/attendance/fill-no-punch', body);
    await expectStatus(as('mgr', 'POST', '/attendance/fill-no-punch', { from: '2093-06-01', to: '2093-06-30' }), 403);
    await expectStatus(fill({ from: '2093-06-30', to: '2093-06-01' }), 400);
    await expectStatus(fill({ from: '2090-01-01', to: '2093-01-01' }), 400);

    // 預覽：不寫入
    const preview = await expectStatus(fill({ from: '2093-06-01', to: '2093-06-30', dryRun: true }), 200);
    const mine = preview.employees.find((e) => e.employeeId === eid);
    assert.ok(mine && mine.dates.length > 0);
    assert.equal((await rows()).length, 2, '預覽不會寫入');

    const out = await expectStatus(fill({ from: '2093-06-01', to: '2093-06-30' }), 200);
    const dates = out.employees.find((e) => e.employeeId === eid).dates;
    assert.deepEqual(dates, mine.dates);
    const weekday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
    assert.ok(dates.every((d) => weekday(d) >= 1 && weekday(d) <= 5), '週末不補');
    assert.ok(!dates.includes('2093-06-16') && !dates.includes('2093-06-17'), '請假與放假日不補');
    assert.ok(dates.every((d) => d < '2093-06-25'), '資料截止日（6/25）之後不補');
    assert.ok(dates.includes('2093-06-01') || weekday('2093-06-01') > 5);
    const saved = (await rows()).filter((r) => r.status === 'missing');
    assert.equal(saved.length, dates.length);
    assert.ok(saved.every((r) => r.note === '未打卡（系統補）'));
    // 已經有紀錄的不動；重複執行不會重複補
    assert.equal((await expectStatus(fill({ from: '2093-06-01', to: '2093-06-30' }), 200)).employees.find((e) => e.employeeId === eid), undefined);
    // 補出來的缺卡會出現在考勤紀錄，並成為員工要說明的異常
    const listed = (await expectStatus(as('hr', 'GET', '/attendance/records?year=2093&month=6'), 200)).filter((r) => r.employeeId === eid && r.status === 'missing');
    assert.equal(listed.length, dates.length);
    assert.ok((await expectStatus(as('a', 'GET', '/my-attendance/2093-06'), 200)).days.some((d) => d.kinds.includes('missing')));
  } finally {
    await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date LIKE '2093-06%'", [eid]);
    await pool.query("DELETE FROM leave_applications WHERE employeeId = ? AND startDate = '2093-06-16'", [eid]);
    await pool.query("DELETE FROM holidays WHERE date = '2093-06-17'");
    await pool.query('UPDATE employees SET attendanceSource = ?, attendanceSourceSince = ?, joinDate = ? WHERE employeeId = ?', [orig.attendanceSource, orig.attendanceSourceSince, orig.joinDate, eid]);
  }
});

test('整天未打卡自動補的開關：預設關閉、只有人資與管理員能改', async () => {
  try {
    await expectStatus(as('mgr', 'GET', '/attendance/fill-no-punch-settings'), 403);
    assert.deepEqual(await expectStatus(as('hr', 'GET', '/attendance/fill-no-punch-settings'), 200), { autoFill: false });
    await expectStatus(as('mgr', 'PUT', '/attendance/fill-no-punch-settings', { autoFill: true }), 403);
    await expectStatus(as('hr', 'PUT', '/attendance/fill-no-punch-settings', { autoFill: true }), 200);
    assert.deepEqual(await expectStatus(as('hr', 'GET', '/attendance/fill-no-punch-settings'), 200), { autoFill: true });
    const { autoFillNoPunchDays } = await import('../noPunchFill.js');
    assert.ok((await autoFillNoPunchDays(pool, { from: '2093-01-01', to: '2093-01-02' })).created !== undefined, '開啟時會執行');
    await expectStatus(as('hr', 'PUT', '/attendance/fill-no-punch-settings', { autoFill: false }), 200);
    assert.deepEqual(await autoFillNoPunchDays(pool, { from: '2093-01-01', to: '2093-01-02' }), { skipped: 'off' }, '關閉時排程不做事');
  } finally {
    await pool.query('UPDATE late_grace_settings SET noPunchAutoFill = FALSE');
  }
});

test('Microsoft 365（Graph）寄信：設定驗證與遮蔽、取得 token 並快取、寄信內容、錯誤說明', async () => {
  const { sendMailDirect } = await import('../notifications.js');
  const { clearGraphTokens } = await import('../graphMail.js');
  const realFetch = globalThis.fetch;
  const calls = [];
  let sendStatus = 202; let tokenStatus = 200;
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes('login.microsoftonline.com') && !String(url).includes('graph.microsoft.com')) return realFetch(url, init);
    calls.push({ url: String(url), init });
    if (String(url).includes('login.microsoftonline.com')) return tokenStatus === 200 ? Response.json({ access_token: 'fake-token', expires_in: 3600 }) : Response.json({ error: 'invalid_client', error_description: 'secret expired' }, { status: tokenStatus });
    return sendStatus === 202 ? new Response(null, { status: 202 }) : Response.json({ error: { code: 'ErrorAccessDenied', message: 'denied' } }, { status: sendStatus });
  };
  const body = { channel: 'smtp', mailProvider: 'graph', graphTenantId: 'tenant.example', graphClientId: 'client-id-1', graphClientSecret: 'secret-value', graphSender: 'hr-noreply@example.com', notificationToEmails: 'a@example.com', smtpAuthMethod: 'basic' };
  try {
    // 設定驗證
    await expectStatus(as('hr', 'PUT', '/settings/notifications', body), 403);
    await expectStatus(as('admin', 'PUT', '/settings/notifications', { ...body, graphTenantId: '' }), 400);
    await expectStatus(as('admin', 'PUT', '/settings/notifications', { ...body, graphSender: 'not-an-email' }), 400);
    await pool.query('UPDATE notification_settings SET graph_client_secret = NULL');
    await expectStatus(as('admin', 'PUT', '/settings/notifications', { ...body, graphClientSecret: '' }), 400);
    await expectStatus(as('admin', 'PUT', '/settings/notifications', body), 200);
    // 密碼不回傳明文；留空代表維持原值
    const shown = await expectStatus(as('admin', 'GET', '/settings/notifications'), 200);
    assert.deepEqual([shown.mailProvider, shown.graphTenantId, shown.graphSender, shown.hasGraphClientSecret], ['graph', 'tenant.example', 'hr-noreply@example.com', true]);
    assert.ok(!JSON.stringify(shown).includes('secret-value'));
    await expectStatus(as('admin', 'PUT', '/settings/notifications', { ...body, graphClientSecret: '' }), 200);

    // 寄信：先取 token（租用戶網址、client_credentials），再呼叫寄件信箱的 sendMail；第二封沿用 token
    const pdf = Buffer.from('%PDF-fake');
    await sendMailDirect(pool, { to: 'emp@example.com', subject: '薪資單', text: '內容', attachments: [{ filename: 'p.pdf', content: pdf, contentType: 'application/pdf' }] });
    assert.ok(calls[0].url.includes('/tenant.example/oauth2/v2.0/token'));
    assert.ok(String(calls[0].init.body).includes('grant_type=client_credentials'));
    assert.equal(calls[1].url, 'https://graph.microsoft.com/v1.0/users/hr-noreply%40example.com/sendMail');
    assert.equal(calls[1].init.headers.Authorization, 'Bearer fake-token');
    const payload = JSON.parse(calls[1].init.body);
    assert.deepEqual([payload.message.subject, payload.message.toRecipients[0].emailAddress.address, payload.message.attachments[0].name, payload.message.attachments[0].contentBytes], ['薪資單', 'emp@example.com', 'p.pdf', pdf.toString('base64')]);
    await sendMailDirect(pool, { to: 'emp2@example.com', subject: 's', text: 't' });
    assert.equal(calls.filter((c) => c.url.includes('login.microsoftonline.com')).length, 1, 'token 有快取');
    // 附件太大
    await assert.rejects(sendMailDirect(pool, { to: 'x@example.com', subject: 's', text: 't', attachments: [{ filename: 'big.bin', content: Buffer.alloc(3 * 1024 * 1024 + 1) }] }), /3 MB/);
    // 錯誤說明
    sendStatus = 403;
    await assert.rejects(sendMailDirect(pool, { to: 'x@example.com', subject: 's', text: 't' }), /Mail\.Send/);
    sendStatus = 202; tokenStatus = 401; clearGraphTokens();
    await assert.rejects(sendMailDirect(pool, { to: 'x@example.com', subject: 's', text: 't' }), /用戶端密碼/);
  } finally {
    globalThis.fetch = realFetch;
    await pool.query("UPDATE notification_settings SET mail_provider = 'smtp', graph_tenant_id = NULL, graph_client_id = NULL, graph_client_secret = NULL, graph_sender = NULL, channel = 'none'");
    clearGraphTokens();
  }
});

test('筋斗雲 API 匯入考勤：設定遮蔽、額度估算、取回一次預覽、確認才寫入且不再呼叫雲端、略過規則', async () => {
  const { monthsOf, toRecords, previewImport, confirmImport, CloudError } = await import('../sjdcCloud.js');
  const hrUser = { sub: 9001, username: 'hr-test' }; const otherUser = { sub: 9002, username: 'other' };
  const failure = (promise) => promise.then(() => null, (e) => e);
  const eid = who.a.eid;
  const [[orig]] = await pool.query('SELECT attendanceAccount, attendanceSource, attendanceSourceSince FROM employees WHERE employeeId = ?', [eid]);
  await pool.query("UPDATE employees SET attendanceAccount = 'CLOUD-A', attendanceSource = 'import', attendanceSourceSince = NULL, active = TRUE WHERE employeeId = ?", [eid]);
  const realFetch = globalThis.fetch;
  const calls = [];
  let reply = () => ({ status: '0', data: [] });
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes('cloud.example.test')) return realFetch(url, init);
    calls.push({ url: String(url), body: new URLSearchParams(init.body) });
    return new Response(JSON.stringify(reply(calls.at(-1))), { status: 200 });
  };
  const row = (date, inT, outT, extra = {}) => ({ emp_id: 'CLOUD-A', emp_name: '甲', working_date: date, clock_in_time: inT ? `${date} ${inT}` : '', clock_out_time: outT ? `${date} ${outT}` : '', working_start_time: `${date} 09:00`, working_end_time: `${date} 18:00`, clock_in_loc: '總公司', clock_out_loc: '總公司', ...extra });
  const q = (sql, params) => pool.query(sql, params).then(([r]) => r);
  try {
    // 設定：只有管理員；不回傳明文；網址驗證
    await expectStatus(as('hr', 'GET', '/settings/sjdc-cloud'), 403);
    await expectStatus(as('admin', 'PUT', '/settings/sjdc-cloud', { website: '10.0.0.1', apikey: 'k', userid: 'u', password: 'p' }), 400);
    await expectStatus(as('admin', 'PUT', '/settings/sjdc-cloud', { website: 'https://cloud.example.test/', apikey: 'key-1', userid: 'user-1', password: 'pass-1' }), 200);
    const shown = await expectStatus(as('admin', 'GET', '/settings/sjdc-cloud'), 200);
    assert.deepEqual([shown.website, shown.userid, shown.hasApikey, shown.hasPassword, shown.configured], ['cloud.example.test', 'user-1', true, true, true]);
    assert.ok(!JSON.stringify(shown).includes('pass-1') && !JSON.stringify(shown).includes('key-1'));
    await expectStatus(as('admin', 'PUT', '/settings/sjdc-cloud', { website: 'cloud.example.test', userid: 'user-1' }), 200);   // 密碼、apikey 留空維持原值
    // 額度估算：跨兩個月＝每人 2
    assert.equal(monthsOf('2093-01-26', '2093-02-25'), 0, '未來的日子不取');
    assert.equal(monthsOf('2020-01-26', '2020-02-25'), 2);
    assert.equal(monthsOf('2020-01-01', '2020-01-31'), 1);
    // 資料轉換：同一天多班次取最早簽到、最晚簽退
    const merged = toRecords([row('2020-01-06', '08:55', '12:00'), row('2020-01-06', '13:00', '18:10', { working_start_time: '2020-01-06 13:00' })]);
    assert.deepEqual([merged.length, merged[0].clockIn, merged[0].clockOut, merged[0].shiftStart, merged[0].shiftEnd, merged[0].status], [1, '08:55', '18:10', '09:00', '18:00', 'normal']);

    // 取回預覽（呼叫雲端一次）
    const day = (n) => `2020-01-${String(n).padStart(2, '0')}`;
    await q("INSERT INTO attendance_records (employeeId, date, status, clockIn, clockOut, manualEdited) VALUES (?, ?, 'normal', '10:00', '18:00', TRUE)", [eid, day(8)]);   // 已手動修改
    await q("INSERT INTO attendance_records (employeeId, date, status, clockIn, clockOut) VALUES (?, ?, 'normal', '09:00', '18:00')", [eid, day(9)]);                // 已有打卡
    reply = () => ({ status: '0', data: [row(day(6), '08:58', '18:05'), row(day(7), '', ''), row(day(8), '09:00', '18:00'), row(day(9), '', ''), row(day(10), '09:00', ''), { ...row(day(6), '09:00', '18:00'), emp_id: 'NOBODY' }] });
    await expectStatus(as('mgr', 'POST', '/attendance/sjdc/preview', { from: day(1), to: day(31) }), 403);
    assert.equal((await failure(previewImport(pool, hrUser, { from: '2020-01-01', to: '2093-01-01' }))).status, 400);   // 超過 93 天
    const preview = await previewImport(pool, hrUser, { from: day(1), to: day(31), employeeIds: [eid] });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://cloud.example.test/WebService/atd/get_AtdPunchData.ashx');
    assert.deepEqual([calls[0].body.get('apikey'), calls[0].body.get('userid'), calls[0].body.get('password'), calls[0].body.get('emp_id'), calls[0].body.get('rtn_all_records_by_shift'), calls[0].body.get('date_st')], ['key-1', 'user-1', 'pass-1', 'CLOUD-A', 'Y', day(1)]);
    assert.deepEqual([preview.days, preview.willImport, preview.skippedEdited, preview.skippedHasPunch, preview.noPunchDays, preview.quotaUsed], [5, 3, 1, 1, 2, 1]);
    assert.equal((await q("SELECT COUNT(*) n FROM attendance_records WHERE employeeId = ? AND date = ?", [eid, day(6)]))[0].n, 0, '預覽不寫入');

    // 確認：寫入，不再呼叫雲端；只能確認一次；別人不能確認
    assert.equal((await failure(confirmImport(pool, otherUser, preview.token))).status, 404);
    const done = await confirmImport(pool, hrUser, preview.token);
    assert.equal(calls.length, 1, '確認不會再呼叫雲端');
    assert.equal(done.imported, 3);
    const saved = Object.fromEntries((await q("SELECT DATE_FORMAT(date, '%Y-%m-%d') d, status, clockIn, clockOut, clockInLocation FROM attendance_records WHERE employeeId = ?", [eid])).map((r) => [r.d, r]));
    assert.deepEqual([saved[day(6)].status, String(saved[day(6)].clockIn).slice(0, 5), saved[day(6)].clockInLocation], ['normal', '08:58', '總公司']);
    assert.equal(saved[day(7)].status, 'missing', '班表有排班但沒打卡的日子也補上缺卡');
    assert.equal(String(saved[day(8)].clockIn).slice(0, 5), '10:00', '已手動修改的不覆蓋');
    assert.equal(String(saved[day(9)].clockIn).slice(0, 5), '09:00', '本系統已有打卡、雲端這天沒打卡時不覆蓋');
    assert.equal((await failure(confirmImport(pool, hrUser, preview.token))).status, 404);

    // 雲端拒絕：顯示原因
    reply = () => ({ status: '-1', msg: 'apikey 無效' });
    const refused = await failure(previewImport(pool, hrUser, { from: day(1), to: day(31), employeeIds: [eid] }));
    assert.ok(refused instanceof CloudError && refused.status === 400 && refused.detail.includes('apikey 無效'));
    // 沒有人可匯入
    await pool.query("UPDATE employees SET attendanceSource = 'none' WHERE employeeId = ?", [eid]);
    assert.equal((await failure(previewImport(pool, hrUser, { from: day(1), to: day(31), employeeIds: [eid] }))).status, 400);
  } finally {
    globalThis.fetch = realFetch;
    await pool.query("DELETE FROM attendance_records WHERE employeeId = ? AND date LIKE '2020-01%'", [eid]);
    await pool.query("DELETE FROM import_logs WHERE fileName LIKE '筋斗雲 API%'");
    await pool.query('DELETE FROM sjdc_cloud_settings');
    await pool.query('UPDATE employees SET attendanceAccount = ?, attendanceSource = ?, attendanceSourceSince = ? WHERE employeeId = ?', [orig.attendanceAccount, orig.attendanceSource, orig.attendanceSourceSince, eid]);
  }
});

test('筋斗雲 API 匯入請假與加班：轉換、預覽不寫入、確認才寫入、重複匯入不會重複', async () => {
  const { previewSheets, confirmImport, toLeaveRecords, toOvertimeRecords } = await import('../sjdcCloud.js');
  const hrUser = { sub: 9001, username: 'hr-test' };
  const eid = who.a.eid;
  const [[orig]] = await pool.query('SELECT attendanceAccount, attendanceSource, attendanceSourceSince FROM employees WHERE employeeId = ?', [eid]);
  await pool.query("UPDATE employees SET attendanceAccount = 'CLOUD-A', attendanceSource = 'import', attendanceSourceSince = NULL, active = TRUE WHERE employeeId = ?", [eid]);
  await pool.query("INSERT INTO sjdc_cloud_settings (id, website, apikey, userid, password) VALUES (1, 'cloud.example.test', 'k', 'u', 'p') ON DUPLICATE KEY UPDATE website = VALUES(website)");
  const [[type]] = await pool.query('SELECT id, name FROM leave_types ORDER BY id LIMIT 1');
  const realFetch = globalThis.fetch;
  const calls = [];
  let reply = () => ({ status: '0', data: [] });
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes('cloud.example.test')) return realFetch(url, init);
    calls.push({ url: String(url), body: new URLSearchParams(init.body) });
    return new Response(JSON.stringify(reply()), { status: 200 });
  };
  // 加班核准用簡單的替身（真正的核准邏輯在伺服器行程裡）
  const deps = { applyOvertime: async (id, { approver, reviewNote }) => pool.execute("UPDATE overtime_applications SET status = 'approved', approver = ?, reviewNote = ? WHERE id = ?", [approver, reviewNote, id]), calculateCompHours: (h) => h, applyLeave: async () => { throw new Error('不應呼叫'); } };
  const count = (table, col) => pool.query(`SELECT COUNT(*) n FROM ${table} WHERE employeeId = ? AND ${col} LIKE '2020-02%'`, [eid]).then(([[r]]) => r.n);
  try {
    // 轉換
    const L = toLeaveRecords([{ emp_id: 'X', emp_name: '甲', leave_type_name: '特休', start_dttm: '2020-02-10 09:00', end_dttm: '2020-02-10 18:00', leave_days: '1', leave_hours: '8', reason: '旅遊', leave_data_status: '2' }, { emp_id: '', leave_type_name: '特休' }]);
    assert.deepEqual([L.length, L[0].startDateTime, L[0].endDateTime, L[0].days, L[0].status, L[0].reason], [1, '2020-02-10 09:00:00', '2020-02-10 18:00:00', 1, '已生效', '旅遊']);
    const O = toOvertimeRecords([{ emp_id: 'X', start_dttm: '2020-02-11 18:00', end_dttm: '2020-02-11 20:00', total_hours: '2', actual_start_dttm: '2020-02-11 18:00', actual_end_dttm: '2020-02-11 20:30', actual_total_hours: '2.5', ot_compensation: '2', ot_type_name: '休息日加班', ot_data_status: '2' }]);
    assert.deepEqual([O[0].date, O[0].startTime, O[0].endTime, O[0].hours, O[0].compensation, O[0].onHoliday, O[0].status], ['2020-02-11', '18:00', '20:30', 2.5, 'comp', true, '已生效']);

    // 請假：取回一次，預覽不寫入
    reply = () => ({ status: '0', data: [
      { emp_id: 'CLOUD-A', emp_name: '甲', leave_type_name: type.name, start_dttm: '2020-02-10 09:00', end_dttm: '2020-02-10 18:00', leave_days: '1', leave_hours: '8', reason: '事由', leave_data_status: '2' },
      { emp_id: 'CLOUD-A', emp_name: '甲', leave_type_name: '不存在的假別', start_dttm: '2020-02-12 09:00', end_dttm: '2020-02-12 18:00', leave_days: '1', leave_data_status: '2' },
      { emp_id: 'CLOUD-A', emp_name: '甲', leave_type_name: type.name, start_dttm: '2020-02-13 09:00', end_dttm: '2020-02-13 18:00', leave_days: '1', leave_data_status: '1' },
    ] });
    const lp = await previewSheets(pool, hrUser, 'leave', { from: '2020-02-01', to: '2020-02-29', employeeIds: [eid], balanceMode: 'none' }, deps);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.endsWith('/WebService/atd/get_EmpLeaveData2.ashx'));
    assert.deepEqual([calls[0].body.get('data_status'), calls[0].body.get('last_syn_dttm'), calls[0].body.get('emp_id'), calls[0].body.get('date_st')], ['2', '2000-01-01 00:00:00', 'CLOUD-A', '2020-02-01']);
    assert.deepEqual([lp.fetchedRows, lp.willImport, lp.unmatchedTypes, lp.skippedStatus['審核中'], lp.quotaUsed], [3, 1, ['不存在的假別'], 1, 3]);
    assert.equal(await count('leave_applications', 'startDate'), 0, '預覽不寫入');
    const done = await confirmImport(pool, hrUser, lp.token, deps);
    assert.equal(calls.length, 1, '確認不再呼叫雲端');
    assert.deepEqual([done.kind, done.imported], ['leave', 1]);
    const [[saved]] = await pool.query("SELECT status, source, startTime, days FROM leave_applications WHERE employeeId = ? AND startDate = '2020-02-10'", [eid]);
    assert.deepEqual([saved.status, saved.source, String(saved.startTime).slice(0, 5), Number(saved.days)], ['approved', 'import', '09:00', 1]);
    // 再匯入同一筆：視為已存在
    const again = await previewSheets(pool, hrUser, 'leave', { from: '2020-02-01', to: '2020-02-29', employeeIds: [eid], balanceMode: 'none' }, deps);
    assert.deepEqual([again.willImport, again.existing], [0, 1]);

    // 加班
    reply = () => ({ status: '0', data: [{ emp_id: 'CLOUD-A', emp_name: '甲', start_dttm: '2020-02-11 18:00', end_dttm: '2020-02-11 20:00', total_hours: '2', actual_start_dttm: '2020-02-11 18:00', actual_end_dttm: '2020-02-11 20:30', actual_total_hours: '2.5', ot_compensation: '1', ot_type_name: '工作日加班', reason: '趕工', ot_data_status: '2' }] });
    const op = await previewSheets(pool, hrUser, 'overtime', { from: '2020-02-01', to: '2020-02-29', employeeIds: [eid], balanceMode: 'apply' }, deps);
    assert.ok(calls.at(-1).url.endsWith('/WebService/atd/get_EmpOTData2.ashx'));
    assert.equal(op.willImport, 1);
    assert.equal(await count('overtime_applications', 'date'), 0, '預覽不寫入');
    const od = await confirmImport(pool, hrUser, op.token, deps);
    assert.deepEqual([od.kind, od.imported], ['overtime', 1]);
    const [[ot]] = await pool.query("SELECT status, hours, onHoliday, compensationType FROM overtime_applications WHERE employeeId = ? AND date = '2020-02-11'", [eid]);
    assert.deepEqual([ot.status, Number(ot.hours), !!ot.onHoliday, ot.compensationType], ['approved', 2.5, false, 'pay']);
    await assert.rejects(previewSheets(pool, hrUser, 'bogus', { from: '2020-02-01', to: '2020-02-29' }, deps), /不支援/);
  } finally {
    globalThis.fetch = realFetch;
    await pool.query("DELETE FROM leave_applications WHERE employeeId = ? AND startDate LIKE '2020-02%'", [eid]);
    await pool.query("DELETE FROM overtime_applications WHERE employeeId = ? AND date LIKE '2020-02%'", [eid]);
    await pool.query("DELETE FROM import_logs WHERE fileName LIKE '筋斗雲 API%'");
    await pool.query('DELETE FROM sjdc_cloud_settings');
    await pool.query('UPDATE employees SET attendanceAccount = ?, attendanceSource = ?, attendanceSourceSince = ? WHERE employeeId = ?', [orig.attendanceAccount, orig.attendanceSource, orig.attendanceSourceSince, eid]);
  }
});

test('權限微調：管理員可收回主管與人資的功能（只能收回），後端擋下、可還原，新增路由必須列入對照', async () => {
  const get = (role, path) => as(role, 'GET', path);
  const put = (role, body) => as(role, 'PUT', '/permissions/overrides', body);
  try {
    // 覆蓋檢查：主管或人資能用的路由都要對應到功能；對應不能蓋到沒有主管、人資限制的路由（自己的資料、員工共用）
    const { routes } = await expectStatus(get('admin', '/permissions/coverage'), 200);
    const unmapped = routes.filter((r) => (r.roles.includes('hr') || r.roles.includes('manager')) && !r.item).map((r) => `${r.method} ${r.path}`);
    assert.deepEqual(unmapped, [], `有主管或人資能用的路由沒有列入 permissionRoutes.js：${unmapped.join('、')}`);
    const overlap = routes.filter((r) => r.item && r.roles.length === 0).map((r) => `${r.method} ${r.path}`);
    assert.deepEqual(overlap, [], `對應樣式蓋到沒有角色限制的路由（可能是員工自己的功能）：${overlap.join('、')}`);

    // 權限：只有管理員能改；只能調整人資與主管、且有對應路由的格子
    await expectStatus(put('hr', { item: 'people.employeesView', role: 'manager', revoked: true }), 403);
    await expectStatus(put('admin', { item: 'people.employeesView', role: 'employee', revoked: true }), 400);
    await expectStatus(put('admin', { item: 'people.noSuchItem', role: 'manager', revoked: true }), 400);
    await expectStatus(put('admin', { item: 'my.apply', role: 'manager', revoked: true }), 400);
    await expectStatus(put('admin', { item: 'people.employeesImport', role: 'manager', revoked: true }), 400);   // 主管本來就沒有這個功能

    // 預設：主管能看員工
    await expectStatus(get('mgr', '/employees'), 200);
    assert.deepEqual((await expectStatus(get('mgr', '/permissions/me'), 200)).revoked, []);
    // 收回主管的「員工資料檢視」：主管被擋、人資與管理員不受影響
    await expectStatus(put('admin', { item: 'people.employeesView', role: 'manager', revoked: true }), 200);
    const blocked = await get('mgr', '/employees');
    assert.equal(blocked.s, 403);
    assert.equal(blocked.d.code, 'PERMISSION_REVOKED');
    await expectStatus(get('hr', '/employees'), 200);
    await expectStatus(get('admin', '/employees'), 200);
    assert.deepEqual((await expectStatus(get('mgr', '/permissions/me'), 200)).revoked, ['people.employeesView']);
    // 對照表顯示已收回與可調整
    const catalog = await expectStatus(get('admin', '/permissions'), 200);
    const item = catalog.groups.find((g) => g.key === 'people').items.find((i) => i.key === 'employeesView');
    assert.deepEqual([item.revoked.manager, item.revoked.hr, item.adjustable.manager, item.adjustable.hr], [true, false, true, true]);
    // 收回人資的某功能：人資被擋
    await expectStatus(put('admin', { item: 'attendance.recordsView', role: 'hr', revoked: true }), 200);
    assert.equal((await get('hr', '/attendance/records?year=2026&month=1')).s, 403);
    await expectStatus(get('admin', '/attendance/records?year=2026&month=1'), 200);
    // 還原
    await expectStatus(put('admin', { item: 'people.employeesView', role: 'manager', revoked: false }), 200);
    await expectStatus(get('mgr', '/employees'), 200);
    await expectStatus(put('admin', { reset: true }), 200);
    await expectStatus(get('hr', '/attendance/records?year=2026&month=1'), 200);
  } finally {
    await pool.query('DELETE FROM permission_overrides');
  }
});

test('員工可以查看自己部門已發布的班表（唯讀，不含其他部門與草稿）', async () => {
  const month = '2093-08';
  const [shift] = await pool.query("INSERT INTO shift_types (name, shortName, startTime, endTime, breakMinutes) VALUES ('部門班測試','Q','09:00','18:00',60)");
  const cell = (k, date, published) => pool.query("INSERT INTO work_schedules (employeeId, date, kind, shiftTypeId, published) VALUES (?, ?, 'shift', ?, ?)", [who[k].eid, date, shift.insertId, published]);
  try {
    const [[mine]] = await pool.query('SELECT department FROM employees WHERE employeeId = ?', [who.a.eid]);
    const [others] = await pool.query('SELECT employeeId FROM employees WHERE department <> ? AND active = TRUE', [mine.department]);
    const otherKey = ['b', 'mgr', 'mgrB', 'boss', 'hr'].find((k) => who[k] && others.some((o) => o.employeeId === who[k].eid));
    await cell('a', '2093-08-03', true);
    await cell('a', '2093-08-04', false);                                  // 草稿：員工看不到
    if (otherKey) await cell(otherKey, '2093-08-03', true);               // 別的部門
    const data = await expectStatus(as('a', 'GET', `/schedule/team?month=${month}`), 200);
    assert.ok(data.employees.length >= 1 && data.employees.every((e) => e.department === mine.department), '只有同部門');
    assert.deepEqual(Object.keys(data.employees[0]).sort(), ['department', 'employeeId', 'name'], '不帶內部欄位');
    assert.deepEqual(data.rows.map((r) => `${r.employeeId}|${r.date}`), [`${who.a.eid}|2093-08-03`], '只有已發布、同部門的格子');
    assert.ok(data.rows.every((r) => r.published));
    // 員工仍然不能看全公司的班表或改班表
    await expectStatus(as('a', 'GET', `/schedule?month=${month}`), 403);
    await expectStatus(as('a', 'PUT', '/schedule/cells', { cells: [] }), 403);
    await expectStatus(as('a', 'GET', '/schedule/team?month=bad'), 400);
  } finally {
    await pool.query('DELETE FROM work_schedules WHERE date LIKE ?', ['2093-08%']);
    await pool.query('DELETE FROM shift_types WHERE id = ?', [shift.insertId]);
  }
});

test('登入方式「僅單一登入」：一般帳號不能用密碼登入、改密碼、被重設，管理員保留，沒有單一登入時不能開啟', async () => {
  const put = (body) => as('admin', 'PUT', '/settings/login', body);
  const login = (k) => call(null, 'POST', '/auth/login', { username: who[k].email, password: PASSWORD });
  try {
    // 預設關閉：完全不變
    assert.equal((await expectStatus(call(null, 'GET', '/auth/mode'), 200)).ssoOnly, false);
    await expectStatus(as('hr', 'GET', '/settings/login'), 403);
    await expectStatus(as('hr', 'PUT', '/settings/login', { ssoOnly: true }), 403);
    const state = await expectStatus(as('admin', 'GET', '/settings/login'), 200);
    assert.equal(state.ssoOnly, false);
    if (!state.ssoAvailable) { await expectStatus(put({ ssoOnly: true }), 409); return; }   // 沒有單一登入可用就不能開

    await expectStatus(put({ ssoOnly: true }), 200);
    assert.equal((await expectStatus(call(null, 'GET', '/auth/mode'), 200)).ssoOnly, true);
    // 一般帳號：密碼登入被擋（密碼對才會看到原因；密碼錯仍是一般失敗，不洩漏帳號是否存在）
    const blocked = await login('mgr');
    assert.deepEqual([blocked.s, blocked.d.code], [403, 'SSO_ONLY']);
    const wrong = await call(null, 'POST', '/auth/login', { username: who.mgr.email, password: 'wrong-password' });
    assert.equal(wrong.s, 401);
    // 管理員保留密碼登入；已登入的一般帳號不能改密碼
    await expectStatus(login('admin'), 200);
    assert.equal((await as('mgr', 'PUT', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Another-pass-5678' })).d.code, 'SSO_ONLY');
    // 重設密碼：一般員工不需要；管理員的帳號仍可
    const [[emp]] = await pool.query('SELECT id FROM employees WHERE employeeId = ?', [who.a.eid]);
    assert.equal((await as('hr', 'POST', `/employees/${emp.id}/reset-password`)).d.code, 'SSO_ONLY');
    const [[acct]] = await pool.query('SELECT id FROM users WHERE employee_id = ?', [who.a.eid]);
    assert.equal((await as('admin', 'POST', `/accounts/${acct.id}/reset-password`)).d.code, 'SSO_ONLY');
    const [[adm]] = await pool.query('SELECT id FROM users WHERE employee_id = ?', [who.admin2.eid]);
    await expectStatus(as('admin', 'POST', `/accounts/${adm.id}/reset-password`), 200);
    // 新增員工不顯示臨時密碼
    const created = await expectStatus(as('hr', 'POST', '/employees', { name: '單一登入新人', employeeId: 'T66', department: 'TA', position: 'x', email: 't66@test.invalid', joinDate: '2027-01-01' }), 200);
    assert.equal(created.temporaryPassword, null);

    // 關閉後恢復
    await expectStatus(put({ ssoOnly: false }), 200);
    await expectStatus(login('mgr'), 200);
  } finally {
    await pool.query('DELETE FROM login_settings');
  }
});

test('主管與員工看不到任何人的薪資資料：欄位被移除、薪資相關路由被擋、看不到別人的薪資單', async () => {
  const salaryKeys = /monthlySalary|cashOutAmount|excludeFromPayroll/;
  // 人資看得到，主管與員工的員工清單不含這些欄位
  const hrList = await expectStatus(as('hr', 'GET', '/employees'), 200);
  assert.ok(hrList.some((e) => 'monthlySalary' in e || 'excludeFromPayroll' in e), '人資要看得到（否則這個測試沒意義）');
  const mgrList = await expectStatus(as('mgr', 'GET', '/employees'), 200);
  assert.ok(mgrList.length > 0 && !salaryKeys.test(JSON.stringify(mgrList)), '主管看不到月薪與不列入薪資的旗標');
  await expectStatus(as('a', 'GET', '/employees'), 403);
  // 薪資、獎金、薪資單寄送、福利金額：主管與員工一律擋下
  const peer = hrList.find((e) => e.employeeId === who.b.eid);
  for (const role of ['mgr', 'a']) {
    for (const path of [`/employees/${peer.employeeId}/compensation`, '/payroll/snapshots', '/payroll/records', '/payroll/adjustments?month=2026-11', '/bonus-sheets', '/payslip-mail/2026-11', '/seniority-benefits/rules', '/holiday-benefits/rules', '/benefits/due']) {
      await expectStatus(as(role, 'GET', path), 403, `${role} ${path}`);
    }
    // 薪資單只能看自己的；沒有任何用員編取得別人薪資單的路徑
    const mine = await expectStatus(as(role, 'GET', '/my-payslips'), 200);
    assert.ok(Array.isArray(mine.payslips));
    await expectStatus(as(role, 'GET', `/my-payslips/2026-11?employeeId=${peer.employeeId}`), 404);
  }
  // 主管不能寫入薪資
  assert.equal((await as('mgr', 'PUT', `/employees/${peer.id}`, { ...peer, monthlySalary: 99999 })).s, 403);
});

test('班表同步到筋斗雲：週末與假日有設定、其他空白視為上班；只推已發布、今天以後、有變動的；一人失敗不影響其他人；額度上限；與筋斗雲比對', async () => {
  const { planScheduleSync, pushScheduleSync, saveScheduleSyncSettings, compareWithCloud } = await import('../sjdcSchedule.js');
  const { CloudError } = await import('../sjdcCloud.js');
  const user = { username: 'hr-test' };
  const cEid = who.mgr.eid;
  const orig = Object.fromEntries(await Promise.all([who.a.eid, who.b.eid, cEid].map(async (eid) => [eid, (await pool.query('SELECT attendanceAccount, attendanceSource, scheduleMode FROM employees WHERE employeeId = ?', [eid]))[0][0]])));
  await pool.query("UPDATE employees SET attendanceAccount = 'CLOUD-A', attendanceSource = 'import', scheduleMode = 'fixed' WHERE employeeId = ?", [who.a.eid]);
  await pool.query("UPDATE employees SET attendanceAccount = 'SYS-B', attendanceSource = 'system' WHERE employeeId = ?", [who.b.eid]);
  await pool.query("UPDATE employees SET attendanceAccount = 'CLOUD-C', attendanceSource = 'import', scheduleMode = 'fixed' WHERE employeeId = ?", [cEid]);
  await pool.query("INSERT INTO sjdc_cloud_settings (id, website, apikey, userid, password) VALUES (1, 'cloud.example.test', 'k', 'u', 'p') ON DUPLICATE KEY UPDATE website = VALUES(website)");
  const [s1] = await pool.query("INSERT INTO shift_types (name, shortName, startTime, endTime, breakMinutes) VALUES ('同步班一','甲','09:00','18:00',60)");
  const [s2] = await pool.query("INSERT INTO shift_types (name, shortName, startTime, endTime, breakMinutes) VALUES ('同步班二','乙','13:00','22:00',60)");
  const cell = (eid, date, shiftId, published = true) => pool.query("INSERT INTO work_schedules (employeeId, date, kind, shiftTypeId, published) VALUES (?, ?, 'shift', ?, ?)", [eid, date, shiftId, published]);
  const offCell = (eid, date) => pool.query("INSERT INTO work_schedules (employeeId, date, kind, offType, published) VALUES (?, ?, 'off', 'rest_day', TRUE)", [eid, date]);
  const realFetch = globalThis.fetch;
  const calls = [];
  let replies = {}; let scheduleReply = { status: '0', data: [] }; let userReply = { status: '0', data: [] };
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes('cloud.example.test')) return realFetch(url, init);
    const body = new URLSearchParams(init.body);
    if (String(url).includes('get_UserData')) return new Response(JSON.stringify(userReply), { status: 200 });   // 員工所屬群組（不算在 calls 裡）
    if (String(url).includes('get_AtdSchedule')) { calls.push({ url: String(url), get: Object.fromEntries(body) }); return new Response(JSON.stringify(scheduleReply), { status: 200 }); }
    const data = JSON.parse(body.get('data'));
    calls.push({ url: String(url), data });
    return new Response(JSON.stringify(replies[data[0].emp_id] ?? { status: '0' }), { status: 200 });
  };
  const month = '2093-09';
  const dates = Array.from({ length: 30 }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const dow = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
  const monday = dates.find((d) => dow(d) === 1); const tuesday = dates.find((d) => dow(d) === 2); const saturday = dates.find((d) => dow(d) === 6);
  const weekdays = dates.filter((d) => dow(d) >= 1 && dow(d) <= 5); const weekends = dates.filter((d) => dow(d) === 0 || dow(d) === 6);
  const derivedExpected = weekdays.filter((d) => d !== monday && d !== tuesday).length;   // 週一有班別格、週二是草稿，其餘週間空白＝上班
  try {
    await expectStatus(as('hr', 'GET', '/settings/sjdc-schedule'), 403);
    assert.equal((await expectStatus(as('admin', 'GET', '/settings/sjdc-schedule'), 200)).defaultClass, '正常班');
    await expectStatus(as('mgr', 'POST', '/schedule/sjdc/preview', { month }), 403);
    await assert.rejects(saveScheduleSyncSettings(pool, { defaultClass: ' ', quotaCap: 3000 }), CloudError);
    await saveScheduleSyncSettings(pool, { enabled: true, autoOnPublish: false, defaultClass: '正常班', shiftMap: { [s2.insertId]: '晚班' }, quotaCap: 3000 });

    await cell(who.a.eid, monday, s1.insertId); await offCell(who.a.eid, saturday); await cell(who.a.eid, tuesday, s1.insertId, false);   // 草稿不推
    await cell(who.b.eid, monday, s1.insertId);                                                                                            // 系統打卡來源不推
    await cell(who.a.eid, '2020-01-07', s1.insertId);                                                                                      // 過去不推

    const plan = await planScheduleSync(pool, { month });
    assert.deepEqual([plan.personsToPush, plan.changedCells, plan.notEligible], [1, 2 + derivedExpected, 1]);
    assert.deepEqual([plan.summary.derivedWorkDays, plan.summary.draftDays, plan.summary.blankRestDays], [derivedExpected, 1, weekends.length - 1], '空白的週間算上班、草稿不推、沒設定的週末只提醒');
    assert.equal((await planScheduleSync(pool, { month: '2020-01' })).personsToPush, 0, '過去的日期不推');
    assert.deepEqual(plan.people.map((p) => p.account), ['CLOUD-A']);

    const out = await pushScheduleSync(pool, user, { month });
    assert.deepEqual([out.pushed, out.failed.length], [1, 0]);
    assert.ok(calls[0].url.endsWith('/WebService/atd/import_AtdSchedule.ashx'));
    const sent = calls[0].data[0].atd_data;
    assert.equal(sent.length, 2 + derivedExpected);
    assert.deepEqual(sent.find((c) => c.atd_work_date === monday), { atd_work_date: monday, class_name: '正常班', loc_name: '' });
    assert.deepEqual(sent.find((c) => c.atd_work_date === saturday), { atd_work_date: saturday, holiday_type_name: '休息日', loc_name: '' });
    assert.ok(!sent.some((c) => c.atd_work_date === tuesday) && !sent.some((c) => weekends.includes(c.atd_work_date) && c.atd_work_date !== saturday), '草稿與沒設定的週末不推');
    // 沒有變動就不再推（省額度）
    assert.equal((await planScheduleSync(pool, { month })).personsToPush, 0);
    assert.deepEqual([(await pushScheduleSync(pool, user, { month })).pushed, calls.length], [0, 1]);

    // 改班別（有指定對照）：只推有變動的那一天
    await pool.query("UPDATE work_schedules SET shiftTypeId = ? WHERE employeeId = ? AND date = ?", [s2.insertId, who.a.eid, monday]);
    await pushScheduleSync(pool, user, { month });
    assert.deepEqual(calls.at(-1).data[0].atd_data, [{ atd_work_date: monday, class_name: '晚班', loc_name: '' }]);
    // 清掉已推送的格子：筋斗雲沒有刪除功能，只提醒
    await pool.query("DELETE FROM work_schedules WHERE employeeId = ? AND date = ?", [who.a.eid, saturday]);
    assert.equal((await planScheduleSync(pool, { month })).orphans, 1);
    await offCell(who.a.eid, saturday);

    // 排班制（二週變形）員工也一樣：空白的週一到週五視為上班；沒設定的週末不推
    const wed = dates.find((d) => dow(d) === 3);
    await cell(cEid, wed, s1.insertId);
    await pool.query("UPDATE employees SET scheduleMode = 'rotating' WHERE employeeId = ?", [cEid]);
    const rot = await planScheduleSync(pool, { month, employeeIds: [cEid] });
    assert.deepEqual([rot.summary.derivedWorkDays, rot.changedCells, rot.summary.blankRestDays], [weekdays.length - 1, weekdays.length, weekends.length]);
    await pool.query("UPDATE employees SET scheduleMode = 'fixed' WHERE employeeId = ?", [cEid]);

    // 一人失敗不影響其他人；失敗的不記錄已推送
    await pool.query("UPDATE work_schedules SET shiftTypeId = ? WHERE employeeId = ? AND date = ?", [s1.insertId, who.a.eid, monday]);
    replies = { 'CLOUD-C': { status: '-1', msg: '員工不屬於排班考勤群組' } };
    const mixed = await pushScheduleSync(pool, user, { month });
    assert.deepEqual([mixed.pushed, mixed.failed.length, mixed.failed[0].employeeId], [1, 1, cEid]);
    assert.ok(mixed.failed[0].message.includes('排班考勤群組'));
    assert.equal((await planScheduleSync(pool, { month })).personsToPush, 1, '失敗的人下次還會推');
    replies = {};

    // 與筋斗雲比對（唯讀）：讀回已發布的班表，逐日比對（休息日同義名稱「國補」視為相同、地點也要一致），並可把一致的格子記為已同步
    await pool.query("INSERT INTO work_schedules (employeeId, date, kind, offType, published) VALUES (?, ?, 'off', 'national_holiday', TRUE)", [who.a.eid, wed]);
    await saveScheduleSyncSettings(pool, { enabled: true, defaultClass: '正常班', shiftMap: { [s2.insertId]: '晚班' }, locName: '測試辦公室', quotaCap: 3000 });
    const derivedA = weekdays.filter((d) => d !== monday && d !== tuesday && d !== wed);
    const other = derivedA[0];                                              // 一個「空白＝上班」的日子，筋斗雲排成別的班別
    const work = (d, name = '正常班') => ({ atd_work_date: d, is_holiday: 'N', class_name: name, loc_name: '測試辦公室', workin_time: `${d} 08:00`, workoff_time: `${d} 17:00` });
    scheduleReply = { status: '0', data: [{ emp_id: 'CLOUD-A', atd_data: [
      work(monday), { atd_work_date: saturday, is_holiday: 'Y', holiday_type_name: '休息日' }, { atd_work_date: wed, is_holiday: 'Y', holiday_type_name: '國補' },
      ...derivedA.filter((d) => d !== other).map((d) => work(d)), work(other, '早班'),
    ] }] };
    await assert.rejects(compareWithCloud(pool, { month, employeeIds: [] }), /選擇/);
    const cmp = await compareWithCloud(pool, { month, employeeIds: [who.a.eid], seed: true });
    assert.ok(calls.at(-1).url.endsWith('/WebService/atd/get_AtdSchedule.ashx'));
    assert.equal(calls.at(-1).get.emp_id, 'CLOUD-A');
    const sameExpected = 3 + derivedA.length - 1;
    assert.deepEqual([cmp.quotaUsed, cmp.people[0].same, cmp.people[0].differ, cmp.people[0].cloudOnly, cmp.seeded], [1, sameExpected, 1, 0, sameExpected], '「國補」視為國定假日；只有被排成別的班別的那天不同');
    assert.deepEqual(cmp.people[0].diffs.map((d) => [d.date, d.cloud, d.expected]), [[other, 'class:早班@測試辦公室', 'class:正常班@測試辦公室']]);
    assert.deepEqual(cmp.cloudClasses.map((c) => c.name).sort(), ['早班', '正常班']);
    assert.deepEqual(cmp.cloudHolidays.map((c) => c.name).sort(), ['休息日', '國補']);
    assert.equal(cmp.cloudLocations[0].name, '測試辦公室');
    // 記為已同步後：只剩真正有差異的那一天要推；推送會帶指定地點，休息日不帶
    const afterSeed = await planScheduleSync(pool, { month, employeeIds: [who.a.eid] });
    assert.deepEqual([afterSeed.personsToPush, afterSeed.changedCells], [1, 1]);
    await pushScheduleSync(pool, user, { month, employeeIds: [who.a.eid] });
    assert.deepEqual(calls.at(-1).data[0].atd_data, [{ atd_work_date: other, loc_name: '測試辦公室', class_name: '正常班' }]);

    // 只同步這個考勤群組：預覽顯示每位員工的群組、排除不在群組的人；讀不到群組時不能推
    const full = { enabled: true, defaultClass: '正常班', shiftMap: { [s2.insertId]: '晚班' }, locName: '測試辦公室', quotaCap: 3000 };
    await saveScheduleSyncSettings(pool, { ...full, groupName: '甲群組' });
    userReply = { status: '0', data: [{ user_id: 'CLOUD-A', atd_group_name: '甲群組' }, { user_id: 'CLOUD-C', atd_group_name: '乙群組' }] };
    const grouped = await planScheduleSync(pool, { month });
    assert.deepEqual(grouped.eligible.map((e) => [e.account, e.group]).sort(), [['CLOUD-A', '甲群組'], ['CLOUD-C', '乙群組']]);
    assert.deepEqual([grouped.groups.available, grouped.groups.excluded.map((e) => e.employeeId)], [true, [cEid]]);
    assert.equal(grouped.people.some((x) => x.employeeId === cEid), false, '不在群組的人不會被推');
    userReply = { status: '-1', msg: '無權限' };
    const blocked = await planScheduleSync(pool, { month });
    assert.equal(blocked.groups.available, false);
    await assert.rejects(pushScheduleSync(pool, user, { month }), /無法讀取筋斗雲的員工群組/);
    userReply = { status: '0', data: [] };
    await saveScheduleSyncSettings(pool, { ...full, groupName: '' });
    assert.equal((await planScheduleSync(pool, { month })).groups.excluded.length, 0, '沒設定群組就不篩選');

    // 額度上限：超過要確認，發布時自動推會略過
    const used = (await planScheduleSync(pool, { month })).quota.usedThisMonth;
    await saveScheduleSyncSettings(pool, { enabled: true, defaultClass: '正常班', quotaCap: used });
    await assert.rejects(pushScheduleSync(pool, user, { month }), /額度/);
    assert.equal((await pushScheduleSync(pool, user, { month, triggeredBy: 'publish' })).skipped, 'quota');
    assert.equal((await pushScheduleSync(pool, user, { month, force: true })).failed.length, 0);

    // 沒有啟用就不能推
    await saveScheduleSyncSettings(pool, { enabled: false, defaultClass: '正常班', quotaCap: 3000 });
    await assert.rejects(pushScheduleSync(pool, user, { month }), /尚未啟用/);
  } finally {
    globalThis.fetch = realFetch;
    await pool.query('DELETE FROM work_schedules WHERE date LIKE ? OR date LIKE ?', ['2093-09%', '2020-01%']);
    await pool.query('DELETE FROM sjdc_schedule_sync');
    await pool.query('DELETE FROM sjdc_schedule_pushes');
    await pool.query('DELETE FROM sjdc_schedule_settings');
    await pool.query('DELETE FROM sjdc_cloud_settings');
    await pool.query('DELETE FROM shift_types WHERE id IN (?, ?)', [s1.insertId, s2.insertId]);
    for (const [eid, o] of Object.entries(orig)) await pool.query('UPDATE employees SET attendanceAccount = ?, attendanceSource = ?, scheduleMode = ? WHERE employeeId = ?', [o.attendanceAccount, o.attendanceSource, o.scheduleMode, eid]);
  }
});

test('申請人取消待審的申請：只限本人、還沒有人簽過才行；取消後不能再審核，流程中的單也一樣', async () => {
  mails.length = 0;
  // 一般規則（沒走流程）
  const id = await applyLeave('a', '2027-11-01');
  let row = (await expectStatus(as('a', 'GET', '/leave-applications'), 200)).find((r) => r.id === id);
  assert.equal(row.cancellable, true);
  assert.equal((await as('b', 'POST', `/approvals/leave/${id}/cancel`)).s, 403, '別人不能取消');
  assert.equal((await as('mgr', 'POST', `/approvals/leave/${id}/cancel`)).s, 403, '主管也不能替員工取消');
  assert.equal((await as('a', 'POST', '/approvals/nope/1/cancel')).s, 404);
  await expectStatus(as('a', 'POST', `/approvals/leave/${id}/cancel`), 200);
  assert.equal((await statusOf(id)).status, 'cancelled');
  row = (await expectStatus(as('a', 'GET', '/leave-applications'), 200)).find((r) => r.id === id);
  assert.equal(row.cancellable, false);
  assert.equal((await as('a', 'POST', `/approvals/leave/${id}/cancel`)).d.code, 'CANCEL_NOT_PENDING', '不能重複取消');
  assert.equal((await review('admin', id)).d.code, 'CANCELLED', '取消的單不能再核准');
  assert.equal((await review('admin', id, 'pending')).s, 409, '也不能被改回待審');
  assert.equal((await expectStatus(as('a', 'GET', '/leave-applications/search?status=cancelled'), 200)).rows.some((r) => r.id === id), true);
  // 已核准的不能取消
  const approved = await applyLeave('a', '2027-11-02');
  await expectStatus(review('mgr', approved), 200);
  assert.equal((await as('a', 'POST', `/approvals/leave/${approved}/cancel`)).d.code, 'CANCEL_NOT_PENDING');

  // 加班
  const ot = (await expectStatus(as('a', 'POST', '/overtime-applications', { date: '2027-11-22', startTime: '18:00', endTime: '20:00', reason: 't', compensationType: 'pay' }), 200)).id;
  await expectStatus(as('a', 'POST', `/approvals/overtime/${ot}/cancel`), 200);
  assert.equal((await pool.query('SELECT status FROM overtime_applications WHERE id = ?', [ot]))[0][0].status, 'cancelled');

  // 走流程的單：第一關還沒簽可取消；有人簽過就不行
  const flowId = (await expectStatus(as('admin', 'POST', '/approval-flows', flow({ name: '取消測試', priority: 5, steps: [{ type: 'person', employeeIds: [who.b.eid], mode: 'any' }, { type: 'hr' }] })), 201)).id;
  try {
    const first = await longLeave('a', '2027-11-08', '2027-11-10');
    await expectStatus(as('a', 'POST', `/approvals/leave/${first}/cancel`), 200);
    assert.equal((await statusOf(first)).status, 'cancelled');
    const [steps] = await pool.query("SELECT status FROM approval_steps WHERE requestType = 'leave' AND requestId = ?", [first]);
    assert.ok(steps.every((s) => s.status === 'skipped'));
    assert.equal((await expectStatus(as('b', 'GET', '/approvals/pending'), 200)).filter((i) => i.id === first).length, 0, '取消後不在待簽清單');
    assert.equal((await act('b', first)).d.code, 'CANCELLED');

    const second = await longLeave('a', '2027-11-15', '2027-11-17');
    await expectStatus(act('b', second), 200);   // 第一關簽過
    const progressed = (await expectStatus(as('a', 'GET', '/leave-applications'), 200)).find((r) => r.id === second);
    assert.equal(progressed.cancellable, false);
    assert.equal((await as('a', 'POST', `/approvals/leave/${second}/cancel`)).d.code, 'CANCEL_ALREADY_REVIEWED');
    assert.equal((await statusOf(second)).status, 'pending');
  } finally {
    await as('admin', 'DELETE', `/approval-flows/${flowId}`);
  }
});
