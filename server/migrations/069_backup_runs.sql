-- 備份執行紀錄：每次本機備份、NAS 上傳各一筆，系統設定的備份頁用來顯示每天有沒有備份。後端與備份服務啟動時也會自動建立
CREATE TABLE IF NOT EXISTS backup_runs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  kind ENUM('local', 'upload') NOT NULL,
  ok BOOLEAN NOT NULL,
  message VARCHAR(500) NULL,
  sizeBytes BIGINT NULL,
  createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_backup_runs_created (createdAt)
);
