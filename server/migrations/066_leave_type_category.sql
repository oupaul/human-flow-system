-- 假別分類：statutory＝法定假、company＝公司福利假、comp＝補休、other＝其他；列表與下拉選單依分類分組排序
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS category VARCHAR(12) NOT NULL DEFAULT 'other';
UPDATE leave_types SET category = 'statutory' WHERE code IN ('AL', 'PL', 'SL', 'MSL', 'ML', 'OL', 'BL') AND category = 'other';
UPDATE leave_types SET category = 'comp' WHERE code = 'COMP' AND category = 'other';
UPDATE leave_types SET category = 'company' WHERE code = 'WALK' AND category = 'other';
