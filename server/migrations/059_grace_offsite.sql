-- 寬限規則：辦公室地點關鍵字＋外出打卡處理。地點不含辦公室關鍵字就視為外出（客戶現場名稱不穩定，不逐一列舉）；
-- 沒填辦公室關鍵字＝不啟用；打卡地點空白一律視為辦公室（沿用預設寬限）
CREATE TABLE IF NOT EXISTS late_grace_settings (
  id INT PRIMARY KEY,
  officeKeywords TEXT NULL,                    -- JSON：辦公室地點關鍵字（含任一個就是辦公室）
  offsiteExempt BOOLEAN NOT NULL DEFAULT TRUE, -- 外出打卡不算遲到、早退
  offsiteGraceMinutes INT NOT NULL DEFAULT 0   -- 不是「不算」時，外出打卡的寬限分鐘
);
