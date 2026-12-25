-- 考勤確認的基準：calendar＝日曆月（原本的做法）；payPeriod＝計薪區間（例如 11/26～12/25，截止日用「計薪規則」的設定）。
-- payPeriodFrom：從哪個薪資月份開始用計薪區間（含）。之前的月份維持日曆月，已確認的紀錄不受影響；
-- 第一期的起日是「上一個日曆月的隔天」（日曆月已涵蓋的日子不重複確認）。
ALTER TABLE attendance_confirm_settings ADD COLUMN IF NOT EXISTS basis VARCHAR(12) NOT NULL DEFAULT 'calendar';
ALTER TABLE attendance_confirm_settings ADD COLUMN IF NOT EXISTS payPeriodFrom CHAR(7) NULL;
