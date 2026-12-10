-- 每小時工資額進位方式（加班費、遲到扣款用）：none＝不進位保留小數（預設）、round＝四捨五入到整數（對齊勞動部試算器）、ceil＝無條件進位到整數
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS hourlyRounding VARCHAR(10) NOT NULL DEFAULT 'none';
