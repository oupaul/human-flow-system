-- 教育訓練紀錄：課程（可設為必修、有效期限、到職後幾天內要完成）＋ 每位員工的上課紀錄 ＋ 提醒去重。
-- 只有人資與管理員能管理；員工可以看自己的紀錄與證書。到期與必修未完成會通知人資（每種情況只通知一次）。
CREATE TABLE IF NOT EXISTS training_courses (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  category VARCHAR(12) NOT NULL DEFAULT 'other',        -- legal / safety / professional / onboarding / other
  description VARCHAR(500) NULL,
  defaultHours DECIMAL(5,1) NOT NULL DEFAULT 0,
  mandatory BOOLEAN NOT NULL DEFAULT FALSE,             -- 必修
  requiredDepartment VARCHAR(100) NULL,                 -- 必修的對象部門；NULL＝全公司在職員工
  dueDays INT NULL,                                     -- 到職後幾天內要完成；NULL＝不限期
  validMonths INT NULL,                                 -- 完成後幾個月到期需複訓；NULL＝永久有效
  remindDaysBefore INT NOT NULL DEFAULT 60,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS training_records (
  id INT AUTO_INCREMENT PRIMARY KEY,
  courseId INT NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  batchId VARCHAR(36) NULL,                             -- 同一場次一起登錄的共用
  completedDate DATE NOT NULL,
  hours DECIMAL(5,1) NOT NULL DEFAULT 0,
  result VARCHAR(8) NOT NULL DEFAULT 'pass',            -- pass 通過 / attended 出席 / fail 未通過（未通過不算完成）
  score VARCHAR(20) NULL,
  certificateNo VARCHAR(60) NULL,
  provider VARCHAR(100) NULL,                           -- 講師或訓練機構
  expiryDate DATE NULL,                                 -- 到期日；沒填時依課程有效月數自動算
  notes VARCHAR(500) NULL,
  attachment VARCHAR(255) NULL,
  attachmentName VARCHAR(255) NULL,
  createdBy VARCHAR(100) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_training_employee (employeeId, courseId),
  KEY idx_training_course (courseId, completedDate),
  FOREIGN KEY (courseId) REFERENCES training_courses(id),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS training_notices (
  courseId INT NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  kind VARCHAR(10) NOT NULL,                            -- expiring / expired / missing
  refDate DATE NOT NULL,                                -- 到期日或應完成日；續訓後日期變了就會重新提醒
  notifiedAt DATETIME NOT NULL,
  PRIMARY KEY (courseId, employeeId, kind, refDate),
  FOREIGN KEY (courseId) REFERENCES training_courses(id) ON DELETE CASCADE,
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);
