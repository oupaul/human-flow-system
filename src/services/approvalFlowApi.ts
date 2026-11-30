import { apiFetch } from "@/lib/apiClient";
import { ApprovalFlow, FlowPerson, FlowPreview, PendingApproval, RequestKind } from "@/types/approvalFlow";

export type FlowInput = Omit<ApprovalFlow, "id">;

export const approvalFlowApi = {
  list(): Promise<{ flows: ApprovalFlow[]; people: FlowPerson[] }> {
    return apiFetch("/approval-flows");
  },
  save(flow: FlowInput, id?: number): Promise<{ message: string }> {
    return apiFetch(id ? `/approval-flows/${id}` : "/approval-flows", { method: id ? "PUT" : "POST", body: JSON.stringify(flow) });
  },
  remove(id: number): Promise<{ message: string }> {
    return apiFetch(`/approval-flows/${id}`, { method: "DELETE" });
  },
  preview(input: { employeeId: string; requestType: RequestKind; leaveTypeId: number | null; amount: string }): Promise<FlowPreview> {
    return apiFetch("/approval-flows/preview", { method: "POST", body: JSON.stringify(input) });
  },
  pending(): Promise<PendingApproval[]> {
    return apiFetch("/approvals/pending");
  },
  decide(kind: RequestKind, id: number, action: "approve" | "reject", note: string, days?: number): Promise<{ done: boolean; message: string }> {
    return apiFetch(`/approvals/${kind}/${id}`, { method: "POST", body: JSON.stringify({ action, note, days }) });
  },
};
