import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLeaveAmount } from "@/lib/leaveAmount";
import { leaveApi } from "@/services/leaveApi";

export interface LeavePeriodValue {
  unit: "day" | "halfDay" | "hour";
  startDate?: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
}

interface Presets { am: { start: string; end: string; hours: number }; pm: { start: string; end: string; hours: number }; lunch: { start: string; end: string }; slotMinutes: number }

let cachedPresets: Presets | null = null;
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
// 起訖時間內實際請假的分鐘數（扣掉午休重疊）
const workingMinutes = (start: number, end: number, lunch: { start: string; end: string }) =>
  Math.max(0, end - start - Math.max(0, Math.min(end, toMin(lunch.end)) - Math.max(start, toMin(lunch.start))));

// 請假期間欄位（員工端與管理端共用）：整天選起訖日期；半天選上午或下午（時間由系統帶入，並告訴同仁區間與時數）；小時選同一天的起訖時間（30 分鐘一格，自動扣午休）
const LeavePeriodFields = ({ value, onChange, idPrefix = "leave" }: { value: LeavePeriodValue; onChange: (patch: Partial<LeavePeriodValue>) => void; idPrefix?: string }) => {
  const { t } = useTranslation("leaveManagement");
  const fmt = useLeaveAmount();
  const [presets, setPresets] = useState<Presets | null>(cachedPresets);
  useEffect(() => {
    if (cachedPresets) return;
    leaveApi.getLeaveTimePresets().then((p) => { cachedPresets = p; setPresets(p); }).catch(() => setPresets(null));
  }, []);

  const slots = useMemo(() => {
    const step = presets?.slotMinutes ?? 30;
    return Array.from({ length: Math.floor((24 * 60) / step) + 1 }, (_, i) => i * step)
      .filter((m) => m >= 6 * 60 && m <= 22 * 60)
      .map((m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  }, [presets]);

  const hoursText = (start?: string, end?: string) => {
    if (!presets || !start || !end || toMin(end) <= toMin(start)) return null;
    const minutes = workingMinutes(toMin(start), toMin(end), presets.lunch);
    return minutes > 0 ? fmt(minutes / 480) : null;
  };
  const setUnit = (unit: LeavePeriodValue["unit"]) => onChange({ unit, startTime: undefined, endTime: undefined, ...(unit === "day" ? {} : { endDate: value.startDate }) });
  const pickHalf = (half: "am" | "pm") => presets && onChange({ startTime: presets[half].start, endTime: presets[half].end });
  const isHalf = (half: "am" | "pm") => !!presets && value.startTime === presets[half].start && value.endTime === presets[half].end;
  const text = hoursText(value.startTime, value.endTime);

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}Unit`}>{t("applications.applyDialog.unit")}</Label>
        <Select value={value.unit} onValueChange={(v) => setUnit(v as LeavePeriodValue["unit"])}>
          <SelectTrigger id={`${idPrefix}Unit`}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="day">{t("applications.applyDialog.unitDay")}</SelectItem>
            <SelectItem value="halfDay">{t("applications.applyDialog.unitHalfDay")}</SelectItem>
            <SelectItem value="hour">{t("applications.applyDialog.unitHour")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {value.unit === "day" ? (
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}Start`}>{t("applications.applyDialog.startDate")}</Label>
            <Input id={`${idPrefix}Start`} type="date" value={value.startDate || ""} onChange={(e) => onChange({ startDate: e.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}End`}>{t("applications.applyDialog.endDate")}</Label>
            <Input id={`${idPrefix}End`} type="date" value={value.endDate || ""} onChange={(e) => onChange({ endDate: e.target.value })} />
          </div>
        </div>
      ) : (
        <>
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}Date`}>{t("applications.applyDialog.singleDate")}</Label>
            <Input id={`${idPrefix}Date`} type="date" value={value.startDate || ""} onChange={(e) => onChange({ startDate: e.target.value, endDate: e.target.value })} />
          </div>
          {value.unit === "halfDay" ? (
            <div className="space-y-2">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(["am", "pm"] as const).map((half) => (
                  <Button key={half} type="button" variant={isHalf(half) ? "default" : "outline"} disabled={!presets} className="h-auto justify-start whitespace-normal py-2 text-left" onClick={() => pickHalf(half)}>
                    {presets ? t(`applications.applyDialog.half.${half}`, { start: presets[half].start, end: presets[half].end, amount: fmt(presets[half].hours / 8) }) : "…"}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{t("applications.applyDialog.halfHint", { start: presets?.lunch.start ?? "12:00", end: presets?.lunch.end ?? "13:00" })}</p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>{t("applications.applyDialog.startTime")}</Label>
                  <Select value={value.startTime ?? ""} onValueChange={(v) => onChange({ startTime: v })}>
                    <SelectTrigger><SelectValue placeholder="--:--" /></SelectTrigger>
                    <SelectContent>{slots.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>{t("applications.applyDialog.endTime")}</Label>
                  <Select value={value.endTime ?? ""} onValueChange={(v) => onChange({ endTime: v })}>
                    <SelectTrigger><SelectValue placeholder="--:--" /></SelectTrigger>
                    <SelectContent>{slots.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">{t("applications.applyDialog.hourHint", { start: presets?.lunch.start ?? "12:00", end: presets?.lunch.end ?? "13:00" })}</p>
            </div>
          )}
          {text && <p className="text-sm font-medium">{t("applications.applyDialog.total", { start: value.startTime, end: value.endTime, amount: text })}</p>}
        </>
      )}
    </div>
  );
};

export default LeavePeriodFields;
