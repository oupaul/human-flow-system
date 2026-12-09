-- 節日福利：依年資階梯金額（到職滿幾個月→金額，取符合的最高一階）、固定月日提醒（績效獎金等只提醒、無金額），紀錄保存分階明細
ALTER TABLE holiday_benefit_rules MODIFY COLUMN dateSource ENUM('holiday_name', 'manual', 'fixed') NOT NULL DEFAULT 'holiday_name';
ALTER TABLE holiday_benefit_rules ADD COLUMN IF NOT EXISTS tiers TEXT NULL;
ALTER TABLE holiday_benefit_rules ADD COLUMN IF NOT EXISTS fixedMonth INT NULL;
ALTER TABLE holiday_benefit_rules ADD COLUMN IF NOT EXISTS fixedDay INT NULL;
ALTER TABLE holiday_benefit_records ADD COLUMN IF NOT EXISTS breakdown TEXT NULL;
