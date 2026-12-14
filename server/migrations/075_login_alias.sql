-- 每個帳號可以另外設定「登入簡稱」（例如 monica.lu@公司網域 的人只想用 monica 登入）：只用在密碼登入，單一登入仍用完整 Email。
-- 以小寫存放，唯一；沒設定的是 NULL（唯一索引允許多個 NULL）
ALTER TABLE users ADD COLUMN IF NOT EXISTS loginAlias VARCHAR(30) NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_users_login_alias ON users (loginAlias);
