export type AttendanceStatus = "normal" | "missing" | "day_off" | "leave";

export interface AttendanceRecord {
  id: number;
  employeeId: string;
  employeeName: string;
  department: string;
  date: string;
  shiftStart: string | null;
  shiftEnd: string | null;
  clockIn: string | null;
  clockOut: string | null;
  status: AttendanceStatus;
  note: string | null;
  isLate: boolean | number;
  isEarlyLeave: boolean | number;
  source?: "import" | "system";
  manualEdited?: boolean | number;
  editedBy?: string | null;
  editedAt?: string | null;
  editReason?: string | null;
  canRestore?: boolean;
  clockInLocation?: string | null;
  clockOutLocation?: string | null;
  leave?: { full: boolean; minutes: number; windows?: { start: string; end: string; minutes: number }[]; offsetMinutes?: number } | null; // 當天已核准的請假
  exempt?: boolean | number; // 員工說明經人資核對為「接受並免計」：該日遲到、早退不計入
  totalMinutes?: number | null; // 在班時間（下班減上班，扣午休重疊部分）；缺卡為 null
  needLeave?: boolean;          // 到班晚於設定時間且沒有請假涵蓋（見「考勤設定」的需請假）
  lateMinutes?: number; // 已扣掉寬限
  earlyMinutes?: number;
  flexTime?: boolean;        // 這位員工適用彈性工時
  flexShort?: boolean;       // 這筆是以彈性工時判定：「早退」欄位實際是工時不足
  workedMinutes?: number | null;
  requiredMinutes?: number | null;
  lateRule?: string | null; // 符合的地點規則關鍵字，沒有＝預設寬限
  earlyRule?: string | null;
  lateGrace?: number;
  earlyGrace?: number;
  workMinutes?: number | null; // 時薪人員：依打卡算出的當天工時（分鐘）
  workOver?: boolean; // 超過 8 小時（只提醒）
  workMinutesOverride?: number | null;
}

export interface AttendanceRecordInput {
  employeeId: string;
  date: string;
  status: AttendanceStatus;
  shiftStart: string;
  shiftEnd: string;
  clockIn: string;
  clockOut: string;
  note: string;
  reason: string;
  workHours?: string; // 時薪人員單日工時覆寫（小時），空白＝自動
}

export interface AttendanceSummaryRow {
  employeeId: string;
  employeeName: string;
  department: string;
  totalDays: number;
  normalDays: number;
  missingDays: number;
  dayOffDays: number;
  leaveDays: number;
  lateCount: number;
  earlyLeaveCount: number;
}

export interface AttendanceImportResult {
  message: string;
  dryRun?: boolean;
  total?: number;
  imported: number;
  unmatchedAccounts: string[];
  skippedEdited?: number;
  skippedSystemEmployees?: string[];
}
