-- 時薪制員工：薪資紀錄的計薪方式與時薪、每月工時、試算明細欄位
ALTER TABLE employee_compensation ADD COLUMN IF NOT EXISTS payType VARCHAR(10) NOT NULL DEFAULT 'monthly';
ALTER TABLE employee_compensation ADD COLUMN IF NOT EXISTS hourlyRate DECIMAL(8,2) NULL;

CREATE TABLE IF NOT EXISTS payroll_work_hours (
  month CHAR(7) NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  hours DECIMAL(7,3) NOT NULL,
  note VARCHAR(255) NULL,
  updatedBy VARCHAR(100) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (month, employeeId),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);

ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS payType VARCHAR(10) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS workHours DECIMAL(7,3) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS hourlyRate DECIMAL(8,2) NULL;
