-- 補休可由人資手動核給（導入前累積的補休、特殊情況）：不對應加班申請，需註明原因
ALTER TABLE comp_time_grants MODIFY COLUMN overtimeApplicationId INT NULL;
ALTER TABLE comp_time_grants ADD COLUMN IF NOT EXISTS note VARCHAR(255) NULL;
ALTER TABLE comp_time_grants ADD COLUMN IF NOT EXISTS createdBy VARCHAR(100) NULL;
