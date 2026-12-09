export interface LeaveImportResult {
  message: string;
  dryRun?: boolean;
  total?: number;
  imported: number;
  existing?: number;
  balanceMode?: "apply" | "none";
  unmatchedAccounts: string[];
  unmatchedTypes?: string[];
  suggestions?: import("@/services/attendanceAccountApi").MappingRow[]; // 找不到帳號時，依檔案姓名建議的對應
  items?: { account: string; name: string | null; leaveType: string; isHours: boolean; startDate: string; endDate: string; startTime: string; endTime: string; amount: number }[];
  skippedEdited?: number; // 考勤匯入：已手動修改而略過的日數
  skippedSystem?: string[];
  skippedSystemEmployees?: string[]; // 考勤匯入的欄位名稱
  skippedStatus?: Record<string, number>;
  failed?: { account: string; date: string; reason: string }[];
}

export interface ImportLog {
  id: number;
  kind: string;
  fileName: string | null;
  actor: string | null;
  total: number;
  imported: number;
  skipped: number;
  created_at: string;
}
