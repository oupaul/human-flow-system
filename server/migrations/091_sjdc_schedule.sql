-- 班表同步到外勤筋斗雲：人資系統為主，發布時單向推送（import_AtdSchedule）。預設關閉。
-- shiftMap：{ "<班別編號>": "筋斗雲班別名稱" }，沒有指定的班別用 defaultClass；offNames：休息日／例假日／國定假日在筋斗雲的假日類型名稱。
CREATE TABLE IF NOT EXISTS sjdc_schedule_settings (
  id INT PRIMARY KEY DEFAULT 1,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  autoOnPublish BOOLEAN NOT NULL DEFAULT FALSE,
  defaultClass VARCHAR(50) NOT NULL DEFAULT '正常班',
  shiftMap TEXT NULL,
  offNames TEXT NULL,
  quotaCap INT NOT NULL DEFAULT 3000,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
-- 每一格最後推送成功的內容（用來只推有變動的人，節省「考勤匯入」額度）
CREATE TABLE IF NOT EXISTS sjdc_schedule_sync (
  employeeId VARCHAR(50) NOT NULL,
  date DATE NOT NULL,
  payload VARCHAR(120) NOT NULL,
  pushedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (employeeId, date)
);
-- 推送紀錄（本系統自己記的額度使用：成功推送的「人月」數）
CREATE TABLE IF NOT EXISTS sjdc_schedule_pushes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  actor VARCHAR(100) NULL,
  triggeredBy VARCHAR(10) NOT NULL DEFAULT 'manual',
  month VARCHAR(7) NOT NULL,
  personMonths INT NOT NULL DEFAULT 0,
  okCount INT NOT NULL DEFAULT 0,
  failedCount INT NOT NULL DEFAULT 0,
  note VARCHAR(255) NULL,
  detail TEXT NULL
);
