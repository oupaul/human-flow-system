import { ImportLog, LeaveImportResult } from "@/types/leaveImport";
import { apiFetch, apiFetchBlob } from "@/lib/apiClient";

export const leaveImportApi = {
  async downloadImportTemplate(): Promise<Blob> {
    return apiFetchBlob("/leaves/import-template");
  },

  // dryRun：只預覽不寫入；balanceMode none：只建立已核准紀錄（供薪資與統計），不扣特休、補休餘額
  async importLeaves(file: File, options: { dryRun?: boolean; balanceMode?: "apply" | "none" } = {}): Promise<LeaveImportResult> {
    const formData = new FormData();
    formData.append("file", file);
    if (options.dryRun) formData.append("dryRun", "1");
    formData.append("balanceMode", options.balanceMode ?? "apply");
    return apiFetch<LeaveImportResult>("/leaves/import", {
      method: "POST",
      body: formData,
    });
  },

  async importOvertime(file: File, options: { dryRun?: boolean; balanceMode?: "apply" | "none" } = {}): Promise<LeaveImportResult> {
    const formData = new FormData();
    formData.append("file", file);
    if (options.dryRun) formData.append("dryRun", "1");
    formData.append("balanceMode", options.balanceMode ?? "apply");
    return apiFetch<LeaveImportResult>("/overtime/import", { method: "POST", body: formData });
  },

  async logs(): Promise<ImportLog[]> {
    return apiFetch<ImportLog[]>("/import-logs");
  },
};
