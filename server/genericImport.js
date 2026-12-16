// 通用匯入（不限外部系統）：請假、加班、已用／結餘、教育訓練（既有的上課紀錄）。紙本或其他系統的資料整理成 Excel 後匯入，
// 流程與門禁考勤匯入相同：欄位自動辨識（可修改並記住）→ 員工對應（共用別名）→ 預覽 → 確認才寫入，每批都能整批還原。
// 寫入的是系統正式的請假、加班紀錄（核准後比照系統內申請：扣抵餘額、納入薪資），所以薪資與報表的算法與其他來源完全相同。
// 外勤筋斗雲的請假／加班匯入（externalImport.js）完全不動；這裡只借用它匯出的「是否已核准」與「已改用系統的員工只匯入啟用日之前」規則。

import * as XLSX from 'xlsx';
import { parseDate, parseTime, normalizeHeader } from './doorImport.js';
import { importAllowed, isApprovedStatus } from './externalImport.js';
import { approvedAnnualSum } from './leaveReconcile.js';
import { logLeaveAdjustment } from './leaveAudit.js';
import { addMonths } from './seniorityBenefits.js';
import { ImportError, normId, normName, loadMatchContext, matchGroup, saveAliases, createBatch, addBatchItems } from './importCommon.js';

const round3 = (n) => Math.round(Number(n) * 1000) / 1000;
const ID_ALIASES = ['員編', '員工編號', '工號', '人員編號', '員工代號', '員工號', '編號', '員工帳號', '人員帳號', 'empno', 'employeeid', 'employeeno', 'staffid', 'id'];
const NAME_ALIASES = ['姓名', '員工姓名', '人員姓名', '名字', 'name', 'employeename'];
const REASON = ['事由', '原因', '請假原因', '加班原因', '備註', 'reason'];
const STATUS = ['狀態', '單據狀態', '審核狀態', '簽核狀態', 'status'];
const HOURS = ['時數', '請假時數', '加班時數', '小時', 'hours'];

export const KINDS = {
  leave: {
    label: '請假',
    fields: {
      employeeNo: ID_ALIASES, name: NAME_ALIASES,
      leaveType: ['假別', '請假類別', '假別名稱', '請假類型', '請假假別', 'leavetype', 'type'],
      startDate: ['開始日期', '請假開始日期', '起日', '起始日期', '請假日期', '日期', 'startdate', 'from'],
      endDate: ['結束日期', '請假結束日期', '迄日', '訖日', 'enddate', 'to'],
      startTime: ['開始時間', '起始時間', '請假開始時間', '開始時刻', 'starttime'],
      endTime: ['結束時間', '請假結束時間', '結束時刻', 'endtime'],
      days: ['天數', '請假天數', 'days'], hours: HOURS, reason: REASON, status: STATUS,
    },
    order: ['employeeNo', 'name', 'leaveType', 'startDate', 'endDate', 'startTime', 'endTime', 'days', 'hours', 'reason', 'status'],
    valid: (m) => (m.employeeNo || m.name) && m.leaveType && (m.startDate || m.startTime),
  },
  overtime: {
    label: '加班',
    fields: {
      employeeNo: ID_ALIASES, name: NAME_ALIASES,
      date: ['日期', '加班日期', '加班日', 'date'],
      startTime: ['開始時間', '加班開始時間', '起始時間', 'starttime'],
      endTime: ['結束時間', '加班結束時間', 'endtime'],
      hours: HOURS,
      compensation: ['補償方式', '補償', '領取方式', '補休或加班費', 'compensation'],
      dayType: ['日別', '日別類型', '加班類型', '類型', 'daytype'],
      reason: REASON, status: STATUS,
    },
    order: ['employeeNo', 'name', 'date', 'startTime', 'endTime', 'hours', 'compensation', 'dayType', 'reason', 'status'],
    valid: (m) => (m.employeeNo || m.name) && m.date && m.startTime && m.endTime,
  },
  balance: {
    label: '已用／結餘',
    fields: {
      employeeNo: ID_ALIASES, name: NAME_ALIASES,
      leaveType: ['假別', '假別名稱', '請假類別', 'leavetype', 'type'],
      usedDays: ['已用天數', '已休天數', '已休', '已用', '導入前已休天數', 'useddays'],
      usedHours: ['已用時數', '已休時數', 'usedhours'],
      grantHours: ['補休結餘', '補休結餘時數', '結餘時數', '餘額時數', '核給時數', 'grant', 'granthours'],
      deadline: ['應休畢期限', '補休期限', '期限', '到期日', 'deadline'],
      year: ['年度', '年份', 'year'],
    },
    order: ['employeeNo', 'name', 'leaveType', 'usedDays', 'usedHours', 'grantHours', 'deadline', 'year'],
    valid: (m) => (m.employeeNo || m.name) && m.leaveType && (m.usedDays || m.usedHours || m.grantHours),
  },
};

