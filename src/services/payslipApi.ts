import { apiFetch } from "@/lib/apiClient";
import { MailPreview, MailSettings, MyPayslipList, Payslip, PayslipStatus, PdfPasswordStatus } from "@/types/payslip";

export const payslipApi = {
  // 員工
  list(): Promise<MyPayslipList> { return apiFetch("/my-payslips"); },
  unlock(password: string): Promise<{ message: string }> { return apiFetch("/my-payslips/unlock", { method: "POST", body: JSON.stringify({ password }) }); },
  open(month: string): Promise<Payslip> { return apiFetch(`/my-payslips/${month}/open`, { method: "POST" }); },
  // 人資、管理員
  publish(month: string, payDate: string, employeeIds?: string[]): Promise<{ message: string; notified: number; recipients: number; partial: boolean; visible: number }> {
    return apiFetch(`/payroll/snapshots/${month}/publish`, { method: "POST", body: JSON.stringify({ payDate: payDate || null, employeeIds }) });
  },
  unpublish(month: string): Promise<{ message: string }> { return apiFetch(`/payroll/snapshots/${month}/unpublish`, { method: "POST" }); },
  status(month: string): Promise<PayslipStatus> { return apiFetch(`/payroll/snapshots/${month}/payslip-status`); },
  // 員工：自己的 PDF 開啟密碼
  pdfPasswordStatus(): Promise<PdfPasswordStatus> { return apiFetch("/my-payslips/pdf-password"); },
  setPdfPassword(password: string): Promise<PdfPasswordStatus> { return apiFetch("/my-payslips/pdf-password", { method: "PUT", body: JSON.stringify({ password }) }); },
  clearPdfPassword(): Promise<{ message: string }> { return apiFetch("/my-payslips/pdf-password", { method: "DELETE" }); },
  // 人資：以 email 寄送加密 PDF
  mailSettings(): Promise<MailSettings> { return apiFetch("/payslip-mail/settings"); },
  saveMailSettings(body: { enabled: boolean; allowedDomains: string }): Promise<MailSettings> { return apiFetch("/payslip-mail/settings", { method: "PUT", body: JSON.stringify(body) }); },
  mailPreview(month: string): Promise<MailPreview> { return apiFetch(`/payslip-mail/${month}`); },
  mailSend(month: string, body: { employeeIds?: string[]; resend?: boolean } = {}): Promise<{ queued: number; skipped: number }> { return apiFetch(`/payslip-mail/${month}/send`, { method: "POST", body: JSON.stringify(body) }); },
  mailTest(): Promise<{ sentTo: string; password: string }> { return apiFetch("/payslip-mail/test", { method: "POST" }); },
};
