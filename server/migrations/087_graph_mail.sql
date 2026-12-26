-- 郵件寄送方式新增「Microsoft 365（Graph）」：用 Azure 應用程式（租用戶 ID、用戶端 ID、用戶端密碼）以應用程式身分寄信，
-- 寄件信箱是 Graph sendMail 的使用者（建議專用共用信箱）。mail_provider 預設 smtp，現有設定不變。
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS mail_provider VARCHAR(10) NOT NULL DEFAULT 'smtp';
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS graph_tenant_id VARCHAR(100) NULL;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS graph_client_id VARCHAR(100) NULL;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS graph_client_secret VARCHAR(255) NULL;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS graph_sender VARCHAR(255) NULL;
