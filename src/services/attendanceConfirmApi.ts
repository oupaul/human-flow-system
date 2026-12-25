import { apiFetch } from "@/lib/apiClient";
import { ConfirmBasis, ConfirmContext, ConfirmList, ConfirmMonthDetail, ExplanationCategory, ExplanationOption } from "@/types/attendanceConfirm";

// 自訂查看區間（選填）：起迄日一起帶才有效
const rangeQuery = (from?: string, to?: string) => (from && to ? `from=${from}&to=${to}` : "");

export const attendanceConfirmApi = {
  // 員工：自己的資料
  // date：選填，順便回傳這一天屬於哪個期間（dateKey），從人事成本的日期連結跳過來時用
  context(date?: string): Promise<ConfirmContext> { return apiFetch(`/attendance-confirm/context${date ? `?date=${date}` : ""}`); },
  mine(month: string, from?: string, to?: string): Promise<ConfirmMonthDetail> { return apiFetch(`/my-attendance/${month}${rangeQuery(from, to) ? `?${rangeQuery(from, to)}` : ""}`); },
  saveExplanation(data: { date: string; category: ExplanationCategory; reason: string }): Promise<{ message: string }> {
    return apiFetch("/my-attendance/explanations", { method: "PUT", body: JSON.stringify(data) });
  },
  saveExplanationsBatch(data: { dates: string[]; category: ExplanationCategory; reason: string }): Promise<{ saved: number; skipped: { date: string; reason: string }[] }> {
    return apiFetch("/my-attendance/explanations-batch", { method: "PUT", body: JSON.stringify(data) });
  },
  reviewBatch(employeeId: string, data: { dates: string[]; decision: "exempt" | "counted" | "returned"; note: string }): Promise<{ reviewed: number; skipped: { date: string; reason: string }[] }> {
    return apiFetch(`/attendance-confirmations/${employeeId}/review-batch`, { method: "POST", body: JSON.stringify(data) });
  },
  verifyBatch(month: string, employeeIds: string[], force = false): Promise<{ verified: number; skipped: { employeeId: string; reason: string }[] }> {
    return apiFetch("/attendance-confirmations/verify-batch", { method: "POST", body: JSON.stringify({ month, employeeIds, force }) });
  },
  forceVerify(employeeId: string, month: string, note: string): Promise<{ message: string }> {
    return apiFetch(`/attendance-confirmations/${employeeId}/${month}/force-verify`, { method: "POST", body: JSON.stringify({ note }) });
  },
  requestCorrection(data: { date: string; clockIn: string; clockOut: string; reason: string }): Promise<{ id: number; message: string }> {
    return apiFetch("/my-attendance/corrections", { method: "POST", body: JSON.stringify(data) });
  },
  cancelCorrection(id: number): Promise<{ message: string }> { return apiFetch(`/my-attendance/corrections/${id}`, { method: "DELETE" }); },
  approveCorrection(id: number, note: string): Promise<{ message: string }> { return apiFetch(`/attendance-confirmations/corrections/${id}/approve`, { method: "POST", body: JSON.stringify({ note }) }); },
  rejectCorrection(id: number, note: string): Promise<{ message: string }> { return apiFetch(`/attendance-confirmations/corrections/${id}/reject`, { method: "POST", body: JSON.stringify({ note }) }); },
  confirm(month: string): Promise<{ message: string }> { return apiFetch(`/my-attendance/${month}/confirm`, { method: "POST" }); },
  unconfirm(month: string): Promise<{ message: string }> { return apiFetch(`/my-attendance/${month}/confirm`, { method: "DELETE" }); },
  // 人資／管理員
  list(month: string, from?: string, to?: string): Promise<ConfirmList> { return apiFetch(`/attendance-confirmations?month=${month}${rangeQuery(from, to) ? `&${rangeQuery(from, to)}` : ""}`); },
  employee(employeeId: string, month: string, from?: string, to?: string): Promise<ConfirmMonthDetail> { return apiFetch(`/attendance-confirmations/${employeeId}?month=${month}${rangeQuery(from, to) ? `&${rangeQuery(from, to)}` : ""}`); },
  review(employeeId: string, date: string, decision: "exempt" | "counted" | "returned", note: string): Promise<{ message: string }> {
    return apiFetch(`/attendance-confirmations/${employeeId}/explanations/${date}`, { method: "PUT", body: JSON.stringify({ decision, note }) });
  },
  verify(employeeId: string, month: string): Promise<{ message: string }> { return apiFetch(`/attendance-confirmations/${employeeId}/${month}/verify`, { method: "POST" }); },
  reopen(employeeId: string, month: string, note: string): Promise<{ message: string }> {
    return apiFetch(`/attendance-confirmations/${employeeId}/${month}/reopen`, { method: "POST", body: JSON.stringify({ note }) });
  },
  remind(month: string): Promise<{ message: string; pending: number; sent: number }> {
    return apiFetch("/attendance-confirmations/remind", { method: "POST", body: JSON.stringify({ month }) });
  },
  settings(): Promise<{ deadlineDays: number; basis: ConfirmBasis; payPeriodFrom: string | null; correctionEnabled: boolean; correctionDisabledNote: string }> { return apiFetch("/attendance-confirm-settings"); },
  saveSettings(deadlineDays: number, basis?: ConfirmBasis, payPeriodFrom?: string | null): Promise<{ message: string }> { return apiFetch("/attendance-confirm-settings", { method: "PUT", body: JSON.stringify({ deadlineDays, ...(basis ? { basis, payPeriodFrom } : {}) }) }); },
  saveCorrectionSettings(deadlineDays: number, correctionEnabled: boolean, correctionDisabledNote: string): Promise<{ message: string }> { return apiFetch("/attendance-confirm-settings", { method: "PUT", body: JSON.stringify({ deadlineDays, correctionEnabled, correctionDisabledNote }) }); },
  // 異常說明選項（任何登入者都能讀；人資、管理員才能改）
  options(): Promise<ExplanationOption[]> { return apiFetch("/attendance-explanation-options"); },
  createOption(data: Partial<ExplanationOption>): Promise<{ id: number; options: ExplanationOption[] }> { return apiFetch("/attendance-explanation-options", { method: "POST", body: JSON.stringify(data) }); },
  updateOption(id: number, data: Partial<ExplanationOption>): Promise<ExplanationOption[]> { return apiFetch(`/attendance-explanation-options/${id}`, { method: "PUT", body: JSON.stringify(data) }); },
  reorderOptions(ids: number[]): Promise<ExplanationOption[]> { return apiFetch("/attendance-explanation-options/order", { method: "PUT", body: JSON.stringify({ ids }) }); },
};
