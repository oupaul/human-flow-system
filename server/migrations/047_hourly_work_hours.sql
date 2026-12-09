-- 時薪人員依打卡自動計算工時：工時計算方式（固定班別／彈性）、休息扣除分鐘；考勤紀錄可手動覆寫單日工時
ALTER TABLE employee_compensation ADD COLUMN IF NOT EXISTS hourlyMode VARCHAR(10) NOT NULL DEFAULT 'flex';
ALTER TABLE employee_compensation ADD COLUMN IF NOT EXISTS hourlyBreakMinutes INT NOT NULL DEFAULT 0;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS workMinutesOverride INT NULL;
