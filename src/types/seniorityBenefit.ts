export type SeniorityBenefitType = "travel_subsidy" | "retention_bonus" | "other";
export type SeniorityBenefitRecordStatus = "pending" | "notified" | "paid" | "skipped";

export interface SeniorityTier {
  years: number;
  amount: number; // 該階總額
  note?: string | null; // 配套說明
  splits?: { percent: number; afterMonths: number }[]; // 分期；第一期在資格日，之後是再過幾個月
}

export interface SeniorityBenefitRule {
  id: number;
  name: string;
  type: SeniorityBenefitType;
  startYears: number;
  repeatEveryYears: number | null;
  amount: number | null;
  remindDaysBefore: number;
  notifyHr: boolean;
  active: boolean;
  notes: string | null;
  tiers?: SeniorityTier[]; // 階梯金額：滿幾年→金額（可分期、可附配套說明）
  tierRepeatEveryYears?: number | null; // 最後一階之後每隔幾年再發，空＝不再發
  tierRepeatAmount?: number | null; // 之後每次的固定金額，空＝同最後一階
}

export type SeniorityBenefitRuleFormData = Omit<SeniorityBenefitRule, "id">;

export interface SeniorityBenefitRecord {
  id: number;
  ruleId: number;
  employeeId: string;
  eligibleDate: string;
  status: SeniorityBenefitRecordStatus;
  notifiedAt: string | null;
  paidAt: string | null;
  paidAmount: number | null;
  notes: string | null;
  employeeName: string | null;
  department: string | null;
  joinDate: string | null;
  ruleName: string;
  ruleType: SeniorityBenefitType;
  ruleAmount: number | null;
  tierYears?: number | null;
  installmentNo?: number;
  installmentTotal?: number;
  tierNote?: string | null;
}

export interface SeniorityBenefitRecordUpdate {
  status: SeniorityBenefitRecordStatus;
  paidAt?: string | null;
  paidAmount?: number | null;
  notes?: string | null;
}

export interface SeniorityBenefitCheckResult {
  created: number;
  hrNotified: number;
}
