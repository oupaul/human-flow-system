// 考勤上的請假時段文字：有時段就列出（例：09:00–12:00、14:00–15:00），沒有時段（舊資料）回傳 null
export interface LeaveOnDay { full: boolean; minutes: number; windows?: { start: string; end: string; minutes: number }[]; offsetMinutes?: number }

export const leaveWindowText = (leave: LeaveOnDay): string | null =>
  !leave.full && leave.windows && leave.windows.length > 0 ? leave.windows.map((w) => `${w.start}–${w.end}`).join("、") : null;
