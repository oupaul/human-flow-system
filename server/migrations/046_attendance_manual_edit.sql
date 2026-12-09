-- 考勤紀錄可手動修改：標記已手動修改（重新匯入不覆蓋）、修改者與原因、修改前的原始值（供還原）
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS manualEdited BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS editedBy VARCHAR(100) NULL;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS editedAt TIMESTAMP NULL;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS editReason VARCHAR(255) NULL;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS originalSnapshot TEXT NULL;
