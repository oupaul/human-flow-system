export type DocType = "contract" | "probation" | "work_permit" | "license" | "other";
export type DocState = "ok" | "soon" | "expired" | "done";
export const DOC_TYPES: DocType[] = ["contract", "probation", "work_permit", "license", "other"];
// 各類型預設的提前提醒天數（試用期短、證照要留時間換發）
export const DEFAULT_REMIND_DAYS: Record<DocType, number> = { contract: 30, probation: 14, work_permit: 60, license: 60, other: 30 };

export interface EmployeeDocument {
  id: number;
  employeeId: string;
  employeeName: string;
  department: string | null;
  employeeActive: boolean;
  docType: DocType;
  title: string;
  startDate: string | null;
  endDate: string;
  remindDaysBefore: number;
  notifyEmployee: boolean;
  hasAttachment: boolean;
  attachmentName: string | null;
  notes: string | null;
  status: "active" | "done";
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolveNote: string | null;
  daysLeft: number;
  state: DocState;
}

export interface EmployeeDocumentInput {
  employeeId: string;
  docType: DocType;
  title: string;
  startDate: string | null;
  endDate: string;
  remindDaysBefore: number;
  notifyEmployee: boolean;
  notes: string;
}

export interface DocumentSummary { expired: number; soon: number; items: EmployeeDocument[] }
