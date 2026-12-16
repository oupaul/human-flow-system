import { apiFetch } from "@/lib/apiClient";
import { BonusDetail, BonusSummary } from "@/types/bonus";

export interface RowInput { ratio: number | null; extraAmount: number; extraNote: string; excluded: boolean; excludeReason: string }
export const bonusApi = {
  list(): Promise<BonusSummary[]> { return apiFetch("/bonus-sheets"); },
  get(id: number): Promise<BonusDetail> { return apiFetch(`/bonus-sheets/${id}`); },
  create(d: { year: number; quarter: number; payoutMonth: string; poolAmount: number; redistribute: boolean; note: string; employeeIds: string[] }): Promise<BonusDetail> { return apiFetch("/bonus-sheets", { method: "POST", body: JSON.stringify(d) }); },
  update(id: number, d: Partial<{ payoutMonth: string; poolAmount: number; redistribute: boolean; note: string }>): Promise<BonusDetail> { return apiFetch(`/bonus-sheets/${id}`, { method: "PUT", body: JSON.stringify(d) }); },
  remove(id: number): Promise<{ message: string }> { return apiFetch(`/bonus-sheets/${id}`, { method: "DELETE" }); },
  addPeople(id: number, employeeIds: string[]): Promise<BonusDetail> { return apiFetch(`/bonus-sheets/${id}/rows`, { method: "POST", body: JSON.stringify({ employeeIds }) }); },
  updateRow(id: number, employeeId: string, d: RowInput): Promise<BonusDetail> { return apiFetch(`/bonus-sheets/${id}/rows/${encodeURIComponent(employeeId)}`, { method: "PUT", body: JSON.stringify(d) }); },
  removeRow(id: number, employeeId: string): Promise<BonusDetail> { return apiFetch(`/bonus-sheets/${id}/rows/${encodeURIComponent(employeeId)}`, { method: "DELETE" }); },
  approve(id: number, note = ""): Promise<BonusDetail> { return apiFetch(`/bonus-sheets/${id}/approve`, { method: "POST", body: JSON.stringify({ note }) }); },
  submit(id: number): Promise<BonusDetail> { return apiFetch(`/bonus-sheets/${id}/submit`, { method: "POST" }); },
  withdraw(id: number): Promise<BonusDetail> { return apiFetch(`/bonus-sheets/${id}/withdraw`, { method: "POST" }); },
  returnBack(id: number, note: string): Promise<BonusDetail> { return apiFetch(`/bonus-sheets/${id}/return`, { method: "POST", body: JSON.stringify({ note }) }); },
  reopen(id: number): Promise<BonusDetail> { return apiFetch(`/bonus-sheets/${id}/reopen`, { method: "POST" }); },
};
