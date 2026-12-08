-- 月薪中拆分出來的免稅伙食費（不額外加給，只影響申報薪資的算法與顯示）；試算明細記錄拆分與應稅固定項目
ALTER TABLE employee_compensation ADD COLUMN IF NOT EXISTS mealExempt DECIMAL(10,0) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS mealExempt DECIMAL(10,0) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS fixedTaxable DECIMAL(10,0) NULL;
