export type ConfirmStatus = "open" | "confirmed" | "verified";
export type ExplanationStatus = "pending" | "accepted" | "returned";
export type ExplanationCategory = "forgot" | "outing" | "traffic" | "system" | "other";
export type AbnormalKind = "late" | "early" | "missing";

export interface Explanation {
  category: ExplanationCategory;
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
}

export interface ConfirmMonthDetail extends ConfirmPerson {
  month: string;
  deadline: string;
  days: ConfirmDay[];
}

export interface ConfirmList {
  month: string;
  deadline: string;
  deadlineDays: number;
  rows: ConfirmPerson[];
}
