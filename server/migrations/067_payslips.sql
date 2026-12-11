-- 薪資單：鎖定後的月份由人資「發布」，員工才能在「我的薪資單」查看；查看紀錄供人資確認誰看過
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS publishedAt DATETIME NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS publishedBy VARCHAR(100) NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS payDate DATE NULL;

CREATE TABLE IF NOT EXISTS payslip_views (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  month CHAR(7) NOT NULL,
  viewedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_view (month, employeeId)
);
