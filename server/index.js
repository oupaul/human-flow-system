import 'dotenv/config';
import express from 'express';
import mysql from 'mysql2/promise';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import * as XLSX from 'xlsx';
import { clearGraphTokens } from './graphMail.js';
import { sendNotification, getNotificationSettings, sendTestNotification, ensureNotificationColumns } from './notifications.js';
import { checkSeniorityBenefitReminders, parseTiers, installmentsOf } from './seniorityBenefits.js';
import { registerDocumentRoutes, checkDocumentReminders } from './employeeDocuments.js';
import { registerAssetSourceRoutes } from './assetSource.js';
import { registerTrainingRoutes, checkTrainingReminders } from './training.js';
import { registerBonusRoutes } from './bonus.js';
import { registerPermissionRoutes, createPermissionGate } from './permissions.js';
import { isSsoOnly, passwordAllowed, registerLoginModeRoutes } from './loginMode.js';
import { registerExplanationOptionRoutes } from './explanationOptions.js';
import { trackJob } from './jobTracker.js';
import { registerSystemStatusRoutes, registerPublicHealth, runStatusAlerts } from './systemStatus.js';
import { registerChecklistRoutes, checkChecklistOverdue, generateOnboardingForNewEmployee, generateOffboardingForTerminated, cancelOffboardingTasks } from './checklists.js';
import { checkHolidayBenefitReminders, parseHolidayTiers } from './holidayBenefits.js';
import { syncHolidaysFromTaipei, checkHolidayCalendar } from './holidaySync.js';
import { computeSettlementSplit, checkLeaveSettlementReminders } from './leaveSettlement.js';
import { syncCurrentSalary, recordSalaryChange, parseCompensation, parseFixedItems, fixedTotals } from './compensation.js';
import { logLeaveAdjustment, listLeaveAdjustments } from './leaveAudit.js';
import {
  PunchError, taipeiNow, getPunchStatus, punch as recordPunch, getAttendanceSettings, saveAttendanceSettings, listPunchEvents,
  voidPunchEvent, addCorrection, listDevices, setDeviceStatus, todayOverview, setAttendanceSource, normalizeIp,
} from './punch.js';
import {
  ScheduleError, listShiftTypes, createShiftType, updateShiftType, deleteShiftType, getMonthSchedule, getMyPublishedSchedule, getTeamSchedule,
  setCells, fillSchedule, expandPatternCells, publishSchedule, clearUnpublished, ensureScheduleSchema, parseWorkTime,
} from './schedule.js';
import { expandCoverageCells } from './scheduleCoverage.js';
import { expandDutyCells } from './scheduleDuty.js';
import { runMigrations } from './migrate.js';
import { ensureAuditSchema, logAudit, auditMiddleware, registerAuditRoutes, purgeOldAuditLogs } from './auditLog.js';
import { ensureBrandingSchema, getBranding, getFavicon, setFavicon, clearFavicon, setSiteTitle, BrandingError } from './branding.js';
import { checkMonth, previewScenarios } from './scheduleCheck.js';
import { buildScheduleWorkbook, parseScheduleWorkbook } from './scheduleExcel.js';
import {
  createCorrectionRequest, listCorrectionRequests, reviewCorrectionRequest,
  createOutingRequest, listOutingRequests, reviewOutingRequest,
} from './punchRequests.js';
import { detectPunchExceptions, listPunchExceptions } from './punchExceptions.js';
import { applyAttendanceRecords } from './attendanceImportCore.js';
import { registerSjdcCloudRoutes } from './sjdcCloud.js';
import { registerScheduleSyncRoutes, syncAfterPublish } from './sjdcSchedule.js';
import { autoFillNoPunchDays, registerNoPunchFillRoutes } from './noPunchFill.js';
import { getCompliance } from './compliance.js';
import { getPunchStats } from './punchStats.js';
import { getAccountState, registerAccountRoutes } from './accounts.js';
import { previewRates, importRates, checkOfficialRates, GROUPS as RATE_GROUPS } from './rateSync.js';
import { clearPending, getOfficialPending } from './officialUpdates.js';
import { previewOfficial, importOfficial, ensureSyncStateTable, checkOfficialBrackets, SOURCES as BRACKET_SOURCES } from './bracketSync.js';
import { ensureBackupSchema, registerBackupRoutes } from './backupSettings.js';
import { checkBackupHealth, backupSummary } from './backupHealth.js';
import { ensurePayslipMailSchema, registerPayslipMailRoutes } from './payslipMail.js';
import { ensureDoorImportSchema, registerDoorImportRoutes } from './doorImport.js';
import { buildAttendanceDetailTemplate } from './attendanceTemplates.js';
import { registerImportRoutes } from './importRoutes.js';
import { resolveLoginName } from './loginName.js';
import { ensureFlexSchema, registerFlexRoutes } from './flexWork.js';
import { ensureActivityTable, recordActivity, purgeOldActivity, registerActivityRoutes } from './userActivity.js';
import { randomPassword } from './passwords.js';
import { i18nMiddleware } from './i18n/translate.js';
import { beginLoginAttempt, loginSucceeded } from './loginGuard.js';
import {
  AccessError, ensureApprovalSchema, getScope, assertInScope, assertCanAdjust,
  assertCanManageEmployee, companyWide, departmentFilter, registerApprovalRoutes,
  scopeCondition, annotateManageable, ownScheduleOnly, assertCellsInScope,
} from './accessControl.js';
import { notifyPending, notifyResult, cancelNotice, runOverdueReminders, setFlowApprovers } from './approvalNotify.js';
import { createApprovalEngine, ensureFlowSchema } from './approvalFlow.js';
import { microsoftConfig, verifyIdToken, emailFromClaims, SsoError } from './microsoftSso.js';
import { googleConfig, verifyGoogleIdToken } from './googleSso.js';
import {
  PayrollError, isValidMonth, importRatesCsv, importBracketsCsv, listRates, listBracketSets, generateSnapshot,
  listSnapshots, getSnapshot, setSnapshotLock, deleteDraftSnapshot, snapshotToXlsx, listPayrollEmployees, suggestInsured } from './payroll.js';
import { AccountMapError, parseAccountPairs, parsePastedPairs, previewMapping, applyMapping, suggestForUnmatched, listMissing, setSingle } from './attendanceAccounts.js';
import { dayWorkMinutes, OVERTIME_REMIND_MINUTES } from './workHours.js';
import { GraceRuleError, exemptColumn, attachLeave, getOffsiteSettings, saveOffsiteSettings, getMustLeaveSettings, saveMustLeaveSettings, dayHoursMinutes, loadGrace, evaluateDay, listRules as listGraceRules, createRule as createGraceRule, updateRule as updateGraceRule, deleteRule as deleteGraceRule } from './graceRules.js';
import { RecordEditError, createRecord as createAttendanceRecord, updateRecord as updateAttendanceRecord, restoreRecord as restoreAttendanceRecord, deleteRecord as deleteAttendanceRecord } from './attendanceRecords.js';
import { ReconcileError, reconcileRows, applyReconcile, approvedAnnualSum } from './leaveReconcile.js';
import { formatLeaveAmount } from './leaveFormat.js';
import { payrollChecklist } from './payrollChecklist.js';
import { PayslipError, publish as publishPayslips, unpublish as unpublishPayslips, viewStatus as payslipViewStatus, listMine as listMyPayslips, unlock as unlockPayslips, openMine as openMyPayslip, isUnlocked as payslipsUnlocked } from './payslips.js';
import { searchLeaveApplications, searchOvertimeApplications, pendingCounts } from './applicationSearch.js';
import { halfDayPresets, parsePartialLeave, LeaveTimeError } from './leaveTime.js';
import { registerAttendanceConfirmRoutes, checkConfirmReminders } from './attendanceConfirm.js';
import { registerAttendanceCorrectionRoutes } from './attendanceCorrections.js';
import { ReviewError, getReviewSettings, saveReviewSettings, reviewAbilities, submitSnapshot, withdrawSnapshot, approveSnapshot, returnSnapshot, nameOfUsers } from './payrollReview.js';
import { RecordError, listRecords, createRecordService } from './payrollRecords.js';
import { importAllowed, writeImportLog, importLeaves, importOvertime } from './externalImport.js';
import { parseOvertimeXls, isAttendanceDetail, parseAttendanceDetail } from './externalParsers.js';
import { AdjustError, listMonthInputs, createAdjustment, updateAdjustment, deleteAdjustment, setLateOverride, setWorkHours, addColumn, removeColumn, copyColumns, setAdjustmentCells } from './payrollAdjust.js';
import {
  getSettings as getPayrollSettings, payPeriodFor, saveSettings as savePayrollSettings, listOvertimeRules, importOvertimeRulesCsv, loadOvertimeTemplate,
  listLeaveDeductions, saveLeaveDeductions, prefillLeaveDeductions,
  listAllowanceRules, createAllowanceRule, updateAllowanceRule, deleteAllowanceRule,
} from './payrollVariable.js';

const app = express();
// 後端在 nginx 反向代理後面：信任最近一層代理帶來的 X-Forwarded-For 才能取得真實用戶端 IP（打卡 IP 限制依此）。
// 若沒有經過反向代理直接對外，請把 TRUST_PROXY_HOPS 設為 0，否則 X-Forwarded-For 可被偽造
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';

if (!JWT_SECRET) {
  console.error('❌ 缺少 JWT_SECRET 環境變數，請在 .env 中設定後再啟動伺服器（可參考 .env.example）');
  process.exit(1);
}

// 中介軟體
app.use(cors({
  origin: process.env.CORS_ORIGIN || 'http://localhost:8080',
  credentials: true,
}));
app.use(express.json());
app.use(i18nMiddleware); // 依畫面語言翻譯系統訊息

// 資料庫連接配置
const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'hrms_user',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'hrms_database',
  port: Number(process.env.DB_PORT) || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  // DATE/DATETIME 欄位回傳為 'YYYY-MM-DD' 字串，避免被序列化成帶時區的完整 ISO 時間，
  // 導致前端 <input type="date"> 無法正確顯示
  dateStrings: true,
  // TINYINT(1) 欄位（如 active、isPaid…）自動轉為 JS boolean，避免前端收到 0/1 數字；
  // DECIMAL 欄位（天數、金額）自動轉為 JS number，避免前端收到字串
  typeCast: (field, next) => {
    if (field.type === 'TINY' && field.length === 1) {
      return field.string() === '1';
    }
    if (field.type === 'NEWDECIMAL' || field.type === 'DECIMAL') {
      const value = field.string();
      return value === null ? null : parseFloat(value);
    }
    return next();
  },
});

// 請假證明文件（如訃聞、診斷證明）上傳設定：存在容器內的 uploads 目錄，
// docker-compose 會掛一個獨立 volume 讓檔案不會隨容器重建而消失
// 以此檔案所在目錄為基準，不受執行時的工作目錄影響（Docker 內是 /app/uploads，
// 本機用 npm run server 執行時則是 server/uploads）；用 fileURLToPath 而非
// URL.pathname 是因為路徑含空白等字元時 .pathname 只會回傳未解碼的 %20
const UPLOAD_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'uploads', 'leave-attachments');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const ALLOWED_ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

const uploadAttachment = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_ATTACHMENT_TYPES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('僅允許上傳 JPG/PNG/WEBP 圖片或 PDF 檔案'));
    }
  },
});

// 考勤／請假紀錄匯入檔只需要解析內容存進資料庫，不用留存原始檔案，用記憶體儲存即可
const uploadImportFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

// 依勞基法第 38 條計算特休天數（以到職日與基準日的年資試算）
function calculateAnnualLeaveDays(joinDate, asOfDate = new Date()) {
  const start = new Date(joinDate);
  const years = (asOfDate.getTime() - start.getTime()) / (1000 * 60 * 60 * 24 * 365.25);

  if (years < 0.5) return 0;
  if (years < 1) return 3;
  const fullYears = Math.floor(years);
  if (fullYears < 2) return 7;
  if (fullYears < 3) return 10;
  if (fullYears < 5) return 14;
  if (fullYears < 10) return 15;
  return Math.min(15 + (fullYears - 10), 30);
}

// 建立或同步員工的登入帳號：登入帳號使用員工的 email，employee_id 綁定員工編號，
// 密碼為隨機臨時密碼。resetPassword=true 時重設既有帳號的密碼
// 回傳這次產生的臨時密碼（新建帳號或重設時）；只是同步 Email 則回傳 null
async function syncEmployeeAccount(employeeId, email, { resetPassword = false } = {}) {
  const [existingRows] = await pool.execute('SELECT id FROM users WHERE employee_id = ?', [employeeId]);

  if (existingRows.length === 0) {
    const temporaryPassword = randomPassword();
    await pool.execute(
      `INSERT INTO users (username, password_hash, role, employee_id, active, mustChangePassword) VALUES (?, ?, 'employee', ?, TRUE, TRUE)`,
      [email, await bcrypt.hash(temporaryPassword, 10), employeeId]
    );
    return temporaryPassword;
  }

  if (resetPassword) {
    const temporaryPassword = randomPassword();
    await pool.execute(
      'UPDATE users SET username = ?, password_hash = ?, active = TRUE, mustChangePassword = TRUE WHERE employee_id = ?',
      [email, await bcrypt.hash(temporaryPassword, 10), employeeId]
    );
    return temporaryPassword;
  }

  await pool.execute('UPDATE users SET username = ? WHERE employee_id = ?', [email, employeeId]);
  return null;
}

function addOneYear(dateStr) {
  const d = new Date(dateStr);
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

function addMonths(dateStr, months) {
  const d = new Date(dateStr);
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

// 依勞基法第 32-1 條，補休時數以「勞工工作之時數」計算，即加班 1 小時換
// 補休 1 小時（1:1），這是法定最低標準，不套用加班費的加成倍率；雇主如願
// 從優（例如比照加班費倍率）給予補休，屬於勞雇雙方另外約定的範圍
function calculateCompHours(hours) {
  return Math.round(hours * 10) / 10;
}

// 中午午休時段固定為 12:00–13:00（如貴公司午休時間不同，請修改這兩個常數）
const LUNCH_BREAK_START_MINUTES = 12 * 60;
const LUNCH_BREAK_END_MINUTES = 13 * 60;

// 計算同一天內 startTime~endTime 的實際工時，自動扣除與中午午休時段重疊的部分；
// 用於加班申請時數與補休請假時數的計算，避免時段橫跨午休時把午休也算成工時/請假
function calculateWorkingHours(startTime, endTime) {
  const toMinutes = (t) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  const startMinutes = toMinutes(startTime);
  const endMinutes = toMinutes(endTime);
  const totalMinutes = endMinutes - startMinutes;
  const overlapStart = Math.max(startMinutes, LUNCH_BREAK_START_MINUTES);
  const overlapEnd = Math.min(endMinutes, LUNCH_BREAK_END_MINUTES);
  const lunchOverlapMinutes = Math.max(0, overlapEnd - overlapStart);
  return (totalMinutes - lunchOverlapMinutes) / 60;
}

// 依到期日由近到遠依序扣抵補休額度；額度不足會丟出錯誤，呼叫端需在此之前
// 就先檢查總剩餘時數，避免扣到一半才失敗造成資料不一致
async function allocateCompHours(pool, employeeId, hours, leaveApplicationId) {
  const [grants] = await pool.execute(
    `SELECT id, hours, usedHours FROM comp_time_grants
     WHERE employeeId = ? AND settledAt IS NULL AND deadline >= CURDATE() AND hours > usedHours
     ORDER BY deadline ASC, id ASC`,
    [employeeId]
  );
  let remaining = hours;
  for (const grant of grants) {
    if (remaining <= 0.001) break;
    const available = grant.hours - grant.usedHours;
    const take = Math.min(available, remaining);
    if (take <= 0) continue;
    await pool.execute('UPDATE comp_time_grants SET usedHours = usedHours + ? WHERE id = ?', [take, grant.id]);
    await pool.execute('INSERT INTO comp_time_usages (grantId, leaveApplicationId, hours) VALUES (?, ?, ?)', [grant.id, leaveApplicationId, take]);
    remaining -= take;
  }
  if (remaining > 0.001) {
    throw new Error('INSUFFICIENT_COMP_HOURS');
  }
}

async function releaseCompHours(pool, leaveApplicationId) {
  const [usages] = await pool.execute('SELECT id, grantId, hours FROM comp_time_usages WHERE leaveApplicationId = ?', [leaveApplicationId]);
  for (const usage of usages) {
    await pool.execute('UPDATE comp_time_grants SET usedHours = GREATEST(0, usedHours - ?) WHERE id = ?', [usage.hours, usage.grantId]);
  }
  await pool.execute('DELETE FROM comp_time_usages WHERE leaveApplicationId = ?', [leaveApplicationId]);
}

// 計算某個特休週年期間應發放的天數：以該期間結束前一刻的年資判定，
// 這樣第一年到職滿 6 個月時自然會對應到 3 天、滿 1 年對應到 7 天…以此類推
function computePeriodGrant(joinDate, periodEnd) {
  const justBeforeEnd = new Date(new Date(periodEnd).getTime() - 24 * 60 * 60 * 1000);
  return calculateAnnualLeaveDays(joinDate, justBeforeEnd);
}

// 從到職日逐年往前推算，找出「今天」所落在的那一個特休週年區間。
// 用於新增員工時：不管到職日是今天還是很多年前，都會直接對應到目前
// 這一期，而不是每次都從到職日起算的第一年開始
function findCurrentPeriod(joinDate) {
  const today = taipeiNow().date; // 以台北時間的「今天」判斷，不用 UTC（凌晨 0~8 點 UTC 日期還是昨天）
  let periodStart = joinDate;
  let periodEnd = addOneYear(periodStart);
  while (periodEnd <= today) {
    periodStart = periodEnd;
    periodEnd = addOneYear(periodStart);
  }
  return { periodStart, periodEnd };
}

// 檢查「上期遞延天數」：必須是 0～30 的數字（遞延最多就是上一期發放的天數，法定最多 30 天），
// 而且員工必須已經過了第一個週年日——還在到職第一期的人沒有「上一期」可以遞延
function validateInitialCarriedIn(joinDate, rawValue) {
  const days = Number(rawValue) || 0;
  if (days === 0) return 0;
  if (days < 0 || days > 30) {
    throw new Error('上期遞延天數必須介於 0 到 30 之間');
  }
  const { periodStart } = findCurrentPeriod(joinDate);
  if (periodStart === joinDate) {
    throw new Error('到職尚未滿一年，沒有上一期特休可以遞延，上期遞延天數請填 0 或留空');
  }
  return days;
}

// 取得員工目前尚未結算的特休週年期間；若不存在（新員工）則建立第一期
// initialUsedDays、initialCarriedInDays 僅在建立第一期時使用，讓系統上線時導入既有員工可登記
// 該員工在此之前已經休掉的天數、以及上一期遞延進來的天數（遞延天數須在本期休完，否則結算時折現），
// 避免顯示成完全沒用過、或漏掉遞延額度
async function getOrCreateActivePeriod(employeeId, joinDate, initialUsedDays = 0, initialCarriedInDays = 0) {
  const [rows] = await pool.execute(
    'SELECT * FROM leave_periods WHERE employeeId = ? AND settledAt IS NULL ORDER BY periodStart DESC LIMIT 1',
    [employeeId]
  );
  if (rows[0]) {
    return rows[0];
  }

  const { periodStart, periodEnd } = findCurrentPeriod(joinDate);
  const grantedDays = computePeriodGrant(joinDate, periodEnd);

  const [result] = await pool.execute(
    'INSERT INTO leave_periods (employeeId, periodStart, periodEnd, grantedDays, carriedInDays, usedDays) VALUES (?, ?, ?, ?, ?, ?)',
    [employeeId, periodStart, periodEnd, grantedDays, initialCarriedInDays || 0, initialUsedDays || 0]
  );
  const [newRows] = await pool.execute('SELECT * FROM leave_periods WHERE id = ?', [result.insertId]);
  return newRows[0];
}

// 出勤制度只接受 fixed／rotating，其他（含空字串）視為「使用公司預設」(NULL)
function normalizeScheduleMode(value) {
  return value === 'fixed' || value === 'rotating' ? value : null;
}

// 新增一位員工：建立員工紀錄、第一期特休週年紀錄、假別餘額預設值、登入帳號。
// 供單筆新增（POST /employees）與批次匯入（POST /employees/import）共用
// 直屬主管：空字串代表清除；不能是自己，也不能互相指定成循環
async function setManager(employeeId, managerEmployeeId) {
  const value = managerEmployeeId || null;
  if (value) {
    const seen = new Set([employeeId]);
    for (let current = value; current;) {
      if (seen.has(current)) throw new ScheduleError(400, '直屬主管不能是自己，或形成循環');
      seen.add(current);
      const [rows] = await pool.execute('SELECT managerEmployeeId FROM employees WHERE employeeId = ?', [current]);
      if (!rows[0]) {
        if (current === value) throw new ScheduleError(400, '找不到指定的直屬主管');
        break;
      }
      current = rows[0].managerEmployeeId;
    }
  }
  await pool.execute('UPDATE employees SET managerEmployeeId = ? WHERE employeeId = ?', [value, employeeId]);
}

async function createEmployeeRecord(data, { canSetSalary = false, changedBy = null } = {}) {
  const { name, employeeId, department, position, email, phone, joinDate, active, address, notes, monthlySalary, gender, attendanceAccount, initialAnnualLeaveUsed, initialCarriedInDays, scheduleMode, attendanceSource, punchIpExempt } = data;
  if (!name || !employeeId || !department || !position || !email || !joinDate) {
    throw new Error('所有必填欄位皆需填寫（姓名、員工編號、部門、職位、電子郵件、到職日）');
  }
  // 先驗證，避免員工已寫入、特休期建立卻失敗而留下不完整的資料
  const carriedInDays = validateInitialCarriedIn(joinDate, initialCarriedInDays);
  const workTime = canSetSalary ? parseWorkTime(data) : null; // 工時制度屬公司層級設定，只有 admin/hr 能設定

  const [result] = await pool.execute(
    'INSERT INTO employees (name, employeeId, department, position, email, phone, joinDate, active, address, notes, monthlySalary, gender, attendanceAccount, scheduleMode, attendanceSource, punchIpExempt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [name, employeeId, department, position, email, phone || null, joinDate, active !== undefined ? active : true, address || null, notes || null, (canSetSalary && monthlySalary) || null, gender || null, attendanceAccount || null, normalizeScheduleMode(scheduleMode), attendanceSource === 'system' ? 'system' : attendanceSource === 'none' ? 'none' : attendanceSource === 'door' ? 'door' : 'import', !!punchIpExempt]
  );
  if (canSetSalary && data.excludeFromPayroll !== undefined) await pool.execute('UPDATE employees SET excludeFromPayroll = ? WHERE employeeId = ?', [!!data.excludeFromPayroll, employeeId]); // 只有 admin/hr 能設定
  if (attendanceSource === 'system') await pool.execute('UPDATE employees SET attendanceSourceSince = ? WHERE employeeId = ?', [/^\d{4}-\d{2}-\d{2}$/.test(String(data.attendanceSourceSince || '')) ? data.attendanceSourceSince : joinDate, employeeId]);

  if (workTime) {
    await pool.execute('UPDATE employees SET workTimeMode = ?, workTimeCycleStart = ? WHERE id = ?', [workTime.mode, workTime.cycleStart, result.insertId]);
  }

  if (canSetSalary && monthlySalary) {
    // 新進員工的第一筆薪資紀錄，生效日取到職日
    await recordSalaryChange(pool, employeeId, Number(monthlySalary), joinDate, changedBy, '新增員工時登錄');
  }
  await getOrCreateActivePeriod(employeeId, joinDate, Number(initialAnnualLeaveUsed) || 0, carriedInDays);
  await pool.execute('INSERT INTO leave_balances (employeeId) VALUES (?)', [employeeId]);
  if (canSetSalary && data.managerEmployeeId) await setManager(employeeId, data.managerEmployeeId);
  const issuedPassword = await syncEmployeeAccount(employeeId, email);
  const temporaryPassword = (await ssoOnlyActive()) ? null : issuedPassword;   // 僅單一登入時員工不需要密碼，不顯示臨時密碼

  await generateOnboardingForNewEmployee(pool, employeeId, joinDate); // 最近到職的依範本產生到職清單（失敗不影響新增）
  const [newEmployee] = await pool.execute('SELECT * FROM employees WHERE id = ?', [result.insertId]);
  return { ...newEmployee[0], temporaryPassword };
}

// 解析批次匯入員工的 CSV：欄位以標題關鍵字辨識，允許欄位順序調整、只填必要欄位
function parseCsvWorkTime(modeText, cycleStart) {
  const mode = modeText.trim();
  if (!mode) return {};
  const lower = mode.toLowerCase();
  const workTimeMode = ['二週變形', '二週變形工時', '二週', '2週變形', 'flex2w'].includes(lower) ? 'flex2w'
    : ['四週變形', '四週變形工時', '四週', '4週變形', 'flex4w'].includes(lower) ? 'flex4w'
    : ['八週變形', '八週變形工時', '八週', '8週變形', 'flex8w'].includes(lower) ? 'flex8w'
    : ['一般', '一般工時', 'standard'].includes(lower) ? 'standard' : mode;
  return { workTimeMode, workTimeCycleStart: cycleStart || undefined };
}

function parseEmployeeCsv(csvText) {
  const lines = csvText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return [];

  const splitRow = (line) => line.split(',').map((cell) => cell.trim().replace(/^"|"$/g, ''));
  const header = splitRow(lines[0]);
  const findColumn = (keywords) => header.findIndex((col) => keywords.some((keyword) => col.includes(keyword)));

  const columns = {
    name: findColumn(['姓名']),
    employeeId: findColumn(['員工編號', '編號']),
    department: findColumn(['部門']),
    position: findColumn(['職位']),
    email: findColumn(['電子郵件', 'Email', 'email']),
    phone: findColumn(['電話']),
    joinDate: findColumn(['到職日']),
    address: findColumn(['地址']),
    notes: findColumn(['備註']),
    monthlySalary: findColumn(['月薪']),
    gender: findColumn(['性別']),
    attendanceAccount: findColumn(['考勤帳號', '打卡帳號']),
    initialAnnualLeaveUsed: findColumn(['已用特休', '特休已用']),
    initialCarriedInDays: findColumn(['上期遞延', '遞延特休', '遞延']),
    scheduleMode: findColumn(['出勤制度', '排班制']),
    workTimeMode: findColumn(['工時制度', '變形工時']),
    workTimeCycleStart: findColumn(['週期起算', '週期起始', '周期起算']),
  };

  if (columns.name === -1 || columns.employeeId === -1 || columns.department === -1 ||
      columns.position === -1 || columns.email === -1 || columns.joinDate === -1) {
    throw new Error('CSV 標題列需包含：姓名、員工編號、部門、職位、電子郵件、到職日');
  }

  const normalizeDate = (raw) => (raw ? raw.replace(/\//g, '-') : '');
  const pick = (cells, key) => (columns[key] === -1 ? '' : (cells[columns[key]] || ''));
  const normalizeGender = (raw) => {
    const value = (raw || '').trim().toLowerCase();
    if (['男', 'm', 'male'].includes(value)) return 'male';
    if (['女', 'f', 'female'].includes(value)) return 'female';
    return null;
  };

  return lines.slice(1).map((line) => {
    const cells = splitRow(line);
    return {
      name: pick(cells, 'name'),
      employeeId: pick(cells, 'employeeId'),
      department: pick(cells, 'department'),
      position: pick(cells, 'position'),
      email: pick(cells, 'email'),
      phone: pick(cells, 'phone') || null,
      joinDate: normalizeDate(pick(cells, 'joinDate')),
      address: pick(cells, 'address') || null,
      notes: pick(cells, 'notes') || null,
      monthlySalary: pick(cells, 'monthlySalary') || null,
      gender: normalizeGender(pick(cells, 'gender')),
      attendanceAccount: pick(cells, 'attendanceAccount') || null,
      initialAnnualLeaveUsed: pick(cells, 'initialAnnualLeaveUsed') || 0,
      initialCarriedInDays: pick(cells, 'initialCarriedInDays') || 0,
      scheduleMode: ['排班制', '排班', 'rotating'].includes(pick(cells, 'scheduleMode').trim()) ? 'rotating'
        : ['固定制', '固定', 'fixed'].includes(pick(cells, 'scheduleMode').trim()) ? 'fixed' : null,
      // 工時制度：空白＝不設定（一般工時）；認不得的值原樣帶入，由 parseWorkTime 回報錯誤
      ...parseCsvWorkTime(pick(cells, 'workTimeMode'), normalizeDate(pick(cells, 'workTimeCycleStart'))),
    };
  });
}

// 遲到/早退的容許誤差（分鐘），如需調整請直接改這個常數

const ATTENDANCE_LEAVE_LABELS = new Set(['特休', '事假', '病假', '生理假', '婚假', '公假', '喪假', '散步假', '補休']);
// 排班制的國定假日同樣是平移到別天排休，打卡系統若以「國定假日」標記該排休日也視為休息
const ATTENDANCE_DAY_OFF_LABELS = new Set(['休息日', '例假日', '國定假日']);

// 解析外部打卡系統匯出的考勤 .xls：每人每天佔「簽到/簽退」兩欄，橫向排一整個月。
// 檔案裡的日期標題（如「07-01」）沒有年份，由呼叫端指定要匯入的西元年。
// 同一人可能因排班設定重複出現多列（例如日班/夜班），逐日挑選當天實際有資料的那一列
function parseAttendanceXls(buffer, year) {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
  if (rows.length < 3) {
    throw new Error('考勤檔案格式不正確，找不到資料列');
  }

  const headerRow = rows[0];
  const dayColumns = [];
  for (let col = 4; col < headerRow.length; col += 2) {
    const label = String(headerRow[col] || '').trim();
    const match = label.match(/^(\d{1,2})-(\d{1,2})/);
    if (!match) continue;
    const month = match[1].padStart(2, '0');
    const day = match[2].padStart(2, '0');
    dayColumns.push({ col, date: `${year}-${month}-${day}` });
  }
  if (dayColumns.length === 0) {
    throw new Error('無法辨識日期欄位，請確認檔案格式（標題列需包含如「07-01」的日期）');
  }

  const byAccount = new Map();
  for (let r = 2; r < rows.length; r++) {
    const row = rows[r];
    const account = String(row[1] || '').trim();
    if (!account) continue;
    const shiftLabel = String(row[3] || '').trim();
    if (!byAccount.has(account)) byAccount.set(account, []);
    byAccount.get(account).push({ shiftLabel, row });
  }

  const isTime = (value) => /^\d{1,2}:\d{2}$/.test(value);
  const parseShift = (label) => {
    const match = label.match(/^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/);
    return match ? { start: match[1], end: match[2] } : { start: null, end: null };
  };

  const records = [];
  for (const [account, entries] of byAccount) {
    for (const { col, date } of dayColumns) {
      // 多列都缺卡時要保留「第一列」（該員工實際的排班列），不能被後面同樣缺卡
      // 的列覆蓋掉；只有遇到「非缺卡」的列才代表找到真正有效的資料，直接採用並停止
      let chosen = null;
      for (const entry of entries) {
        const inCell = String(entry.row[col] || '').trim();
        const outCell = String(entry.row[col + 1] || '').trim();
        if (!inCell && !outCell) continue;
        const isMissingBoth = inCell === '缺卡' && outCell === '缺卡';
        if (!chosen) {
          chosen = { entry, inCell, outCell };
        } else if (!isMissingBoth) {
          chosen = { entry, inCell, outCell };
          break;
        }
      }
      if (!chosen) continue;

      const { entry, inCell, outCell } = chosen;
      const { start: shiftStart, end: shiftEnd } = parseShift(entry.shiftLabel);

      let status = 'leave';
      let clockIn = null;
      let clockOut = null;
      let note = null;

      if (ATTENDANCE_DAY_OFF_LABELS.has(inCell)) {
        status = 'day_off';
        note = inCell;
      } else if (ATTENDANCE_LEAVE_LABELS.has(inCell)) {
        status = 'leave';
        note = inCell;
      } else if (isTime(inCell) && isTime(outCell)) {
        status = 'normal';
        clockIn = inCell;
        clockOut = outCell;
      } else if (isTime(inCell) || isTime(outCell)) {
        // 只有簽到或只有簽退：漏打卡，仍記錄有的那一筆時間供人工核對
        status = 'missing';
        clockIn = isTime(inCell) ? inCell : null;
        clockOut = isTime(outCell) ? outCell : null;
      } else if (inCell === '缺卡') {
        status = 'missing';
      } else {
        note = inCell || outCell || null;
      }

      records.push({ account, date, shiftStart, shiftEnd, clockIn, clockOut, status, note });
    }
  }

  return records;
}

// 解析外部打卡系統匯出的「請假紀錄」.xls：一列一筆請假紀錄，標題以關鍵字辨識，
// 欄位順序調整不影響解析。天數/時數/分鐘視該公司請假單位習慣，三者可能只填其中之一
function parseLeaveXls(buffer) {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
  if (rows.length < 2) {
    throw new Error('請假紀錄檔案格式不正確，找不到資料列');
  }

  const header = rows[0].map((cell) => String(cell || '').trim());
  const findColumn = (keywords) => header.findIndex((col) => keywords.some((keyword) => col.includes(keyword)));
  const columns = {
    account: findColumn(['人員帳號']),
    name: findColumn(['人員姓名']),
    leaveType: findColumn(['假別']),
    startDateTime: findColumn(['請假開始時間']),
    endDateTime: findColumn(['請假結束時間']),
    days: findColumn(['請假天數']),
    hours: findColumn(['請假時數']),
    minutes: findColumn(['請假分鐘數']),
    status: findColumn(['狀態']),
    reason: findColumn(['請假原因']),
  };
  if (columns.account === -1 || columns.leaveType === -1 || columns.startDateTime === -1 || columns.endDateTime === -1) {
    throw new Error('請假紀錄檔案標題列需包含：人員帳號、假別、請假開始時間、請假結束時間');
  }

  // 匯出檔的時間是「YYYY/MM/DD HH:MM:SS」字串，用正則手動解析成 MySQL DATETIME
  // 格式，避免用 new Date() 解讀成當地時區造成時間偏移
  const toDateTime = (raw) => {
    const value = String(raw || '').trim();
    const match = value.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (!match) return null;
    const [, y, mo, d, h = '0', mi = '0', s = '0'] = match;
    const pad = (n) => String(n).padStart(2, '0');
    return `${y}-${pad(mo)}-${pad(d)} ${pad(h)}:${pad(mi)}:${pad(s)}`;
  };
  const toNumber = (raw) => {
    const value = String(raw || '').trim();
    if (!value) return null;
    const n = Number(value);
    return Number.isNaN(n) ? null : n;
  };
  const pick = (cells, key) => (columns[key] === -1 ? '' : String(cells[columns[key]] || '').trim());

  const records = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const account = pick(cells, 'account');
    const leaveType = pick(cells, 'leaveType');
    const startDateTime = toDateTime(cells[columns.startDateTime]);
    const endDateTime = toDateTime(cells[columns.endDateTime]);
    if (!account || !leaveType || !startDateTime || !endDateTime) continue;
    records.push({
      account,
      name: pick(cells, 'name') || null,
      leaveType,
      startDateTime,
      endDateTime,
      days: toNumber(pick(cells, 'days')),
      hours: toNumber(pick(cells, 'hours')),
      minutes: toNumber(pick(cells, 'minutes')),
      status: pick(cells, 'status') || null,
      reason: pick(cells, 'reason') || null,
    });
  }
  return records;
}

// 解析政府行政機關辦公日曆表（人事行政總處開放資料）CSV，格式彈性辨識欄位
function parseHolidayCsv(csvText) {
  const lines = csvText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return [];

  const splitRow = (line) => line.split(',').map((cell) => cell.trim().replace(/^"|"$/g, ''));
  const header = splitRow(lines[0]);

  const findColumn = (keywords) =>
    header.findIndex((col) => keywords.some((keyword) => col.includes(keyword)));

  const dateIdx = findColumn(['西元日期', '日期']);
  const isHolidayIdx = findColumn(['是否放假', '放假']);
  const nameIdx = findColumn(['備註', '名稱', '說明']);

  if (dateIdx === -1) {
    throw new Error('無法辨識日期欄位，請確認 CSV 是否為人事行政總處標準格式（需包含「西元日期」欄位）');
  }

  const normalizeDate = (raw) => {
    const digitsOnly = raw.replace(/[^0-9]/g, '');
    if (digitsOnly.length !== 8) return null;
    return `${digitsOnly.slice(0, 4)}-${digitsOnly.slice(4, 6)}-${digitsOnly.slice(6, 8)}`;
  };

  const holidayValues = new Set(['是', '2', 'true', 'TRUE', '1']);

  return lines.slice(1).map((line) => {
    const cells = splitRow(line);
    const date = normalizeDate(cells[dateIdx] || '');
    const isHoliday = isHolidayIdx === -1 ? true : holidayValues.has(cells[isHolidayIdx]);
    const name = nameIdx === -1 ? null : (cells[nameIdx] || null);
    return { date, isHoliday, name };
  }).filter((row) => row.date);
}

// 健康檢查端點（公開）
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    time: new Date(),
    message: 'HRMS API Server is running',
  });
});

