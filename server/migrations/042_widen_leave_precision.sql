-- 外部系統的請假以「小時」計（例如 3 小時＝0.375 天），原本一位小數會失真，改成三位小數
ALTER TABLE leave_applications MODIFY COLUMN days DECIMAL(6,3) NOT NULL;
ALTER TABLE leave_periods MODIFY COLUMN usedDays DECIMAL(6,3) NOT NULL DEFAULT 0;
ALTER TABLE leave_grants MODIFY COLUMN usedDays DECIMAL(6,3) NOT NULL DEFAULT 0;
-- 加班時數外部認定可能是 0.75 這類兩位小數
ALTER TABLE overtime_applications MODIFY COLUMN hours DECIMAL(5,2) NOT NULL;
ALTER TABLE overtime_applications MODIFY COLUMN compHours DECIMAL(5,2) NULL;
