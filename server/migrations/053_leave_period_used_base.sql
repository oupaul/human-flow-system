-- 特休「導入前已休」基準：人工調整已用天數時，扣掉請假紀錄合計後的差額存在這裡；核對餘額時以「基準＋紀錄合計」為準，不再洗掉導入前已休的天數
ALTER TABLE leave_periods ADD COLUMN IF NOT EXISTS usedBaseDays DECIMAL(6,3) NOT NULL DEFAULT 0;
