// 外勤筋斗雲（三商電腦 MDS）API 匯入：從雲端依「起迄日」取回考勤打卡，轉成和 Excel 匯入相同的格式，交給共用的寫入邏輯。
// 打卡資料按「人 × 月份」扣筋斗雲的「考勤匯出」額度（跨兩個月＝2），所以流程是：估算額度 → 取回一次並暫存預覽 → 確認才寫入（確認不會再呼叫雲端）。
// 連線設定存資料庫（網址、apikey、帳號、密碼），不回傳明文。API 規格見「外勤筋斗雲系統_介接API_考勤2.0」。
import crypto from 'node:crypto';
import { applyAttendanceRecords } from './attendanceImportCore.js';
import { lockedChecker } from './importCommon.js';
import { writeImportLog, importLeaves, importOvertime } from './externalImport.js';
import { suggestForUnmatched } from './attendanceAccounts.js';

export class CloudError extends Error { constructor(status, message, detail) { super(message); this.status = status; this.detail = detail; } }

const CHUNK = 40;                    // 一次最多幾位員工（回應不會太大）
const MAX_DAYS = 93;                 // 一次最多取幾天
const MAX_PEOPLE = 300;
const PREVIEW_TTL_MS = 15 * 60 * 1000;
const previews = new Map();          // token → { userId, records, label, createdAt, summary }

const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const days = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000 + 1;

export async function getCloudSettings(pool) {
  const [[row]] = await pool.query('SELECT website, apikey, userid, password FROM sjdc_cloud_settings WHERE id = 1');
  return row ?? { website: null, apikey: null, userid: null, password: null };
}
export const cloudConfigured = (s) => !!(s.website && s.apikey && s.userid && s.password);

// 只收網域名稱（不收 IP 位址與 localhost），避免讓伺服器去連內部位址
const cleanSite = (value) => {
  const site = String(value ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/.test(site) || /^\d+(\.\d+){3}(:\d+)?$/.test(site)) return null;
  return site;
};

export async function saveCloudSettings(pool, body) {
  const current = await getCloudSettings(pool);
  const website = cleanSite(body.website);
  if (!website) throw new CloudError(400, '請填寫筋斗雲的網址（網域名稱，例如 xxx.example.com）');
  const keep = (value, old) => (String(value ?? '').trim() ? String(value).trim() : old);
  const apikey = keep(body.apikey, current.apikey);
  const password = keep(body.password, current.password);
  const userid = String(body.userid ?? '').trim();
  if (!apikey || !userid || !password) throw new CloudError(400, '請填寫 apikey、登入帳號與密碼');
  await pool.execute(
    `INSERT INTO sjdc_cloud_settings (id, website, apikey, userid, password) VALUES (1, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE website = VALUES(website), apikey = VALUES(apikey), userid = VALUES(userid), password = VALUES(password)`,
    [website, apikey, userid.slice(0, 100), password]);
}

// 呼叫筋斗雲：POST 表單；錯誤訊息不帶出請求內容（含密碼）
export async function callCloud(settings, name, params = {}) {
  if (!cloudConfigured(settings)) throw new CloudError(409, '尚未設定筋斗雲連線（系統設定 → 整合）');
  let response;
  try {
    response = await fetch(`https://${settings.website}/WebService/${name}.ashx`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000),
      body: new URLSearchParams({ apikey: settings.apikey, userid: settings.userid, password: settings.password, ...params }),
    });
  } catch (error) {
    const code = error?.cause?.code ?? error?.name ?? '';
    throw new CloudError(502, '無法連線到筋斗雲', `${settings.website}：${code || 'fetch failed'}`);
  }
  if (!response.ok) throw new CloudError(502, '筋斗雲連線失敗', `HTTP ${response.status}`);
  let json;
  try { json = JSON.parse((await response.text()).replace(/^﻿/, '')); } catch { throw new CloudError(502, '筋斗雲回應的格式不正確'); }
  if (json.status !== undefined && String(json.status) !== '0') throw new CloudError(400, '筋斗雲拒絕這次請求', String(json.msg ?? json.code ?? '').slice(0, 300));
  return json;
}