registerPublicHealth(app, { pool });

// 登入端點（公開）
app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: '請輸入帳號與密碼' });
    }

    // 可輸入完整 Email 或 @ 前面的簡稱；之後的鎖定、查帳號、操作紀錄都用「正式帳號名稱」（見 loginName.js）
    const loginName = await resolveLoginName(pool, username);
    const attempt = beginLoginAttempt(loginName, req.ip);
    if (attempt.blocked) {
      res.set('Retry-After', String(attempt.retryAfterSec));
      return res.status(429).json({ error: `登入失敗次數過多，請 ${Math.ceil(attempt.retryAfterSec / 60)} 分鐘後再試`, code: 'LOGIN_LOCKED' });
    }
    // 這次嘗試達到上限：密碼若仍錯誤，記一筆鎖定紀錄（之後被擋下的請求不逐筆記錄，避免灌爆紀錄）
    const logLocked = async () => {
      if (attempt.justLocked) await logAudit(pool, req, { actorUsername: String(loginName), category: 'login', action: 'login_locked', summary: '登入失敗次數過多，暫停密碼登入 15 分鐘', statusCode: 429, success: false });
    };

    const [rows] = await pool.execute(
      `SELECT u.*, e.name as employeeName, e.gender FROM users u
       LEFT JOIN employees e ON u.employee_id = e.employeeId
       WHERE u.username = ? AND u.active = TRUE`,
      [loginName]
    );
    const user = rows[0];
    if (!user) {
      await logAudit(pool, req, { actorUsername: String(loginName), category: 'login', action: 'login_failed', summary: '登入失敗：帳號不存在或已停用', statusCode: 401, success: false });
      await logLocked();
      return res.status(401).json({ error: '帳號或密碼錯誤' });
    }

    const passwordMatches = await bcrypt.compare(password, user.password_hash);
    if (!passwordMatches) {
      await logAudit(pool, req, { actorUsername: user.username, actorRole: user.role, category: 'login', action: 'login_failed', summary: '登入失敗：密碼錯誤', statusCode: 401, success: false });
      await logLocked();
      return res.status(401).json({ error: '帳號或密碼錯誤' });
    }

    // 「僅單一登入」模式：一般帳號不能用密碼登入（管理員保留當備援）。放在密碼驗證之後，才不會讓人試出哪些帳號存在
    if (!passwordAllowed(await ssoOnlyActive(), user.role)) {
      await logAudit(pool, req, { actorUsername: user.username, actorRole: user.role, category: 'login', action: 'login_failed', summary: '登入失敗：目前只允許單一登入', statusCode: 403, success: false });
      return res.status(403).json({ error: '目前只能使用單一登入（Microsoft 或 Google）登入，請改用單一登入', code: 'SSO_ONLY' });
    }
    loginSucceeded(loginName, req.ip);

    // mcp＝尚須修改密碼：這種 token 只能呼叫「查自己」與「改密碼」，其他 API 一律擋下（見 api 的 gate）
    const token = jwt.sign(
      { sub: user.id, username: user.username, role: user.role, employeeId: user.employee_id, mcp: !!user.mustChangePassword, via: 'password' },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    await logAudit(pool, req, { actorUsername: user.username, actorRole: user.role, category: 'login', action: 'login_success', summary: user.mustChangePassword ? '登入成功（須修改密碼）' : '登入成功', statusCode: 200 });
    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        employeeId: user.employee_id,
        employeeName: user.employeeName || null,
        gender: user.gender || null,
        mustChangePassword: !!user.mustChangePassword,
        restrictedManager: user.role === 'manager' && (await getScope(pool, { sub: user.id, role: user.role })).limitedManager,
        department: (await getScope(pool, { sub: user.id, role: user.role })).department,
      },
    });
  } catch (error) {
    console.error('Error during login:', error);
    res.status(500).json({ error: '登入失敗', detail: error.message });
  }
});

// 瀏覽器分頁圖示：讀取是公開的（登入頁也要顯示），上傳／還原見 api 區段（admin）
app.get('/api/branding', async (req, res) => {
  try { res.json(await getBranding(pool)); } catch (error) { res.json({ hasFavicon: false, siteTitle: '', version: 0 }); }
});
app.get('/api/branding/favicon', async (req, res) => {
  try {
    const icon = await getFavicon(pool);
    if (!icon) return res.status(404).end();
    res.setHeader('Content-Type', icon.type);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    // SVG 直接開網址時不得執行其中的腳本
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(icon.data);
  } catch (error) { res.status(404).end(); }
});

// Microsoft 365（Entra ID）單一登入：不使用 client secret（細節與安全性說明見 microsoftSso.js）。
// 只需要 MS_TENANT_ID 與 MS_CLIENT_ID 兩個公開識別碼；未設定時登入頁不會顯示「使用 Microsoft 帳號登入」按鈕
const msConfig = microsoftConfig();

// 回傳前端發起登入所需的公開資訊（租戶 ID、應用程式 ID 都不是祕密）
app.get('/api/auth/microsoft/status', (req, res) => {
  res.json({ enabled: msConfig.enabled, tenantId: msConfig.enabled ? msConfig.tenantId : null, clientId: msConfig.enabled ? msConfig.clientId : null });
});

// 前端用 PKCE 向 Microsoft 換到 id_token 後送來這裡。後端不相信前端的任何說法，
// 只信任 Microsoft 簽發、並通過簽章／issuer／audience／有效期限／nonce 驗證的 id_token，
// 再用其中的信箱比對系統帳號（與一般登入相同：username 就是員工的電子郵件，找不到就拒絕，不自動建立帳號）
app.post('/api/auth/microsoft/token', async (req, res) => {
  try {
    const claims = await verifyIdToken(req.body.idToken, req.body.nonce, msConfig);
    const email = emailFromClaims(claims);
    if (!email) throw new SsoError('no_email', '此 Microsoft 帳號沒有可用的電子郵件');

    const [rows] = await pool.execute(
      'SELECT id, username, role, employee_id FROM users WHERE LOWER(username) = ? AND active = TRUE',
      [email]
    );
    const user = rows[0];
    if (!user) throw new SsoError('no_account', '找不到對應的系統帳號');

    const token = jwt.sign(
      { sub: user.id, username: user.username, role: user.role, employeeId: user.employee_id, via: 'sso' },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );
    await logAudit(pool, req, { actorUsername: user.username, actorRole: user.role, category: 'login', action: 'login_sso_success', summary: '登入成功（Microsoft 單一登入）', statusCode: 200 });
    res.json({ token });
  } catch (error) {
    if (error instanceof SsoError) {
      console.error('Microsoft SSO 失敗：', error.code, error.message);
      await logAudit(pool, req, { actorUsername: 'Microsoft SSO', category: 'login', action: 'login_sso_failed', summary: `Microsoft 單一登入失敗：${error.message}`, statusCode: 401, success: false });
      return res.status(error.code === 'not_configured' ? 503 : error.code === 'no_account' || error.code === 'no_email' ? 403 : 401).json({ error: error.message, code: error.code });
    }
    console.error('Error during Microsoft SSO:', error);
    res.status(500).json({ error: '系統發生錯誤', code: 'server_error', detail: error.message });
  }
});

// Google Workspace 單一登入：與 Microsoft 登入並存，同樣不使用 client secret（細節見 googleSso.js）。
// 需要 GOOGLE_CLIENT_ID 與 GOOGLE_HOSTED_DOMAIN（公司網域）兩個公開設定；沒設定時登入頁不會顯示 Google 登入
const gConfig = googleConfig();
const ssoAvailable = () => !!(msConfig.enabled || gConfig.enabled);
// 是否「僅單一登入」（設定開啟，且至少有一個單一登入可用）
async function ssoOnlyActive() { return isSsoOnly(pool, ssoAvailable); }

app.get('/api/auth/google/status', (req, res) => {
  res.json({ enabled: gConfig.enabled, clientId: gConfig.enabled ? gConfig.clientId : null, hostedDomain: gConfig.enabled ? gConfig.hostedDomain : null });
});

// 前端用 Google 登入元件取得 id_token 後送來這裡；驗證通過後用信箱比對系統帳號（找不到就拒絕，不自動建立帳號）
app.post('/api/auth/google/token', async (req, res) => {
  try {
    const claims = await verifyGoogleIdToken(req.body.idToken, req.body.nonce, gConfig);
    const email = String(claims.email).trim().toLowerCase();
    const [rows] = await pool.execute('SELECT id, username, role, employee_id FROM users WHERE LOWER(username) = ? AND active = TRUE', [email]);
    const user = rows[0];
    if (!user) throw new SsoError('no_account', '找不到對應的系統帳號');

    // via 與 Microsoft 登入相同（'sso'）：薪資單、備份下載的再驗證都以「30 分鐘內登入過」為準
    const token = jwt.sign(
      { sub: user.id, username: user.username, role: user.role, employeeId: user.employee_id, via: 'sso' },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );
    await logAudit(pool, req, { actorUsername: user.username, actorRole: user.role, category: 'login', action: 'login_sso_success', summary: '登入成功（Google 單一登入）', statusCode: 200 });
    res.json({ token });
  } catch (error) {
    if (error instanceof SsoError) {
      console.error('Google SSO 失敗：', error.code, error.message);
      await logAudit(pool, req, { actorUsername: 'Google SSO', category: 'login', action: 'login_sso_failed', summary: `Google 單一登入失敗：${error.message}`, statusCode: 401, success: false });
      const forbidden = ['no_account', 'no_email', 'wrong_domain', 'email_not_verified'];
      return res.status(error.code === 'not_configured' ? 503 : forbidden.includes(error.code) ? 403 : 401).json({ error: error.message, code: error.code });
    }
    console.error('Error during Google SSO:', error);
    res.status(500).json({ error: '系統發生錯誤', code: 'server_error', detail: error.message });
  }
});

// 驗證 JWT 的中介軟體
// 角色與啟用狀態以資料庫目前的值為準（見 accounts.js），被降權或停用的人立即生效，不必等 token 過期
async function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const [scheme, token] = authHeader.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: '未登入或憑證無效' });
  }

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch (error) {
    return res.status(401).json({ error: '登入已過期，請重新登入' });
  }

  try {
    const state = await getAccountState(pool, payload.sub);
    if (!state || !state.active) {
      return res.status(401).json({ error: '帳號已停用或不存在，請洽管理員', code: 'ACCOUNT_DISABLED' });
    }
    req.user = { ...payload, role: state.role };
    recordActivity(pool, req.user, req.ip, req.originalUrl);
    next();
  } catch (error) {
    console.error('Error checking account state:', error);
    res.status(500).json({ error: '系統發生錯誤', detail: error.message });
  }
}

// admin/hr/manager 三種角色視為「人資/主管」，可管理全公司資料；
// employee 角色僅能存取與自己相關的資料（由各路由自行過濾／覆寫 employeeId）
const STAFF_ROLES = ['admin', 'hr', 'manager'];

function requireRole(...roles) {
  const middleware = (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: '權限不足' });
    }
    next();
  };
  middleware.roles = roles;   // 供「權限覆蓋測試」列出每支路由允許哪些角色（見 permissions.js 的 coverage）
  return middleware;
}

// 薪資與折現金額屬敏感資料：只有 admin/hr 看得到、能修改。
// 主管（manager）雖可管理員工與請假，但不應看到或改動任何人的薪資。
// 這裡在 API 出口統一把薪資相關欄位移除（而不是只靠各路由或前端隱藏），
// 之後新增的路由即使 SELECT * 也不會漏出去
const SALARY_ROLES = ['admin', 'hr'];
// 非 admin／hr 的回應一律移除這些欄位：金額，以及「不列入薪資計算」這種會透露誰不算薪資（例如老闆）的旗標
const SALARY_FIELDS = new Set(['monthlySalary', 'cashOutAmount', 'excludeFromPayroll']);
const SALARY_DENIED = '主管不能設定或修改薪資';
// 非 admin／hr 的人送來任何月薪數值，一律明確拒絕（403），而不是悄悄忽略；
// 一般表單對這些角色隱藏月薪欄位，所以正常操作不會送到這裡
const hasSalaryInput = (user, body) => !SALARY_ROLES.includes(user.role)
  && body && body.monthlySalary !== undefined && body.monthlySalary !== null && String(body.monthlySalary).trim() !== '' && Number(body.monthlySalary) !== 0;
const denySalaryInput = (res) => res.status(403).json({ error: SALARY_DENIED, code: 'FORBIDDEN' });

function stripSalaryFields(value) {
  if (Array.isArray(value)) return value.map(stripSalaryFields);
  if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
    const result = {};
    for (const [key, inner] of Object.entries(value)) {
      if (!SALARY_FIELDS.has(key)) result[key] = stripSalaryFields(inner);
    }
    return result;
  }
  return value;
}

// 以下路由皆須登入
const api = express.Router();
api.use(authMiddleware);
// 管理端人員的「我的入口」：查詢時帶 X-Self-View，本次請求就以一般員工身分處理，
// 沿用所有「員工只看得到自己」的規則。只會降低權限，不會增加
api.use((req, res, next) => {
  if (req.method !== 'GET' || req.headers['x-self-view'] !== '1' || req.user.role === 'employee') return next();
  if (!req.user.employeeId) return res.status(403).json({ error: '這個帳號沒有對應的員工資料' });
  req.user = { ...req.user, role: 'employee', realRole: req.user.role };
  next();
});
api.use(createPermissionGate(pool));   // 管理員在「權限對照表」收回的功能（只能收回、不能放寬）
api.use(auditMiddleware(pool));
// 帳號被標記「必須先改密碼」時，只放行查自己與改密碼
api.use((req, res, next) => {
  if (req.user.mcp && !['/auth/me', '/auth/change-password'].includes(req.path)) {
    return res.status(403).json({ error: '請先修改密碼後再使用系統', code: 'PASSWORD_CHANGE_REQUIRED' });
  }
  next();
});
api.use((req, res, next) => {
  if (!SALARY_ROLES.includes(req.user.role)) {
    const originalJson = res.json.bind(res);
    res.json = (body) => originalJson(stripSalaryFields(body));
  }
  next();
});

// 受限主管的查詢結果只保留同部門員工
api.use(departmentFilter(pool));

// 簽核引擎：appliers 是「全部關卡通過（或退回）後」實際要做的資料處理
const approvals = createApprovalEngine({
  pool,
  notifyPending: (kind, id) => notifyPending(pool, kind, id),
  notifyResult: (kind, id, approver) => notifyResult(pool, kind, id, approver),
  cancelNotice: (kind, id) => cancelNotice(pool, kind, id),
  appliers: {
    leave: applyLeaveStatus,
    overtime: applyOvertimeStatus,
    correction: (id, input, { user }) => reviewCorrectionRequest(pool, id, user.username, { action: input.status === 'approved' ? 'approve' : 'reject', note: input.reviewNote }),
    outing: (id, input, { user }) => reviewOutingRequest(pool, id, user.username, { action: input.status === 'approved' ? 'approve' : 'reject', note: input.reviewNote }),
  },
});
approvals.registerRoutes(api, { requireRole });
setFlowApprovers(approvals.pendingApprovers);

registerAccountRoutes(api, { pool, requireRole, passwordAllowedFor: async (role) => passwordAllowed(await ssoOnlyActive(), role) });
registerApprovalRoutes(api, { pool, requireRole });
registerBackupRoutes(api, { pool, requireRole });
registerActivityRoutes(api, { pool, requireRole });
registerAuditRoutes(api, { pool, requireRole });

