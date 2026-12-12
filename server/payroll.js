// 人事成本：保險費率／級距表（CSV 匯入）與每月勞健退試算快照。
// 快照有三種狀態：draft（草稿，可重新產生）、pending_review（待覆核，凍結）與 locked（鎖定，凍結；只有 admin 能解除）。
// 試算使用「該月最後一天仍有效」的最新薪資紀錄；當月到職／離職的月薪、固定項目與勞健退依在職天數折算。

import * as XLSX from 'xlsx';
import { parseCsv } from './csv.js';
import { taipeiNow } from './punch.js';
import { RATE_KEYS, OPTIONAL_RATE_KEYS, BRACKET_TYPES, calculateItem, suggestBracket } from './insuranceCalc.js';
import { fixedTotals } from './compensation.js';
import { loadHourlyWorkMinutes, minutesToHours } from './workHours.js';
import { loadAutoLateness, loadLateOverrides, loadAdjustments, loadWorkHours } from './payrollAdjust.js';
import {
  getSettings, payPeriodFor, classifyOvertimeDay, classifyScheduledDay, classifyScheduledOrCalendar, roundHourlyWage, calculateOvertimePay, calculateLeaveDeduction,
  calculateAllowance, listAllowanceRules, ruleAppliesTo,
} from './payrollVariable.js';
import { getScheduleMap, OFF_LABELS } from './schedule.js';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidMonth(month) {
  return MONTH_RE.test(String(month || ''));
}

function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  const start = `${month}-01`;
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); // 當月最後一天
  return { start, end };
}

// ---- 費率／級距 CSV 匯入 ------------------------------------------------------------

function toRecords(csvText) {
  const rows = parseCsv(String(csvText || '').replace(/^﻿/, ''));
  if (rows.length < 2) throw new Error('CSV 內容是空的，至少需要標題列與一列資料');
  const header = rows[0].map((h) => h.trim());
  return { header, data: rows.slice(1) };
}

// 費率 CSV：effectiveDate,key,value[,note]。全部驗證通過才寫入（任何一列有錯就整份不匯入）
export async function importRatesCsv(pool, csvText) {
  const { header, data } = toRecords(csvText);
  const idx = { date: header.indexOf('effectiveDate'), key: header.indexOf('key'), value: header.indexOf('value'), note: header.indexOf('note') };
  if (idx.date < 0 || idx.key < 0 || idx.value < 0) throw new Error('標題列需包含 effectiveDate、key、value 欄位（note 選填）');

  const errors = [];
  const records = [];
  data.forEach((cells, i) => {
    const line = i + 2;
    const date = (cells[idx.date] || '').trim();
    const key = (cells[idx.key] || '').trim();
    const raw = (cells[idx.value] || '').trim();
    if (!DATE_RE.test(date)) errors.push(`第 ${line} 列：生效日格式不正確（需 YYYY-MM-DD）`);
    else if (!(key in RATE_KEYS)) errors.push(`第 ${line} 列：不認得的項目 key「${key}」`);
    else if (raw === '' || !Number.isFinite(Number(raw)) || Number(raw) < 0) errors.push(`第 ${line} 列：${key} 的值必須是 0 以上的數字`);
    else if (key.endsWith('Share') && Number(raw) > 100) errors.push(`第 ${line} 列：${key} 的負擔比例不可超過 100`);
    else records.push([date, key, Number(raw), idx.note >= 0 ? (cells[idx.note] || '').trim() || null : null]);
  });
  if (errors.length > 0) throw new Error(errors.slice(0, 10).join('；') + (errors.length > 10 ? `…（共 ${errors.length} 處）` : ''));
  if (records.length === 0) throw new Error('CSV 中沒有可匯入的資料');

  await pool.query(
    `INSERT INTO insurance_rates (effectiveDate, rateKey, value, note) VALUES ?
     ON DUPLICATE KEY UPDATE value = VALUES(value), note = VALUES(note)`,
    [records]
  );
  return { imported: records.length };
}

// 級距 CSV：effectiveDate,type,amount（type：labor／health／pension）。
// 同一個（生效日,類型）以整份取代：先刪掉舊的再寫入，確保級距表與官方公告一致
export async function importBracketsCsv(pool, csvText) {
  const { header, data } = toRecords(csvText);
  const idx = { date: header.indexOf('effectiveDate'), type: header.indexOf('type'), amount: header.indexOf('amount') };
  if (idx.date < 0 || idx.type < 0 || idx.amount < 0) throw new Error('標題列需包含 effectiveDate、type、amount 欄位');

  const errors = [];
  const groups = new Map(); // `${date}|${type}` → Set(amount)
  data.forEach((cells, i) => {
    const line = i + 2;
    const date = (cells[idx.date] || '').trim();
    const type = (cells[idx.type] || '').trim();
    const raw = (cells[idx.amount] || '').trim().replace(/,/g, '');
    if (!DATE_RE.test(date)) errors.push(`第 ${line} 列：生效日格式不正確`);
    else if (!BRACKET_TYPES.includes(type)) errors.push(`第 ${line} 列：type 必須是 labor、health 或 pension`);
    else if (!/^\d+$/.test(raw) || Number(raw) <= 0) errors.push(`第 ${line} 列：amount 必須是大於 0 的整數`);
    else {
      const k = `${date}|${type}`;
      if (!groups.has(k)) groups.set(k, new Set());
      groups.get(k).add(Number(raw));
    }
  });
  if (errors.length > 0) throw new Error(errors.slice(0, 10).join('；') + (errors.length > 10 ? `…（共 ${errors.length} 處）` : ''));
  if (groups.size === 0) throw new Error('CSV 中沒有可匯入的資料');

  return saveBracketSets(pool, groups);
}

// 寫入級距表（同一生效日與類型整份取代）。groups：`${生效日}|${類型}` → 金額集合
export async function saveBracketSets(pool, groups) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    let imported = 0;
    for (const [k, amounts] of groups) {
      const [date, type] = k.split('|');
      await connection.execute('DELETE FROM insurance_brackets WHERE effectiveDate = ? AND bracketType = ?', [date, type]);
      await connection.query('INSERT INTO insurance_brackets (effectiveDate, bracketType, amount) VALUES ?', [[...amounts].map((a) => [date, type, a])]);
      imported += amounts.size;
    }
    await connection.commit();
    return { imported, sets: groups.size };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

