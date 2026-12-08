-- 本月輸入表的欄位（加項或扣項的名稱），沒有任何人填值時欄位也保留
CREATE TABLE IF NOT EXISTS payroll_adjustment_columns (
  month CHAR(7) NOT NULL,
  kind ENUM('add', 'deduct') NOT NULL,
  name VARCHAR(100) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (month, kind, name)
);
