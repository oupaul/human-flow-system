export type ImportKind = "leave" | "overtime" | "balance" | "training" | "bonus";
export type ImportMapping = Record<string, string>;

export interface GenericUnmatched { externalId: string; name: string; count: number; reason: "notFound" | "nameMismatch" | "ambiguousName"; suggestions: { employeeId: string; name: string }[] }
export interface GenericItem { row: number; employeeId: string; name: string; [key: string]: unknown }

export interface GenericImportResult {
  kind: ImportKind;
  dryRun: boolean;
  headers: string[];
  mapping: ImportMapping;
  balanceMode: "apply" | "none";
  rows: { total: number; valid: number; invalid: { row: number; reason: string }[]; invalidCount: number; blank: number };
  employees: { matched: number; unmatched: GenericUnmatched[] };
  unmatchedTypes: string[];
  coursesToCreate?: string[];
  skippedSystem: string[];
  skippedStatus: Record<string, number>;
  existing: number;
  failed: { row: number; name: string; reason: string }[];
  imported: number;
  items: GenericItem[];
  logId?: number;
}

export interface ImportBatch {
  id: number;
  kind: string;
  fileName: string | null;
  actor: string | null;
  total: number;
  imported: number;
  skipped: number;
  summary: Record<string, unknown> | null;
  revertable: boolean;
  revertedAt: string | null;
  revertedBy: string | null;
  created_at: string;
  items?: Record<string, number>;
}
export interface RevertResult { done: boolean; reverted: number; conflictCount: number; conflicts: { itemType: string; employeeId: string | null; key: string; reason: string }[] }
