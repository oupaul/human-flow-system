import type { ApprovalProgress } from "@/types/approvalFlow";

export interface LeaveType {
  id: number;
  name: string;
  code: string;
  unit: string;
  needProof: boolean;
  affectAttendance: boolean;
  isPaid: boolean;
  maxDays: string;
  advanceApply: string;
  canSplit: boolean;
  annualLimitDays?: number | null;
  category?: "statutory" | "company" | "comp" | "other"; // 法定假、公司福利假、補休、其他
  created_at?: string;
  updated_at?: string;
}

export interface LeaveApplication {
  id: number;
  employeeId: string;
  employee: string;
  type: string;
  grantId?: number | null;
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
  days: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  approver?: string;
  cancellable?: boolean;
  reviewable?: boolean;
  reviewBlock?: string | null;
  approvalProgress?: ApprovalProgress;
  reviewNote?: string | null;
  deputy?: string;
  attachment?: string;
  created_at?: string;
  updated_at?: string;
}

export interface LeaveBalance {
  id: number;
  employeeId: string;
  employee: string;
  activePeriodId: number | null;
  annualLeave: number;
  annualCarriedIn: number;
  annualLeaveUsed: number;
  sickLeave: number;
  sickLeaveUsed: number;
  compensatoryLeave: number;
  compensatoryLeaveUsed: number;
  compensatoryLeaveDeadline?: string | null;
  updated_at?: string;
}

export interface LeaveApplicationFormData {
  employeeId: string;
  leaveTypeId: number;
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
  unit: 'day' | 'halfDay' | 'hour';
  reason: string;
  deputy?: string;
  attachment?: File;
}

// 有每年上限的假別：一列一個「員工×假別」，已用天數由已核准請假即時合計
export interface LeaveLimitRow {
  employeeId: string;
  name: string;
  leaveTypeId: number;
  leaveTypeName: string;
  leaveTypeCode: string;
  leaveTypeCategory?: string;
  limitDays: number;
  usedDays: number;
  year: number;
}
