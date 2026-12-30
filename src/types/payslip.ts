export interface PayslipLine {
  key: string; // salary、hourlyPay、fixed、overtime、allowance、adjust、bonus（績效獎金）、leave、late、labor、health、pensionSelf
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

export interface PayslipStatus { month: string; publishedAt: string | null; publishedBy: string | null; payDate: string | null; targets: string[] | null; rows: { employeeId: string; employeeName: string; views: number; lastViewedAt: string | null; visible: boolean }[] }

// 以 email 寄送加密 PDF 薪資單
export type MailState = "ready" | "sent" | "failed" | "queued" | "noEmail" | "badDomain" | "notPublished" | "noPassword" | "inactive";
export interface MailRow { employeeId: string; name: string; department: string | null; email: string | null; state: MailState; reason: string | null; sentAt: string | null; attempts: number }
export interface MailPreview { month: string; enabled: boolean; smtpReady: boolean; domainsConfigured: boolean; running: boolean; counts: Partial<Record<MailState, number>>; rows: MailRow[] }
export interface MailSettings { enabled: boolean; allowedDomains: string[]; smtpReady: boolean; suggestedDomains: { domain: string; count: number }[]; minPasswordLength: number }
export interface PdfPasswordStatus { enabled: boolean; set: boolean; updatedAt: string | null; minLength: number }
