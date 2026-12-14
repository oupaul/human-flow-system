-- 資產來源（設備借用）：離職清單與員工資料要顯示「這位同仁還借著哪些設備」時，去哪個系統查。
-- mode：none＝不使用；http＝呼叫外部系統的唯讀整合 API（格式見 docs/integrations/asset-provider.md，例如庫存系統）。
-- 金鑰用 JWT_SECRET 衍生的金鑰加密後存放，不回傳前端。
CREATE TABLE IF NOT EXISTS asset_source_settings (
  id TINYINT PRIMARY KEY,
  mode VARCHAR(10) NOT NULL DEFAULT 'none',
  baseUrl VARCHAR(255) NOT NULL DEFAULT '',
  keyEnc VARCHAR(400) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
INSERT IGNORE INTO asset_source_settings (id) VALUES (1);
