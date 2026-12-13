-- 彈性工時（指定人員）：可以在「最早～最晚」之間任何時間上班，每天要上足規定的時數（扣掉午休）。
-- 規則是公司層級一份（單一列），員工另外指定是否適用。後端啟動時也會自動建立
CREATE TABLE IF NOT EXISTS flex_work_settings (
  id TINYINT PRIMARY KEY,
  earliest TIME NOT NULL DEFAULT '08:00:00',
  latest TIME NOT NULL DEFAULT '10:00:00',
  requiredMinutes INT NOT NULL DEFAULT 480,
  breakMinutes INT NOT NULL DEFAULT 90,
  updatedBy VARCHAR(100) NULL,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
INSERT IGNORE INTO flex_work_settings (id) VALUES (1);
ALTER TABLE employees ADD COLUMN IF NOT EXISTS flexTime BOOLEAN NOT NULL DEFAULT FALSE;
