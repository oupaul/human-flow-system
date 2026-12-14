-- 合約與證照到期提醒：每份文件（定期契約、試用期、工作證、專業證照、其他）一列，有到期日與提前提醒天數，可附檔。
-- 只有人資與管理員能看與改（附件可能含身分證件類資料）。remindedAt／expiredNotifiedAt 是每日排程的防重複標記。
CREATE TABLE IF NOT EXISTS employee_documents (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  docType VARCHAR(20) NOT NULL,                 -- contract / probation / work_permit / license / other
  title VARCHAR(100) NOT NULL,
  startDate DATE NULL,
  endDate DATE NOT NULL,                        -- 到期日
  remindDaysBefore INT NOT NULL DEFAULT 30,
  notifyEmployee BOOLEAN NOT NULL DEFAULT FALSE, -- 同時寄給員工本人（需開啟個人通知）
  attachment VARCHAR(255) NULL,
  attachmentName VARCHAR(255) NULL,
  notes VARCHAR(500) NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'active', -- active / done（已處理：續約、換證、不再需要）
  resolvedAt DATETIME NULL,
  resolvedBy VARCHAR(100) NULL,
  resolveNote VARCHAR(255) NULL,
  remindedAt DATETIME NULL,
  expiredNotifiedAt DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_doc_due (status, endDate),
  KEY idx_doc_employee (employeeId),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);
