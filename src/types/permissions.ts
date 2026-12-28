export type PermissionRole = "admin" | "hr" | "manager" | "employee";
export type PermissionLevel = "all" | "dept" | "self" | "none";
export type AdjustableRole = "hr" | "manager";
export interface PermissionItem {
  key: string; levels: Record<PermissionRole, PermissionLevel>; notes: string[];
  adjustable: Record<AdjustableRole, boolean>; // 這格能不能調整（有對應路由，且預設是全部或同部門）
  revoked: Record<AdjustableRole, boolean>;    // 已被管理員收回
}
export interface PermissionGroup { key: string; items: PermissionItem[] }
export interface PermissionCatalog { roles: PermissionRole[]; adjustableRoles: AdjustableRole[]; groups: PermissionGroup[] }
