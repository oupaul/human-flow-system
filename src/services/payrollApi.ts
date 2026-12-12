import { apiFetch, apiFetchBlob } from "@/lib/apiClient";
import { OfficialPending, PayrollChecklistResult, ReviewSettings, MonthInputs, AllowanceRuleFormData, BracketSet, OfficialBracketPreview, OfficialBracketType, OfficialRateGroup, OfficialRatesPreview, PayrollEmployeeList, InsuranceRate, PayrollRules, PayrollSettings, PayrollSnapshotDetail, PayrollSnapshotSummary } from "@/types/payroll";

export const payrollApi = {
  getRates(): Promise<{ rates: InsuranceRate[]; brackets: BracketSet[] }> {
    return apiFetch("/payroll/rates");
  },
  importRates(csv: string): Promise<{ message: string; imported: number }> {
    return apiFetch("/payroll/rates/import", { method: "POST", body: JSON.stringify({ csv }) });
  },
  importBrackets(csv: string): Promise<{ message: string; imported: number; sets: number }> {
    return apiFetch("/payroll/brackets/import", { method: "POST", body: JSON.stringify({ csv }) });
  },
  previewOfficialBrackets(): Promise<{ results: OfficialBracketPreview[] }> {
    return apiFetch("/payroll/brackets/official-preview", { method: "POST" });
  },
  importOfficialBrackets(selections: { type: OfficialBracketType; hash: string }[]): Promise<{ message: string; imported: number; sets: number }> {
    return apiFetch("/payroll/brackets/official-import", { method: "POST", body: JSON.stringify({ selections }) });
  },
  previewOfficialRates(): Promise<OfficialRatesPreview> {
    return apiFetch("/payroll/rates/official-preview", { method: "POST" });
  },
  importOfficialRates(
    selections: { group: OfficialRateGroup; hash: string; keys: string[] }[],
    manual?: { effectiveDate: string; values: Record<string, string> }
  ): Promise<{ message: string; imported: number }> {
    return apiFetch("/payroll/rates/official-import", { method: "POST", body: JSON.stringify({ selections, manual }) });
  },
  getRules(): Promise<PayrollRules> {
    return apiFetch("/payroll/rules");
  },
  createAllowanceRule(data: AllowanceRuleFormData): Promise<{ id: number; message: string }> {
    return apiFetch("/payroll/allowance-rules", { method: "POST", body: JSON.stringify(data) });
  },
  updateAllowanceRule(id: number, data: AllowanceRuleFormData): Promise<{ message: string }> {
    return apiFetch(`/payroll/allowance-rules/${id}`, { method: "PUT", body: JSON.stringify(data) });
  },
  deleteAllowanceRule(id: number): Promise<{ message: string }> {
    return apiFetch(`/payroll/allowance-rules/${id}`, { method: "DELETE" });
  },
  saveSettings(data: PayrollSettings): Promise<{ message: string }> {
    return apiFetch("/payroll/settings", { method: "PUT", body: JSON.stringify(data) });
  },
  importOvertimeRules(csv: string): Promise<{ message: string; imported: number }> {
    return apiFetch("/payroll/overtime-rules/import", { method: "POST", body: JSON.stringify({ csv }) });
  },
  loadOvertimeTemplate(): Promise<{ message: string; imported: number }> {
    return apiFetch("/payroll/overtime-rules/template", { method: "POST" });
  },
  saveLeaveDeductions(items: { leaveTypeId: number; deductRatio: number }[]): Promise<{ message: string }> {
    return apiFetch("/payroll/leave-deductions", { method: "PUT", body: JSON.stringify({ items }) });
  },
  prefillLeaveDeductions(): Promise<{ message: string; added: number }> {
    return apiFetch("/payroll/leave-deductions/prefill", { method: "POST" });
  },
  listSnapshots(): Promise<PayrollSnapshotSummary[]> {
    return apiFetch("/payroll/snapshots");
  },
  getSnapshot(month: string): Promise<PayrollSnapshotDetail> {
    return apiFetch(`/payroll/snapshots/${month}`);
  },
  employees(month: string): Promise<PayrollEmployeeList> {
    return apiFetch(`/payroll/employees?month=${encodeURIComponent(month)}`);
  },
  generate(month: string, employeeIds?: string[]): Promise<{ message: string; month: string; headcount: number; eligibleCount: number; warnings: number }> {
    return apiFetch("/payroll/snapshots", { method: "POST", body: JSON.stringify({ month, employeeIds }) });
  },
  monthInputs(month: string): Promise<MonthInputs> {
    return apiFetch(`/payroll/adjustments?month=${encodeURIComponent(month)}`);
  },
  createAdjustment(data: { month: string; employeeId: string; kind: "add" | "deduct"; name: string; amount: number; note: string | null }): Promise<{ id: number }> {
    return apiFetch("/payroll/adjustments", { method: "POST", body: JSON.stringify(data) });
  },
  deleteAdjustment(id: number): Promise<{ message: string }> {
    return apiFetch(`/payroll/adjustments/${id}`, { method: "DELETE" });
  },
  addAdjustmentColumn(month: string, kind: "add" | "deduct", name: string): Promise<{ message: string }> {
    return apiFetch("/payroll/adjustment-columns", { method: "POST", body: JSON.stringify({ month, kind, name }) });
  },
  removeAdjustmentColumn(month: string, kind: "add" | "deduct", name: string): Promise<{ message: string }> {
    return apiFetch("/payroll/adjustment-columns", { method: "DELETE", body: JSON.stringify({ month, kind, name }) });
  },
  copyAdjustmentColumns(month: string): Promise<{ message: string; previous: string; copied: number }> {
    return apiFetch("/payroll/adjustment-columns/copy", { method: "POST", body: JSON.stringify({ month }) });
  },
  setAdjustmentCells(month: string, cells: { employeeId: string; kind: "add" | "deduct"; name: string; amount: number | null }[]): Promise<{ message: string }> {
    return apiFetch("/payroll/adjustment-cells", { method: "PUT", body: JSON.stringify({ month, cells }) });
  },
  setWorkHours(month: string, employeeId: string, hours: number | null): Promise<{ message: string }> {
    return apiFetch("/payroll/work-hours", { method: "PUT", body: JSON.stringify({ month, employeeId, hours }) });
  },
  setLateOverride(month: string, employeeId: string, hours: number | null): Promise<{ message: string }> {
    return apiFetch("/payroll/late-overrides", { method: "PUT", body: JSON.stringify({ month, employeeId, hours }) });
  },
  checklist(month: string): Promise<PayrollChecklistResult> {
    return apiFetch(`/payroll/checklist?month=${month}`);
  },
  officialPending(): Promise<OfficialPending> {
    return apiFetch("/payroll/official-pending");
  },
  reviewSettings(): Promise<ReviewSettings> {
    return apiFetch("/payroll/review-settings");
  },
  saveReviewSettings(data: { reviewerEmployeeIds: string[]; signLabels: string[]; companyName: string }): Promise<{ message: string }> {
    return apiFetch("/payroll/review-settings", { method: "PUT", body: JSON.stringify(data) });
  },
  submit(month: string): Promise<{ message: string; notified: number }> {
    return apiFetch(`/payroll/snapshots/${month}/submit`, { method: "POST" });
  },
  withdraw(month: string): Promise<{ message: string }> {
    return apiFetch(`/payroll/snapshots/${month}/withdraw`, { method: "POST" });
  },
  approve(month: string, note: string): Promise<{ message: string }> {
    return apiFetch(`/payroll/snapshots/${month}/approve`, { method: "POST", body: JSON.stringify({ note }) });
  },
  returnBack(month: string, note: string): Promise<{ message: string }> {
    return apiFetch(`/payroll/snapshots/${month}/return`, { method: "POST", body: JSON.stringify({ note }) });
  },
  lock(month: string): Promise<{ message: string }> {
    return apiFetch(`/payroll/snapshots/${month}/lock`, { method: "POST" });
  },
  unlock(month: string): Promise<{ message: string }> {
    return apiFetch(`/payroll/snapshots/${month}/unlock`, { method: "POST" });
  },
  remove(month: string): Promise<{ message: string }> {
    return apiFetch(`/payroll/snapshots/${month}`, { method: "DELETE" });
  },
  exportXlsx(month: string): Promise<Blob> {
    return apiFetchBlob(`/payroll/snapshots/${month}/export`);
  },
};
