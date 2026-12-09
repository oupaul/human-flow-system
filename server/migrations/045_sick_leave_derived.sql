-- 病假已用天數改為「當年已核准病假合計＋人工基準」即時計算；人工基準只在設定的那一年有效
ALTER TABLE leave_balances ADD COLUMN IF NOT EXISTS sickLeaveBase DECIMAL(6,3) NOT NULL DEFAULT 0;
ALTER TABLE leave_balances ADD COLUMN IF NOT EXISTS sickLeaveBaseYear SMALLINT NULL;
-- 保留目前顯示的數字：基準＝目前已存的已用天數 － 今年已核准病假合計（不小於 0）。已用＝合計＋基準＝兩者較大者，數字不會突然改變
UPDATE leave_balances lb SET
  sickLeaveBase = GREATEST(0, lb.sickLeaveUsed - COALESCE((SELECT SUM(la.days) FROM leave_applications la JOIN leave_types lt ON lt.id = la.leaveTypeId
    WHERE la.employeeId = lb.employeeId AND lt.code = 'SL' AND la.status = 'approved' AND YEAR(la.startDate) = YEAR(CURDATE())), 0)),
  sickLeaveBaseYear = YEAR(CURDATE())
WHERE lb.sickLeaveUsed > 0 AND lb.sickLeaveBaseYear IS NULL;
