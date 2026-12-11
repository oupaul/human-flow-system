export interface PayslipLine {
  key: string; // salary、hourlyPay、fixed、overtime、allowance、adjust、leave、late、labor、health、pensionSelf
  label?: string;
  amount: number;
  hours?: number;
  days?: number;
  hourlyRate?: number;
  workHours?: number;
}

export interface Payslip {
  month: string;
  payDate: string | null;
  employeeId: string;
  employeeName: string;
  department: string | null;
  payType: string | null;
  earnings: PayslipLine[];
  deductions: PayslipLine[];
  totalEarnings: number;
  totalDeductions: number;
  net: number;
  insured: { labor: number | null; health: number | null; pension: number | null };
  serviceDays: number | null;
}

export interface MyPayslipList { unlocked: boolean; via: "password" | "sso"; payslips: { month: string; payDate: string | null; publishedAt: string }[] }

export interface PayslipStatus { month: string; publishedAt: string | null; publishedBy: string | null; payDate: string | null; rows: { employeeId: string; employeeName: string; views: number; lastViewedAt: string | null }[] }
