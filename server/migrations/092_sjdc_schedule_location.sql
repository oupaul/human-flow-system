-- 班表同步：筋斗雲排班常有「指定上班地點」，推送時要帶同樣的地點，否則覆蓋後地點會被清掉；休息日類型可有同義名稱（例如國定假日補假）。
-- 班別名稱預設改為「正常班」（筋斗雲預設班別）。
ALTER TABLE sjdc_schedule_settings ADD COLUMN IF NOT EXISTS locName VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE sjdc_schedule_settings ADD COLUMN IF NOT EXISTS offAliases TEXT NULL;
ALTER TABLE sjdc_schedule_settings ALTER COLUMN defaultClass SET DEFAULT '正常班';
