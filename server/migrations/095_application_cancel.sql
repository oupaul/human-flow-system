-- 申請人可取消還在等審的請假／加班／補卡／公出：新增「已取消」狀態
ALTER TABLE leave_applications MODIFY COLUMN status ENUM('pending', 'approved', 'rejected', 'cancelled') DEFAULT 'pending';
ALTER TABLE overtime_applications MODIFY COLUMN status ENUM('pending', 'approved', 'rejected', 'cancelled') DEFAULT 'pending';
ALTER TABLE punch_correction_requests MODIFY COLUMN status ENUM('pending', 'approved', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending';
ALTER TABLE outing_applications MODIFY COLUMN status ENUM('pending', 'approved', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending';