// 某個月適用的費率：每個項目取「生效日 <= 該月 1 日」的最新一筆
export async function loadRatesForMonth(pool, month) {
  const { start } = monthRange(month);
  const [rows] = await pool.execute(
    `SELECT r.rateKey, r.value, r.effectiveDate FROM insurance_rates r
     WHERE r.effectiveDate = (SELECT MAX(r2.effectiveDate) FROM insurance_rates r2
                              WHERE r2.rateKey = r.rateKey AND r2.effectiveDate <= ?)`,
    [start]
  );
  const rates = {};
  const effective = {};
  for (const r of rows) { rates[r.rateKey] = Number(r.value); effective[r.rateKey] = r.effectiveDate; }
  const missing = Object.keys(RATE_KEYS).filter((k) => !(k in rates) && !OPTIONAL_RATE_KEYS.includes(k));
  return { rates, effective, missing };
}

async function loadBracketsForMonth(pool, month) {
  const { start } = monthRange(month);
  const [rows] = await pool.execute(
    `SELECT b.bracketType, b.amount FROM insurance_brackets b
     WHERE b.effectiveDate = (SELECT MAX(b2.effectiveDate) FROM insurance_brackets b2
                              WHERE b2.bracketType = b.bracketType AND b2.effectiveDate <= ?)
     ORDER BY b.amount`,
    [start]
  );
  const result = { labor: [], health: [], pension: [] };
  for (const r of rows) result[r.bracketType].push(Number(r.amount));
  return result;
}

// 建議的投保金額：（月薪＋計入投保的固定津貼）對到該日適用的級距；該類級距表還沒匯入就回 null
export async function suggestInsured(pool, monthlySalary, fixedItems, date) {
  const fixed = fixedTotals(fixedItems);
  const base = monthlySalary + fixed.insured;
  const brackets = await loadBracketsForMonth(pool, (date || taipeiNow().date).slice(0, 7));
  return {
    base, fixedTotal: fixed.total, fixedInsured: fixed.insured,
    labor: suggestBracket(base, brackets.labor), health: suggestBracket(base, brackets.health), pension: suggestBracket(base, brackets.pension),
  };
}

// 當月到職／離職的折算：未在職天數＝到職日之前、離職日之後的天數，在職天數＝每月天數（固定 30）－未在職天數
const dayDiff = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
export function serviceProration(employee, start, end, daysPerMonth) {
  const join = String(employee.joinDate).slice(0, 10);
  const term = employee.terminationDate ? String(employee.terminationDate).slice(0, 10) : null;
  const before = join > start ? dayDiff(start, join) : 0;
  const after = term && term >= start && term < end ? dayDiff(term, end) : 0;
  if (before === 0 && after === 0) return { partial: false, days: daysPerMonth, factor: 1 };
  const days = Math.max(0, daysPerMonth - before - after);
  return { partial: true, days, factor: days / daysPerMonth, joined: before > 0, left: after > 0 };
}

// 把月薪、固定項目、勞健退乘上折算比例（時薪基礎與投保金額不動；每月固定扣項不折算）
function applyProration(item, factor, settings) {
  const scale = (key) => { if (item[key] !== null && item[key] !== undefined) item[key] = Math.round(item[key] * factor); };
  // 時薪人員的薪資由工時決定，不再依在職天數折算；固定項目與保險照常折算
  (item.payType === 'hourly' ? ['fixedAllowance', 'fixedTaxable'] : ['monthlySalary', 'fixedAllowance', 'fixedTaxable', 'mealExempt']).forEach(scale);
  if (settings.prorateLabor && !item.laborProrated) ['laborEmployee', 'laborEmployer'].forEach(scale); // 勞保在 calculateItem 已先折算再四捨五入
  if (settings.prorateHealth) ['healthEmployee', 'healthEmployer'].forEach(scale);
  if (settings.prorateRetirement) ['pensionEmployee', 'pensionEmployer'].forEach(scale);
}

// ---- 快照 ---------------------------------------------------------------------------

const ITEM_COLUMNS = ['monthlySalary', 'laborInsured', 'healthInsured', 'pensionWage', 'voluntaryPensionRate', 'healthDependents',
  'laborEmployee', 'laborEmployer', 'healthEmployee', 'healthEmployer', 'pensionEmployer', 'pensionEmployee',
  'fixedAllowance', 'mealExempt', 'fixedTaxable', 'serviceDays', 'payType', 'workHours', 'hourlyRate', 'overtimeHours', 'overtimePay', 'leaveDays', 'leaveDeduction', 'allowanceDays', 'allowancePay',
  'lateHours', 'lateDeduction', 'adjustmentAdd', 'adjustmentDeduct'];

