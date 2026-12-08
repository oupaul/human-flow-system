-- 薪資紀錄的固定津貼項目（JSON：名稱、金額、是否計入投保薪資），以及試算明細的固定津貼合計
ALTER TABLE employee_compensation ADD COLUMN IF NOT EXISTS fixedItems TEXT NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS fixedAllowance DECIMAL(10,0) NULL;
