export type SnapshotStatus = "draft" | "pending_review" | "locked";

export interface PayrollSnapshotSummary {
  id: number;
  month: string;
  status: SnapshotStatus;
  headcount: number;
  ratesUsed?: string | null; // 產生當下使用的規則（JSON）
  eligibleCount?: number | null; // 試算當時符合條件的人數；headcount 較少代表只試算部分人員
  generatedAt: string | null;
  generatedBy: string | null;
  lockedAt: string | null;
  lockedBy: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  salary: number;
  overtimePay: number;
  allowancePay: number;
  leaveDeduction: number;
  employeeTotal: number;
  employerTotal: number;
  netTotal: number;
  totalCost: number;
}

export interface PayrollItem {
  id: number;
  employeeId: string;
  employeeName: string;
  department: string | null;
  monthlySalary: number | null;
  fixedAllowance: number | null;
  mealExempt: number | null;
  serviceDays: number | null;
  payType: "monthly" | "hourly" | null;
  workHours: number | null;
  hourlyRate: number | null;
  reportedSalary: number | null;
  lateHours: number | null;
  lateDeduction: number | null;
  adjustmentAdd: number | null;
  adjustmentDeduct: number | null;
  laborInsured: number | null;
  healthInsured: number | null;
  pensionWage: number | null;
  voluntaryPensionRate: number | null;
  healthDependents: number | null;
  laborEmployee: number | null;
  laborEmployer: number | null;
  healthEmployee: number | null;
  healthEmployer: number | null;
  pensionEmployer: number | null;
  pensionEmployee: number | null;
  overtimeHours: number | null;
  overtimePay: number | null;
  leaveDays: number | null;
  leaveDeduction: number | null;
  allowanceDays: number | null;
  allowancePay: number | null;
  variableDetail: string | null;
  employeeInsurance: number | null;
  employerInsurance: number | null;
  grossPay: number | null;
  netPay: number | null;
  warnings: string | null;
}

export interface OvertimeDetailLine { id: number; date: string; hours: number; dayType: string; factor: number; amount: number }
export interface LeaveDetailLine { id: number; date: string; endDate: string; days: number; leaveType: string; ratio: number; amount: number }

export interface ReviewAbilities { required: boolean; canSubmit: boolean; canWithdraw: boolean; canReview: boolean; isReviewer: boolean; directLock: boolean }
export interface ReviewSettings { reviewers: { employeeId: string; name: string; email: string | null; username: string | null; role: string | null }[]; signLabels: string[]; companyName: string; siteTitle?: string }

export interface OfficialPending { rates: { id: string; label: string; effectiveDate: string }[]; brackets: { id: string; label: string; effectiveDate: string }[]; ratesCheckedAt: string | null; bracketsCheckedAt: string | null }
export interface ChecklistItem { key: string; level: "error" | "warn" | "info" | "ok"; count: number; details: string[]; more: number; link: string | null; ids?: string[]; status?: SnapshotStatus | null; generatedAt?: string | null }
export interface PayrollChecklistResult { month: string; errors: number; warnings: number; items: ChecklistItem[] }

export interface PayrollSnapshotDetail extends Omit<PayrollSnapshotSummary, "salary" | "overtimePay" | "allowancePay" | "leaveDeduction" | "employeeTotal" | "employerTotal" | "netTotal" | "totalCost"> {
  submittedBy?: string | null; submittedAt?: string | null; reviewedBy?: string | null; reviewedAt?: string | null; reviewNote?: string | null;
  returnedBy?: string | null; returnedAt?: string | null; returnNote?: string | null;
  names?: Record<"generatedBy" | "submittedBy" | "reviewedBy" | "returnedBy" | "lockedBy", string | null>;
  review?: ReviewAbilities;
  items: PayrollItem[];
  totals: { salary: number; fixedAllowance: number; overtimePay: number; allowancePay: number; leaveDeduction: number; lateDeduction: number; adjustmentAdd: number; adjustmentDeduct: number; reportedSalary: number; gross: number; employee: number; employer: number; net: number; totalCost: number };
}

