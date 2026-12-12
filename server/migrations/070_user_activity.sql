-- 使用者每天的使用紀錄：誰、今天第一次與最後一次使用系統的時間、來源 IP、登入方式。管理員的「今日使用者」頁用。
-- 只記錄「誰、何時、哪個 IP」，不記錄看了哪些頁面或資料；超過 90 天自動清除。後端啟動時也會自動建立
CREATE TABLE IF NOT EXISTS user_activity (
  userId INT NOT NULL,
  day DATE NOT NULL,
  username VARCHAR(100) NOT NULL,
  role VARCHAR(20) NULL,
  firstSeenAt DATETIME NOT NULL,
  lastSeenAt DATETIME NOT NULL,
  lastIp VARCHAR(64) NULL,
  via VARCHAR(10) NULL,
  PRIMARY KEY (userId, day),
  INDEX idx_user_activity_day (day)
);