// 連線測試：用一個不存在的員工帳號查很早以前的一天，只確認帳號密碼被接受；沒有資料回傳，所以不扣額度
export async function testCloud(pool) {
  const settings = await getCloudSettings(pool);
  try {
    await callCloud(settings, 'atd/get_AtdPunchData', { date_st: '2000-01-03', date_ed: '2000-01-03', emp_id: '__connection_test__' });
    return { ok: true };
  } catch (error) {
    if (error instanceof CloudError && error.status === 400) return { ok: false, detail: error.detail ?? '' };   // 雲端有回應但拒絕：把原因顯示給人看（可能是帳號密碼，也可能只是找不到這個員工）
    throw error;
  }
}

const hm = (v) => (v ? String(v).slice(11, 16) : null);

// 雲端回傳每個班次一筆；同一人同一天多個班次時，取最早簽到、最晚簽退、最早上班與最晚下班（和 Excel 匯入一致）
export function toRecords(rows) {
  const byDay = new Map();
  for (const r of rows) {
    if (!r?.emp_id || !r.working_date) continue;
    const key = `${r.emp_id}|${r.working_date}`;
    const e = byDay.get(key) ?? { account: String(r.emp_id), name: r.emp_name ?? null, date: String(r.working_date).slice(0, 10), ins: [], outs: [], starts: [], ends: [] };
    if (r.clock_in_time) e.ins.push({ t: hm(r.clock_in_time), place: r.clock_in_loc || null });
    if (r.clock_out_time) e.outs.push({ t: hm(r.clock_out_time), place: r.clock_out_loc || null });
    if (r.working_start_time) e.starts.push(hm(r.working_start_time));
    if (r.working_end_time) e.ends.push(hm(r.working_end_time));
    byDay.set(key, e);
  }
  return [...byDay.values()].map((e) => {
    const first = e.ins.sort((a, b) => a.t.localeCompare(b.t))[0];
    const last = e.outs.sort((a, b) => a.t.localeCompare(b.t)).at(-1);
    return {
      account: e.account, name: e.name, date: e.date,
      shiftStart: e.starts.sort()[0] ?? null, shiftEnd: e.ends.sort().at(-1) ?? null,
      clockIn: first?.t ?? null, clockOut: last?.t ?? null,
      clockInLocation: first?.place?.slice(0, 255) ?? null, clockOutLocation: last?.place?.slice(0, 255) ?? null,
      status: first && last ? 'normal' : 'missing', note: null,
    };
  });
}

// 這個區間會跨幾個月（未來的日子不取）
export function monthsOf(from, to) {
  const end = to < today() ? to : today();
  if (end < from) return 0;
  const a = from.slice(0, 7); const b = end.slice(0, 7);
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7)) + 1;
}

// 請假、加班（kind 為 leave、overtime）：筋斗雲回傳每筆一個紀錄，額度按「筆」扣，事前無法估算
const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
const seconds = (v) => (v ? (String(v).length === 16 ? `${v}:00` : String(v)) : null);
const STATUS = { 1: '審核中', 2: '已生效', 3: '已撤銷' };

// 轉成和 Excel 請假匯入相同的格式（importLeaves 的輸入）
export function toLeaveRecords(rows) {
  return rows.filter((r) => r?.emp_id && r.leave_type_name && r.start_dttm && r.end_dttm).map((r) => ({
    account: String(r.emp_id), name: r.emp_name ?? null, leaveType: String(r.leave_type_name).trim(),
    startDateTime: seconds(r.start_dttm), endDateTime: seconds(r.end_dttm), days: num(r.leave_days), hours: num(r.leave_hours), minutes: null,
    status: STATUS[String(r.leave_data_status)] ?? null, reason: r.reason || null,
  }));
}

// 轉成和 Excel 加班匯入相同的格式（importOvertime 的輸入）；優先用「實際」的加班時間與時數（比照 Excel 的「認定」）
export function toOvertimeRecords(rows) {
  const out = [];
  for (const r of rows) {
    const start = String(r?.actual_start_dttm || r?.start_dttm || ''); const end = String(r?.actual_end_dttm || r?.end_dttm || '');
    if (!r?.emp_id || start.length < 16 || end.length < 16) continue;
    out.push({
      account: String(r.emp_id), name: r.emp_name ?? null, date: start.slice(0, 10), startTime: start.slice(11, 16), endTime: end.slice(11, 16),
      hours: num(r.actual_total_hours) > 0 ? num(r.actual_total_hours) : num(r.total_hours),
      reason: r.reason || r.remark || null, status: STATUS[String(r.ot_data_status)] ?? null,
      compensation: String(r.ot_compensation) === '2' ? 'comp' : 'pay', compHours: null, onHoliday: !/工作日/.test(String(r.ot_type_name ?? '')),
    });
  }
  return out;
}

