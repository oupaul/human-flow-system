// 使用手冊截圖用的示範資料：全部是虛構的公司、人員與金額，只灌進 scripts/demo/up.sh 啟動的隔離環境（compose 專案 hrms-demo）。
// 在後端容器內執行（有資料庫連線與 node_modules）。登入帳號（密碼都是 Demo-pass-123）：
//   admin（管理員）、e002@example.com（人資）、e003@example.com（主管）、e004@example.com 等（員工）
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';

const PASSWORD = 'Demo-pass-123';
const BASE = 'http://127.0.0.1:3001/api';
const pool = mysql.createPool({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true });
const hash = await bcrypt.hash(PASSWORD, 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(token, method, path, body) {
  const res = await fetch(`${BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(data)?.slice(0, 200)}`);
  return data;
}
const login = async (username) => (await call(null, 'POST', '/auth/login', { username, password: PASSWORD })).token;

// 日期（台北時間）
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
const [ty, tm] = today.split('-').map(Number);
const ym = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
const prev = tm === 1 ? { y: ty - 1, m: 12 } : { y: ty, m: tm - 1 };
const PREV_MONTH = ym(prev.y, prev.m);
const THIS_MONTH = ym(ty, tm);
const daysIn = (y, m) => new Date(y, m, 0).getDate();
const isWeekday = (d) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return w >= 1 && w <= 5; };

// ---- 1. 管理員密碼、公司名稱 ----
await pool.execute("UPDATE users SET password_hash = ?, mustChangePassword = FALSE WHERE username = 'admin'", [hash]);
await pool.execute("INSERT INTO branding_settings (id, siteTitle) VALUES (1, '範例科技 人事系統') ON DUPLICATE KEY UPDATE siteTitle = VALUES(siteTitle)").catch(() => {});
const admin = await login('admin');

// ---- 2. 部門與員工（虛構） ----
for (const d of [['行政部', '林美玲'], ['業務部', '張志豪'], ['研發部', '黃建國']]) await call(admin, 'POST', '/departments', { name: d[0], leadName: d[1] }).catch(() => {});
const people = [
  ['E001', '陳大文', '行政部', '總經理', '2018-03-01', 90000, 'male'],
  ['E002', '林美玲', '行政部', '人資專員', '2019-07-01', 52000, 'female'],
  ['E003', '張志豪', '業務部', '業務經理', '2020-02-17', 68000, 'male'],
  ['E004', '李雅婷', '業務部', '業務專員', '2021-09-01', 42000, 'female'],
  ['E005', '黃建國', '研發部', '研發經理', '2019-11-04', 75000, 'male'],
  ['E006', '吳淑芬', '研發部', '工程師', '2022-04-11', 56000, 'female'],
  ['E007', '劉俊傑', '研發部', '工程師', '2023-01-09', 52000, 'male'],
  ['E008', '蔡佳穎', '行政部', '會計', '2020-10-05', 48000, 'female'],
  ['E009', '鄭宗翰', '業務部', '業務專員', '2024-06-03', 40000, 'male'],
  ['E010', '許惠君', '研發部', '設計師', '2022-08-15', 50000, 'female'],
  ['E011', '楊家豪', '業務部', '業務專員', '2025-03-03', 38000, 'male'],
  ['E012', '謝怡君', '行政部', '行政助理', '2025-09-15', 36000, 'female'],
];
for (const [id, name, dept, position, join, salary, gender] of people) {
  await call(admin, 'POST', '/employees', { name, employeeId: id, department: dept, position, email: `${id.toLowerCase()}@example.com`, joinDate: join, gender, attendanceSource: 'system', monthlySalary: salary });
}
await pool.execute("UPDATE users SET password_hash = ?, mustChangePassword = FALSE WHERE employee_id IS NOT NULL", [hash]);
await pool.execute("UPDATE users SET role = 'hr' WHERE employee_id = 'E002'");
await pool.execute("UPDATE users SET role = 'manager' WHERE employee_id IN ('E003', 'E005')");
await pool.execute("UPDATE employees SET email = 'e002@example.com' WHERE employeeId = 'E002'").catch(() => {});

