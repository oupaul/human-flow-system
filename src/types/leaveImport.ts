export interface LeaveImportResult {
  message: string;
  dryRun?: boolean;
  total?: number;
  imported: number;
  existing?: number;
  balanceMode?: "apply" | "none";
  unmatchedAccounts: string[];
  unmatchedTypes?: string[];
  skippedSystem?: string[];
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
