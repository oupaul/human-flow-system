-- 系統狀態：背景工作的最後執行紀錄（看得出提醒到底有沒有在跑），以及主動警示的狀態（同一項不重複通知、恢復時再通知一次）。
CREATE TABLE IF NOT EXISTS system_jobs (
  name VARCHAR(60) PRIMARY KEY,
  label VARCHAR(100) NOT NULL,
  intervalMinutes INT NULL,                      -- 預期多久跑一次；NULL＝事件觸發（例如通知寄送）
  lastRunAt DATETIME NULL,
  lastOk BOOLEAN NULL,
  lastError VARCHAR(255) NULL,
  lastDurationMs INT NULL,
  runCount INT NOT NULL DEFAULT 0,
  failCount INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS system_alert_state (
  checkKey VARCHAR(80) PRIMARY KEY,
  status VARCHAR(10) NOT NULL,                   -- error（目前異常）
  since DATETIME NOT NULL,
  lastNotifiedAt DATETIME NULL,
  detail VARCHAR(255) NULL
);