api.get('/auth/me', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT u.id, u.username, u.role, u.employee_id, u.mustChangePassword, e.name as employeeName, e.gender
       FROM users u
       LEFT JOIN employees e ON u.employee_id = e.employeeId
       WHERE u.id = ?`,
      [req.user.sub]
    );
    const user = rows[0];
    if (!user) {
      return res.status(401).json({ error: '帳號不存在' });
    }
    const restrictedManager = req.user.role === 'manager' && (await getScope(pool, req.user)).limitedManager;
    res.json({
      user: {
        restrictedManager,
        department: (await getScope(pool, req.user)).department,
        id: user.id,
        username: user.username,
        role: user.role,
        employeeId: user.employee_id,
        employeeName: user.employeeName || null,
        gender: user.gender || null,
        mustChangePassword: !!user.mustChangePassword,
      },
    });
  } catch (error) {
    console.error('Error fetching current user:', error);
    res.status(500).json({ error: '獲取使用者資料失敗', detail: error.message });
  }
});

// 任何登入者皆可自行修改密碼（需先驗證目前密碼）
api.put('/auth/change-password', async (req, res) => {
  try {
    if (!passwordAllowed(await ssoOnlyActive(), req.user.role)) return res.status(403).json({ error: '目前只能使用單一登入，不需要也不能修改密碼', code: 'SSO_ONLY' });
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: '請輸入目前密碼與新密碼' });
    }
    if (String(newPassword).length < 8) {
      return res.status(400).json({ error: '新密碼長度至少 8 碼' });
    }
    if (newPassword === currentPassword) {
      return res.status(400).json({ error: '新密碼不能與目前密碼相同' });
    }

    const [rows] = await pool.execute('SELECT id, username, role, employee_id, password_hash FROM users WHERE id = ?', [req.user.sub]);
    const user = rows[0];
    if (!user) {
      return res.status(401).json({ error: '帳號不存在' });
    }
    // 員工編號很容易被別人知道，不能拿來當密碼
    if (user.employee_id && newPassword === user.employee_id) {
      return res.status(400).json({ error: '新密碼不能使用員工編號' });
    }

    const passwordMatches = await bcrypt.compare(currentPassword, user.password_hash);
    if (!passwordMatches) {
      return res.status(401).json({ error: '目前密碼不正確' });
    }

    const newPasswordHash = await bcrypt.hash(newPassword, 10);
    await pool.execute('UPDATE users SET password_hash = ?, mustChangePassword = FALSE WHERE id = ?', [newPasswordHash, req.user.sub]);

    // 核發不帶「必須改密碼」標記的新 token，讓前端換掉舊的
    const token = jwt.sign(
      { sub: user.id, username: user.username, role: user.role, employeeId: user.employee_id, mcp: false, via: req.user.via ?? 'password' },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );
    res.json({ message: '密碼已更新', token });
  } catch (error) {
    console.error('Error changing password:', error);
    res.status(500).json({ error: '修改密碼失敗', detail: error.message });
  }
});

// 系統設定 API 路由（僅 admin，內含 SMTP 密碼/OAuth 密鑰等敏感資訊）

// 回傳目前的通知設定；密碼/密鑰類欄位不直接回傳明文，只回傳「是否已設定」，
// 前端留空送出代表「維持原值不變」，非空字串才會覆蓋
api.get('/settings/notifications', requireRole('admin'), async (req, res) => {
  try {
    const settings = await getNotificationSettings(pool);
    res.json({
      channel: settings.channel,
      notifyIndividuals: !!settings.notify_individuals,
      mailProvider: settings.mail_provider === 'graph' ? 'graph' : 'smtp',
      graphTenantId: settings.graph_tenant_id,
      graphClientId: settings.graph_client_id,
      graphSender: settings.graph_sender,
      hasGraphClientSecret: !!settings.graph_client_secret,
      smtpHost: settings.smtp_host,
      smtpPort: settings.smtp_port,
      smtpSecure: settings.smtp_secure,
      smtpAllowSelfSignedCert: !!settings.smtp_allow_self_signed_cert,
      smtpFrom: settings.smtp_from,
      notificationToEmails: settings.notification_to_emails,
      smtpAuthMethod: settings.smtp_auth_method,
      smtpUser: settings.smtp_user,
      smtpOauthUser: settings.smtp_oauth_user,
      smtpOauthClientId: settings.smtp_oauth_client_id,
      hasSmtpPassword: !!settings.smtp_password,
      hasSmtpOauthClientSecret: !!settings.smtp_oauth_client_secret,
      hasSmtpOauthRefreshToken: !!settings.smtp_oauth_refresh_token,
      hasTeamsWebhookUrl: !!settings.teams_webhook_url,
    });
  } catch (error) {
    console.error('Error fetching notification settings:', error);
    res.status(500).json({ error: '獲取通知設定失敗', detail: error.message });
  }
});

api.put('/settings/notifications', requireRole('admin'), async (req, res) => {
  try {
    const current = await getNotificationSettings(pool);
    const body = req.body;
    const keep = (newValue, oldValue) => (newValue ? newValue : oldValue);
    const graph = body.mailProvider === 'graph';
    const graphSecret = keep(body.graphClientSecret, current.graph_client_secret);
    if (graph) {
      if (!/^[\w.-]{3,100}$/.test(String(body.graphTenantId ?? '').trim()) || !/^[\w.-]{3,100}$/.test(String(body.graphClientId ?? '').trim())) return res.status(400).json({ error: '請填寫正確的租用戶 ID 與用戶端 ID' });
      if (!graphSecret) return res.status(400).json({ error: '請填寫用戶端密碼' });
      if (!/^[^\s@,;]+@[^\s@,;]+$/.test(String(body.graphSender ?? '').trim())) return res.status(400).json({ error: '請填寫正確的寄件信箱' });
    }
    if (body.notifyIndividuals && !graph && !body.smtpHost) {
      return res.status(400).json({ error: '寄送個人通知需要先填寫 SMTP 主機' });
    }

    await pool.execute(
      `UPDATE notification_settings SET
        channel = ?, smtp_host = ?, smtp_port = ?, smtp_secure = ?, smtp_allow_self_signed_cert = ?, smtp_from = ?,
        notification_to_emails = ?, smtp_auth_method = ?, smtp_user = ?, smtp_password = ?,
        smtp_oauth_user = ?, smtp_oauth_client_id = ?, smtp_oauth_client_secret = ?,
        smtp_oauth_refresh_token = ?, teams_webhook_url = ?, notify_individuals = ?,
        mail_provider = ?, graph_tenant_id = ?, graph_client_id = ?, graph_client_secret = ?, graph_sender = ?
       WHERE id = 1`,
      [
        body.channel || 'none',
        body.smtpHost || null,
        body.smtpPort ? Number(body.smtpPort) : null,
        !!body.smtpSecure,
        !!body.smtpAllowSelfSignedCert,
        body.smtpFrom || null,
        body.notificationToEmails || null,
        body.smtpAuthMethod || 'basic',
        body.smtpUser || null,
        keep(body.smtpPassword, current.smtp_password),
        body.smtpOauthUser || null,
        body.smtpOauthClientId || null,
        keep(body.smtpOauthClientSecret, current.smtp_oauth_client_secret),
        keep(body.smtpOauthRefreshToken, current.smtp_oauth_refresh_token),
        keep(body.teamsWebhookUrl, current.teams_webhook_url),
        !!body.notifyIndividuals,
        graph ? 'graph' : 'smtp',
        body.graphTenantId ? String(body.graphTenantId).trim() : null,
        body.graphClientId ? String(body.graphClientId).trim() : null,
        graphSecret,
        body.graphSender ? String(body.graphSender).trim() : null,
      ]
    );
    clearGraphTokens();

    res.json({ message: '通知設定已儲存' });
  } catch (error) {
    console.error('Error updating notification settings:', error);
    res.status(500).json({ error: '儲存通知設定失敗', detail: error.message });
  }
});

api.post('/settings/notifications/test', requireRole('admin'), async (req, res) => {
  try {
    await sendTestNotification(pool);
    res.json({ message: '測試通知已送出，請確認是否收到' });
  } catch (error) {
    console.error('Error sending test notification:', error);
    res.status(400).json({ error: '測試通知發送失敗', detail: error.message });
  }
});

// 部門 API 路由（僅 HR/主管可管理）

api.get('/departments', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    // employeeCount 即時從 employees 表計算在職人數，不使用 departments 表裡從未被維護過的靜態欄位
    const [rows] = await pool.execute(`
      SELECT
        d.id, d.name, d.leadName, d.parentId, d.description, d.created_at, d.updated_at,
        parent.name as parentName,
        IFNULL(emp_counts.count, 0) as employeeCount
      FROM departments d
      LEFT JOIN departments parent ON d.parentId = parent.id
      LEFT JOIN (
        SELECT department, COUNT(*) as count FROM employees WHERE active = TRUE GROUP BY department
      ) emp_counts ON emp_counts.department = d.name
      ORDER BY d.parentId IS NULL DESC, d.id
    `);
    res.json(rows);
  } catch (error) {
    console.error('Error fetching departments:', error);
    res.status(500).json({ error: '獲取部門資料失敗', detail: error.message });
  }
});

api.post('/departments', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const { name, leadName, parentId, description } = req.body;
    if (!name || !leadName) {
      return res.status(400).json({ error: '部門名稱與主管名稱為必填' });
    }
    const [result] = await pool.execute(
      'INSERT INTO departments (name, leadName, parentId, description, employeeCount) VALUES (?, ?, ?, ?, 0)',
      [name, leadName, parentId || null, description || null]
    );
    const [newDept] = await pool.execute('SELECT * FROM departments WHERE id = ?', [result.insertId]);
    res.json(newDept[0]);
  } catch (error) {
    console.error('Error creating department:', error);
    res.status(500).json({ error: '新增部門失敗', detail: error.message });
  }
});

api.put('/departments/:id', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const { id } = req.params;
    const { name, leadName, parentId, description } = req.body;

    // 員工的部門欄位是用名稱比對（不是外鍵），改名前先記下舊名稱，
    // 改名後要一併更新所有原本歸屬此部門的員工，否則他們會跟部門表脫鉤
    const [beforeRows] = await pool.execute('SELECT name FROM departments WHERE id = ?', [id]);
    const oldName = beforeRows[0]?.name;

    await pool.execute(
      'UPDATE departments SET name = ?, leadName = ?, parentId = ?, description = ? WHERE id = ?',
      [name, leadName, parentId || null, description || '', id]
    );

    if (oldName && oldName !== name) {
      await pool.execute('UPDATE employees SET department = ? WHERE department = ?', [name, oldName]);
    }

    const [updatedDept] = await pool.execute('SELECT * FROM departments WHERE id = ?', [id]);
    res.json(updatedDept[0]);
  } catch (error) {
    console.error('Error updating department:', error);
    res.status(500).json({ error: '更新部門失敗', detail: error.message });
  }
});

api.delete('/departments/:id', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const { id } = req.params;
    await pool.execute('DELETE FROM departments WHERE id = ?', [id]);
    res.json({ message: '部門刪除成功' });
  } catch (error) {
    console.error('Error deleting department:', error);
    res.status(500).json({ error: '刪除部門失敗', detail: error.message });
  }
});

// 員工 API 路由（僅 HR/主管可管理；員工本人請至自助服務端點）

api.get('/employees', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const [rows] = await pool.execute('SELECT * FROM employees ORDER BY id');
    const result = await annotateManageable(pool, req.user, rows);
    // 人資與管理員：附上目前生效的薪資與投保摘要，列表直接顯示「投保資料是否完整」（主管看不到，欄位在出口統一移除薪資）
    if (SALARY_ROLES.includes(req.user.role)) {
      const [comps] = await pool.execute(
        `SELECT c.employeeId, c.effectiveDate, c.monthlySalary, c.laborInsuredSalary, c.healthInsuredSalary, c.pensionWage
         FROM employee_compensation c
         JOIN (SELECT employeeId, MAX(effectiveDate) AS d FROM employee_compensation WHERE effectiveDate <= CURDATE() GROUP BY employeeId) m
           ON m.employeeId = c.employeeId AND m.d = c.effectiveDate`
      );
      const byId = new Map(comps.map((c) => [c.employeeId, c]));
      for (const row of result) {
        const c = byId.get(row.employeeId);
        row.compSummary = c
          ? { status: c.laborInsuredSalary == null || c.healthInsuredSalary == null || c.pensionWage == null ? 'incomplete' : 'ok',
              effectiveDate: c.effectiveDate, monthlySalary: Number(c.monthlySalary),
              laborInsuredSalary: c.laborInsuredSalary == null ? null : Number(c.laborInsuredSalary),
              healthInsuredSalary: c.healthInsuredSalary == null ? null : Number(c.healthInsuredSalary),
              pensionWage: c.pensionWage == null ? null : Number(c.pensionWage) }
          : { status: 'none' };
      }
    }
    res.json(result);
  } catch (error) {
    console.error('Error fetching employees:', error);
    res.status(500).json({ error: '獲取員工資料失敗', detail: error.message });
  }
});

api.post('/employees', requireRole(...STAFF_ROLES), async (req, res) => {
  if (hasSalaryInput(req.user, req.body)) return denySalaryInput(res);
  try {
    if (req.user.role === 'manager') {
      const scope = await getScope(pool, req.user);
      if (scope.limitedManager && (!scope.department || req.body.department !== scope.department)) {
        throw new AccessError('主管只能新增自己部門的員工');
      }
    }
    const newEmployee = await createEmployeeRecord(req.body, { canSetSalary: SALARY_ROLES.includes(req.user.role), changedBy: req.user.username });
    res.json(newEmployee);
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error creating employee:', error);
    // 欄位驗證類的錯誤（必填欄位缺漏、上期遞延天數不合理）是使用者輸入問題，回 400
    const isInputError = error instanceof ScheduleError || error.message?.includes('必填') || error.message?.includes('遞延');
    res.status(isInputError ? 400 : 500).json({ error: error.message || '新增員工失敗' });
  }
});

// 批次匯入員工：CSV 標題列需含姓名/員工編號/部門/職位/電子郵件/到職日，
// 電話/地址/備註/月薪/已用特休天數為選填。逐列處理，單列失敗不影響其他列
api.post('/employees/import', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const { csv } = req.body;
    if (!csv) {
      return res.status(400).json({ error: '請提供 CSV 內容' });
    }

    const rows = parseEmployeeCsv(csv);
    if (rows.length === 0) {
      return res.status(400).json({ error: 'CSV 中沒有可匯入的員工資料' });
    }
    if (rows.some((row) => hasSalaryInput(req.user, row))) return denySalaryInput(res);

    const canSetSalary = SALARY_ROLES.includes(req.user.role);
    let created = 0;
    const failed = [];
    const credentials = [];
    for (const [index, row] of rows.entries()) {
      try {
        const employee = await createEmployeeRecord(row, { canSetSalary, changedBy: req.user.username });
        created += 1;
        if (employee.temporaryPassword) {
          credentials.push({ employeeId: employee.employeeId, name: employee.name, username: employee.email, password: employee.temporaryPassword });
        }
      } catch (rowError) {
        failed.push({ row: index + 2, employeeId: row.employeeId || '(空白)', error: rowError.message });
      }
    }

    res.json({ message: '匯入完成', created, failed, credentials });
  } catch (error) {
    console.error('Error importing employees:', error);
    res.status(400).json({ error: '批次匯入員工失敗', detail: error.message });
  }
});

api.put('/employees/:id', requireRole(...STAFF_ROLES), async (req, res) => {
  if (hasSalaryInput(req.user, req.body)) return denySalaryInput(res);
  try {
    const { id } = req.params;
    const { name, employeeId, department, position, email, phone, joinDate, active, address, notes, monthlySalary, gender, attendanceAccount, scheduleMode, attendanceSource, punchIpExempt } = req.body;

    const workTime = SALARY_ROLES.includes(req.user.role) ? parseWorkTime(req.body) : null; // 只有 admin/hr 能改工時制度
    const [beforeRows] = await pool.execute('SELECT employeeId, monthlySalary, email, department, active FROM employees WHERE id = ?', [id]);
    const previousEmployeeId = beforeRows[0]?.employeeId;
    if (previousEmployeeId) {
      const before = beforeRows[0];
      // 改 Email（登入帳號與 M365 比對依據）、員工編號或在職狀態屬敏感變更
      const sensitive = String(email ?? '').toLowerCase() !== String(before.email ?? '').toLowerCase()
        || employeeId !== previousEmployeeId || (active !== undefined && !!active !== !!before.active);
      await assertCanManageEmployee(pool, req.user, previousEmployeeId, { sensitive });
      if (req.user.role === 'manager' && department !== before.department && (await getScope(pool, req.user)).limitedManager) {
        throw new AccessError('主管不能把員工調到其他部門');
      }
    }

    // 時薪制要靠打卡算工時，不能設為免打卡
    if (attendanceSource === 'none') {
      const [[comp]] = await pool.query('SELECT payType FROM employee_compensation WHERE employeeId = ? ORDER BY effectiveDate DESC, id DESC LIMIT 1', [previousEmployeeId]);
      if (comp?.payType === 'hourly') return res.status(400).json({ error: HOURLY_NEEDS_PUNCH });
    }

    // 月薪不在這裡直接寫入：薪資以「薪資異動歷史」為準（employees.monthlySalary 只是快取）。
    // 有薪資權限的角色改了月薪，就在今天建立一筆異動紀錄並同步快取；主管送來的表單不含月薪，一律忽略。
    // 表單把月薪清空視為「不變更」，要調整請到員工的「薪資與投保」管理歷史紀錄
    await pool.execute(
      'UPDATE employees SET name = ?, employeeId = ?, department = ?, position = ?, email = ?, phone = ?, joinDate = ?, active = ?, address = ?, notes = ?, gender = ?, attendanceAccount = ?, scheduleMode = ?, attendanceSource = COALESCE(?, attendanceSource), punchIpExempt = COALESCE(?, punchIpExempt) WHERE id = ?',
      [name, employeeId, department, position, email, phone, joinDate, active, address || '', notes || '', gender || null, attendanceAccount || null, normalizeScheduleMode(scheduleMode),
        ['system', 'import', 'none', 'door'].includes(attendanceSource) ? attendanceSource : null, punchIpExempt === undefined ? null : !!punchIpExempt, id]
    );
    if (workTime) {
      await pool.execute('UPDATE employees SET workTimeMode = ?, workTimeCycleStart = ? WHERE id = ?', [workTime.mode, workTime.cycleStart, id]);
    }
    if (previousEmployeeId && !beforeRows[0].active && active) await cancelOffboardingTasks(pool, employeeId); // 復職：進行中的離職項目不再需要
    if (SALARY_ROLES.includes(req.user.role) && req.body.excludeFromPayroll !== undefined) await pool.execute('UPDATE employees SET excludeFromPayroll = ? WHERE id = ?', [!!req.body.excludeFromPayroll, id]); // 只有 admin/hr 能改
    // 出勤來源的「系統啟用日」：改用系統時預設今天（可由表單指定），改回外部匯入就清除
    if (attendanceSource === 'import' || attendanceSource === 'none' || attendanceSource === 'door') await pool.execute('UPDATE employees SET attendanceSourceSince = NULL WHERE id = ?', [id]);
    else if (attendanceSource === 'system') {
      const since = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.attendanceSourceSince || '')) ? req.body.attendanceSourceSince : null;
      await pool.execute('UPDATE employees SET attendanceSourceSince = COALESCE(?, attendanceSourceSince, CURDATE()) WHERE id = ?', [since, id]);
    }
    if (SALARY_ROLES.includes(req.user.role) && Number(monthlySalary) > 0
        && Number(monthlySalary) !== Number(beforeRows[0]?.monthlySalary || 0)) {
      const [[{ today }]] = await pool.execute('SELECT CURDATE() AS today');
      await recordSalaryChange(pool, employeeId, Number(monthlySalary), today, req.user.username, '由員工編輯表單調整');
    }

    if (previousEmployeeId && previousEmployeeId !== employeeId) {
      await pool.execute('UPDATE employees SET managerEmployeeId = ? WHERE managerEmployeeId = ?', [employeeId, previousEmployeeId]);
    }
    if (SALARY_ROLES.includes(req.user.role) && req.body.managerEmployeeId !== undefined) {
      await setManager(employeeId, req.body.managerEmployeeId);
    }

    // 同步登入帳號：email 異動時登入帳號一併更新
    if (previousEmployeeId) {
      await pool.execute(
        'UPDATE users SET username = ?, employee_id = ? WHERE employee_id = ?',
        [email, employeeId, previousEmployeeId]
      );
    }

    const [updatedEmployee] = await pool.execute('SELECT * FROM employees WHERE id = ?', [id]);
    res.json(updatedEmployee[0]);
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    if (error instanceof ScheduleError) return res.status(error.status).json({ error: error.message });
    console.error('Error updating employee:', error);
    res.status(500).json({ error: '更新員工失敗', detail: error.message });
  }
});

// 刪除員工：只允許「沒有實際作業紀錄」的員工（例如誤建、試用的帳號）。
// 已有請假、加班、考勤、薪資等紀錄的員工不能刪（刪了會讓歷史資料失去對象），請改用「離職」。
// 建立員工時系統自動產生的資料（假別餘額、特休期間、薪資基本資料、登入帳號、排班、打卡裝置）會一併刪除。
const EMPLOYEE_ACTIVITY_TABLES = [
  ['leave_applications', '請假申請'], ['overtime_applications', '加班申請'], ['comp_time_grants', '補休'],
  ['imported_leave_records', '匯入的請假紀錄'], ['attendance_records', '考勤紀錄'], ['punch_events', '打卡紀錄'],
  ['punch_correction_requests', '補卡申請'], ['outing_applications', '公出申請'], ['punch_exceptions', '出勤異常'],
  ['punch_rejections', '打卡拒絕紀錄'], ['payroll_snapshot_items', '薪資結算'], ['seniority_benefit_records', '年資福利紀錄'],
  ['leave_adjustment_logs', '假別調整紀錄'], ['leave_grants', '假別發放'],
];
const EMPLOYEE_OWNED_TABLES = ['work_schedules', 'punch_devices', 'employee_compensation', 'leave_balances', 'leave_periods'];

api.delete('/employees/:id', requireRole(...STAFF_ROLES), async (req, res) => {
  let conn;
  try {
    const [[employee]] = await pool.execute('SELECT id, employeeId, name FROM employees WHERE id = ?', [req.params.id]);
    if (!employee) return res.status(404).json({ error: '找不到這位員工' });
    if (employee.employeeId === req.user.employeeId) return res.status(400).json({ error: '不能刪除自己的員工資料' });
    await assertCanManageEmployee(pool, req.user, employee.employeeId);

    const used = [];
    for (const [table, label] of EMPLOYEE_ACTIVITY_TABLES) {
      const [[{ count }]] = await pool.query('SELECT COUNT(*) AS count FROM ?? WHERE employeeId = ?', [table, employee.employeeId]);
      if (count > 0) used.push(`${label} ${count} 筆`);
    }
    if (used.length > 0) {
      return res.status(409).json({
        error: `${employee.name}（${employee.employeeId}）已有${used.join('、')}，無法刪除，以免歷史資料失去對象。請改用「離職」處理。`,
        code: 'EMPLOYEE_HAS_RECORDS',
      });
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();
    for (const table of EMPLOYEE_OWNED_TABLES) await conn.query('DELETE FROM ?? WHERE employeeId = ?', [table, employee.employeeId]);
    await conn.query('DELETE FROM users WHERE employee_id = ?', [employee.employeeId]);
    await conn.query('DELETE FROM employees WHERE id = ?', [employee.id]);
    await conn.commit();
    res.json({ message: '員工刪除成功' });
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    if (conn) await conn.rollback().catch(() => {});
    console.error('Error deleting employee:', error);
    res.status(500).json({ error: '刪除員工失敗', detail: error.message });
  } finally {
    conn?.release();
  }
});

api.put('/employees/:id/terminate', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { id } = req.params;
    const { terminationDate, terminationReason } = req.body;
    const [[target]] = await pool.execute('SELECT employeeId FROM employees WHERE id = ?', [id]);
    if (!target) return res.status(404).json({ error: '找不到員工資料' });
    await assertCanManageEmployee(pool, req.user, target.employeeId);

    await pool.execute(
      'UPDATE employees SET active = false, terminationDate = ?, terminationReason = ? WHERE id = ?',
      [terminationDate, terminationReason, id]
    );

    // 離職後停用其登入帳號
    const [employeeRows] = await pool.execute('SELECT employeeId FROM employees WHERE id = ?', [id]);
    if (employeeRows[0]) {
      await pool.execute('UPDATE users SET active = FALSE WHERE employee_id = ?', [employeeRows[0].employeeId]);
    }

    if (employeeRows[0] && terminationDate) await generateOffboardingForTerminated(pool, employeeRows[0].employeeId, terminationDate);

    const [updatedEmployee] = await pool.execute('SELECT * FROM employees WHERE id = ?', [id]);
    res.json(updatedEmployee[0]);
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error terminating employee:', error);
    res.status(500).json({ error: '員工離職失敗', detail: error.message });
  }
});

// 將員工改派到另一個部門；供部門管理頁「直接管理成員」使用，只更新部門欄位，
// 不影響員工的其他資料（不像一般 PUT /employees/:id 需要整包欄位）
api.put('/employees/:id/department', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const { id } = req.params;
    const { department } = req.body;
    if (!department) {
      return res.status(400).json({ error: '部門為必填' });
    }

    await pool.execute('UPDATE employees SET department = ? WHERE id = ?', [department, id]);

    const [updatedEmployee] = await pool.execute('SELECT * FROM employees WHERE id = ?', [id]);
    if (!updatedEmployee[0]) {
      return res.status(404).json({ error: '找不到該名員工' });
    }
    res.json(updatedEmployee[0]);
  } catch (error) {
    console.error('Error updating employee department:', error);
    res.status(500).json({ error: '更新員工部門失敗', detail: error.message });
  }
});

// 重設員工登入密碼為隨機臨時密碼；若尚未有登入帳號則一併建立
api.post('/employees/:id/reset-password', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { id } = req.params;
    const [employeeRows] = await pool.execute('SELECT employeeId, email FROM employees WHERE id = ?', [id]);
    const employee = employeeRows[0];
    if (!employee) {
      return res.status(404).json({ error: '找不到員工資料' });
    }

    await assertCanManageEmployee(pool, req.user, employee.employeeId);

    const [[account]] = await pool.execute('SELECT role FROM users WHERE employee_id = ? LIMIT 1', [employee.employeeId]);
    if (account && !passwordAllowed(await ssoOnlyActive(), account.role)) return res.status(409).json({ error: '目前設定為僅單一登入，不需要密碼', code: 'SSO_ONLY' });
    const temporaryPassword = await syncEmployeeAccount(employee.employeeId, employee.email, { resetPassword: true });

    res.json({ message: '密碼已重設', username: employee.email, temporaryPassword });
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error resetting employee password:', error);
    res.status(500).json({ error: '重設密碼失敗', detail: error.message });
  }
});

// 假別類型 API 路由

api.get('/leave-types', async (req, res) => {
  try {
    const [rows] = await pool.execute("SELECT * FROM leave_types ORDER BY FIELD(category, 'statutory', 'company', 'comp', 'other'), id");
    res.json(rows);
  } catch (error) {
    console.error('Error fetching leave types:', error);
    res.status(500).json({ error: '獲取假別類型失敗', detail: error.message });
  }
});

api.post('/leave-types', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const { name, code, unit, needProof, affectAttendance, isPaid, maxDays, advanceApply, canSplit } = req.body;
    const category = LEAVE_TYPE_CATEGORIES.includes(req.body.category) ? req.body.category : 'other';

    const [result] = await pool.execute(
      'INSERT INTO leave_types (name, code, unit, needProof, affectAttendance, isPaid, maxDays, advanceApply, canSplit, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [name, code, unit, needProof, affectAttendance, isPaid, maxDays, advanceApply, canSplit, category]
    );

    const [newLeaveType] = await pool.execute('SELECT * FROM leave_types WHERE id = ?', [result.insertId]);
    res.json(newLeaveType[0]);
  } catch (error) {
    console.error('Error creating leave type:', error);
    res.status(500).json({ error: '新增假別類型失敗', detail: error.message });
  }
});

// 假別分類：法定假、公司福利假、補休、其他；列表與申請下拉選單依分類分組
const LEAVE_TYPE_CATEGORIES = ['statutory', 'company', 'comp', 'other'];
api.put('/leave-types/:id/category', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    if (!LEAVE_TYPE_CATEGORIES.includes(req.body.category)) return res.status(400).json({ error: '假別分類不正確' });
    const [result] = await pool.execute('UPDATE leave_types SET category = ? WHERE id = ?', [req.body.category, req.params.id]);
    if (result.affectedRows === 0) return res.status(404).json({ error: '找不到該假別' });
    res.json({ message: '假別分類已更新' });
  } catch (error) {
    res.status(500).json({ error: '更新假別分類失敗', detail: error.message });
  }
});

// 設定假別的每年上限（天）；留空代表不限
api.put('/leave-types/:id/limit', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const raw = req.body.annualLimitDays;
    const limit = raw === null || raw === undefined || raw === '' ? null : Number(raw);
    if (limit !== null && (!Number.isFinite(limit) || limit <= 0 || limit > 366)) return res.status(400).json({ error: '每年上限必須是大於 0 的天數' });
    const [result] = await pool.execute('UPDATE leave_types SET annualLimitDays = ? WHERE id = ?', [limit, req.params.id]);
    if (result.affectedRows === 0) return res.status(404).json({ error: '找不到該假別' });
    res.json({ message: '每年上限已更新' });
  } catch (error) {
    res.status(500).json({ error: '更新每年上限失敗', detail: error.message });
  }
});

// 有每年上限的假別，每位員工當年（曆年）已核准的請假天數；一列一個「員工×假別」。員工只看得到自己的
api.get('/leave-limits', async (req, res) => {
  try {
    const year = /^\d{4}$/.test(String(req.query.year || '')) ? String(req.query.year) : new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 4);
    const own = req.user.role === 'employee';
    const [rows] = await pool.execute(
      `SELECT e.employeeId, e.name, lt.id AS leaveTypeId, lt.name AS leaveTypeName, lt.code AS leaveTypeCode, lt.category AS leaveTypeCategory, lt.annualLimitDays AS limitDays,
              COALESCE((SELECT SUM(la.days) FROM leave_applications la WHERE la.employeeId = e.employeeId AND la.leaveTypeId = lt.id AND la.status = 'approved'
                        AND la.startDate BETWEEN ? AND ?), 0)
                + COALESCE((SELECT IF(lb.sickLeaveBaseYear = ?, lb.sickLeaveBase, 0) FROM leave_balances lb WHERE lb.employeeId = e.employeeId AND lt.code = 'SL'), 0)
                + COALESCE((SELECT ub.baseDays FROM leave_used_base ub WHERE ub.employeeId = e.employeeId AND ub.leaveTypeId = lt.id AND ub.year = ? AND lt.code <> 'SL'), 0) AS usedDays
       FROM employees e CROSS JOIN leave_types lt
       WHERE e.active = TRUE AND lt.annualLimitDays IS NOT NULL ${own ? 'AND e.employeeId = ?' : ''}
       ORDER BY e.employeeId, FIELD(lt.category, 'statutory', 'company', 'comp', 'other'), lt.id`,
      own ? [`${year}-01-01`, `${year}-12-31`, Number(year), Number(year), req.user.employeeId] : [`${year}-01-01`, `${year}-12-31`, Number(year), Number(year)]
    );
    res.json(rows.map((r) => ({ ...r, limitDays: Number(r.limitDays), usedDays: Number(r.usedDays), year: Number(year) })));
  } catch (error) {
    console.error('Error fetching leave limits:', error);
    res.status(500).json({ error: '獲取假別年度用量失敗', detail: error.message });
  }
});

// 調整其他假別（事假、婚假等有每年上限的假別，病假另有專用欄位）當年已用天數：
// 希望的已用天數 － 當年已核准請假合計 ＝ 「導入前已休」基準；不能比紀錄合計少
api.put('/leave-used/:employeeId', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { employeeId } = req.params;
    const leaveTypeId = Number(req.body.leaveTypeId);
    const desired = Number(req.body.usedDays);
    const year = req.body.year === undefined ? Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 4)) : Number(req.body.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return res.status(400).json({ error: '年度不正確' });
    if (!Number.isFinite(desired) || desired < 0) return res.status(400).json({ error: '已用天數不可為負數' });
    await assertCanAdjust(pool, req.user, employeeId);
    const [[type]] = await pool.query('SELECT id, name, code, annualLimitDays FROM leave_types WHERE id = ?', [leaveTypeId]);
    if (!type) return res.status(404).json({ error: '找不到該假別' });
    if (type.code === 'SL' || type.code === 'AL' || type.code === 'COMP') return res.status(400).json({ error: '特休、補休與病假請用各自的調整欄位' });
    if (type.annualLimitDays === null) return res.status(400).json({ error: '這個假別沒有設定每年上限，沒有已用天數可調整' });
    const [[sum]] = await pool.execute(
      `SELECT COALESCE(SUM(days), 0) AS days FROM leave_applications WHERE employeeId = ? AND leaveTypeId = ? AND status = 'approved' AND startDate BETWEEN ? AND ?`,
      [employeeId, leaveTypeId, `${year}-01-01`, `${year}-12-31`]);
    const recorded = Math.round(Number(sum.days) * 1000) / 1000;
    if (desired < recorded - 0.0005) return res.status(400).json({ error: `已用天數不能少於該年度已核准請假的合計（${recorded} 天）` });
    const base = Math.round((desired - recorded) * 1000) / 1000;
    const [[old]] = await pool.query('SELECT baseDays FROM leave_used_base WHERE employeeId = ? AND leaveTypeId = ? AND year = ?', [employeeId, leaveTypeId, year]);
    await pool.execute(
      `INSERT INTO leave_used_base (employeeId, leaveTypeId, year, baseDays) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE baseDays = VALUES(baseDays)`,
      [employeeId, leaveTypeId, year, base]);
    const before = Math.round((recorded + Number(old?.baseDays ?? 0)) * 1000) / 1000;
    if (before !== desired) await logLeaveAdjustment(pool, req.user, { employeeId, action: 'leave_used', before, after: desired, detail: `${type.name} ${year} 年已用` });
    res.json({ message: '已用天數已調整', usedDays: desired, baseDays: base });
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error adjusting leave used:', error);
    res.status(500).json({ error: '調整假別已用天數失敗', detail: error.message });
  }
});

// 假別核給 API 路由（僅 HR/主管）：用於喪假、婚假等「同一事由分次請假」的
// 假別，HR 審核員工提供的證明文件後直接核給總天數與應休畢期限

// employee 角色只能看自己的核給紀錄；HR/主管可看全公司或依 employeeId 篩選
api.get('/leave-grants', async (req, res) => {
  try {
    const isEmployee = req.user.role === 'employee';
    const employeeId = isEmployee ? req.user.employeeId : req.query.employeeId;
    const params = [];
    let query = `
      SELECT lg.*, e.name as employee, lt.name as leaveTypeName
      FROM leave_grants lg
      LEFT JOIN employees e ON lg.employeeId = e.employeeId
      LEFT JOIN leave_types lt ON lg.leaveTypeId = lt.id
    `;
    if (employeeId) {
      query += ' WHERE lg.employeeId = ?';
      params.push(employeeId);
    }
    query += ' ORDER BY lg.created_at DESC';
    const [rows] = await pool.execute(query, params);
    res.json(rows);
  } catch (error) {
    console.error('Error fetching leave grants:', error);
    res.status(500).json({ error: '獲取假別核給紀錄失敗', detail: error.message });
  }
});

api.post('/leave-grants', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { employeeId, leaveTypeId, totalDays, deadline, note } = req.body;
    if (!employeeId || !leaveTypeId || !totalDays) {
      return res.status(400).json({ error: '員工、假別與核給天數為必填' });
    }

    await assertCanAdjust(pool, req.user, employeeId);

    const [result] = await pool.execute(
      'INSERT INTO leave_grants (employeeId, leaveTypeId, totalDays, deadline, note, createdBy) VALUES (?, ?, ?, ?, ?, ?)',
      [employeeId, leaveTypeId, totalDays, deadline || null, note || null, req.user.username]
    );

    const [newGrant] = await pool.execute(`
      SELECT lg.*, e.name as employee, lt.name as leaveTypeName
      FROM leave_grants lg
      LEFT JOIN employees e ON lg.employeeId = e.employeeId
      LEFT JOIN leave_types lt ON lg.leaveTypeId = lt.id
      WHERE lg.id = ?
    `, [result.insertId]);
    await logLeaveAdjustment(pool, req.user, {
      employeeId, action: 'grant_create', refId: result.insertId, after: formatLeaveAmount(totalDays),
      detail: `${newGrant[0]?.leaveTypeName ?? '假別'}額度核給${deadline ? `，期限 ${deadline}` : ''}${note ? `，備註：${note}` : ''}`,
    });
    res.json(newGrant[0]);
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error creating leave grant:', error);
    res.status(500).json({ error: '新增假別核給失敗', detail: error.message });
  }
});

api.delete('/leave-grants/:id', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { id } = req.params;
    const [rows] = await pool.execute(
      `SELECT lg.usedDays, lg.totalDays, lg.employeeId, lt.name AS leaveTypeName
       FROM leave_grants lg LEFT JOIN leave_types lt ON lg.leaveTypeId = lt.id WHERE lg.id = ?`,
      [id]
    );
    if (!rows[0]) {
      return res.status(404).json({ error: '找不到該筆核給紀錄' });
    }
    await assertCanAdjust(pool, req.user, rows[0].employeeId);
    if (rows[0].usedDays > 0) {
      return res.status(400).json({ error: '已有請假申請使用這筆核給，無法刪除' });
    }
    await pool.execute('DELETE FROM leave_grants WHERE id = ?', [id]);
    await logLeaveAdjustment(pool, req.user, {
      employeeId: rows[0].employeeId, action: 'grant_delete', refId: Number(id), before: formatLeaveAmount(rows[0].totalDays),
      detail: `${rows[0].leaveTypeName ?? '假別'}額度核給已刪除`,
    });
    res.json({ message: '核給紀錄已刪除' });
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error deleting leave grant:', error);
    res.status(500).json({ error: '刪除假別核給失敗', detail: error.message });
  }
});

// 請假申請 API 路由

// year 為選填的年度篩選（依請假開始日期），供「我的入口」的個人紀錄依年度
// 查詢用，避免年資累積後整頁紀錄無止盡拉長；不帶這個參數時維持原本回傳全部
// 紀錄的行為，「假別管理」給 HR/主管看全公司紀錄的用法不受影響
// 管理端列表：篩選＋分頁（原本的整批列表留給「我的入口」等只看自己紀錄的地方）
api.get('/leave-applications/search', async (req, res) => {
  try {
    const result = await searchLeaveApplications(pool, req.user, req.query);
    res.json({ ...result, rows: await approvals.annotate(req.user, 'leave', result.rows) });
  } catch (error) {
    console.error('Error searching leave applications:', error);
    res.status(500).json({ error: '查詢請假紀錄失敗', detail: error.message });
  }
});
api.get('/overtime-applications/search', async (req, res) => {
  try {
    const result = await searchOvertimeApplications(pool, req.user, req.query);
    res.json({ ...result, rows: await approvals.annotate(req.user, 'overtime', result.rows) });
  } catch (error) {
    console.error('Error searching overtime applications:', error);
    res.status(500).json({ error: '查詢加班紀錄失敗', detail: error.message });
  }
});
api.get('/applications/pending-counts', async (req, res) => {
  try { res.json(await pendingCounts(pool, req.user)); } catch (error) { res.status(500).json({ error: '讀取待審筆數失敗', detail: error.message }); }
});

api.get('/leave-applications', async (req, res) => {
  try {
    // employee 角色只能看到自己的請假紀錄，其餘角色可看全公司
    const isEmployee = req.user.role === 'employee';
    const { year } = req.query;
    const conditions = [];
    const params = [];
    if (isEmployee) {
      conditions.push('la.employeeId = ?');
      params.push(req.user.employeeId);
    }
    if (year) {
      conditions.push('YEAR(la.startDate) = ?');
      params.push(year);
    }
    const [rows] = await pool.execute(`
      SELECT
        la.*,
        e.name as employee,
        lt.name as type
      FROM leave_applications la
      LEFT JOIN employees e ON la.employeeId = e.employeeId
      LEFT JOIN leave_types lt ON la.leaveTypeId = lt.id
      ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY la.created_at DESC
    `, params);
    res.json(await approvals.annotate(req.user, 'leave', rows));
  } catch (error) {
    console.error('Error fetching leave applications:', error);
    res.status(500).json({ error: '獲取請假申請失敗', detail: error.message });
  }
});

// 半天（上午、下午）的時間與午休，請假表單用它帶入時間並告訴同仁區間
api.get('/leave-time-presets', async (req, res) => {
  try { res.json(halfDayPresets(await getAttendanceSettings(pool))); } catch (error) { res.status(500).json({ error: '讀取請假時段失敗', detail: error.message }); }
});

api.post('/leave-applications', async (req, res) => {
  try {
    // employee 角色只能為自己申請，強制以登入帳號綁定的 employeeId 覆蓋前端傳入值
    const employeeId = req.user.role === 'employee' ? req.user.employeeId : req.body.employeeId;
    const { leaveTypeId, startDate, endDate, reason, deputy } = req.body;
    let { startTime, endTime } = req.body;

    await assertInScope(pool, req.user, employeeId);

    const [leaveTypeRows] = await pool.execute('SELECT code FROM leave_types WHERE id = ?', [leaveTypeId]);
    const leaveTypeCode = leaveTypeRows[0]?.code;

    // 生理假依性別工作平等法第 14 條僅限女性受僱者申請；未填寫性別的員工不擋下，
    // 避免資料不完整時誤擋合理申請，請 HR 之後補上性別資料
    if (leaveTypeCode === 'MSL') {
      const [employeeRows] = await pool.execute('SELECT gender FROM employees WHERE employeeId = ?', [employeeId]);
      if (employeeRows[0]?.gender === 'male') {
        return res.status(400).json({ error: '生理假僅限女性員工申請' });
      }
    }

    let daysDiff;
    if (leaveTypeCode === 'COMP') {
      // 補休以小時為單位，同一天內用開始/結束時間精確計算，不比照其他假別用日期差
      if (!startTime || !endTime || startDate !== endDate) {
        return res.status(400).json({ error: '補休請選擇同一天的開始與結束時間' });
      }
      // 自動扣除與中午 12:00-13:00 午休時段重疊的部分，避免橫跨午休時多扣補休
      const hoursDiff = calculateWorkingHours(startTime, endTime);
      if (!(hoursDiff > 0)) {
        return res.status(400).json({ error: '扣除午休時段後時數需大於 0，請確認開始與結束時間' });
      }
      daysDiff = Math.round(hoursDiff * 10) / 10;
    } else {
      // 半天、小時請假：同一天的起訖時間（半天由系統帶入上午或下午，小時以 30 分鐘為一格），扣午休後換算成天；整天請假不記時間
      let partial = null;
      try { partial = parsePartialLeave(req.body, await getAttendanceSettings(pool)); }
      catch (error) { if (error instanceof LeaveTimeError) return res.status(400).json({ error: error.message }); throw error; }
      if (partial) {
        daysDiff = partial.days; startTime = partial.startTime; endTime = partial.endTime;
      } else {
        const start = new Date(startDate);
        const end = new Date(endDate);
        const timeDiff = end.getTime() - start.getTime();
        daysDiff = Math.ceil(timeDiff / (1000 * 3600 * 24)) + 1;
        startTime = null; endTime = null;
      }
    }

    // 若該員工此假別有尚未到期、還有剩餘天數的核給紀錄，自動關聯（同一事由分次請假用）
    const [grantRows] = await pool.execute(
      `SELECT id FROM leave_grants
       WHERE employeeId = ? AND leaveTypeId = ? AND usedDays < totalDays
         AND (deadline IS NULL OR deadline >= CURDATE())
       ORDER BY created_at ASC LIMIT 1`,
      [employeeId, leaveTypeId]
    );
    const grantId = grantRows[0]?.id || null;

    const [result] = await pool.execute(
      'INSERT INTO leave_applications (employeeId, leaveTypeId, grantId, startDate, endDate, startTime, endTime, days, reason, deputy, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [employeeId, leaveTypeId, grantId, startDate, endDate, startTime || null, endTime || null, daysDiff, reason, deputy || null, 'pending']
    );

    const [newApplication] = await pool.execute(`
      SELECT
        la.*,
        e.name as employee,
        lt.name as type
      FROM leave_applications la
      LEFT JOIN employees e ON la.employeeId = e.employeeId
      LEFT JOIN leave_types lt ON la.leaveTypeId = lt.id
      WHERE la.id = ?
    `, [result.insertId]);

    const application = newApplication[0];
    const daysLabel = formatLeaveAmount(application.days, leaveTypeCode === 'COMP');
    sendNotification(
      pool,
      '新的請假申請待審核',
      `${application.employee}（${application.employeeId}）提交了一筆${application.type}申請（${application.startDate} ~ ${application.endDate}，共 ${daysLabel}），請至系統審核。`
    );

    await approvals.createFor('leave', result.insertId);
    notifyPending(pool, 'leave', result.insertId);

    res.json(application);
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error creating leave application:', error);
    res.status(500).json({ error: '新增請假申請失敗', detail: error.message });
  }
});

// 上傳請假證明文件（如訃聞、診斷證明）；本人或 HR/主管可上傳，會覆蓋舊檔案
api.post('/leave-applications/:id/attachment', (req, res, next) => {
  uploadAttachment.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message });
    }
    next();
  });
}, async (req, res) => {
  try {
    const { id } = req.params;
    if (!req.file) {
      return res.status(400).json({ error: '請選擇要上傳的檔案' });
    }

    const [rows] = await pool.execute('SELECT employeeId, attachment FROM leave_applications WHERE id = ?', [id]);
    const application = rows[0];
    if (!application) {
      return res.status(404).json({ error: '找不到該筆請假申請' });
    }
    if (req.user.role === 'employee' && application.employeeId !== req.user.employeeId) {
      return res.status(403).json({ error: '無權操作他人的請假申請' });
    }

    await assertInScope(pool, req.user, application.employeeId);

    if (application.attachment) {
      fs.unlink(path.join(UPLOAD_DIR, application.attachment), () => {});
    }

    await pool.execute('UPDATE leave_applications SET attachment = ? WHERE id = ?', [req.file.filename, id]);
    res.json({ message: '附件上傳成功' });
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error uploading leave application attachment:', error);
    res.status(500).json({ error: '附件上傳失敗', detail: error.message });
  }
});

// 下載請假證明文件；本人或 HR/主管可下載
api.get('/leave-applications/:id/attachment', async (req, res) => {
  try {
    const { id } = req.params;
    const [rows] = await pool.execute('SELECT employeeId, attachment FROM leave_applications WHERE id = ?', [id]);
    const application = rows[0];
    if (!application || !application.attachment) {
      return res.status(404).json({ error: '找不到附件' });
    }
    // 流程指定的簽核人（任何角色、任何部門）可以看他要簽的單的附件
    const approver = application.employeeId !== req.user.employeeId && await approvals.isStepApprover(req.user, 'leave', id, application.employeeId);
    if (!approver && req.user.role === 'employee' && application.employeeId !== req.user.employeeId) {
      return res.status(403).json({ error: '無權查看他人的附件' });
    }

    if (!approver) await assertInScope(pool, req.user, application.employeeId, { view: true });

    const filePath = path.join(UPLOAD_DIR, application.attachment);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: '附件檔案遺失' });
    }
    res.sendFile(filePath);
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error downloading leave application attachment:', error);
    res.status(500).json({ error: '下載附件失敗', detail: error.message });
  }
});

// 把請假申請改成指定狀態，並同步假期扣抵。權限與簽核關卡由 approvalFlow 判斷，這裡只做資料處理
async function applyLeaveStatus(id, { status, days, reviewNote, approver }) {
  const [beforeRows] = await pool.execute(`
    SELECT la.employeeId, la.days, la.status as previousStatus, la.grantId, lt.code as leaveTypeCode, e.joinDate
    FROM leave_applications la
    LEFT JOIN leave_types lt ON la.leaveTypeId = lt.id
    LEFT JOIN employees e ON la.employeeId = e.employeeId
    WHERE la.id = ?
  `, [id]);
  const application = beforeRows[0];
  if (!application) throw new AccessError('找不到該筆請假申請', 404, 'NOT_FOUND');

  // 核准時可由 HR/主管調整實際核准天數（例如依喪假訃聞判斷的親屬關係天數），
  // 不一定等於員工申請當下試算的天數；未提供則沿用原本天數
  const finalDays = (days !== undefined && days !== null && days !== '') ? Number(days) : application.days;

  // 若這筆申請關聯到假別核給紀錄，核准時檢查不能超過核給剩餘天數
  let grant = null;
  if (application.grantId) {
    const [grantRows] = await pool.execute('SELECT * FROM leave_grants WHERE id = ?', [application.grantId]);
    grant = grantRows[0] || null;
  }
  if (grant && status === 'approved' && application.previousStatus !== 'approved') {
    const remaining = grant.totalDays - grant.usedDays;
    if (finalDays > remaining) {
      throw new AccessError(`超過核給天數上限，此核給剩餘 ${remaining} 天`, 400, 'GRANT_EXCEEDED');
    }
  }

  // 補休假別核准前先確認剩餘補休時數足夠，避免核准後才發現額度不足
  if (application.leaveTypeCode === 'COMP' && status === 'approved' && application.previousStatus !== 'approved') {
    const [balanceRows] = await pool.execute(
      `SELECT IFNULL(SUM(hours - usedHours), 0) as remaining FROM comp_time_grants
       WHERE employeeId = ? AND settledAt IS NULL AND deadline >= CURDATE()`,
      [application.employeeId]
    );
    if (Number(balanceRows[0].remaining) < finalDays - 0.001) {
      throw new AccessError(`補休餘額不足，目前可用 ${balanceRows[0].remaining} 小時`, 400, 'COMP_SHORT');
    }
  }

  await pool.execute(
    'UPDATE leave_applications SET status = ?, approver = ?, days = ?, reviewNote = ? WHERE id = ?',
    [status, approver, finalDays, reviewNote || null, id]
  );

  // 特休申請核准時計入目前週年期間的已用天數（以最終核准天數計）；若從已核准改回其他狀態則退回
  if (application.leaveTypeCode === 'AL' && application.joinDate) {
    if (status === 'approved' && application.previousStatus !== 'approved') {
      const period = await getOrCreateActivePeriod(application.employeeId, application.joinDate);
      await pool.execute('UPDATE leave_periods SET usedDays = usedDays + ? WHERE id = ?', [finalDays, period.id]);
    } else if (status !== 'approved' && application.previousStatus === 'approved') {
      const period = await getOrCreateActivePeriod(application.employeeId, application.joinDate);
      await pool.execute('UPDATE leave_periods SET usedDays = GREATEST(0, usedDays - ?) WHERE id = ?', [application.days, period.id]);
    }
  }

  // 有關聯假別核給紀錄的申請，核准/取消核准時同步扣抵/退回核給的已用天數
  if (grant) {
    if (status === 'approved' && application.previousStatus !== 'approved') {
      await pool.execute('UPDATE leave_grants SET usedDays = usedDays + ? WHERE id = ?', [finalDays, grant.id]);
    } else if (status !== 'approved' && application.previousStatus === 'approved') {
      await pool.execute('UPDATE leave_grants SET usedDays = GREATEST(0, usedDays - ?) WHERE id = ?', [application.days, grant.id]);
    }
  }

  // 病假不在這裡累計：已用天數由當年已核准病假即時合計（見 LEAVE_BALANCE_SELECT 與 /leave-limits）

  // 補休假別：核准時依到期日由近到遠扣抵補休額度，取消核准時歸還
  if (application.leaveTypeCode === 'COMP') {
    if (status === 'approved' && application.previousStatus !== 'approved') {
      await allocateCompHours(pool, application.employeeId, finalDays, id);
    } else if (status !== 'approved' && application.previousStatus === 'approved') {
      await releaseCompHours(pool, id);
    }
  }
}

api.put('/leave-applications/:id/status', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { id } = req.params;
    const { status, days, reviewNote } = req.body; // 審核者不採用前端傳入的值
    await approvals.review(req.user, 'leave', Number(id), { status, days, reviewNote });

    const [updatedApplication] = await pool.execute(`
      SELECT
        la.*,
        e.name as employee,
        lt.name as type
      FROM leave_applications la
      LEFT JOIN employees e ON la.employeeId = e.employeeId
      LEFT JOIN leave_types lt ON la.leaveTypeId = lt.id
      WHERE la.id = ?
    `, [id]);

    res.json(updatedApplication[0]);
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error updating leave application status:', error);
    res.status(500).json({ error: '更新請假申請狀態失敗', detail: error.message });
  }
});

// 假別餘額 API 路由

// 特休（annualLeave/annualLeaveUsed）改由目前尚未結算的 leave_periods 即時計算：
// 可用天數＝本期發放＋上期遞延，已用天數＝本期已核准的特休申請累計。
// 補休（compensatoryLeave/compensatoryLeaveUsed）改由未到期、未結算的 comp_time_grants
// 即時加總，不再是可手動調整的欄位（來源是加班核准時自動開立的額度）
const LEAVE_BALANCE_SELECT = `
  SELECT
    lb.id, lb.employeeId, lb.sickLeave, lb.updated_at, lb.sickLeaveBase,
    -- 病假已用＝當年已核准病假合計＋人工基準（基準只在設定的那一年有效）
    COALESCE((SELECT SUM(la.days) FROM leave_applications la JOIN leave_types lt ON lt.id = la.leaveTypeId
              WHERE la.employeeId = lb.employeeId AND lt.code = 'SL' AND la.status = 'approved' AND YEAR(la.startDate) = YEAR(CURDATE())), 0)
      + IF(lb.sickLeaveBaseYear = YEAR(CURDATE()), lb.sickLeaveBase, 0) AS sickLeaveUsed,
    e.name as employee,
    lp.id as activePeriodId,
    IFNULL(lp.grantedDays + lp.carriedInDays, 0) as annualLeave,
    IFNULL(lp.carriedInDays, 0) as annualCarriedIn,
    IFNULL(lp.usedDays, 0) as annualLeaveUsed,
    IFNULL(comp.granted, 0) as compensatoryLeave,
    IFNULL(comp.used, 0) as compensatoryLeaveUsed,
    comp.nearestDeadline as compensatoryLeaveDeadline
  FROM leave_balances lb
  LEFT JOIN employees e ON lb.employeeId = e.employeeId
  LEFT JOIN leave_periods lp ON lp.id = (
    SELECT id FROM leave_periods lp2
    WHERE lp2.employeeId = lb.employeeId AND lp2.settledAt IS NULL
    ORDER BY lp2.periodStart DESC LIMIT 1
  )
  LEFT JOIN (
    SELECT employeeId,
      SUM(hours) as granted,
      SUM(usedHours) as used,
      MIN(CASE WHEN hours > usedHours THEN deadline END) as nearestDeadline
    FROM comp_time_grants
    WHERE settledAt IS NULL AND deadline >= CURDATE()
    GROUP BY employeeId
  ) comp ON comp.employeeId = lb.employeeId
`;

api.get('/leave-balances', async (req, res) => {
  try {
    // employee 角色只能看到自己的假別餘額
    const isEmployee = req.user.role === 'employee';
    const [rows] = await pool.execute(
      `${LEAVE_BALANCE_SELECT} ${isEmployee ? 'WHERE lb.employeeId = ?' : ''} ORDER BY lb.employeeId`,
      isEmployee ? [req.user.employeeId] : []
    );
    res.json(rows);
  } catch (error) {
    console.error('Error fetching leave balances:', error);
    res.status(500).json({ error: '獲取假別餘額失敗', detail: error.message });
  }
});

api.put('/leave-balances/:employeeId', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { employeeId } = req.params;
    const { sickLeave, sickLeaveUsed } = req.body;

    await assertCanAdjust(pool, req.user, employeeId);

    const [beforeRows] = await pool.execute(`${LEAVE_BALANCE_SELECT} WHERE lb.employeeId = ?`, [employeeId]);
    // 病假已用由紀錄合計決定，人工調整的是「基準」：希望的已用天數 － 當年已核准病假合計（不能比紀錄合計還少）
    let base = null;
    if (sickLeaveUsed !== undefined && sickLeaveUsed !== null && sickLeaveUsed !== '') {
      const desired = Number(sickLeaveUsed);
      const [[sum]] = await pool.execute(
        `SELECT COALESCE(SUM(la.days), 0) AS days FROM leave_applications la JOIN leave_types lt ON lt.id = la.leaveTypeId
         WHERE la.employeeId = ? AND lt.code = 'SL' AND la.status = 'approved' AND YEAR(la.startDate) = YEAR(CURDATE())`, [employeeId]);
      if (!Number.isFinite(desired) || desired < Number(sum.days) - 0.0005) {
        return res.status(400).json({ error: `病假已用不能少於今年已核准病假的合計（${Number(sum.days)} 天）` });
      }
      base = Math.round((desired - Number(sum.days)) * 1000) / 1000;
    }
    await pool.execute(
      'UPDATE leave_balances SET sickLeave = ?, sickLeaveBase = COALESCE(?, sickLeaveBase), sickLeaveBaseYear = IF(? IS NULL, sickLeaveBaseYear, YEAR(CURDATE())) WHERE employeeId = ?',
      [sickLeave, base, base, employeeId]
    );
    const before = beforeRows[0];
    if (before) {
      for (const [field, label, value] of [['sickLeave', '病假可用天數', sickLeave], ['sickLeaveUsed', '病假已用天數', sickLeaveUsed]]) {
        if (value !== undefined && Number(value) !== Number(before[field])) {
          await logLeaveAdjustment(pool, req.user, { employeeId, action: 'sick_balance', before: before[field], after: Number(value), detail: label });
        }
      }
    }

    const [updatedBalance] = await pool.execute(`${LEAVE_BALANCE_SELECT} WHERE lb.employeeId = ?`, [employeeId]);

    res.json(updatedBalance[0]);
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error updating leave balance:', error);
    res.status(500).json({ error: '更新假別餘額失敗', detail: error.message });
  }
});

// 重新整理所有在職員工「目前這期」的特休發放天數（勞基法第 38 條年資級距），
// 用於到職未滿一年、跨過 6 個月門檻等年資級距中途變動的情況；已用天數不受影響
api.post('/leave-balances/recalculate', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const [employees] = await pool.execute('SELECT employeeId, joinDate FROM employees WHERE active = TRUE');

    let updated = 0;
    for (const employee of employees) {
      const period = await getOrCreateActivePeriod(employee.employeeId, employee.joinDate);
      const grantedDays = computePeriodGrant(employee.joinDate, period.periodEnd);
      await pool.execute('UPDATE leave_periods SET grantedDays = ? WHERE id = ?', [grantedDays, period.id]);
      if (grantedDays !== Number(period.grantedDays)) {
        await logLeaveAdjustment(pool, req.user, {
          employeeId: employee.employeeId, action: 'annual_granted', refId: period.id,
          before: period.grantedDays, after: grantedDays, detail: `重新計算特休天數（${period.periodStart} ~ ${period.periodEnd}）`,
        });
      }
      updated += 1;
    }

    res.json({ message: '特休天數已重新計算', updated });
  } catch (error) {
    console.error('Error recalculating annual leave:', error);
    res.status(500).json({ error: '重新計算特休天數失敗', detail: error.message });
  }
});

// 特休／補休調整異動記錄（STAFF_ROLES 可查看；內容不含任何金額）
api.get('/leave-adjustments', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    res.json(await listLeaveAdjustments(pool, req.query));
  } catch (error) {
    console.error('Error fetching leave adjustment logs:', error);
    res.status(500).json({ error: '獲取調整記錄失敗', detail: error.message });
  }
});

// 特休週年結算 API 路由（僅 HR/主管）

// 查詢某員工的特休週年紀錄（含歷史已結算的期間）
api.get('/leave-periods', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { employeeId } = req.query;
    const params = [];
    let query = `
      SELECT lp.*, e.name as employee
      FROM leave_periods lp
      LEFT JOIN employees e ON lp.employeeId = e.employeeId
    `;
    if (employeeId) {
      query += ' WHERE lp.employeeId = ?';
      params.push(employeeId);
    }
    query += ' ORDER BY lp.employeeId, lp.periodStart DESC';
    const [rows] = await pool.execute(query, params);
    res.json(rows);
  } catch (error) {
    console.error('Error fetching leave periods:', error);
    res.status(500).json({ error: '獲取特休週年紀錄失敗', detail: error.message });
  }
});

// 直接調整某期特休的已用天數。用途：(1) 系統上線時導入既有員工，事後補登
// 他們在此之前已休掉的天數 (2) 更正誤植的核准紀錄。不限制上限，由 HR 專業判斷
// 調整某一期特休：已用天數（STAFF_ROLES）與上期遞延天數（僅 admin/hr，因為會影響週年結算的折現）。
// 遞延天數只能改「尚未結算」的期間，且到職第一期沒有上一期可以遞延
api.put('/leave-periods/:id', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { id } = req.params;
    const { usedDays, carriedInDays } = req.body;
    const hasUsed = usedDays !== undefined && usedDays !== null;
    const hasCarried = carriedInDays !== undefined && carriedInDays !== null;
    if (!hasUsed && !hasCarried) {
      return res.status(400).json({ error: '請提供要調整的已用天數或上期遞延天數' });
    }
    if (hasUsed && (!Number.isFinite(Number(usedDays)) || Number(usedDays) < 0)) {
      return res.status(400).json({ error: '已用天數不可為負數' });
    }

    const [periods] = await pool.execute(
      `SELECT lp.*, e.joinDate FROM leave_periods lp LEFT JOIN employees e ON lp.employeeId = e.employeeId WHERE lp.id = ?`,
      [id]
    );
    const period = periods[0];
    if (!period) {
      return res.status(404).json({ error: '找不到該筆特休週年紀錄' });
    }
    await assertCanAdjust(pool, req.user, period.employeeId);

    if (hasCarried) {
      if (!SALARY_ROLES.includes(req.user.role)) {
        return res.status(403).json({ error: '調整上期遞延天數會影響週年結算折現，僅人資或管理者可執行' });
      }
      const days = Number(carriedInDays);
      if (!Number.isFinite(days) || days < 0 || days > 30) {
        return res.status(400).json({ error: '上期遞延天數必須介於 0 到 30 之間' });
      }
      if (period.settledAt) {
        return res.status(400).json({ error: '這一期已經結算，不能再調整遞延天數' });
      }
      if (days > 0 && period.periodStart === period.joinDate) {
        return res.status(400).json({ error: '這是員工到職後的第一期，沒有上一期特休可以遞延，上期遞延天數請填 0' });
      }
      await pool.execute('UPDATE leave_periods SET carriedInDays = ? WHERE id = ?', [days, id]);
      if (days !== Number(period.carriedInDays)) {
        await logLeaveAdjustment(pool, req.user, {
          employeeId: period.employeeId, action: 'annual_carried_in', refId: period.id,
          before: period.carriedInDays, after: days, detail: `特休週年期間 ${period.periodStart} ~ ${period.periodEnd}`,
        });
      }
    }
    if (hasUsed) {
      // 人工調整的已用天數裡，超出請假紀錄合計的部分視為「導入前已休」基準存起來，核對餘額時才不會被洗掉
      const recorded = await approvedAnnualSum(pool, period.employeeId, String(period.periodStart).slice(0, 10), String(period.periodEnd).slice(0, 10));
      const base = Math.max(0, Math.round((Number(usedDays) - recorded) * 1000) / 1000);
      await pool.execute('UPDATE leave_periods SET usedDays = ?, usedBaseDays = ? WHERE id = ?', [Number(usedDays), base, id]);
      if (Number(usedDays) !== Number(period.usedDays)) {
        await logLeaveAdjustment(pool, req.user, {
          employeeId: period.employeeId, action: 'annual_used', refId: period.id,
          before: period.usedDays, after: Number(usedDays), detail: `特休週年期間 ${period.periodStart} ~ ${period.periodEnd}`,
        });
      }
    }

    const [rows] = await pool.execute('SELECT * FROM leave_periods WHERE id = ?', [id]);
    res.json(rows[0]);
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error adjusting leave period:', error);
    res.status(500).json({ error: '調整特休天數失敗', detail: error.message });
  }
});

// 列出已到期但尚未結算的特休週年期間，供 HR 決定遞延/折現天數
api.get('/leave-periods/pending-settlement', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const [rows] = await pool.execute(`
      SELECT lp.*, e.name as employee, e.monthlySalary
      FROM leave_periods lp
      LEFT JOIN employees e ON lp.employeeId = e.employeeId
      WHERE lp.settledAt IS NULL AND lp.periodEnd <= CURDATE()
      ORDER BY lp.periodEnd
    `);
    const withComputed = rows.map((period) => ({
      ...period,
      ...computeSettlementSplit(period),
    }));
    res.json(withComputed);
  } catch (error) {
    console.error('Error fetching pending leave period settlements:', error);
    res.status(500).json({ error: '獲取待結算特休週年清單失敗', detail: error.message });
  }
});

// 結算一筆到期的特休週年期間：依勞基法第 38 條，本期新發放且尚未休完的天數可
// 選擇遞延一次或折現，但上一期遞延進來、這期仍未休完的天數不可再遞延，必須全數折現
// 折現結算涉及薪資金額，僅 admin/hr 可執行（主管只能檢視待結算清單）
api.post('/leave-periods/:id/settle', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const { id } = req.params;
    const carryOverDays = Number(req.body.carryOverDays) || 0;

    const [rows] = await pool.execute(`
      SELECT lp.*, e.monthlySalary, e.joinDate
      FROM leave_periods lp
      LEFT JOIN employees e ON lp.employeeId = e.employeeId
      WHERE lp.id = ?
    `, [id]);
    const period = rows[0];
    if (!period) {
      return res.status(404).json({ error: '找不到該筆特休週年紀錄' });
    }
    if (period.settledAt) {
      return res.status(400).json({ error: '這筆週年紀錄已經結算過' });
    }

    const { mandatoryCashOutDays, remainingGrantDays } = computeSettlementSplit(period);
    if (carryOverDays < 0 || carryOverDays > remainingGrantDays) {
      return res.status(400).json({ error: `遞延天數必須介於 0 到 ${remainingGrantDays} 之間` });
    }

    const cashOutDays = mandatoryCashOutDays + (remainingGrantDays - carryOverDays);
    const dailyWage = period.monthlySalary ? period.monthlySalary / 30 : null;
    const cashOutAmount = dailyWage !== null ? Math.round(cashOutDays * dailyWage) : null;

    await pool.execute(
      'UPDATE leave_periods SET settledAt = NOW(), carriedOutDays = ?, cashOutDays = ?, cashOutAmount = ? WHERE id = ?',
      [carryOverDays, cashOutDays, cashOutAmount, id]
    );

    // 異動記錄刻意不含折現金額
    await logLeaveAdjustment(pool, req.user, {
      employeeId: period.employeeId, action: 'annual_settle', refId: period.id,
      before: `可用 ${formatLeaveAmount(Number(period.grantedDays) + Number(period.carriedInDays))}、已休 ${formatLeaveAmount(period.usedDays)}`,
      after: `折現 ${formatLeaveAmount(cashOutDays)}、遞延 ${formatLeaveAmount(carryOverDays)}`,
      detail: `特休週年結算（${period.periodStart} ~ ${period.periodEnd}）`,
    });

    // 開出下一期
    const nextPeriodEnd = addOneYear(period.periodEnd);
    const nextGrantedDays = computePeriodGrant(period.joinDate, nextPeriodEnd);
    await pool.execute(
      'INSERT INTO leave_periods (employeeId, periodStart, periodEnd, grantedDays, carriedInDays, usedDays) VALUES (?, ?, ?, ?, ?, 0)',
      [period.employeeId, period.periodEnd, nextPeriodEnd, nextGrantedDays, carryOverDays]
    );

    res.json({
      message: '結算完成',
      cashOutDays,
      cashOutAmount,
      carriedOutDays: carryOverDays,
      warning: dailyWage === null ? '該員工尚未設定月薪，無法計算折現金額，請補上月薪後自行換算' : null,
    });
  } catch (error) {
    console.error('Error settling leave period:', error);
    res.status(500).json({ error: '特休結算失敗', detail: error.message });
  }
});

// 國定假日行事曆 API 路由

api.get('/holidays', async (req, res) => {
  try {
    const { year } = req.query;
    const params = [];
    let query = 'SELECT * FROM holidays';
    if (year) {
      query += ' WHERE YEAR(date) = ?';
      params.push(year);
    }
    query += ' ORDER BY date';
    const [rows] = await pool.execute(query, params);
    res.json(rows);
  } catch (error) {
    console.error('Error fetching holidays:', error);
    res.status(500).json({ error: '獲取國定假日失敗', detail: error.message });
  }
});

api.post('/holidays', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const { date, name, isHoliday } = req.body;
    if (!date) {
      return res.status(400).json({ error: '日期為必填' });
    }
    await pool.execute(
      `INSERT INTO holidays (date, name, isHoliday, source) VALUES (?, ?, ?, 'manual')
       ON DUPLICATE KEY UPDATE name = VALUES(name), isHoliday = VALUES(isHoliday), source = 'manual'`,
      [date, name || null, isHoliday !== undefined ? isHoliday : true]
    );
    const [rows] = await pool.execute('SELECT * FROM holidays WHERE date = ?', [date]);
    res.json(rows[0]);
  } catch (error) {
    console.error('Error creating holiday:', error);
    res.status(500).json({ error: '新增國定假日失敗', detail: error.message });
  }
});

// 匯入人事行政總處公布的政府行政機關辦公日曆表 CSV（西元日期,星期,是否放假,備註）
// 從臺北市政府資料開放平台自動同步假日行事曆（今年起的資料；手動新增的日期不會被覆蓋）
api.post('/holidays/sync', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const result = await syncHolidaysFromTaipei(pool);
    res.json({ message: '假日行事曆同步成功', ...result });
  } catch (error) {
    console.error('Error syncing holidays:', error);
    res.status(502).json({ error: '同步假日行事曆失敗', detail: error.message });
  }
});

api.post('/holidays/import', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const { csv } = req.body;
    if (!csv) {
      return res.status(400).json({ error: '請提供 CSV 內容' });
    }

    const rows = parseHolidayCsv(csv);
    if (rows.length === 0) {
      return res.status(400).json({ error: 'CSV 中沒有可匯入的日期資料' });
    }

    for (const row of rows) {
      await pool.execute(
        `INSERT INTO holidays (date, name, isHoliday, source) VALUES (?, ?, ?, 'dgpa')
         ON DUPLICATE KEY UPDATE name = VALUES(name), isHoliday = VALUES(isHoliday), source = 'dgpa'`,
        [row.date, row.name, row.isHoliday]
      );
    }

    res.json({ message: '國定假日匯入成功', imported: rows.length });
  } catch (error) {
    console.error('Error importing holidays:', error);
    res.status(400).json({ error: '匯入國定假日失敗', detail: error.message });
  }
});

api.delete('/holidays/:id', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const { id } = req.params;
    await pool.execute('DELETE FROM holidays WHERE id = ?', [id]);
    res.json({ message: '假日刪除成功' });
  } catch (error) {
    console.error('Error deleting holiday:', error);
    res.status(500).json({ error: '刪除假日失敗', detail: error.message });
  }
});

// 考勤 API 路由（僅 HR/主管）：資料來自外部打卡系統匯出的 .xls，透過員工的
// 「考勤帳號」比對到系統內的員工，未設定考勤帳號的匯入資料列會列在 unmatchedAccounts

// 考勤匯入範例檔：示範 parseAttendanceXls 預期的欄位格式（標題列＋日期欄位、
// 缺卡／休息日／請假／正常簽到退等各種儲存格內容範例），供 HR 依此格式整理資料
api.post('/overtime/import', requireRole(...STAFF_ROLES), companyWide(pool), (req, res, next) => {
  uploadImportFile.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next()));
}, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '請選擇要匯入的加班檔案' });
    let records;
    try { records = parseOvertimeXls(req.file.buffer); } catch (parseError) { return res.status(400).json({ error: parseError.message }); }
    if (records.length === 0) return res.status(400).json({ error: '檔案中沒有可匯入的加班紀錄' });
    const dryRun = req.body.dryRun === '1' || req.body.dryRun === 'true';
    const balanceMode = req.body.balanceMode === 'none' ? 'none' : 'apply';
    const result = await importOvertime(pool, records, { dryRun, balanceMode, actor: req.user.username, applyOvertime: applyOvertimeStatus, calculateCompHours });
    if (!dryRun) {
      await writeImportLog(pool, { kind: 'overtime', fileName: req.file.originalname, actor: req.user.username, total: result.total, imported: result.imported,
        skipped: result.total - result.imported, summary: { existing: result.existing, balanceMode, failed: result.failed.length } });
    }
    res.json({ message: dryRun ? '預覽完成（尚未寫入）' : '匯入完成', ...result });
  } catch (error) {
    console.error('Error importing overtime:', error);
    res.status(500).json({ error: '匯入加班紀錄失敗', detail: error.message });
  }
});

// 批次設定考勤帳號：貼上兩欄文字或上傳外部系統匯出檔，先預覽比對再確認
const accountMapError = (res, error, fallback) => {
  if (error instanceof AccountMapError) return res.status(error.status).json({ error: error.message });
  console.error(fallback, error);
  return res.status(500).json({ error: fallback, detail: error.message });
};
api.post('/attendance-accounts/preview', requireRole(...STAFF_ROLES), companyWide(pool), (req, res, next) => {
  uploadImportFile.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next()));
}, async (req, res) => {
  try {
    const entries = req.file ? parseAccountPairs(req.file.buffer) : parsePastedPairs(req.body.text);
    res.json({ rows: await previewMapping(pool, entries) });
  } catch (error) { accountMapError(res, error, '比對考勤帳號失敗'); }
});
api.get('/attendance-accounts/missing', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const employees = await listMissing(pool);
    res.json({ count: employees.length, employees: employees.slice(0, 50) });
  } catch (error) { accountMapError(res, error, '讀取未設定考勤帳號的員工失敗'); }
});
api.put('/employees/:employeeId/attendance-account', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    await setSingle(pool, req.params.employeeId, req.body.account);
    res.json({ message: '考勤帳號已更新' });
  } catch (error) { accountMapError(res, error, '更新考勤帳號失敗'); }
});
api.post('/attendance-accounts/apply', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const count = await applyMapping(pool, req.body.assignments);
    res.json({ message: '考勤帳號已設定', count });
  } catch (error) { accountMapError(res, error, '設定考勤帳號失敗'); }
});

// 核對假別餘額：已核准請假紀錄的合計 vs 目前已用天數，列出差異，確認後才套用
api.get('/leave-balances/reconcile', requireRole('admin', 'hr'), async (req, res) => {
  try { res.json({ rows: await reconcileRows(pool) }); } catch (error) { console.error('核對餘額失敗：', error); res.status(500).json({ error: '核對假別餘額失敗', detail: error.message }); }
});
api.post('/leave-balances/reconcile/apply', requireRole('admin', 'hr'), async (req, res) => {
  try { res.json({ message: '餘額已更新', count: await applyReconcile(pool, req.body.items, req.user) }); }
  catch (error) {
    if (error instanceof ReconcileError) return res.status(error.status).json({ error: error.message });
    console.error('套用餘額核對失敗：', error);
    res.status(500).json({ error: '套用餘額核對失敗', detail: error.message });
  }
});

api.get('/import-logs', requireRole(...STAFF_ROLES), companyWide(pool), async (req, res) => {
  try {
    const [rows] = await pool.execute('SELECT id, kind, fileName, actor, total, imported, skipped, summary, created_at FROM import_logs ORDER BY id DESC LIMIT 20');
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: '讀取匯入紀錄失敗', detail: error.message });
  }
});

api.get('/attendance/import-template', requireRole(...STAFF_ROLES), (req, res) => {
  const data = [
    ['部門', '人員帳號', '人員姓名', '班別', '07-01', '', '07-02', '', '07-03', ''],
    ['', '', '', '', '簽到', '簽退', '簽到', '簽退', '簽到', '簽退'],
    ['範例部門', 'employee01', '範例員工一', '09:00-18:00', '09:02', '18:05', '09:15', '18:00', '缺卡', '缺卡'],
    ['範例部門', 'employee02', '範例員工二', '09:00-18:00', '休息日', '休息日', '特休', '特休', '09:00', '18:10'],
  ];
  const worksheet = XLSX.utils.aoa_to_sheet(data);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, '考勤紀錄範例');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="attendance-import-template.xlsx"');
  res.send(buffer);
});

// 「考勤紀錄明細」格式的範例檔（新增；不影響上面逐日總表的範例與任何解析）
api.get('/attendance/import-detail-template', requireRole(...STAFF_ROLES), (req, res) => {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="attendance-detail-import-template.xlsx"');
  res.send(buildAttendanceDetailTemplate());
});

api.post('/attendance/import', requireRole(...STAFF_ROLES), companyWide(pool), (req, res, next) => {
  uploadImportFile.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message });
    }
    next();
  });
}, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: '請選擇要匯入的考勤檔案' });
    }
    // 「考勤紀錄明細」（一次打卡一列、含完整日期）不需要年度；舊的逐日總表（欄位是 07-01 這種）才要指定西元年
    const detail = isAttendanceDetail(req.file.buffer);
    const year = Number(req.body.year);
    if (!detail && (!year || year < 2000 || year > 2100)) {
      return res.status(400).json({ error: '請提供正確的西元年' });
    }

    let records;
    try {
      records = detail ? parseAttendanceDetail(req.file.buffer) : parseAttendanceXls(req.file.buffer, year);
    } catch (parseError) {
      return res.status(400).json({ error: parseError.message });
    }
    if (records.length === 0) {
      return res.status(400).json({ error: '檔案中沒有可匯入的考勤資料' });
    }

    const dryRun = req.body.dryRun === '1' || req.body.dryRun === 'true';
    const applied = await applyAttendanceRecords(pool, records, { dryRun });
    const { imported, skippedEdited, unmatchedAccounts, unmatchedNames, skippedSystem } = applied;

    if (!dryRun) {
      await writeImportLog(pool, { kind: 'attendance', fileName: req.file.originalname, actor: req.user.username, total: records.length, imported, skipped: records.length - imported,
        summary: { unmatchedAccounts: unmatchedAccounts.size, skippedSystemEmployees: skippedSystem.size } });
    }
    res.json({
      message: dryRun ? '預覽完成（尚未寫入）' : '匯入完成',
      dryRun,
      total: records.length,
      imported,
      skippedEdited,
      unmatchedAccounts: Array.from(unmatchedAccounts),
      suggestions: await suggestForUnmatched(pool, unmatchedNames),
      skippedSystemEmployees: Array.from(skippedSystem),
    });
  } catch (error) {
    console.error('Error importing attendance:', error);
    res.status(500).json({ error: '匯入考勤資料失敗', detail: error.message });
  }
});

// 某年月的考勤明細（可選員工篩選），供報表明細表使用。isLate/isEarlyLeave
// 判斷邏輯與 /attendance/summary 的遲到早退次數統計一致（同樣的容許緩衝分鐘數），
// 讓「明細列表」跟「統計次數」永遠對得上，不會各自維護一套邏輯而算出不同結果
// 自建打卡（階段 A）
function handlePunchError(res, error, fallback) {
  if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
  if (error instanceof PunchError) return res.status(error.status).json({ error: error.message, code: error.code, ...error.extra });
  console.error(fallback, error);
  return res.status(500).json({ error: fallback, detail: error.message });
}

const clientContext = (req) => ({ ip: normalizeIp(req.ip), userAgent: req.headers['user-agent'], deviceToken: req.headers['x-device-id'] });

api.get('/attendance/punch/status', async (req, res) => {
  try {
    res.json(await getPunchStatus(pool, req.user, clientContext(req)));
  } catch (error) {
    handlePunchError(res, error, '取得打卡狀態失敗');
  }
});

api.post('/attendance/punch', async (req, res) => {
  try {
    res.status(201).json({ message: req.body.type === 'in' ? '上班打卡成功' : '下班打卡成功', ...(await recordPunch(pool, req.user, { type: req.body.type, ...clientContext(req) })) });
  } catch (error) {
    handlePunchError(res, error, '打卡失敗');
  }
});

api.get('/attendance/punch/today', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    res.json(await todayOverview(pool));
  } catch (error) {
    handlePunchError(res, error, '取得今日出勤失敗');
  }
});

api.get('/attendance/punch/events', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    res.json(await listPunchEvents(pool, req.query));
  } catch (error) {
    handlePunchError(res, error, '取得打卡紀錄失敗');
  }
});

// 作廢與補登會改變出勤結果，僅 admin/hr，且必須填原因（留下稽核軌跡）
api.post('/attendance/punch/events/:id/void', requireRole('admin', 'hr'), async (req, res) => {
  try {
    const [[event]] = await pool.execute('SELECT employeeId FROM punch_events WHERE id = ?', [req.params.id]);
    if (event) await assertCanAdjust(pool, req.user, event.employeeId);
    await voidPunchEvent(pool, req.params.id, req.user.username, req.body.reason);
    res.json({ message: '已作廢該筆打卡紀錄（原始紀錄保留）' });
  } catch (error) {
    handlePunchError(res, error, '作廢失敗');
  }
});

api.post('/attendance/punch/correction', requireRole('admin', 'hr'), async (req, res) => {
  try {
    await assertCanAdjust(pool, req.user, req.body.employeeId);
    res.status(201).json({ message: '補登完成', ...(await addCorrection(pool, req.user.username, req.body)) });
  } catch (error) {
    handlePunchError(res, error, '補登失敗');
  }
});

api.get('/attendance/settings', requireRole('admin', 'hr'), async (req, res) => {
  try {
    res.json({ ...(await getAttendanceSettings(pool)), yourIp: normalizeIp(req.ip) });
  } catch (error) {
    handlePunchError(res, error, '取得打卡設定失敗');
  }
});

api.put('/attendance/settings', requireRole('admin', 'hr'), async (req, res) => {
  try {
    await saveAttendanceSettings(pool, req.body);
    res.json({ message: '打卡設定已儲存' });
  } catch (error) {
    res.status(400).json({ error: '儲存打卡設定失敗', detail: error.message });
  }
});

api.get('/attendance/devices', requireRole('admin', 'hr'), async (req, res) => {
  try {
    res.json(await listDevices(pool));
  } catch (error) {
    handlePunchError(res, error, '取得裝置清單失敗');
  }
});

api.post('/attendance/devices/:id/:action(approve|revoke)', requireRole('admin', 'hr'), async (req, res) => {
  try {
    await setDeviceStatus(pool, req.params.id, req.params.action === 'approve' ? 'approved' : 'revoked', req.user.username);
    res.json({ message: req.params.action === 'approve' ? '已核准裝置' : '已停用裝置' });
  } catch (error) {
    handlePunchError(res, error, '更新裝置狀態失敗');
  }
});

api.put('/attendance/source', requireRole('admin', 'hr'), async (req, res) => {
  try {
    res.json({ message: '出勤來源已更新', updated: await setAttendanceSource(pool, req.body) });
  } catch (error) {
    res.status(400).json({ error: '更新出勤來源失敗', detail: error.message });
  }
});

// 自建打卡階段 B：班表、補卡申請、公出、缺卡異常、工時警示
function handleScheduleError(res, error, fallback) {
  if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
  if (error instanceof ScheduleError) return res.status(error.status).json({ error: error.message });
  return handlePunchError(res, error, fallback);
}

api.get('/schedule/shift-types', requireRole(...STAFF_ROLES), async (req, res) => {
  try { res.json(await listShiftTypes(pool)); } catch (error) { handleScheduleError(res, error, '取得班別失敗'); }
});
api.post('/schedule/shift-types', requireRole('admin', 'hr'), async (req, res) => {
  try { res.status(201).json({ id: await createShiftType(pool, req.body), message: '班別已建立' }); } catch (error) { handleScheduleError(res, error, '建立班別失敗'); }
});
api.put('/schedule/shift-types/:id', requireRole('admin', 'hr'), async (req, res) => {
  try { await updateShiftType(pool, req.params.id, req.body); res.json({ message: '班別已更新' }); } catch (error) { handleScheduleError(res, error, '更新班別失敗'); }
});
api.delete('/schedule/shift-types/:id', requireRole('admin', 'hr'), async (req, res) => {
  try { await deleteShiftType(pool, req.params.id); res.json({ message: '班別已刪除' }); } catch (error) { handleScheduleError(res, error, '刪除班別失敗'); }
});

api.get('/schedule', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const data = await getMonthSchedule(pool, req.query.month, req.query.department);
    data.warnings = await checkMonth(pool, req.query.month, data.employees.map((e) => e.employeeId));
    res.json(data);
  } catch (error) { handleScheduleError(res, error, '取得班表失敗'); }
});
api.post('/schedule/preview', requireRole(...STAFF_ROLES), ownScheduleOnly(pool), async (req, res) => {
  try { res.json({ results: await previewScenarios(pool, req.body.scenarios) }); } catch (error) { handleScheduleError(res, error, '預覽班表警示失敗'); }
});
api.get('/schedule/team', async (req, res) => {
  try {
    if (!req.user.employeeId) return res.json({ employees: [], rows: [], shiftTypes: [] });
    res.json(await getTeamSchedule(pool, req.user.employeeId, req.query.month));
  } catch (error) { handleScheduleError(res, error, '取得部門班表失敗'); }
});
api.get('/schedule/mine', async (req, res) => {
  try {
    if (!req.user.employeeId) return res.json([]);
    res.json(await getMyPublishedSchedule(pool, req.user.employeeId, req.query.from, req.query.to));
  } catch (error) { handleScheduleError(res, error, '取得我的班表失敗'); }
});
api.put('/schedule/cells', requireRole(...STAFF_ROLES), ownScheduleOnly(pool), async (req, res) => {
  try { res.json({ message: '班表已儲存', changed: await setCells(pool, req.user.username, req.body.cells) }); } catch (error) { handleScheduleError(res, error, '儲存班表失敗'); }
});
api.post('/schedule/fill', requireRole(...STAFF_ROLES), ownScheduleOnly(pool), async (req, res) => {
  try { res.json({ message: '已填入班表', changed: await fillSchedule(pool, req.user.username, req.body) }); } catch (error) { handleScheduleError(res, error, '填入班表失敗'); }
});
api.post('/schedule/pattern', requireRole(...STAFF_ROLES), ownScheduleOnly(pool), async (req, res) => {
  try {
    const cells = await expandPatternCells(pool, req.body);
    assertCellsInScope(req.scheduleScope, cells);
    res.json({ message: '已依輪替樣式預排', changed: await setCells(pool, req.user.username, cells) });
  } catch (error) { handleScheduleError(res, error, '預排班表失敗'); }
});
api.post('/schedule/coverage', requireRole(...STAFF_ROLES), ownScheduleOnly(pool), async (req, res) => {
  try {
    const cells = await expandCoverageCells(pool, req.body);
    assertCellsInScope(req.scheduleScope, cells);
    let changed = 0;
    for (let i = 0; i < cells.length; i += 5000) changed += await setCells(pool, req.user.username, cells.slice(i, i + 5000));
    res.json({ message: '已依需求人數自動排班', changed });
  } catch (error) { handleScheduleError(res, error, '自動排班失敗'); }
});
api.post('/schedule/duty', requireRole(...STAFF_ROLES), ownScheduleOnly(pool), async (req, res) => {
  try {
    const cells = await expandDutyCells(pool, req.body);
    assertCellsInScope(req.scheduleScope, cells);
    let changed = 0;
    for (let i = 0; i < cells.length; i += 5000) changed += await setCells(pool, req.user.username, cells.slice(i, i + 5000));
    res.json({ message: '已依值班輪替排班', changed });
  } catch (error) { handleScheduleError(res, error, '值班輪替排班失敗'); }
});
api.get('/schedule/excel-template', requireRole(...STAFF_ROLES), ownScheduleOnly(pool), async (req, res) => {
  try {
    const month = String(req.query.month || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ScheduleError(400, '月份格式不正確（需 YYYY-MM）');
    const buffer = await buildScheduleWorkbook(pool, month, req.query.department);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="schedule-${month}.xlsx"`);
    res.send(buffer);
  } catch (error) { handleScheduleError(res, error, '下載班表範本失敗'); }
});
// 匯入只做解析、檢查與預覽，不寫入；前端確認後再呼叫 PUT /schedule/cells
api.post('/schedule/excel-preview', requireRole(...STAFF_ROLES), ownScheduleOnly(pool), (req, res, next) => {
  uploadImportFile.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next()));
}, async (req, res) => {
  try {
    if (!req.file) throw new ScheduleError(400, '請選擇要匯入的 Excel 檔案');
    const parsed = await parseScheduleWorkbook(pool, req.file.buffer, String(req.body.month || ''), { blankShiftTypeId: req.body.blankShiftTypeId });
    // 主管匯入整份班表時，只保留自己部門的列
    let skippedOtherDepartment = 0;
    let skippedPast = 0;
    if (req.scheduleScope) {
      const { ids } = req.scheduleScope;
      skippedOtherDepartment = new Set(parsed.cells.filter((c) => !ids.has(c.employeeId)).map((c) => c.employeeId)).size;
      parsed.cells = parsed.cells.filter((c) => ids.has(c.employeeId));
      skippedPast = parsed.cells.filter((c) => c.date < req.scheduleScope.today).length;
      parsed.cells = parsed.cells.filter((c) => c.date >= req.scheduleScope.today);
      parsed.employees = new Set(parsed.cells.map((c) => c.employeeId)).size;
    }
    const preview = parsed.cells.length > 0 ? (await previewScenarios(pool, [{ key: 'import', cells: parsed.cells }])).import : null;
    res.json({ ...parsed, preview, skippedOtherDepartment, skippedPast });
  } catch (error) { handleScheduleError(res, error, '解析班表檔案失敗'); }
});
api.put('/branding/favicon', requireRole('admin'), (req, res, next) => {
  uploadImportFile.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next()));
}, async (req, res) => {
  try {
    await setFavicon(pool, req.file?.buffer);
    res.json({ message: '分頁圖示已更新', ...(await getBranding(pool)) });
  } catch (error) {
    if (error instanceof BrandingError) return res.status(error.status).json({ error: error.message });
    console.error('Error setting favicon:', error);
    res.status(500).json({ error: '更新分頁圖示失敗' });
  }
});
api.put('/branding/title', requireRole('admin'), async (req, res) => {
  try {
    await setSiteTitle(pool, req.body?.title);
    res.json({ message: '分頁標題已更新', ...(await getBranding(pool)) });
  } catch (error) {
    if (error instanceof BrandingError) return res.status(error.status).json({ error: error.message });
    console.error('Error setting site title:', error);
    res.status(500).json({ error: '更新分頁標題失敗' });
  }
});
api.delete('/branding/favicon', requireRole('admin'), async (req, res) => {
  try { await clearFavicon(pool); res.json({ message: '已還原預設圖示', ...(await getBranding(pool)) }); } catch (error) { console.error('Error clearing favicon:', error); res.status(500).json({ error: '還原預設圖示失敗' }); }
});
api.post('/schedule/clear-unpublished', requireRole(...STAFF_ROLES), ownScheduleOnly(pool), async (req, res) => {
  try { res.json({ message: '已清空未發布的班表', deleted: await clearUnpublished(pool, req.body.month, req.body.department, req.scheduleScope?.today) }); } catch (error) { handleScheduleError(res, error, '清空班表失敗'); }
});
api.post('/schedule/publish', requireRole(...STAFF_ROLES), ownScheduleOnly(pool), async (req, res) => {
  try {
    const published = await publishSchedule(pool, req.body.month, req.body.department);
    if (published > 0) syncAfterPublish(pool, req.user, { month: req.body.month, department: req.body.department });   // 開啟「發布時推送」才會真的推（背景執行，不擋發布）
    res.json({ message: '班表已發布，員工現在看得到了', published });
  } catch (error) { handleScheduleError(res, error, '發布班表失敗'); }
});

