-- 新增假別「散步假」：列在「假別核給」（需核給才能休），預設有薪、不扣薪；是否扣薪可到「計薪規則」的請假扣薪比例調整
INSERT IGNORE INTO leave_types (name, code, unit, needProof, affectAttendance, isPaid, maxDays, advanceApply, canSplit)
VALUES ('散步假', 'WALK', '天', TRUE, FALSE, TRUE, '依核給', '當天', TRUE);
INSERT IGNORE INTO leave_type_deductions (leaveTypeId, deductRatio) SELECT id, 0 FROM leave_types WHERE code = 'WALK';
