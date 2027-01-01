import { apiFetch } from "@/lib/apiClient";

export type ApprovalKind = "leave" | "overtime" | "correction" | "outing";

export const approvalApi = {
  // 申請人取消自己還在等審的申請
  cancel(kind: ApprovalKind, id: number): Promise<{ message: string }> {
    return apiFetch(`/approvals/${kind}/${id}/cancel`, { method: "POST" });
  },
};
