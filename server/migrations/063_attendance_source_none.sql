-- 出勤來源新增「none（免打卡）」：老闆、特定高階主管不需班表與打卡，仍照常計薪、請假、福利；不進排班、缺卡偵測、考勤確認、考勤匯入
ALTER TABLE employees MODIFY COLUMN attendanceSource ENUM('import', 'system', 'none') NOT NULL DEFAULT 'import';
