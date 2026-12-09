-- 年資福利分期發放（例如留任獎金 70%／30%，間隔 3 個月）與每階配套說明：每一期各自一筆紀錄
ALTER TABLE seniority_benefit_records ADD COLUMN IF NOT EXISTS tierYears INT NULL;
ALTER TABLE seniority_benefit_records ADD COLUMN IF NOT EXISTS installmentNo INT NOT NULL DEFAULT 1;
ALTER TABLE seniority_benefit_records ADD COLUMN IF NOT EXISTS installmentTotal INT NOT NULL DEFAULT 1;
ALTER TABLE seniority_benefit_records ADD COLUMN IF NOT EXISTS tierNote VARCHAR(255) NULL;
