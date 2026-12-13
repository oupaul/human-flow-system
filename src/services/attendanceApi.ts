import { AttendanceImportResult, AttendanceRecord, AttendanceRecordInput, AttendanceSummaryRow } from "@/types/attendance";
import { apiFetch, apiFetchBlob } from "@/lib/apiClient";

export const attendanceApi = {
  async downloadImportTemplate(): Promise<Blob> {
    return apiFetchBlob("/attendance/import-template");
  },

  // 「考勤紀錄明細」格式（一次打卡一列）的範例檔
  async downloadDetailTemplate(): Promise<Blob> {
    return apiFetchBlob("/attendance/import-detail-template");
  },

  async importAttendance(file: File, year: number, dryRun = false): Promise<AttendanceImportResult> {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("year", String(year));
    if (dryRun) formData.append("dryRun", "1");
    return apiFetch<AttendanceImportResult>("/attendance/import", {
      method: "POST",
      body: formData,
    });
  },

  async createRecord(body: AttendanceRecordInput): Promise<{ id: number }> {
    return apiFetch("/attendance/records", { method: "POST", body: JSON.stringify(body) });
  },
  async updateRecord(id: number, body: AttendanceRecordInput): Promise<{ message: string }> {
    return apiFetch(`/attendance/records/${id}`, { method: "PUT", body: JSON.stringify(body) });
  },
  async restoreRecord(id: number): Promise<{ message: string }> {
    return apiFetch(`/attendance/records/${id}/restore`, { method: "POST" });
  },
  async deleteRecord(id: number): Promise<{ message: string }> {
    return apiFetch(`/attendance/records/${id}`, { method: "DELETE" });
  },

  async getSummary(year: number, month: number): Promise<AttendanceSummaryRow[]> {
    return apiFetch<AttendanceSummaryRow[]>(`/attendance/summary?year=${year}&month=${month}`);
  },

  async getRecords(year: number, month: number, employeeId?: string, range?: { from: string; to: string }): Promise<AttendanceRecord[]> {
    const query = employeeId ? `&employeeId=${encodeURIComponent(employeeId)}` : "";
    const dates = range ? `&from=${range.from}&to=${range.to}` : "";
    return apiFetch<AttendanceRecord[]>(`/attendance/records?year=${year}&month=${month}${query}${dates}`);
  },
};
