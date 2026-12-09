export type HolidayDateSource = "holiday_name" | "manual" | "fixed";
export interface HolidayTier { minMonths: number; amount: number }
export interface HolidayBreakdown { summary: { minMonths: number; amount: number; count: number }[]; notEligible: number; employees: { employeeId: string; name: string; amount: number; minMonths: number }[] }
export type HolidayBenefitStatus = "pending" | "notified" | "paid" | "skipped";

export interface HolidayBenefitRule {
  id: number;
  name: string;
  dateSource: HolidayDateSource;
  holidayKeyword: string | null;
  amount: number | null;
  remindDaysBefore: number;
  active: boolean;
  notes: string | null;
  tiers?: HolidayTier[]; // 年資階梯：到職滿幾個月→金額，取最高一階
  fixedMonth?: number | null; // fixed：每年固定的月、日（績效獎金等只提醒）
  fixedDay?: number | null;
}

export type HolidayBenefitRuleFormData = Omit<HolidayBenefitRule, "id">;

export interface HolidayBenefitRecord {
  id: number;
  ruleId: number;
  year: number;
  eventDate: string;
  status: HolidayBenefitStatus;
  headcount: number | null;
  estimatedTotal: number | null;
  notifiedAt: string | null;
  paidAt: string | null;
  paidAmount: number | null;
  notes: string | null;
  ruleName: string;
  dateSource: HolidayDateSource;
  ruleAmount: number | null;
  breakdown?: HolidayBreakdown | null;
}

export interface HolidayBenefitRecordUpdate {
  status: HolidayBenefitStatus;
  eventDate?: string;
  paidAt?: string | null;
  paidAmount?: number | null;
  notes?: string | null;
}
