-- 其他假別（事假、婚假等有每年上限的假別）的「導入前已休」基準：員工×假別×年度；年度用量＝已核准請假合計＋基準
CREATE TABLE IF NOT EXISTS leave_used_base (
  employeeId VARCHAR(50) NOT NULL,
  leaveTypeId INT NOT NULL,
  year SMALLINT NOT NULL,
  baseDays DECIMAL(6,3) NOT NULL DEFAULT 0,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (employeeId, leaveTypeId, year)
);
