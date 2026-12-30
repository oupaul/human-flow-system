import { apiFetch } from "@/lib/apiClient";

export interface ScheduleSyncSettings { enabled: boolean; autoOnPublish: boolean; defaultClass: string; locName: string; groupName: string; shiftMap: Record<string, string>; offNames: Record<string, string>; offAliases: Record<string, string[]>; quotaCap: number }
export interface ScheduleSyncPlan {
  month: string; from: string; to: string; totalPeople: number; personsToPush: number; changedCells: number; unchangedPeople: number; notEligible: number; orphans: number;
  unmapped: { type: string; key: string }[];
  people: { employeeId: string; name: string; account: string; cells: number; changed: number }[];
  quota: { estimate: number; usedThisMonth: number; cap: number; overCap: boolean };
  eligible: { employeeId: string; name: string; account: string; group: string | null }[];
  groups: { filter: string; available: boolean; error: string | null; excluded: { employeeId: string; name: string; group: string }[] };
  summary: { derivedWorkDays: number; blankRestDays: number; unknownDays: number; draftDays: number; withoutCells: number };
}
export interface ScheduleCompare {
  month: string; quotaUsed: number; seeded: number; note: string; cloudLocations: { name: string; count: number }[];
  cloudClasses: { name: string; count: number; hours: string | null }[]; cloudHolidays: { name: string; count: number }[];
  people: { employeeId: string; name: string; account: string; days: number; same: number; differ: number; cloudOnly: number; diffs: { date: string; expected: string; cloud: string | null; derived: boolean }[] }[];
}
export interface ScheduleSyncResult extends ScheduleSyncPlan { pushed: number; failed: { employeeId: string; name: string; message: string }[]; unattempted: number }
export interface ScheduleSyncStatus { enabled: boolean; autoOnPublish: boolean; quotaCap: number; usedThisMonth: number; recent: { id: number; at: string; triggeredBy: string; month: string; okCount: number; failedCount: number; note: string | null }[] }

const body = (data: unknown) => ({ method: "POST", body: JSON.stringify(data) });

export const scheduleSyncApi = {
  settings: () => apiFetch<ScheduleSyncSettings>("/settings/sjdc-schedule"),
  saveSettings: (s: ScheduleSyncSettings) => apiFetch("/settings/sjdc-schedule", { method: "PUT", body: JSON.stringify(s) }),
  status: () => apiFetch<ScheduleSyncStatus>("/schedule/sjdc/status"),
  preview: (month: string, department?: string) => apiFetch<ScheduleSyncPlan>("/schedule/sjdc/preview", body({ month, department })),
  compare: (month: string, employeeIds: string[], seed = false) => apiFetch<ScheduleCompare>("/schedule/sjdc/compare", body({ month, employeeIds, seed })),
  push: (month: string, department?: string, force = false) => apiFetch<ScheduleSyncResult & { skipped?: string }>("/schedule/sjdc/push", body({ month, department, force })),
};
