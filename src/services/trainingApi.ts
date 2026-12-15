import { apiFetch, apiFetchBlob } from "@/lib/apiClient";
import { ComplianceResult, ComplianceSummary, MyTrainings, TrainingCourse, TrainingCourseInput, TrainingRecord } from "@/types/training";

export interface SessionInput { courseId: number; completedDate: string; hours?: number | ""; result: string; provider: string; expiryDate: string; notes: string; employeeIds: string[] }
export interface RecordInput { completedDate: string; hours: number; result: string; score: string; certificateNo: string; provider: string; expiryDate: string; notes: string }

export const trainingApi = {
  courses(): Promise<TrainingCourse[]> { return apiFetch("/training-courses"); },
  createCourse(d: TrainingCourseInput): Promise<TrainingCourse> { return apiFetch("/training-courses", { method: "POST", body: JSON.stringify(d) }); },
  updateCourse(id: number, d: TrainingCourseInput): Promise<TrainingCourse> { return apiFetch(`/training-courses/${id}`, { method: "PUT", body: JSON.stringify(d) }); },
  removeCourse(id: number): Promise<{ message: string }> { return apiFetch(`/training-courses/${id}`, { method: "DELETE" }); },
  records(params: { employeeId?: string; courseId?: number } = {}): Promise<TrainingRecord[]> {
    const q = new URLSearchParams();
    if (params.employeeId) q.set("employeeId", params.employeeId);
    if (params.courseId) q.set("courseId", String(params.courseId));
    return apiFetch(`/training-records${q.toString() ? `?${q}` : ""}`);
  },
  addSession(d: SessionInput): Promise<{ created: number }> { return apiFetch("/training-records/batch", { method: "POST", body: JSON.stringify(d) }); },
  updateRecord(id: number, d: RecordInput): Promise<TrainingRecord> { return apiFetch(`/training-records/${id}`, { method: "PUT", body: JSON.stringify(d) }); },
  removeRecord(id: number): Promise<{ message: string }> { return apiFetch(`/training-records/${id}`, { method: "DELETE" }); },
  upload(id: number, file: File): Promise<TrainingRecord> { const f = new FormData(); f.append("file", file); return apiFetch(`/training-records/${id}/attachment`, { method: "POST", body: f }); },
  removeAttachment(id: number): Promise<{ message: string }> { return apiFetch(`/training-records/${id}/attachment`, { method: "DELETE" }); },
  download(id: number): Promise<Blob> { return apiFetchBlob(`/training-records/${id}/attachment`); },
  compliance(params: { courseId?: number; department?: string; employeeId?: string; all?: boolean } = {}): Promise<ComplianceResult> {
    const q = new URLSearchParams();
    if (params.courseId) q.set("courseId", String(params.courseId));
    if (params.department) q.set("department", params.department);
    if (params.employeeId) q.set("employeeId", params.employeeId);
    if (params.all) q.set("all", "1");
    return apiFetch(`/training-compliance${q.toString() ? `?${q}` : ""}`);
  },
  summary(): Promise<ComplianceSummary> { return apiFetch("/training-compliance/summary"); },
  mine(): Promise<MyTrainings> { return apiFetch("/my-trainings"); },
};
