export const AUDIT_CATEGORIES = ["login", "account", "employee", "leave", "schedule", "attendance", "payroll", "settings", "other"] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export interface AuditLog {
  id: number;
  createdAt: string;
  actorUsername: string | null;
  actorRole: string | null;
  category: AuditCategory;
  action: string;
  summary: string;
  targetId: string | null;
  statusCode: number | null;
  success: boolean;
  ip: string | null;
  entityType: string | null;
  entityId: string | null;
  employeeId: string | null;
  changes: AuditChange[] | null;
}

export interface AuditChange {
  field: string;
  before?: string | null;
  after?: string | null;
  secret?: boolean;
}

export interface AuditFilter {
  from?: string;
  to?: string;
  actor?: string;
  category?: string;
  success?: string;
  q?: string;
  entityType?: string;
  entityId?: string;
  employeeId?: string;
}
