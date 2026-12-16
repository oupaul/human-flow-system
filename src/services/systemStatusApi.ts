import { apiFetch } from "@/lib/apiClient";
import { SystemStatus, SystemStatusSummary } from "@/types/systemStatus";

export const systemStatusApi = {
  get(force = false): Promise<SystemStatus> { return apiFetch(`/system-status${force ? "?force=1" : ""}`); },
  summary(): Promise<SystemStatusSummary> { return apiFetch("/system-status/summary"); },
};
