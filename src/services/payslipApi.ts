import { apiFetch } from "@/lib/apiClient";
import { MyPayslipList, Payslip, PayslipStatus } from "@/types/payslip";

export const payslipApi = {
  // 員工
  list(): Promise<MyPayslipList> { return apiFetch("/my-payslips"); },
  unlock(password: string): Promise<{ message: string }> { return apiFetch("/my-payslips/unlock", { method: "POST", body: JSON.stringify({ password }) }); },
  open(month: string): Promise<Payslip> { return apiFetch(`/my-payslips/${month}/open`, { method: "POST" }); },
  // 人資、管理員
  publish(month: string, payDate: string): Promise<{ message: string; notified: number; recipients: number }> {
    return apiFetch(`/payroll/snapshots/${month}/publish`, { method: "POST", body: JSON.stringify({ payDate: payDate || null }) });
  },
  unpublish(month: string): Promise<{ message: string }> { return apiFetch(`/payroll/snapshots/${month}/unpublish`, { method: "POST" }); },
  status(month: string): Promise<PayslipStatus> { return apiFetch(`/payroll/snapshots/${month}/payslip-status`); },
};