KINDS.training = {
  label: '教育訓練',
  fields: {
    employeeNo: ID_ALIASES, name: NAME_ALIASES,
    course: ['課程', '課程名稱', '訓練名稱', '訓練課程', '教育訓練', '訓練項目', 'course', 'coursename'],
    date: ['上課日期', '訓練日期', '完成日期', '受訓日期', '日期', 'date'],
    hours: ['時數', '訓練時數', '上課時數', '受訓時數', '小時', 'hours'],
    result: ['結果', '是否通過', '通過', '成績結果', 'result'],
    score: ['成績', '分數', 'score'],
    certificateNo: ['證書編號', '證號', '證書號碼', '證照編號', '字號', 'certificate', 'certificateno'],
    provider: ['講師或機構', '講師', '訓練機構', '主辦單位', '機構', 'provider'],
    expiryDate: ['到期日', '有效期限', '有效日期', '證書到期日', '效期', 'expiry', 'expirydate'],
    notes: ['備註', '說明', 'notes', 'note'],
  },
  order: ['employeeNo', 'name', 'course', 'date', 'hours', 'result', 'score', 'certificateNo', 'provider', 'expiryDate', 'notes'],
  valid: (m) => (m.employeeNo || m.name) && m.course && m.date,
};

// 結果欄：通過／合格／pass → pass；出席／參加／完成 → attended；未通過／不合格／fail → fail；沒填視為通過
export function parseTrainingResult(text) {
  const s = String(text ?? '').trim().toLowerCase();
  if (!s) return 'pass';
  if (/^(未通過|不通過|不合格|未合格|沒過|fail|failed|n|no|否|x)$/.test(s) || /未通過|不合格|不通過/.test(s)) return 'fail';
  if (/出席|參加|到課|完成|attend|done/.test(s)) return 'attended';
  return 'pass';
}

KINDS.bonus = {
  label: '績效獎金',
  fields: {
    employeeNo: ID_ALIASES, name: [...NAME_ALIASES, '工程人員', '工程師', '人員', '同仁'],
    ratio: ['獎金分配比例', '獎金分配比例%', '分配比例', '比例', '績效評比', '績效比例', '綜合績效分數', '綜合分數', '績效分數', '分數', '權重', 'ratio', 'score'],
    extra: ['額外獎勵', '額外獎金', '加碼獎金', '加碼', 'extra'],
  },
  order: ['employeeNo', 'name', 'ratio', 'extra'],
  valid: (m) => (m.employeeNo || m.name) && m.ratio,
};

export function kindOf(kind) {
  const k = KINDS[kind];
  if (!k) throw new ImportError(404, '不支援的匯入類型');
  return k;
}

export function detectMappingFor(kind, headers) {
  const norm = headers.map(normalizeHeader);
  const mapping = {}; const used = new Set();
  for (const f of kindOf(kind).order) {
    const hit = kindOf(kind).fields[f].find((a) => norm.includes(a) && !used.has(a));
    if (hit) { mapping[f] = hit; used.add(hit); }
  }
  return mapping;
}

export function readSheetFor(kind, buffer) {
  let wb;
  try { wb = XLSX.read(buffer, { type: 'buffer', cellDates: false }); } catch { throw new ImportError(400, '無法讀取這個檔案，請確認是 Excel（.xlsx、.xls）或 CSV 檔'); }
  let best = null;
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' });
    for (let i = 0; i < Math.min(rows.length, 30); i += 1) {
      const mapping = detectMappingFor(kind, rows[i].map((c) => String(c)));
      const score = Object.keys(mapping).length;
      if (kindOf(kind).valid(mapping) && (!best || score > best.score)) best = { score, name, rows, headerRow: i };
    }
  }
  if (!best) throw new ImportError(400, '找不到表頭：請確認第一個工作表有員編或姓名，以及這類資料需要的欄位（可下載範本對照）');
  return { sheetName: best.name, headerRow: best.headerRow, headers: best.rows[best.headerRow].map((c) => String(c ?? '')), rows: best.rows.slice(best.headerRow + 1) };
}

const num = (v) => { if (v === '' || v === null || v === undefined) return null; const n = Number(String(v).replace(/[,\s]/g, '').replace(/[天時小hH]+$/, '')); return Number.isFinite(n) ? n : null; };
const TIME_ONLY = (v) => parseTime(v);

