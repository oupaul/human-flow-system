-- 外勤筋斗雲（三商電腦 MDS）API 連線設定：單一列。網址、apikey、帳號、密碼只存在資料庫，畫面不回傳密碼與 apikey 明文。
CREATE TABLE IF NOT EXISTS sjdc_cloud_settings (
  id INT PRIMARY KEY DEFAULT 1,
  website VARCHAR(255) NULL,
  apikey VARCHAR(255) NULL,
  userid VARCHAR(100) NULL,
  password VARCHAR(255) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
