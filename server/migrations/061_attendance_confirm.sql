-- 每月考勤確認：員工逐筆說明異常（遲到、早退、缺卡）並確認整月，人資核對；核對時可選「接受並免計」讓該日遲到早退不計入薪資與統計
CREATE TABLE IF NOT EXISTS attendance_explanations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  date DATE NOT NULL,
  category VARCHAR(30) NOT NULL,                        -- forgot、outing、traffic、system、other
  reason VARCHAR(255) NOT NULL,
  status ENUM('pending', 'accepted', 'returned') NOT NULL DEFAULT 'pending',
  decision ENUM('exempt', 'counted') NULL,              -- 核對結果：exempt＝免計遲到早退，counted＝說明收下但仍照規則計算
  reviewNote VARCHAR(255) NULL,
  submittedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewedBy VARCHAR(100) NULL,
  reviewedAt DATETIME NULL,
  UNIQUE KEY uq_emp_date (employeeId, date)
);

CREATE TABLE IF NOT EXISTS attendance_confirmations (
  employeeId VARCHAR(50) NOT NULL,
  month CHAR(7) NOT NULL,                               -- 日曆月 YYYY-MM
  status ENUM('confirmed', 'verified') NOT NULL,
  confirmedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verifiedBy VARCHAR(100) NULL,
  verifiedAt DATETIME NULL,
  PRIMARY KEY (employeeId, month)
);

CREATE TABLE IF NOT EXISTS attendance_confirm_settings (
  id INT PRIMARY KEY,
  deadlineDays INT NOT NULL DEFAULT 3,                  -- 月底後幾天內要確認完
  lastRemindedOn DATE NULL                              -- 排程提醒最後執行的日期，避免重啟後同一天重複寄
);
