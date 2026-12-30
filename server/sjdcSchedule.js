// 班表同步到外勤筋斗雲（人資系統為主，單向推送）：把「已發布」的班表用 import_AtdSchedule 寫進筋斗雲的排班。
// 規則（依考勤 2.0 API 規格）：日期不能早於今天；班別名稱與假日類型名稱必須先存在於筋斗雲且屬於員工的考勤群組；
// 筋斗雲該日已有班表就覆蓋，但該日已有「已生效、審核中」的請假或加班時會略過（回應不會說是哪幾天）；沒有刪除功能，所以我們這邊清掉的格子無法同步。
// 額度：每推送「一個人、一個月」扣一筆「考勤匯入」，不管改幾天，所以一次只推有變動的人，且每人每月一次呼叫。
import { callCloud, cloudConfigured, getCloudSettings, CloudError } from './sjdcCloud.js';
import { monthRange } from './schedule.js';

const MAX_PEOPLE = 400;
const OFF_DEFAULTS = { rest_day: '休息日', regular_off: '例假日', national_holiday: '國定假日' };
const ALIAS_DEFAULTS = { rest_day: [], regular_off: [], national_holiday: ['國補'] };   // 筋斗雲上同義的名稱（國補＝國定假日補假），比對時視為相同、推送時不覆蓋
const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const json = (text, fallback) => { try { return text ? JSON.parse(text) : fallback; } catch { return fallback; } };

export async function getScheduleSyncSettings(pool) {
  const [[row]] = await pool.query('SELECT enabled, autoOnPublish, defaultClass, shiftMap, offNames, quotaCap, locName, offAliases, groupName FROM sjdc_schedule_settings WHERE id = 1');
  return {
    enabled: !!row?.enabled, autoOnPublish: !!row?.autoOnPublish, defaultClass: row?.defaultClass || '正常班', locName: row?.locName ?? '', groupName: row?.groupName ?? '',
    shiftMap: json(row?.shiftMap, {}), offNames: { ...OFF_DEFAULTS, ...json(row?.offNames, {}) }, offAliases: { ...ALIAS_DEFAULTS, ...json(row?.offAliases, {}) }, quotaCap: Number(row?.quotaCap ?? 3000),
  };
}

export async function saveScheduleSyncSettings(pool, body) {
  const clean = (v) => String(v ?? '').trim().slice(0, 50);
  const defaultClass = clean(body.defaultClass);
  if (!defaultClass) throw new CloudError(400, '請填寫預設的筋斗雲班別名稱');
  const shiftMap = {};
  for (const [id, name] of Object.entries(body.shiftMap ?? {})) if (/^\d+$/.test(id) && clean(name)) shiftMap[id] = clean(name);
  const offNames = {};
  for (const key of Object.keys(OFF_DEFAULTS)) offNames[key] = clean(body.offNames?.[key]) || OFF_DEFAULTS[key];
  const locName = clean(body.locName).slice(0, 100);
  const groupName = String(body.groupName ?? '').trim().slice(0, 100);
  const offAliases = {};
  for (const key of Object.keys(OFF_DEFAULTS)) {
    const given = body.offAliases?.[key];
    offAliases[key] = given === undefined ? ALIAS_DEFAULTS[key] : [...new Set((Array.isArray(given) ? given : String(given ?? '').split(/[、,，\n]/)).map(clean).filter(Boolean))];   // 沒給＝用預設；給空白＝清除
  }
  const cap = Number(body.quotaCap);
  if (!Number.isInteger(cap) || cap < 0 || cap > 1000000) throw new CloudError(400, '每月額度上限必須是 0 以上的整數');
  await pool.execute(
    `INSERT INTO sjdc_schedule_settings (id, enabled, autoOnPublish, defaultClass, shiftMap, offNames, quotaCap, locName, offAliases, groupName) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), autoOnPublish = VALUES(autoOnPublish), defaultClass = VALUES(defaultClass), shiftMap = VALUES(shiftMap), offNames = VALUES(offNames), quotaCap = VALUES(quotaCap), locName = VALUES(locName), offAliases = VALUES(offAliases), groupName = VALUES(groupName)`,
    [body.enabled === true, body.enabled === true && body.autoOnPublish === true, defaultClass, JSON.stringify(shiftMap), JSON.stringify(offNames), cap, locName, JSON.stringify(offAliases), groupName]);
}

