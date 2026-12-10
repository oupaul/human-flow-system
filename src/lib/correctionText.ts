import { Correction } from "@/types/attendanceConfirm";

// 更正申請的時間文字：上班／下班（沒填的顯示 —）
export const correctionText = (c: Pick<Correction, "clockIn" | "clockOut">) => `${c.clockIn ? String(c.clockIn).slice(0, 5) : "—"} / ${c.clockOut ? String(c.clockOut).slice(0, 5) : "—"}`;
