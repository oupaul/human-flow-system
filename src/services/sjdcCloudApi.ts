import { apiFetch } from "@/lib/apiClient";

export interface SjdcSettings { website: string | null; userid: string | null; hasApikey: boolean; hasPassword: boolean; configured: boolean }
export interface SjdcPerson { employeeId: string; name: string; department: string | null; account: string; source: "import" | "system" }
export interface SjdcPreview {
  token: string; expiresInMinutes: number; from: string; to: string; people: number; fetchedRows: number; days: number; willImport: number;
  noPunchDays: number; missingOneSide: number; skippedEdited: number; skippedLocked: number; skippedHasPunch: number;
  unmatchedAccounts: string[]; skippedSystemEmployees: number; quotaUsed: number;
}

const post = (path: string, body: unknown) => apiFetch<never>(path, { method: "POST", body: JSON.stringify(body) });

export const sjdcCloudApi = {
  settings: () => apiFetch<SjdcSettings>("/settings/sjdc-cloud"),
  save: (body: { website: string; userid: string; apikey: string; password: string }) => apiFetch("/settings/sjdc-cloud", { method: "PUT", body: JSON.stringify(body) }),
  test: () => apiFetch<{ ok: boolean; detail?: string }>("/settings/sjdc-cloud/test", { method: "POST" }),
  people: (from: string, to: string) => apiFetch<{ people: SjdcPerson[]; months: number; configured: boolean }>(`/attendance/sjdc/people?from=${from}&to=${to}`),
  preview: (body: { from: string; to: string; employeeIds: string[] }) => post("/attendance/sjdc/preview", body) as unknown as Promise<SjdcPreview>,
  confirm: (token: string) => post("/attendance/sjdc/confirm", { token }) as unknown as Promise<{ imported: number; skippedEdited: number; skippedLocked: number; skippedHasPunch: number }>,
};
