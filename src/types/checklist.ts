export type ChecklistKind = "onboarding" | "offboarding";
export type AssigneeType = "hr" | "manager" | "employee" | "person";
export type TaskStatus = "open" | "done" | "skipped";
export const KINDS: ChecklistKind[] = ["onboarding", "offboarding"];
export const ASSIGNEE_TYPES: AssigneeType[] = ["hr", "manager", "employee", "person"];

export interface ChecklistTask {
  id: number; batchId: string; employeeId: string; employeeName: string; department: string | null; employeeActive: boolean;
  kind: ChecklistKind; title: string; description: string | null;
  assigneeType: AssigneeType; assigneeEmployeeId: string | null; assigneeName: string | null;
  anchorDate: string; dueDate: string; actionLink: string | null; status: TaskStatus;
  doneAt: string | null; doneBy: string | null; note: string | null; overdueDays: number; overdue: boolean;
}
export interface ChecklistRun {
  batchId: string; employeeId: string; employeeName: string; department: string | null; employeeActive: boolean;
  kind: ChecklistKind; anchorDate: string; createdAt: string; tasks: ChecklistTask[];
  total: number; finished: number; overdue: number; complete: boolean;
}
export interface ChecklistSummary { open: number; overdue: number; soon: number; items: ChecklistTask[] }

export interface TemplateItem {
  id?: number; title: string; description: string | null; assigneeType: AssigneeType;
  assigneeEmployeeId: string | null; dueOffsetDays: number; actionLink: string | null;
}
export interface ChecklistTemplate { id: number; kind: ChecklistKind; name: string; department: string | null; active: boolean; items: TemplateItem[] }
export interface TemplateInput { kind: ChecklistKind; name: string; department: string | null; active: boolean; items: TemplateItem[] }
