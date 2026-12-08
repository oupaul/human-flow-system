-- 津貼規則可選適用對象（rotating 排班制／fixed 固定制／all 全部）；既有規則維持只給排班制
ALTER TABLE shift_allowance_rules ADD COLUMN IF NOT EXISTS appliesTo VARCHAR(10) NOT NULL DEFAULT 'rotating';
