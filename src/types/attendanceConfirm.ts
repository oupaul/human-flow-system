export type ConfirmStatus = "open" | "confirmed" | "verified";
export type ExplanationStatus = "pending" | "accepted" | "returned";
export type ExplanationCategory = "forgot" | "outing" | "traffic" | "system" | "other";
// 說明紀錄上的類別：員工選的五種，加上人資直接判定時的 hr
export type StoredCategory = ExplanationCategory | "hr";
export type AbnormalKind = "late" | "early" | "missing";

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
export interface ConfirmContext { deadlineDays: number; basis: ConfirmBasis; payPeriodFrom: string | null; defaultMonth: string; defaultRange: { from: string; to: string; kind: string }; dateKey?: string | null; periods: { current: QuickPeriod; previous: QuickPeriod } }
export interface QuickPeriod { key: string; from: string; to: string }
