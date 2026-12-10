-- 員工更正打卡申請：員工在考勤確認時提出正確的上下班時間，人資核可後套用到考勤紀錄（走手動修改，保留原始值可還原），駁回要寫原因
CREATE TABLE IF NOT EXISTS attendance_corrections (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  date DATE NOT NULL,
  clockIn TIME NULL,                       -- 申請改成的上班時間，空＝不改
  clockOut TIME NULL,
  reason VARCHAR(255) NOT NULL,
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  reviewNote VARCHAR(255) NULL,
  reviewedBy VARCHAR(100) NULL,
  reviewedAt DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_emp_date (employeeId, date)
);
