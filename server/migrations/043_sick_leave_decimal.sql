-- 病假改為核准時自動累計已用天數，並支援以小時計的請假（例如 3 小時＝0.375 天），欄位由整數改為三位小數
ALTER TABLE leave_balances MODIFY COLUMN sickLeave DECIMAL(6,3) NOT NULL DEFAULT 30;
ALTER TABLE leave_balances MODIFY COLUMN sickLeaveUsed DECIMAL(6,3) NOT NULL DEFAULT 0;