// 補卡與公出：員工提出，STAFF_ROLES（主管、HR）審核
api.post('/punch-requests/correction', async (req, res) => {
  try {
    const id = await createCorrectionRequest(pool, req.user.employeeId, req.body);
    await approvals.createFor('correction', id);
    notifyPending(pool, 'correction', id);
    res.status(201).json({ id, message: '補卡申請已送出' });
  } catch (error) { handlePunchError(res, error, '送出補卡申請失敗'); }
});
api.get('/punch-requests/correction', async (req, res) => {
  try {
    const isStaff = STAFF_ROLES.includes(req.user.role);
    const rows = await listCorrectionRequests(pool, { employeeId: isStaff && req.query.all === '1' ? undefined : req.user.employeeId, status: req.query.status });
    res.json(await approvals.annotate(req.user, 'correction', rows));
  } catch (error) { handlePunchError(res, error, '取得補卡申請失敗'); }
});
api.post('/punch-requests/correction/:id/review', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { action, note } = req.body;
    if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: '審核動作不正確' });
    const result = await approvals.review(req.user, 'correction', Number(req.params.id), { status: action === 'approve' ? 'approved' : 'rejected', reviewNote: note });
    res.json({ message: action !== 'approve' ? '已退回' : result.done ? '已核准並補登打卡' : '已核准本關，送下一關' });
  } catch (error) { handlePunchError(res, error, '審核補卡申請失敗'); }
});
api.post('/punch-requests/outing', async (req, res) => {
  try {
    const id = await createOutingRequest(pool, req.user.employeeId, req.body);
    await approvals.createFor('outing', id);
    notifyPending(pool, 'outing', id);
    res.status(201).json({ id, message: '公出申請已送出' });
  } catch (error) { handlePunchError(res, error, '送出公出申請失敗'); }
});
api.get('/punch-requests/outing', async (req, res) => {
  try {
    const isStaff = STAFF_ROLES.includes(req.user.role);
    const rows = await listOutingRequests(pool, { employeeId: isStaff && req.query.all === '1' ? undefined : req.user.employeeId, status: req.query.status });
    res.json(await approvals.annotate(req.user, 'outing', rows));
  } catch (error) { handlePunchError(res, error, '取得公出申請失敗'); }
});
api.post('/punch-requests/outing/:id/review', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { action, note } = req.body;
    if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: '審核動作不正確' });
    const result = await approvals.review(req.user, 'outing', Number(req.params.id), { status: action === 'approve' ? 'approved' : 'rejected', reviewNote: note });
    res.json({ message: action !== 'approve' ? '已退回' : result.done ? '已核准公出' : '已核准本關，送下一關' });
  } catch (error) { handlePunchError(res, error, '審核公出申請失敗'); }
});

