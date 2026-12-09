-- 假別核給天數支援小時輸入（3 小時＝0.375 天），欄位由一位小數放寬到三位
ALTER TABLE leave_grants MODIFY COLUMN totalDays DECIMAL(6,3) NOT NULL;