// 依對應把資料列轉成紀錄；解析不了的列回報
export function parseRowsFor(kind, sheet, mapping) {
  const norm = sheet.headers.map(normalizeHeader);
  const idx = Object.fromEntries(kindOf(kind).order.map((f) => [f, mapping[f] ? norm.indexOf(normalizeHeader(mapping[f])) : -1]));
  if (!kindOf(kind).valid(Object.fromEntries(Object.entries(idx).map(([k, v]) => [k, v >= 0])))) throw new ImportError(400, '請指定員編或姓名，以及這類資料需要的欄位（可下載範本對照）');
  const records = []; const invalid = []; let blank = 0;
  sheet.rows.forEach((row, i) => {
    const rowNo = sheet.headerRow + 2 + i;
    if (row.every((c) => String(c ?? '').trim() === '')) { blank += 1; return; }
    const cell = (f) => (idx[f] >= 0 ? row[idx[f]] : '');
    const text = (f) => String(cell(f) ?? '').trim();
    const externalId = String(cell('employeeNo') ?? '').replace(/[\s　]+/g, '');
    const name = String(cell('name') ?? '').replace(/[\s　]+/g, '');
    if (!externalId && !name) { invalid.push({ row: rowNo, reason: '沒有員編也沒有姓名' }); return; }
    const base = { row: rowNo, externalId, name, status: text('status'), reason: text('reason') };
    if (kind === 'leave') {
      const startDate = parseDate(cell('startDate')) ?? parseDate(cell('startTime'));
      const endDate = parseDate(cell('endDate')) ?? parseDate(cell('endTime')) ?? startDate;
      if (!startDate) { invalid.push({ row: rowNo, reason: '開始日期無法辨識' }); return; }
      if (endDate < startDate) { invalid.push({ row: rowNo, reason: '結束日期早於開始日期' }); return; }
      if (!text('leaveType')) { invalid.push({ row: rowNo, reason: '沒有假別' }); return; }
      records.push({ ...base, leaveType: text('leaveType'), startDate, endDate, startTime: TIME_ONLY(cell('startTime')), endTime: TIME_ONLY(cell('endTime')), days: num(cell('days')), hours: num(cell('hours')) });
    } else if (kind === 'overtime') {
      const date = parseDate(cell('date'));
      const startTime = TIME_ONLY(cell('startTime')); const endTime = TIME_ONLY(cell('endTime'));
      if (!date) { invalid.push({ row: rowNo, reason: '日期無法辨識' }); return; }
      if (!startTime || !endTime) { invalid.push({ row: rowNo, reason: '開始或結束時間無法辨識' }); return; }
      const [sh, sm] = startTime.split(':').map(Number); const [eh, em] = endTime.split(':').map(Number);
      let minutes = eh * 60 + em - (sh * 60 + sm);
      if (minutes <= 0) minutes += 24 * 60;   // 跨午夜
      const given = num(cell('hours'));
      records.push({ ...base, date, startTime, endTime, hours: Math.round((given ?? minutes / 60) * 10) / 10, comp: /補休|comp/i.test(text('compensation')), onHoliday: /假日|休息|例假|國定|holiday|rest/i.test(text('dayType')) });
    } else if (kind === 'bonus') {
      const ratio = num(cell('ratio'));
      if (ratio === null || ratio < 0) { invalid.push({ row: rowNo, reason: '績效評比（比例或分數）必須是 0 以上的數字' }); return; }
      const extra = idx.extra >= 0 && text('extra') ? num(cell('extra')) : null;
      if (extra !== null && (extra < 0 || !Number.isInteger(extra))) { invalid.push({ row: rowNo, reason: '額外獎勵必須是 0 以上的整數' }); return; }
      records.push({ ...base, ratio, extra });
    } else if (kind === 'training') {
      const date = parseDate(cell('date'));
      if (!date) { invalid.push({ row: rowNo, reason: '上課日期無法辨識' }); return; }
      if (!text('course')) { invalid.push({ row: rowNo, reason: '沒有課程名稱' }); return; }
      const hours = text('hours') ? num(cell('hours')) : null;
      if (text('hours') && (hours === null || hours < 0 || hours > 999)) { invalid.push({ row: rowNo, reason: '時數必須是 0～999 的數字' }); return; }
      const expiryDate = text('expiryDate') ? parseDate(cell('expiryDate')) : null;
      if (text('expiryDate') && !expiryDate) { invalid.push({ row: rowNo, reason: '到期日無法辨識' }); return; }
      records.push({ ...base, course: text('course'), date, hours, result: parseTrainingResult(text('result')), score: text('score').slice(0, 20), certificateNo: text('certificateNo').slice(0, 60), provider: text('provider').slice(0, 100), expiryDate, notes: (text('notes') || '').slice(0, 500) });
    } else {
      const grantHours = num(cell('grantHours'));
      const usedDays = num(cell('usedDays')); const usedHours = num(cell('usedHours'));
      if (!text('leaveType')) { invalid.push({ row: rowNo, reason: '沒有假別' }); return; }
      if (usedDays === null && usedHours === null && grantHours === null) { invalid.push({ row: rowNo, reason: '沒有已用或結餘數字' }); return; }
      const deadline = text('deadline') ? parseDate(cell('deadline')) : null;
      if (text('deadline') && !deadline) { invalid.push({ row: rowNo, reason: '應休畢期限無法辨識' }); return; }
      const year = text('year') ? Number(text('year').replace(/[^\d]/g, '')) : null;
      records.push({ ...base, leaveType: text('leaveType'), usedDays, usedHours, grantHours, deadline, year });
    }
  });
  return { records, invalid, blank };
}