export class PayrollError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// 載入計薪區間內已核准的加班（領加班費者）與請假，並檢查規則是否齊全：
// 倍率沒設定、請假用到的假別沒設扣薪比例，都直接報錯，不用預設值代替
async function loadVariableInputs(pool, period, employeeList, settings, allowanceRange = period) {
  // 班表、考勤、請假、公出、節日要載入「計薪區間」與「津貼區間」的聯集（津貼可選整個日曆月）；加班日別與津貼各自用自己的區間取用
  const loadStart = period.start < allowanceRange.start ? period.start : allowanceRange.start;
  const loadEnd = period.end > allowanceRange.end ? period.end : allowanceRange.end;
  const employeeIds = new Set(employeeList.map((e) => e.employeeId));
  // 排班制員工（員工自己設定，沒設定就用公司預設）：日別與津貼依個人排班判斷
  const rotatingIds = new Set(employeeList.filter((e) => e.attendanceSource !== 'none' && (e.scheduleMode ?? settings.defaultScheduleMode) === 'rotating').map((e) => e.employeeId)); // 免打卡的人沒有班表，一律視為固定制
  const [overtime] = await pool.execute(
    `SELECT o.id, o.employeeId, o.date, o.startTime, o.hours, o.onHoliday, h.name AS holidayName
     FROM overtime_applications o
     LEFT JOIN holidays h ON h.date = o.date AND h.isHoliday = TRUE
     WHERE o.status = 'approved' AND o.compensationType = 'pay' AND o.date BETWEEN ? AND ?`,
    [period.start, period.end]
  );
  const [leaves] = await pool.execute(
    `SELECT la.id, la.employeeId, la.leaveTypeId, la.startDate, la.endDate, la.days, lt.name AS leaveTypeName
     FROM leave_applications la JOIN leave_types lt ON lt.id = la.leaveTypeId
     WHERE la.status = 'approved' AND la.startDate BETWEEN ? AND ?`,
    [period.start, period.end]
  );
  const [tierRows] = await pool.execute('SELECT dayType, fromHours, toHours, multiplier FROM overtime_pay_rules');
  const [ratioRows] = await pool.execute('SELECT leaveTypeId, deductRatio FROM leave_type_deductions');

  const tiersByDay = {};
  for (const t of tierRows) {
    (tiersByDay[t.dayType] ||= []).push({ fromHours: Number(t.fromHours), toHours: t.toHours === null ? null : Number(t.toHours), multiplier: Number(t.multiplier) });
  }
  const ratioByType = {};
  for (const r of ratioRows) ratioByType[r.leaveTypeId] = Number(r.deductRatio);

  // 排班制員工的「每日排班與出勤」：系統班表為主（排班＝上班日、排休＝休息日／例假日／國定假日），
  // 沒有班表的日子退回外部匯入的考勤。合併後再疊上已核准的請假、公出。
  // 區間內完全沒有班表也沒有任何考勤的排班制員工，代表資料還沒建立，直接報錯指出是誰
  const attendanceByEmployee = new Map();
  const allowanceRules = (await listAllowanceRules(pool)).filter((r) => r.active);
  const holidayNames = {};
  // 要整理每日班表與出勤的員工：排班制，以及（有規則適用固定制時）固定制員工。
  // 固定制只看班表（排了班才算），不用匯入的考勤補洞，免得一般平日出勤被當成排班
  const fixedCovered = allowanceRules.some((r) => r.appliesTo !== 'rotating');
  const dailyIds = [...employeeIds].filter((id) => rotatingIds.has(id) || fixedCovered);
  if (dailyIds.length > 0) {
    const ids = dailyIds;
    const [attendance] = await pool.query(
      `SELECT employeeId, date, shiftStart, status, note FROM attendance_records
       WHERE employeeId IN (?) AND date BETWEEN ? AND ? ORDER BY date`,
      [ids, loadStart, loadEnd]
    );
    const schedules = await getScheduleMap(pool, ids, loadStart, loadEnd);
    const [leaves2] = await pool.query(
      `SELECT employeeId, startDate, endDate FROM leave_applications WHERE status = 'approved' AND employeeId IN (?) AND startDate <= ? AND endDate >= ?`,
      [ids, loadEnd, loadStart]
    );
    const [outings] = await pool.query(
      `SELECT employeeId, startDate, endDate FROM outing_applications WHERE status = 'approved' AND employeeId IN (?) AND startDate <= ? AND endDate >= ?`,
      [ids, loadEnd, loadStart]
    );
    const covers = (list, id, date) => list.some((r) => r.employeeId === id && r.startDate <= date && r.endDate >= date);
    const attByKey = new Map(attendance.map((a) => [`${a.employeeId}|${a.date}`, a]));
    const dates = new Set();
    for (const a of attendance) dates.add(`${a.employeeId}|${a.date}`);
    for (const [id, m] of schedules) for (const d of m.keys()) dates.add(`${id}|${d}`);

    for (const key of [...dates].sort()) {
      const [employeeId, date] = key.split('|');
      const sched = schedules.get(employeeId)?.get(date);
      if (!sched && !rotatingIds.has(employeeId)) continue; // 固定制沒有班表的日子不處理
      const att = attByKey.get(key);
      let row;
      if (sched?.kind === 'off') {
        row = { employeeId, date, status: 'day_off', note: OFF_LABELS[sched.offType] };
      } else if (sched?.kind === 'shift') {
        const status = covers(leaves2, employeeId, date) ? 'leave'
          : att && att.status !== 'day_off' && att.status !== 'leave' ? att.status
          : covers(outings, employeeId, date) ? 'normal' : 'scheduled';
        row = { employeeId, date, status, note: null };
      } else {
        row = att; // 沒有班表：用匯入的考勤（備援）
      }
      if (!attendanceByEmployee.has(employeeId)) attendanceByEmployee.set(employeeId, []);
      attendanceByEmployee.get(employeeId).push(row);
    }
    const noData = employeeList.filter((e) => rotatingIds.has(e.employeeId) && !attendanceByEmployee.has(e.employeeId));
    if (noData.length > 0) {
      throw new PayrollError(400, `排班制員工在計薪區間 ${period.start} ~ ${period.end} 內沒有任何班表或考勤資料，請先建立班表或匯入該期間的考勤：${noData.map((e) => `${e.name}（${e.employeeId}）`).join('、')}`);
    }
    const [holidays] = await pool.execute(
      `SELECT date, name FROM holidays WHERE isHoliday = TRUE AND name IS NOT NULL AND name <> '' AND date BETWEEN ? AND ?`,
      [loadStart, loadEnd]
    );
    for (const h of holidays) holidayNames[h.date] = h.name;
  }
  const scheduleDay = (employeeId) => {
    const byDate = new Map((attendanceByEmployee.get(employeeId) ?? []).map((a) => [a.date, a]));
    // 該日有班表或考勤就照排班；臨時加班沒有班表時，退回依行事曆判斷（等同固定制），計入並提示人資確認
    return (application) => classifyScheduledOrCalendar(byDate.get(application.date) ?? null, application);
  };

  const overtimeByEmployee = new Map();
  const neededDayTypes = new Set();
  for (const o of overtime) {
    if (!employeeIds.has(o.employeeId)) continue;
    if (!overtimeByEmployee.has(o.employeeId)) overtimeByEmployee.set(o.employeeId, []);
    overtimeByEmployee.get(o.employeeId).push(o);
    const verdict = rotatingIds.has(o.employeeId) ? scheduleDay(o.employeeId)(o) : classifyOvertimeDay(o);
    const dayType = verdict && typeof verdict === 'object' ? verdict.dayType : verdict; // 推定的日別是 { dayType, inferred }
    if (dayType) neededDayTypes.add(dayType);
  }
  const missingTiers = [...neededDayTypes].filter((d) => !tiersByDay[d]);
  if (missingTiers.length > 0) {
    throw new PayrollError(400, `計薪區間內有領加班費的加班，但尚未設定加班費倍率（${missingTiers.join('、')}）。請先到「計薪規則」設定或載入範本。`);
  }

  const leaveByEmployee = new Map();
  const missingLeaveTypes = new Map();
  for (const l of leaves) {
    if (!employeeIds.has(l.employeeId)) continue;
    if (!leaveByEmployee.has(l.employeeId)) leaveByEmployee.set(l.employeeId, []);
    leaveByEmployee.get(l.employeeId).push(l);
    if (!(l.leaveTypeId in ratioByType)) missingLeaveTypes.set(l.leaveTypeId, l.leaveTypeName);
  }
  if (missingLeaveTypes.size > 0) {
    throw new PayrollError(400, `計薪區間內用到的假別尚未設定扣薪比例：${[...missingLeaveTypes.values()].join('、')}。請先到「計薪規則」設定。`);
  }
  return { overtimeByEmployee, leaveByEmployee, tiersByDay, ratioByType, rotatingIds, attendanceByEmployee, allowanceRules, holidayNames, scheduleDay, allowanceRange };
}

