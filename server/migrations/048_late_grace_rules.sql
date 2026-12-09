-- 遲到、早退寬限：依「考勤地點名稱」含有特定字設定例外；打卡地點存進考勤紀錄
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS clockInLocation VARCHAR(255) NULL;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS clockOutLocation VARCHAR(255) NULL;

CREATE TABLE IF NOT EXISTS late_grace_rules (
  id INT AUTO_INCREMENT PRIMARY KEY,
  keyword VARCHAR(100) NOT NULL,           -- 考勤地點名稱包含這串字就符合
  graceMinutes INT NOT NULL DEFAULT 0,     -- 指定的寬限分鐘
  exempt BOOLEAN NOT NULL DEFAULT FALSE,   -- 不算遲到、早退（優先於寬限分鐘）
  priority INT NOT NULL DEFAULT 100,       -- 數字小的先比對，符合就採用
  active BOOLEAN NOT NULL DEFAULT TRUE,
  note VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
