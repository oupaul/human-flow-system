-- 績效獎金（季獎金）：每季一張獎金表＝獎金池總額＋每人的績效評比（比例或分數）＋額外獎勵。
-- 草稿時即時試算；核定後金額凍結，並把每人金額寫進「發放月份」的薪資加項（payroll_adjustments），隨該月薪資發放。
-- 評比通常來自績效評比系統匯出的「獎金分配比例」，也可以手動填。只有人資與管理員能用。
CREATE TABLE IF NOT EXISTS bonus_sheets (
  id INT AUTO_INCREMENT PRIMARY KEY,
  year INT NOT NULL,
  quarter TINYINT NOT NULL,                      -- 1～4
  payoutMonth CHAR(7) NOT NULL,                  -- 隨哪個月的薪資發放（YYYY-MM）
  poolAmount DECIMAL(12,0) NOT NULL DEFAULT 0,   -- 獎金池總額
  redistribute BOOLEAN NOT NULL DEFAULT TRUE,    -- 不發放者的比例重新分配給其他人；關閉則保留不發
  note VARCHAR(500) NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'draft',   -- draft / approved
  approvedBy VARCHAR(100) NULL,
  approvedAt DATETIME NULL,
  createdBy VARCHAR(100) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_bonus_period (year, quarter)
);
CREATE TABLE IF NOT EXISTS bonus_rows (
  id INT AUTO_INCREMENT PRIMARY KEY,
  sheetId INT NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  ratio DECIMAL(10,4) NULL,                      -- 績效評比（比例或分數，只看彼此的比值）
  extraAmount DECIMAL(10,0) NOT NULL DEFAULT 0,  -- 額外獎勵（特殊任務或重要工作表現優異）
  extraNote VARCHAR(255) NULL,
  excluded BOOLEAN NOT NULL DEFAULT FALSE,       -- 人資手動設為不發
  excludeReason VARCHAR(255) NULL,
  baseAmount DECIMAL(10,0) NULL,                 -- 核定時凍結的分配金額
  finalAmount DECIMAL(10,0) NULL,                -- 核定時凍結的發放金額（分配＋額外）
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_bonus_row (sheetId, employeeId),
  FOREIGN KEY (sheetId) REFERENCES bonus_sheets(id) ON DELETE CASCADE,
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);
