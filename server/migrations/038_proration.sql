-- 當月到職／離職按天折算：勞保、健保、勞退各自可設是否折算；試算明細記錄在職天數
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS prorateLabor BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS prorateHealth BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS prorateRetirement BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS serviceDays INT NULL;