// ---- 3. 費率與級距（示範用的數字，不是正式公告值） ----
const rates = { laborRate: 12.5, laborEmploymentRate: 1, laborEmployeeShare: 20, laborEmployerShare: 70, laborEmployerOnlyRate: 0.445, healthRate: 5.17, healthEmployeeShare: 30, healthEmployerShare: 60, healthAvgDependents: 0.56, healthDependentCap: 3, pensionEmployerRate: 6 };
for (const [k, v] of Object.entries(rates)) await pool.execute('INSERT INTO insurance_rates (effectiveDate, rateKey, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['2020-01-01', k, v]);
const bracketAmounts = [28590, 30300, 31800, 33300, 34800, 36300, 38200, 40100, 42000, 43900, 45800, 48200, 50600, 53000, 55400, 57800, 60800, 63800, 66800, 69800, 72800, 76500, 80200, 83900, 87600, 92100, 96600, 101100, 105600, 110100];
for (const type of ['labor', 'health', 'pension']) for (const a of bracketAmounts.filter((x) => type !== 'labor' || x <= 45800)) await pool.execute('INSERT IGNORE INTO insurance_brackets (effectiveDate, bracketType, amount) VALUES (?, ?, ?)', ['2020-01-01', type, a]);
const bracket = (s) => bracketAmounts.find((a) => a >= s) ?? bracketAmounts.at(-1);
// 員工建立時已經有一筆薪資紀錄（只有月薪），這裡補上投保薪資與勞退提繳工資
for (const [id, , , , , salary] of people) {
  const [rows] = await pool.execute('SELECT id FROM employee_compensation WHERE employeeId = ? ORDER BY effectiveDate DESC, id DESC LIMIT 1', [id]);
  if (rows[0]) await pool.execute('UPDATE employee_compensation SET laborInsuredSalary = ?, healthInsuredSalary = ?, pensionWage = ? WHERE id = ?', [Math.min(bracket(salary), 45800), bracket(salary), bracket(salary), rows[0].id]);
  else await pool.execute('INSERT INTO employee_compensation (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage) VALUES (?, ?, ?, ?, ?, ?)', [id, '2025-01-01', salary, Math.min(bracket(salary), 45800), bracket(salary), bracket(salary)]);
}

// ---- 4. 考勤：上個月整月＋這個月到今天（含幾天遲到、早退、缺卡） ----
const times = [['08:55', '18:05'], ['08:58', '18:10'], ['09:00', '18:00'], ['08:50', '18:30'], ['09:02', '18:02'], ['08:57', '19:10']];
const addRecords = async (y, m, upTo) => {
  for (let d = 1; d <= upTo; d += 1) {
    const date = `${ym(y, m)}-${String(d).padStart(2, '0')}`;
    if (!isWeekday(date)) continue;
    for (const [i, [id]] of people.entries()) {
      const [cin, cout] = times[(d + i) % times.length];
      let clockIn = `${cin}:00`; let clockOut = `${cout}:00`; let status = 'normal';
      if (id === 'E004' && d === 8) clockIn = '09:42:00';            // 遲到
      if (id === 'E006' && d === 10) clockOut = '16:30:00';          // 早退
      if (id === 'E009' && d === 15) { clockOut = null; status = 'missing'; }   // 缺卡
      if (id === 'E011' && d === 17) clockIn = '09:20:00';
      if (id === 'E007' && d === 22) { clockIn = null; status = 'missing'; }
      await pool.execute("INSERT IGNORE INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status, source) VALUES (?, ?, '09:00:00', '18:00:00', ?, ?, ?, 'system')", [id, date, clockIn, clockOut, status]);
    }
  }
};
await addRecords(prev.y, prev.m, daysIn(prev.y, prev.m));
await addRecords(ty, tm, Math.max(1, Number(today.slice(8)) - 1));

// ---- 5. 請假、加班（員工自己申請，主管核准一部分，留幾筆待審） ----
const tokens = {};
for (const id of ['E003', 'E004', 'E005', 'E006', 'E007', 'E009', 'E011']) tokens[id] = await login(`${id.toLowerCase()}@example.com`);
const hr = await login('e002@example.com');
const [[annual]] = await pool.query("SELECT id FROM leave_types WHERE code = 'AL'");
const [[sick]] = await pool.query("SELECT id FROM leave_types WHERE code = 'SL'");
const [[personal]] = await pool.query("SELECT id FROM leave_types WHERE code = 'PL'");
const wd = (y, m, d) => `${ym(y, m)}-${String(d).padStart(2, '0')}`;
const leaves = [
  ['E004', annual.id, wd(prev.y, prev.m, 5), wd(prev.y, prev.m, 6), '家庭旅遊', true],
  ['E006', sick.id, wd(prev.y, prev.m, 12), wd(prev.y, prev.m, 12), '感冒就醫', true],
  ['E009', personal.id, wd(prev.y, prev.m, 19), wd(prev.y, prev.m, 19), '辦理私人事務', true],
  ['E007', annual.id, wd(ty, tm, Math.min(25, 28)), wd(ty, tm, Math.min(26, 28)), '出國旅遊', false],
  ['E011', personal.id, wd(ty, tm, Math.min(23, 28)), wd(ty, tm, Math.min(23, 28)), '家中有事', false],
];
for (const [eid, typeId, start, end, reason, approve] of leaves) {
  const r = await call(tokens[eid], 'POST', '/leave-applications', { employeeId: eid, leaveTypeId: typeId, startDate: start, endDate: end, reason });
  if (approve) await call(await login('e003@example.com'), 'PUT', `/leave-applications/${r.id}/status`, { status: 'approved', reviewNote: '同意' }).catch(async () => call(hr, 'PUT', `/leave-applications/${r.id}/status`, { status: 'approved', reviewNote: '同意' }));
}
const overtimes = [
  ['E006', wd(prev.y, prev.m, 9), '18:30', '20:30', 'comp', '專案上線前趕工', true],
  ['E007', wd(prev.y, prev.m, 16), '18:30', '21:00', 'pay', '修正線上問題', true],
  ['E004', wd(ty, tm, Math.max(1, Number(today.slice(8)) - 2)), '18:30', '20:00', 'pay', '客戶簡報準備', false],
];
for (const [eid, date, s, e, comp, reason, approve] of overtimes) {
  const r = await call(tokens[eid], 'POST', '/overtime-applications', { date, startTime: s, endTime: e, reason, compensationType: comp });
  if (approve) await call(await login('e005@example.com'), 'PUT', `/overtime-applications/${r.id}/status`, { status: 'approved', reviewNote: '同意' }).catch(async () => call(hr, 'PUT', `/overtime-applications/${r.id}/status`, { status: 'approved', reviewNote: '同意' }));
}

// ---- 6. 每月考勤：幾位員工說明異常並確認上個月，其餘留著讓人資看到「未確認」 ----
for (const eid of ['E004', 'E006']) {
  const t = tokens[eid];
  const month = await call(t, 'GET', `/my-attendance/${PREV_MONTH}`);
  for (const day of month.days.filter((x) => x.kinds?.length > 0)) await call(t, 'PUT', '/my-attendance/explanations', { date: day.date, category: day.kinds.includes('late') ? 'traffic' : 'outing', reason: day.kinds.includes('late') ? '交通壅塞' : '拜訪客戶後直接下班' }).catch(() => {});
  await call(t, 'POST', `/my-attendance/${PREV_MONTH}/confirm`, {}).catch(() => {});
}

// ---- 7. 薪資：載入加班費倍率範本，上個月試算、鎖定、發布薪資單 ----
try {
  await call(hr, 'POST', '/payroll/overtime-rules/template');
  await pool.execute("INSERT INTO leave_type_deductions (leaveTypeId, deductRatio) SELECT id, CASE code WHEN 'AL' THEN 0 WHEN 'SL' THEN 0.5 WHEN 'PL' THEN 1 ELSE 0 END FROM leave_types ON DUPLICATE KEY UPDATE deductRatio = VALUES(deductRatio)");
  await call(hr, 'POST', '/payroll/snapshots', { month: PREV_MONTH });
  await call(hr, 'POST', `/payroll/snapshots/${PREV_MONTH}/lock`);
  await call(hr, 'POST', `/payroll/snapshots/${PREV_MONTH}/publish`, { payDate: `${THIS_MONTH}-05` });
} catch (error) { console.log('薪資示範資料略過：', error.message); }

// ---- 8. 合約與證照（虛構）：有逾期、提醒期內、尚未到期、已處理各一，供說明書截圖 ----
const dayFromToday = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
try {
  const doc = (employeeId, docType, title, start, end, remind, extra = {}) => call(hr, 'POST', '/employee-documents', { employeeId, docType, title, startDate: start === null ? null : dayFromToday(start), endDate: dayFromToday(end), remindDaysBefore: remind, ...extra });
  await doc('E011', 'contract', '第二期定期契約', -370, -5, 30, { notes: '契約期滿，確認是否續約' });
  await doc('E009', 'contract', '第一期定期契約', -340, 20, 30);
  await doc('E012', 'probation', '試用期（3 個月）', -80, 10, 14, { notifyEmployee: true });
  await doc('E004', 'work_permit', '居留與工作許可', -300, 75, 60);
  await doc('E006', 'license', '甲種職業安全衛生管理員', -700, 220, 60);
  const old = await doc('E008', 'contract', '第一期定期契約', -800, -400, 30);
  await call(hr, 'POST', `/employee-documents/${old.id}/resolve`, { note: '已續約，見新契約' });
} catch (error) { console.log('合約與證照示範資料略過：', error.message); }

// ---- 9. 到離職清單（虛構）：載入預設範本，新進員工自動產生到職清單，另為一位預計離職的員工手動建立離職清單 ----
try {
  await call(hr, 'POST', '/checklist-templates/defaults');
  await call(hr, 'POST', '/employees', { name: '葉子晴', employeeId: 'E013', department: '業務部', position: '業務專員', email: 'e013@example.com', joinDate: dayFromToday(-3), gender: 'female', attendanceSource: 'system', monthlySalary: 38000, managerEmployeeId: 'E003' });
  const onboarding = (await call(hr, 'GET', '/checklists?employeeId=E013'))[0];
  for (const task of onboarding.tasks.filter((t) => ['建立登入帳號並交給員工臨時密碼', '設定薪資與投保資料', '準備電腦、門禁卡與座位'].includes(t.title))) {
    await call(hr, 'PUT', `/checklist-tasks/${task.id}/status`, { status: 'done' });
  }
  await call(hr, 'POST', '/checklists/generate', { employeeId: 'E007', kind: 'offboarding', anchorDate: dayFromToday(12) });
} catch (error) { console.log('到離職清單示範資料略過：', error.message); }

// ---- 11. 教育訓練（虛構）：必修課程、各種達成狀態的上課紀錄 ----
try {
  const course = (body) => call(hr, 'POST', '/training-courses', body);
  const safety = await course({ name: '職業安全衛生教育訓練（3 小時）', category: 'safety', defaultHours: 3, mandatory: true, dueDays: 30, validMonths: 36, remindDaysBefore: 60 });
  const harass = await course({ name: '性騷擾防治教育訓練', category: 'legal', defaultHours: 2, mandatory: true, dueDays: 90, validMonths: 12, remindDaysBefore: 45 });
  await course({ name: '資訊安全與個資保護', category: 'legal', defaultHours: 1.5, mandatory: true, requiredDepartment: '研發部', validMonths: 12 });
  const skill = await course({ name: '簡報與溝通技巧', category: 'professional', defaultHours: 4, validMonths: null });
  const monthsAgo = (n) => { const d = new Date(Date.now() - n * 30.4 * 86400000); return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }); };
  const session = (courseId, completedDate, employeeIds, extra = {}) => call(hr, 'POST', '/training-records/batch', { courseId: courseId.id ?? courseId, completedDate, employeeIds, ...extra });
  const everyone = ['E001', 'E002', 'E003', 'E004', 'E005', 'E006', 'E007', 'E008', 'E009', 'E010', 'E011', 'E012'];
  await session(safety, monthsAgo(8), everyone.filter((e) => !['E011', 'E012'].includes(e)), { provider: '外部訓練機構' });
  await session(harass, monthsAgo(11), ['E001', 'E002', 'E003', 'E004', 'E005', 'E006'], { provider: '內部講師' });
  await session(harass, monthsAgo(15), ['E007', 'E008', 'E009', 'E010'], { provider: '內部講師' });
  await session(skill, monthsAgo(2), ['E003', 'E004', 'E009', 'E011'], { hours: 4 });
  // 課程建立日往前調（示範用）：讓「逾期」「寬限中」兩種狀態都看得到
  await pool.execute("UPDATE training_courses SET created_at = NOW() - INTERVAL 75 DAY WHERE name LIKE '職業安全%'");
  await pool.execute("UPDATE training_courses SET created_at = NOW() - INTERVAL 120 DAY WHERE name LIKE '性騷擾%'");
} catch (error) { console.log('教育訓練示範資料略過：', error.message); }