const SHEETS = {
  leave: { api: 'atd/get_EmpLeaveData2', label: '請假', logKind: 'leave', convert: toLeaveRecords },
  overtime: { api: 'atd/get_EmpOTData2', label: '加班', logKind: 'overtime', convert: toOvertimeRecords },
};

// 可以向雲端取的人：有考勤帳號、來源是外部匯入；已改用系統打卡的人只有「啟用日之前」的資料才收，所以區間起日早於啟用日才列入
// 請假、加班（sheets）的對應只看考勤帳號，不限出勤來源（和 Excel 匯入一致）
export async function eligiblePeople(pool, from, sheets = false) {
  const sourceRule = sheets
    ? "(attendanceSource <> 'system' OR (attendanceSourceSince IS NOT NULL AND attendanceSourceSince > ?))"
    : "(attendanceSource = 'import' OR (attendanceSource = 'system' AND attendanceSourceSince IS NOT NULL AND attendanceSourceSince > ?))";
  const [rows] = await pool.query(
    `SELECT employeeId, name, department, attendanceAccount AS account, attendanceSource AS source FROM employees
     WHERE attendanceAccount IS NOT NULL AND attendanceAccount <> '' AND (active = TRUE OR terminationDate >= ?)
       AND ${sourceRule}
     ORDER BY employeeId`, [from, from]);
  return rows;
}

function checkRange(from, to) {
  if (!isDate(from) || !isDate(to) || from > to) throw new CloudError(400, '請選擇正確的日期區間');
  if (days(from, to) > MAX_DAYS) throw new CloudError(400, '一次最多匯入 93 天');
}

function prune() {
  const now = Date.now();
  for (const [token, p] of previews) if (now - p.createdAt > PREVIEW_TTL_MS) previews.delete(token);
}

export async function previewImport(pool, user, { from, to, employeeIds }) {
  checkRange(from, to);
  const settings = await getCloudSettings(pool);
  if (!cloudConfigured(settings)) throw new CloudError(409, '尚未設定筋斗雲連線（系統設定 → 整合）');
  const people = (await eligiblePeople(pool, from)).filter((p) => !Array.isArray(employeeIds) || employeeIds.length === 0 || employeeIds.includes(p.employeeId));
  if (people.length === 0) throw new CloudError(400, '沒有可以匯入的人員（需要設定考勤帳號，且出勤來源為外部匯入）');
  if (people.length > MAX_PEOPLE) throw new CloudError(400, '一次最多 300 人，請分批匯入');
  const dateEnd = to < today() ? to : today();
  if (dateEnd < from) throw new CloudError(400, '這個區間還沒有打卡資料');
  const rows = [];
  for (let i = 0; i < people.length; i += CHUNK) {
    const chunk = people.slice(i, i + CHUNK);
    const out = await callCloud(settings, 'atd/get_AtdPunchData', { date_st: from, date_ed: dateEnd, emp_id: chunk.map((p) => p.account).join(','), rtn_shift_info: 'Y', rtn_all_records_by_shift: 'Y' });
    rows.push(...(out.data ?? []));
  }
  const accounts = new Set(people.map((p) => p.account));
  const records = toRecords(rows.filter((r) => accounts.has(String(r.emp_id))));
  const isLocked = await lockedChecker(pool);
  const applied = await applyAttendanceRecords(pool, records, { dryRun: true, isLocked, keepPunches: true });
  prune();
  if (previews.size >= 20) previews.delete(previews.keys().next().value);
  const token = crypto.randomBytes(16).toString('hex');
  const summary = {
    from, to: dateEnd, people: people.length, fetchedRows: rows.length, days: records.length, willImport: applied.imported,
    noPunchDays: records.filter((r) => !r.clockIn && !r.clockOut).length, missingOneSide: records.filter((r) => (!r.clockIn) !== (!r.clockOut)).length,
    skippedEdited: applied.skippedEdited, skippedLocked: applied.skippedLocked, skippedHasPunch: applied.skippedHasPunch,
    unmatchedAccounts: [...applied.unmatchedAccounts], skippedSystemEmployees: applied.skippedSystem.size, quotaUsed: people.length * monthsOf(from, to),
  };
  previews.set(token, { userId: user.sub, records, label: `${from}～${dateEnd}`, createdAt: Date.now(), summary });
  return { token, expiresInMinutes: PREVIEW_TTL_MS / 60000, ...summary, suggestions: await suggestForUnmatched(pool, applied.unmatchedNames) };
}

