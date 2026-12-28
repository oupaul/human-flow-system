export type OffType = "rest_day" | "regular_off" | "national_holiday";

export interface ShiftType {
  id: number;
  name: string;
  shortName: string;
  label: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  active: boolean;
  crossesMidnight: boolean;
}

export interface ScheduleCell {
  employeeId: string;
  date: string;
  kind: "shift" | "off";
  shiftTypeId: number | null;
  offType: OffType | null;
  published: boolean;
  shiftName: string | null;
  shiftLabel: string | null;
  startTime: string | null;
  endTime: string | null;
}

export interface ScheduleEmployee {
  employeeId: string;
  name: string;
  department: string;
  scheduleMode: "fixed" | "rotating" | null;
  attendanceSource: "import" | "system" | "none" | "door";
  workTimeMode: "standard" | "flex2w" | "flex4w" | "flex8w";
  workTimeCycleStart: string | null;
}

export type ScheduleIssueType =
  | "daily_hours" | "rest_interval" | "consecutive_days" | "no_regular_off" | "no_rest_day" | "weekly_hours"
  | "cycle_days_off" | "daily_normal_hours" | "cycle_hours";

export interface ScheduleIssue {
  employeeId: string;
  type: ScheduleIssueType;
  severity: "warning" | "info";
  startDate: string;
  endDate: string;
  params: { hours?: number; gapHours?: number; days?: number; limit?: number; count?: number; required?: number };
}

// 員工看的部門班表（唯讀）：只有同部門、已發布的格子，員工只帶姓名、編號、部門
export interface TeamSchedule {
  employees: { employeeId: string; name: string; department: string }[];
  rows: ScheduleCell[];
  shiftTypes: ShiftType[];
}

export interface MonthSchedule {
  employees: ScheduleEmployee[];
  rows: ScheduleCell[];
  shiftTypes: ShiftType[];
  warnings: ScheduleIssue[];
}

// 依需求人數自動排班：每個班別週一到週日各需幾人
export interface CoverageDemand { shiftTypeId: number; counts: number[] }
export interface CoverageParams {
  employeeIds: string[];
  from: string;
  to: string;
  demand: CoverageDemand[];
  holidayMode: "ignore" | "off";
  skipExisting: boolean;
}
export interface CoverageReport {
  shortageTotal: number;
  shortages: { date: string; shiftTypeId: number; required: number; missing: number }[];
  summary: { employeeId: string; workDays: number; weekendDays: number; shifts: Record<string, number> }[];
}

// 值班輪替：週六、週日、國定假日每天 1 人值班，輪流並自動補假
export interface DutyParams {
  employeeIds: string[];
  from: string;
  to: string;
  dutyShiftTypeId: number;
  workShiftTypeId?: number | null;
  startEmployeeId?: string | null;
  minWorkRatio: number;
  dutyCounts: { sat: number; sun: number; holiday: number };
  skipExisting: boolean;
}
export interface DutyReport {
  minWork: number;
  dutyTotal: number;
  duties: { date: string; type: "sat" | "sun" | "holiday"; employeeId: string }[];
  dutyShortages: { date: string; type: string }[];
  dutyShortageTotal: number;
  skipped: { date: string; employeeId: string; reason: "leave" | "existing" }[];
  missingComp: { employeeId: string; date: string; offType: OffType }[];
  missingCompTotal: number;
  lowHeadcount: { date: string; working: number; required: number }[];
  lowHeadcountTotal: number;
  compOutsideRange: number;
  startedFrom: "auto" | "manual" | null;
  firstEmployeeId: string;
  nextEmployeeId: string;
  summary: { employeeId: string; duties: number; missingComp: number }[];
}

export interface PreviewResult {
  coverage?: CoverageReport;
  duty?: DutyReport;
  stats: { added: number; changed: number; unchanged: number };
  newCount: number;
  resolvedCount: number;
  newIssues: ScheduleIssue[];
  resolvedIssues: ScheduleIssue[];
  remainingIssues: ScheduleIssue[];
}

// 輪替樣式的一格：班別、排休，或「不動」（保留原本的班表）
export type PatternStep =
  | { kind: "shift"; shiftTypeId: number }
  | { kind: "off"; offType: OffType }
  | { kind: "skip" };

export interface PatternParams {
  employeeIds: string[];
  from: string;
  to: string;
  anchor: string;
  pattern: PatternStep[];
  groupSize: number;
  offsetStep: number;
  skipExisting: boolean;
  holidayMode?: "ignore" | "off" | "skip";
}

export interface ExcelPreview {
  cells: CellInput[];
  sheetName: string;
  matchedBy: "employeeId" | "name";
  errors: { row: number; message: string }[];
  errorTotal: number;
  skippedOtherDepartment?: number;
  skippedPast?: number;
  employees: number;
  from: string;
  to: string;
  preview: PreviewResult | null;
}

export type PreviewScenario =
  | { key: string; cells: CellInput[] }
  | { key: string; pattern: PatternParams }
  | { key: string; coverage: CoverageParams }
  | { key: string; duty: DutyParams }
  | { key: string; fill: { employeeIds: string[]; from: string; to: string; weekdays: number[]; kind?: "shift" | "off"; shiftTypeId?: number; offType?: OffType; clear?: boolean } };

export type CellInput =
  | { employeeId: string; date: string; clear: true }
  | { employeeId: string; date: string; kind: "shift"; shiftTypeId: number }
  | { employeeId: string; date: string; kind: "off"; offType: OffType };
