-- 到職／離職檢查清單：範本（可依部門）＋ 每位員工實際產生的待辦。
-- 新增員工、辦理離職時依範本自動產生；負責人可以是人資、直屬主管、員工本人或指定人員，期限相對到職日／離職日。
CREATE TABLE IF NOT EXISTS checklist_templates (
  id INT AUTO_INCREMENT PRIMARY KEY,
  kind VARCHAR(12) NOT NULL,                    -- onboarding / offboarding
  name VARCHAR(60) NOT NULL,
  department VARCHAR(100) NULL,                 -- NULL＝所有部門
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS checklist_template_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  templateId INT NOT NULL,
  sortOrder INT NOT NULL DEFAULT 0,
  title VARCHAR(100) NOT NULL,
  description VARCHAR(500) NULL,
  assigneeType VARCHAR(10) NOT NULL,            -- hr / manager / employee / person
  assigneeEmployeeId VARCHAR(50) NULL,          -- assigneeType = person 時指定的人
  dueOffsetDays INT NOT NULL DEFAULT 0,         -- 相對到職日（到職）或離職日（離職）的天數，負數＝之前
  actionLink VARCHAR(100) NULL,                 -- 系統內的功能頁，例如 /documents
  FOREIGN KEY (templateId) REFERENCES checklist_templates(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS employee_tasks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  batchId VARCHAR(36) NOT NULL,                 -- 同一次產生的清單
  employeeId VARCHAR(50) NOT NULL,              -- 清單的對象（到職或離職的員工）
  kind VARCHAR(12) NOT NULL,
  title VARCHAR(100) NOT NULL,
  description VARCHAR(500) NULL,
  assigneeType VARCHAR(10) NOT NULL,            -- 實際負責人類型：hr（人資與管理員都能完成）或指定的人
  assigneeEmployeeId VARCHAR(50) NULL,
  anchorDate DATE NOT NULL,
  dueDate DATE NOT NULL,
  actionLink VARCHAR(100) NULL,
  sortOrder INT NOT NULL DEFAULT 0,
  status VARCHAR(10) NOT NULL DEFAULT 'open',   -- open / done / skipped
  doneAt DATETIME NULL,
  doneBy VARCHAR(100) NULL,
  note VARCHAR(255) NULL,
  overdueNotifiedAt DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_task_due (status, dueDate),
  KEY idx_task_employee (employeeId),
  KEY idx_task_batch (batchId),
  KEY idx_task_assignee (assigneeEmployeeId, status),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);
