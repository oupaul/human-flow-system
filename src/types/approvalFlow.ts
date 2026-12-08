export type RequestKind = "leave" | "overtime" | "correction" | "outing";
export type StepType = "manager" | "hr" | "person" | "final";

export interface FlowStep {
  type: StepType;
  employeeIds?: string[];
  mode?: "any" | "all";
}

export interface ApprovalFlow {
  id: number;
  name: string;
  requestType: RequestKind;
  leaveTypeId: number | null;
  minAmount: number | null;
  maxAmount: number | null;
  department: string | null;
  applicantRole: string | null;
  priority: number;
  active: boolean;
  steps: FlowStep[];
}

export interface FlowPerson {
  employeeId: string;
  name: string;
  department: string;
  role: string;
}

export interface FlowPreview {
  flowName: string | null;
  steps: { type: StepType; names: string[]; mode: "any" | "all"; fallback: boolean }[];
}

export interface ApprovalProgress {
  stepNo: number;
  total: number;
  waitingType: StepType;
  waitingNames: string[];
}

export interface PendingApproval {
  kind: RequestKind;
  id: number;
  employeeId: string;
  name: string;
  summary: string;
  reason: string;
  days: number | null;
  leaveTypeCode?: string | null;
  hasAttachment: boolean;
  stepNo: number;
  total: number;
  flowName: string;
  previous: { name: string; note: string | null }[];
}
