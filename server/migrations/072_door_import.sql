-- 門禁（或其他刷卡設備）考勤匯入：原始刷卡紀錄、員工對應（別名）、匯入設定。後端啟動時也會自動建立。
-- 新增一種考勤來源「門禁匯入」（door）：每位員工只走一種來源，避免兩種匯入互相覆蓋。
ALTER TABLE employees MODIFY COLUMN attendanceSource ENUM('import', 'system', 'none', 'door') NOT NULL DEFAULT 'import';
ALTER TABLE attendance_records MODIFY COLUMN source ENUM('import', 'system', 'door') NOT NULL DEFAULT 'import';

CREATE TABLE IF NOT EXISTS door_punches (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  punchedAt DATETIME NOT NULL,
  door VARCHAR(100) NULL,
  importId INT NULL,
  UNIQUE KEY uniq_door_punch (employeeId, punchedAt),
  INDEX idx_door_import (importId)
);

CREATE TABLE IF NOT EXISTS door_aliases (
  id INT AUTO_INCREMENT PRIMARY KEY,
  externalId VARCHAR(100) NOT NULL,
  externalName VARCHAR(100) NOT NULL DEFAULT '',
  employeeId VARCHAR(50) NOT NULL,
  createdBy VARCHAR(100) NULL,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_door_alias (externalId, externalName)
);

CREATE TABLE IF NOT EXISTS door_import_settings (
  id TINYINT PRIMARY KEY,
  mapping TEXT NULL,
  rules TEXT NULL,
  updatedBy VARCHAR(100) NULL,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
INSERT IGNORE INTO door_import_settings (id) VALUES (1);
