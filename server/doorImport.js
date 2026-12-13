// 門禁（或其他刷卡設備）考勤匯入：把「每刷一次一列」的原始刷卡紀錄整理成每天的上下班時間。
//   1. 讀 Excel／CSV，自動辨識表頭（欄位名稱的多餘空白會去掉），辨識錯的由人資在畫面上改，設定會記住
//   2. 清理：同一個人 N 秒內重複的刷卡只算一筆；可只收特定狀態（例如辨識成功）與特定的門
//   3. 對應員工：先看人資指定過的對應（別名），再依員編（前導零不計）與姓名核對；對不上的列出來讓人資指定
//   4. 每天最早一筆＝上班、最晚一筆＝下班；只有一筆算缺卡；班別取班表或預設班別（與系統打卡相同的做法）
//   5. 先預覽、確認才寫入。已被人資手動修改的日期、已鎖定的薪資月份不會被覆蓋
// 薪資、考勤核對、報表讀的都是 attendance_records，所以門禁匯入的資料與其他來源用同一套遲到、早退、請假規則計算。

import * as XLSX from 'xlsx';
import { getAttendanceSettings } from './punch.js';
import { getScheduleForDay, OFF_LABELS } from './schedule.js';
import { writeImportLog } from './externalImport.js';

export class DoorImportError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const DEFAULT_RULES = {
  dedupeSeconds: 60,        // 同一個人這麼多秒內的重複刷卡只算一筆
  singlePunchMinutes: 5,    // 一天最早與最晚相差不到這麼多分鐘，視為只刷了一次
  splitHour: 12,            // 只有一筆時：這個鐘點以前當上班、以後當下班
  dayStartHour: 0,          // 一天從幾點開始算（0＝日曆日；跨午夜的班別第一期不支援）
  statusInclude: null,      // 只收這些狀態；null＝自動排除失敗類的狀態
  doorsInclude: null,       // 只收這些門；null＝全部
  matchByName: true,        // 員編對不上時，姓名唯一就依姓名對應
};
const FAILED_STATUS = /失敗|錯誤|無效|拒絕|不正確|未授權|未登錄|無權|逾時|invalid|fail|denied|error|unauthori[sz]ed/i;

// ---- 表頭辨識 ----------------------------------------------------------------------

export const normalizeHeader = (v) => String(v ?? '').replace(/[\s　]+/g, '').replace(/[()（）:：*]/g, '').toLowerCase();
const FIELD_ALIASES = {
  employeeNo: ['員編', '員工編號', '工號', '人員編號', '員工代號', '員工號', '編號', 'empno', 'employeeid', 'employeeno', 'staffid', 'id'],
  name: ['姓名', '員工姓名', '人員姓名', '名字', 'name', 'employeename'],
  datetime: ['日期時間', '刷卡日期時間', '打卡日期時間', '刷卡時間', '打卡時間', '時間戳記', 'datetime', 'timestamp'],
  date: ['日期', '刷卡日期', '打卡日期', 'date'],
  time: ['時間', 'time'],
  door: ['門別', '門禁', '門', '門區', '設備', '設備名稱', '讀卡機', '讀卡機名稱', '地點', 'door', 'reader', 'device'],
  status: ['狀態', '結果', '辨識結果', '刷卡結果', '驗證結果', '驗證狀態', 'status', 'result'],
  card: ['卡號', '卡片號碼', '卡片編號', '卡片', 'card', 'cardno', 'cardnumber'],
};
export const FIELDS = Object.keys(FIELD_ALIASES);

// headers：正規化後的表頭。回傳 { 欄位: 表頭 }（只含辨識到的）
export function detectMapping(headers) {
  const norm = headers.map(normalizeHeader);
  const mapping = {};
  const used = new Set();
  for (const field of ['employeeNo', 'name', 'datetime', 'date', 'time', 'door', 'status', 'card']) {
    const hit = FIELD_ALIASES[field].find((a) => norm.includes(a) && !used.has(a));
    if (hit) { mapping[field] = hit; used.add(hit); }
  }
  // 有「日期」與「時間」兩欄就不需要「日期時間」（「刷卡時間」常常只是時間）
  if (mapping.date && mapping.time && mapping.datetime && !['日期時間', '刷卡日期時間', '打卡日期時間', 'datetime', 'timestamp', '時間戳記'].includes(mapping.datetime)) delete mapping.datetime;
  return mapping;
}

