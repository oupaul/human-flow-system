-- 「幾點後到班需補請假」：預設關閉（行為不變）。
-- mode：'mark' 只在考勤紀錄標示「需請假」，不影響遲到與扣款；'abnormal' 當成異常處理：該日不再計遲到（避免與補請假重複扣），
--       列入考勤核對與「我的考勤」的待說明異常，補了涵蓋缺口的請假就消失。
ALTER TABLE late_grace_settings ADD COLUMN IF NOT EXISTS mustLeaveEnabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE late_grace_settings ADD COLUMN IF NOT EXISTS mustLeaveAfter VARCHAR(5) NOT NULL DEFAULT '10:00';
ALTER TABLE late_grace_settings ADD COLUMN IF NOT EXISTS mustLeaveMode VARCHAR(10) NOT NULL DEFAULT 'abnormal';