export interface PayrollSettings { cutoffDay: number; daysPerMonth: number; hoursPerDay: number; defaultScheduleMode: "fixed" | "rotating"; lateEnabled: boolean; lateGraceMinutes: number; prorateLabor: boolean; prorateHealth: boolean; prorateRetirement: boolean; hourlyRounding: "none" | "round" | "ceil"; allowancePeriod: "payPeriod" | "calendar" }
export interface OvertimeRule { dayType: "weekday" | "rest_day" | "holiday"; fromHours: number; toHours: number | null; multiplier: number }
export interface LeaveDeduction { leaveTypeId: number; name: string; isPaid: boolean; deductRatio: number | null }
export interface AllowanceRule {
  id: number;
  name: string;
  weekdays: number[];
  includeNationalHolidays: boolean;
  amount: number;
  requireAttendance: boolean;
  active: boolean;
  notes: string | null;
  appliesTo: "rotating" | "fixed" | "all";
}
export type AllowanceRuleFormData = Omit<AllowanceRule, "id">;
export interface FixedDetailLine { name: string; amount: number; includeInInsured: boolean; includeInHourly?: boolean; taxable?: boolean }
export interface AdjustDetailLine { name: string; kind: "add" | "deduct"; amount: number; source: "once" | "recurring"; note: string | null }
export interface LateDetail { hours: number; source: "auto" | "manual"; autoHours: number; note: string | null; days: { date: string; minutes: number; rawMinutes?: number; grace?: number; rule?: string | null }[] }
export interface MonthAdjustment { id: number; month: string; employeeId: string; kind: "add" | "deduct"; name: string; amount: number; note: string | null }
export interface HourlyInput { employeeId: string; hourlyRate: number; autoHours: number; hours: number | null; note: string | null }
export interface MonthInputs { hourly: HourlyInput[]; columns: { kind: "add" | "deduct"; name: string }[]; adjustments: MonthAdjustment[]; lateOverrides: { employeeId: string; hours: number; note: string | null }[]; lateAuto: Record<string, number>; lateEnabled: boolean }
export interface AllowanceDetailLine { date: string; rule: string; amount: number }

export interface PayrollRules { settings: PayrollSettings; overtimeRules: OvertimeRule[]; leaveDeductions: LeaveDeduction[]; allowanceRules: AllowanceRule[] }

export interface InsuranceRate {
  effectiveDate: string;
  rateKey: string;
  value: number;
  note: string | null;
  label: string;
}

export interface BracketSet {
  effectiveDate: string;
  bracketType: "labor" | "health" | "pension";
  count: number;
  minAmount: number;
  maxAmount: number;
}

// 官方開放資料（政府資料開放平臺）的投保級距預覽
export type OfficialBracketType = "labor" | "health" | "pension";
export type OfficialBracketStatus = "new" | "imported" | "differs" | "older";

export type OfficialBracketPreview =
  | { ok: false; type: OfficialBracketType; label: string; error: string }
  | {
      ok: true;
      type: OfficialBracketType;
      label: string;
      provider: string;
      effectiveDate: string;
      count: number;
      min: number;
      max: number;
      hash: string;
      sourceUrl: string;
      page: string;
      status: OfficialBracketStatus;
      current: { effectiveDate: string | null; count: number };
      added: number[];
      removed: number[];
    };

// 官方開放資料的保險費率預覽（直接取用，或用金額反推並全數驗證）
export type OfficialRateGroup = "labor" | "health";

export interface OfficialRateItem {
  key: string;
  label: string;
  value: number;
  basis: "direct" | "derived";
  evidence: string;
  status: OfficialBracketStatus;
  previous: { effectiveDate: string; value: number } | null;
}

export type OfficialRateGroupPreview =
  | { ok: false; group: OfficialRateGroup; label: string; error: string }
  | { ok: true; group: OfficialRateGroup; label: string; provider: string; effectiveDate: string; hash: string; page: string; sourceUrl: string; items: OfficialRateItem[] };

export interface OfficialRatesPreview {
  groups: OfficialRateGroupPreview[];
  manual: { key: string; label: string; current: { effectiveDate: string; value: number } | null }[];
}

// 試算人員選擇清單
export interface PayrollEmployeeChoice {
  employeeId: string;
  name: string;
  department: string;
  position: string;
  scheduleMode: "fixed" | "rotating" | null;
  hasCompensation: boolean;
  joinedThisMonth: boolean;
  leftThisMonth: boolean;
}
export interface PayrollEmployeeList {
  employees: PayrollEmployeeChoice[];
  previous: string[];
  snapshotStatus: "draft" | "locked" | null;
}
