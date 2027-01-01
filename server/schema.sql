-- HRMS 資料庫結構
-- 手動建置：先建立好資料庫並選取後執行，例如：
--   mysql -u root -p hrms_database < server/schema.sql
-- Docker：透過 docker-entrypoint-initdb.d 自動於容器初次啟動時執行

-- 部門表
CREATE TABLE IF NOT EXISTS departments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  leadName VARCHAR(255) NOT NULL,
  parentId INT DEFAULT NULL,
  employeeCount INT DEFAULT 0,
  description TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (parentId) REFERENCES departments(id) ON DELETE SET NULL
);

-- 員工表
CREATE TABLE IF NOT EXISTS employees (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  employeeId VARCHAR(50) UNIQUE NOT NULL,
  department VARCHAR(255) NOT NULL,
  position VARCHAR(255) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  phone VARCHAR(50),
  joinDate DATE NOT NULL,
  active BOOLEAN DEFAULT TRUE,
  terminationDate DATE NULL,
  terminationReason TEXT NULL,
  address TEXT,
  notes TEXT,
  monthlySalary DECIMAL(10,0) NULL,
  gender ENUM('male', 'female') NULL,
  attendanceAccount VARCHAR(100) NULL UNIQUE,
  -- 出勤制度：固定制／排班制（排班制的休息日、例假日、國定假日都平移，日別依個人排班判斷）；NULL＝使用公司預設
  scheduleMode ENUM('fixed', 'rotating') NULL,
  -- 出勤來源：import＝考勤由外部系統匯入；system＝使用系統打卡（匯入時略過）；punchIpExempt＝不受打卡 IP 限制（外勤）
  attendanceSource ENUM('import', 'system') NOT NULL DEFAULT 'import',
  punchIpExempt BOOLEAN NOT NULL DEFAULT FALSE,
  -- 工時制度：standard＝一般工時；flex2w＝二週變形工時（workTimeCycleStart 起每 14 天一個週期）；排班檢查依此套用不同規則
  workTimeMode VARCHAR(10) NOT NULL DEFAULT 'standard',
  workTimeCycleStart DATE NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 假別類型表
CREATE TABLE IF NOT EXISTS leave_types (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  code VARCHAR(10) NOT NULL UNIQUE,
  unit VARCHAR(50) NOT NULL,
  needProof BOOLEAN DEFAULT FALSE,
  affectAttendance BOOLEAN DEFAULT FALSE,
  isPaid BOOLEAN DEFAULT TRUE,
  maxDays VARCHAR(100),
  advanceApply VARCHAR(100),
  canSplit BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 假別核給表：用於「同一事由分次請假」的假別（如喪假、婚假）。HR 審核過員工
-- 提供的證明文件後，直接核給總天數與應休畢期限；之後同一員工、同一假別的
-- 請假申請會自動從這筆核給扣抵，超過核給剩餘天數時系統會擋下
CREATE TABLE IF NOT EXISTS leave_grants (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  leaveTypeId INT NOT NULL,
  totalDays DECIMAL(4,1) NOT NULL,
  usedDays DECIMAL(4,1) NOT NULL DEFAULT 0,
  deadline DATE NULL,
  note VARCHAR(255) NULL,
  createdBy VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId),
  FOREIGN KEY (leaveTypeId) REFERENCES leave_types(id)
);

-- 請假申請表
CREATE TABLE IF NOT EXISTS leave_applications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  leaveTypeId INT NOT NULL,
  grantId INT NULL,
  startDate DATE NOT NULL,
  endDate DATE NOT NULL,
  startTime TIME NULL,
  endTime TIME NULL,
  days DECIMAL(3,1) NOT NULL,
  reason TEXT NOT NULL,
  deputy VARCHAR(255) NULL,
  status ENUM('pending', 'approved', 'rejected', 'cancelled') DEFAULT 'pending',
  approver VARCHAR(255) NULL,
  reviewNote TEXT NULL,
  attachment VARCHAR(500) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (leaveTypeId) REFERENCES leave_types(id),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId),
  FOREIGN KEY (grantId) REFERENCES leave_grants(id) ON DELETE SET NULL
);

-- 假別餘額表
CREATE TABLE IF NOT EXISTS leave_balances (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL UNIQUE,
  annualLeave INT DEFAULT 0,
  annualLeaveUsed INT DEFAULT 0,
  sickLeave INT DEFAULT 30,
  sickLeaveUsed INT DEFAULT 0,
  compensatoryLeave INT DEFAULT 0,
  compensatoryLeaveUsed INT DEFAULT 0,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId)
);

-- 特休週年期間表：每位員工每個特休週年都有一筆，記錄該期發放天數、
-- 上期遞延進來的天數、本期已用天數；到期結算後會凍結遞延/折現天數與金額，
-- 並自動開出下一期。特休依勞基法第 38 條僅能遞延一次，故遞延進來的天數
-- 若在本期還是沒休完，結算時必須全數折算工資，不可再遞延
CREATE TABLE IF NOT EXISTS leave_periods (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  periodStart DATE NOT NULL,
  periodEnd DATE NOT NULL,
  grantedDays DECIMAL(4,1) NOT NULL DEFAULT 0,
  carriedInDays DECIMAL(4,1) NOT NULL DEFAULT 0,
  usedDays DECIMAL(4,1) NOT NULL DEFAULT 0,
  settledAt TIMESTAMP NULL,
  carriedOutDays DECIMAL(4,1) NULL,
  cashOutDays DECIMAL(4,1) NULL,
  cashOutAmount DECIMAL(10,0) NULL,
  settlementRemindedAt DATETIME NULL,        -- 已通知 HR 週年即將結算的時間，避免重複提醒
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId)
);

-- 國定假日行事曆
CREATE TABLE IF NOT EXISTS holidays (
  id INT AUTO_INCREMENT PRIMARY KEY,
  date DATE NOT NULL UNIQUE,
  name VARCHAR(255) NULL,
  isHoliday BOOLEAN NOT NULL DEFAULT TRUE,
  source VARCHAR(20) DEFAULT 'manual',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 考勤紀錄：從外部打卡系統匯出的 .xls 匯入，一天一筆。status 為
-- normal（有正常簽到退）/missing（缺卡）/day_off（休息日或例假日）/leave（請假，
-- note 存原始假別文字僅供參考顯示，不影響本系統自己的請假額度計算）。
-- shiftStart/shiftEnd 來自匯入檔的班別欄位，用於報表計算遲到/早退
CREATE TABLE IF NOT EXISTS attendance_records (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  date DATE NOT NULL,
  shiftStart TIME NULL,
  shiftEnd TIME NULL,
  clockIn TIME NULL,
  clockOut TIME NULL,
  status ENUM('normal', 'missing', 'day_off', 'leave') NOT NULL,
  note VARCHAR(50) NULL,
  source ENUM('import', 'system') NOT NULL DEFAULT 'import',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY employee_date (employeeId, date),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId)
);

-- 匯入的請假紀錄：從外部打卡系統匯出的「請假紀錄」.xls 匯入，用於補齊報表
-- 「請假分析」在正式數位化請假申請功能上線前的歷史資料，純粹供統計使用，
-- 不會寫入 leave_applications，也不影響假別餘額或核准流程。
-- days/hours/minutes 依匯出檔實際填寫的請假單位，可能只有其中之一有值；
-- status 是外部系統的原始狀態文字（如「已生效」），報表只統計已生效的紀錄
CREATE TABLE IF NOT EXISTS imported_leave_records (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  leaveType VARCHAR(50) NOT NULL,
  startDateTime DATETIME NOT NULL,
  endDateTime DATETIME NOT NULL,
  days DECIMAL(4,1) NULL,
  hours DECIMAL(5,1) NULL,
  minutes DECIMAL(6,1) NULL,
  status VARCHAR(20) NULL,
  reason VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY employee_leave_period (employeeId, leaveType, startDateTime, endDateTime),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId)
);

-- 加班申請表：compensationType 由員工申請時選擇要領加班費還是換補休；
-- compHours 是依勞基法第 32-1 條以工作時數 1:1 換算出的補休時數（僅 compensationType='comp' 時有意義），
-- 核准時才會真的開立補休額度（見 comp_time_grants）
CREATE TABLE IF NOT EXISTS overtime_applications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  date DATE NOT NULL,
  startTime TIME NOT NULL,
  endTime TIME NOT NULL,
  hours DECIMAL(4,1) NOT NULL,
  reason TEXT NOT NULL,
  onHoliday BOOLEAN DEFAULT FALSE,
  compensationType ENUM('pay', 'comp') NOT NULL DEFAULT 'pay',
  compHours DECIMAL(4,1) NULL,
  status ENUM('pending', 'approved', 'rejected', 'cancelled') DEFAULT 'pending',
  approver VARCHAR(255) NULL,
  reviewNote TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId)
);

