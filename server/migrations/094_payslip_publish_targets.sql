-- 薪資單「試行發布」：有資料列＝只發布給這些員工（先測試用）；沒有資料列＝發布給整份試算的所有人
CREATE TABLE IF NOT EXISTS payslip_publish_targets (
  snapshotId INT NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  PRIMARY KEY (snapshotId, employeeId),
  FOREIGN KEY (snapshotId) REFERENCES payroll_snapshots(id) ON DELETE CASCADE
);
