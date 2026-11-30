// 四種需要簽核的申請：共用的查詢（摘要、數量），給簽核流程與通知使用。

export const KINDS = {
  leave: {
    label: '請假',
    table: 'leave_applications',
    sql: `SELECT a.id, a.employeeId, a.status, a.reviewNote, a.reason, a.days, a.leaveTypeId, a.attachment, t.code AS leaveTypeCode, e.name, e.email,
            CONCAT(IFNULL(t.name, '請假'), '　', a.startDate, IF(a.endDate <> a.startDate, CONCAT(' ~ ', a.endDate), '')) AS summary
          FROM leave_applications a JOIN employees e ON e.employeeId = a.employeeId LEFT JOIN leave_types t ON t.id = a.leaveTypeId`,
    // 流程條件用的「天數」；補休以小時記錄，換算成天
    amount: (r) => (r.leaveTypeCode === 'COMP' ? Number(r.days) / 8 : Number(r.days)),
  },
  overtime: {
    label: '加班',
    table: 'overtime_applications',
    sql: `SELECT a.id, a.employeeId, a.status, a.reviewNote, a.reason, a.hours, e.name, e.email,
            CONCAT(a.date, ' ', LEFT(a.startTime, 5), '-', LEFT(a.endTime, 5), '（', a.hours, ' 小時）') AS summary
          FROM overtime_applications a JOIN employees e ON e.employeeId = a.employeeId`,
    amount: (r) => Number(r.hours),
  },
  correction: {
    label: '補卡',
    table: 'punch_correction_requests',
    sql: `SELECT a.id, a.employeeId, a.status, a.reviewNote, a.reason, e.name, e.email,
            CONCAT(a.workDate, IF(a.type = 'in', ' 上班 ', ' 下班 '), LEFT(a.requestedTime, 5)) AS summary
          FROM punch_correction_requests a JOIN employees e ON e.employeeId = a.employeeId`,
    amount: () => null,
  },
  outing: {
    label: '公出',
    table: 'outing_applications',
    sql: `SELECT a.id, a.employeeId, a.status, a.reviewNote, a.reason, DATEDIFF(a.endDate, a.startDate) + 1 AS dayCount, e.name, e.email,
            CONCAT(a.startDate, IF(a.endDate <> a.startDate, CONCAT(' ~ ', a.endDate), ''), '　', a.destination) AS summary
          FROM outing_applications a JOIN employees e ON e.employeeId = a.employeeId`,
    amount: (r) => Number(r.dayCount),
  },
};

export async function findApplication(pool, kind, id) {
  const [rows] = await pool.execute(`${KINDS[kind].sql} WHERE a.id = ?`, [id]);
  return rows[0];
}