-- 補休額度表：加班申請選擇換補休且核准後，依換算時數開立一筆額度，
-- deadline 為加班日起算 6 個月（比照勞基法函釋常見作法），到期未休完的部分
-- 由 HR 結算（settledAt/cashOutHours/cashOutAmount）折算加班費發放
CREATE TABLE IF NOT EXISTS comp_time_grants (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  overtimeApplicationId INT NOT NULL UNIQUE,
  hours DECIMAL(4,1) NOT NULL,
  usedHours DECIMAL(4,1) NOT NULL DEFAULT 0,
  deadline DATE NOT NULL,
  settledAt TIMESTAMP NULL,
  cashOutHours DECIMAL(4,1) NULL,
  cashOutAmount DECIMAL(10,0) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId),
  FOREIGN KEY (overtimeApplicationId) REFERENCES overtime_applications(id)
);

-- 補休使用紀錄：請假申請（假別為補休）核准時，依到期日由近到遠依序扣抵
-- comp_time_grants 額度，記錄扣了哪一筆、扣多少，取消核准時才能正確歸還
CREATE TABLE IF NOT EXISTS comp_time_usages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  grantId INT NOT NULL,
  leaveApplicationId INT NOT NULL,
  hours DECIMAL(4,1) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (grantId) REFERENCES comp_time_grants(id),
  FOREIGN KEY (leaveApplicationId) REFERENCES leave_applications(id)
);

-- 登入帳號表
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin', 'hr', 'manager', 'employee') DEFAULT 'employee',
  employee_id VARCHAR(50) NULL,
  active BOOLEAN DEFAULT TRUE,
  -- 首次登入（或密碼被重設為預設值）後必須先改密碼；員工預設密碼是員工編號，打卡要避免被冒用
  mustChangePassword BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (employee_id) REFERENCES employees(employeeId)
);

-- 系統通知設定：單一列（id 固定為 1），由「設定」頁面維護，取代舊版純環境變數設定
CREATE TABLE IF NOT EXISTS notification_settings (
  id INT PRIMARY KEY DEFAULT 1,
  channel ENUM('none', 'smtp', 'teams') DEFAULT 'none',
  smtp_host VARCHAR(255) NULL,
  smtp_port INT NULL,
  smtp_secure BOOLEAN DEFAULT FALSE,
  -- 公司自架郵件伺服器常見是自簽憑證或憑證鏈不完整，Node.js 驗證會噴
  -- 「unable to get local issuer certificate」導致寄信失敗；開啟這個選項會
  -- 略過憑證驗證（等同 nodemailer 的 tls.rejectUnauthorized = false）。
  -- 只建議在信任的內部網路環境使用，會降低對 SMTP 連線中間人攻擊的防護
  smtp_allow_self_signed_cert BOOLEAN NOT NULL DEFAULT FALSE,
  smtp_from VARCHAR(255) NULL,
  notification_to_emails VARCHAR(500) NULL,
  smtp_auth_method ENUM('basic', 'oauth2') DEFAULT 'basic',
  smtp_user VARCHAR(255) NULL,
  smtp_password VARCHAR(255) NULL,
  smtp_oauth_user VARCHAR(255) NULL,
  smtp_oauth_client_id VARCHAR(255) NULL,
  smtp_oauth_client_secret VARCHAR(255) NULL,
  smtp_oauth_refresh_token VARCHAR(500) NULL,
  teams_webhook_url VARCHAR(500) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 年資福利規則：由 HR 設定，例如「留任獎金：滿 3 年」「旅遊補助：滿 1 年起每年一次」
CREATE TABLE IF NOT EXISTS seniority_benefit_rules (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  type ENUM('travel_subsidy', 'retention_bonus', 'other') NOT NULL DEFAULT 'other',
  startYears INT NOT NULL,                   -- 第一次符合資格的年資（滿幾年）
  repeatEveryYears INT NULL,                 -- 之後每隔幾年再符合一次；NULL 表示僅一次
  amount DECIMAL(10,0) NULL,                 -- 參考金額，可留空
  remindDaysBefore INT NOT NULL DEFAULT 30,  -- 資格日前幾天開始提醒
  notifyHr BOOLEAN NOT NULL DEFAULT TRUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 年資福利紀錄：排程每找到一筆「員工 × 規則 × 資格日」就建立一筆，同時用來防止重複提醒，
-- 也是日後 HR 標記「已核發／略過」的待辦清單
CREATE TABLE IF NOT EXISTS seniority_benefit_records (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ruleId INT NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  eligibleDate DATE NOT NULL,
  status ENUM('pending', 'notified', 'paid', 'skipped') NOT NULL DEFAULT 'pending',
  notifiedAt DATETIME NULL,
  paidAt DATE NULL,
  paidAmount DECIMAL(10,0) NULL,
  notes TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_rule_employee_date (ruleId, employeeId, eligibleDate),
  FOREIGN KEY (ruleId) REFERENCES seniority_benefit_rules(id),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);

-- 節日福利規則：全公司同一天、全員同額。日期來源有兩種：
--   holiday_name：比對「假日行事曆（holidays）」的節日名稱關鍵字（如「端午」「中秋」），自動抓當年日期
--   manual：由 HR 每年手動填日期（如公司公告的開工日）
CREATE TABLE IF NOT EXISTS holiday_benefit_rules (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  dateSource ENUM('holiday_name', 'manual') NOT NULL DEFAULT 'holiday_name',
  holidayKeyword VARCHAR(100) NULL,          -- dateSource=holiday_name 時必填
  amount DECIMAL(10,0) NULL,                 -- 每人金額（全員同額）
  remindDaysBefore INT NOT NULL DEFAULT 14,  -- 節日／發放日前幾天提醒
  active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 節日福利年度紀錄：每條規則每年一筆（全公司批次，不是逐人），同時用來防止重複提醒
CREATE TABLE IF NOT EXISTS holiday_benefit_records (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ruleId INT NOT NULL,
  year INT NOT NULL,
  eventDate DATE NOT NULL,                   -- 節日或發放日
  status ENUM('pending', 'notified', 'paid', 'skipped') NOT NULL DEFAULT 'pending',
  headcount INT NULL,                        -- 提醒當下的在職人數
  estimatedTotal DECIMAL(12,0) NULL,         -- 預估總額 = 每人金額 × 在職人數
  notifiedAt DATETIME NULL,
  paidAt DATE NULL,
  paidAmount DECIMAL(12,0) NULL,             -- 實際核發總額
  notes TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_rule_year (ruleId, year),
  FOREIGN KEY (ruleId) REFERENCES holiday_benefit_rules(id)
);

-- 薪資異動歷史（僅 admin/hr 可見）：每次調薪或調整投保薪資一筆，employees.monthlySalary 為目前生效月薪的快取
CREATE TABLE IF NOT EXISTS employee_compensation (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  effectiveDate DATE NOT NULL,                  -- 生效日；同一員工同一天只能有一筆
  monthlySalary DECIMAL(10,0) NOT NULL,         -- 月薪
  laborInsuredSalary DECIMAL(10,0) NULL,        -- 勞保投保薪資
  healthInsuredSalary DECIMAL(10,0) NULL,       -- 健保投保薪資
  pensionWage DECIMAL(10,0) NULL,               -- 勞退月提繳工資
  voluntaryPensionRate DECIMAL(3,1) NULL,       -- 員工自願提繳率（%，0～6）
  healthDependents INT NULL,                    -- 健保眷屬人數
  notes TEXT NULL,
  changedBy VARCHAR(100) NULL,                  -- 最後異動者（登入帳號）
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_employee_effective (employeeId, effectiveDate),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);

-- 保險費率與負擔比例，每個項目依生效日保留歷史；系統不內建任何數字，全部由 HR 匯入
CREATE TABLE IF NOT EXISTS insurance_rates (
  id INT AUTO_INCREMENT PRIMARY KEY,
  effectiveDate DATE NOT NULL,
  rateKey VARCHAR(50) NOT NULL,
  value DECIMAL(10,4) NOT NULL,
  note VARCHAR(255) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_rate (effectiveDate, rateKey)
);

-- 投保薪資／提繳工資分級表：用來核對員工的投保薪資是否落在級距、有沒有低於月薪對應的級距
CREATE TABLE IF NOT EXISTS insurance_brackets (
  id INT AUTO_INCREMENT PRIMARY KEY,
  effectiveDate DATE NOT NULL,
  bracketType ENUM('labor', 'health', 'pension') NOT NULL,
  amount DECIMAL(10,0) NOT NULL,
  UNIQUE KEY uniq_bracket (effectiveDate, bracketType, amount)
);

-- 每月試算快照：草稿可重新產生，鎖定後凍結（之後調整費率或薪資都不會改動已鎖定的數字）
CREATE TABLE IF NOT EXISTS payroll_snapshots (
  id INT AUTO_INCREMENT PRIMARY KEY,
  month CHAR(7) NOT NULL UNIQUE,             -- YYYY-MM
  status ENUM('draft', 'locked') NOT NULL DEFAULT 'draft',
  ratesUsed TEXT NULL,                       -- 產生當下使用的費率（JSON），供日後稽核
  headcount INT NOT NULL DEFAULT 0,
  generatedAt DATETIME NULL,
  generatedBy VARCHAR(100) NULL,
  lockedAt DATETIME NULL,
  lockedBy VARCHAR(100) NULL,
  periodStart DATE NULL,                     -- 請假、加班的計薪區間
  periodEnd DATE NULL
);

CREATE TABLE IF NOT EXISTS payroll_snapshot_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  snapshotId INT NOT NULL,
  employeeId VARCHAR(50) NOT NULL,           -- 不設外鍵：員工日後離職或刪除，歷史快照仍要保留
  employeeName VARCHAR(255) NOT NULL,
  department VARCHAR(255) NULL,
  monthlySalary DECIMAL(10,0) NULL,
  laborInsured DECIMAL(10,0) NULL,
  healthInsured DECIMAL(10,0) NULL,
  pensionWage DECIMAL(10,0) NULL,
  voluntaryPensionRate DECIMAL(3,1) NULL,
  healthDependents INT NULL,
  laborEmployee DECIMAL(10,0) NULL,
  laborEmployer DECIMAL(10,0) NULL,
  healthEmployee DECIMAL(10,0) NULL,
  healthEmployer DECIMAL(10,0) NULL,
  pensionEmployer DECIMAL(10,0) NULL,
  pensionEmployee DECIMAL(10,0) NULL,
  overtimeHours DECIMAL(5,1) NULL,
  overtimePay DECIMAL(10,0) NULL,
  leaveDays DECIMAL(5,1) NULL,
  leaveDeduction DECIMAL(10,0) NULL,
  allowanceDays INT NULL,
  allowancePay DECIMAL(10,0) NULL,
  variableDetail TEXT NULL,                  -- 納入的加班／請假明細（JSON）
  warnings TEXT NULL,
  INDEX idx_snapshot (snapshotId),
  FOREIGN KEY (snapshotId) REFERENCES payroll_snapshots(id) ON DELETE CASCADE
);

-- 特休／補休調整異動記錄：誰在什麼時候調整了哪位員工的什麼（變更前後），只新增、不修改
CREATE TABLE IF NOT EXISTS leave_adjustment_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  employeeId VARCHAR(50) NOT NULL,           -- 不設外鍵：員工日後離職或刪除，異動記錄仍要保留
  employeeName VARCHAR(255) NULL,            -- 當時的姓名快照
  action VARCHAR(30) NOT NULL,               -- annual_used、annual_carried_in、annual_granted、annual_settle、comp_settle、sick_balance、grant_create、grant_delete
  refId INT NULL,                            -- 對應的特休週年期間／補休額度／核給紀錄 id
  beforeValue VARCHAR(255) NULL,
  afterValue VARCHAR(255) NULL,
  detail VARCHAR(500) NULL,
  actorUsername VARCHAR(100) NULL,
  actorRole VARCHAR(20) NULL,
  INDEX idx_employee (employeeId),
  INDEX idx_created (created_at)
);

-- 帳號與權限異動記錄：誰在什麼時候調整了哪個帳號的角色、啟用狀態或密碼，只新增、不修改
CREATE TABLE IF NOT EXISTS account_audit_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  targetUserId INT NULL,                     -- 不設外鍵：帳號日後被刪除，異動記錄仍要保留
  targetUsername VARCHAR(100) NULL,
  action VARCHAR(30) NOT NULL,               -- role_change、activate、deactivate、reset_password
  beforeValue VARCHAR(100) NULL,
  afterValue VARCHAR(100) NULL,
  actorUsername VARCHAR(100) NULL,
  INDEX idx_audit_created (created_at),
  INDEX idx_audit_target (targetUserId)
);

