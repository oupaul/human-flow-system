// 員工更正打卡申請：員工在每月考勤確認時，對異常日提出正確的上下班時間；人資核可後套用到考勤紀錄。
// 套用走原本的手動修改（保留匯入的原始值、可還原、記錄修改者與原因），已鎖定的薪資月份不能改。
import { personDetail, assertNotLocked, ConfirmError, keyOfDate, getConfirmSettings } from './attendanceConfirm.js';
import { updateRecord, RecordEditError } from './attendanceRecords.js';
import { sendPersonal, sendNotification } from './notifications.js';

const timeOrNull = (v) => {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new ConfirmError(400, '時間格式必須是 HH:MM');
  return `${m[1].padStart(2, '0')}:${m[2]}:00`;
};
const hhmm = (v) => (v ? String(v).slice(0, 5) : '—');
const emailOf = async (pool, employeeId) => (await pool.query('SELECT email FROM employees WHERE employeeId = ?', [employeeId]))[0][0]?.email;

export async function requestCorrection(pool, user, body) {
  if (!user.employeeId) throw new ConfirmError(403, '這個帳號沒有對應的員工資料');
  // 人資可以關閉員工的更正打卡申請（已經送出的待處理申請仍可處理；人資仍可在「考勤紀錄」直接修改）
  if (!(await getConfirmSettings(pool)).correctionEnabled) throw new ConfirmError(403, '目前未開放更正打卡申請，如需更正請洽人資');
  const date = String(body.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ConfirmError(400, '日期格式必須是 YYYY-MM-DD');
  const clockIn = timeOrNull(body.clockIn);
  const clockOut = timeOrNull(body.clockOut);
  if (!clockIn && !clockOut) throw new ConfirmError(400, '請至少填寫上班或下班時間');
  const reason = String(body.reason ?? '').trim();
  if (!reason) throw new ConfirmError(400, '請填寫更正原因');
  const detail = await personDetail(pool, user.employeeId, await keyOfDate(pool, date));
  if (detail.status !== 'open') throw new ConfirmError(409, '這個期間的考勤已經確認，要提出更正請先取消確認');
  if (!detail.days.some((d) => d.date === date && d.kinds.length > 0)) throw new ConfirmError(400, '只有異常的日子（遲到、早退、缺卡）可以申請更正');
  await assertNotLocked(pool, date);
  await pool.execute("DELETE FROM attendance_corrections WHERE employeeId = ? AND date = ? AND status = 'pending'", [user.employeeId, date]); // 重送取代原本待處理的
  const [result] = await pool.execute('INSERT INTO attendance_corrections (employeeId, date, clockIn, clockOut, reason) VALUES (?, ?, ?, ?, ?)', [user.employeeId, date, clockIn, clockOut, reason.slice(0, 255)]);
  await sendNotification(pool, '考勤更正申請待核可', `${detail.employeeName}（${user.employeeId}）申請更正 ${date} 的打卡：上班 ${hhmm(clockIn)}、下班 ${hhmm(clockOut)}，原因：${reason}。請到「考勤核對」處理。`);
  return result.insertId;
}

export async function cancelCorrection(pool, user, id) {
  const [result] = await pool.execute("DELETE FROM attendance_corrections WHERE id = ? AND employeeId = ? AND status = 'pending'", [id, user.employeeId ?? '']);
  if (result.affectedRows === 0) throw new ConfirmError(404, '找不到可以取消的更正申請');
}

const loadPending = async (pool, id) => {
  const [[c]] = await pool.execute('SELECT * FROM attendance_corrections WHERE id = ?', [id]);
  if (!c) throw new ConfirmError(404, '找不到該筆更正申請');
  if (c.status !== 'pending') throw new ConfirmError(409, '這筆更正申請已經處理過了');
  return c;
};

export async function approveCorrection(pool, actor, id, note) {
  const c = await loadPending(pool, id);
  const date = String(c.date).slice(0, 10);
  const [[record]] = await pool.execute('SELECT * FROM attendance_records WHERE employeeId = ? AND date = ?', [c.employeeId, date]);
  if (!record) throw new ConfirmError(404, '找不到這一天的考勤紀錄');
  const clockIn = c.clockIn ?? record.clockIn;
  const clockOut = c.clockOut ?? record.clockOut;
  const reviewNote = String(note ?? '').trim().slice(0, 255);
  try {
    await updateRecord(pool, record.id, {
      status: clockIn && clockOut ? 'normal' : record.status, // 補齊上下班就是正常；還缺一邊維持原狀態
      clockIn, clockOut, shiftStart: record.shiftStart, shiftEnd: record.shiftEnd, note: record.note,
      workHours: record.workMinutesOverride === null || record.workMinutesOverride === undefined ? undefined : record.workMinutesOverride / 60,
      reason: `員工更正申請核可：${c.reason}`,
    }, actor.username);
  } catch (error) {
    if (error instanceof RecordEditError) throw new ConfirmError(error.status, error.message);
    throw error;
  }
  await pool.execute("UPDATE attendance_corrections SET status = 'approved', reviewNote = ?, reviewedBy = ?, reviewedAt = NOW() WHERE id = ?", [reviewNote || null, actor.username, id]);
  await sendPersonal(pool, [await emailOf(pool, c.employeeId)], `考勤更正已核可：${date}`, `${date} 的打卡更正申請已核可，考勤紀錄已更新為上班 ${hhmm(clockIn)}、下班 ${hhmm(clockOut)}。`);
}

export async function rejectCorrection(pool, actor, id, note) {
  const c = await loadPending(pool, id);
  const reviewNote = String(note ?? '').trim().slice(0, 255);
  if (!reviewNote) throw new ConfirmError(400, '駁回請填寫原因');
  await pool.execute("UPDATE attendance_corrections SET status = 'rejected', reviewNote = ?, reviewedBy = ?, reviewedAt = NOW() WHERE id = ?", [reviewNote, actor.username, id]);
  await sendPersonal(pool, [await emailOf(pool, c.employeeId)], `考勤更正被駁回：${String(c.date).slice(0, 10)}`, `${String(c.date).slice(0, 10)} 的打卡更正申請被駁回，原因：${reviewNote}。`);
}

export function registerAttendanceCorrectionRoutes(api, { pool, requireRole }) {
  const hr = requireRole('admin', 'hr');
  const fail = (res, error, fallback) => {
    if (error instanceof ConfirmError) return res.status(error.status).json({ error: error.message });
    console.error(fallback, error);
    return res.status(500).json({ error: fallback, detail: error.message });
  };
  api.post('/my-attendance/corrections', async (req, res) => { try { res.status(201).json({ id: await requestCorrection(pool, req.user, req.body), message: '已送出更正申請' }); } catch (e) { fail(res, e, '送出更正申請失敗'); } });
  api.delete('/my-attendance/corrections/:id', async (req, res) => { try { await cancelCorrection(pool, req.user, req.params.id); res.json({ message: '已取消更正申請' }); } catch (e) { fail(res, e, '取消更正申請失敗'); } });
  api.post('/attendance-confirmations/corrections/:id/approve', hr, async (req, res) => { try { await approveCorrection(pool, req.user, req.params.id, req.body.note); res.json({ message: '已核可，考勤紀錄已更新' }); } catch (e) { fail(res, e, '核可更正申請失敗'); } });
  api.post('/attendance-confirmations/corrections/:id/reject', hr, async (req, res) => { try { await rejectCorrection(pool, req.user, req.params.id, req.body.note); res.json({ message: '已駁回' }); } catch (e) { fail(res, e, '駁回更正申請失敗'); } });
}
