import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { ConfirmContext, QuickPeriod } from "@/types/attendanceConfirm";

const md = (date: string) => date.slice(5).replace("-", "/");

// 快速選取薪資區間：本期（包含今天的那一期）與上一期；日期取自「計薪規則」的截止日，不寫死。
// 確認基準是計薪區間時直接選到那個薪資月份（這樣在那一期還能按確認與核對完成）；否則（含切換當月比較短的第一期）填入自訂起迄日
// rangeOnly：只需要日期範圍的頁面（例如考勤紀錄，月份就是日曆月）一律填入起迄日，不選薪資月份
const PeriodQuickButtons = ({ ctx, onPickMonth, onPickRange, rangeOnly = false }: { ctx: ConfirmContext | null; onPickMonth?: (month: string) => void; onPickRange: (from: string, to: string) => void; rangeOnly?: boolean }) => {
  const { t } = useTranslation("reports");
  if (!ctx?.periods) return null;
  const pick = (p: QuickPeriod) => {
    if (!rangeOnly && onPickMonth && ctx.basis === "payPeriod" && ctx.payPeriodFrom && p.key > ctx.payPeriodFrom) onPickMonth(p.key);
    else onPickRange(p.from, p.to);
  };
  return (
    <div className="flex flex-wrap items-center gap-2 pb-0.5">
      {([["quickCurrent", ctx.periods.current], ["quickPrevious", ctx.periods.previous]] as const).map(([label, p]) => (
        <Button key={label} type="button" variant="outline" size="sm" title={`${p.from} ～ ${p.to}`} onClick={() => pick(p)}>{t(`attendanceConfirm.${label}`, { range: `${md(p.from)} ～ ${md(p.to)}` })}</Button>
      ))}
    </div>
  );
};

export default PeriodQuickButtons;
