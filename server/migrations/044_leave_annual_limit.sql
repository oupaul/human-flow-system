-- 假別每年上限（事假 14 日等）：已用天數由已核准的請假紀錄即時合計，上限可在假別設定修改，留空代表不限
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS annualLimitDays DECIMAL(6,1) NULL;
UPDATE leave_types SET annualLimitDays = 14 WHERE code = 'PL' AND annualLimitDays IS NULL;
UPDATE leave_types SET annualLimitDays = 30 WHERE code = 'SL' AND annualLimitDays IS NULL;
UPDATE leave_types SET annualLimitDays = 12 WHERE code = 'MSL' AND annualLimitDays IS NULL;
UPDATE leave_types SET annualLimitDays = 8 WHERE code = 'ML' AND annualLimitDays IS NULL;
