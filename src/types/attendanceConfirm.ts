export type ConfirmStatus = "open" | "confirmed" | "verified";
export type ExplanationStatus = "pending" | "accepted" | "returned";
// 選項代號（內建 forgot、outing、traffic、system、other，自訂的是 c<編號>）；選項由人資在「考勤核對」自訂
export type ExplanationCategory = string;
export interface ExplanationOption {
  id: number; code: string; labelZh: string; labelEn: string; labelJa: string;
  requireReason: boolean; appliesLate: boolean; appliesEarly: boolean; appliesMissing: boolean;
  active: boolean; sortOrder: number; isBuiltin: boolean;
}
// 說明紀錄上的類別：員工選的五種，加上人資直接判定時的 hr
export type StoredCategory = string; // 選項代號，或 hr（人資直接判定，系統內部用）
export type AbnormalKind = "late" | "early" | "missing" | "needLeave";

export interface Explanation {
  category: StoredCategory;
  reason: string;
  status: ExplanationStatus;
  decision: "exempt" | "counted" | null;
  reviewNote: string | null;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

export interface Correction {
  id: number;
  clockIn: string | null;
  clockOut: string | null;
  reason: string;
  status: "pending" | "approved" | "rejected";
  reviewNote: string | null;
  reviewedAt: string | null;
}

export interface ConfirmDay {
  date: string;
  status: string;
  shiftStart: string | null;
  shiftEnd: string | null;
  clockIn: string | null;
  clockOut: string | null;
  clockInLocation: string | null;
  clockOutLocation: string | null;
  lateMinutes: number;
  earlyMinutes: number;
  flex?: boolean;
  workedMinutes?: number | null;
  totalMinutes?: number | null;   // 在班時間（扣午休重疊部分）
  needLeave?: boolean;            // 到班太晚、需補請假
  kinds: AbnormalKind[];
  leave: { full: boolean; minutes: number; windows?: { start: string; end: string; minutes: number }[]; offsetMinutes?: number } | null; // 當天已核准的請假（整天、時段或時數）
  mismatch: "fullDayPunched" | "wholeShiftPresent" | "presentDuringLeave" | null; // 請假與打卡不一致
  correction: Correction | null;
  explanation: Explanation | null;
}

export interface ConfirmPerson {
  employeeId: string;
  employeeName: string;
  department: string | null;
  abnormalDays: number;
  totalMinutes?: number;          // 期間內總在班時間（分鐘）
  avgMinutes?: number | null;     // 平均每日在班時間
  unexplained: number;
  pendingReview: number;
  pendingCorrections: number;
  mismatchDays: number;
  accepted: number;
  status: ConfirmStatus;
  confirmedAt: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  forced?: boolean; // 員工逾期沒確認，由人資完成
  forceNote?: string | null;
  overdue?: boolean; // 已超過確認期限、還沒核對完成
}

export interface ConfirmMonthDetail extends ConfirmPerson {
  month: string;
  deadline: string;
  from: string;       // 這次顯示的日期範圍（自訂查看區間時就是自訂的起訖日）
  to: string;
  custom: boolean;    // 是否為自訂查看區間
  periodFrom: string; // 這個期間代號（月份）實際涵蓋的日期；確認與核對完成以它為單位
  periodTo: string;
  days: ConfirmDay[];
}

export type ConfirmBasis = "calendar" | "payPeriod";
export interface ConfirmList {
  correctionEnabled?: boolean;
  correctionDisabledNote?: string;
  month: string;
  deadline: string;
  deadlineDays: number;
  from: string;
  to: string;
  custom: boolean;
  kind: "calendar" | "payPeriod" | "custom";
  periodFrom: string;
  periodTo: string;
  basis: ConfirmBasis;
  payPeriodFrom: string | null;
  rows: ConfirmPerson[];
}
export interface ConfirmContext { deadlineDays: number; basis: ConfirmBasis; payPeriodFrom: string | null; defaultMonth: string; defaultRange: { from: string; to: string; kind: string }; dateKey?: string | null; periods: { current: QuickPeriod; previous: QuickPeriod }; correctionEnabled: boolean; correctionDisabledNote: string }
export interface QuickPeriod { key: string; from: string; to: string }
