-- 匯入批次：每次匯入一筆 import_logs，新的匯入（門禁考勤、通用請假／加班／已用結餘）會記錄「這批動了什麼」，
-- 讓人資可以整批還原。筋斗雲匯入的紀錄不受影響（revertable 預設 FALSE）。後端啟動時也會自動建立
ALTER TABLE import_logs ADD COLUMN IF NOT EXISTS revertable BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE import_logs ADD COLUMN IF NOT EXISTS revertedAt DATETIME NULL;
ALTER TABLE import_logs ADD COLUMN IF NOT EXISTS revertedBy VARCHAR(100) NULL;
ALTER TABLE leave_applications ADD COLUMN IF NOT EXISTS importId INT NULL;
ALTER TABLE overtime_applications ADD COLUMN IF NOT EXISTS importId INT NULL;
CREATE TABLE IF NOT EXISTS import_batch_items (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  batchId INT NOT NULL,
  itemType VARCHAR(30) NOT NULL,
  itemKey VARCHAR(120) NOT NULL,
  employeeId VARCHAR(50) NULL,
  beforeValue TEXT NULL,
  afterValue TEXT NULL,
  INDEX idx_import_items_batch (batchId)
);
