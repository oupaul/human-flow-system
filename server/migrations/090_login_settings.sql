-- 登入方式：ssoOnly＝只允許單一登入（Microsoft／Google）。開啟後一般帳號不能用密碼登入、不能改密碼、不能被重設密碼；
-- 管理員帳號保留密碼登入作為備援（SSO 出問題時還進得去）。預設關閉（密碼＋單一登入並存）。
CREATE TABLE IF NOT EXISTS login_settings (
  id INT PRIMARY KEY DEFAULT 1,
  ssoOnly BOOLEAN NOT NULL DEFAULT FALSE,
  updatedBy VARCHAR(100) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
