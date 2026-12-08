import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { HOURS_PER_DAY, useLeaveAmount } from "@/lib/leaveAmount";

interface Props {
  id?: string;
  value: number | string; // 天數（補休假別則為小時），空字串代表未填
  onChange: (value: number) => void;
  isHours?: boolean; // 補休：數值本來就是小時，不提供天／小時切換
  disabled?: boolean;
  className?: string;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

// 請假量輸入：可選「天」或「小時」，選小時時填 3 就存成 3 ÷ 8 ＝ 0.375 天；下方即時顯示換算結果（例如「3 小時」）
const LeaveAmountInput = ({ id, value, onChange, isHours = false, disabled, className }: Props) => {
  const { t } = useTranslation("common");
  const fmt = useLeaveAmount();
  const days = value === "" ? NaN : Number(value);
  const [unit, setUnit] = useState<"day" | "hour">(Number.isFinite(days) && days > 0 && !Number.isInteger(days) ? "hour" : "day");
  const toDisplay = (n: number, u: "day" | "hour") => (!Number.isFinite(n) ? "" : String(u === "hour" ? round3(n * HOURS_PER_DAY) : n));
  const [text, setText] = useState(toDisplay(days, unit));

  // 外部改了數值（例如換一筆申請）才同步；自己輸入時不覆蓋，才能打小數點
  useEffect(() => {
    const parsed = Number(text);
    const current = unit === "hour" ? round3(parsed / HOURS_PER_DAY) : parsed;
    if (!(Number.isFinite(days) ? Math.abs(current - days) < 0.0005 : text === "")) setText(toDisplay(days, unit));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const commit = (raw: string, u: "day" | "hour") => {
    setText(raw);
    const n = Number(raw);
    if (raw.trim() !== "" && Number.isFinite(n)) onChange(isHours || u === "day" ? n : round3(n / HOURS_PER_DAY));
  };
  const changeUnit = (u: "day" | "hour") => { setUnit(u); setText(toDisplay(days, u)); };

  const shown = isHours ? "hour" : unit;
  return (
    <div className={className}>
      <div className="flex items-center gap-2">
        <Input id={id} type="number" min={0} step={shown === "hour" ? 0.25 : 0.5} disabled={disabled} value={text} onChange={(e) => commit(e.target.value, unit)} className="w-24" />
        {isHours ? <span className="text-sm text-muted-foreground">{t("leaveAmount.hourUnit")}</span> : (
          <Select value={unit} onValueChange={(v) => changeUnit(v as "day" | "hour")} disabled={disabled}>
            <SelectTrigger className="w-20"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="day">{t("leaveAmount.dayUnit")}</SelectItem>
              <SelectItem value="hour">{t("leaveAmount.hourUnit")}</SelectItem>
            </SelectContent>
          </Select>
        )}
      </div>
      {Number.isFinite(days) && days > 0 && <p className="mt-1 text-xs text-muted-foreground">= {fmt(days, isHours)}</p>}
    </div>
  );
};

export default LeaveAmountInput;
