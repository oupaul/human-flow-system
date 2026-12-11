-- 值班津貼的計算區間：payPeriod＝跟加班、請假一樣用計薪區間（上月 26 日～本月 25 日），calendar＝整個日曆月（跟月薪一樣）
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS allowancePeriod VARCHAR(12) NOT NULL DEFAULT 'payPeriod';
