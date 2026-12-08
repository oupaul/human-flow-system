-- 外部系統（外勤筋斗雲）與本系統並存：員工改用系統的「啟用日」、請假加班的來源標記、匯入紀錄
ALTER TABLE employees ADD COLUMN IF NOT EXISTS attendanceSourceSince DATE NULL;
ALTER TABLE leave_applications ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'system';
ALTER TABLE overtime_applications ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'system';

CREATE TABLE IF NOT EXISTS import_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  kind VARCHAR(20) NOT NULL,
  fileName VARCHAR(255) NULL,
  actor VARCHAR(100) NULL,
  total INT NOT NULL DEFAULT 0,
  imported INT NOT NULL DEFAULT 0,
  skipped INT NOT NULL DEFAULT 0,
  summary TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_import_created (created_at)
);
