-- 考勤確認：員工逾期沒確認時，人資可以代為完成核對（標註由人資完成與原因）；人資也能直接判定沒寫說明的異常日（說明類別 hr）
ALTER TABLE attendance_confirmations ADD COLUMN IF NOT EXISTS byHr BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE attendance_confirmations ADD COLUMN IF NOT EXISTS note VARCHAR(255) NULL;
