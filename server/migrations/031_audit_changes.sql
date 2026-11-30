-- 操作紀錄第二階段：修改前後明細與歷程查詢。後端啟動時也會自動套用
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS entityType VARCHAR(40) NULL;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS entityId VARCHAR(100) NULL;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS employeeId VARCHAR(50) NULL;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS changes MEDIUMTEXT NULL;
ALTER TABLE audit_logs ADD INDEX IF NOT EXISTS idx_audit_entity (entityType, entityId);
ALTER TABLE audit_logs ADD INDEX IF NOT EXISTS idx_audit_employee (employeeId);