-- 系統操作紀錄：誰、什麼時候、從哪個 IP、做了什麼。只新增、不修改；超過保留期限（預設 2 年）自動清理
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actorUsername VARCHAR(100) NULL,
  actorRole VARCHAR(20) NULL,
  category VARCHAR(20) NOT NULL,
  action VARCHAR(150) NOT NULL,
  summary VARCHAR(500) NOT NULL,
  targetId VARCHAR(100) NULL,
  statusCode SMALLINT NULL,
  success BOOLEAN NOT NULL DEFAULT TRUE,
  ip VARCHAR(64) NULL,
  userAgent VARCHAR(255) NULL,
  INDEX idx_audit_created (created_at),
  INDEX idx_audit_actor (actorUsername),
  INDEX idx_audit_category (category)
);

-- 計薪設定（單一列 id=1）：底薪與勞健退按完整日曆月；只有請假、加班取「上月 (cutoffDay+1) 日 ~ 本月 cutoffDay 日」
-- 例如 cutoffDay=25，計算 10 月薪資時，請假、加班取 9/26 ~ 10/25。日薪＝月薪÷daysPerMonth，時薪＝日薪÷hoursPerDay
CREATE TABLE IF NOT EXISTS payroll_settings (
  id INT PRIMARY KEY DEFAULT 1,
  cutoffDay INT NOT NULL DEFAULT 25,
  daysPerMonth INT NOT NULL DEFAULT 30,
  hoursPerDay INT NOT NULL DEFAULT 8,
  defaultScheduleMode ENUM('fixed', 'rotating') NOT NULL DEFAULT 'fixed',
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
INSERT IGNORE INTO payroll_settings (id, cutoffDay, daysPerMonth, hoursPerDay) VALUES (1, 25, 30, 8);

-- 加班費倍率（依日別與累計加班時數分段，同一天的加班時數合併累計）。系統不內建倍率，
-- 由 HR 匯入 CSV 或載入「勞基法範本」後依公司規定修改
--   weekday：平日　rest_day：休息日（假日出勤且行事曆上沒有節日名稱）　holiday：國定假日（行事曆上有節日名稱）
CREATE TABLE IF NOT EXISTS overtime_pay_rules (
  id INT AUTO_INCREMENT PRIMARY KEY,
  dayType ENUM('weekday', 'rest_day', 'holiday') NOT NULL,
  fromHours DECIMAL(4,1) NOT NULL,
  toHours DECIMAL(4,1) NULL,                 -- NULL 表示沒有上限
  multiplier DECIMAL(5,3) NOT NULL
);

-- 各假別的請假扣薪比例：0＝不扣、0.5＝扣半薪、1＝全扣。未設定的假別在產生薪資時會報錯
CREATE TABLE IF NOT EXISTS leave_type_deductions (
  leaveTypeId INT PRIMARY KEY,
  deductRatio DECIMAL(4,2) NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (leaveTypeId) REFERENCES leave_types(id) ON DELETE CASCADE
);

-- 排班制假日津貼：排定在指定日別上班就額外給固定金額（公司福利，不能抵扣法定加班費）
CREATE TABLE IF NOT EXISTS shift_allowance_rules (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  weekdays VARCHAR(20) NOT NULL DEFAULT '',          -- 適用的星期（ISO：1=週一…7=週日，逗號分隔，例如 6,7）
  includeNationalHolidays BOOLEAN NOT NULL DEFAULT FALSE,  -- 行事曆上有節日名稱的日子也適用
  amount DECIMAL(10,0) NOT NULL,                     -- 每天金額
  requireAttendance BOOLEAN NOT NULL DEFAULT TRUE,   -- TRUE：必須實際有打卡出勤才給（請假、缺卡不給）
  active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 打卡設定（單一列 id=1）
--   ipAllowlist：允許打卡的 IPv4 位址或網段（CIDR），一行一個；空白表示不限制
--   deviceBinding：off 不檢查；flag 只標記異常；enforce 未核准的裝置不能打卡
CREATE TABLE IF NOT EXISTS attendance_settings (
  id INT PRIMARY KEY DEFAULT 1,
  defaultShiftStart TIME NOT NULL DEFAULT '09:00:00',
  defaultShiftEnd TIME NOT NULL DEFAULT '18:00:00',
  ipAllowlist TEXT NULL,
  deviceBinding ENUM('off', 'flag', 'enforce') NOT NULL DEFAULT 'enforce',
  maxDevicesPerEmployee INT NOT NULL DEFAULT 2,
  defaultBreakMinutes INT NOT NULL DEFAULT 60,
  autoApproveFirstDevice BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
INSERT IGNORE INTO attendance_settings (id) VALUES (1);

-- 打卡裝置：每個瀏覽器產生一組隨機識別碼（只存雜湊），登記在某位員工名下；一個識別碼只能屬於一位員工。
-- 這是瀏覽器層級的綁定（網頁拿不到硬體 MAC 位址），用來防止替別人打卡
CREATE TABLE IF NOT EXISTS punch_devices (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  tokenHash CHAR(64) NOT NULL UNIQUE,
  label VARCHAR(255) NULL,
  status ENUM('pending', 'approved', 'revoked') NOT NULL DEFAULT 'pending',
  firstSeenAt DATETIME NOT NULL,
  lastSeenAt DATETIME NOT NULL,
  lastIp VARCHAR(45) NULL,
  approvedBy VARCHAR(100) NULL,
  approvedAt DATETIME NULL,
  INDEX idx_device_employee (employeeId)
);

-- 打卡事件：時間一律取伺服器時間（台北時間），不信任用戶端。只新增不修改內容；
-- 更正時把原事件標記為作廢（保留原始紀錄與作廢原因），再視需要補登一筆 source='correction' 的事件。
-- 不設外鍵：員工日後離職或刪除，出勤紀錄依法仍須保存
CREATE TABLE IF NOT EXISTS punch_events (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  punchAt DATETIME NOT NULL,
  workDate DATE NOT NULL,
  type ENUM('in', 'out') NOT NULL,
  source ENUM('web', 'correction') NOT NULL DEFAULT 'web',
  ip VARCHAR(45) NULL,
  userAgent VARCHAR(255) NULL,
  deviceId INT NULL,
  flags VARCHAR(255) NULL,
  note VARCHAR(255) NULL,
  createdBy VARCHAR(100) NULL,
  status ENUM('valid', 'voided') NOT NULL DEFAULT 'valid',
  voidedBy VARCHAR(100) NULL,
  voidedAt DATETIME NULL,
  voidReason VARCHAR(255) NULL,
  INDEX idx_punch_employee_date (employeeId, workDate),
  INDEX idx_punch_at (punchAt)
);

-- 班別（例如早班 08:00-17:00、晚班 14:00-23:00）；下班時間早於上班時間表示跨夜班
CREATE TABLE IF NOT EXISTS shift_types (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(50) NOT NULL,
  shortName VARCHAR(4) NULL,                  -- 簡稱：顯示在班表格子裡，沒填就用名稱第一個字
  startTime TIME NOT NULL,
  endTime TIME NOT NULL,
  breakMinutes INT NOT NULL DEFAULT 60,       -- 休息時間（分鐘），不計入工時
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 月份班表：每人每天一列，上班（指派班別）或排休。
--   off 的 offType：rest_day 休息日、regular_off 例假日、national_holiday 平移後的國定假日
--   published：是否已發布給員工看（草稿也會被打卡與薪資計算使用，發布只影響員工能不能看到）
-- 沒有班表的員工與日期，固定制依預設班別與行事曆判斷
CREATE TABLE IF NOT EXISTS work_schedules (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  date DATE NOT NULL,
  kind ENUM('shift', 'off') NOT NULL,
  shiftTypeId INT NULL,
  offType ENUM('rest_day', 'regular_off', 'national_holiday') NULL,
  published BOOLEAN NOT NULL DEFAULT FALSE,
  updatedBy VARCHAR(100) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_schedule (employeeId, date),
  INDEX idx_schedule_date (date),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE,
  FOREIGN KEY (shiftTypeId) REFERENCES shift_types(id)
);

-- 補卡申請：員工提出、主管或 HR 核准後自動補登一筆打卡
CREATE TABLE IF NOT EXISTS punch_correction_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  workDate DATE NOT NULL,
  type ENUM('in', 'out') NOT NULL,
  requestedTime TIME NOT NULL,
  reason VARCHAR(255) NOT NULL,
  status ENUM('pending', 'approved', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending',
  reviewer VARCHAR(100) NULL,
  reviewNote VARCHAR(255) NULL,
  reviewedAt DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_pcr_employee (employeeId),
  INDEX idx_pcr_status (status)
);

-- 公出（外出洽公、出差）：核准期間不算缺卡，且當天可在允許網路以外打卡
CREATE TABLE IF NOT EXISTS outing_applications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  startDate DATE NOT NULL,
  endDate DATE NOT NULL,
  destination VARCHAR(255) NOT NULL,
  reason VARCHAR(255) NULL,
  status ENUM('pending', 'approved', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending',
  reviewer VARCHAR(100) NULL,
  reviewNote VARCHAR(255) NULL,
  reviewedAt DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_outing_employee (employeeId),
  INDEX idx_outing_status (status)
);

-- 缺卡異常：每天排程找出「該上班卻沒有完整打卡」的員工，記錄並通知 HR（同一天同一種異常只通知一次）
--   no_punch 完全沒打卡；missing_in 缺上班；missing_out 缺下班
CREATE TABLE IF NOT EXISTS punch_exceptions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  workDate DATE NOT NULL,
  kind ENUM('no_punch', 'missing_in', 'missing_out') NOT NULL,
  detectedAt DATETIME NOT NULL,
  UNIQUE KEY uniq_exception (employeeId, workDate, kind),
  INDEX idx_exception_date (workDate)
);

-- 被擋下的打卡嘗試（IP 不符、裝置未核准等）：只記錄不影響打卡，供異常統計評估是否需要更強的防護
CREATE TABLE IF NOT EXISTS punch_rejections (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NULL,
  attemptedAt DATETIME NOT NULL,
  type VARCHAR(10) NULL,                  -- 嘗試的是上班（in）還是下班（out）
  code VARCHAR(30) NOT NULL,              -- IP_BLOCKED、DEVICE_OTHER、DEVICE_PENDING、DEVICE_REVOKED、DEVICE_LIMIT、DEVICE_MISSING、ALREADY_IN、NOT_IN、TOO_FAST…
  ip VARCHAR(45) NULL,
  deviceLabel VARCHAR(255) NULL,
  INDEX idx_rej_at (attemptedAt),
  INDEX idx_rej_employee (employeeId)
);

-- 範例假別類型（可依需求刪減）
INSERT INTO leave_types (name, code, unit, needProof, affectAttendance, isPaid, maxDays, advanceApply, canSplit) VALUES
('特休', 'AL', '天', FALSE, FALSE, TRUE, '依年資', '3天', TRUE),
('事假', 'PL', '小時', FALSE, TRUE, FALSE, '14天', '3天', TRUE),
('病假', 'SL', '天', TRUE, FALSE, FALSE, '30天', '當天', TRUE),
('生理假', 'MSL', '天', FALSE, FALSE, FALSE, '每月1日，全年前3日不併入病假計算（依性別工作平等法第14條，皆為半薪）', '當天', TRUE),
('婚假', 'ML', '天', TRUE, FALSE, TRUE, '8天', '7天', FALSE),
('公假', 'OL', '天', TRUE, FALSE, TRUE, '依需求', '3天', TRUE),
('喪假', 'BL', '天', TRUE, FALSE, TRUE, '依親屬關係', '當天', TRUE),
('補休', 'COMP', '小時', FALSE, FALSE, TRUE, '依補休餘額', '當天', TRUE);

-- 外觀設定：自訂瀏覽器分頁圖示與標題（未設定時沿用預設）
CREATE TABLE IF NOT EXISTS branding_settings (
  id INT PRIMARY KEY DEFAULT 1,
  faviconData MEDIUMBLOB NULL,
  faviconType VARCHAR(50) NULL,
  siteTitle VARCHAR(100) NULL, -- 自訂分頁標題；NULL＝沿用預設
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
INSERT IGNORE INTO branding_settings (id) VALUES (1);

-- 簽核設定：最終簽核者（管理員與主管的申請由最終簽核者審核）
CREATE TABLE IF NOT EXISTS approval_settings (
  id TINYINT PRIMARY KEY,
  generalManagerEmployeeId VARCHAR(50) NULL,
  updatedBy VARCHAR(100) NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 備份設定與狀態（NAS 的 SMB 上傳）
CREATE TABLE IF NOT EXISTS backup_settings (
  id TINYINT PRIMARY KEY,
  smbEnabled BOOLEAN NOT NULL DEFAULT FALSE,
  smbHost VARCHAR(255) NULL,
  smbShare VARCHAR(80) NULL,
  smbFolder VARCHAR(255) NULL,
  smbUsername VARCHAR(100) NULL,
  smbPassword VARCHAR(255) NULL,
  smbDomain VARCHAR(100) NULL,
  remoteKeepDays INT NOT NULL DEFAULT 90,
  requestedAction VARCHAR(10) NULL,
  requestedAt DATETIME(3) NULL,
  lastBackupAt DATETIME NULL, lastBackupOk BOOLEAN NULL, lastBackupMessage VARCHAR(500) NULL,
  lastUploadAt DATETIME NULL, lastUploadOk BOOLEAN NULL, lastUploadMessage VARCHAR(500) NULL,
  lastTestAt DATETIME NULL, lastTestOk BOOLEAN NULL, lastTestMessage VARCHAR(500) NULL,
  heartbeatAt DATETIME NULL,
  updatedBy VARCHAR(100) NULL
);
INSERT IGNORE INTO backup_settings (id) VALUES (1);

-- 代理簽核、逾期提醒、個人通知
ALTER TABLE approval_settings ADD COLUMN IF NOT EXISTS deputyEmployeeId VARCHAR(50) NULL;
ALTER TABLE approval_settings ADD COLUMN IF NOT EXISTS deputyFrom DATE NULL;
ALTER TABLE approval_settings ADD COLUMN IF NOT EXISTS deputyTo DATE NULL;
ALTER TABLE approval_settings ADD COLUMN IF NOT EXISTS reminderDays INT NOT NULL DEFAULT 3;
ALTER TABLE approval_settings ADD COLUMN IF NOT EXISTS lastReminderDate DATE NULL;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS notify_individuals BOOLEAN NOT NULL DEFAULT FALSE;

-- 操作紀錄第二階段：修改前後明細與歷程查詢
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS entityType VARCHAR(40) NULL;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS entityId VARCHAR(100) NULL;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS employeeId VARCHAR(50) NULL;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS changes MEDIUMTEXT NULL;
ALTER TABLE audit_logs ADD INDEX IF NOT EXISTS idx_audit_entity (entityType, entityId);
ALTER TABLE audit_logs ADD INDEX IF NOT EXISTS idx_audit_employee (employeeId);

-- 直屬主管與可自訂的多層簽核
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

-- 試算可選擇人員：記錄當時符合條件的人數
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS eligibleCount INT NULL;

-- 津貼規則的適用對象（既有規則維持只給排班制）
ALTER TABLE shift_allowance_rules ADD COLUMN IF NOT EXISTS appliesTo VARCHAR(10) NOT NULL DEFAULT 'rotating';

-- 固定津貼項目（例如自備筆電補助）與試算明細的固定津貼合計
ALTER TABLE employee_compensation ADD COLUMN IF NOT EXISTS fixedItems TEXT NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS fixedAllowance DECIMAL(10,0) NULL;

-- 遲到扣薪設定、每月一次性加扣項、遲到時數人工覆寫，以及試算明細新欄位
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS lateEnabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS lateGraceMinutes INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS payroll_adjustments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  month CHAR(7) NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  kind ENUM('add', 'deduct') NOT NULL,
  name VARCHAR(100) NOT NULL,
  amount DECIMAL(10,0) NOT NULL,
  note VARCHAR(255) NULL,
  createdBy VARCHAR(100) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_adjust_month (month),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payroll_late_overrides (
  month CHAR(7) NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  hours DECIMAL(6,2) NOT NULL,
  note VARCHAR(255) NULL,
  updatedBy VARCHAR(100) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (month, employeeId),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);

ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS lateHours DECIMAL(6,2) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS lateDeduction DECIMAL(10,0) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS adjustmentAdd DECIMAL(10,0) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS adjustmentDeduct DECIMAL(10,0) NULL;

-- 月薪中的免稅伙食費與申報薪資所需欄位
ALTER TABLE employee_compensation ADD COLUMN IF NOT EXISTS mealExempt DECIMAL(10,0) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS mealExempt DECIMAL(10,0) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS fixedTaxable DECIMAL(10,0) NULL;

-- 到職／離職月份按天折算
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS prorateLabor BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS prorateHealth BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS prorateRetirement BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS serviceDays INT NULL;

-- 時薪制員工
ALTER TABLE employee_compensation ADD COLUMN IF NOT EXISTS payType VARCHAR(10) NOT NULL DEFAULT 'monthly';
ALTER TABLE employee_compensation ADD COLUMN IF NOT EXISTS hourlyRate DECIMAL(8,2) NULL;

CREATE TABLE IF NOT EXISTS payroll_work_hours (
  month CHAR(7) NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  hours DECIMAL(7,3) NOT NULL,
  note VARCHAR(255) NULL,
  updatedBy VARCHAR(100) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (month, employeeId),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);

ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS payType VARCHAR(10) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS workHours DECIMAL(7,3) NULL;
ALTER TABLE payroll_snapshot_items ADD COLUMN IF NOT EXISTS hourlyRate DECIMAL(8,2) NULL;

-- 本月輸入表的欄位
CREATE TABLE IF NOT EXISTS payroll_adjustment_columns (
  month CHAR(7) NOT NULL,
  kind ENUM('add', 'deduct') NOT NULL,
  name VARCHAR(100) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (month, kind, name)
);

-- 外部系統（外勤筋斗雲）與本系統並存：員工改用系統的「啟用日」、請假加班的來源標記、匯入紀錄
ALTER TABLE employees ADD COLUMN IF NOT EXISTS attendanceSourceSince DATE NULL;
ALTER TABLE leave_applications ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'system';
ALTER TABLE overtime_applications ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'system';

CREATE TABLE IF NOT EXISTS import_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  kind VARCHAR(20) NOT NULL,
  fileName VARCHAR(255) NULL,
  actor VARCHAR(100) NULL,
  total INT NOT NULL DEFAULT 0,
  imported INT NOT NULL DEFAULT 0,
  skipped INT NOT NULL DEFAULT 0,
  summary TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_import_created (created_at)
);

-- 請假天數與加班時數的精度（外部系統以小時計）
ALTER TABLE leave_applications MODIFY COLUMN days DECIMAL(6,3) NOT NULL;
ALTER TABLE leave_periods MODIFY COLUMN usedDays DECIMAL(6,3) NOT NULL DEFAULT 0;
ALTER TABLE leave_grants MODIFY COLUMN usedDays DECIMAL(6,3) NOT NULL DEFAULT 0;
-- 加班時數外部認定可能是 0.75 這類兩位小數
ALTER TABLE overtime_applications MODIFY COLUMN hours DECIMAL(5,2) NOT NULL;
ALTER TABLE overtime_applications MODIFY COLUMN compHours DECIMAL(5,2) NULL;

-- 病假天數改為三位小數
ALTER TABLE leave_balances MODIFY COLUMN sickLeave DECIMAL(6,3) NOT NULL DEFAULT 30;
ALTER TABLE leave_balances MODIFY COLUMN sickLeaveUsed DECIMAL(6,3) NOT NULL DEFAULT 0;

-- 假別每年上限
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS annualLimitDays DECIMAL(6,1) NULL;
UPDATE leave_types SET annualLimitDays = 14 WHERE code = 'PL' AND annualLimitDays IS NULL;
UPDATE leave_types SET annualLimitDays = 30 WHERE code = 'SL' AND annualLimitDays IS NULL;
UPDATE leave_types SET annualLimitDays = 12 WHERE code = 'MSL' AND annualLimitDays IS NULL;
UPDATE leave_types SET annualLimitDays = 8 WHERE code = 'ML' AND annualLimitDays IS NULL;

-- 病假已用天數改為即時計算
ALTER TABLE leave_balances ADD COLUMN IF NOT EXISTS sickLeaveBase DECIMAL(6,3) NOT NULL DEFAULT 0;
ALTER TABLE leave_balances ADD COLUMN IF NOT EXISTS sickLeaveBaseYear SMALLINT NULL;
-- 保留目前顯示的數字：基準＝目前已存的已用天數 － 今年已核准病假合計（不小於 0）。已用＝合計＋基準＝兩者較大者，數字不會突然改變
UPDATE leave_balances lb SET
  sickLeaveBase = GREATEST(0, lb.sickLeaveUsed - COALESCE((SELECT SUM(la.days) FROM leave_applications la JOIN leave_types lt ON lt.id = la.leaveTypeId
    WHERE la.employeeId = lb.employeeId AND lt.code = 'SL' AND la.status = 'approved' AND YEAR(la.startDate) = YEAR(CURDATE())), 0)),
  sickLeaveBaseYear = YEAR(CURDATE())
WHERE lb.sickLeaveUsed > 0 AND lb.sickLeaveBaseYear IS NULL;

-- 考勤紀錄手動修改
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS manualEdited BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS editedBy VARCHAR(100) NULL;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS editedAt TIMESTAMP NULL;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS editReason VARCHAR(255) NULL;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS originalSnapshot TEXT NULL;

-- 時薪人員工時
ALTER TABLE employee_compensation ADD COLUMN IF NOT EXISTS hourlyMode VARCHAR(10) NOT NULL DEFAULT 'flex';
ALTER TABLE employee_compensation ADD COLUMN IF NOT EXISTS hourlyBreakMinutes INT NOT NULL DEFAULT 0;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS workMinutesOverride INT NULL;

-- 遲到早退寬限規則與打卡地點
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS clockInLocation VARCHAR(255) NULL;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS clockOutLocation VARCHAR(255) NULL;

CREATE TABLE IF NOT EXISTS late_grace_rules (
  id INT AUTO_INCREMENT PRIMARY KEY,
  keyword VARCHAR(100) NOT NULL,           -- 考勤地點名稱包含這串字就符合
  graceMinutes INT NOT NULL DEFAULT 0,     -- 指定的寬限分鐘
  exempt BOOLEAN NOT NULL DEFAULT FALSE,   -- 不算遲到、早退（優先於寬限分鐘）
  priority INT NOT NULL DEFAULT 100,       -- 數字小的先比對，符合就採用
  active BOOLEAN NOT NULL DEFAULT TRUE,
  note VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 年資福利階梯金額
ALTER TABLE seniority_benefit_rules ADD COLUMN IF NOT EXISTS tiers TEXT NULL;
ALTER TABLE seniority_benefit_rules ADD COLUMN IF NOT EXISTS tierRepeatEveryYears INT NULL;
ALTER TABLE seniority_benefit_rules ADD COLUMN IF NOT EXISTS tierRepeatAmount DECIMAL(10,0) NULL;
ALTER TABLE seniority_benefit_records ADD COLUMN IF NOT EXISTS referenceAmount DECIMAL(10,0) NULL;

-- 年資福利分期與配套說明
ALTER TABLE seniority_benefit_records ADD COLUMN IF NOT EXISTS tierYears INT NULL;
ALTER TABLE seniority_benefit_records ADD COLUMN IF NOT EXISTS installmentNo INT NOT NULL DEFAULT 1;
ALTER TABLE seniority_benefit_records ADD COLUMN IF NOT EXISTS installmentTotal INT NOT NULL DEFAULT 1;
ALTER TABLE seniority_benefit_records ADD COLUMN IF NOT EXISTS tierNote VARCHAR(255) NULL;

-- 節日福利年資階梯與固定月日提醒
ALTER TABLE holiday_benefit_rules MODIFY COLUMN dateSource ENUM('holiday_name', 'manual', 'fixed') NOT NULL DEFAULT 'holiday_name';
ALTER TABLE holiday_benefit_rules ADD COLUMN IF NOT EXISTS tiers TEXT NULL;
ALTER TABLE holiday_benefit_rules ADD COLUMN IF NOT EXISTS fixedMonth INT NULL;
ALTER TABLE holiday_benefit_rules ADD COLUMN IF NOT EXISTS fixedDay INT NULL;
ALTER TABLE holiday_benefit_records ADD COLUMN IF NOT EXISTS breakdown TEXT NULL;

-- 薪資覆核流程
ALTER TABLE payroll_snapshots MODIFY COLUMN status ENUM('draft', 'pending_review', 'locked') NOT NULL DEFAULT 'draft';
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS submittedBy VARCHAR(100) NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS submittedAt DATETIME NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS reviewedBy VARCHAR(100) NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS reviewedAt DATETIME NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS reviewNote VARCHAR(255) NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS returnedBy VARCHAR(100) NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS returnedAt DATETIME NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS returnNote VARCHAR(255) NULL;

CREATE TABLE IF NOT EXISTS payroll_review_settings (
  id INT PRIMARY KEY,
  reviewerEmployeeIds TEXT NULL,   -- JSON：指定的覆核人員（員工編號），空代表不需覆核、可直接鎖定
  signLabels TEXT NULL,            -- JSON：列印簽核欄的名稱
  companyName VARCHAR(100) NULL    -- 列印抬頭的公司名稱，空白則用網站標題
);

-- 特休導入前已休基準
ALTER TABLE leave_periods ADD COLUMN IF NOT EXISTS usedBaseDays DECIMAL(6,3) NOT NULL DEFAULT 0;

-- 上期遞延支援小時
ALTER TABLE leave_periods MODIFY COLUMN carriedInDays DECIMAL(6,3) NOT NULL DEFAULT 0;

-- 假別核給支援小時
ALTER TABLE leave_grants MODIFY COLUMN totalDays DECIMAL(6,3) NOT NULL;

-- 其他假別導入前已休基準
CREATE TABLE IF NOT EXISTS leave_used_base (
  employeeId VARCHAR(50) NOT NULL,
  leaveTypeId INT NOT NULL,
  year SMALLINT NOT NULL,
  baseDays DECIMAL(6,3) NOT NULL DEFAULT 0,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (employeeId, leaveTypeId, year)
);

-- 散步假
INSERT IGNORE INTO leave_types (name, code, unit, needProof, affectAttendance, isPaid, maxDays, advanceApply, canSplit)
VALUES ('散步假', 'WALK', '天', TRUE, FALSE, TRUE, '依核給', '當天', TRUE);
INSERT IGNORE INTO leave_type_deductions (leaveTypeId, deductRatio) SELECT id, 0 FROM leave_types WHERE code = 'WALK';

-- 補休手動核給
ALTER TABLE comp_time_grants MODIFY COLUMN overtimeApplicationId INT NULL;
ALTER TABLE comp_time_grants ADD COLUMN IF NOT EXISTS note VARCHAR(255) NULL;
ALTER TABLE comp_time_grants ADD COLUMN IF NOT EXISTS createdBy VARCHAR(100) NULL;

-- 寬限：辦公室與外出打卡
-- 沒填辦公室關鍵字＝不啟用；打卡地點空白一律視為辦公室（沿用預設寬限）
CREATE TABLE IF NOT EXISTS late_grace_settings (
  id INT PRIMARY KEY,
  officeKeywords TEXT NULL,                    -- JSON：辦公室地點關鍵字（含任一個就是辦公室）
  offsiteExempt BOOLEAN NOT NULL DEFAULT TRUE, -- 外出打卡不算遲到、早退
  offsiteGraceMinutes INT NOT NULL DEFAULT 0   -- 不是「不算」時，外出打卡的寬限分鐘
);

-- 每小時工資額進位方式
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS hourlyRounding VARCHAR(10) NOT NULL DEFAULT 'none';

-- 每月考勤確認
CREATE TABLE IF NOT EXISTS attendance_explanations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  date DATE NOT NULL,
  category VARCHAR(30) NOT NULL,                        -- forgot、outing、traffic、system、other
  reason VARCHAR(255) NOT NULL,
  status ENUM('pending', 'accepted', 'returned') NOT NULL DEFAULT 'pending',
  decision ENUM('exempt', 'counted') NULL,              -- 核對結果：exempt＝免計遲到早退，counted＝說明收下但仍照規則計算
  reviewNote VARCHAR(255) NULL,
  submittedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewedBy VARCHAR(100) NULL,
  reviewedAt DATETIME NULL,
  UNIQUE KEY uq_emp_date (employeeId, date)
);

CREATE TABLE IF NOT EXISTS attendance_confirmations (
  employeeId VARCHAR(50) NOT NULL,
  month CHAR(7) NOT NULL,                               -- 日曆月 YYYY-MM
  status ENUM('confirmed', 'verified') NOT NULL,
  confirmedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verifiedBy VARCHAR(100) NULL,
  verifiedAt DATETIME NULL,
  PRIMARY KEY (employeeId, month)
);

CREATE TABLE IF NOT EXISTS attendance_confirm_settings (
  id INT PRIMARY KEY,
  deadlineDays INT NOT NULL DEFAULT 3,                  -- 月底後幾天內要確認完
  lastRemindedOn DATE NULL                              -- 排程提醒最後執行的日期，避免重啟後同一天重複寄
);

-- 員工更正打卡申請
CREATE TABLE IF NOT EXISTS attendance_corrections (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  date DATE NOT NULL,
  clockIn TIME NULL,                       -- 申請改成的上班時間，空＝不改
  clockOut TIME NULL,
  reason VARCHAR(255) NOT NULL,
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  reviewNote VARCHAR(255) NULL,
  reviewedBy VARCHAR(100) NULL,
  reviewedAt DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_emp_date (employeeId, date)
);

-- 出勤來源：免打卡
ALTER TABLE employees MODIFY COLUMN attendanceSource ENUM('import', 'system', 'none') NOT NULL DEFAULT 'import';

-- 不列入薪資計算
ALTER TABLE employees ADD COLUMN IF NOT EXISTS excludeFromPayroll BOOLEAN NOT NULL DEFAULT FALSE;

-- 值班津貼計算區間
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS allowancePeriod VARCHAR(12) NOT NULL DEFAULT 'payPeriod';

-- 假別分類
ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS category VARCHAR(12) NOT NULL DEFAULT 'other';
UPDATE leave_types SET category = 'statutory' WHERE code IN ('AL', 'PL', 'SL', 'MSL', 'ML', 'OL', 'BL') AND category = 'other';
UPDATE leave_types SET category = 'comp' WHERE code = 'COMP' AND category = 'other';
UPDATE leave_types SET category = 'company' WHERE code = 'WALK' AND category = 'other';

-- 薪資單
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS publishedAt DATETIME NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS publishedBy VARCHAR(100) NULL;
ALTER TABLE payroll_snapshots ADD COLUMN IF NOT EXISTS payDate DATE NULL;

CREATE TABLE IF NOT EXISTS payslip_views (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  month CHAR(7) NOT NULL,
  viewedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_view (month, employeeId)
);

-- 人資代為完成考勤確認
ALTER TABLE attendance_confirmations ADD COLUMN IF NOT EXISTS byHr BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE attendance_confirmations ADD COLUMN IF NOT EXISTS note VARCHAR(255) NULL;

-- 使用者每天的使用紀錄（今日使用者）
CREATE TABLE IF NOT EXISTS user_activity (
  userId INT NOT NULL,
  day DATE NOT NULL,
  username VARCHAR(100) NOT NULL,
  role VARCHAR(20) NULL,
  firstSeenAt DATETIME NOT NULL,
  lastSeenAt DATETIME NOT NULL,
  lastIp VARCHAR(64) NULL,
  via VARCHAR(10) NULL,
  PRIMARY KEY (userId, day),
  INDEX idx_user_activity_day (day)
);

-- 以 email 寄送加密 PDF 薪資單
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

-- 門禁（刷卡設備）考勤匯入
ALTER TABLE employees MODIFY COLUMN attendanceSource ENUM('import', 'system', 'none', 'door') NOT NULL DEFAULT 'import';
ALTER TABLE attendance_records MODIFY COLUMN source ENUM('import', 'system', 'door') NOT NULL DEFAULT 'import';

CREATE TABLE IF NOT EXISTS door_punches (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  punchedAt DATETIME NOT NULL,
  door VARCHAR(100) NULL,
  importId INT NULL,
  UNIQUE KEY uniq_door_punch (employeeId, punchedAt),
  INDEX idx_door_import (importId)
);

CREATE TABLE IF NOT EXISTS door_aliases (
  id INT AUTO_INCREMENT PRIMARY KEY,
  externalId VARCHAR(100) NOT NULL,
  externalName VARCHAR(100) NOT NULL DEFAULT '',
  employeeId VARCHAR(50) NOT NULL,
  createdBy VARCHAR(100) NULL,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_door_alias (externalId, externalName)
);

CREATE TABLE IF NOT EXISTS door_import_settings (
  id TINYINT PRIMARY KEY,
  mapping TEXT NULL,
  rules TEXT NULL,
  updatedBy VARCHAR(100) NULL,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
INSERT IGNORE INTO door_import_settings (id) VALUES (1);

-- 彈性工時（指定人員）
CREATE TABLE IF NOT EXISTS flex_work_settings (
  id TINYINT PRIMARY KEY,
  earliest TIME NOT NULL DEFAULT '08:00:00',
  latest TIME NOT NULL DEFAULT '10:00:00',
  requiredMinutes INT NOT NULL DEFAULT 480,
  breakMinutes INT NOT NULL DEFAULT 90,
  updatedBy VARCHAR(100) NULL,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
INSERT IGNORE INTO flex_work_settings (id) VALUES (1);
ALTER TABLE employees ADD COLUMN IF NOT EXISTS flexTime BOOLEAN NOT NULL DEFAULT FALSE;

-- 登入簡稱（密碼登入可用簡稱代替完整 Email）
ALTER TABLE users ADD COLUMN IF NOT EXISTS loginAlias VARCHAR(30) NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_users_login_alias ON users (loginAlias);

-- 合約與證照到期提醒：每份文件（定期契約、試用期、工作證、專業證照、其他）一列，有到期日與提前提醒天數，可附檔。
-- 只有人資與管理員能看與改（附件可能含身分證件類資料）。remindedAt／expiredNotifiedAt 是每日排程的防重複標記。
CREATE TABLE IF NOT EXISTS employee_documents (
  id INT AUTO_INCREMENT PRIMARY KEY,
  employeeId VARCHAR(50) NOT NULL,
  docType VARCHAR(20) NOT NULL,                 -- contract / probation / work_permit / license / other
  title VARCHAR(100) NOT NULL,
  startDate DATE NULL,
  endDate DATE NOT NULL,                        -- 到期日
  remindDaysBefore INT NOT NULL DEFAULT 30,
  notifyEmployee BOOLEAN NOT NULL DEFAULT FALSE, -- 同時寄給員工本人（需開啟個人通知）
  attachment VARCHAR(255) NULL,
  attachmentName VARCHAR(255) NULL,
  notes VARCHAR(500) NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'active', -- active / done（已處理：續約、換證、不再需要）
  resolvedAt DATETIME NULL,
  resolvedBy VARCHAR(100) NULL,
  resolveNote VARCHAR(255) NULL,
  remindedAt DATETIME NULL,
  expiredNotifiedAt DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_doc_due (status, endDate),
  KEY idx_doc_employee (employeeId),
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);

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

-- 績效獎金（季獎金）：每季一張獎金表＝獎金池總額＋每人的績效評比（比例或分數）＋額外獎勵。
-- 草稿時即時試算；核定後金額凍結，並把每人金額寫進「發放月份」的薪資加項（payroll_adjustments），隨該月薪資發放。
-- 評比通常來自績效評比系統匯出的「獎金分配比例」，也可以手動填。只有人資與管理員能用。
CREATE TABLE IF NOT EXISTS bonus_sheets (
  id INT AUTO_INCREMENT PRIMARY KEY,
  year INT NOT NULL,
  quarter TINYINT NOT NULL,                      -- 1～4
  payoutMonth CHAR(7) NOT NULL,                  -- 隨哪個月的薪資發放（YYYY-MM）
  poolAmount DECIMAL(12,0) NOT NULL DEFAULT 0,   -- 獎金池總額
  redistribute BOOLEAN NOT NULL DEFAULT TRUE,    -- 不發放者的比例重新分配給其他人；關閉則保留不發
  note VARCHAR(500) NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'draft',   -- draft / approved
  approvedBy VARCHAR(100) NULL,
  approvedAt DATETIME NULL,
  createdBy VARCHAR(100) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_bonus_period (year, quarter)
);
CREATE TABLE IF NOT EXISTS bonus_rows (
  id INT AUTO_INCREMENT PRIMARY KEY,
  sheetId INT NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  ratio DECIMAL(10,4) NULL,                      -- 績效評比（比例或分數，只看彼此的比值）
  extraAmount DECIMAL(10,0) NOT NULL DEFAULT 0,  -- 額外獎勵（特殊任務或重要工作表現優異）
  extraNote VARCHAR(255) NULL,
  excluded BOOLEAN NOT NULL DEFAULT FALSE,       -- 人資手動設為不發
  excludeReason VARCHAR(255) NULL,
  baseAmount DECIMAL(10,0) NULL,                 -- 核定時凍結的分配金額
  finalAmount DECIMAL(10,0) NULL,                -- 核定時凍結的發放金額（分配＋額外）
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_bonus_row (sheetId, employeeId),
  FOREIGN KEY (sheetId) REFERENCES bonus_sheets(id) ON DELETE CASCADE,
  FOREIGN KEY (employeeId) REFERENCES employees(employeeId) ON DELETE CASCADE
);

-- 績效獎金核定簽核（081）
ALTER TABLE bonus_sheets MODIFY COLUMN status VARCHAR(20) NOT NULL DEFAULT 'draft';
ALTER TABLE bonus_sheets ADD COLUMN IF NOT EXISTS submittedBy VARCHAR(100) NULL;
ALTER TABLE bonus_sheets ADD COLUMN IF NOT EXISTS submittedAt DATETIME NULL;
ALTER TABLE bonus_sheets ADD COLUMN IF NOT EXISTS returnedBy VARCHAR(100) NULL;
ALTER TABLE bonus_sheets ADD COLUMN IF NOT EXISTS returnedAt DATETIME NULL;
ALTER TABLE bonus_sheets ADD COLUMN IF NOT EXISTS returnNote VARCHAR(255) NULL;
ALTER TABLE bonus_sheets ADD COLUMN IF NOT EXISTS reviewNote VARCHAR(255) NULL;

-- 系統狀態（082）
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

-- 考勤確認基準（083）
ALTER TABLE attendance_confirm_settings ADD COLUMN IF NOT EXISTS basis VARCHAR(12) NOT NULL DEFAULT 'calendar';
ALTER TABLE attendance_confirm_settings ADD COLUMN IF NOT EXISTS payPeriodFrom CHAR(7) NULL;

-- 異常說明選項與更正打卡開關（084）
CREATE TABLE IF NOT EXISTS attendance_explanation_options (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(30) NOT NULL,
  labelZh VARCHAR(60) NOT NULL,
  labelEn VARCHAR(60) NULL,
  labelJa VARCHAR(60) NULL,
  requireReason BOOLEAN NOT NULL DEFAULT TRUE,
  appliesLate BOOLEAN NOT NULL DEFAULT TRUE,
  appliesEarly BOOLEAN NOT NULL DEFAULT TRUE,
  appliesMissing BOOLEAN NOT NULL DEFAULT TRUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sortOrder INT NOT NULL DEFAULT 0,
  isBuiltin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_explanation_option_code (code)
);
INSERT IGNORE INTO attendance_explanation_options (code, labelZh, labelEn, labelJa, sortOrder, isBuiltin) VALUES
  ('forgot', '忘記打卡', 'Forgot to punch', '打刻忘れ', 10, TRUE),
  ('outing', '外出洽公', 'Business outing', '外出・訪問', 20, TRUE),
  ('traffic', '交通延誤', 'Traffic delay', '交通遅延', 30, TRUE),
  ('system', '系統或設備問題', 'System or device problem', 'システム・機器の不具合', 40, TRUE),
  ('other', '其他', 'Other', 'その他', 50, TRUE);

-- 更正打卡申請可以啟用或停用（預設啟用）；停用時員工看到的提示語可自訂（空白用預設）
ALTER TABLE attendance_confirm_settings ADD COLUMN IF NOT EXISTS correctionEnabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE attendance_confirm_settings ADD COLUMN IF NOT EXISTS correctionDisabledNote VARCHAR(200) NULL;

-- 「幾點後到班需補請假」（見 migrations/085_must_leave.sql）
ALTER TABLE late_grace_settings ADD COLUMN IF NOT EXISTS mustLeaveEnabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE late_grace_settings ADD COLUMN IF NOT EXISTS mustLeaveAfter VARCHAR(5) NOT NULL DEFAULT '10:00';
ALTER TABLE late_grace_settings ADD COLUMN IF NOT EXISTS mustLeaveMode VARCHAR(10) NOT NULL DEFAULT 'abnormal';

-- 整天沒打卡自動補的開關（見 migrations/086_no_punch_auto.sql）
ALTER TABLE late_grace_settings ADD COLUMN IF NOT EXISTS noPunchAutoFill BOOLEAN NOT NULL DEFAULT FALSE;

-- 郵件寄送方式：Microsoft 365（Graph）（見 migrations/087_graph_mail.sql）
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS mail_provider VARCHAR(10) NOT NULL DEFAULT 'smtp';
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS graph_tenant_id VARCHAR(100) NULL;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS graph_client_id VARCHAR(100) NULL;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS graph_client_secret VARCHAR(255) NULL;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS graph_sender VARCHAR(255) NULL;

-- 外勤筋斗雲 API 連線設定（見 migrations/088_sjdc_cloud.sql）
CREATE TABLE IF NOT EXISTS sjdc_cloud_settings (
  id INT PRIMARY KEY DEFAULT 1,
  website VARCHAR(255) NULL,
  apikey VARCHAR(255) NULL,
  userid VARCHAR(100) NULL,
  password VARCHAR(255) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 權限對照表的收回設定（見 migrations/089_permission_overrides.sql）
CREATE TABLE IF NOT EXISTS permission_overrides (
  itemKey VARCHAR(80) NOT NULL,
  role VARCHAR(20) NOT NULL,
  updatedBy VARCHAR(100) NULL,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (itemKey, role)
);

-- 登入方式設定（見 migrations/090_login_settings.sql）
CREATE TABLE IF NOT EXISTS login_settings (
  id INT PRIMARY KEY DEFAULT 1,
  ssoOnly BOOLEAN NOT NULL DEFAULT FALSE,
  updatedBy VARCHAR(100) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- 班表同步到筋斗雲（見 migrations/091_sjdc_schedule.sql）
-- 班表同步到外勤筋斗雲：人資系統為主，發布時單向推送（import_AtdSchedule）。預設關閉。
-- shiftMap：{ "<班別編號>": "筋斗雲班別名稱" }，沒有指定的班別用 defaultClass；offNames：休息日／例假日／國定假日在筋斗雲的假日類型名稱。
CREATE TABLE IF NOT EXISTS sjdc_schedule_settings (
  id INT PRIMARY KEY DEFAULT 1,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  autoOnPublish BOOLEAN NOT NULL DEFAULT FALSE,
  defaultClass VARCHAR(50) NOT NULL DEFAULT '正常班',
  shiftMap TEXT NULL,
  offNames TEXT NULL,
  quotaCap INT NOT NULL DEFAULT 3000,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
-- 每一格最後推送成功的內容（用來只推有變動的人，節省「考勤匯入」額度）
CREATE TABLE IF NOT EXISTS sjdc_schedule_sync (
  employeeId VARCHAR(50) NOT NULL,
  date DATE NOT NULL,
  payload VARCHAR(120) NOT NULL,
  pushedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (employeeId, date)
);
-- 推送紀錄（本系統自己記的額度使用：成功推送的「人月」數）
CREATE TABLE IF NOT EXISTS sjdc_schedule_pushes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  actor VARCHAR(100) NULL,
  triggeredBy VARCHAR(10) NOT NULL DEFAULT 'manual',
  month VARCHAR(7) NOT NULL,
  personMonths INT NOT NULL DEFAULT 0,
  okCount INT NOT NULL DEFAULT 0,
  failedCount INT NOT NULL DEFAULT 0,
  note VARCHAR(255) NULL,
  detail TEXT NULL
);

-- 班表同步：指定上班地點與休息日類型的同義名稱（見 migrations/092_sjdc_schedule_location.sql）
ALTER TABLE sjdc_schedule_settings ADD COLUMN IF NOT EXISTS locName VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE sjdc_schedule_settings ADD COLUMN IF NOT EXISTS offAliases TEXT NULL;
ALTER TABLE sjdc_schedule_settings ALTER COLUMN defaultClass SET DEFAULT '正常班';

-- 班表同步：只同步這個考勤群組（見 migrations/093_sjdc_schedule_group.sql）
ALTER TABLE sjdc_schedule_settings ADD COLUMN IF NOT EXISTS groupName VARCHAR(100) NOT NULL DEFAULT '';

-- 薪資單試行發布（見 migrations/094_payslip_publish_targets.sql）
CREATE TABLE IF NOT EXISTS payslip_publish_targets (
  snapshotId INT NOT NULL,
  employeeId VARCHAR(50) NOT NULL,
  PRIMARY KEY (snapshotId, employeeId),
  FOREIGN KEY (snapshotId) REFERENCES payroll_snapshots(id) ON DELETE CASCADE
);
