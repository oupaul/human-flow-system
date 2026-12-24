export type PermissionRole = "admin" | "hr" | "manager" | "employee";
export type PermissionLevel = "all" | "dept" | "self" | "none";
export interface PermissionItem { key: string; levels: Record<PermissionRole, PermissionLevel>; notes: string[] }
export interface PermissionGroup { key: string; items: PermissionItem[] }
export interface PermissionCatalog { roles: PermissionRole[]; groups: PermissionGroup[] }
