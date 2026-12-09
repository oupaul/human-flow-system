-- 薪資覆核流程：草稿 → 待覆核 → 已鎖定（覆核通過即鎖定）；指定覆核人員與簽核欄位
ALTER TABLE payroll_snapshots MODIFY COLUMN status ENUM('draft', 'pending_review', 'locked') NOT NULL DEFAULT 'draft';
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS submittedBy VARCHAR(100) NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS submittedAt DATETIME NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS reviewedBy VARCHAR(100) NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS reviewedAt DATETIME NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS reviewNote VARCHAR(255) NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS returnedBy VARCHAR(100) NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS returnedAt DATETIME NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS returnNote VARCHAR(255) NULL;

CREATE TABLE IF NOT EXISTS payroll_review_settings (
  id INT PRIMARY KEY,
  reviewerEmployeeIds TEXT NULL,   -- JSON：指定的覆核人員（員工編號），空代表不需覆核、可直接鎖定
  signLabels TEXT NULL,            -- JSON：列印簽核欄的名稱
  companyName VARCHAR(100) NULL    -- 列印抬頭的公司名稱，空白則用網站標題
);
