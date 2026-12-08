-- 遲到扣薪設定、每月一次性加扣項、遲到時數人工覆寫，以及試算明細新欄位
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS lateEnabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS lateGraceMinutes INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS payroll_adjustments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  month CHAR(7) NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  kind ENUM('add', 'deduct') NOT NULL,
  name VARCHAR(100) NOT NULL,
  amount DECIMAL(10,0) NOT NULL,
  note VARCHAR(255) NULL,
  createdBy VARCHAR(100) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_adjust_month (month),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payroll_late_overrides (
  month CHAR(7) NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  hours DECIMAL(6,2) NOT NULL,
  note VARCHAR(255) NULL,
  updatedBy VARCHAR(100) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (month, employeeId),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);

ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS lateHours DECIMAL(6,2) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS lateDeduction DECIMAL(10,0) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS adjustmentAdd DECIMAL(10,0) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS adjustmentDeduct DECIMAL(10,0) NULL;
