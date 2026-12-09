export type AttendanceStatus = "normal" | "missing" | "day_off" | "leave";

export interface AttendanceRecord {
  id: number;
  employeeId: string;
  employeeName: string;
  department: string;
  date: string;
  shiftStart: string | null;
  shiftEnd: string | null;
  clockIn: string | null;
  clockOut: string | null;
  status: AttendanceStatus;
  note: string | null;
  isLate: boolean | number;
  isEarlyLeave: boolean | number;
  source?: "import" | "system";
  manualEdited?: boolean | number;
  editedBy?: string | null;
  editedAt?: string | null;
  editReason?: string | null;
  canRestore?: boolean;
}

export interface AttendanceRecordInput {
  employeeId: string;
  date: string;
  status: AttendanceStatus;
  shiftStart: string;
  shiftEnd: string;
  clockIn: string;
  clockOut: string;
  note: string;
  reason: string;
}

export interface AttendanceSummaryRow {
  employeeId: string;
  employeeName: string;
  department: string;
  totalDays: number;
  normalDays: number;
  missingDays: number;
  dayOffDays: number;
  leaveDays: number;
  lateCount: number;
  earlyLeaveCount: number;
}

export interface AttendanceImportResult {
  message: string;
  dryRun?: boolean;
  total?: number;
  imported: number;
  unmatchedAccounts: string[];
  skippedEdited?: number;
  skippedSystemEmployees?: string[];
}