// 遲到、早退寬限規則（依考勤地點名稱含有特定字）：管理員、人資
const graceRuleError = (res, error, fallback) => {
  if (error instanceof GraceRuleError) return res.status(error.status).json({ error: error.message });
  console.error(fallback, error);
  return res.status(500).json({ error: fallback, detail: error.message });
};
api.get('/attendance/grace-rules', requireRole('admin', 'hr'), async (req, res) => {
  try { res.json(await listGraceRules(pool)); } catch (error) { graceRuleError(res, error, '讀取寬限規則失敗'); }
});
registerAttendanceConfirmRoutes(api, { pool, requireRole });
registerNoPunchFillRoutes(api, { pool, requireRole });
registerScheduleSyncRoutes(api, { pool, requireRole });
registerSjdcCloudRoutes(api, { pool, requireRole, companyWide, deps: { applyLeave: applyLeaveStatus, applyOvertime: applyOvertimeStatus, calculateCompHours } });
registerAttendanceCorrectionRoutes(api, { pool, requireRole });
api.get('/attendance/grace-settings', requireRole('admin', 'hr'), async (req, res) => {
  try { res.json(await getOffsiteSettings(pool)); } catch (error) { graceRuleError(res, error, '讀取外出打卡設定失敗'); }
});
api.put('/attendance/grace-settings', requireRole('admin', 'hr'), async (req, res) => {
  try { await saveOffsiteSettings(pool, req.body); res.json({ message: '外出打卡設定已儲存' }); } catch (error) { graceRuleError(res, error, '儲存外出打卡設定失敗'); }
});
api.get('/attendance/must-leave-settings', requireRole('admin', 'hr'), async (req, res) => {
  try { res.json(await getMustLeaveSettings(pool)); } catch (error) { graceRuleError(res, error, '讀取需請假設定失敗'); }
});
api.put('/attendance/must-leave-settings', requireRole('admin', 'hr'), async (req, res) => {
  try { await saveMustLeaveSettings(pool, req.body); res.json({ message: '需請假設定已儲存' }); } catch (error) { graceRuleError(res, error, '儲存需請假設定失敗'); }
});
api.post('/attendance/grace-rules', requireRole('admin', 'hr'), async (req, res) => {
  try { res.status(201).json({ id: await createGraceRule(pool, req.body), message: '寬限規則已新增' }); } catch (error) { graceRuleError(res, error, '新增寬限規則失敗'); }
});
api.put('/attendance/grace-rules/:id', requireRole('admin', 'hr'), async (req, res) => {
  try { await updateGraceRule(pool, req.params.id, req.body); res.json({ message: '寬限規則已更新' }); } catch (error) { graceRuleError(res, error, '更新寬限規則失敗'); }
});
api.delete('/attendance/grace-rules/:id', requireRole('admin', 'hr'), async (req, res) => {
  try { await deleteGraceRule(pool, req.params.id); res.json({ message: '寬限規則已刪除' }); } catch (error) { graceRuleError(res, error, '刪除寬限規則失敗'); }
});

api.get('/attendance/exceptions', requireRole(...STAFF_ROLES), async (req, res) => {
  try { res.json(await listPunchExceptions(pool, req.query)); } catch (error) { handlePunchError(res, error, '取得缺卡異常失敗'); }
});
api.post('/attendance/exceptions/run', requireRole('admin', 'hr'), async (req, res) => {
  try { res.json({ message: '缺卡偵測完成', ...(await detectPunchExceptions(pool)) }); } catch (error) { handlePunchError(res, error, '缺卡偵測失敗'); }
});
api.get('/attendance/compliance', requireRole(...STAFF_ROLES), async (req, res) => {
  try { res.json(await getCompliance(pool, req.query.month)); } catch (error) { res.status(400).json({ error: '取得工時警示失敗', detail: error.message }); }
});

// 打卡異常統計（含員工個人的被擋紀錄，僅 admin/hr）
api.get('/attendance/stats', requireRole('admin', 'hr'), async (req, res) => {
  try {
    res.json(await getPunchStats(pool, req.query));
  } catch (error) {
    res.status(400).json({ error: '取得打卡異常統計失敗', detail: error.message });
  }
});

api.get('/attendance/records', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { year, month, employeeId } = req.query;
    // 可改用日期範圍（可跨月，最多 92 天）：給 from 與 to（YYYY-MM-DD）就以範圍為準，否則用年月
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    const byRange = dateRe.test(String(req.query.from ?? '')) && dateRe.test(String(req.query.to ?? ''));
    if (byRange) {
      if (req.query.from > req.query.to) return res.status(400).json({ error: '起日不能晚於迄日' });
      if ((Date.parse(req.query.to) - Date.parse(req.query.from)) / 86400000 > 92) return res.status(400).json({ error: '日期範圍最多 92 天' });
    } else if (!year || !month) {
      return res.status(400).json({ error: '請提供年月' });
    }
    const params = byRange ? [String(req.query.from), String(req.query.to)] : [String(year), String(month).padStart(2, '0')];
    let query = `
      SELECT a.*, ${exemptColumn('a')}, e.name as employeeName, e.department
      FROM attendance_records a
      LEFT JOIN employees e ON a.employeeId = e.employeeId
      WHERE ${byRange ? 'a.date BETWEEN ? AND ?' : "DATE_FORMAT(a.date, '%Y-%m') = CONCAT(?, '-', ?)"}
    `;
    if (employeeId) {
      query += ' AND a.employeeId = ?';
      params.push(employeeId);
    }
    if (req.query.department) {
      query += ' AND e.department = ?';
      params.push(req.query.department);
    }
    query += ' ORDER BY a.date, a.employeeId';
    const [rows] = await pool.execute(query, params);
    // 時薪人員：附上這一天依打卡算出的工時（分鐘），畫面顯示並標示超過 8 小時
    const ids = [...new Set(rows.map((r) => r.employeeId))];
    const rules = new Map();
    if (ids.length > 0) {
      const [comps] = await pool.query(
        `SELECT c.employeeId, c.hourlyMode, c.hourlyBreakMinutes FROM employee_compensation c
         WHERE c.employeeId IN (?) AND c.payType = 'hourly' AND c.effectiveDate = (SELECT MAX(c2.effectiveDate) FROM employee_compensation c2 WHERE c2.employeeId = c.employeeId AND c2.effectiveDate <= LAST_DAY(?))`,
        [ids, byRange ? String(req.query.from) : `${year}-${String(month).padStart(2, '0')}-01`]);
      for (const c of comps) rules.set(c.employeeId, { mode: c.hourlyMode === 'shift' ? 'shift' : 'flex', breakMinutes: Number(c.hourlyBreakMinutes) || 0 });
    }
    const grace = await loadGrace(pool);
    await attachLeave(pool, rows);
    res.json(rows.map(({ originalSnapshot, ...r }) => {
      const rule = rules.get(r.employeeId);
      const work = rule ? dayWorkMinutes(r, rule) : null;
      const g = evaluateDay(r, grace);
      return { ...r, flexTime: !!r.flexTime, flexShort: !!g.flex, workedMinutes: g.workedMinutes ?? null, totalMinutes: dayHoursMinutes(r), needLeave: !!g.needLeave, requiredMinutes: g.requiredMinutes ?? null, isLate: g.lateMinutes > 0, isEarlyLeave: g.earlyMinutes > 0, lateMinutes: g.lateMinutes, earlyMinutes: g.earlyMinutes, lateRule: g.lateRule?.keyword ?? null, earlyRule: g.earlyRule?.keyword ?? null, lateGrace: g.lateGrace, earlyGrace: g.earlyGrace, canRestore: !!r.manualEdited && !!originalSnapshot, workMinutes: work ? work.minutes : null, workOver: work ? work.minutes > OVERTIME_REMIND_MINUTES : false };
    }));
  } catch (error) {
    console.error('Error fetching attendance records:', error);
    res.status(500).json({ error: '獲取考勤紀錄失敗', detail: error.message });
  }
});

