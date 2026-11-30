-- 直屬主管與可自訂的多層簽核。後端啟動時也會自動建立
ALTER TABLE employees ADD COLUMN IF NOT EXISTS managerEmployeeId VARCHAR(50) NULL;
CREATE TABLE IF NOT EXISTS approval_flows (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  requestType VARCHAR(20) NOT NULL,
  leaveTypeId INT NULL,
  minAmount DECIMAL(6,1) NULL,
  maxAmount DECIMAL(6,1) NULL,
  department VARCHAR(255) NULL,
  applicantRole VARCHAR(20) NULL,
  priority INT NOT NULL DEFAULT 100,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  steps TEXT NOT NULL,
  updatedBy VARCHAR(100) NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS approval_steps (
  id INT AUTO_INCREMENT PRIMARY KEY,
  requestType VARCHAR(20) NOT NULL,
  requestId INT NOT NULL,
  stepNo INT NOT NULL,
  stepType VARCHAR(10) NOT NULL,
  approverIds TEXT NOT NULL,
  mode VARCHAR(3) NOT NULL DEFAULT 'any',
  status VARCHAR(10) NOT NULL DEFAULT 'waiting',
  approvals TEXT NULL,
  fallback BOOLEAN NOT NULL DEFAULT FALSE,
  flowName VARCHAR(100) NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_request_step (requestType, requestId, stepNo),
  INDEX idx_step_status (status)
);
