// 分鐘 → h:mm（例如 450 → 8:30）；沒有資料（缺卡）顯示 —
export const fmtDuration = (minutes: number | null | undefined) =>
  typeof minutes === "number" ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}` : "—";