// 請假、加班：向雲端取回（每筆扣一次額度）、用既有的匯入邏輯試算（不寫入）、暫存，確認才寫入。deps：{ applyLeave, applyOvertime, calculateCompHours }
export async function previewSheets(pool, user, kind, { from, to, employeeIds, balanceMode }, deps) {
  const sheet = SHEETS[kind];
  if (!sheet) throw new CloudError(400, '不支援的資料類型');
  checkRange(from, to);
  const settings = await getCloudSettings(pool);
  if (!cloudConfigured(settings)) throw new CloudError(409, '尚未設定筋斗雲連線（系統設定 → 整合）');
  const people = (await eligiblePeople(pool, from, true)).filter((p) => !Array.isArray(employeeIds) || employeeIds.length === 0 || employeeIds.includes(p.employeeId));
  if (people.length === 0) throw new CloudError(400, '沒有可以匯入的人員（需要設定考勤帳號，且出勤來源為外部匯入）');
  if (people.length > MAX_PEOPLE) throw new CloudError(400, '一次最多 300 人，請分批匯入');
  const rows = [];
  for (let i = 0; i < people.length; i += CHUNK) {
    const chunk = people.slice(i, i + CHUNK);
    const out = await callCloud(settings, sheet.api, { date_st: from, date_ed: to, last_syn_dttm: '2000-01-01 00:00:00', data_status: '2', emp_id: chunk.map((p) => p.account).join(',') });
    rows.push(...(out.data ?? []));
  }
  const accounts = new Set(people.map((p) => p.account));
  const records = sheet.convert(rows.filter((r) => accounts.has(String(r.emp_id))));
  const mode = balanceMode === 'none' ? 'none' : 'apply';
  const trial = kind === 'leave'
    ? await importLeaves(pool, records, { dryRun: true, balanceMode: mode, actor: user.username, applyLeave: deps.applyLeave })
    : await importOvertime(pool, records, { dryRun: true, balanceMode: mode, actor: user.username, applyOvertime: deps.applyOvertime, calculateCompHours: deps.calculateCompHours });
  prune();
  if (previews.size >= 20) previews.delete(previews.keys().next().value);
  const token = crypto.randomBytes(16).toString('hex');
  const summary = {
    kind, from, to, people: people.length, fetchedRows: rows.length, willImport: trial.imported, existing: trial.existing, balanceMode: mode,
    unmatchedAccounts: trial.unmatchedAccounts, unmatchedTypes: trial.unmatchedTypes ?? [], skippedStatus: trial.skippedStatus, skippedSystemEmployees: trial.skippedSystem.length,
    failed: trial.failed.slice(0, 20), quotaUsed: rows.length, items: (trial.items ?? []).slice(0, 12),
  };
  previews.set(token, { userId: user.sub, kind, records, balanceMode: mode, label: `${sheet.label} ${from}～${to}`, createdAt: Date.now(), summary });
  return { token, expiresInMinutes: PREVIEW_TTL_MS / 60000, ...summary, suggestions: await suggestForUnmatched(pool, new Map(records.filter((r) => trial.unmatchedAccounts.includes(r.account) && r.name).map((r) => [r.account, r.name]))) };
}

