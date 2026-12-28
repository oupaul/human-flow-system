-- 管理員在「權限對照表」收回的功能：一列＝這個角色（人資或主管）的這個功能被收回；沒有列＝維持程式預設。只能收回、不能放寬。
CREATE TABLE IF NOT EXISTS permission_overrides (
  itemKey VARCHAR(80) NOT NULL,
  role VARCHAR(20) NOT NULL,
  updatedBy VARCHAR(100) NULL,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (itemKey, role)
);
