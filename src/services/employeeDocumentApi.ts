import { apiFetch, apiFetchBlob } from "@/lib/apiClient";
import { DocumentSummary, EmployeeDocument, EmployeeDocumentInput } from "@/types/employeeDocument";

export const employeeDocumentApi = {
  list(params: { employeeId?: string; type?: string } = {}): Promise<EmployeeDocument[]> {
    const q = new URLSearchParams();
    if (params.employeeId) q.set("employeeId", params.employeeId);
    if (params.type) q.set("type", params.type);
    return apiFetch<EmployeeDocument[]>(`/employee-documents${q.toString() ? `?${q}` : ""}`);
  },
  summary(): Promise<DocumentSummary> { return apiFetch<DocumentSummary>("/employee-documents/summary"); },
  create(data: EmployeeDocumentInput): Promise<EmployeeDocument> { return apiFetch("/employee-documents", { method: "POST", body: JSON.stringify(data) }); },
  update(id: number, data: EmployeeDocumentInput): Promise<EmployeeDocument> { return apiFetch(`/employee-documents/${id}`, { method: "PUT", body: JSON.stringify(data) }); },
  resolve(id: number, note: string): Promise<EmployeeDocument> { return apiFetch(`/employee-documents/${id}/resolve`, { method: "POST", body: JSON.stringify({ note }) }); },
  reopen(id: number): Promise<EmployeeDocument> { return apiFetch(`/employee-documents/${id}/reopen`, { method: "POST" }); },
  remove(id: number): Promise<{ message: string }> { return apiFetch(`/employee-documents/${id}`, { method: "DELETE" }); },
  upload(id: number, file: File): Promise<EmployeeDocument> {
    const form = new FormData();
    form.append("file", file);
    return apiFetch(`/employee-documents/${id}/attachment`, { method: "POST", body: form });
  },
  removeAttachment(id: number): Promise<{ message: string }> { return apiFetch(`/employee-documents/${id}/attachment`, { method: "DELETE" }); },
  download(id: number): Promise<Blob> { return apiFetchBlob(`/employee-documents/${id}/attachment`); },
};