// ---- 日期時間解析 --------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');
// Excel 日期序號（1899-12-30 起算的天數，小數是時間）→ 年月日時分秒
function serialToParts(serial) {
  if (!Number.isFinite(serial) || serial < 1) return null;
  const whole = Math.floor(serial);
  const d = new Date(Date.UTC(1899, 11, 30) + whole * 86400000);
  const secs = Math.round((serial - whole) * 86400);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: Math.floor(secs / 3600) % 24, mm: Math.floor((secs % 3600) / 60), ss: secs % 60 };
}
// 回傳 'YYYY-MM-DD' 或 null。支援：2026/08/24、2026-8-24、8/24/26（月/日/年）、民國 115/09/24、20260824、Excel 序號
export function parseDate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') { const p = serialToParts(v); return p && p.y > 1990 ? `${p.y}-${pad(p.m)}-${pad(p.d)}` : null; }
  const s = String(v).replace(/[\s　]+/g, ' ').trim().split(' ')[0];
  let m = /^(\d{4})[/.\-年](\d{1,2})[/.\-月](\d{1,2})日?$/.exec(s);
  let y; let mo; let d;
  if (m) { [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]; }
  else if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) { [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]; }
  else if ((m = /^(\d{1,3})[/.\-](\d{1,2})[/.\-](\d{1,2})$/.exec(s)) && Number(m[1]) >= 100 && Number(m[1]) <= 200) { [y, mo, d] = [Number(m[1]) + 1911, Number(m[2]), Number(m[3])]; }
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s))) {
    // 月/日/年（Excel 美式短日期）；第一段大於 12 才當成日/月/年
    let a = Number(m[1]); let b = Number(m[2]); y = Number(m[3]);
    if (y < 100) y += 2000;
    if (a > 12 && b <= 12) [a, b] = [b, a];
    [mo, d] = [a, b];
  } else return null;
  if (!(y >= 1990 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
  const check = new Date(Date.UTC(y, mo - 1, d));
  return check.getUTCMonth() === mo - 1 ? `${y}-${pad(mo)}-${pad(d)}` : null;
}
// 回傳 'HH:MM:SS' 或 null。支援：16:27:53、9:15、下午 4:27、Excel 的時間小數
export function parseTime(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') {
    const frac = v - Math.floor(v);
    const total = Math.round(frac * 86400);
    return `${pad(Math.floor(total / 3600) % 24)}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  }
  const s = String(v).replace(/[\s　]+/g, ' ').trim();
  const m = /(上午|下午|AM|PM|am|pm)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM|am|pm)?/.exec(s);
  if (!m) return null;
  let h = Number(m[2]);
  const ap = (m[1] || m[5] || '').toLowerCase();
  if ((ap === '下午' || ap === 'pm') && h < 12) h += 12;
  if ((ap === '上午' || ap === 'am') && h === 12) h = 0;
  const mi = Number(m[3]); const se = Number(m[4] ?? 0);
  return h < 24 && mi < 60 && se < 60 ? `${pad(h)}:${pad(mi)}:${pad(se)}` : null;
}
function parseDateTime(v) {
  if (typeof v === 'number') { const p = serialToParts(v); return p && p.y > 1990 ? `${p.y}-${pad(p.m)}-${pad(p.d)} ${pad(p.hh)}:${pad(p.mm)}:${pad(p.ss)}` : null; }
  const s = String(v ?? '').replace(/[\s　]+/g, ' ').trim();
  const [d, ...rest] = s.split(/[ T]/);
  const date = parseDate(d); const time = parseTime(rest.join(' '));
  return date && time ? `${date} ${time}` : null;
}

// ---- 讀檔 ---------------------------------------------------------------------------

// 回傳 { headers（原樣）, headerRow, rows（資料列，陣列的陣列）, sheetName }
export function readSheet(buffer) {
  let wb;
  try { wb = XLSX.read(buffer, { type: 'buffer', cellDates: false }); } catch { throw new DoorImportError(400, '無法讀取這個檔案，請確認是 Excel（.xlsx、.xls）或 CSV 檔'); }
  let best = null;
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' });
    for (let i = 0; i < Math.min(rows.length, 30); i += 1) {
      const mapping = detectMapping(rows[i].map((c) => String(c)));
      const score = Object.keys(mapping).length;
      const hasTime = mapping.datetime || (mapping.date && mapping.time);
      if (hasTime && (mapping.employeeNo || mapping.name) && (!best || score > best.score)) best = { score, name, rows, headerRow: i };
    }
  }
  if (!best) throw new DoorImportError(400, '找不到表頭：檔案需要有「員編或姓名」與「日期、時間」（或「日期時間」）欄位，請確認第一個工作表的欄位名稱');
  return { sheetName: best.name, headerRow: best.headerRow, headers: best.rows[best.headerRow].map((c) => String(c ?? '')), rows: best.rows.slice(best.headerRow + 1) };
}

// 依對應把資料列轉成刷卡紀錄；解析不了的列回報
export function parseRows(sheet, mapping) {
  const norm = sheet.headers.map(normalizeHeader);
  const col = (field) => (mapping[field] ? norm.indexOf(normalizeHeader(mapping[field])) : -1);
  const idx = Object.fromEntries(FIELDS.map((f) => [f, col(f)]));
  if (idx.datetime < 0 && (idx.date < 0 || idx.time < 0)) throw new DoorImportError(400, '請指定「日期」與「時間」欄位（或單一的「日期時間」欄位）');
  if (idx.employeeNo < 0 && idx.name < 0 && idx.card < 0) throw new DoorImportError(400, '請指定「員編」、「姓名」或「卡號」欄位，才能對應到員工');
  const punches = [];
  const invalid = [];
  let blank = 0;
  sheet.rows.forEach((row, i) => {
    const rowNo = sheet.headerRow + 2 + i;
    if (row.every((c) => String(c ?? '').trim() === '')) { blank += 1; return; }
    const cell = (f) => (idx[f] >= 0 ? row[idx[f]] : '');
    const punchedAt = idx.datetime >= 0 ? parseDateTime(cell('datetime')) : (() => { const d = parseDate(cell('date')); const t = parseTime(cell('time')); return d && t ? `${d} ${t}` : null; })();
    // 沒有員編欄時用卡號當作門禁的人員識別（對應到員工靠姓名或人資指定一次）
    const externalId = String(cell(idx.employeeNo >= 0 ? 'employeeNo' : 'card') ?? '').replace(/[\s\u3000]+/g, '');
    const name = String(cell('name') ?? '').replace(/[\s　]+/g, '');
    if (!punchedAt) { invalid.push({ row: rowNo, reason: '日期或時間無法辨識' }); return; }
    if (!externalId && !name) { invalid.push({ row: rowNo, reason: '沒有員編也沒有姓名' }); return; }
    punches.push({ row: rowNo, externalId, name, punchedAt, door: String(cell('door') ?? '').trim(), status: String(cell('status') ?? '').trim() });
  });
  return { punches, invalid, blank };
}

// ---- 員工對應 ------------------------------------------------------------------------

export const normId = (v) => String(v ?? '').replace(/[\s　]+/g, '').replace(/^0+(?=\d)/, '').toLowerCase();
export const normName = (v) => String(v ?? '').replace(/[\s　]+/g, '');
// 姓名相同；門禁軟體常把罕見字變成「?」，所以「?」與長度相同的任何字都算相符
export function namesMatch(a, b) {
  const x = normName(a); const y = normName(b);
  if (!x || !y || x === y) return true;
  if (x.length !== y.length) return false;
  return [...x].every((c, i) => c === y[i] || c === '?' || y[i] === '?' || c === '�' || y[i] === '�');
}

// ---- 每天的上下班 --------------------------------------------------------------------

const secOf = (t) => { const [h, m, s] = String(t).slice(11, 19).split(':').map(Number); return h * 3600 + m * 60 + (s || 0); };
const workDateOf = (punchedAt, dayStartHour) => {
  if (!dayStartHour) return punchedAt.slice(0, 10);
  const d = new Date(`${punchedAt.replace(' ', 'T')}Z`);
  d.setUTCHours(d.getUTCHours() - dayStartHour);
  return d.toISOString().slice(0, 10);
};

// punchTimes：同一天的刷卡時間字串（'YYYY-MM-DD HH:MM:SS'）。回傳 { clockIn, clockOut, status, punches }
export function aggregateDay(punchTimes, rules = DEFAULT_RULES) {
  const sorted = [...new Set(punchTimes)].sort();
  const kept = [];
  let last = null;
  for (const t of sorted) {
    const sec = new Date(`${t.replace(' ', 'T')}Z`).getTime() / 1000;
    if (last === null || sec - last >= rules.dedupeSeconds) { kept.push(t); last = sec; }
  }
  const timeOf = (t) => t.slice(11, 19);
  const spread = kept.length >= 2 ? (new Date(`${kept[kept.length - 1].replace(' ', 'T')}Z`) - new Date(`${kept[0].replace(' ', 'T')}Z`)) / 60000 : 0;
  if (kept.length >= 2 && spread >= rules.singlePunchMinutes) return { clockIn: timeOf(kept[0]), clockOut: timeOf(kept[kept.length - 1]), status: 'normal', punches: kept.length };
  const only = timeOf(kept[0]);
  const isMorning = secOf(`0000-00-00 ${only}`) < rules.splitHour * 3600;
  return { clockIn: isMorning ? only : null, clockOut: isMorning ? null : only, status: 'missing', punches: kept.length };
}

// ---- 設定與對應表 ---------------------------------------------------------------------

export async function ensureDoorImportSchema(pool) {
  await pool.execute(`CREATE TABLE IF NOT EXISTS door_punches (id BIGINT AUTO_INCREMENT PRIMARY KEY, employeeId VARCHAR(50) NOT NULL, punchedAt DATETIME NOT NULL, door VARCHAR(100) NULL, importId INT NULL, UNIQUE KEY uniq_door_punch (employeeId, punchedAt), INDEX idx_door_import (importId))`);
  await pool.execute(`CREATE TABLE IF NOT EXISTS door_aliases (id INT AUTO_INCREMENT PRIMARY KEY, externalId VARCHAR(100) NOT NULL, externalName VARCHAR(100) NOT NULL DEFAULT '', employeeId VARCHAR(50) NOT NULL, createdBy VARCHAR(100) NULL, createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uniq_door_alias (externalId, externalName))`);
  await pool.execute(`CREATE TABLE IF NOT EXISTS door_import_settings (id TINYINT PRIMARY KEY, mapping TEXT NULL, rules TEXT NULL, updatedBy VARCHAR(100) NULL, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`);
  await pool.execute('INSERT IGNORE INTO door_import_settings (id) VALUES (1)');
  await pool.execute("ALTER TABLE employees MODIFY COLUMN attendanceSource ENUM('import', 'system', 'none', 'door') NOT NULL DEFAULT 'import'");
  await pool.execute("ALTER TABLE attendance_records MODIFY COLUMN source ENUM('import', 'system', 'door') NOT NULL DEFAULT 'import'");
}

const parseJson = (raw, fallback) => { try { return raw ? JSON.parse(raw) : fallback; } catch { return fallback; } };

export async function getDoorSettings(pool) {
  const [[row]] = await pool.execute('SELECT mapping, rules FROM door_import_settings WHERE id = 1');
  return { mapping: parseJson(row?.mapping, null), rules: { ...DEFAULT_RULES, ...parseJson(row?.rules, {}) } };
}

export function cleanRules(input = {}) {
  const num = (v, d, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : d; };
  const list = (v) => (Array.isArray(v) ? v.map(String) : null);
  return {
    dedupeSeconds: num(input.dedupeSeconds, DEFAULT_RULES.dedupeSeconds, 0, 3600),
    singlePunchMinutes: num(input.singlePunchMinutes, DEFAULT_RULES.singlePunchMinutes, 0, 240),
    splitHour: num(input.splitHour, DEFAULT_RULES.splitHour, 0, 24),
    dayStartHour: Math.trunc(num(input.dayStartHour, DEFAULT_RULES.dayStartHour, 0, 12)),
    statusInclude: list(input.statusInclude),
    doorsInclude: list(input.doorsInclude),
    matchByName: input.matchByName !== false,
  };
}

export async function listAliases(pool) {
  const [rows] = await pool.execute(
    `SELECT a.id, a.externalId, a.externalName, a.employeeId, e.name AS employeeName, a.createdBy, a.createdAt
     FROM door_aliases a LEFT JOIN employees e ON e.employeeId = a.employeeId ORDER BY a.externalId, a.externalName`);
  return rows;
}
export async function deleteAlias(pool, id) {
  const [r] = await pool.execute('DELETE FROM door_aliases WHERE id = ?', [id]);
  if (r.affectedRows === 0) throw new DoorImportError(404, '找不到這筆員工對應');
}

// ---- 匯入主流程 ----------------------------------------------------------------------

const lockedChecker = async (pool) => {
  const [rows] = await pool.execute("SELECT month, periodStart, periodEnd FROM payroll_snapshots WHERE status IN ('locked', 'pending_review')");
  return (date) => rows.some((r) => (r.periodStart && String(r.periodStart).slice(0, 10) <= date && String(r.periodEnd).slice(0, 10) >= date) || r.month === date.slice(0, 7));
};

// options：{ mapping, rules, aliases: [{externalId, externalName, employeeId}], switchSource, dryRun, fileName, actor }
export async function runDoorImport(pool, buffer, options = {}) {
  const dryRun = options.dryRun !== false;
  const saved = await getDoorSettings(pool);
  const sheet = readSheet(buffer);
  const detected = detectMapping(sheet.headers);
  const mapping = { ...detected, ...(saved.mapping ?? {}), ...(options.mapping ?? {}) };
  // 存過的對應要在這個檔案裡找得到才用，否則退回自動辨識
  const known = new Set(sheet.headers.map(normalizeHeader));
  for (const f of Object.keys(mapping)) if (!mapping[f] || !known.has(normalizeHeader(mapping[f]))) { if (detected[f]) mapping[f] = detected[f]; else delete mapping[f]; }
  const rules = cleanRules({ ...saved.rules, ...(options.rules ?? {}) });
  const { punches: all, invalid, blank } = parseRows(sheet, mapping);

  // 狀態與門：統計 + 篩選
  const count = (list, key) => { const m = new Map(); for (const p of list) m.set(p[key], (m.get(p[key]) ?? 0) + 1); return m; };
  const statusCounts = count(all, 'status');
  const doorCounts = count(all, 'door');
  const statusIncluded = (s) => (rules.statusInclude ? rules.statusInclude.includes(s) : !FAILED_STATUS.test(s));
  const doorIncluded = (d) => (rules.doorsInclude ? rules.doorsInclude.includes(d) : true);
  const statuses = [...statusCounts].map(([value, n]) => ({ value, count: n, included: statusIncluded(value) }));
  const doors = [...doorCounts].map(([value, n]) => ({ value, count: n, included: doorIncluded(value) }));
  let filteredStatus = 0; let filteredDoor = 0;
  const punches = all.filter((p) => {
    if (!statusIncluded(p.status)) { filteredStatus += 1; return false; }
    if (!doorIncluded(p.door)) { filteredDoor += 1; return false; }
    return true;
  });

  // 員工對應
  const [employees] = await pool.execute('SELECT employeeId, name, active, attendanceSource, joinDate, terminationDate FROM employees');
  const [aliasRows] = await pool.execute('SELECT externalId, externalName, employeeId FROM door_aliases');
  const aliasMap = new Map(aliasRows.map((a) => [`${normId(a.externalId)}|${normName(a.externalName)}`, a.employeeId]));
  const newAliases = [];
  for (const a of options.aliases ?? []) {
    if (!a?.employeeId || !employees.some((e) => e.employeeId === a.employeeId)) throw new DoorImportError(400, `員工對應的員工編號不存在：${a?.employeeId ?? ''}`);
    aliasMap.set(`${normId(a.externalId)}|${normName(a.externalName)}`, a.employeeId);
    newAliases.push({ externalId: String(a.externalId ?? ''), externalName: normName(a.externalName), employeeId: a.employeeId });
  }
  const byEmployeeId = new Map(employees.map((e) => [e.employeeId, e]));
  const byNormId = new Map();
  for (const e of employees) { const k = normId(e.employeeId); byNormId.set(k, [...(byNormId.get(k) ?? []), e]); }
  const byName = new Map();
  for (const e of employees.filter((x) => x.active)) { const k = normName(e.name); byName.set(k, [...(byName.get(k) ?? []), e]); }

  const groups = new Map();
  for (const p of punches) { const k = `${normId(p.externalId)}|${normName(p.name)}`; (groups.get(k) ?? groups.set(k, { externalId: p.externalId, name: p.name, punches: [] }).get(k)).punches.push(p); }
  const matched = new Map();   // employeeId -> { employee, punches: [], via }
  const unmatched = [];
  const autoAliases = [];
  const suggest = (g) => [...(byName.get(normName(g.name)) ?? [])].slice(0, 3).map((e) => ({ employeeId: e.employeeId, name: e.name }));
  for (const [key, g] of groups) {
    let employee = null; let via = null; let reason = 'notFound';
    const aliasId = aliasMap.get(key) ?? aliasMap.get(`${normId(g.externalId)}|`);
    if (aliasId && byEmployeeId.has(aliasId)) { employee = byEmployeeId.get(aliasId); via = 'alias'; }
    else if (g.externalId && byNormId.has(normId(g.externalId))) {
      const cands = byNormId.get(normId(g.externalId));
      const ok = cands.filter((e) => namesMatch(e.name, g.name));
      if (ok.length === 1) { employee = ok[0]; via = 'id'; } else reason = 'nameMismatch';
    }
    if (!employee && reason === 'notFound' && rules.matchByName && g.name) {
      const cands = byName.get(normName(g.name)) ?? [];
      if (cands.length === 1) { employee = cands[0]; via = 'name'; autoAliases.push({ externalId: g.externalId, externalName: normName(g.name), employeeId: employee.employeeId }); }
      else if (cands.length > 1) reason = 'ambiguousName';
    }
    if (!employee) { unmatched.push({ externalId: g.externalId, name: g.name, count: g.punches.length, reason, suggestions: suggest(g) }); continue; }
    const cur = matched.get(employee.employeeId) ?? { employee, punches: [], via: new Set() };
    cur.punches.push(...g.punches); cur.via.add(via);
    matched.set(employee.employeeId, cur);
  }

  // 考勤來源：只收「門禁匯入」的員工；來源是外部匯入（預設）且沒有其他來源的考勤資料的，可由人資勾選一併改成門禁
  const ids = [...matched.keys()];
  const hasImportData = new Set();
  if (ids.length > 0) {
    const [rows] = await pool.query("SELECT DISTINCT employeeId FROM attendance_records WHERE source = 'import' AND employeeId IN (?)", [ids]);
    for (const r of rows) hasImportData.add(r.employeeId);
  }
  const eligible = []; const conflicts = []; const switchable = []; const skippedInactive = [];
  for (const [id, m] of matched) {
    const e = m.employee; const src = e.attendanceSource;
    if (src === 'door') eligible.push(m);
    else if (src === 'import' && !hasImportData.has(id)) { switchable.push({ employeeId: id, name: e.name }); if (options.switchSource) eligible.push({ ...m, switch: true }); else conflicts.push({ employeeId: id, name: e.name, source: src, reason: 'needSwitch' }); }
    else conflicts.push({ employeeId: id, name: e.name, source: src, reason: src === 'import' ? 'hasImportData' : src === 'system' ? 'system' : 'none' });
  }

  // 每天的上下班
  const isLocked = await lockedChecker(pool);
  const settings = await getAttendanceSettings(pool);
  const stats = { dateFrom: null, dateTo: null };
  const dayRows = [];     // 要寫入（或預覽）的每天
  let skippedEdited = 0; let skippedLocked = 0; let skippedOutside = 0; let newPunches = 0;
  // 同一個人同一秒的重複刷卡（讀卡機重複回報）
  const seenPunch = new Set();
  let mergedDuplicates = 0;
  for (const p of punches) { const k = `${normId(p.externalId)}|${normName(p.name)}|${p.punchedAt}`; if (seenPunch.has(k)) mergedDuplicates += 1; else seenPunch.add(k); }
  for (const m of eligible) {
    const dates = [...new Set(m.punches.map((p) => workDateOf(p.punchedAt, rules.dayStartHour)))].sort();
    const from = dates[0]; const to = dates[dates.length - 1];
    const lo = workDateOf(`${from} 00:00:00`, 0); const hi = `${to} 23:59:59`;
    const [stored] = await pool.execute(
      "SELECT DATE_FORMAT(punchedAt, '%Y-%m-%d %H:%i:%s') AS punchedAt FROM door_punches WHERE employeeId = ? AND punchedAt BETWEEN DATE_SUB(?, INTERVAL 1 DAY) AND DATE_ADD(?, INTERVAL 1 DAY)", [m.employee.employeeId, `${lo} 00:00:00`, hi]);
    const storedSet = new Set(stored.map((r) => r.punchedAt));
    const unique = [...new Set(m.punches.map((p) => p.punchedAt))];
    newPunches += unique.filter((t) => !storedSet.has(t)).length;
    const byDay = new Map();
    for (const t of new Set([...stored.map((r) => r.punchedAt), ...unique])) { const d = workDateOf(t, rules.dayStartHour); (byDay.get(d) ?? byDay.set(d, []).get(d)).push(t); }
    const [edited] = await pool.execute('SELECT DATE_FORMAT(date, \'%Y-%m-%d\') AS date FROM attendance_records WHERE employeeId = ? AND manualEdited = TRUE AND date BETWEEN ? AND ?', [m.employee.employeeId, from, to]);
    const editedSet = new Set(edited.map((r) => r.date));
    const joinDate = m.employee.joinDate ? String(m.employee.joinDate).slice(0, 10) : null;
    const termDate = m.employee.terminationDate ? String(m.employee.terminationDate).slice(0, 10) : null;
    for (const d of dates) {
      if ((joinDate && d < joinDate) || (termDate && d > termDate)) { skippedOutside += 1; continue; }
      if (editedSet.has(d)) { skippedEdited += 1; continue; }
      if (isLocked(d)) { skippedLocked += 1; continue; }
      const agg = aggregateDay(byDay.get(d), rules);
      const sched = await getScheduleForDay(pool, m.employee.employeeId, d);
      let shiftStart = `${settings.defaultShiftStart}:00`; let shiftEnd = `${settings.defaultShiftEnd}:00`; let note = null;
      if (sched?.kind === 'shift') { shiftStart = `${sched.startTime}:00`; shiftEnd = `${sched.endTime}:00`; }
      else if (sched?.kind === 'off') { shiftStart = null; shiftEnd = null; note = `${OFF_LABELS[sched.offType]}出勤`; }
      dayRows.push({ employeeId: m.employee.employeeId, name: m.employee.name, date: d, shiftStart, shiftEnd, clockIn: agg.clockIn, clockOut: agg.clockOut, status: agg.status, punches: agg.punches, note });
      if (!stats.dateFrom || d < stats.dateFrom) stats.dateFrom = d;
      if (!stats.dateTo || d > stats.dateTo) stats.dateTo = d;
    }
  }

  const result = {
    dryRun, fileName: options.fileName ?? null, sheetName: sheet.sheetName, headers: sheet.headers, mapping, rules, statuses, doors,
    rows: { total: all.length + invalid.length, valid: all.length, invalid: invalid.slice(0, 20), invalidCount: invalid.length, blank, filteredStatus, filteredDoor, used: punches.length, mergedDuplicates },
    employees: { matched: matched.size, eligible: eligible.length, unmatched, conflicts, switchable, viaName: [...matched.values()].filter((m) => m.via.has('name')).length },
    days: { total: dayRows.length, normal: dayRows.filter((d) => d.status === 'normal').length, missing: dayRows.filter((d) => d.status === 'missing').length, skippedEdited, skippedLocked, skippedOutside, dateFrom: stats.dateFrom, dateTo: stats.dateTo },
    sample: dayRows.slice(0, 30), newPunches,
  };
  if (dryRun) return result;

  // ---- 寫入 ----
  const logId = await (async () => {
    const [r] = await pool.execute(
      'INSERT INTO import_logs (kind, fileName, actor, total, imported, skipped, summary) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['door', options.fileName ?? null, options.actor ?? null, all.length, dayRows.length, all.length - punches.length + invalid.length, JSON.stringify({ employees: result.employees.eligible, days: result.days, newPunches, rows: { filteredStatus, filteredDoor } })]);
    return r.insertId;
  })();
  for (const a of [...newAliases, ...autoAliases]) {
    await pool.execute('INSERT INTO door_aliases (externalId, externalName, employeeId, createdBy) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE employeeId = VALUES(employeeId)', [a.externalId, a.externalName, a.employeeId, options.actor ?? null]);
  }
  for (const m of eligible) {
    if (m.switch) await pool.execute("UPDATE employees SET attendanceSource = 'door', attendanceSourceSince = NULL WHERE employeeId = ?", [m.employee.employeeId]);
    const unique = new Map(m.punches.map((p) => [p.punchedAt, p.door]));
    const rows = [...unique].map(([at, door]) => [m.employee.employeeId, at, door || null, logId]);
    for (let i = 0; i < rows.length; i += 500) await pool.query('INSERT IGNORE INTO door_punches (employeeId, punchedAt, door, importId) VALUES ?', [rows.slice(i, i + 500)]);
  }
  for (const d of dayRows) {
    await pool.execute(
      `INSERT INTO attendance_records (employeeId, date, shiftStart, shiftEnd, clockIn, clockOut, status, note, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'door')
       ON DUPLICATE KEY UPDATE shiftStart = VALUES(shiftStart), shiftEnd = VALUES(shiftEnd), clockIn = VALUES(clockIn), clockOut = VALUES(clockOut), status = VALUES(status), note = VALUES(note), source = 'door'`,
      [d.employeeId, d.date, d.shiftStart, d.shiftEnd, d.clockIn, d.clockOut, d.status, d.note]);
  }
  await pool.execute('UPDATE door_import_settings SET mapping = ?, rules = ?, updatedBy = ? WHERE id = 1', [JSON.stringify(mapping), JSON.stringify(rules), options.actor ?? null]);
  return { ...result, logId };
}

// ---- 範本 ---------------------------------------------------------------------------

export function buildTemplate() {
  // 欄位仿照常見的門禁軟體匯出（實際檔案欄位名稱不同也可以，系統會自動辨識；必要的只有員編或姓名或卡號，以及日期與時間）
  const data = [
    ['序號', '門別', '狀態', '員編', '姓名', '部門編號', '部門', '卡號', '日期', '時間'],
    [1, '大門', '指紋辨識正確', 'A001', '範例員工一', 'D01', '範例部門', '0000000001', '2026/01/05', '08:52:10'],
    [2, '大門', '指紋辨識正確', 'A001', '範例員工一', 'D01', '範例部門', '0000000001', '2026/01/05', '18:03:41'],
    [3, '大門', '指紋辨識正確', 'A002', '範例員工二', 'D01', '範例部門', '0000000002', '2026/01/05', '09:12:30'],
    [4, '大門', '指紋辨識失敗', 'A002', '範例員工二', 'D01', '範例部門', '0000000002', '2026/01/05', '09:12:05'],
    [5, '大門', '指紋辨識正確', 'A002', '範例員工二', 'D01', '範例部門', '0000000002', '2026/01/05', '18:30:00'],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), '門禁刷卡紀錄範例');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// ---- API ----------------------------------------------------------------------------

export function registerDoorImportRoutes(api, { pool, requireRole, staffRoles, companyWide, upload }) {
  const guard = [requireRole(...staffRoles), companyWide(pool)];
  const fail = (res, error, fallback) => {
    if (error instanceof DoorImportError) return res.status(error.status).json({ error: error.message });
    console.error(fallback, error);
    return res.status(500).json({ error: fallback });
  };
  const json = (v, fallback) => { try { return v ? JSON.parse(v) : fallback; } catch { throw new DoorImportError(400, '匯入設定的格式不正確'); } };

  api.get('/attendance/door-import/template', requireRole(...staffRoles), (req, res) => {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="door-punch-import-template.xlsx"');
    res.send(buildTemplate());
  });
  api.get('/attendance/door-import/settings', ...guard, async (req, res) => { try { res.json(await getDoorSettings(pool)); } catch (e) { fail(res, e, '讀取門禁匯入設定失敗'); } });
  api.get('/attendance/door-import/aliases', ...guard, async (req, res) => { try { res.json(await listAliases(pool)); } catch (e) { fail(res, e, '讀取員工對應失敗'); } });
  api.delete('/attendance/door-import/aliases/:id', ...guard, async (req, res) => { try { await deleteAlias(pool, req.params.id); res.json({ message: '已刪除員工對應' }); } catch (e) { fail(res, e, '刪除員工對應失敗'); } });
  api.post('/attendance/door-import', ...guard, (req, res, next) => {
    upload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next()));
  }, async (req, res) => {
    try {
      if (!req.file) throw new DoorImportError(400, '請選擇要匯入的門禁刷卡檔案');
      const dryRun = !(req.body.dryRun === '0' || req.body.dryRun === 'false');
      const result = await runDoorImport(pool, req.file.buffer, {
        dryRun, fileName: Buffer.from(req.file.originalname, 'latin1').toString('utf8'), actor: req.user.username,
        mapping: json(req.body.mapping, undefined), rules: json(req.body.rules, undefined), aliases: json(req.body.aliases, []), switchSource: req.body.switchSource === '1' || req.body.switchSource === 'true',
      });
      res.json(result);
    } catch (e) { fail(res, e, '門禁考勤匯入失敗'); }
  });
}