// 產生（或重新產生草稿）某月的試算快照。已鎖定的月份不能重新產生
// 該月份可以納入試算的員工：到職日在月底前，且在職或當月才離職。每人附上「該月有沒有薪資紀錄」
async function eligibleEmployees(pool, month) {
  const { start, end } = monthRange(month);
  const [employees] = await pool.execute(
    `SELECT employeeId, name, department, position, joinDate, terminationDate, scheduleMode, attendanceSource FROM employees
     WHERE joinDate <= ? AND (active = TRUE OR (terminationDate IS NOT NULL AND terminationDate >= ?)) AND excludeFromPayroll = FALSE
     ORDER BY employeeId`,
    [end, start]
  );
  return employees;
}

// 試算人員的選擇清單：可選的員工、該月是否已有薪資紀錄，以及這個月上次試算納入了誰（預設選取）
export async function listPayrollEmployees(pool, month) {
  if (!isValidMonth(month)) throw new PayrollError(400, '月份格式不正確（需 YYYY-MM）');
  const { start, end } = monthRange(month);
  const employees = await eligibleEmployees(pool, month);
  const [comps] = await pool.execute(
    `SELECT c.employeeId FROM employee_compensation c
     WHERE c.effectiveDate = (SELECT MAX(c2.effectiveDate) FROM employee_compensation c2 WHERE c2.employeeId = c.employeeId AND c2.effectiveDate <= ?)`,
    [end]
  );
  const withComp = new Set(comps.map((c) => c.employeeId));
  const [snapshots] = await pool.execute('SELECT id, status, headcount FROM payroll_snapshots WHERE month = ?', [month]);
  let previous = [];
  if (snapshots[0]) {
    const [rows] = await pool.execute('SELECT employeeId FROM payroll_snapshot_items WHERE snapshotId = ?', [snapshots[0].id]);
    previous = rows.map((r) => r.employeeId);
  }
  return {
    employees: employees.map((e) => ({
      employeeId: e.employeeId, name: e.name, department: e.department, position: e.position, scheduleMode: e.scheduleMode,
      hasCompensation: withComp.has(e.employeeId), joinedThisMonth: String(e.joinDate).slice(0, 10) > start,
      leftThisMonth: !!e.terminationDate && String(e.terminationDate).slice(0, 10) >= start && String(e.terminationDate).slice(0, 10) < end,
    })),
    previous, snapshotStatus: snapshots[0]?.status ?? null,
  };
}

