import { apiFetch } from "@/lib/apiClient";
import { AdjustableRole, PermissionCatalog } from "@/types/permissions";

export const permissionsApi = {
  get(): Promise<PermissionCatalog> { return apiFetch("/permissions"); },
  setRevoked(item: string, role: AdjustableRole, revoked: boolean): Promise<unknown> { return apiFetch("/permissions/overrides", { method: "PUT", body: JSON.stringify({ item, role, revoked }) }); },
  resetAll(): Promise<unknown> { return apiFetch("/permissions/overrides", { method: "PUT", body: JSON.stringify({ reset: true }) }); },
};