// ---- 匯入主流程 ----------------------------------------------------------------------

const taipeiYear = () => Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 4));

// deps：{ applyLeave, applyOvertime, calculateCompHours, getActivePeriod(employeeId, joinDate) }（由 index.js 提供，與系統內申請共用同一套核准邏輯）
// options：{ mapping, aliases, balanceMode, dryRun, fileName, actor }
export async function runGenericImport(pool, kind, buffer, options = {}, deps = {}) {
  const dryRun = options.dryRun !== false;
  const spec = kindOf(kind);
  const sheet = readSheetFor(kind, buffer);
  const detected = detectMappingFor(kind, sheet.headers);
  const mapping = { ...detected, ...(options.mapping ?? {}) };
  const known = new Set(sheet.headers.map(normalizeHeader));
  for (const f of Object.keys(mapping)) if (!mapping[f] || !known.has(normalizeHeader(mapping[f]))) { if (detected[f]) mapping[f] = detected[f]; else delete mapping[f]; }
  const { records, invalid, blank } = parseRowsFor(kind, sheet, mapping);
  const balanceMode = options.balanceMode === 'none' ? 'none' : 'apply';

  // 員工對應
  const ctx = await loadMatchContext(pool, options.aliases);
  const groups = new Map();
  for (const r of records) { const k = `${normId(r.externalId)}|${normName(r.name)}`; (groups.get(k) ?? groups.set(k, { externalId: r.externalId, name: r.name, records: [] }).get(k)).records.push(r); }
  const matched = new Map(); const unmatched = [];
  for (const g of groups.values()) {
    const m = matchGroup(ctx, g, { matchByName: true });
    if (!m.employee) { unmatched.push({ externalId: g.externalId, name: g.name, count: g.records.length, reason: m.reason, suggestions: m.suggestions }); continue; }
    for (const r of g.records) matched.set(r, m.employee);
  }

  const [types] = await pool.execute('SELECT id, name, code, annualLimitDays FROM leave_types');
  const [courseRows] = kind === 'training' ? await pool.execute('SELECT id, name, defaultHours, validMonths FROM training_courses') : [[]];
  const courseByName = new Map(courseRows.map((c) => [c.name.trim(), { ...c, defaultHours: Number(c.defaultHours) }]));
  const coursesToCreate = new Set();
  let bonusSheet = null;
  if (kind === 'bonus') {
    const [[sheetRow]] = await pool.execute('SELECT id, year, quarter, status FROM bonus_sheets WHERE id = ?', [Number(options.sheetId) || 0]);
    if (!sheetRow) throw new ImportError(400, '請先選擇要匯入的獎金表');
    if (sheetRow.status === 'pending_review') throw new ImportError(409, '這張獎金表已送審，要匯入請先取消送審');
    if (sheetRow.status !== 'draft') throw new ImportError(409, '這張獎金表已核定，要匯入請先取消核定');
    bonusSheet = sheetRow;
  }
  const typeByName = new Map(types.flatMap((t) => [[t.name, t], [t.code, t]]));
  const result = {
    kind, dryRun, fileName: options.fileName ?? null, sheetName: sheet.sheetName, headers: sheet.headers, mapping, balanceMode,
    rows: { total: records.length + invalid.length, valid: records.length, invalid: invalid.slice(0, 20), invalidCount: invalid.length, blank },
    employees: { matched: new Set(matched.values()).size, unmatched },
    unmatchedTypes: new Set(), coursesToCreate: [], skippedSystem: new Set(), skippedStatus: {}, existing: 0, failed: [], imported: 0, items: [],
  };
  const batchItems = [];
  const logId = dryRun ? null : await createBatch(pool, { kind, fileName: options.fileName, actor: options.actor, total: records.length + invalid.length, imported: 0, skipped: 0, summary: null });
  const seen = new Set();
  const fail = (r, reason) => result.failed.push({ row: r.row, name: r.name || r.externalId, reason });
  const addItem = (item) => { if (result.items.length < 50) result.items.push(item); };
  const approver = `匯入（${options.actor ?? ''}）`;
  const actorUser = { username: options.actor, role: options.role };

  for (const r of records) {
    const employee = matched.get(r);
    if (!employee) continue;
    const label = { row: r.row, employeeId: employee.employeeId, name: employee.name };
    if (kind === 'leave') {
      if (!importAllowed(employee, r.startDate)) { result.skippedSystem.add(employee.employeeId); continue; }
      if (!isApprovedStatus(r.status)) { result.skippedStatus[r.status] = (result.skippedStatus[r.status] ?? 0) + 1; continue; }
      const type = typeByName.get(r.leaveType);
      if (!type) { result.unmatchedTypes.add(r.leaveType); continue; }
      const key = `${employee.employeeId}|${type.id}|${r.startDate}|${r.endDate}|${r.startTime}|${r.endTime}`;
      const [dup] = await pool.execute('SELECT id FROM leave_applications WHERE employeeId = ? AND leaveTypeId = ? AND startDate = ? AND endDate = ? AND startTime <=> ? AND endTime <=> ? AND status <> ? LIMIT 1',
        [employee.employeeId, type.id, r.startDate, r.endDate, r.startTime, r.endTime, 'rejected']);
      if (dup[0] || seen.has(key)) { result.existing += 1; continue; }
      seen.add(key);
      const hoursTotal = r.hours;
      let amount = type.code === 'COMP' ? (hoursTotal ?? (r.days !== null ? r.days * 8 : null)) : (r.days ?? (hoursTotal !== null ? hoursTotal / 8 : null));
      if ((amount === null || amount === undefined) && r.startDate === r.endDate && !r.startTime && type.code !== 'COMP') amount = 1;   // 只有一天、沒填天數時當作整天
      if (!amount || amount <= 0) { fail(r, '找不到請假天數或時數（跨多天的請假要填天數）'); continue; }
      addItem({ ...label, leaveType: type.name, isHours: type.code === 'COMP', startDate: r.startDate, endDate: r.endDate, startTime: r.startTime?.slice(0, 5) ?? null, endTime: r.endTime?.slice(0, 5) ?? null, amount: round3(amount) });
      if (dryRun) { result.imported += 1; continue; }
      const [ins] = await pool.execute(
        `INSERT INTO leave_applications (employeeId, leaveTypeId, startDate, endDate, startTime, endTime, days, reason, status, source, importId) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'import', ?)`,
        [employee.employeeId, type.id, r.startDate, r.endDate, r.startTime, r.endTime, round3(amount), r.reason || '匯入', logId]);
      try {
        if (balanceMode === 'apply') await deps.applyLeave(ins.insertId, { status: 'approved', approver, reviewNote: '由匯入建立' });
        else await pool.execute("UPDATE leave_applications SET status = 'approved', approver = ?, reviewNote = ? WHERE id = ?", [approver, '由匯入建立', ins.insertId]);
        result.imported += 1;
        batchItems.push({ itemType: 'leave', itemKey: ins.insertId, employeeId: employee.employeeId, after: { date: r.startDate, balanceMode } });
      } catch (error) { await pool.execute('DELETE FROM leave_applications WHERE id = ?', [ins.insertId]); fail(r, error.message); }
    } else if (kind === 'overtime') {
      if (!importAllowed(employee, r.date)) { result.skippedSystem.add(employee.employeeId); continue; }
      if (!isApprovedStatus(r.status)) { result.skippedStatus[r.status] = (result.skippedStatus[r.status] ?? 0) + 1; continue; }
      if (!(r.hours > 0)) { fail(r, '找不到加班時數'); continue; }
      const key = `${employee.employeeId}|${r.date}|${r.startTime}|${r.endTime}`;
      const [dup] = await pool.execute('SELECT id FROM overtime_applications WHERE employeeId = ? AND date = ? AND startTime = ? AND endTime = ? AND status <> ? LIMIT 1', [employee.employeeId, r.date, r.startTime, r.endTime, 'rejected']);
      if (dup[0] || seen.has(key)) { result.existing += 1; continue; }
      seen.add(key);
      addItem({ ...label, date: r.date, startTime: r.startTime.slice(0, 5), endTime: r.endTime.slice(0, 5), hours: r.hours, compensation: r.comp ? 'comp' : 'pay', onHoliday: r.onHoliday });
      if (dryRun) { result.imported += 1; continue; }
      const compHours = r.comp ? r.hours : deps.calculateCompHours(r.hours);
      const [ins] = await pool.execute(
        `INSERT INTO overtime_applications (employeeId, date, startTime, endTime, hours, reason, onHoliday, compensationType, compHours, status, source, importId) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'import', ?)`,
        [employee.employeeId, r.date, r.startTime, r.endTime, r.hours, r.reason || '匯入', r.onHoliday, r.comp ? 'comp' : 'pay', compHours, logId]);
      try {
        if (balanceMode === 'apply' || !r.comp) await deps.applyOvertime(ins.insertId, { status: 'approved', approver, reviewNote: '由匯入建立' });
        else await pool.execute("UPDATE overtime_applications SET status = 'approved', approver = ?, reviewNote = ? WHERE id = ?", [approver, '由匯入建立', ins.insertId]);
        result.imported += 1;
        batchItems.push({ itemType: 'overtime', itemKey: ins.insertId, employeeId: employee.employeeId, after: { date: r.date } });
      } catch (error) { await pool.execute('DELETE FROM overtime_applications WHERE id = ?', [ins.insertId]); fail(r, error.message); }
    } else if (kind === 'bonus') {
      const key = employee.employeeId;
      if (seen.has(key)) { result.existing += 1; continue; }
      seen.add(key);
      addItem({ ...label, ratio: r.ratio, extra: r.extra ?? '—' });
      if (dryRun) { result.imported += 1; continue; }
      const [[old]] = await pool.execute('SELECT ratio, extraAmount FROM bonus_rows WHERE sheetId = ? AND employeeId = ?', [bonusSheet.id, employee.employeeId]);
      await pool.execute(`INSERT INTO bonus_rows (sheetId, employeeId, ratio, extraAmount) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE ratio = VALUES(ratio), extraAmount = IF(? IS NULL, extraAmount, VALUES(extraAmount))`, [bonusSheet.id, employee.employeeId, r.ratio, r.extra ?? 0, r.extra]);
      result.imported += 1;
      batchItems.push({ itemType: 'bonus_row', itemKey: `${bonusSheet.id}|${employee.employeeId}`, employeeId: employee.employeeId, before: old ? { ratio: old.ratio === null ? null : Number(old.ratio), extraAmount: Number(old.extraAmount) } : null, after: { ratio: r.ratio, extra: r.extra } });
    } else if (kind === 'training') {
      let course = courseByName.get(r.course);
      if (!course) {
        if (!options.createCourses) { result.unmatchedTypes.add(r.course); continue; }
        // 自動建立找不到的課程：選修、不設有效期限（之後到「教育訓練 → 課程」再改成必修與有效月數）
        if (dryRun) { coursesToCreate.add(r.course); course = { id: null, name: r.course, defaultHours: 0, validMonths: null }; }
        else {
          const [made] = await pool.execute(`INSERT INTO training_courses (name, category, defaultHours, mandatory, validMonths, remindDaysBefore, active) VALUES (?, 'other', 0, FALSE, NULL, 60, TRUE)`, [r.course.slice(0, 100)]);
          course = { id: made.insertId, name: r.course, defaultHours: 0, validMonths: null };
          courseByName.set(r.course, course);
          batchItems.push({ itemType: 'training_course', itemKey: made.insertId, employeeId: null, after: { name: r.course } });
          coursesToCreate.add(r.course);
        }
      }
      const key = `${employee.employeeId}|${course.name}|${r.date}`;
      if (seen.has(key)) { result.existing += 1; continue; }
      if (course.id !== null) {
        const [dup] = await pool.execute('SELECT id FROM training_records WHERE employeeId = ? AND courseId = ? AND completedDate = ? LIMIT 1', [employee.employeeId, course.id, r.date]);
        if (dup[0]) { result.existing += 1; seen.add(key); continue; }
      }
      seen.add(key);
      const hours = r.hours ?? course.defaultHours;
      const expiry = r.result === 'fail' ? null : (r.expiryDate ?? (course.validMonths ? addMonths(r.date, Number(course.validMonths)) : null));
      addItem({ ...label, course: course.name, date: r.date, hours, result: r.result, expiryDate: expiry });
      if (dryRun) { result.imported += 1; continue; }
      const [ins] = await pool.execute(
        `INSERT INTO training_records (courseId, employeeId, completedDate, hours, result, score, certificateNo, provider, expiryDate, notes, createdBy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [course.id, employee.employeeId, r.date, hours, r.result, r.score || null, r.certificateNo || null, r.provider || null, expiry, r.notes || null, options.actor ?? null]);
      result.imported += 1;
      batchItems.push({ itemType: 'training_record', itemKey: ins.insertId, employeeId: employee.employeeId, after: { completedDate: r.date, hours, result: r.result, expiryDate: expiry } });
    } else {
      const type = typeByName.get(r.leaveType);
      if (!type) { result.unmatchedTypes.add(r.leaveType); continue; }
      const used = r.usedDays ?? (r.usedHours !== null ? r.usedHours / 8 : null);
      // 補休結餘：開立一筆手動核給（要有應休畢期限）
      if (r.grantHours !== null) {
        if (type.code !== 'COMP') { fail(r, '「補休結餘」只能用在補休假別'); continue; }
        const hours = Math.round(r.grantHours * 10) / 10;
        if (!(hours > 0) || hours > 999) { fail(r, '補休結餘必須大於 0（最多 999 小時）'); continue; }
        if (!r.deadline) { fail(r, '補休結餘要填「應休畢期限」'); continue; }
        addItem({ ...label, leaveType: type.name, change: 'compGrant', value: `${hours} 小時（期限 ${r.deadline}）` });
        if (!dryRun) {
          const [ins] = await pool.execute('INSERT INTO comp_time_grants (employeeId, overtimeApplicationId, hours, deadline, note, createdBy) VALUES (?, NULL, ?, ?, ?, ?)', [employee.employeeId, hours, r.deadline, `匯入補休結餘${options.fileName ? `（${options.fileName}）` : ''}`.slice(0, 255), options.actor ?? null]);
          await logLeaveAdjustment(pool, actorUser, { employeeId: employee.employeeId, action: 'comp_grant', refId: ins.insertId, after: `${hours} 小時`, detail: `匯入補休結餘（期限 ${r.deadline}）` });
          batchItems.push({ itemType: 'comp_grant', itemKey: ins.insertId, employeeId: employee.employeeId, after: { hours } });
        }
        result.imported += 1;
      }
      if (used === null) continue;
      if (used < 0) { fail(r, '已用天數不可為負數'); continue; }
      if (type.code === 'COMP') { fail(r, '補休的已用時數由補休請假紀錄決定，請改填「補休結餘」'); continue; }
      const desired = round3(used);
      if (type.code === 'AL') {
        if (!employee.joinDate) { fail(r, '員工沒有到職日，無法計算特休週年'); continue; }
        if (dryRun) { addItem({ ...label, leaveType: type.name, change: 'annualUsed', value: `${desired} 天` }); result.imported += 1; continue; }
        const period = await deps.getActivePeriod(employee.employeeId, employee.joinDate);
        const recorded = await approvedAnnualSum(pool, employee.employeeId, String(period.periodStart).slice(0, 10), String(period.periodEnd).slice(0, 10));
        if (desired < recorded - 0.0005) { fail(r, `已用天數不能少於這一期已核准特休的合計（${recorded} 天）`); continue; }
        const base = Math.max(0, round3(desired - recorded));
        await pool.execute('UPDATE leave_periods SET usedDays = ?, usedBaseDays = ? WHERE id = ?', [desired, base, period.id]);
        await logLeaveAdjustment(pool, actorUser, { employeeId: employee.employeeId, action: 'annual_used', refId: period.id, before: period.usedDays, after: desired, detail: `匯入特休已用（${String(period.periodStart).slice(0, 10)} ~ ${String(period.periodEnd).slice(0, 10)}）` });
        addItem({ ...label, leaveType: type.name, change: 'annualUsed', value: `${desired} 天` });
        batchItems.push({ itemType: 'annual_used', itemKey: `period:${period.id}`, employeeId: employee.employeeId, before: { usedDays: Number(period.usedDays), usedBaseDays: Number(period.usedBaseDays) }, after: { usedDays: desired, usedBaseDays: base } });
        result.imported += 1;
      } else if (type.code === 'SL') {
        const year = taipeiYear();
        const [[sum]] = await pool.execute(`SELECT COALESCE(SUM(la.days), 0) AS days FROM leave_applications la JOIN leave_types lt ON lt.id = la.leaveTypeId WHERE la.employeeId = ? AND lt.code = 'SL' AND la.status = 'approved' AND YEAR(la.startDate) = ?`, [employee.employeeId, year]);
        if (desired < round3(sum.days) - 0.0005) { fail(r, `病假已用不能少於今年已核准病假的合計（${round3(sum.days)} 天）`); continue; }
        const base = round3(desired - round3(sum.days));
        addItem({ ...label, leaveType: type.name, change: 'sickUsed', value: `${desired} 天` });
        if (dryRun) { result.imported += 1; continue; }
        await pool.execute('INSERT IGNORE INTO leave_balances (employeeId) VALUES (?)', [employee.employeeId]);
        const [[old]] = await pool.execute('SELECT sickLeaveBase, sickLeaveBaseYear FROM leave_balances WHERE employeeId = ?', [employee.employeeId]);
        await pool.execute('UPDATE leave_balances SET sickLeaveBase = ?, sickLeaveBaseYear = ? WHERE employeeId = ?', [base, year, employee.employeeId]);
        await logLeaveAdjustment(pool, actorUser, { employeeId: employee.employeeId, action: 'sick_balance', after: desired, detail: '匯入病假已用天數' });
        batchItems.push({ itemType: 'sick_used', itemKey: `sick:${employee.employeeId}`, employeeId: employee.employeeId, before: { sickLeaveBase: old.sickLeaveBase === null ? null : Number(old.sickLeaveBase), sickLeaveBaseYear: old.sickLeaveBaseYear }, after: { sickLeaveBase: base, sickLeaveBaseYear: year } });
        result.imported += 1;
      } else {
        if (type.annualLimitDays === null) { fail(r, `${type.name}沒有設定每年上限，沒有已用天數可匯入`); continue; }
        const year = r.year && r.year >= 2000 && r.year <= 2100 ? r.year : taipeiYear();
        const [[sum]] = await pool.execute(`SELECT COALESCE(SUM(days), 0) AS days FROM leave_applications WHERE employeeId = ? AND leaveTypeId = ? AND status = 'approved' AND startDate BETWEEN ? AND ?`, [employee.employeeId, type.id, `${year}-01-01`, `${year}-12-31`]);
        if (desired < round3(sum.days) - 0.0005) { fail(r, `已用天數不能少於該年度已核准請假的合計（${round3(sum.days)} 天）`); continue; }
        const base = round3(desired - round3(sum.days));
        addItem({ ...label, leaveType: type.name, change: 'leaveUsed', value: `${year} 年 ${desired} 天` });
        if (dryRun) { result.imported += 1; continue; }
        const [[old]] = await pool.execute('SELECT baseDays FROM leave_used_base WHERE employeeId = ? AND leaveTypeId = ? AND year = ?', [employee.employeeId, type.id, year]);
        await pool.execute('INSERT INTO leave_used_base (employeeId, leaveTypeId, year, baseDays) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE baseDays = VALUES(baseDays)', [employee.employeeId, type.id, year, base]);
        await logLeaveAdjustment(pool, actorUser, { employeeId: employee.employeeId, action: 'leave_used', after: desired, detail: `匯入 ${type.name} ${year} 年已用` });
        batchItems.push({ itemType: 'leave_used', itemKey: `${employee.employeeId}|${type.id}|${year}`, employeeId: employee.employeeId, before: old ? { baseDays: Number(old.baseDays) } : null, after: { baseDays: base } });
        result.imported += 1;
      }
    }
  }

  const final = { ...result, unmatchedTypes: [...result.unmatchedTypes], coursesToCreate: [...coursesToCreate], skippedSystem: [...result.skippedSystem] };
  if (dryRun) return final;
  await saveAliases(pool, ctx, options.actor);
  await addBatchItems(pool, logId, batchItems);
  const summary = { existing: result.existing, failed: result.failed.length, unmatched: unmatched.length, unmatchedTypes: final.unmatchedTypes, balanceMode, kind };
  await pool.execute('UPDATE import_logs SET imported = ?, skipped = ?, summary = ?, revertable = ? WHERE id = ?', [result.imported, records.length + invalid.length - result.imported, JSON.stringify(summary), batchItems.length > 0, logId]);
  return { ...final, logId };
}

// ---- 範本（虛構資料） ----------------------------------------------------------------

export function buildGenericTemplate(kind) {
  kindOf(kind);
  const data = {
    leave: [
      ['員編', '姓名', '假別', '開始日期', '結束日期', '開始時間', '結束時間', '天數', '時數', '事由', '狀態'],
      ['A001', '範例員工一', '特休', '2026/01/05', '2026/01/06', '', '', 2, '', '家庭旅遊', '已核准'],
      ['A001', '範例員工一', '事假', '2026/01/12', '2026/01/12', '09:00', '13:00', 0.5, '', '私事', '已核准'],
      ['A002', '範例員工二', '病假', '2026/01/08', '2026/01/08', '', '', 1, '', '感冒就醫', '已核准'],
    ],
    overtime: [
      ['員編', '姓名', '日期', '開始時間', '結束時間', '時數', '補償方式', '日別', '事由', '狀態'],
      ['A001', '範例員工一', '2026/01/07', '18:30', '20:30', 2, '加班費', '平日', '專案趕工', '已核准'],
      ['A002', '範例員工二', '2026/01/10', '09:00', '13:00', 4, '補休', '休息日', '活動支援', '已核准'],
    ],
    bonus: [
      ['工程人員', '獎金分配比例(%)', '額外獎勵'],
      ['範例員工一', 28.5, ''],
      ['範例員工二', 24.1, 5000],
      ['範例員工三', 47.4, ''],
    ],
    training: [
      ['員編', '姓名', '課程', '上課日期', '時數', '結果', '成績', '證書編號', '講師或機構', '到期日', '備註'],
      ['A001', '範例員工一', '職業安全衛生教育訓練', '2025/03/10', 3, '通過', '', '', '外部訓練機構', '', ''],
      ['A002', '範例員工二', '職業安全衛生教育訓練', '2025/03/10', 3, '通過', '', '', '外部訓練機構', '', ''],
      ['A001', '範例員工一', '甲種職業安全衛生業務主管', '2024/11/20', 18, '通過', '92', 'C-2024-001', '勞動部認可機構', '2027/11/19', '證書另存檔案'],
    ],
    balance: [
      ['員編', '姓名', '假別', '已用天數', '已用時數', '補休結餘', '應休畢期限', '年度'],
      ['A001', '範例員工一', '特休', 3.5, '', '', '', ''],
      ['A001', '範例員工一', '病假', 2, '', '', '', ''],
      ['A002', '範例員工二', '補休', '', '', 8, '2026/06/30', ''],
    ],
  }[kind];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), `${kindOf(kind).label}匯入範例`);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