// ---- 12. 績效獎金（虛構）：一張草稿的 2026 Q3 獎金表（隨 2027 年 2 月薪資發放） ----
try {
  const sheet = await call(hr, 'POST', '/bonus-sheets', { year: 2026, quarter: 3, poolAmount: 400000, redistribute: true, note: '研發部工程師季獎金（示範）', employeeIds: ['E005', 'E006', 'E007', 'E010'] });
  const id = sheet.sheet.id;
  const row = (employeeId, body) => call(hr, 'PUT', `/bonus-sheets/${id}/rows/${employeeId}`, body);
  await row('E005', { ratio: 31.2 });
  await row('E006', { ratio: 27.5, extraAmount: 8000, extraNote: '專案救援' });
  await row('E007', { ratio: 22.8 });
  await row('E010', { ratio: 18.5, excluded: true, excludeReason: '考核期間留職停薪' });
} catch (error) { console.log('績效獎金示範資料略過：', error.message); }

// ---- 10. 資產來源（虛構）：指向本機的假庫存系統（scripts/demo/asset-provider-stub.mjs） ----
try {
  await call(admin, 'PUT', '/asset-source/settings', { mode: 'http', baseUrl: 'http://host.docker.internal:5055', apiKey: 'invk_demo_only_fictional_key_0000000000000000000' });
} catch (error) { console.log('資產來源示範設定略過：', error.message); }

// 示範「投保資料未完整」的畫面（員工列表的紅色標示、月結檢查的連結）：最後一位新進員工還沒填勞退提繳工資
await pool.execute("UPDATE employee_compensation SET pensionWage = NULL WHERE employeeId = 'E012'");

console.log(`示範資料完成：${people.length} 位員工，考勤月份 ${PREV_MONTH}、${THIS_MONTH}`);
await pool.end();
