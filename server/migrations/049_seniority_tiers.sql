-- 年資福利階梯金額：一條規則可設多個「年資→金額」，最後一階之後可每隔幾年再發固定金額；提醒紀錄保存當時的參考金額
ALTER TABLE seniority_benefit_rules ADD COLUMN IF NOT EXISTS tiers TEXT NULL;
ALTER TABLE seniority_benefit_rules ADD COLUMN IF NOT EXISTS tierRepeatEveryYears INT NULL;
ALTER TABLE seniority_benefit_rules ADD COLUMN IF NOT EXISTS tierRepeatAmount DECIMAL(10,0) NULL;
ALTER TABLE seniority_benefit_records ADD COLUMN IF NOT EXISTS referenceAmount DECIMAL(10,0) NULL;
