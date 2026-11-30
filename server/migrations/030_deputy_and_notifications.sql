-- 代理簽核、逾期提醒、個人通知。後端啟動時也會自動套用
ALTER TABLE approval_settings ADD COLUMN IF NOT EXISTS deputyEmployeeId VARCHAR(50) NULL;
ALTER TABLE approval_settings ADD COLUMN IF NOT EXISTS deputyFrom DATE NULL;
ALTER TABLE approval_settings ADD COLUMN IF NOT EXISTS deputyTo DATE NULL;
ALTER TABLE approval_settings ADD COLUMN IF NOT EXISTS reminderDays INT NOT NULL DEFAULT 3;
ALTER TABLE approval_settings ADD COLUMN IF NOT EXISTS lastReminderDate DATE NULL;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS notify_individuals BOOLEAN NOT NULL DEFAULT FALSE;
