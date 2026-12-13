-- 以 email 寄送加密 PDF 薪資單：公司層級設定、員工自訂的 PDF 開啟密碼（加密保存）、每月每人的寄送紀錄。後端啟動時也會自動建立
CREATE TABLE IF NOT EXISTS payslip_mail_settings (
  id TINYINT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  allowedDomains VARCHAR(500) NOT NULL DEFAULT '',
  updatedBy VARCHAR(100) NULL,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
INSERT IGNORE INTO payslip_mail_settings (id) VALUES (1);

CREATE TABLE IF NOT EXISTS payslip_pdf_passwords (
  employeeId VARCHAR(50) PRIMARY KEY,
  passwordEnc VARCHAR(400) NOT NULL,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS payslip_mail_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  month CHAR(7) NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  email VARCHAR(255) NULL,
  status ENUM('queued', 'sent', 'failed') NOT NULL,
  reason VARCHAR(255) NULL,
  attempts INT NOT NULL DEFAULT 0,
  lastAttemptAt DATETIME NULL,
  sentAt DATETIME NULL,
  sentBy VARCHAR(100) NULL,
  UNIQUE KEY uniq_payslip_mail (month, employeeId)
);
