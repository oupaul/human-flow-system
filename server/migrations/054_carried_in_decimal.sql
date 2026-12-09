-- 上期遞延天數支援以小時輸入（3 小時＝0.375 天），欄位由一位小數放寬到三位
ALTER TABLE leave_periods MODIFY COLUMN carriedInDays DECIMAL(6,3) NOT NULL DEFAULT 0;
