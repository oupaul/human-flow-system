-- 班表同步：只同步這個考勤群組的員工（空白＝不篩選）。群組名稱由筋斗雲「取得員工帳號資料」的 atd_group_name 取得。
ALTER TABLE sjdc_schedule_settings ADD COLUMN IF NOT EXISTS groupName VARCHAR(100) NOT NULL DEFAULT '';
