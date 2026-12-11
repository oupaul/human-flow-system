-- 員工可標記「不列入薪資計算」（例如老闆）：不進每月試算、人員清單與符合條件人數，也不會出現「找不到薪資紀錄」的提示
ALTER TABLE employees ADD COLUMN IF NOT EXISTS excludeFromPayroll BOOLEAN NOT NULL DEFAULT FALSE;
