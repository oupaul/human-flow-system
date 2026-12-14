import { apiFetch } from "@/lib/apiClient";
import { ChecklistKind, ChecklistRun, ChecklistSummary, ChecklistTask, ChecklistTemplate, TaskStatus, TemplateInput } from "@/types/checklist";

export const checklistApi = {
  runs(params: { kind?: string; state?: string; employeeId?: string } = {}): Promise<ChecklistRun[]> {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v && v !== "all") q.set(k, v);
    return apiFetch<ChecklistRun[]>(`/checklists${q.toString() ? `?${q}` : ""}`);
  },
  summary(): Promise<ChecklistSummary> { return apiFetch<ChecklistSummary>("/checklists/summary"); },
  generate(employeeId: string, kind: ChecklistKind, anchorDate?: string): Promise<{ batchId: string; created: number }> {
    return apiFetch("/checklists/generate", { method: "POST", body: JSON.stringify({ employeeId, kind, anchorDate: anchorDate || undefined }) });
  },
  addTask(batchId: string, data: { title: string; description?: string; assigneeType: string; assigneeEmployeeId?: string | null; dueDate: string }): Promise<ChecklistTask> {
    return apiFetch(`/checklists/${batchId}/tasks`, { method: "POST", body: JSON.stringify(data) });
  },
  setStatus(id: number, status: TaskStatus, note?: string): Promise<ChecklistTask> {
    return apiFetch(`/checklist-tasks/${id}/status`, { method: "PUT", body: JSON.stringify({ status, note }) });
  },
  removeTask(id: number): Promise<{ message: string }> { return apiFetch(`/checklist-tasks/${id}`, { method: "DELETE" }); },
  myTasks(): Promise<ChecklistTask[]> { return apiFetch<ChecklistTask[]>("/my-tasks"); },
  templates(): Promise<ChecklistTemplate[]> { return apiFetch<ChecklistTemplate[]>("/checklist-templates"); },
  createTemplate(data: TemplateInput): Promise<ChecklistTemplate> { return apiFetch("/checklist-templates", { method: "POST", body: JSON.stringify(data) }); },
  updateTemplate(id: number, data: TemplateInput): Promise<ChecklistTemplate> { return apiFetch(`/checklist-templates/${id}`, { method: "PUT", body: JSON.stringify(data) }); },
  removeTemplate(id: number): Promise<{ message: string }> { return apiFetch(`/checklist-templates/${id}`, { method: "DELETE" }); },
  loadDefaults(): Promise<ChecklistTemplate[]> { return apiFetch("/checklist-templates/defaults", { method: "POST" }); },
};
