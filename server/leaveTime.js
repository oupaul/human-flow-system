// 部分時數請假（半天、小時）的時段規則：同一天、開始與結束時間，扣掉中午 12:00–13:00 的午休算實際請假時數。
// 半天＝上午（班別開始～12:00）或下午（13:00～班別結束），時間由系統帶入；小時請假以 30 分鐘為一格。
export const LUNCH_START = 12 * 60;
export const LUNCH_END = 13 * 60;
export const SLOT_MINUTES = 30;
export const MINUTES_PER_DAY = 480;

export class LeaveTimeError extends Error {
  constructor(message) { super(message); this.status = 400; }
}

export const toMinutes = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
export const toHHMM = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// 起訖時間內實際請假的分鐘數（扣掉午休重疊）
export function workingMinutes(startMin, endMin) {
  const lunch = Math.max(0, Math.min(endMin, LUNCH_END) - Math.max(startMin, LUNCH_START));
  return Math.max(0, endMin - startMin - lunch);
}

// 上午、下午各自的時間（依公司預設班別）；畫面用它帶入時間並告訴同仁區間
export function halfDayPresets(settings) {
  const start = toMinutes(settings.defaultShiftStart);
  const end = toMinutes(settings.defaultShiftEnd);
  const am = { start: toHHMM(start), end: toHHMM(LUNCH_START) };
  const pm = { start: toHHMM(LUNCH_END), end: toHHMM(end) };
  return {
    am: { ...am, hours: workingMinutes(start, LUNCH_START) / 60 },
    pm: { ...pm, hours: workingMinutes(LUNCH_END, end) / 60 },
    lunch: { start: toHHMM(LUNCH_START), end: toHHMM(LUNCH_END) },
    slotMinutes: SLOT_MINUTES,
  };
}

// 驗證並算出部分時數請假：回傳 { startTime, endTime, days }；不是半天／小時回傳 null
export function parsePartialLeave(body, settings) {
  const unit = body.unit;
  if (unit !== 'halfDay' && unit !== 'hour') return null;
  if (!body.startDate || body.startDate !== body.endDate) throw new LeaveTimeError('半天與小時請假只能選同一天');
  const re = /^\d{1,2}:\d{2}$/;
  if (!re.test(String(body.startTime ?? '')) || !re.test(String(body.endTime ?? ''))) throw new LeaveTimeError('請選擇請假的開始與結束時間');
  const start = toMinutes(body.startTime);
  const end = toMinutes(body.endTime);
  if (start < 0 || end > 24 * 60 || start >= end) throw new LeaveTimeError('結束時間必須晚於開始時間');
  if (unit === 'halfDay') {
    const p = halfDayPresets(settings);
    const ok = (start === toMinutes(p.am.start) && end === toMinutes(p.am.end)) || (start === toMinutes(p.pm.start) && end === toMinutes(p.pm.end));
    if (!ok) throw new LeaveTimeError('半天請假請選上午或下午');
  } else if (start % SLOT_MINUTES !== 0 || end % SLOT_MINUTES !== 0) {
    throw new LeaveTimeError('請假時間以 30 分鐘為一格');
  }
  const minutes = workingMinutes(start, end);
  if (minutes <= 0) throw new LeaveTimeError('扣除午休時段後時數需大於 0，請確認開始與結束時間');
  if (minutes > MINUTES_PER_DAY) throw new LeaveTimeError('請假時數超過一天，請改選「天」');
  return { startTime: `${toHHMM(start)}:00`, endTime: `${toHHMM(end)}:00`, days: Math.round((minutes / MINUTES_PER_DAY) * 1000) / 1000 };
}
