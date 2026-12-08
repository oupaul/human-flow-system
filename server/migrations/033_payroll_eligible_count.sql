-- 試算可選擇人員：記錄當時符合條件的人數，用來標示「部分人員試算」
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS eligibleCount INT NULL;