export async function confirmImport(pool, user, token, deps = {}) {
  prune();
  const p = previews.get(String(token ?? ''));
  if (!p || p.userId !== user.sub) throw new CloudError(404, '預覽已過期，請重新取回資料');
  previews.delete(token);   // 只能確認一次；確認不再呼叫雲端，不會多扣額度
  if (p.kind === 'leave' || p.kind === 'overtime') {
    const done = p.kind === 'leave'
      ? await importLeaves(pool, p.records, { dryRun: false, balanceMode: p.balanceMode, actor: user.username, applyLeave: deps.applyLeave })
      : await importOvertime(pool, p.records, { dryRun: false, balanceMode: p.balanceMode, actor: user.username, applyOvertime: deps.applyOvertime, calculateCompHours: deps.calculateCompHours });
    await writeImportLog(pool, { kind: SHEETS[p.kind].logKind, fileName: `筋斗雲 API ${p.label}`, actor: user.username, total: done.total, imported: done.imported, skipped: done.total - done.imported,
      summary: { source: 'sjdc-api', existing: done.existing, balanceMode: p.balanceMode, failed: done.failed.length, quotaUsed: p.summary.quotaUsed } });
    return { kind: p.kind, imported: done.imported, existing: done.existing, failed: done.failed.length };
  }
  const isLocked = await lockedChecker(pool);
  const applied = await applyAttendanceRecords(pool, p.records, { dryRun: false, isLocked, keepPunches: true });
  await writeImportLog(pool, { kind: 'attendance', fileName: `筋斗雲 API ${p.label}`, actor: user.username, total: p.records.length, imported: applied.imported, skipped: p.records.length - applied.imported,
    summary: { source: 'sjdc-api', people: p.summary.people, unmatchedAccounts: applied.unmatchedAccounts.size, skippedSystemEmployees: applied.skippedSystem.size, quotaUsed: p.summary.quotaUsed } });
  return { imported: applied.imported, skippedEdited: applied.skippedEdited, skippedLocked: applied.skippedLocked, skippedHasPunch: applied.skippedHasPunch };
}

export function registerSjdcCloudRoutes(api, { pool, requireRole, companyWide, deps = {} }) {
  const fail = (res, error, fallback) => {
    if (error instanceof CloudError) return res.status(error.status).json({ error: error.message, ...(error.detail ? { detail: error.detail } : {}) });
    console.error(`${fallback}:`, error);
    res.status(500).json({ error: fallback, detail: error.message });
  };
  api.get('/settings/sjdc-cloud', requireRole('admin'), async (req, res) => {
    try { const s = await getCloudSettings(pool); res.json({ website: s.website, userid: s.userid, hasApikey: !!s.apikey, hasPassword: !!s.password, configured: cloudConfigured(s) }); } catch (error) { fail(res, error, '讀取筋斗雲設定失敗'); }
  });
  api.put('/settings/sjdc-cloud', requireRole('admin'), async (req, res) => {
    try { await saveCloudSettings(pool, req.body ?? {}); res.json({ message: '筋斗雲設定已儲存' }); } catch (error) { fail(res, error, '儲存筋斗雲設定失敗'); }
  });
  api.post('/settings/sjdc-cloud/test', requireRole('admin'), async (req, res) => {
    try { res.json(await testCloud(pool)); } catch (error) { fail(res, error, '筋斗雲連線測試失敗'); }
  });
  api.get('/attendance/sjdc/people', requireRole('admin', 'hr'), companyWide(pool), async (req, res) => {
    try {
      const from = String(req.query.from ?? ''); const to = String(req.query.to ?? '');
      checkRange(from, to);
      const kind = String(req.query.kind ?? 'punch');
      const people = await eligiblePeople(pool, from, kind === 'leave' || kind === 'overtime');
      res.json({ people, months: monthsOf(from, to), configured: cloudConfigured(await getCloudSettings(pool)) });
    } catch (error) { fail(res, error, '讀取可匯入人員失敗'); }
  });
  api.post('/attendance/sjdc/preview', requireRole('admin', 'hr'), companyWide(pool), async (req, res) => {
    try {
      const kind = String(req.body?.kind ?? 'punch');
      res.json(kind === 'punch' ? await previewImport(pool, req.user, req.body ?? {}) : await previewSheets(pool, req.user, kind, req.body ?? {}, deps));
    } catch (error) { fail(res, error, '取回筋斗雲資料失敗'); }
  });
  api.post('/attendance/sjdc/confirm', requireRole('admin', 'hr'), companyWide(pool), async (req, res) => {
    try { res.json({ message: '匯入完成', ...(await confirmImport(pool, req.user, req.body?.token, deps)) }); } catch (error) { fail(res, error, '匯入筋斗雲資料失敗'); }
  });
}
