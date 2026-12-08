import { useCallback } from "react";
import { useTranslation } from "react-i18next";

// 一天以 8 小時換算（與計薪設定的預設每日工時一致）
export const HOURS_PER_DAY = 8;

export interface LeaveParts { days: number; hours: number; minutes: number }

// 請假量（天數，或補休的小時數）拆成「天、小時、分」；以分鐘為單位四捨五入，避免 0.3750000001 這類誤差
export function leaveParts(value: number | string | null | undefined, isHours = false): LeaveParts {
  const n = Number(value ?? 0);
  const totalMinutes = Math.round((Number.isFinite(n) ? n : 0) * (isHours ? 60 : HOURS_PER_DAY * 60));
  const perDay = HOURS_PER_DAY * 60;
  if (isHours) return { days: 0, hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 };
  return { days: Math.floor(totalMinutes / perDay), hours: Math.floor((totalMinutes % perDay) / 60), minutes: totalMinutes % 60 };
}

// 例：3 小時 → 「3 小時」、1 天 3 小時 → 「1 天 3 小時」、2 小時 30 分 → 「2 小時 30 分」
export function useLeaveAmount() {
  const { t } = useTranslation("common");
  return useCallback((value: number | string | null | undefined, isHours = false) => {
    const { days, hours, minutes } = leaveParts(value, isHours);
    const parts = [
      days > 0 ? t("leaveAmount.day", { count: days }) : "",
      hours > 0 ? t("leaveAmount.hour", { count: hours }) : "",
      minutes > 0 ? t("leaveAmount.minute", { count: minutes }) : "",
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(" ") : t(isHours ? "leaveAmount.hour" : "leaveAmount.day", { count: 0 });
  }, [t]);
}
