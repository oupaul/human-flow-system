// 請假量文字（天數，補休為小時）：例 0.375 天 → 「3 小時」、1.375 天 → 「1 天 3 小時」。一天固定 8 小時。
// 給通知信與異動紀錄用；前端畫面用 src/lib/leaveAmount.ts（同一套換算）
const HOURS_PER_DAY = 8;

export function formatLeaveAmount(value, isHours = false) {
  const n = Number(value ?? 0);
  const totalMinutes = Math.round((Number.isFinite(n) ? n : 0) * (isHours ? 60 : HOURS_PER_DAY * 60));
  const perDay = HOURS_PER_DAY * 60;
  const days = isHours ? 0 : Math.floor(totalMinutes / perDay);
  const rest = isHours ? totalMinutes : totalMinutes % perDay;
  const hours = Math.floor(rest / 60);
  const minutes = rest % 60;
  const parts = [days > 0 ? `${days} 天` : '', hours > 0 ? `${hours} 小時` : '', minutes > 0 ? `${minutes} 分` : ''].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : (isHours ? '0 小時' : '0 天');
}