// 某年月每位員工的統計摘要：正常/缺卡/請假/休息天數與遲到早退次數。
// 遲到早退只在 status='normal' 且有排班時間可比對時計算，寬限依預設與打卡地點規則（見 graceRules.js）
// 分鐘的緩衝；跨夜班別（如 18:00-06:00）的早退判斷用時間字串直接比較會不準，
// 屬已知限制，跨夜班別的紀錄目前很少見所以先不特別處理
// 考勤紀錄的手動修改：管理員、人資；修改匯入或系統的單日紀錄（必填原因），重新匯入不覆蓋，鎖定的薪資月份不能改
const recordEditError = (res, error, fallback) => {
  if (error instanceof RecordEditError) return res.status(error.status).json({ error: error.message });
  console.error(fallback, error);
  return res.status(500).json({ error: fallback, detail: error.message });
};
api.post('/attendance/records', requireRole('admin', 'hr'), async (req, res) => {
  try { res.status(201).json({ id: await createAttendanceRecord(pool, req.body, req.user.username), message: '考勤紀錄已新增' }); } catch (error) { recordEditError(res, error, '新增考勤紀錄失敗'); }
});
api.put('/attendance/records/:id', requireRole('admin', 'hr'), async (req, res) => {
  try { await updateAttendanceRecord(pool, req.params.id, req.body, req.user.username); res.json({ message: '考勤紀錄已更新' }); } catch (error) { recordEditError(res, error, '修改考勤紀錄失敗'); }
});
api.post('/attendance/records/:id/restore', requireRole('admin', 'hr'), async (req, res) => {
  try { await restoreAttendanceRecord(pool, req.params.id); res.json({ message: '已還原成匯入的原始值' }); } catch (error) { recordEditError(res, error, '還原考勤紀錄失敗'); }
});
api.delete('/attendance/records/:id', requireRole('admin', 'hr'), async (req, res) => {
  try { await deleteAttendanceRecord(pool, req.params.id); res.json({ message: '考勤紀錄已刪除' }); } catch (error) { recordEditError(res, error, '刪除考勤紀錄失敗'); }
});

api.get('/attendance/summary', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { year, month } = req.query;
    if (!year || !month) {
      return res.status(400).json({ error: '請提供年月' });
    }
    // 遲到、早退依「預設寬限＋打卡地點規則」逐日判定後再統計（與考勤紀錄、薪資一致）
    const [records] = await pool.execute(
      `SELECT a.*, ${exemptColumn('a')}, e.name as employeeName, e.department FROM attendance_records a LEFT JOIN employees e ON a.employeeId = e.employeeId
       WHERE DATE_FORMAT(a.date, '%Y-%m') = CONCAT(?, '-', ?)`, [String(year), String(month).padStart(2, '0')]);
    const grace = await loadGrace(pool);
    await attachLeave(pool, records);
    const byEmployee = new Map();
    for (const r of records) {
      const s = byEmployee.get(r.employeeId) ?? { employeeId: r.employeeId, employeeName: r.employeeName, department: r.department, totalDays: 0, normalDays: 0, missingDays: 0, dayOffDays: 0, leaveDays: 0, lateCount: 0, earlyLeaveCount: 0 };
      s.totalDays += 1;
      if (r.status === 'normal') s.normalDays += 1; else if (r.status === 'missing') s.missingDays += 1; else if (r.status === 'day_off') s.dayOffDays += 1; else if (r.status === 'leave') s.leaveDays += 1;
      const g = evaluateDay(r, grace);
      if (g.lateMinutes > 0) s.lateCount += 1;
      if (g.earlyMinutes > 0) s.earlyLeaveCount += 1;
      byEmployee.set(r.employeeId, s);
    }
    const rows = [...byEmployee.values()].sort((a, b) => String(a.department ?? '').localeCompare(String(b.department ?? '')) || a.employeeId.localeCompare(b.employeeId));
    res.json(rows);
  } catch (error) {
    console.error('Error fetching attendance summary:', error);
    res.status(500).json({ error: '獲取考勤統計失敗', detail: error.message });
  }
});

// 請假紀錄匯入範例檔：示範 parseLeaveXls 預期的欄位格式，標題列與真實外部系統
// 匯出的檔案一致，範例資料展示「請假天數」與「請假時數」兩種填法
api.get('/leaves/import-template', requireRole(...STAFF_ROLES), (req, res) => {
  const data = [
    ['部門名稱', '人員帳號', '人員姓名', '假別', '事件項目', '事件發生日', '請假開始時間', '請假結束時間', '請假天數', '請假時數', '請假分鐘數', '是否計入出勤時數', '請假原因', '紀錄來源', '狀態', '申請時間', '附件1'],
    ['範例部門', 'employee01', '範例員工一', '特休', '', '', '2026/01/05 09:00:00', '2026/01/05 18:00:00', '1', '', '', '否', '', '請假申請單', '已生效', '2026/01/01 10:00', ''],
    ['範例部門', 'employee02', '範例員工二', '病假', '', '', '2026/01/06 17:00:00', '2026/01/06 18:00:00', '', '1', '', '否', '去看醫生', '請假申請單', '已生效', '2026/01/06 16:00', ''],
  ];
  const worksheet = XLSX.utils.aoa_to_sheet(data);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, '請假紀錄範例');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="leave-import-template.xlsx"');
  res.send(buffer);
});

// 請假紀錄匯入 API（僅 HR/主管）：資料來自外部打卡系統匯出的「請假紀錄」.xls，
// 透過員工的「考勤帳號」比對到系統內的員工，用於補齊「報表 → 請假分析」在正式
// 數位化請假申請功能上線前的歷史/既有請假資料，不會寫入 leave_applications，
// 也不影響假別餘額或核准流程，純粹供報表統計使用
api.post('/leaves/import', requireRole(...STAFF_ROLES), companyWide(pool), (req, res, next) => {
  uploadImportFile.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message });
    }
    next();
  });
}, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: '請選擇要匯入的請假紀錄檔案' });
    }

    let records;
    try {
      records = parseLeaveXls(req.file.buffer);
    } catch (parseError) {
      return res.status(400).json({ error: parseError.message });
    }
    if (records.length === 0) {
      return res.status(400).json({ error: '檔案中沒有可匯入的請假紀錄' });
    }

    // 請假轉成正式的請假紀錄（核准後比照系統內申請：扣抵餘額、納入薪資）；dryRun 只預覽不寫入
    const dryRun = req.body.dryRun === '1' || req.body.dryRun === 'true';
    const balanceMode = req.body.balanceMode === 'none' ? 'none' : 'apply';
    const result = await importLeaves(pool, records, { dryRun, balanceMode, actor: req.user.username, applyLeave: applyLeaveStatus });
    if (!dryRun) {
      await writeImportLog(pool, {
        kind: 'leave', fileName: req.file.originalname, actor: req.user.username, total: result.total, imported: result.imported,
        skipped: result.total - result.imported, summary: { existing: result.existing, balanceMode, unmatchedTypes: result.unmatchedTypes, failed: result.failed.length },
      });
    }
    res.json({ message: dryRun ? '預覽完成（尚未寫入）' : '匯入完成', ...result });
  } catch (error) {
    console.error('Error importing leave records:', error);
    res.status(500).json({ error: '匯入請假紀錄失敗', detail: error.message });
  }
});

// 加班申請 API 路由

// year 為選填的年度篩選（依加班日期），用途同 /leave-applications 的 year 參數
api.get('/overtime-applications', async (req, res) => {
  try {
    // employee 角色只能看到自己的加班紀錄
    const isEmployee = req.user.role === 'employee';
    const { year } = req.query;
    const conditions = [];
    const params = [];
    if (isEmployee) {
      conditions.push('o.employeeId = ?');
      params.push(req.user.employeeId);
    }
    if (year) {
      conditions.push('YEAR(o.date) = ?');
      params.push(year);
    }
    const [rows] = await pool.execute(`
      SELECT
        o.*,
        e.name as employee
      FROM overtime_applications o
      LEFT JOIN employees e ON o.employeeId = e.employeeId
      ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY o.created_at DESC
    `, params);
    res.json(await approvals.annotate(req.user, 'overtime', rows));
  } catch (error) {
    console.error('Error fetching overtime applications:', error);
    res.status(500).json({ error: '獲取加班申請失敗', detail: error.message });
  }
});

api.post('/overtime-applications', async (req, res) => {
  try {
    // employee 角色只能為自己申請，強制以登入帳號綁定的 employeeId 覆蓋前端傳入值
    const employeeId = req.user.role === 'employee' ? req.user.employeeId : req.body.employeeId;
    const { date, startTime, endTime, reason, compensationType } = req.body;
    if (!employeeId || !date || !startTime || !endTime || !reason) {
      return res.status(400).json({ error: '所有必填欄位皆需填寫' });
    }

    await assertInScope(pool, req.user, employeeId);

    // 自動扣除與中午 12:00-13:00 午休時段重疊的部分，避免整天加班橫跨午休時多算時數
    const hours = calculateWorkingHours(startTime, endTime);
    if (!(hours > 0)) {
      return res.status(400).json({ error: '扣除午休時段後時數需大於 0，請確認開始與結束時間' });
    }

    const [holidayRows] = await pool.execute('SELECT isHoliday FROM holidays WHERE date = ?', [date]);
    const dayOfWeek = new Date(date).getUTCDay();
    const onHoliday = holidayRows.length > 0
      ? Boolean(holidayRows[0].isHoliday)
      : (dayOfWeek === 0 || dayOfWeek === 6);

    const finalCompensationType = compensationType === 'comp' ? 'comp' : 'pay';
    const compHours = calculateCompHours(hours);

    const [result] = await pool.execute(
      'INSERT INTO overtime_applications (employeeId, date, startTime, endTime, hours, reason, onHoliday, compensationType, compHours, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [employeeId, date, startTime, endTime, hours, reason, onHoliday, finalCompensationType, compHours, 'pending']
    );

    const [newApplication] = await pool.execute(`
      SELECT o.*, e.name as employee
      FROM overtime_applications o
      LEFT JOIN employees e ON o.employeeId = e.employeeId
      WHERE o.id = ?
    `, [result.insertId]);

    const application = newApplication[0];
    sendNotification(
      pool,
      '新的加班申請待審核',
      `${application.employee}（${application.employeeId}）提交了一筆加班申請（${application.date} ${application.startTime}-${application.endTime}，共 ${application.hours} 小時），請至系統審核。`
    );

    await approvals.createFor('overtime', result.insertId);
    notifyPending(pool, 'overtime', result.insertId);

    res.json(application);
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error creating overtime application:', error);
    res.status(500).json({ error: '新增加班申請失敗', detail: error.message });
  }
});

async function applyOvertimeStatus(id, { status, reviewNote, approver }) {
  const [beforeRows] = await pool.execute(
    'SELECT employeeId, date, compensationType, compHours, status as previousStatus FROM overtime_applications WHERE id = ?',
    [id]
  );
  const application = beforeRows[0];
  if (!application) throw new AccessError('找不到該筆加班申請', 404, 'NOT_FOUND');

  // 換補休的加班一旦補休已被請假申請使用，就不能取消核准，否則額度會變成負的
  if (application.compensationType === 'comp' && status !== 'approved' && application.previousStatus === 'approved') {
    const [grantRows] = await pool.execute('SELECT usedHours FROM comp_time_grants WHERE overtimeApplicationId = ?', [id]);
    if (grantRows[0] && grantRows[0].usedHours > 0) {
      throw new AccessError('這筆加班換算的補休已被請假使用，無法取消核准', 400, 'COMP_USED');
    }
  }

  await pool.execute(
    'UPDATE overtime_applications SET status = ?, approver = ?, reviewNote = ? WHERE id = ?',
    [status, approver, reviewNote || null, id]
  );

  // 選擇換補休的加班申請：核准時依工作時數 1:1 開立補休額度（6 個月內休畢），取消核准時移除
  if (application.compensationType === 'comp') {
    if (status === 'approved' && application.previousStatus !== 'approved') {
      const deadline = addMonths(application.date, 6);
      await pool.execute(
        'INSERT INTO comp_time_grants (employeeId, overtimeApplicationId, hours, deadline) VALUES (?, ?, ?, ?)',
        [application.employeeId, id, application.compHours, deadline]
      );
    } else if (status !== 'approved' && application.previousStatus === 'approved') {
      await pool.execute('DELETE FROM comp_time_grants WHERE overtimeApplicationId = ?', [id]);
    }
  }
}

api.put('/overtime-applications/:id/status', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const { id } = req.params;
    const { status, reviewNote } = req.body; // 審核者不採用前端傳入的值
    await approvals.review(req.user, 'overtime', Number(id), { status, reviewNote });

    const [updatedApplication] = await pool.execute(`
      SELECT o.*, e.name as employee
      FROM overtime_applications o
      LEFT JOIN employees e ON o.employeeId = e.employeeId
      WHERE o.id = ?
    `, [id]);

    res.json(updatedApplication[0]);
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error updating overtime application status:', error);
    res.status(500).json({ error: '更新加班申請狀態失敗', detail: error.message });
  }
});

// 補休額度 API 路由

// 查詢補休額度明細（哪幾筆加班換來的、各自到期日與使用狀況）；
// employee 角色只能看自己的，HR/主管可用 employeeId 篩選或看全公司
api.get('/comp-time-grants', async (req, res) => {
  try {
    const isEmployee = req.user.role === 'employee';
    const employeeId = isEmployee ? req.user.employeeId : req.query.employeeId;
    const params = [];
    let query = `
      SELECT ctg.*, e.name as employee, o.date as overtimeDate, o.hours as overtimeHours
      FROM comp_time_grants ctg
      LEFT JOIN employees e ON ctg.employeeId = e.employeeId
      LEFT JOIN overtime_applications o ON ctg.overtimeApplicationId = o.id
    `;
    if (employeeId) {
      query += ' WHERE ctg.employeeId = ?';
      params.push(employeeId);
    }
    query += ' ORDER BY ctg.deadline ASC';
    const [rows] = await pool.execute(query, params);
    res.json(rows);
  } catch (error) {
    console.error('Error fetching comp time grants:', error);
    res.status(500).json({ error: '獲取補休額度失敗', detail: error.message });
  }
});

// 手動核給補休（導入前累積的、特殊情況）：只有人資／管理員；不對應加班申請，必須有期限與原因
api.post('/comp-time-grants', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const { employeeId, deadline } = req.body;
    const hours = Math.round(Number(req.body.hours) * 10) / 10;
    const note = String(req.body.note ?? '').trim();
    if (!(hours > 0) || hours > 999) return res.status(400).json({ error: '補休時數必須大於 0（最多 999 小時，以 0.1 小時為單位）' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(deadline ?? ''))) return res.status(400).json({ error: '請填寫應休畢期限' });
    if (!note) return res.status(400).json({ error: '請填寫核給原因' });
    const [[employee]] = await pool.query('SELECT employeeId FROM employees WHERE employeeId = ? AND active = TRUE', [employeeId]);
    if (!employee) return res.status(404).json({ error: '找不到該員工' });
    const [result] = await pool.execute(
      'INSERT INTO comp_time_grants (employeeId, overtimeApplicationId, hours, deadline, note, createdBy) VALUES (?, NULL, ?, ?, ?, ?)',
      [employeeId, hours, deadline, note.slice(0, 255), req.user.username]);
    await logLeaveAdjustment(pool, req.user, { employeeId, action: 'comp_grant', refId: result.insertId, after: `${hours} 小時`, detail: `手動核給補休（期限 ${deadline}）：${note.slice(0, 120)}` });
    res.status(201).json({ id: result.insertId, message: '已核給補休' });
  } catch (error) {
    console.error('Error creating manual comp grant:', error);
    res.status(500).json({ error: '核給補休失敗', detail: error.message });
  }
});

// 刪除手動核給：只限還沒被使用、也沒結算的（加班換來的額度由加班申請的核准狀態決定）
api.delete('/comp-time-grants/:id', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const [[grant]] = await pool.execute('SELECT * FROM comp_time_grants WHERE id = ?', [req.params.id]);
    if (!grant) return res.status(404).json({ error: '找不到該筆補休額度' });
    if (grant.overtimeApplicationId !== null) return res.status(400).json({ error: '加班換來的補休不能直接刪除，請取消該筆加班申請的核准' });
    if (Number(grant.usedHours) > 0 || grant.settledAt) return res.status(400).json({ error: '這筆手動核給已經被使用或結算，不能刪除' });
    await pool.execute('DELETE FROM comp_time_grants WHERE id = ?', [grant.id]);
    await logLeaveAdjustment(pool, req.user, { employeeId: grant.employeeId, action: 'comp_grant', refId: grant.id, before: `${Number(grant.hours)} 小時`, detail: `刪除手動核給的補休${grant.note ? `：${grant.note}` : ''}` });
    res.json({ message: '已刪除' });
  } catch (error) {
    console.error('Error deleting manual comp grant:', error);
    res.status(500).json({ error: '刪除補休額度失敗', detail: error.message });
  }
});

// 列出即將到期（預設 30 天內）但還沒過期、還有剩餘時數的補休額度，供 HR
// 提前提醒員工排休，避免到期後才發現只能折算加班費
api.get('/comp-time-grants/expiring-soon', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const days = Number(req.query.days) || 30;
    const [rows] = await pool.execute(
      `SELECT ctg.*, e.name as employee, o.date as overtimeDate
       FROM comp_time_grants ctg
       LEFT JOIN employees e ON ctg.employeeId = e.employeeId
       LEFT JOIN overtime_applications o ON ctg.overtimeApplicationId = o.id
       WHERE ctg.settledAt IS NULL AND ctg.hours > ctg.usedHours
         AND ctg.deadline >= CURDATE() AND ctg.deadline <= CURDATE() + INTERVAL ? DAY
       ORDER BY ctg.deadline ASC`,
      [days]
    );
    res.json(rows);
  } catch (error) {
    console.error('Error fetching expiring comp time grants:', error);
    res.status(500).json({ error: '獲取即將到期補休清單失敗', detail: error.message });
  }
});

// 列出已到期但尚未結算、還有剩餘時數的補休額度，供 HR 折算加班費
api.get('/comp-time-grants/pending-settlement', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const [rows] = await pool.execute(`
      SELECT ctg.*, e.name as employee, e.monthlySalary, o.date as overtimeDate
      FROM comp_time_grants ctg
      LEFT JOIN employees e ON ctg.employeeId = e.employeeId
      LEFT JOIN overtime_applications o ON ctg.overtimeApplicationId = o.id
      WHERE ctg.settledAt IS NULL AND ctg.deadline < CURDATE() AND ctg.hours > ctg.usedHours
      ORDER BY ctg.deadline
    `);
    res.json(rows);
  } catch (error) {
    console.error('Error fetching pending comp time settlements:', error);
    res.status(500).json({ error: '獲取待結算補休清單失敗', detail: error.message });
  }
});

// 結算一筆到期未休完的補休額度：剩餘時數全數折算加班費（比照勞基法函釋，
// 補休僅能遞延一次的精神，逾期不可再遞延，需以加班費結清）
api.post('/comp-time-grants/:id/settle', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const { id } = req.params;
    const [rows] = await pool.execute(`
      SELECT ctg.*, e.monthlySalary
      FROM comp_time_grants ctg
      LEFT JOIN employees e ON ctg.employeeId = e.employeeId
      WHERE ctg.id = ?
    `, [id]);
    const grant = rows[0];
    if (!grant) {
      return res.status(404).json({ error: '找不到該筆補休額度' });
    }
    if (grant.settledAt) {
      return res.status(400).json({ error: '這筆補休額度已經結算過' });
    }

    const cashOutHours = grant.hours - grant.usedHours;
    const hourlyWage = grant.monthlySalary ? grant.monthlySalary / 240 : null;
    const cashOutAmount = hourlyWage !== null ? Math.round(cashOutHours * hourlyWage) : null;

    await pool.execute(
      'UPDATE comp_time_grants SET settledAt = NOW(), cashOutHours = ?, cashOutAmount = ? WHERE id = ?',
      [cashOutHours, cashOutAmount, id]
    );
    await logLeaveAdjustment(pool, req.user, {
      employeeId: grant.employeeId, action: 'comp_settle', refId: grant.id,
      before: `剩餘 ${cashOutHours} 小時`, after: `折算 ${cashOutHours} 小時`,
      detail: `補休到期結算（期限 ${grant.deadline}）`,
    });

    res.json({
      message: '結算完成',
      cashOutHours,
      cashOutAmount,
      warning: hourlyWage === null ? '該員工尚未設定月薪，無法計算折現金額，請補上月薪後自行換算' : null,
    });
  } catch (error) {
    console.error('Error settling comp time grant:', error);
    res.status(500).json({ error: '補休結算失敗', detail: error.message });
  }
});

// Dashboard API 路由

api.get('/dashboard/stats', requireRole(...STAFF_ROLES), async (req, res) => {
  try {
    const mine = await scopeCondition(pool, req.user, 'employeeId'); // 受限主管只統計同部門
    const [totalEmployees] = await pool.execute(`SELECT COUNT(*) as count FROM employees WHERE active = true AND ${mine.sql}`, mine.params);
    const [monthlyLeaves] = await pool.execute(`
      SELECT COUNT(*) as count FROM leave_applications
      WHERE MONTH(startDate) = MONTH(CURRENT_DATE()) AND YEAR(startDate) = YEAR(CURRENT_DATE()) AND ${mine.sql}
    `, mine.params);

    // 出勤率 = 正常天數 ÷（正常＋缺卡天數），休息日/例假日/請假不計入分母，
    // 沒有任何考勤紀錄（尚未匯入過，或 attendance_records 表還沒建立——例如
    // migration 008 還沒套用）時回傳 null，前端會顯示「無資料」而不是讓整個
    // Dashboard 因為這張表查詢失敗而打不開
    let averageAttendance = null;
    try {
      const [attendanceRows] = await pool.execute(`
        SELECT ROUND(100 * SUM(status = 'normal') / NULLIF(SUM(status IN ('normal', 'missing')), 0)) as avgAttendance
        FROM attendance_records
        WHERE MONTH(date) = MONTH(CURRENT_DATE()) AND YEAR(date) = YEAR(CURRENT_DATE()) AND ${mine.sql}
      `, mine.params);
      averageAttendance = attendanceRows[0]?.avgAttendance ?? null;
    } catch (e) {
      console.error('attendance_records 查詢失敗（可能尚未套用 migration 008）：', e.message);
      averageAttendance = null;
    }

    // 待審核申請需同時計入請假與加班申請，否則加班申請永遠不會反映在儀表板上
    const [pendingLeave] = await pool.execute(`SELECT COUNT(*) as count FROM leave_applications WHERE status = 'pending' AND ${mine.sql}`, mine.params);
    const [pendingOvertime] = await pool.execute(`SELECT COUNT(*) as count FROM overtime_applications WHERE status = 'pending' AND ${mine.sql}`, mine.params);

    res.json({
      totalEmployees: totalEmployees[0].count,
      monthlyLeaves: monthlyLeaves[0].count,
      averageAttendance,
      pendingRequests: pendingLeave[0].count + pendingOvertime[0].count,
      pendingLeaveRequests: pendingLeave[0].count,
      pendingOvertimeRequests: pendingOvertime[0].count,
    });
  } catch (error) {
    console.error('Error fetching dashboard stats:', error);
    res.status(500).json({ error: '獲取統計資料失敗', detail: error.message });
  }
});

// leave（本月請假件數）與 overtime（本月平均加班時數）查詢既有資料；
// attendance（本月出勤率）查詢考勤紀錄，沒有匯入過考勤資料的部門會是 0
// 部門出勤率／請假／加班統計。attendance_records 相關的 JOIN 有可能因為
// migration 008 還沒套用（表不存在）而讓整個查詢失敗，這裡外層再包一層，
// 失敗時退回不含出勤率的版本（attendance 固定 0），避免整個 Dashboard 打不開
api.get('/dashboard/attendance', requireRole(...STAFF_ROLES), async (req, res) => {
  const { startDate, endDate } = req.query;
  const useRange = startDate && endDate;
  const attendanceDateFilter = useRange
    ? 'a.date >= ? AND a.date <= ?'
    : 'MONTH(a.date) = MONTH(CURRENT_DATE()) AND YEAR(a.date) = YEAR(CURRENT_DATE())';
  const leaveDateFilter = useRange
    ? 'la.startDate >= ? AND la.startDate <= ?'
    : 'MONTH(la.startDate) = MONTH(CURRENT_DATE()) AND YEAR(la.startDate) = YEAR(CURRENT_DATE())';
  const overtimeDateFilter = useRange
    ? 'o.date >= ? AND o.date <= ?'
    : 'MONTH(o.date) = MONTH(CURRENT_DATE()) AND YEAR(o.date) = YEAR(CURRENT_DATE())';
  const rangeParams = useRange ? [startDate, endDate] : [];
  // 受限主管只看自己部門那一列
  let onlyDept = null;
  try {
    onlyDept = (await scopeCondition(pool, req.user, 'e.employeeId')).department;
    const [rows] = await pool.execute(
      `SELECT
        d.name as name,
        IFNULL(attendance_stats.rate, 0) as attendance,
        IFNULL(leave_stats.leave_count, 0) as \`leave\`,
        IFNULL(overtime_stats.avg_hours, 0) as overtime
      FROM departments d
      LEFT JOIN (
        SELECT e.department,
          ROUND(100 * SUM(a.status = 'normal') / NULLIF(SUM(a.status IN ('normal', 'missing')), 0)) as rate
        FROM employees e
        LEFT JOIN attendance_records a ON a.employeeId = e.employeeId
          AND ${attendanceDateFilter}
        GROUP BY e.department
      ) attendance_stats ON attendance_stats.department = d.name
      LEFT JOIN (
        SELECT e.department, COUNT(la.id) as leave_count
        FROM employees e
        LEFT JOIN leave_applications la ON la.employeeId = e.employeeId
          AND ${leaveDateFilter}
        GROUP BY e.department
      ) leave_stats ON leave_stats.department = d.name
      LEFT JOIN (
        SELECT e.department, AVG(o.hours) as avg_hours
        FROM employees e
        LEFT JOIN overtime_applications o ON o.employeeId = e.employeeId
          AND ${overtimeDateFilter}
        GROUP BY e.department
      ) overtime_stats ON overtime_stats.department = d.name
      ${onlyDept === null ? '' : 'WHERE d.name = ?'}
      GROUP BY d.name`,
      [...rangeParams, ...rangeParams, ...rangeParams, ...(onlyDept === null ? [] : [onlyDept])]
    );
    res.json(rows);
  } catch (error) {
    console.error('attendance_records 查詢失敗，改用不含出勤率的版本（可能尚未套用 migration 008）：', error.message);
    try {
      const [fallbackRows] = await pool.execute(
        `SELECT
          d.name as name,
          0 as attendance,
          IFNULL(leave_stats.leave_count, 0) as \`leave\`,
          IFNULL(overtime_stats.avg_hours, 0) as overtime
        FROM departments d
        LEFT JOIN (
          SELECT e.department, COUNT(la.id) as leave_count
          FROM employees e
          LEFT JOIN leave_applications la ON la.employeeId = e.employeeId
            AND ${leaveDateFilter}
          GROUP BY e.department
        ) leave_stats ON leave_stats.department = d.name
        LEFT JOIN (
          SELECT e.department, AVG(o.hours) as avg_hours
          FROM employees e
          LEFT JOIN overtime_applications o ON o.employeeId = e.employeeId
            AND ${overtimeDateFilter}
          GROUP BY e.department
        ) overtime_stats ON overtime_stats.department = d.name
        ${onlyDept === null ? '' : 'WHERE d.name = ?'}
        GROUP BY d.name`,
        [...rangeParams, ...rangeParams, ...(onlyDept === null ? [] : [onlyDept])]
      );
      res.json(fallbackRows);
    } catch (fallbackError) {
      console.error('Error fetching department attendance:', fallbackError);
      res.status(500).json({ error: '獲取部門出勤率失敗', detail: fallbackError.message });
    }
  }
});

// 請假分布統計：只算已核准的正式請假申請（leave_applications），與外部系統匯入的歷史
// 請假紀錄（imported_leave_records，狀態「已生效」；新版匯入轉成正式紀錄時會刪掉同一筆舊紀錄，不會重複）合併統計，讓匯入資料還沒有的期間也能對得上
// 正式申請的數字。imported_leave_records 表可能因為 migration 009 還沒套用而
// 不存在，這裡失敗時退回只統計正式申請的版本，避免整個報表打不開
api.get('/dashboard/leaves', requireRole(...STAFF_ROLES), async (req, res) => {
  const { startDate, endDate } = req.query;
  const useRange = startDate && endDate;
  const rangeParams = useRange ? [startDate, endDate] : [];
  try {
    const mine = await scopeCondition(pool, req.user, 'employeeId');
    let rows;
    try {
      [rows] = await pool.execute(
        `SELECT name, SUM(value) as value FROM (
          SELECT lt.name as name, la.days as value, la.startDate as eventDate, la.employeeId as employeeId
          FROM leave_applications la
          LEFT JOIN leave_types lt ON la.leaveTypeId = lt.id
          WHERE la.status = 'approved'
          UNION ALL
          SELECT ilr.leaveType as name, IFNULL(ilr.days, IFNULL(ilr.hours, ilr.minutes / 60) / 8) as value, DATE(ilr.startDateTime) as eventDate, ilr.employeeId as employeeId
          FROM imported_leave_records ilr
          WHERE ilr.status = '已生效'
        ) combined
        WHERE ${useRange
          ? 'eventDate >= ? AND eventDate <= ?'
          : 'MONTH(eventDate) = MONTH(CURRENT_DATE()) AND YEAR(eventDate) = YEAR(CURRENT_DATE())'}
          AND ${mine.sql}
        GROUP BY name`,
        [...rangeParams, ...mine.params]
      );
    } catch (unionError) {
      console.error('imported_leave_records 查詢失敗，改用只含正式申請的版本（可能尚未套用 migration 009）：', unionError.message);
      [rows] = await pool.execute(
        `SELECT lt.name as name, SUM(la.days) as value
         FROM leave_applications la
         LEFT JOIN leave_types lt ON la.leaveTypeId = lt.id
         WHERE la.status = 'approved' AND ${useRange
           ? 'la.startDate >= ? AND la.startDate <= ?'
           : 'MONTH(la.startDate) = MONTH(CURRENT_DATE()) AND YEAR(la.startDate) = YEAR(CURRENT_DATE())'}
           AND ${mine.sql.replace('employeeId', 'la.employeeId')}
         GROUP BY la.leaveTypeId`,
        [...rangeParams, ...mine.params]
      );
    }
    const colorList = ["#3b82f6", "#f59e0b", "#ef4444", "#10b981", "#8b5cf6", "#06b6d4", "#6b7280"];
    const leaveData = rows.map((row, idx) => ({ ...row, color: colorList[idx % colorList.length] }));
    res.json(leaveData);
  } catch (error) {
    console.error('Error fetching leave distribution:', error);
    res.status(500).json({ error: '獲取請假分布失敗', detail: error.message });
  }
});