// 本月（日曆月）本系統已用的額度：成功推送的人月數
export async function quotaUsedThisMonth(pool) {
  const [[row]] = await pool.query("SELECT COALESCE(SUM(okCount), 0) AS n FROM sjdc_schedule_pushes WHERE DATE_FORMAT(at, '%Y-%m') = DATE_FORMAT(CONVERT_TZ(NOW(), '+00:00', '+08:00'), '%Y-%m')");
  return Number(row.n);
}

// 上班格的內容：班別名稱，若有設定指定上班地點就一起帶（筋斗雲覆蓋時才不會把地點清掉）
const classPayload = (settings, name) => `class:${name}${settings.locName ? `@${settings.locName}` : ''}`;
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const weekday = (ymd) => { const d = new Date(`${ymd}T00:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; };

// 每位員工在這個月「應該是什麼」：人資系統只設定週末與國定假日（排休格），其他正常上班日留空白＝上班，所以：
//   * 已發布的格子照推（排休→假日類型名稱；班別→對照的筋斗雲班別名稱）
//   * 沒有格子、且是週一到週五、不是行事曆放假日的日子（固定制、排班制都一樣），視為上班，推預設班別名稱
//   * 週末或放假日沒設定、還有草稿的日子：不推（只提醒）。排班制（二週變形）員工也一樣：空白的週一到週五視為上班
//   * 整個月沒有任何已發布格子的員工：不推（視為還沒排班）
// fromDate：只算這天以後（推送用今天；比對用整個月）
export async function expectedSchedule(pool, { month, department, employeeIds, fromDate }) {
  const { from, to } = monthRange(month);
  const start = fromDate && fromDate > from ? fromDate : from;
  const settings = await getScheduleSyncSettings(pool);
  const wanted = Array.isArray(employeeIds) && employeeIds.length > 0 ? new Set(employeeIds) : null;
  const deptWhere = department ? ' AND department = ?' : '';
  const [emps] = await pool.query(
    `SELECT employeeId, name, department, attendanceAccount AS account, scheduleMode, joinDate, terminationDate FROM employees
     WHERE attendanceSource = 'import' AND attendanceAccount IS NOT NULL AND attendanceAccount <> '' AND joinDate <= ? AND (active = TRUE OR terminationDate >= ?)${deptWhere} ORDER BY employeeId`,
    department ? [to, from, department] : [to, from]);
  const eligible = emps.filter((e) => !wanted || wanted.has(e.employeeId));
  const ids = eligible.map((e) => e.employeeId);
  const stats = { notEligible: 0, derivedWorkDays: 0, blankRestDays: 0, unknownDays: 0, draftDays: 0, withoutCells: 0 };
  const [[ne]] = await pool.query(
    `SELECT COUNT(*) AS n FROM work_schedules s JOIN employees e ON e.employeeId = s.employeeId
     WHERE s.published = TRUE AND s.date BETWEEN ? AND ?${department ? ' AND e.department = ?' : ''} AND NOT (e.attendanceSource = 'import' AND e.attendanceAccount IS NOT NULL AND e.attendanceAccount <> '')`,
    department ? [start, to, department] : [start, to]);
  stats.notEligible = Number(ne.n);
  const people = new Map();
  const unmapped = new Map();
  if (ids.length === 0) return { settings, people, unmapped, stats, start, to };
  const [cells] = await pool.query(
    `SELECT s.employeeId, DATE_FORMAT(s.date, '%Y-%m-%d') AS date, s.kind, s.shiftTypeId, s.offType, s.published FROM work_schedules s
     WHERE s.employeeId IN (?) AND s.date BETWEEN ? AND ?`, [ids, from, to]);
  const [holidayRows] = await pool.query('SELECT DATE_FORMAT(date, \'%Y-%m-%d\') AS date FROM holidays WHERE isHoliday = TRUE AND date BETWEEN ? AND ?', [from, to]);
  const holidays = new Set(holidayRows.map((h) => h.date));
  const byEmp = new Map(ids.map((id) => [id, new Map()]));
  for (const c of cells) byEmp.get(c.employeeId)?.set(c.date, c);
  for (const e of eligible) {
    const mine = byEmp.get(e.employeeId);
    if (![...mine.values()].some((c) => c.published)) { stats.withoutCells += 1; continue; }
    const days = new Map();
    const join = e.joinDate ? String(e.joinDate).slice(0, 10) : null;
    const term = e.terminationDate ? String(e.terminationDate).slice(0, 10) : null;
    for (let date = start; date <= to; date = addDays(date, 1)) {
      if ((join && date < join) || (term && date > term)) continue;
      const c = mine.get(date);
      if (c?.published) {
        const payload = c.kind === 'off' ? `holiday:${settings.offNames[c.offType] ?? ''}` : classPayload(settings, settings.shiftMap[String(c.shiftTypeId)] || settings.defaultClass);
        if (payload.endsWith(':')) { unmapped.set(`off:${c.offType}`, { type: 'off', key: c.offType }); continue; }
        days.set(date, { payload, derived: false });
      } else if (c) stats.draftDays += 1;                                        // 草稿：還沒發布，不推
      else if (weekday(date) <= 5 && !holidays.has(date)) { days.set(date, { payload: classPayload(settings, settings.defaultClass), derived: true }); stats.derivedWorkDays += 1; }
      else stats.blankRestDays += 1;                                              // 週末或放假日沒設定：不推
    }
    people.set(e.employeeId, { employeeId: e.employeeId, name: e.name, account: e.account, days });
  }
  return { settings, people, unmapped, stats, start, to };
}

// 每位員工在筋斗雲所屬的考勤群組（取得員工帳號資料 API 的 atd_group_name）。讀不到時回傳 { map: null, error }，不擋預覽
async function loadGroups(pool, accounts) {
  if (accounts.length === 0) return { map: new Map(), error: null };
  const cloud = await getCloudSettings(pool);
  if (!cloudConfigured(cloud)) return { map: null, error: '尚未設定筋斗雲連線（系統設定 → 整合）' };
  try {
    const map = new Map();
    for (let i = 0; i < accounts.length; i += 500) {
      const out = await callCloud(cloud, 'get_UserData', { emp_ids: accounts.slice(i, i + 500).join(',') });
      for (const u of out.data ?? []) map.set(String(u.user_id), String(u.atd_group_name ?? ''));
    }
    return { map, error: null };
  } catch (error) {
    return { map: null, error: error instanceof CloudError ? `${error.message}${error.detail ? `：${error.detail}` : ''}` : String(error.message ?? error) };
  }
}

// 要不要推：算出每個人「和上次推送不同」的格子（只算今天以後）
export async function planScheduleSync(pool, { month, department, employeeIds } = {}) {
  const exp = await expectedSchedule(pool, { month, department, employeeIds, fromDate: today() });
  const { settings, unmapped, stats, start, to } = exp;
  let people = exp.people;
  // 考勤群組：顯示每位員工的群組；設定了「只同步這個群組」就排除不在群組的人（讀不到群組時不篩選，但推送會被擋下）
  const grp = await loadGroups(pool, [...people.values()].map((p) => p.account));
  const eligible = [...people.values()].map((p) => ({ employeeId: p.employeeId, name: p.name, account: p.account, group: grp.map ? (grp.map.get(p.account) ?? '') : null }));
  const excluded = [];
  if (settings.groupName && grp.map) {
    people = new Map([...people].filter(([, p]) => {
      const g = grp.map.get(p.account) ?? '';
      if (g === settings.groupName) return true;
      excluded.push({ employeeId: p.employeeId, name: p.name, group: g });
      return false;
    }));
  }
  const [synced] = await pool.query("SELECT employeeId, DATE_FORMAT(date, '%Y-%m-%d') AS date, payload FROM sjdc_schedule_sync WHERE date BETWEEN ? AND ?", [start, to]);
  const syncedBy = new Map(synced.map((r) => [`${r.employeeId}|${r.date}`, r.payload]));
  const pending = [];
  for (const p of people.values()) {
    const changed = [...p.days.entries()].filter(([date, d]) => syncedBy.get(`${p.employeeId}|${date}`) !== d.payload).map(([date, d]) => ({ date, payload: d.payload }));
    if (changed.length > 0) pending.push({ employeeId: p.employeeId, name: p.name, account: p.account, cells: p.days.size, changed });
  }
  // 已推送過、但現在已經沒有對應的格子（被清除或取消發布）：筋斗雲沒有刪除功能，無法同步
  const present = new Set([...people.values()].flatMap((p) => [...p.days.keys()].map((d) => `${p.employeeId}|${d}`)));
  const inScope = new Set(people.keys());
  const orphans = synced.filter((r) => inScope.has(r.employeeId) && !present.has(`${r.employeeId}|${r.date}`)).length;
  const used = await quotaUsedThisMonth(pool);
  return {
    month, from: start, to, settings: { enabled: settings.enabled, autoOnPublish: settings.autoOnPublish, quotaCap: settings.quotaCap },
    people: pending.map((p) => ({ employeeId: p.employeeId, name: p.name, account: p.account, cells: p.cells, changed: p.changed.length })),
    eligible, groups: { filter: settings.groupName, available: !!grp.map, error: grp.error, excluded },
    totalPeople: people.size, personsToPush: pending.length, changedCells: pending.reduce((n, p) => n + p.changed.length, 0),
    unchangedPeople: people.size - pending.length, orphans, unmapped: [...unmapped.values()],
    notEligible: stats.notEligible, summary: { derivedWorkDays: stats.derivedWorkDays, blankRestDays: stats.blankRestDays, unknownDays: stats.unknownDays, draftDays: stats.draftDays, withoutCells: stats.withoutCells },
    quota: { estimate: pending.length, usedThisMonth: used, cap: settings.quotaCap, overCap: used + pending.length > settings.quotaCap },
    _pending: pending,
  };
}

const cellBody = (c) => {
  if (c.payload.startsWith('holiday:')) return { holiday_type_name: c.payload.slice(8) };
  const [name, ...loc] = c.payload.slice(6).split('@');
  return { class_name: name, loc_name: loc.join('@') };
};

// 推送：每人一次呼叫（只含有變動的格子），一個人失敗不影響其他人；成功才記錄，失敗要列出原因
export async function pushScheduleSync(pool, user, { month, department, employeeIds, force = false, triggeredBy = 'manual' } = {}) {
  const settings = await getScheduleSyncSettings(pool);
  if (!settings.enabled) throw new CloudError(409, '尚未啟用班表同步到筋斗雲（系統設定 → 整合）');
  const cloud = await getCloudSettings(pool);
  if (!cloudConfigured(cloud)) throw new CloudError(409, '尚未設定筋斗雲連線（系統設定 → 整合）');
  const plan = await planScheduleSync(pool, { month, department, employeeIds });
  if (settings.groupName && !plan.groups.available) throw new CloudError(409, '無法讀取筋斗雲的員工群組，已停止同步以避免推給不在群組的人', plan.groups.error ?? undefined);
  if (plan._pending.length > MAX_PEOPLE) throw new CloudError(400, '一次最多 400 人，請分批同步');
  if (plan.quota.overCap && !force) {
    if (triggeredBy !== 'manual') {
      await pool.execute("INSERT INTO sjdc_schedule_pushes (actor, triggeredBy, month, personMonths, okCount, failedCount, note) VALUES (?, ?, ?, 0, 0, 0, ?)", [user?.username ?? null, triggeredBy, month, `已略過：本月已用 ${plan.quota.usedThisMonth}＋本次 ${plan.quota.estimate} 會超過上限 ${plan.quota.cap}`]);
      return { skipped: 'quota', ...strip(plan) };
    }
    throw new CloudError(409, '會超過每月額度上限，請確認後再選擇仍要同步');
  }
  const failed = [];
  let ok = 0;
  for (const p of plan._pending) {
    try {
      await callCloud(cloud, 'atd/import_AtdSchedule', { data: JSON.stringify([{ emp_id: p.account, atd_data: p.changed.map((c) => ({ atd_work_date: c.date, loc_name: '', ...cellBody(c) })) }]) });
      for (const c of p.changed) await pool.execute('INSERT INTO sjdc_schedule_sync (employeeId, date, payload) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE payload = VALUES(payload), pushedAt = NOW()', [p.employeeId, c.date, c.payload]);
      ok += 1;
    } catch (error) {
      if (error instanceof CloudError && error.status === 502 && !error.detail?.includes('HTTP')) { failed.push({ employeeId: p.employeeId, name: p.name, message: `${error.message}${error.detail ? `（${error.detail}）` : ''}` }); break; }   // 連不上雲端：不必一個個試
      failed.push({ employeeId: p.employeeId, name: p.name, message: error instanceof CloudError ? `${error.message}${error.detail ? `：${error.detail}` : ''}` : String(error.message ?? error) });
    }
  }
  await pool.execute('INSERT INTO sjdc_schedule_pushes (actor, triggeredBy, month, personMonths, okCount, failedCount, detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [user?.username ?? null, triggeredBy, month, plan._pending.length, ok, failed.length, failed.length ? JSON.stringify(failed.slice(0, 50)) : null]);
  return { ...strip(plan), pushed: ok, failed, unattempted: plan._pending.length - ok - failed.length };
}
const strip = ({ _pending, ...rest }) => rest;

// 與筋斗雲比對（唯讀）：讀回筋斗雲目前「已發布」的班表（get_AtdSchedule，每人每月扣一筆「考勤匯出」額度），
// 和人資系統「應該是什麼」逐日比對；同時列出筋斗雲實際的班別名稱與假日類型名稱，確認對照設定
// 兩個內容是否相同：休息日類型的同義名稱（例如國定假日補假「國補」）視為相同
const samePayload = (settings, expected, cloudValue) => {
  if (expected === cloudValue) return true;
  if (!cloudValue || !expected.startsWith('holiday:') || !cloudValue.startsWith('holiday:')) return false;
  const type = Object.keys(settings.offNames).find((k) => settings.offNames[k] === expected.slice(8));
  return !!type && (settings.offAliases[type] ?? []).includes(cloudValue.slice(8));
};

export async function compareWithCloud(pool, { month, employeeIds, seed = false }) {
  const ids = Array.isArray(employeeIds) ? [...new Set(employeeIds)] : [];
  if (ids.length === 0) throw new CloudError(400, '請選擇要比對的員工');
  if (ids.length > 10) throw new CloudError(400, '一次最多比對 10 位（每位會扣一筆額度）');
  const cloud = await getCloudSettings(pool);
  if (!cloudConfigured(cloud)) throw new CloudError(409, '尚未設定筋斗雲連線（系統設定 → 整合）');
  const exp = await expectedSchedule(pool, { month, employeeIds: ids });
  if (exp.people.size === 0) throw new CloudError(400, '這些員工沒有可比對的班表（需要出勤來源為外部匯入、有考勤帳號，且這個月有已發布的格子）');
  const accounts = [...exp.people.values()].map((p) => p.account);
  const out = await callCloud(cloud, 'atd/get_AtdSchedule', { date_st: `${month}-01`, date_ed: exp.to, last_syn_dttm: '2000-01-01 00:00:00', emp_id: accounts.join(',') });
  const cloudBy = new Map((out.data ?? []).map((d) => [String(d.emp_id), d.atd_data ?? []]));
  const names = { class: new Map(), holiday: new Map(), loc: new Map() };
  const tally = (bucket, name, extra = {}) => { const e = bucket.get(name) ?? { name, count: 0, ...extra }; e.count += 1; bucket.set(name, e); };
  const people = [];
  let seeded = 0;
  for (const p of exp.people.values()) {
    const theirs = new Map();
    for (const r of cloudBy.get(p.account) ?? []) {
      const isHoliday = r.is_holiday === 'Y';
      const name = String((isHoliday ? r.holiday_type_name : r.class_name) ?? '');
      const loc = isHoliday ? '' : String(r.loc_name ?? '');
      theirs.set(String(r.atd_work_date).slice(0, 10), isHoliday ? `holiday:${name}` : `class:${name}${loc ? `@${loc}` : ''}`);
      if (isHoliday) tally(names.holiday, name);
      else { tally(names.class, name, { hours: r.workin_time && r.workoff_time ? `${String(r.workin_time).slice(11, 16)}-${String(r.workoff_time).slice(11, 16)}` : null }); tally(names.loc, loc); }
    }
    const diffs = [];
    let same = 0;
    for (const [date, d] of p.days) {
      const cloudValue = theirs.get(date) ?? null;
      if (samePayload(exp.settings, d.payload, cloudValue)) {
        same += 1;
        if (seed) { await pool.execute('INSERT INTO sjdc_schedule_sync (employeeId, date, payload) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE payload = VALUES(payload), pushedAt = NOW()', [p.employeeId, date, d.payload]); seeded += 1; }
      } else diffs.push({ date, expected: d.payload, cloud: cloudValue, derived: d.derived });
    }
    const cloudOnly = [...theirs.keys()].filter((date) => !p.days.has(date)).length;
    people.push({ employeeId: p.employeeId, name: p.name, account: p.account, days: p.days.size, same, differ: diffs.length, cloudOnly, diffs: diffs.slice(0, 40) });
  }
  return { month, quotaUsed: people.length, seeded, cloudClasses: [...names.class.values()], cloudHolidays: [...names.holiday.values()], cloudLocations: [...names.loc.values()], people, note: '筋斗雲只回傳「已發布」的班表；筋斗雲有而人資系統沒有的日子算「只在筋斗雲」' };
}

export async function scheduleSyncStatus(pool) {
  const settings = await getScheduleSyncSettings(pool);
  const [recent] = await pool.query('SELECT id, at, actor, triggeredBy, month, personMonths, okCount, failedCount, note, detail FROM sjdc_schedule_pushes ORDER BY id DESC LIMIT 5');
  return { enabled: settings.enabled, autoOnPublish: settings.autoOnPublish, quotaCap: settings.quotaCap, usedThisMonth: await quotaUsedThisMonth(pool), recent: recent.map((r) => ({ ...r, detail: json(r.detail, null) })) };
}

// 發布後在背景推送（不擋發布）；失敗只記紀錄與 log
export function syncAfterPublish(pool, user, { month, department }) {
  getScheduleSyncSettings(pool).then((s) => {
    if (!s.enabled || !s.autoOnPublish) return null;
    return pushScheduleSync(pool, user, { month, department, triggeredBy: 'publish' });
  }).catch((error) => console.error('[班表同步] 發布後推送失敗：', error.message));
}

export function registerScheduleSyncRoutes(api, { pool, requireRole }) {
  const fail = (res, error, fallback) => {
    if (error instanceof CloudError) return res.status(error.status).json({ error: error.message, ...(error.detail ? { detail: error.detail } : {}) });
    if (error?.status && error.message) return res.status(error.status).json({ error: error.message });
    console.error(`${fallback}:`, error);
    res.status(500).json({ error: fallback, detail: error.message });
  };
  api.get('/settings/sjdc-schedule', requireRole('admin'), async (req, res) => { try { res.json(await getScheduleSyncSettings(pool)); } catch (e) { fail(res, e, '讀取班表同步設定失敗'); } });
  api.put('/settings/sjdc-schedule', requireRole('admin'), async (req, res) => { try { await saveScheduleSyncSettings(pool, req.body ?? {}); res.json({ message: '班表同步設定已儲存' }); } catch (e) { fail(res, e, '儲存班表同步設定失敗'); } });
  api.get('/schedule/sjdc/status', requireRole('admin', 'hr'), async (req, res) => { try { res.json(await scheduleSyncStatus(pool)); } catch (e) { fail(res, e, '讀取班表同步狀態失敗'); } });
  api.post('/schedule/sjdc/preview', requireRole('admin', 'hr'), async (req, res) => { try { res.json(strip(await planScheduleSync(pool, req.body ?? {}))); } catch (e) { fail(res, e, '預覽班表同步失敗'); } });
  api.post('/schedule/sjdc/compare', requireRole('admin', 'hr'), async (req, res) => { try { res.json(await compareWithCloud(pool, req.body ?? {})); } catch (e) { fail(res, e, '與筋斗雲比對班表失敗'); } });
  api.post('/schedule/sjdc/push', requireRole('admin', 'hr'), async (req, res) => { try { res.json(await pushScheduleSync(pool, req.user, { ...(req.body ?? {}), triggeredBy: 'manual' })); } catch (e) { fail(res, e, '同步班表到筋斗雲失敗'); } });
}