// employeeIds：要試算的員工；不帶（undefined）代表全部符合條件的員工
export async function generateSnapshot(pool, month, username, employeeIds) {
  if (!isValidMonth(month)) throw new PayrollError(400, '月份格式不正確（需 YYYY-MM）');
  const currentMonth = taipeiNow().date.slice(0, 7);
  if (month > currentMonth) throw new PayrollError(400, '不能產生未來月份的試算');

  const [existing] = await pool.execute('SELECT id, status FROM payroll_snapshots WHERE month = ?', [month]);
  if (existing[0]?.status === 'locked') throw new PayrollError(409, `${month} 已鎖定，如需重新產生請先由管理者解除鎖定`);
  if (existing[0]?.status === 'pending_review') throw new PayrollError(409, `${month} 已送審、等待覆核，請先由覆核人員退回或取消送審`);

  const { rates, effective, missing } = await loadRatesForMonth(pool, month);
  if (missing.length > 0) {
    throw new PayrollError(400, `缺少 ${month} 適用的費率設定：${missing.map((k) => `${k}（${RATE_KEYS[k]}）`).join('、')}。請先到「費率與級距」匯入。${missing.some((k) => ['pensionEmployerRate', 'laborEmployerOnlyRate'].includes(k)) ? '其中勞退雇主提繳率、勞保雇主全額負擔費率不在官方開放資料裡，要在「從官方開放資料更新」視窗下方或 CSV 手動填寫。' : ''}`);
  }
  const brackets = await loadBracketsForMonth(pool, month);
  const { start, end } = monthRange(month);

  const everyone = await eligibleEmployees(pool, month);
  let employees = everyone;
  if (employeeIds !== undefined) {
    if (!Array.isArray(employeeIds) || employeeIds.length === 0) throw new PayrollError(400, '請至少選擇一位員工');
    const known = new Set(everyone.map((e) => e.employeeId));
    const unknown = [...new Set(employeeIds)].filter((id) => !known.has(id));
    if (unknown.length > 0) throw new PayrollError(400, `選擇的員工不在 ${month} 的試算範圍內：${unknown.join('、')}`);
    const wanted = new Set(employeeIds);
    employees = everyone.filter((e) => wanted.has(e.employeeId));
  }
  const [comps] = await pool.execute(
    `SELECT c.* FROM employee_compensation c
     WHERE c.effectiveDate = (SELECT MAX(c2.effectiveDate) FROM employee_compensation c2
                              WHERE c2.employeeId = c.employeeId AND c2.effectiveDate <= ?)`,
    [end]
  );
  const compByEmployee = new Map(comps.map((c) => [c.employeeId, c]));

  // 計薪區間內的加班與請假（底薪、勞健退仍是完整日曆月，只有這兩項取區間）
  const settings = await getSettings(pool);
  const period = payPeriodFor(month, settings.cutoffDay);
  // 值班津貼的區間：預設跟加班請假一樣用計薪區間，可在計薪設定改成整個日曆月（跟月薪一樣）
  const allowanceRange = settings.allowancePeriod === 'calendar' ? monthRange(month) : period;
  const variable = await loadVariableInputs(pool, period, employees, settings, allowanceRange);
  const employeeIdList = employees.map((e) => e.employeeId);
  const autoLate = settings.lateEnabled ? await loadAutoLateness(pool, period, employeeIdList, settings.lateGraceMinutes) : new Map();
  const lateOverrides = await loadLateOverrides(pool, month);
  const adjustments = await loadAdjustments(pool, month);
  const workHours = await loadWorkHours(pool, month);
  // 時薪人員的工時：依打卡自動計算（整個日曆月），HR 填的當月工時優先
  const hourlyRules = new Map();
  for (const e of employees) { const c = compByEmployee.get(e.employeeId); if (c?.payType === 'hourly') hourlyRules.set(e.employeeId, { mode: c.hourlyMode === 'shift' ? 'shift' : 'flex', breakMinutes: Number(c.hourlyBreakMinutes) || 0 }); }
  const autoWork = await loadHourlyWorkMinutes(pool, hourlyRules, start, end);

  const items = employees.map((e) => {
    const comp = compByEmployee.get(e.employeeId) ?? null;
    // 到職、離職當月的折算比例要在算保費時就用上（勞保先折算再分險種四捨五入），所以先算出來
    const service = serviceProration(e, start, end, settings.daysPerMonth);
    const item = calculateItem(comp, rates, brackets, { laborFactor: service.partial && settings.prorateLabor ? service.factor : 1 });
    // 時薪人員：月薪＝時薪×當月工時（工時由 HR 在「本月加扣項與遲到」填寫）；時薪基礎直接用時薪
    const detailParts = {};
    const hourlyPay = comp?.payType === 'hourly';
    item.payType = comp ? (hourlyPay ? 'hourly' : 'monthly') : null; item.workHours = null; item.hourlyRate = null;
    if (hourlyPay) {
      const rate = Number(comp.hourlyRate);
      const entered = workHours.get(e.employeeId);
      const auto = autoWork.get(e.employeeId);
      const autoHours = auto ? minutesToHours(auto.minutes) : 0;
      const hours = entered ? entered.hours : autoHours;
      item.hourlyRate = rate; item.workHours = hours;
      item.monthlySalary = Math.round(rate * hours);
      item.hourlyBase += rate * settings.daysPerMonth * settings.hoursPerDay - comp.monthlySalary;
      item.mealExempt = null;
      detailParts.hours = { source: entered ? 'manual' : 'punch', hours, autoHours, mode: hourlyRules.get(e.employeeId).mode, breakMinutes: hourlyRules.get(e.employeeId).breakMinutes, days: auto?.days ?? [] };
      item.warnings.unshift(entered ? `時薪人員：時薪 ${rate} × 工時 ${hours} 小時（人工填寫）` : auto ? `時薪人員：時薪 ${rate} × 依打卡工時 ${hours} 小時` : '時薪人員當月沒有打卡紀錄也沒有填寫工時，月薪以 0 計算');
      if (auto?.missing.length) item.warnings.push(`缺卡 ${auto.missing.length} 天不計工時：${auto.missing.slice(0, 5).map((d) => d.slice(5)).join('、')}`);
      if (auto?.over.length) item.warnings.push(`有 ${auto.over.length} 天工時超過 8 小時，請確認是否需要加班申請：${auto.over.slice(0, 5).map((d) => d.slice(5)).join('、')}`);
      if (auto?.noShift) item.warnings.push(`有 ${auto.noShift} 天沒有班別資料，固定班別改依整段打卡計算`);
    }
    // (折算比例已在上面算出)
    item.serviceDays = null;
    if (service.partial) {
      if (comp) {
        item.proration = { days: service.days, base: settings.daysPerMonth, fullSalary: item.monthlySalary };
        applyProration(item, service.factor, settings);
        item.serviceDays = service.days;
      }
      const days = service.days; const base = settings.daysPerMonth;
      item.warnings.push(service.joined && service.left ? `當月到職並離職，在職 ${days}／${base} 天，已按天數折算`
        : service.joined ? `當月到職，在職 ${days}／${base} 天，月薪、固定項目與勞健退已按天數折算`
          : `當月離職，在職 ${days}／${base} 天，月薪、固定項目與勞健退已按天數折算`);
    }

    const ot = variable.overtimeByEmployee.get(e.employeeId) ?? [];
    const lv = variable.leaveByEmployee.get(e.employeeId) ?? [];
    const rotating = variable.rotatingIds.has(e.employeeId);
    item.overtimeHours = null; item.overtimePay = null; item.leaveDays = null; item.leaveDeduction = null;
    item.allowanceDays = null; item.allowancePay = null;
    item.lateHours = null; item.lateDeduction = null; item.adjustmentAdd = null; item.adjustmentDeduct = null;

    // 津貼依個人排班（排定在指定日別上班，規則要求時還要有出勤）計算，不需要薪資紀錄。
    // 每條規則可選適用排班制、固定制或全部（固定制的值班人員就是這樣算津貼）
    const allowanceRows = (variable.attendanceByEmployee.get(e.employeeId) ?? []).filter((r) => String(r.date).slice(0, 10) >= variable.allowanceRange.start && String(r.date).slice(0, 10) <= variable.allowanceRange.end);
    const myRules = variable.allowanceRules.filter((r) => ruleAppliesTo(r, rotating));
    if (myRules.length > 0 && (rotating || allowanceRows.length > 0)) {
      const al = calculateAllowance(allowanceRows, myRules, variable.holidayNames);
      item.allowanceDays = al.days; item.allowancePay = al.pay;
      item.warnings.push(...al.warnings);
      detailParts.allowance = al.lines;
    }
    if (comp && (ot.length > 0 || lv.length > 0)) {
      // 時薪基礎＝月薪＋勾選「計入時薪基礎」的固定津貼（例如伙食費、職務加給；電腦補助不計入）
      const daily = item.hourlyBase / settings.daysPerMonth;
      const hourly = roundHourlyWage(daily / settings.hoursPerDay, settings.hourlyRounding);
      const o = calculateOvertimePay(ot, variable.tiersByDay, hourly, rotating ? variable.scheduleDay(e.employeeId) : undefined);
      // 時薪人員依工時計薪，請假的時數本來就不在工時內，不另扣款
      const l = hourlyPay ? { days: 0, deduction: 0, lines: [], warnings: lv.length > 0 ? ['時薪人員依工時計薪，請假不另扣款'] : [] } : calculateLeaveDeduction(lv, variable.ratioByType, daily, period);
      item.overtimeHours = o.hours; item.overtimePay = o.pay; item.leaveDays = l.days; item.leaveDeduction = l.deduction;
      item.warnings.push(...o.warnings, ...l.warnings);
      detailParts.overtime = o.lines; detailParts.leave = l.lines;
    } else if (!comp && (ot.length > 0 || lv.length > 0)) {
      item.warnings.push('計薪區間內有加班或請假，但找不到薪資紀錄，加班費與請假扣薪未計算');
    }
    // 遲到：自動依打卡計算（需在計薪設定啟用），HR 可為某月某人人工覆寫時數
    const manualLate = lateOverrides.get(e.employeeId);
    const auto = autoLate.get(e.employeeId);
    const autoHours = auto ? Math.round(auto.minutes / 60 * 100) / 100 : 0;
    const lateHours = manualLate ? manualLate.hours : autoHours;
    if (lateHours > 0 && hourlyPay) {
      item.warnings.push('時薪人員依工時計薪，遲到不另扣款');
    } else if (lateHours > 0) {
      if (comp) {
        const hourlyWage = roundHourlyWage(item.hourlyBase / settings.daysPerMonth / settings.hoursPerDay, settings.hourlyRounding);
        item.lateHours = lateHours; item.lateDeduction = Math.round(lateHours * hourlyWage);
        detailParts.late = { hours: lateHours, source: manualLate ? 'manual' : 'auto', autoHours, note: manualLate?.note ?? null, days: auto?.days ?? [] };
      } else item.warnings.push('有遲到時數，但找不到薪資紀錄，遲到扣薪未計算');
    }
    // 加扣項：當月一次性（payroll_adjustments）＋薪資紀錄裡每月固定的扣項
    const once = adjustments.get(e.employeeId) ?? [];
    const adjustLines = [
      ...once.map((a) => ({ name: a.name, kind: a.kind, amount: a.amount, source: 'once', note: a.note })),
      ...item.fixedLines.filter((f) => f.kind === 'deduct').map((f) => ({ name: f.name, kind: 'deduct', amount: f.amount, source: 'recurring', note: null })),
    ];
    if (adjustLines.length > 0) {
      if (comp) {
        item.adjustmentAdd = adjustLines.filter((a) => a.kind === 'add').reduce((t, a) => t + a.amount, 0);
        item.adjustmentDeduct = adjustLines.filter((a) => a.kind === 'deduct').reduce((t, a) => t + a.amount, 0);
        detailParts.adjust = adjustLines;
      } else item.warnings.push('有加扣項，但找不到薪資紀錄，加扣項未計算');
    }
    if (rotating) item.warnings.unshift('排班制：日別與津貼依個人排班判斷');
    if (item.proration) detailParts.proration = item.proration;
    if (item.fixedLines?.some((f) => f.kind === 'add')) detailParts.fixed = item.fixedLines.filter((f) => f.kind === 'add');
    const detail = Object.keys(detailParts).length > 0 ? JSON.stringify(detailParts) : null;
    return { employeeId: e.employeeId, employeeName: e.name, department: e.department, ...item, variableDetail: detail };
  });

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    let snapshotId = existing[0]?.id;
    const ratesUsed = JSON.stringify({ rates, effectiveDates: effective, variable: { settings, period, tiers: variable.tiersByDay, leaveRatios: variable.ratioByType, allowanceRules: variable.allowanceRules } });
    if (snapshotId) {
      await connection.execute('DELETE FROM payroll_snapshot_items WHERE snapshotId = ?', [snapshotId]);
      await connection.execute(
        'UPDATE payroll_snapshots SET ratesUsed = ?, headcount = ?, eligibleCount = ?, generatedAt = NOW(), generatedBy = ?, periodStart = ?, periodEnd = ? WHERE id = ?',
        [ratesUsed, items.length, everyone.length, username, period.start, period.end, snapshotId]
      );
    } else {
      const [result] = await connection.execute(
        `INSERT INTO payroll_snapshots (month, status, ratesUsed, headcount, eligibleCount, generatedAt, generatedBy, periodStart, periodEnd) VALUES (?, 'draft', ?, ?, ?, NOW(), ?, ?, ?)`,
        [month, ratesUsed, items.length, everyone.length, username, period.start, period.end]
      );
      snapshotId = result.insertId;
    }
    if (items.length > 0) {
      await connection.query(
        `INSERT INTO payroll_snapshot_items (snapshotId, employeeId, employeeName, department, ${ITEM_COLUMNS.join(', ')}, variableDetail, warnings) VALUES ?`,
        [items.map((i) => [snapshotId, i.employeeId, i.employeeName, i.department, ...ITEM_COLUMNS.map((c) => i[c] ?? null), i.variableDetail ?? null, i.warnings.join('；') || null])]
      );
    }
    await connection.commit();
    return { month, headcount: items.length, eligibleCount: everyone.length, warnings: items.filter((i) => i.warnings.length > 0).length, periodStart: period.start, periodEnd: period.end };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

const num = (v) => (v === null || v === undefined ? 0 : Number(v));

// 每位員工：員工自付勞健退、公司負擔勞健退、應發薪資（月薪＋固定津貼＋加班費＋津貼＋其他加項－請假扣薪－遲到扣款）、實領（應發－員工自付－其他扣項）。
// 實領只扣勞健退（自提），不含所得稅等其他扣項。沒有月薪（沒有薪資紀錄）的員工，應發與實領為 null
function decorateItem(i) {
  const sumOrNull = (parts) => (parts.every((p) => p === null || p === undefined) ? null : parts.reduce((t, p) => t + num(p), 0));
  const employeeInsurance = sumOrNull([i.laborEmployee, i.healthEmployee, i.pensionEmployee]);
  const employerInsurance = sumOrNull([i.laborEmployer, i.healthEmployer, i.pensionEmployer]);
  const hasSalary = i.monthlySalary !== null && i.monthlySalary !== undefined;
  const grossPay = hasSalary ? num(i.monthlySalary) + num(i.fixedAllowance) + num(i.overtimePay) + num(i.allowancePay) + num(i.adjustmentAdd) - num(i.leaveDeduction) - num(i.lateDeduction) : null;
  // 申報薪資＝月薪－免稅伙食費＋應稅固定項目＋津貼＋其他加項－請假扣薪－遲到扣款－員工自提勞退（不含加班費，與現行薪資表一致）
  const reportedSalary = hasSalary
    ? num(i.monthlySalary) - num(i.mealExempt) + num(i.fixedTaxable) + num(i.allowancePay) + num(i.adjustmentAdd) - num(i.leaveDeduction) - num(i.lateDeduction) - num(i.pensionEmployee)
    : null;
  return { ...i, employeeInsurance, employerInsurance, grossPay, reportedSalary, netPay: grossPay === null ? null : grossPay - num(employeeInsurance) - num(i.adjustmentDeduct) };
}

function computeTotals(items) {
  const sum = (key) => items.reduce((t, i) => t + num(i[key]), 0);
  const salary = sum('monthlySalary');
  const fixedAllowance = sum('fixedAllowance');
  const overtimePay = sum('overtimePay');
  const allowancePay = sum('allowancePay');
  const leaveDeduction = sum('leaveDeduction');
  const lateDeduction = sum('lateDeduction');
  const adjustmentAdd = sum('adjustmentAdd');
  const adjustmentDeduct = sum('adjustmentDeduct');
  const reportedSalary = sum('reportedSalary');
  const employee = sum('employeeInsurance');
  const employer = sum('employerInsurance');
  const gross = salary + fixedAllowance + overtimePay + allowancePay + adjustmentAdd - leaveDeduction - lateDeduction;
  return { salary, fixedAllowance, overtimePay, allowancePay, leaveDeduction, lateDeduction, adjustmentAdd, adjustmentDeduct, reportedSalary, gross, employee, employer, net: gross - employee - adjustmentDeduct, totalCost: gross + employer };
}

export async function listSnapshots(pool) {
  const [snapshots] = await pool.execute('SELECT * FROM payroll_snapshots ORDER BY month DESC');
  if (snapshots.length === 0) return [];
  const [items] = await pool.query('SELECT * FROM payroll_snapshot_items WHERE snapshotId IN (?)', [snapshots.map((s) => s.id)]);
  const bySnapshot = new Map();
  for (const i of items) {
    if (!bySnapshot.has(i.snapshotId)) bySnapshot.set(i.snapshotId, []);
    bySnapshot.get(i.snapshotId).push(decorateItem(i));
  }
  return snapshots.map((s) => {
    const t = computeTotals(bySnapshot.get(s.id) ?? []);
    return { ...s, salary: t.salary, overtimePay: t.overtimePay, allowancePay: t.allowancePay, leaveDeduction: t.leaveDeduction, employeeTotal: t.employee, employerTotal: t.employer, netTotal: t.net, totalCost: t.totalCost };
  });
}

export async function getSnapshot(pool, month) {
  const [snaps] = await pool.execute('SELECT * FROM payroll_snapshots WHERE month = ?', [month]);
  if (!snaps[0]) return null;
  const [rows] = await pool.execute('SELECT * FROM payroll_snapshot_items WHERE snapshotId = ? ORDER BY employeeId', [snaps[0].id]);
  const items = rows.map(decorateItem);
  return { ...snaps[0], items, totals: computeTotals(items) };
}

export async function setSnapshotLock(pool, month, lock, username) {
  const [rows] = await pool.execute('SELECT id, status FROM payroll_snapshots WHERE month = ?', [month]);
  if (!rows[0]) throw new PayrollError(404, '找不到該月份的快照');
  if (lock && rows[0].status === 'locked') throw new PayrollError(409, '該月份已經鎖定');
  if (lock && rows[0].status === 'pending_review') throw new PayrollError(409, '該月份已送審，請由覆核人員核准後鎖定');
  if (lock) {
    // 已指定覆核人員時，不能跳過覆核直接鎖定
    const [[review]] = await pool.query('SELECT reviewerEmployeeIds FROM payroll_review_settings WHERE id = 1');
    let ids = [];
    try { ids = review?.reviewerEmployeeIds ? JSON.parse(review.reviewerEmployeeIds) : []; } catch { ids = []; }
    if (ids.length > 0) throw new PayrollError(409, '已指定覆核人員，請先送審，由覆核人員核准後才會鎖定');
  }
  if (!lock && rows[0].status !== 'locked') throw new PayrollError(409, '該月份目前不是鎖定狀態');
  if (lock) {
    await pool.execute(`UPDATE payroll_snapshots SET status = 'locked', lockedAt = NOW(), lockedBy = ? WHERE id = ?`, [username, rows[0].id]);
  } else {
    await pool.execute(`UPDATE payroll_snapshots SET status = 'draft', lockedAt = NULL, lockedBy = NULL, submittedBy = NULL, submittedAt = NULL, reviewedBy = NULL, reviewedAt = NULL, reviewNote = NULL, publishedAt = NULL, publishedBy = NULL, payDate = NULL WHERE id = ?`, [rows[0].id]);
  }
}

export async function deleteDraftSnapshot(pool, month) {
  const [rows] = await pool.execute('SELECT id, status FROM payroll_snapshots WHERE month = ?', [month]);
  if (!rows[0]) throw new PayrollError(404, '找不到該月份的快照');
  if (rows[0].status === 'locked') throw new PayrollError(409, '已鎖定的快照不能刪除，請先解除鎖定');
  if (rows[0].status === 'pending_review') throw new PayrollError(409, '待覆核的快照不能刪除，請先取消送審或退回');
  await pool.execute('DELETE FROM payroll_snapshots WHERE id = ?', [rows[0].id]);
}

// 請假扣款依假別分組：事假、病假、其他（有扣薪的假別，例如生理假）
function leaveGroupAmounts(raw) {
  const sums = { personal: 0, sick: 0, other: 0 };
  try {
    for (const l of (raw ? JSON.parse(raw).leave : []) ?? []) {
      if (!(l.amount > 0)) continue;
      sums[l.leaveType === '事假' ? 'personal' : l.leaveType === '病假' ? 'sick' : 'other'] += l.amount;
    }
  } catch { /* 明細壞掉就當沒有 */ }
  return [sums.personal, sums.sick, sums.other].map((v) => (v === 0 ? '' : v));
}

// 匯出 Excel：明細、合計與費率、加班請假明細（逐筆，供核對）
export function snapshotToXlsx(snapshot) {
  const header = ['員工編號', '姓名', '部門', '計薪方式', '時薪', '工時', '在職天數', '月薪', '其中免稅伙食費', '固定津貼', '加班時數', '加班費', '津貼天數', '津貼', '請假扣薪天數', '請假扣款', '事假扣款', '病假扣款', '其他請假扣款', '遲到時數', '遲到扣款', '其他加項', '其他扣項', '申報薪資', '應發薪資',
    '勞保投保薪資', '健保投保薪資', '勞退提繳工資', '自提率(%)', '健保眷屬',
    '勞保-員工', '勞保-公司', '健保-員工', '健保-公司', '勞退-公司', '勞退-員工自提',
    '員工自付合計', '實領(扣勞健退後)', '公司負擔合計', '公司總成本', '警告'];
  const n = (v) => (v === null || v === undefined ? '' : Number(v));
  const rows = snapshot.items.map((i) => [
    i.employeeId, i.employeeName, i.department, i.payType === 'hourly' ? '時薪' : i.payType === 'monthly' ? '月薪' : '', n(i.hourlyRate), n(i.workHours), n(i.serviceDays), n(i.monthlySalary), n(i.mealExempt), n(i.fixedAllowance), n(i.overtimeHours), n(i.overtimePay), n(i.allowanceDays), n(i.allowancePay), n(i.leaveDays), n(i.leaveDeduction), ...leaveGroupAmounts(i.variableDetail), n(i.lateHours), n(i.lateDeduction), n(i.adjustmentAdd), n(i.adjustmentDeduct), n(i.reportedSalary), n(i.grossPay),
    n(i.laborInsured), n(i.healthInsured), n(i.pensionWage), n(i.voluntaryPensionRate), n(i.healthDependents),
    n(i.laborEmployee), n(i.laborEmployer), n(i.healthEmployee), n(i.healthEmployer), n(i.pensionEmployer), n(i.pensionEmployee),
    n(i.employeeInsurance), n(i.netPay), n(i.employerInsurance), i.grossPay === null ? '' : i.grossPay + num(i.employerInsurance), i.warnings || '',
  ]);
  const sheet = XLSX.utils.aoa_to_sheet([header, ...rows]);
  const t = snapshot.totals;
  const used = JSON.parse(snapshot.ratesUsed || '{}');
  const summary = [
    ['月份', snapshot.month], ['狀態', snapshot.status === 'locked' ? '已鎖定' : snapshot.status === 'pending_review' ? '待覆核' : '草稿'], ['人數', snapshot.eligibleCount && snapshot.headcount < snapshot.eligibleCount ? `${snapshot.headcount}（部分人員試算，符合條件共 ${snapshot.eligibleCount} 人）` : snapshot.headcount],
    ['請假、加班計薪區間', snapshot.periodStart && snapshot.periodEnd ? `${snapshot.periodStart} ~ ${snapshot.periodEnd}` : ''],
    ['月薪合計', t.salary], ['固定津貼合計', t.fixedAllowance], ['加班費合計', t.overtimePay], ['津貼合計', t.allowancePay], ['請假扣款合計', t.leaveDeduction], ['遲到扣款合計', t.lateDeduction], ['其他加項合計', t.adjustmentAdd], ['其他扣項合計', t.adjustmentDeduct], ['申報薪資合計', t.reportedSalary], ['應發薪資合計', t.gross],
    ['員工自付(勞健退)合計', t.employee], ['實領合計(扣勞健退後)', t.net], ['公司負擔(勞健退)合計', t.employer], ['公司總成本', t.totalCost], [],
    ['使用的費率（產生當下）'],
    ...Object.entries(used.rates || {}).map(([k, v]) => [RATE_KEYS[k] || k, v]), [],
    ['注意：試算值僅供參考；實領只扣勞健退，未含所得稅等其他扣項；月薪、固定項目與勞健退按整個日曆月計算，當月到職／離職依在職天數（每月以固定天數）折算；請假、加班、遲到取計薪區間。'],
  ];
  const detailHeader = ['員工編號', '姓名', '類別', '日期', '時數／天數', '日別／假別', '倍率／扣薪比例', '金額'];
  const detailRows = [];
  for (const i of snapshot.items) {
    if (!i.variableDetail) continue;
    const d = JSON.parse(i.variableDetail);
    for (const o of d.overtime || []) detailRows.push([i.employeeId, i.employeeName, '加班費', o.date, o.hours, o.dayType, o.factor, o.amount]);
    for (const l of d.leave || []) detailRows.push([i.employeeId, i.employeeName, '請假', l.date, l.days, l.leaveType, l.ratio, -l.amount]);
    for (const a of d.allowance || []) detailRows.push([i.employeeId, i.employeeName, '津貼', a.date, 1, a.rule, '', a.amount]);
  }
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, '明細');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(summary), '合計與費率');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([detailHeader, ...detailRows]), '加班請假明細');
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

export async function listRates(pool) {
  const [rows] = await pool.execute('SELECT effectiveDate, rateKey, value, note FROM insurance_rates ORDER BY effectiveDate DESC, rateKey');
  return rows.map((r) => ({ ...r, label: RATE_KEYS[r.rateKey] || r.rateKey }));
}

export async function listBracketSets(pool) {
  const [rows] = await pool.execute(
    `SELECT effectiveDate, bracketType, COUNT(*) AS count, MIN(amount) AS minAmount, MAX(amount) AS maxAmount
     FROM insurance_brackets GROUP BY effectiveDate, bracketType ORDER BY effectiveDate DESC, bracketType`
  );
  return rows;
}
