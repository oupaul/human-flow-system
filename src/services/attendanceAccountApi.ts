import { apiFetch } from "@/lib/apiClient";

export type MappingStatus = "ok" | "same" | "changed" | "unmatched" | "ambiguous" | "conflict";
export interface MappingRow {
  key: string;
  account: string;
  status: MappingStatus;
  employeeId?: string;
  employeeName?: string;
  current?: string | null;
  heldBy?: string;
}

export const attendanceAccountApi = {
  // 來源二選一：貼上的文字，或外部系統匯出檔
  async preview(source: { text?: string; file?: File | null }): Promise<MappingRow[]> {
    const formData = new FormData();
    if (source.file) formData.append("file", source.file);
    else formData.append("text", source.text ?? "");
    const data = await apiFetch<{ rows: MappingRow[] }>("/attendance-accounts/preview", { method: "POST", body: formData });
    return data.rows;
  },
  async missing(): Promise<{ count: number; employees: { employeeId: string; name: string }[] }> {
    return apiFetch("/attendance-accounts/missing");
  },
  async setOne(employeeId: string, account: string): Promise<{ message: string }> {
    return apiFetch(`/employees/${encodeURIComponent(employeeId)}/attendance-account`, { method: "PUT", body: JSON.stringify({ account }) });
  },
  async apply(assignments: { employeeId: string; account: string }[]): Promise<{ message: string; count: number }> {
    return apiFetch("/attendance-accounts/apply", { method: "POST", body: JSON.stringify({ assignments }) });
  },
};
