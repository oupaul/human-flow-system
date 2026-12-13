export type DoorField = "employeeNo" | "name" | "card" | "date" | "time" | "datetime" | "door" | "status";
export type DoorMapping = Partial<Record<DoorField, string>>;

export interface DoorRules {
  dedupeSeconds: number;
  singlePunchMinutes: number;
  splitHour: number;
  dayStartHour: number;
  statusInclude: string[] | null;
  doorsInclude: string[] | null;
  matchByName: boolean;
}

export interface DoorAlias { externalId: string; externalName: string; employeeId: string }

export interface DoorUnmatched { externalId: string; name: string; count: number; reason: "notFound" | "nameMismatch" | "ambiguousName"; suggestions: { employeeId: string; name: string }[] }
export interface DoorConflict { employeeId: string; name: string; source: string; reason: "needSwitch" | "hasImportData" | "system" | "none" }
export interface DoorDay { employeeId: string; name: string; date: string; shiftStart: string | null; shiftEnd: string | null; clockIn: string | null; clockOut: string | null; status: "normal" | "missing"; punches: number; note: string | null }

export interface DoorImportResult {
  dryRun: boolean;
  fileName: string | null;
  headers: string[];
  mapping: DoorMapping;
  rules: DoorRules;
  statuses: { value: string; count: number; included: boolean }[];
  doors: { value: string; count: number; included: boolean }[];
  rows: { total: number; valid: number; invalid: { row: number; reason: string }[]; invalidCount: number; blank: number; filteredStatus: number; filteredDoor: number; used: number; mergedDuplicates: number };
  employees: { matched: number; eligible: number; unmatched: DoorUnmatched[]; conflicts: DoorConflict[]; switchable: { employeeId: string; name: string }[]; viaName: number };
  days: { total: number; normal: number; missing: number; skippedEdited: number; skippedLocked: number; skippedOutside: number; dateFrom: string | null; dateTo: string | null };
  sample: DoorDay[];
  newPunches: number;
  logId?: number;
}

export interface DoorAliasRow { id: number; externalId: string; externalName: string; employeeId: string; employeeName: string | null }