// 點選請假分布圖某一假別後的明細：哪些員工在該期間請了這個假別，合併正式申請
// 與已生效的匯入紀錄兩個來源，依請假開始日期新到舊排序
api.get('/dashboard/leaves/detail', requireRole(...STAFF_ROLES), async (req, res) => {
  const { name, startDate, endDate } = req.query;
  if (!name) {
    return res.status(400).json({ error: '請提供假別名稱' });
  }
  const useRange = startDate && endDate;
  const rangeFilter = useRange
    ? 'eventDate >= ? AND eventDate <= ?'
    : 'MONTH(eventDate) = MONTH(CURRENT_DATE()) AND YEAR(eventDate) = YEAR(CURRENT_DATE())';
  const rangeParams = useRange ? [startDate, endDate] : [];
  try {
    let rows;
    try {
      [rows] = await pool.execute(
        `SELECT * FROM (
          SELECT e.employeeId, e.name as employeeName, e.department,
            la.startDate as eventDate, la.endDate as endDate, la.days as value, 'application' as source
          FROM leave_applications la
          LEFT JOIN leave_types lt ON la.leaveTypeId = lt.id
          LEFT JOIN employees e ON la.employeeId = e.employeeId
          WHERE lt.name = ? AND la.status = 'approved'
          UNION ALL
          SELECT e.employeeId, e.name as employeeName, e.department,
            DATE(ilr.startDateTime) as eventDate, DATE(ilr.endDateTime) as endDate,
            IFNULL(ilr.days, IFNULL(ilr.hours, ilr.minutes / 60) / 8) as value, 'imported' as source
          FROM imported_leave_records ilr
          LEFT JOIN employees e ON ilr.employeeId = e.employeeId
          WHERE ilr.leaveType = ? AND ilr.status = '已生效'
        ) combined
        WHERE ${rangeFilter}
        ORDER BY eventDate DESC`,
        [name, name, ...rangeParams]
      );
    } catch (unionError) {
      console.error('imported_leave_records 查詢失敗，改用只含正式申請的版本（可能尚未套用 migration 009）：', unionError.message);
      [rows] = await pool.execute(
        `SELECT e.employeeId, e.name as employeeName, e.department,
          la.startDate as eventDate, la.endDate as endDate, la.days as value, 'application' as source
        FROM leave_applications la
        LEFT JOIN leave_types lt ON la.leaveTypeId = lt.id
        LEFT JOIN employees e ON la.employeeId = e.employeeId
        WHERE lt.name = ? AND la.status = 'approved' AND ${useRange
          ? 'la.startDate >= ? AND la.startDate <= ?'
          : 'MONTH(la.startDate) = MONTH(CURRENT_DATE()) AND YEAR(la.startDate) = YEAR(CURRENT_DATE())'}
        ORDER BY la.startDate DESC`,
        [name, ...rangeParams]
      );
    }
    res.json(rows);
  } catch (error) {
    console.error('Error fetching leave distribution detail:', error);
    res.status(500).json({ error: '獲取請假明細失敗', detail: error.message });
  }
});

// 年資福利提醒（旅遊補助、留任獎金等）：規則與核發紀錄，僅 admin/hr（含金額等敏感資訊）
const BENEFIT_ROLES = ['admin', 'hr'];
const BENEFIT_TYPES = ['travel_subsidy', 'retention_bonus', 'other'];

function parseBenefitRule(body) {
  const name = String(body.name || '').trim();
  const type = BENEFIT_TYPES.includes(body.type) ? body.type : 'other';
  let startYears = Number(body.startYears);
  const repeatEveryYears = body.repeatEveryYears === null || body.repeatEveryYears === '' || body.repeatEveryYears === undefined
    ? null : Number(body.repeatEveryYears);
  const remindDaysBefore = body.remindDaysBefore === undefined ? 30 : Number(body.remindDaysBefore);
  const amount = body.amount === null || body.amount === '' || body.amount === undefined ? null : Number(body.amount);

  // 階梯金額：[{ years, amount }]，年資不可重複；最後一階之後可每隔幾年再發（金額留空＝同最後一階）
  const rawTiers = Array.isArray(body.tiers) ? body.tiers : [];
  if (rawTiers.length > 60) return { error: '階梯最多 60 階' };
  const tiers = rawTiers.map((t) => ({
    years: Number(t.years), amount: Number(t.amount), note: t.note ? String(t.note).trim().slice(0, 255) : null,
    splits: Array.isArray(t.splits) && t.splits.length > 0 ? t.splits.map((s) => ({ percent: Number(s.percent), afterMonths: Number(s.afterMonths) || 0 })) : null,
  }));
  for (const t of tiers) {
    if (!t.splits) continue;
    if (t.splits.length > 6) return { error: '每階最多分 6 期' };
    if (t.splits.some((s) => !Number.isFinite(s.percent) || s.percent <= 0 || !Number.isInteger(s.afterMonths) || s.afterMonths < 0 || s.afterMonths > 120)) return { error: '分期的比例必須大於 0、間隔月數必須是 0 到 120 的整數' };
    if (Math.abs(t.splits.reduce((sum, s) => sum + s.percent, 0) - 100) > 0.001) return { error: '分期的比例加起來必須是 100%' };
    if (t.splits[0].afterMonths !== 0 || t.splits.some((s, i) => i > 0 && s.afterMonths <= t.splits[i - 1].afterMonths)) return { error: '第一期在資格日（間隔 0 個月），之後每期的間隔月數要越來越大' };
  }
  for (const t of tiers) if (!t.splits) delete t.splits;
  if (tiers.some((t) => !Number.isInteger(t.years) || t.years < 0 || !Number.isFinite(t.amount) || t.amount < 0)) return { error: '階梯的年資必須是 0 以上的整數，金額必須是 0 以上的數字' };
  if (new Set(tiers.map((t) => t.years)).size !== tiers.length) return { error: '階梯的年資不可重複' };
  tiers.sort((a, b) => a.years - b.years);
  const tierRepeatEveryYears = tiers.length === 0 || body.tierRepeatEveryYears === null || body.tierRepeatEveryYears === '' || body.tierRepeatEveryYears === undefined ? null : Number(body.tierRepeatEveryYears);
  if (tierRepeatEveryYears !== null && (!Number.isInteger(tierRepeatEveryYears) || tierRepeatEveryYears < 1)) return { error: '最後一階之後的間隔必須是 1 以上的整數，或留空表示不再發' };
  const tierRepeatAmount = tierRepeatEveryYears === null || body.tierRepeatAmount === null || body.tierRepeatAmount === '' || body.tierRepeatAmount === undefined ? null : Number(body.tierRepeatAmount);
  if (tierRepeatAmount !== null && (!Number.isFinite(tierRepeatAmount) || tierRepeatAmount < 0)) return { error: '金額必須是 0 以上的數字' };
  if (tiers.length > 0) startYears = tiers[0].years;

  if (!name) return { error: '請輸入福利名稱' };
  if (!Number.isInteger(startYears) || startYears < 0) return { error: '起算年資必須是 0 以上的整數' };
  if (repeatEveryYears !== null && (!Number.isInteger(repeatEveryYears) || repeatEveryYears < 1)) return { error: '重複間隔必須是 1 以上的整數，或留空表示僅一次' };
  if (!Number.isInteger(remindDaysBefore) || remindDaysBefore < 0 || remindDaysBefore > 365) return { error: '提前提醒天數必須介於 0 到 365' };
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return { error: '金額必須是 0 以上的數字' };

  return {
    values: [
      name, type, startYears, tiers.length > 0 ? null : repeatEveryYears, tiers.length > 0 ? null : amount, remindDaysBefore,
      body.notifyHr !== false, body.active !== false, body.notes || null,
      tiers.length > 0 ? JSON.stringify(tiers) : null, tierRepeatEveryYears, tierRepeatAmount,
    ],
  };
}

api.get('/seniority-benefits/rules', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const [rows] = await pool.execute('SELECT * FROM seniority_benefit_rules ORDER BY type, startYears, id');
    res.json(rows.map((r) => ({ ...r, tiers: parseTiers(r.tiers) })));
  } catch (error) {
    console.error('Error fetching seniority benefit rules:', error);
    res.status(500).json({ error: '獲取年資福利規則失敗', detail: error.message });
  }
});

api.post('/seniority-benefits/rules', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const parsed = parseBenefitRule(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const [result] = await pool.execute(
      `INSERT INTO seniority_benefit_rules
        (name, type, startYears, repeatEveryYears, amount, remindDaysBefore, notifyHr, active, notes, tiers, tierRepeatEveryYears, tierRepeatAmount)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      parsed.values
    );
    res.status(201).json({ id: result.insertId, message: '年資福利規則已建立' });
  } catch (error) {
    console.error('Error creating seniority benefit rule:', error);
    res.status(500).json({ error: '建立年資福利規則失敗', detail: error.message });
  }
});

api.put('/seniority-benefits/rules/:id', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const parsed = parseBenefitRule(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const [result] = await pool.execute(
      `UPDATE seniority_benefit_rules SET name = ?, type = ?, startYears = ?, repeatEveryYears = ?, amount = ?,
        remindDaysBefore = ?, notifyHr = ?, active = ?, notes = ?, tiers = ?, tierRepeatEveryYears = ?, tierRepeatAmount = ? WHERE id = ?`,
      [...parsed.values, req.params.id]
    );
    if (result.affectedRows === 0) return res.status(404).json({ error: '找不到該規則' });
    res.json({ message: '年資福利規則已更新' });
  } catch (error) {
    console.error('Error updating seniority benefit rule:', error);
    res.status(500).json({ error: '更新年資福利規則失敗', detail: error.message });
  }
});

api.delete('/seniority-benefits/rules/:id', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const [[{ count }]] = await pool.execute('SELECT COUNT(*) AS count FROM seniority_benefit_records WHERE ruleId = ?', [req.params.id]);
    if (count > 0) {
      return res.status(409).json({ error: '此規則已有提醒／核發紀錄，無法刪除，請改為停用' });
    }
    const [result] = await pool.execute('DELETE FROM seniority_benefit_rules WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) return res.status(404).json({ error: '找不到該規則' });
    res.json({ message: '年資福利規則已刪除' });
  } catch (error) {
    console.error('Error deleting seniority benefit rule:', error);
    res.status(500).json({ error: '刪除年資福利規則失敗', detail: error.message });
  }
});

// 依目前規則更新「尚未發放」（待發放、已提醒）紀錄的參考金額、期別與配套說明；已發放、略過的不動。規則金額微調後使用
api.post('/seniority-benefits/rules/:id/refresh-records', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const [[rule]] = await pool.execute('SELECT * FROM seniority_benefit_rules WHERE id = ?', [req.params.id]);
    if (!rule) return res.status(404).json({ error: '找不到該規則' });
    const tiers = parseTiers(rule.tiers);
    const [records] = await pool.execute("SELECT id, tierYears, installmentNo FROM seniority_benefit_records WHERE ruleId = ? AND status IN ('pending', 'notified') AND tierYears IS NOT NULL", [rule.id]);
    let updated = 0;
    for (const r of records) {
      const tier = tiers.find((t) => t.years === r.tierYears);
      const part = tier ? installmentsOf(tier).find((p) => p.no === r.installmentNo) : undefined;
      if (!tier || !part) continue;
      await pool.execute('UPDATE seniority_benefit_records SET referenceAmount = ?, installmentTotal = ?, tierNote = ? WHERE id = ?', [part.amount, part.total, tier.note, r.id]);
      updated += 1;
    }
    res.json({ message: '紀錄已更新', updated });
  } catch (error) {
    console.error('Error refreshing seniority benefit records:', error);
    res.status(500).json({ error: '更新年資福利紀錄失敗', detail: error.message });
  }
});

api.get('/seniority-benefits/records', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const params = [];
    let where = '';
    if (['pending', 'notified', 'paid', 'skipped'].includes(req.query.status)) {
      where = 'WHERE r.status = ?';
      params.push(req.query.status);
    }
    const [rows] = await pool.execute(
      `SELECT r.*, e.name AS employeeName, e.department, e.joinDate,
        sr.name AS ruleName, sr.type AS ruleType, COALESCE(r.referenceAmount, sr.amount) AS ruleAmount
       FROM seniority_benefit_records r
       JOIN seniority_benefit_rules sr ON r.ruleId = sr.id
       LEFT JOIN employees e ON r.employeeId = e.employeeId
       ${where}
       ORDER BY r.eligibleDate DESC, r.id DESC`,
      params
    );
    res.json(rows);
  } catch (error) {
    console.error('Error fetching seniority benefit records:', error);
    res.status(500).json({ error: '獲取年資福利紀錄失敗', detail: error.message });
  }
});

// HR 標記核發／略過／還原狀態，並可填實際核發日期與金額
api.put('/seniority-benefits/records/:id', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const { status, paidAt, paidAmount, notes } = req.body;
    if (!['pending', 'notified', 'paid', 'skipped'].includes(status)) {
      return res.status(400).json({ error: '狀態不正確' });
    }
    const [result] = await pool.execute(
      'UPDATE seniority_benefit_records SET status = ?, paidAt = ?, paidAmount = ?, notes = ? WHERE id = ?',
      [status, status === 'paid' ? (paidAt || null) : null, status === 'paid' && paidAmount !== '' ? (paidAmount ?? null) : null, notes || null, req.params.id]
    );
    if (result.affectedRows === 0) return res.status(404).json({ error: '找不到該紀錄' });
    res.json({ message: '紀錄已更新' });
  } catch (error) {
    console.error('Error updating seniority benefit record:', error);
    res.status(500).json({ error: '更新年資福利紀錄失敗', detail: error.message });
  }
});

// 手動立即執行一次檢查（排程每天自動跑；此入口方便設定完規則後立刻驗證）
api.post('/seniority-benefits/check', requireRole(...BENEFIT_ROLES), async (req, res) => {
  const summary = await checkSeniorityBenefitReminders(pool);
  res.json(summary);
});

// 某個薪資月份「要一併發放」的福利：到期日在該月底之前、尚未發放或略過的節日福利（含績效獎金提醒）與年資福利，給每月試算頁提醒用
api.get('/benefits/due', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.month || '')) ? String(req.query.month) : new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 7);
    const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
    const [holiday] = await pool.execute(
      `SELECT r.id, hr.name, r.eventDate AS dueDate, r.status, r.estimatedTotal FROM holiday_benefit_records r JOIN holiday_benefit_rules hr ON hr.id = r.ruleId
       WHERE r.status IN ('pending', 'notified') AND r.eventDate <= ? ORDER BY r.eventDate LIMIT 50`, [end]);
    const [seniority] = await pool.execute(
      `SELECT r.id, sr.name, r.eligibleDate AS dueDate, r.status, e.name AS employeeName, r.installmentNo, r.installmentTotal
       FROM seniority_benefit_records r JOIN seniority_benefit_rules sr ON sr.id = r.ruleId LEFT JOIN employees e ON e.employeeId = r.employeeId
       WHERE r.status IN ('pending', 'notified') AND r.eligibleDate <= ? ORDER BY r.eligibleDate LIMIT 100`, [end]);
    res.json({
      month,
      holiday: holiday.map((r) => ({ ...r, dueDate: String(r.dueDate).slice(0, 10), estimatedTotal: r.estimatedTotal === null ? null : Number(r.estimatedTotal) })),
      seniority: seniority.map((r) => ({ ...r, dueDate: String(r.dueDate).slice(0, 10) })),
    });
  } catch (error) {
    res.status(500).json({ error: '獲取待發放福利失敗', detail: error.message });
  }
});

// 節日福利提醒（開工紅包、端午禮金、中秋禮金等）：全公司批次，僅 admin/hr
function parseHolidayRule(body) {
  const name = String(body.name || '').trim();
  const dateSource = ['manual', 'fixed'].includes(body.dateSource) ? body.dateSource : 'holiday_name';
  const holidayKeyword = dateSource === 'holiday_name' ? String(body.holidayKeyword || '').trim() : null;
  // fixed：每年固定月日提醒（績效獎金等）；日數預設 1 號
  const fixedMonth = dateSource === 'fixed' ? Number(body.fixedMonth) : null;
  const fixedDay = dateSource === 'fixed' ? Number(body.fixedDay || 1) : null;
  // 年資階梯：[{ minMonths, amount }]，到節日當天年資滿 minMonths 個月取最高一階；未達最低階不發
  const rawTiers = Array.isArray(body.tiers) ? body.tiers : [];
  const tiers = rawTiers.map((t) => ({ minMonths: Number(t.minMonths), amount: Number(t.amount) })).sort((a, b) => a.minMonths - b.minMonths);
  const remindDaysBefore = body.remindDaysBefore === undefined ? 14 : Number(body.remindDaysBefore);
  const amount = body.amount === null || body.amount === '' || body.amount === undefined ? null : Number(body.amount);

  if (!name) return { error: '請輸入福利名稱' };
  if (rawTiers.length > 20) return { error: '年資階梯最多 20 階' };
  if (tiers.some((t) => !Number.isInteger(t.minMonths) || t.minMonths < 0 || t.minMonths > 1200 || !Number.isFinite(t.amount) || t.amount < 0)) return { error: '年資階梯的月數必須是 0 以上的整數，金額必須是 0 以上的數字' };
  if (new Set(tiers.map((t) => t.minMonths)).size !== tiers.length) return { error: '年資階梯的月數不可重複' };
  if (dateSource === 'fixed' && (!Number.isInteger(fixedMonth) || fixedMonth < 1 || fixedMonth > 12 || !Number.isInteger(fixedDay) || fixedDay < 1 || fixedDay > 31)) return { error: '固定提醒日期的月份必須是 1 到 12、日必須是 1 到 31' };
  if (dateSource === 'holiday_name' && !holidayKeyword) return { error: '請輸入要比對的節日名稱關鍵字（如「端午」）' };
  if (!Number.isInteger(remindDaysBefore) || remindDaysBefore < 0 || remindDaysBefore > 365) return { error: '提前提醒天數必須介於 0 到 365' };
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return { error: '金額必須是 0 以上的數字' };

  return { values: [name, dateSource, holidayKeyword, tiers.length > 0 ? null : amount, remindDaysBefore, body.active !== false, body.notes || null, tiers.length > 0 ? JSON.stringify(tiers) : null, fixedMonth, fixedDay] };
}

api.get('/holiday-benefits/rules', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const [rows] = await pool.execute('SELECT * FROM holiday_benefit_rules ORDER BY id');
    res.json(rows.map((r) => ({ ...r, tiers: parseHolidayTiers(r.tiers) })));
  } catch (error) {
    console.error('Error fetching holiday benefit rules:', error);
    res.status(500).json({ error: '獲取節日福利規則失敗', detail: error.message });
  }
});

api.post('/holiday-benefits/rules', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const parsed = parseHolidayRule(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const [result] = await pool.execute(
      `INSERT INTO holiday_benefit_rules (name, dateSource, holidayKeyword, amount, remindDaysBefore, active, notes, tiers, fixedMonth, fixedDay)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      parsed.values
    );
    res.status(201).json({ id: result.insertId, message: '節日福利規則已建立' });
  } catch (error) {
    console.error('Error creating holiday benefit rule:', error);
    res.status(500).json({ error: '建立節日福利規則失敗', detail: error.message });
  }
});

api.put('/holiday-benefits/rules/:id', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const parsed = parseHolidayRule(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const [result] = await pool.execute(
      `UPDATE holiday_benefit_rules SET name = ?, dateSource = ?, holidayKeyword = ?, amount = ?,
        remindDaysBefore = ?, active = ?, notes = ?, tiers = ?, fixedMonth = ?, fixedDay = ? WHERE id = ?`,
      [...parsed.values, req.params.id]
    );
    if (result.affectedRows === 0) return res.status(404).json({ error: '找不到該規則' });
    res.json({ message: '節日福利規則已更新' });
  } catch (error) {
    console.error('Error updating holiday benefit rule:', error);
    res.status(500).json({ error: '更新節日福利規則失敗', detail: error.message });
  }
});

api.delete('/holiday-benefits/rules/:id', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const [[{ count }]] = await pool.execute('SELECT COUNT(*) AS count FROM holiday_benefit_records WHERE ruleId = ?', [req.params.id]);
    if (count > 0) {
      return res.status(409).json({ error: '此規則已有提醒／核發紀錄，無法刪除，請改為停用' });
    }
    const [result] = await pool.execute('DELETE FROM holiday_benefit_rules WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) return res.status(404).json({ error: '找不到該規則' });
    res.json({ message: '節日福利規則已刪除' });
  } catch (error) {
    console.error('Error deleting holiday benefit rule:', error);
    res.status(500).json({ error: '刪除節日福利規則失敗', detail: error.message });
  }
});

api.get('/holiday-benefits/records', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT r.*, hr.name AS ruleName, hr.dateSource, hr.amount AS ruleAmount
       FROM holiday_benefit_records r JOIN holiday_benefit_rules hr ON r.ruleId = hr.id
       ORDER BY r.eventDate DESC, r.id DESC`
    );
    res.json(rows.map((r) => {
      let breakdown = null;
      try { breakdown = r.breakdown ? JSON.parse(r.breakdown) : null; } catch { breakdown = null; }
      return { ...r, breakdown };
    }));
  } catch (error) {
    console.error('Error fetching holiday benefit records:', error);
    res.status(500).json({ error: '獲取節日福利紀錄失敗', detail: error.message });
  }
});

// 手動為某條規則建立當年度紀錄（開工紅包這類由 HR 填日期的規則；也可用來補建行事曆抓不到的節日）
api.post('/holiday-benefits/records', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const { ruleId, eventDate } = req.body;
    if (!ruleId || !/^\d{4}-\d{2}-\d{2}$/.test(String(eventDate || ''))) {
      return res.status(400).json({ error: '請選擇規則並填寫日期（YYYY-MM-DD）' });
    }
    const [rules] = await pool.execute('SELECT id FROM holiday_benefit_rules WHERE id = ?', [ruleId]);
    if (rules.length === 0) return res.status(404).json({ error: '找不到該規則' });
    const year = Number(String(eventDate).slice(0, 4));
    try {
      const [result] = await pool.execute(
        `INSERT INTO holiday_benefit_records (ruleId, year, eventDate, status) VALUES (?, ?, ?, 'pending')`,
        [ruleId, year, eventDate]
      );
      res.status(201).json({ id: result.insertId, message: '年度紀錄已建立' });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: `${year} 年已有這條規則的紀錄，請直接修改該筆的日期` });
      }
      throw error;
    }
  } catch (error) {
    console.error('Error creating holiday benefit record:', error);
    res.status(500).json({ error: '建立節日福利紀錄失敗', detail: error.message });
  }
});

// 更新狀態、日期、實際核發總額與備註。已提醒的紀錄若改了日期，退回「待提醒」，讓新日期到時再提醒一次
api.put('/holiday-benefits/records/:id', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const { status, eventDate, paidAt, paidAmount, notes } = req.body;
    if (!['pending', 'notified', 'paid', 'skipped'].includes(status)) {
      return res.status(400).json({ error: '狀態不正確' });
    }
    if (eventDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(eventDate))) {
      return res.status(400).json({ error: '日期格式不正確' });
    }
    const [rows] = await pool.execute('SELECT * FROM holiday_benefit_records WHERE id = ?', [req.params.id]);
    const current = rows[0];
    if (!current) return res.status(404).json({ error: '找不到該紀錄' });

    const newDate = eventDate || current.eventDate;
    const dateChanged = newDate !== current.eventDate;
    if (dateChanged && Number(String(newDate).slice(0, 4)) !== current.year) {
      return res.status(400).json({ error: `日期必須在 ${current.year} 年內` });
    }
    const newStatus = dateChanged && status === 'notified' ? 'pending' : status;
    await pool.execute(
      'UPDATE holiday_benefit_records SET status = ?, eventDate = ?, paidAt = ?, paidAmount = ?, notes = ? WHERE id = ?',
      [
        newStatus, newDate,
        newStatus === 'paid' ? (paidAt || null) : null,
        newStatus === 'paid' && paidAmount !== '' ? (paidAmount ?? null) : null,
        notes || null, req.params.id,
      ]
    );
    res.json({ message: '紀錄已更新' });
  } catch (error) {
    console.error('Error updating holiday benefit record:', error);
    res.status(500).json({ error: '更新節日福利紀錄失敗', detail: error.message });
  }
});

api.delete('/holiday-benefits/records/:id', requireRole(...BENEFIT_ROLES), async (req, res) => {
  try {
    const [result] = await pool.execute(
      `DELETE FROM holiday_benefit_records WHERE id = ? AND status IN ('pending', 'notified')`,
      [req.params.id]
    );
    if (result.affectedRows === 0) return res.status(404).json({ error: '找不到該紀錄，或已核發／略過無法刪除' });
    res.json({ message: '紀錄已刪除' });
  } catch (error) {
    console.error('Error deleting holiday benefit record:', error);
    res.status(500).json({ error: '刪除節日福利紀錄失敗', detail: error.message });
  }
});

api.post('/holiday-benefits/check', requireRole(...BENEFIT_ROLES), async (req, res) => {
  res.json(await checkHolidayBenefitReminders(pool));
});

// 薪資異動歷史與投保薪資：僅 admin/hr（employees.monthlySalary 是目前生效月薪的快取，由這裡同步）
async function findEmployeeByEmployeeId(employeeId) {
  const [rows] = await pool.execute('SELECT employeeId FROM employees WHERE employeeId = ?', [employeeId]);
  return rows[0] || null;
}

api.get('/employees/:employeeId/compensation', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT * FROM employee_compensation WHERE employeeId = ? ORDER BY effectiveDate DESC',
      [req.params.employeeId]
    );
    res.json(rows.map((r) => ({ ...r, fixedItems: parseFixedItems(r.fixedItems) })));
  } catch (error) {
    console.error('Error fetching compensation:', error);
    res.status(500).json({ error: '獲取薪資異動紀錄失敗', detail: error.message });
  }
});

// 依月薪＋計入投保的固定津貼，從官方級距表算出建議的勞保、健保、勞退投保金額（只是建議，由 HR 決定是否採用）
api.post('/compensation/suggest', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const salary = Number(req.body.monthlySalary);
    if (!Number.isInteger(salary) || salary <= 0) return res.status(400).json({ error: '月薪必須是大於 0 的整數' });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.effectiveDate || '')) ? req.body.effectiveDate : null;
    res.json(await suggestInsured(pool, salary, req.body.fixedItems, date));
  } catch (error) {
    res.status(500).json({ error: '計算建議投保金額失敗', detail: error.message });
  }
});

const HOURLY_NEEDS_PUNCH = '時薪制要靠打卡計算工時，不能設為免打卡，請先把出勤來源改成外部匯入或系統打卡';
const isAttendanceExempt = async (employeeId) => (await pool.query("SELECT 1 FROM employees WHERE employeeId = ? AND attendanceSource = 'none'", [employeeId]))[0].length > 0;

api.post('/employees/:employeeId/compensation', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    if (!(await findEmployeeByEmployeeId(req.params.employeeId))) return res.status(404).json({ error: '找不到該員工' });
    const parsed = parseCompensation(req.body, await getPayrollSettings(pool));
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const v = parsed.values;
    if (v.payType === 'hourly' && await isAttendanceExempt(req.params.employeeId)) return res.status(400).json({ error: HOURLY_NEEDS_PUNCH });
    try {
      const [result] = await pool.execute(
        `INSERT INTO employee_compensation
          (employeeId, effectiveDate, monthlySalary, laborInsuredSalary, healthInsuredSalary, pensionWage,
           voluntaryPensionRate, healthDependents, fixedItems, mealExempt, payType, hourlyRate, hourlyMode, hourlyBreakMinutes, notes, changedBy)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [req.params.employeeId, v.effectiveDate, v.monthlySalary, v.laborInsuredSalary, v.healthInsuredSalary,
          v.pensionWage, v.voluntaryPensionRate, v.healthDependents, v.fixedItems, v.mealExempt, v.payType, v.hourlyRate, v.hourlyMode, v.hourlyBreakMinutes, v.notes, req.user.username]
      );
      await syncCurrentSalary(pool, req.params.employeeId);
      res.status(201).json({ id: result.insertId, message: '薪資異動紀錄已新增' });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: `${v.effectiveDate} 已有一筆紀錄，請直接修改該筆` });
      }
      throw error;
    }
  } catch (error) {
    console.error('Error creating compensation:', error);
    res.status(500).json({ error: '新增薪資異動紀錄失敗', detail: error.message });
  }
});

api.put('/compensation/:id', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const [rows] = await pool.execute('SELECT employeeId FROM employee_compensation WHERE id = ?', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: '找不到該筆紀錄' });
    const parsed = parseCompensation(req.body, await getPayrollSettings(pool));
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const v = parsed.values;
    if (v.payType === 'hourly' && await isAttendanceExempt(rows[0].employeeId)) return res.status(400).json({ error: HOURLY_NEEDS_PUNCH });
    try {
      await pool.execute(
        `UPDATE employee_compensation SET effectiveDate = ?, monthlySalary = ?, laborInsuredSalary = ?, healthInsuredSalary = ?,
          pensionWage = ?, voluntaryPensionRate = ?, healthDependents = ?, fixedItems = ?, mealExempt = ?, payType = ?, hourlyRate = ?, hourlyMode = ?, hourlyBreakMinutes = ?, notes = ?, changedBy = ? WHERE id = ?`,
        [v.effectiveDate, v.monthlySalary, v.laborInsuredSalary, v.healthInsuredSalary, v.pensionWage,
          v.voluntaryPensionRate, v.healthDependents, v.fixedItems, v.mealExempt, v.payType, v.hourlyRate, v.hourlyMode, v.hourlyBreakMinutes, v.notes, req.user.username, req.params.id]
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: `${v.effectiveDate} 已有另一筆紀錄` });
      }
      throw error;
    }
    await syncCurrentSalary(pool, rows[0].employeeId);
    res.json({ message: '薪資異動紀錄已更新' });
  } catch (error) {
    console.error('Error updating compensation:', error);
    res.status(500).json({ error: '更新薪資異動紀錄失敗', detail: error.message });
  }
});

api.delete('/compensation/:id', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const [rows] = await pool.execute('SELECT employeeId FROM employee_compensation WHERE id = ?', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: '找不到該筆紀錄' });
    const [[{ count }]] = await pool.execute('SELECT COUNT(*) AS count FROM employee_compensation WHERE employeeId = ?', [rows[0].employeeId]);
    if (count <= 1) {
      return res.status(409).json({ error: '至少需保留一筆薪資紀錄；要更正內容請直接修改該筆' });
    }
    await pool.execute('DELETE FROM employee_compensation WHERE id = ?', [req.params.id]);
    await syncCurrentSalary(pool, rows[0].employeeId);
    res.json({ message: '薪資異動紀錄已刪除' });
  } catch (error) {
    console.error('Error deleting compensation:', error);
    res.status(500).json({ error: '刪除薪資異動紀錄失敗', detail: error.message });
  }
});

