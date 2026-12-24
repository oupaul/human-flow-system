import { apiFetch } from "@/lib/apiClient";
import { PermissionCatalog } from "@/types/permissions";

export const permissionsApi = {
  get(): Promise<PermissionCatalog> { return apiFetch("/permissions"); },
};
