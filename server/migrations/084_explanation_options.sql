-- 異常說明的下拉選項可自訂（人資與管理員在「考勤核對」管理）：名稱（中文必填、英日選填）、是否必須填寫說明、適用的異常（遲到、早退、缺卡）、啟用或停用、順序。
-- 只能停用不能刪除（歷史說明還要顯示它）；預設放入原本的五個選項，全部必填，行為和以前一樣。
-- code 存在 attendance_explanations.category；「人資直接判定」（hr）是系統內部用的，不在這張表。
CREATE TABLE IF NOT EXISTS attendance_explanation_options (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(30) NOT NULL,
  labelZh VARCHAR(60) NOT NULL,
  labelEn VARCHAR(60) NULL,
  labelJa VARCHAR(60) NULL,
  requireReason BOOLEAN NOT NULL DEFAULT TRUE,
  appliesLate BOOLEAN NOT NULL DEFAULT TRUE,
  appliesEarly BOOLEAN NOT NULL DEFAULT TRUE,
  appliesMissing BOOLEAN NOT NULL DEFAULT TRUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sortOrder INT NOT NULL DEFAULT 0,
  isBuiltin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_explanation_option_code (code)
);
INSERT IGNORE INTO attendance_explanation_options (code, labelZh, labelEn, labelJa, sortOrder, isBuiltin) VALUES
  ('forgot', '忘記打卡', 'Forgot to punch', '打刻忘れ', 10, TRUE),
  ('outing', '外出洽公', 'Business outing', '外出・訪問', 20, TRUE),
  ('traffic', '交通延誤', 'Traffic delay', '交通遅延', 30, TRUE),
  ('system', '系統或設備問題', 'System or device problem', 'システム・機器の不具合', 40, TRUE),
  ('other', '其他', 'Other', 'その他', 50, TRUE);

-- 更正打卡申請可以啟用或停用（預設啟用）；停用時員工看到的提示語可自訂（空白用預設）
ALTER TABLE attendance_confirm_settings ADD COLUMN IF NOT EXISTS correctionEnabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE attendance_confirm_settings ADD COLUMN IF NOT EXISTS correctionDisabledNote VARCHAR(200) NULL;
