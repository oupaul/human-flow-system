-- 「整天沒打卡自動補」開關：預設關閉（只在人資按「補齊未打卡」時才補）
ALTER TABLE late_grace_settings ADD COLUMN IF NOT EXISTS noPunchAutoFill BOOLEAN NOT NULL DEFAULT FALSE;