// 人事成本（保險費率／級距、每月勞健退試算快照）：僅 admin/hr；解除鎖定限 admin
function handlePayrollError(res, error, fallback) {
  if (error instanceof PayrollError) return res.status(error.status).json({ error: error.message });
  console.error(fallback, error);
  return res.status(500).json({ error: fallback, detail: error.message });
}

// 計薪規則：計薪區間、加班費倍率、各假別請假扣薪比例（僅 admin/hr）
api.get('/payroll/rules', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    res.json({
      settings: await getPayrollSettings(pool),
      overtimeRules: await listOvertimeRules(pool),
      leaveDeductions: await listLeaveDeductions(pool),
      allowanceRules: await listAllowanceRules(pool),
    });
  } catch (error) {
    handlePayrollError(res, error, '獲取計薪規則失敗');
  }
});

// 試算明細直接修改某人的請假與加班：經原本的核准邏輯，餘額與薪資自動連動
const recordService = createRecordService(pool, {
  applyLeave: applyLeaveStatus, applyOvertime: applyOvertimeStatus, calculateWorkingHours, calculateCompHours,
});
const recordError = (res, error, fallback) => {
  if (error instanceof RecordError || error instanceof AccessError) return res.status(error.status).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
  console.error(fallback, error);
  return res.status(500).json({ error: fallback, detail: error.message });
};
api.get('/payroll/records', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const employeeId = String(req.query.employeeId || '');
    const records = await listRecords(pool, String(req.query.month || ''), employeeId);
    const [balances] = await pool.execute(`${LEAVE_BALANCE_SELECT} WHERE lb.employeeId = ?`, [employeeId]);
    res.json({ ...records, balance: balances[0] ?? null });
  } catch (error) { recordError(res, error, '讀取請假加班紀錄失敗'); }
});
const recordRoute = (method, path, handler, fallback) => api[method](path, requireRole(...SALARY_ROLES), async (req, res) => {
  try { res.json(await handler(req)); } catch (error) { recordError(res, error, fallback); }
});
recordRoute('post', '/payroll/records/leave', async (req) => ({ id: await recordService.createLeave(String(req.body.month || ''), String(req.body.employeeId || ''), req.body, req.user.username), message: '請假已新增' }), '新增請假失敗');
recordRoute('put', '/payroll/records/leave/:id', async (req) => { await recordService.updateLeave(String(req.body.month || ''), String(req.body.employeeId || ''), Number(req.params.id), req.body, req.user.username); return { message: '請假已更新' }; }, '修改請假失敗');
recordRoute('delete', '/payroll/records/leave/:id', async (req) => { await recordService.deleteLeave(String(req.body.month || ''), String(req.body.employeeId || ''), Number(req.params.id)); return { message: '請假已刪除' }; }, '刪除請假失敗');
recordRoute('post', '/payroll/records/overtime', async (req) => ({ id: await recordService.createOvertime(String(req.body.month || ''), String(req.body.employeeId || ''), req.body, req.user.username), message: '加班已新增' }), '新增加班失敗');
recordRoute('put', '/payroll/records/overtime/:id', async (req) => { await recordService.updateOvertime(String(req.body.month || ''), String(req.body.employeeId || ''), Number(req.params.id), req.body, req.user.username); return { message: '加班已更新' }; }, '修改加班失敗');
recordRoute('delete', '/payroll/records/overtime/:id', async (req) => { await recordService.deleteOvertime(String(req.body.month || ''), String(req.body.employeeId || ''), Number(req.params.id)); return { message: '加班已刪除' }; }, '刪除加班失敗');

// 每月一次性加扣項與遲到時數（可人工覆寫自動計算的結果）
const adjustError = (res, error, fallback) => {
  if (error instanceof AdjustError) return res.status(error.status).json({ error: error.message });
  console.error(fallback, error);
  return res.status(500).json({ error: fallback, detail: error.message });
};
api.get('/payroll/adjustments', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const month = String(req.query.month || '');
    const settings = await getPayrollSettings(pool);
    const period = payPeriodFor(month, settings.cutoffDay);
    const employees = await listPayrollEmployees(pool, month);
    res.json(await listMonthInputs(pool, month, period, employees.employees.map((e) => e.employeeId), settings));
  } catch (error) { adjustError(res, error, '讀取加扣項失敗'); }
});
api.post('/payroll/adjustments', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const id = await createAdjustment(pool, String(req.body.month || ''), String(req.body.employeeId || ''), req.body, req.user.username);
    res.status(201).json({ id, message: '加扣項已新增' });
  } catch (error) { adjustError(res, error, '新增加扣項失敗'); }
});
api.put('/payroll/adjustments/:id', requireRole(...SALARY_ROLES), async (req, res) => {
  try { await updateAdjustment(pool, req.params.id, req.body); res.json({ message: '加扣項已更新' }); } catch (error) { adjustError(res, error, '更新加扣項失敗'); }
});
api.delete('/payroll/adjustments/:id', requireRole(...SALARY_ROLES), async (req, res) => {
  try { await deleteAdjustment(pool, req.params.id); res.json({ message: '加扣項已刪除' }); } catch (error) { adjustError(res, error, '刪除加扣項失敗'); }
});
api.post('/payroll/adjustment-columns', requireRole(...SALARY_ROLES), async (req, res) => {
  try { await addColumn(pool, String(req.body.month || ''), req.body.kind, req.body.name); res.status(201).json({ message: '欄位已新增' }); } catch (error) { adjustError(res, error, '新增欄位失敗'); }
});
api.post('/payroll/adjustment-columns/copy', requireRole(...SALARY_ROLES), async (req, res) => {
  try { res.json({ message: '已沿用上月欄位', ...(await copyColumns(pool, String(req.body.month || ''))) }); } catch (error) { adjustError(res, error, '沿用上月欄位失敗'); }
});
api.delete('/payroll/adjustment-columns', requireRole(...SALARY_ROLES), async (req, res) => {
  try { await removeColumn(pool, String(req.body.month || ''), req.body.kind, req.body.name); res.json({ message: '欄位已刪除' }); } catch (error) { adjustError(res, error, '刪除欄位失敗'); }
});
api.put('/payroll/adjustment-cells', requireRole(...SALARY_ROLES), async (req, res) => {
  try { await setAdjustmentCells(pool, String(req.body.month || ''), req.body.cells, req.user.username); res.json({ message: '已儲存' }); } catch (error) { adjustError(res, error, '儲存失敗'); }
});
api.put('/payroll/work-hours', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    await setWorkHours(pool, String(req.body.month || ''), String(req.body.employeeId || ''), req.body.hours, req.body.note, req.user.username);
    res.json({ message: '工時已更新' });
  } catch (error) { adjustError(res, error, '更新工時失敗'); }
});
api.put('/payroll/late-overrides', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    await setLateOverride(pool, String(req.body.month || ''), String(req.body.employeeId || ''), req.body.hours, req.body.note, req.user.username);
    res.json({ message: '遲到時數已更新' });
  } catch (error) { adjustError(res, error, '更新遲到時數失敗'); }
});

api.put('/payroll/settings', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    await savePayrollSettings(pool, req.body);
    res.json({ message: '計薪設定已儲存' });
  } catch (error) {
    res.status(400).json({ error: '儲存計薪設定失敗', detail: error.message });
  }
});

api.post('/payroll/overtime-rules/import', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    if (!req.body.csv) return res.status(400).json({ error: '請提供 CSV 內容' });
    res.json({ message: '加班費倍率匯入成功', ...(await importOvertimeRulesCsv(pool, req.body.csv)) });
  } catch (error) {
    res.status(400).json({ error: '匯入加班費倍率失敗', detail: error.message });
  }
});

api.post('/payroll/overtime-rules/template', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    res.json({ message: '已載入勞基法範本，請依公司規定確認後調整', ...(await loadOvertimeTemplate(pool)) });
  } catch (error) {
    res.status(409).json({ error: '載入範本失敗', detail: error.message });
  }
});

api.put('/payroll/leave-deductions', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    await saveLeaveDeductions(pool, req.body.items);
    res.json({ message: '請假扣薪比例已儲存' });
  } catch (error) {
    res.status(400).json({ error: '儲存請假扣薪比例失敗', detail: error.message });
  }
});

api.post('/payroll/leave-deductions/prefill', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    res.json({ message: '已依「是否有薪」預填尚未設定的假別', ...(await prefillLeaveDeductions(pool)) });
  } catch (error) {
    handlePayrollError(res, error, '預填失敗');
  }
});

api.post('/payroll/allowance-rules', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    res.status(201).json({ id: await createAllowanceRule(pool, req.body), message: '津貼規則已建立' });
  } catch (error) {
    res.status(400).json({ error: '建立津貼規則失敗', detail: error.message });
  }
});

api.put('/payroll/allowance-rules/:id', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    if ((await updateAllowanceRule(pool, req.params.id, req.body)) === 0) return res.status(404).json({ error: '找不到該規則' });
    res.json({ message: '津貼規則已更新' });
  } catch (error) {
    res.status(400).json({ error: '更新津貼規則失敗', detail: error.message });
  }
});

api.delete('/payroll/allowance-rules/:id', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    if ((await deleteAllowanceRule(pool, req.params.id)) === 0) return res.status(404).json({ error: '找不到該規則' });
    res.json({ message: '津貼規則已刪除' });
  } catch (error) {
    handlePayrollError(res, error, '刪除津貼規則失敗');
  }
});

api.get('/payroll/rates', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    res.json({ rates: await listRates(pool), brackets: await listBracketSets(pool) });
  } catch (error) {
    handlePayrollError(res, error, '獲取費率設定失敗');
  }
});

api.post('/payroll/rates/import', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    if (!req.body.csv) return res.status(400).json({ error: '請提供 CSV 內容' });
    res.json({ message: '費率匯入成功', ...(await importRatesCsv(pool, req.body.csv)) });
  } catch (error) {
    res.status(400).json({ error: '匯入費率失敗', detail: error.message });
  }
});

api.post('/payroll/brackets/import', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    if (!req.body.csv) return res.status(400).json({ error: '請提供 CSV 內容' });
    res.json({ message: '級距表匯入成功', ...(await importBracketsCsv(pool, req.body.csv)) });
  } catch (error) {
    res.status(400).json({ error: '匯入級距表失敗', detail: error.message });
  }
});

// 官方有新版本、還沒匯入的費率與投保級距（每日檢查的結果；畫面頂端的提示用，不會連官方網站）
// 備份健康摘要：管理員畫面頂端的警示用（只有狀態與最近成功時間，不含檔名）
api.get('/settings/backup/summary', requireRole('admin'), async (req, res) => {
  try { res.json(await backupSummary(pool)); } catch (error) { console.error('取得備份摘要失敗：', error); res.status(500).json({ error: '取得備份摘要失敗' }); }
});

api.get('/payroll/official-pending', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const p = await getOfficialPending(pool);
    res.json({
      rates: p.rates.map((r) => ({ ...r, label: RATE_GROUPS[r.id]?.label ?? r.id })),
      brackets: p.brackets.map((b) => ({ ...b, label: BRACKET_SOURCES[b.id]?.label ?? b.id })),
      ratesCheckedAt: p.ratesCheckedAt, bracketsCheckedAt: p.bracketsCheckedAt,
    });
  } catch (error) {
    handlePayrollError(res, error, '讀取官方更新狀態失敗');
  }
});

// 官方開放資料：預覽（只下載與比對）→ 使用者確認 → 匯入（重新下載並核對指紋）
api.post('/payroll/brackets/official-preview', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    res.json({ results: await previewOfficial(pool) });
  } catch (error) {
    handlePayrollError(res, error, '取得官方資料失敗');
  }
});

api.post('/payroll/brackets/official-import', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const imported = await importOfficial(pool, req.body.selections);
    await clearPending(pool, 'brackets'); // 匯入後先清掉提示；若還有沒匯入的，下一次每日檢查會再出現
    res.json({ message: '官方資料匯入成功', ...imported });
  } catch (error) {
    handlePayrollError(res, error, '匯入官方資料失敗');
  }
});

// 費率：同樣先預覽、確認後才匯入（開放資料沒有的項目維持手動輸入）
api.post('/payroll/rates/official-preview', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    res.json(await previewRates(pool));
  } catch (error) {
    handlePayrollError(res, error, '取得官方資料失敗');
  }
});

api.post('/payroll/rates/official-import', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const imported = await importRates(pool, req.body.selections, req.body.manual);
    await clearPending(pool, 'rates');
    res.json({ message: '官方資料匯入成功', ...imported });
  } catch (error) {
    handlePayrollError(res, error, '匯入官方資料失敗');
  }
});

api.get('/payroll/employees', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    res.json(await listPayrollEmployees(pool, String(req.query.month || '')));
  } catch (error) {
    handlePayrollError(res, error, '取得試算人員失敗');
  }
});

api.get('/payroll/snapshots', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    res.json(await listSnapshots(pool));
  } catch (error) {
    handlePayrollError(res, error, '獲取試算快照清單失敗');
  }
});

api.post('/payroll/snapshots', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    res.status(201).json({ message: '試算已產生', ...(await generateSnapshot(pool, req.body.month, req.user.username, req.body.employeeIds)) });
  } catch (error) {
    handlePayrollError(res, error, '產生試算失敗');
  }
});

api.get('/payroll/snapshots/:month', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    if (!isValidMonth(req.params.month)) return res.status(400).json({ error: '月份格式不正確' });
    const snapshot = await getSnapshot(pool, req.params.month);
    if (!snapshot) return res.status(404).json({ error: '找不到該月份的快照' });
    // 覆核資訊：製表人、覆核人的姓名，以及這位使用者能做的覆核動作（畫面據此顯示按鈕）
    const names = await nameOfUsers(pool, [snapshot.generatedBy, snapshot.submittedBy, snapshot.reviewedBy, snapshot.returnedBy, snapshot.lockedBy]);
    res.json({
      ...snapshot,
      names: Object.fromEntries(Object.entries({ generatedBy: snapshot.generatedBy, submittedBy: snapshot.submittedBy, reviewedBy: snapshot.reviewedBy, returnedBy: snapshot.returnedBy, lockedBy: snapshot.lockedBy }).map(([k, v]) => [k, v ? names[v] ?? v : null])),
      review: await reviewAbilities(pool, snapshot, req.user),
    });
  } catch (error) {
    handlePayrollError(res, error, '獲取試算快照失敗');
  }
});

// 月結檢查：送審、鎖定前列出還沒處理或可能出錯的事（只提示、不阻擋）
api.get('/payroll/checklist', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    if (!isValidMonth(req.query.month)) return res.status(400).json({ error: '月份格式不正確' });
    res.json(await payrollChecklist(pool, String(req.query.month)));
  } catch (error) {
    handlePayrollError(res, error, '產生月結檢查失敗');
  }
});
// 薪資單：鎖定後由人資發布，員工在「我的薪資單」查看自己的（開啟前再驗證身分）
const payslipFail = (res, error, fallback) => {
  if (error instanceof PayslipError) return res.status(error.status).json({ error: error.message, code: error.code });
  console.error(fallback, error);
  return res.status(500).json({ error: fallback, detail: error.message });
};
api.post('/payroll/snapshots/:month/publish', requireRole(...SALARY_ROLES), async (req, res) => {
  try { res.json({ message: '薪資單已發布', ...(await publishPayslips(pool, req.user, req.params.month, req.body.payDate, req.body.employeeIds)) }); } catch (error) { payslipFail(res, error, '發布薪資單失敗'); }
});
api.post('/payroll/snapshots/:month/unpublish', requireRole(...SALARY_ROLES), async (req, res) => {
  try { await unpublishPayslips(pool, req.params.month); res.json({ message: '已撤回薪資單' }); } catch (error) { payslipFail(res, error, '撤回薪資單失敗'); }
});
api.get('/payroll/snapshots/:month/payslip-status', requireRole(...SALARY_ROLES), async (req, res) => {
  try { res.json(await payslipViewStatus(pool, req.params.month)); } catch (error) { payslipFail(res, error, '讀取薪資單查看狀況失敗'); }
});
api.get('/my-payslips', async (req, res) => {
  try { res.json({ unlocked: payslipsUnlocked(req.user), via: req.user.via ?? 'password', payslips: await listMyPayslips(pool, req.user) }); } catch (error) { payslipFail(res, error, '讀取薪資單清單失敗'); }
});
api.post('/my-payslips/unlock', async (req, res) => {
  try { res.json({ message: '驗證成功', ...(await unlockPayslips(pool, req.user, req.body.password)) }); } catch (error) { payslipFail(res, error, '驗證失敗'); }
});
api.post('/my-payslips/:month/open', async (req, res) => {
  try { res.json(await openMyPayslip(pool, req.user, req.params.month)); } catch (error) { payslipFail(res, error, '開啟薪資單失敗'); }
});

registerPayslipMailRoutes(api, { pool, requireRole, salaryRoles: SALARY_ROLES });
registerFlexRoutes(api, { pool, requireRole });
registerDocumentRoutes(api, { pool, requireRole });
registerAssetSourceRoutes(api, { pool, requireRole });
registerTrainingRoutes(api, { pool, requireRole });
registerBonusRoutes(api, { pool, requireRole });
registerSystemStatusRoutes(api, { pool, requireRole });
registerPermissionRoutes(api, { requireRole, pool, api });
registerLoginModeRoutes({ app, api, pool, requireRole, ssoAvailable, providers: () => ({ microsoft: msConfig.enabled, google: gConfig.enabled }) });
registerExplanationOptionRoutes(api, { pool, requireRole });
registerChecklistRoutes(api, { pool, requireRole });
registerDoorImportRoutes(api, { pool, requireRole, staffRoles: STAFF_ROLES, companyWide, upload: uploadImportFile });
// 通用匯入（請假、加班、已用／結餘）與匯入批次；借用系統內申請的核准邏輯，所以餘額與薪資的算法與其他來源相同
registerImportRoutes(api, { pool, requireRole, staffRoles: STAFF_ROLES, salaryRoles: SALARY_ROLES, companyWide, upload: uploadImportFile,
  deps: { applyLeave: applyLeaveStatus, applyOvertime: applyOvertimeStatus, calculateCompHours, getActivePeriod: getOrCreateActivePeriod } });

api.get('/payroll/snapshots/:month/export', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    if (!isValidMonth(req.params.month)) return res.status(400).json({ error: '月份格式不正確' });
    const snapshot = await getSnapshot(pool, req.params.month);
    if (!snapshot) return res.status(404).json({ error: '找不到該月份的快照' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="payroll-${req.params.month}.xlsx"`);
    res.send(snapshotToXlsx(snapshot));
  } catch (error) {
    handlePayrollError(res, error, '匯出試算失敗');
  }
});

api.post('/payroll/snapshots/:month/lock', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    await setSnapshotLock(pool, req.params.month, true, req.user.username);
    res.json({ message: '已鎖定，之後調整費率或薪資都不會改動這個月份的數字' });
  } catch (error) {
    handlePayrollError(res, error, '鎖定失敗');
  }
});

// 薪資覆核流程：送審、取消送審、覆核通過（即鎖定）、退回；覆核人員由管理員指定，製表與覆核不能是同一人
const reviewFail = (res, error, fallback) => {
  if (error instanceof ReviewError) return res.status(error.status).json({ error: error.message });
  return handlePayrollError(res, error, fallback);
};
api.get('/payroll/review-settings', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    const settings = await getReviewSettings(pool);
    const branding = await getBranding(pool);
    res.json({ ...settings, siteTitle: branding.siteTitle });
  } catch (error) { reviewFail(res, error, '讀取覆核設定失敗'); }
});
api.put('/payroll/review-settings', requireRole('admin'), async (req, res) => {
  try { await saveReviewSettings(pool, req.body); res.json({ message: '覆核設定已儲存' }); } catch (error) { reviewFail(res, error, '儲存覆核設定失敗'); }
});
api.post('/payroll/snapshots/:month/submit', requireRole(...SALARY_ROLES), async (req, res) => {
  try { res.json({ message: '已送出覆核', ...(await submitSnapshot(pool, req.params.month, req.user)) }); } catch (error) { reviewFail(res, error, '送審失敗'); }
});
api.post('/payroll/snapshots/:month/withdraw', requireRole(...SALARY_ROLES), async (req, res) => {
  try { await withdrawSnapshot(pool, req.params.month, req.user); res.json({ message: '已取消送審，回到草稿' }); } catch (error) { reviewFail(res, error, '取消送審失敗'); }
});
api.post('/payroll/snapshots/:month/approve', requireRole(...SALARY_ROLES), async (req, res) => {
  try { await approveSnapshot(pool, req.params.month, req.user, req.body.note); res.json({ message: '覆核通過，已鎖定' }); } catch (error) { reviewFail(res, error, '覆核失敗'); }
});
api.post('/payroll/snapshots/:month/return', requireRole(...SALARY_ROLES), async (req, res) => {
  try { await returnSnapshot(pool, req.params.month, req.user, req.body.note); res.json({ message: '已退回，回到草稿' }); } catch (error) { reviewFail(res, error, '退回失敗'); }
});

api.post('/payroll/snapshots/:month/unlock', requireRole('admin'), async (req, res) => {
  try {
    await setSnapshotLock(pool, req.params.month, false, req.user.username);
    res.json({ message: '已解除鎖定，目前為草稿，可重新產生' });
  } catch (error) {
    handlePayrollError(res, error, '解除鎖定失敗');
  }
});

api.delete('/payroll/snapshots/:month', requireRole(...SALARY_ROLES), async (req, res) => {
  try {
    await deleteDraftSnapshot(pool, req.params.month);
    res.json({ message: '草稿已刪除' });
  } catch (error) {
    handlePayrollError(res, error, '刪除失敗');
  }
});

app.use('/api', api);

// 錯誤處理中間件
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({ error: '伺服器內部錯誤', detail: err.message });
});

// 404 處理
app.use((req, res) => {
  res.status(404).json({ error: '找不到請求的資源', path: req.originalUrl });
});

// 補休到期提醒：每天檢查一次，找出「距離到期日剛好還有 14 天」且尚未休完的
// 補休額度，發一則通知給 HR/主管（走「系統設定」裡設定的通知通道），提醒
// 提早安排員工排休，避免逾期後才發現只能被動折算加班費。
// 已知限制：這是簡單的「整天比對」，若伺服器在那一天沒有在跑（例如剛好當天
// 重啟後才啟動），會錯過那筆額度的提醒；也沒有防重複機制，同一天內若伺服器
// 重啟多次可能會重複發送同一批提醒。以本系統的使用情境（單一 HR 團隊、不要求
// 100% 送達保證）這個簡化是可接受的
const COMP_TIME_REMINDER_DAYS_BEFORE = 14;

async function checkCompTimeExpiryReminders() {
  try {
    const [rows] = await pool.execute(
      `SELECT ctg.hours, ctg.usedHours, ctg.deadline, e.name as employee, e.employeeId
       FROM comp_time_grants ctg
       LEFT JOIN employees e ON ctg.employeeId = e.employeeId
       WHERE ctg.settledAt IS NULL AND ctg.hours > ctg.usedHours
         AND ctg.deadline = CURDATE() + INTERVAL ? DAY`,
      [COMP_TIME_REMINDER_DAYS_BEFORE]
    );
    if (rows.length === 0) return;

    const lines = rows.map(
      (row) => `${row.employee}（${row.employeeId}）：剩餘 ${(row.hours - row.usedHours).toFixed(1)} 小時，應休畢期限 ${row.deadline}`
    );
    await sendNotification(
      pool,
      '補休即將到期提醒',
      `以下員工的補休將於 ${COMP_TIME_REMINDER_DAYS_BEFORE} 天後到期，請提醒排休，逾期未休完將自動折算加班費：\n${lines.join('\n')}`
    );
  } catch (error) {
    console.error('補休到期提醒檢查失敗（可能尚未套用 migration 005）：', error.message);
  }
}

// 啟動時先等資料庫穩定：資料庫容器首次啟動會先開一個暫時的伺服器跑初始化再重啟，這段期間連線會被拒絕，
// 後面建立資料表的步驟若剛好撞上就會漏建。連續 3 次都能查詢才繼續（資料庫早就好時只多等約 2 秒）
for (let ok = 0, tries = 0; ok < 3 && tries < 120; tries += 1) {
  try { await pool.query('SELECT 1'); ok += 1; } catch { ok = 0; }
  if (ok < 3) await new Promise((resolve) => setTimeout(resolve, 1000));
}
await runMigrations(pool, path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations')).catch((error) => console.error('資料庫遷移失敗：', error.message));
await ensureBrandingSchema(pool).catch((error) => console.error('建立外觀設定資料表失敗：', error.message));
await ensureAuditSchema(pool).catch((error) => console.error('建立系統操作紀錄資料表失敗：', error.message));
await ensureApprovalSchema(pool).catch((error) => console.error('建立簽核設定資料表失敗：', error.message));
await ensureSyncStateTable(pool).catch((error) => console.error('建立官方資料狀態表失敗：', error.message));
await ensureFlowSchema(pool).catch((error) => console.error('建立簽核流程資料表失敗：', error.message));
await ensureNotificationColumns(pool).catch((error) => console.error('更新通知設定資料表失敗：', error.message));
await ensureBackupSchema(pool).catch((error) => console.error('建立備份設定資料表失敗：', error.message));
await ensurePayslipMailSchema(pool).catch((error) => console.error('建立薪資單寄送資料表失敗：', error.message));
await ensureFlexSchema(pool).catch((error) => console.error('建立彈性工時資料表失敗：', error.message));
await ensureDoorImportSchema(pool).catch((error) => console.error('建立門禁匯入資料表失敗：', error.message));
await ensureActivityTable(pool).catch((error) => console.error('建立使用者活動資料表失敗：', error.message));
await ensureScheduleSchema(pool).catch((error) => console.error('補上班別簡稱欄位失敗：', error.message));

app.listen(PORT, () => {
  console.log(`🚀 HRMS API Server running on http://localhost:${PORT}`);
  console.log(`📊 Health check: http://localhost:${PORT}/api/health`);
  console.log('⚠️  請確保 MariaDB 資料庫已運行並且 .env 連接設定正確');

  // 定時工作都用 trackJob 包起來：每次執行的時間與結果會記錄，「系統 → 系統狀態」才看得出有沒有在跑
  const job = (name, label, minutes, fn) => trackJob(pool, name, label, minutes, fn);
  const DAY = 24 * 60;

  // 投保級距有新版本時通知 HR（每天一次；不會自動匯入）
  const checkOfficial = job('officialRates', '官方投保級距與費率檢查', DAY, () => checkOfficialBrackets(pool).then(() => checkOfficialRates(pool)));
  setTimeout(checkOfficial, 60 * 1000);
  setInterval(checkOfficial, DAY * 60 * 1000);

  // 逾期未簽核提醒：每 30 分鐘檢查一次，每天上午 9 點後最多寄一次
  const overdue = job('overdueReminders', '逾期未簽核提醒', 30, () => runOverdueReminders(pool));
  overdue();
  setInterval(overdue, 30 * 60 * 1000);

  // 備份健康檢查：超過 36 小時沒有成功備份、或備份服務沒在跑，通知管理員（每天最多一次）
  const backupHealth = job('backupHealth', '備份健康檢查', 6 * 60, () => checkBackupHealth(pool));
  setTimeout(backupHealth, 5 * 60 * 1000);
  setInterval(backupHealth, 6 * 60 * 60 * 1000);

  const daily = (name, label, fn) => { const run = job(name, label, DAY, fn); run(); setInterval(run, DAY * 60 * 1000); };
  daily('purgeActivity', '清理使用者活動紀錄', () => purgeOldActivity(pool));
  daily('purgeAuditLogs', '清理過期操作紀錄', () => purgeOldAuditLogs(pool));
  daily('compTimeExpiry', '補休到期提醒', checkCompTimeExpiryReminders);
  daily('seniorityBenefits', '年資福利提醒', () => checkSeniorityBenefitReminders(pool));

  // 教育訓練：必修未完成、快到期、已過期（每種情況只通知一次）
  const training = job('trainingReminders', '教育訓練提醒', 12 * 60, () => checkTrainingReminders(pool));
  setTimeout(training, 4 * 60 * 1000);
  setInterval(training, 12 * 60 * 60 * 1000);

  // 到離職清單逾期項目：通知人資與負責人（每個項目只通知一次）
  const checklists = job('checklistOverdue', '到離職清單逾期提醒', 12 * 60, () => checkChecklistOverdue(pool));
  setTimeout(checklists, 3 * 60 * 1000);
  setInterval(checklists, 12 * 60 * 60 * 1000);

  // 合約與證照到期提醒（進入提醒期與逾期各通知 HR 一次）
  const documents = job('documentReminders', '合約與證照到期提醒', 12 * 60, () => checkDocumentReminders(pool));
  setTimeout(documents, 2 * 60 * 1000);
  setInterval(documents, 12 * 60 * 60 * 1000);

  daily('leaveSettlement', '特休結算提醒', () => checkLeaveSettlementReminders(pool));

  // 每月考勤確認：月初與截止日提醒還沒確認的員工，截止日隔天通知 HR
  const confirms = job('confirmReminders', '考勤確認提醒', 6 * 60, () => checkConfirmReminders(pool));
  confirms();
  setInterval(confirms, 6 * 60 * 60 * 1000);

  // 缺卡偵測：每天找出該上班卻沒完整打卡的員工（往回檢查最近 3 天），通知 HR
  const punch = job('punchExceptions', '缺卡偵測', 6 * 60, () => detectPunchExceptions(pool));
  punch();
  setInterval(punch, 6 * 60 * 60 * 1000);

  // 匯入（Excel、門禁）來源的員工整天沒來的上班日：匯入檔裡沒有那一天，這裡補一筆缺卡（最近 35 天，只補到資料截止日）；需人資在「補齊未打卡」打開自動補
  const fill = job('noPunchFill', '補齊整天未打卡', 6 * 60, () => {
    const day = (offset) => new Date(Date.now() + 8 * 3600000 + offset * 86400000).toISOString().slice(0, 10);
    return autoFillNoPunchDays(pool, { from: day(-35), to: day(-1) });
  });
  fill();
  setInterval(fill, 6 * 60 * 60 * 1000);

  // 處理「未來生效」的調薪：每天把到期的薪資異動同步回 employees.monthlySalary
  daily('syncSalaries', '調薪生效同步', () => syncCurrentSalary(pool));

  // 先確認行事曆（缺就自動同步），再用行事曆日期檢查節日福利，順序不能反
  daily('holidayChecks', '行事曆與節日福利檢查', async () => {
    await checkHolidayCalendar(pool);
    await checkHolidayBenefitReminders(pool);
  });

  // 系統狀態：每 5 分鐘檢查一次，有項目變成異常就通知管理員，恢復時再通知一次
  const statusAlerts = job('statusAlerts', '系統狀態警示', 5, () => runStatusAlerts(pool));
  setTimeout(statusAlerts, 2 * 60 * 1000);
  setInterval(statusAlerts, 5 * 60 * 1000);
});
