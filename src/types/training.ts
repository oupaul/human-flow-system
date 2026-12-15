export type TrainingCategory = "legal" | "safety" | "professional" | "onboarding" | "other";
export type TrainingResult = "pass" | "attended" | "fail";
export type ComplianceStatus = "ok" | "expiring" | "expired" | "missing" | "pending";
export const CATEGORIES: TrainingCategory[] = ["legal", "safety", "professional", "onboarding", "other"];
export const RESULTS: TrainingResult[] = ["pass", "attended", "fail"];

export interface TrainingCourse {
  id: number; name: string; category: TrainingCategory; description: string | null; defaultHours: number;
  mandatory: boolean; requiredDepartment: string | null; dueDays: number | null; validMonths: number | null;
  remindDaysBefore: number; active: boolean; recordCount?: number;
}
export interface TrainingCourseInput {
  name: string; category: TrainingCategory; description: string; defaultHours: number; mandatory: boolean;
  requiredDepartment: string | null; dueDays: number | null; validMonths: number | null; remindDaysBefore: number; active: boolean;
}
export interface TrainingRecord {
  id: number; courseId: number; courseName: string; category: TrainingCategory; employeeId: string; employeeName: string; department: string | null; employeeActive: boolean;
  completedDate: string; hours: number; result: TrainingResult; score: string | null; certificateNo: string | null; provider: string | null;
  expiryDate: string | null; notes: string | null; hasAttachment: boolean; attachmentName: string | null;
}
export interface ComplianceRow {
  courseId: number; courseName: string; category: TrainingCategory; employeeId: string; employeeName: string; department: string | null;
  status: ComplianceStatus; daysLeft: number | null; dueDate: string | null; lastCompleted: string | null; expiryDate: string | null;
}
export interface ComplianceResult { counts: Record<ComplianceStatus, number>; rows: ComplianceRow[] }
export interface ComplianceSummary { expired: number; missing: number; expiring: number; items: ComplianceRow[] }
export interface MyTrainings { records: TrainingRecord[]; yearHours: number; outstanding: ComplianceRow[] }
