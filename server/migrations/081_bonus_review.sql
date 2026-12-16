-- 績效獎金核定簽核：沿用「薪資覆核人員」。有指定覆核人員時，人資先送審，覆核人員核准後才凍結金額並寫入薪資加項；沒有指定就維持人資直接核定。
ALTER TABLE bonus_sheets MODIFY COLUMN status VARCHAR(20) NOT NULL DEFAULT 'draft';   -- draft / pending_review / approved
ALTER TABLE bonus_sheets ADD COLUMN IF NOT EXISTS submittedBy VARCHAR(100) NULL;
ALTER TABLE bonus_sheets ADD COLUMN IF NOT EXISTS submittedAt DATETIME NULL;
ALTER TABLE bonus_sheets ADD COLUMN IF NOT EXISTS returnedBy VARCHAR(100) NULL;
ALTER TABLE bonus_sheets ADD COLUMN IF NOT EXISTS returnedAt DATETIME NULL;
ALTER TABLE bonus_sheets ADD COLUMN IF NOT EXISTS returnNote VARCHAR(255) NULL;
ALTER TABLE bonus_sheets ADD COLUMN IF NOT EXISTS reviewNote VARCHAR(255) NULL;
