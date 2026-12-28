import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { OFF_CLASS, OFF_SHORT, SHIFT_CLASSES } from "@/components/schedule/scheduleStyles";
import { useAuth } from "@/contexts/AuthContext";
import { currentMonthStr } from "@/lib/taipeiDate";
import { holidayApi } from "@/services/holidayApi";
import { scheduleApi } from "@/services/scheduleApi";
import { OffType, TeamSchedule as TeamScheduleData } from "@/types/schedule";

const shiftMonth = (month: string, delta: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

// 部門班表（員工，唯讀）：只看同部門、已發布的班表；自己那一列標色
const TeamSchedule = () => {
  const { t } = useTranslation(["schedule", "common"]);
  const { user } = useAuth();
  const [month, setMonth] = useState(currentMonthStr());
  const [data, setData] = useState<TeamScheduleData | null>(null);
  const [loading, setLoading] = useState(false);
  const [holidayNames, setHolidayNames] = useState<Record<string, string>>({});

  useEffect(() => {
    setLoading(true);
    scheduleApi.getTeam(month).then(setData).catch((error) => { setData(null); toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined }); }).finally(() => setLoading(false));
  }, [month, t]);
  useEffect(() => {
    holidayApi.getHolidays(Number(month.slice(0, 4))).then((list) => {
      const names: Record<string, string> = {};
      list.forEach((h) => { if (h.isHoliday && h.name) names[h.date] = h.name; });
      setHolidayNames(names);
    }).catch(() => setHolidayNames({}));
  }, [month]);

  const days = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    return Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => ({ date: `${month}-${String(i + 1).padStart(2, "0")}`, day: i + 1, weekday: new Date(y, m - 1, i + 1).getDay() }));
  }, [month]);
  const cellMap = useMemo(() => new Map((data?.rows ?? []).map((r) => [`${r.employeeId}|${r.date}`, r])), [data]);
  const shiftIndex = (id: number | null) => Math.max(0, (data?.shiftTypes ?? []).findIndex((s) => s.id === id));
  const usedShifts = (data?.shiftTypes ?? []).filter((s) => (data?.rows ?? []).some((r) => r.shiftTypeId === s.id));
  const employees = data?.employees ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("schedule:team.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("schedule:team.description")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="icon" variant="outline" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
        <span className="min-w-28 text-center font-medium tabular-nums">{month}</span>
        <Button size="icon" variant="outline" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
        <Button variant="outline" size="sm" onClick={() => setMonth(currentMonthStr())}>{t("schedule:team.thisMonth")}</Button>
      </div>
      {usedShifts.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {usedShifts.map((s) => <span key={s.id} className={`rounded px-2 py-0.5 ${SHIFT_CLASSES[shiftIndex(s.id) % SHIFT_CLASSES.length]}`}>{s.label} {s.name} {s.startTime}~{s.endTime}</span>)}
          {(["rest_day", "regular_off", "national_holiday"] as OffType[]).map((o) => <span key={o} className={`rounded px-2 py-0.5 ${OFF_CLASS[o]}`}>{OFF_SHORT[o]} {t(`schedule:off.${o}`)}</span>)}
        </div>
      )}
      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 min-w-[130px] border-b bg-gray-50 px-2 py-2 text-left">{t("common:table.name")}</th>
                {days.map((d) => (
                  <th key={d.date} title={holidayNames[d.date]} className={`min-w-[34px] border-b px-0.5 py-1 text-center font-normal ${holidayNames[d.date] ? "bg-rose-50 text-rose-700" : d.weekday === 0 || d.weekday === 6 ? "bg-gray-50 text-rose-600" : "bg-gray-50"}`}>
                    <div>{d.day}</div>
                    <div className="text-[10px] text-muted-foreground">{t(`schedule:weekdays.${d.weekday === 0 ? 7 : d.weekday}`)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? <tr><td colSpan={days.length + 1} className="py-8 text-center">{t("common:common.loading")}</td></tr>
                : employees.length === 0 ? <tr><td colSpan={days.length + 1} className="py-8 text-center text-muted-foreground">{t("schedule:team.empty")}</td></tr>
                : employees.map((e) => {
                  const own = e.employeeId === user?.employeeId;
                  return (
                    <tr key={e.employeeId} className={`border-b last:border-b-0 ${own ? "bg-amber-50" : ""}`}>
                      <td className={`sticky left-0 z-10 whitespace-nowrap px-2 py-1 ${own ? "bg-amber-50 font-medium" : "bg-white"}`}>{e.name}{own && <span className="ml-1 text-muted-foreground">（{t("schedule:team.me")}）</span>}</td>
                      {days.map((d) => {
                        const c = cellMap.get(`${e.employeeId}|${d.date}`);
                        const cls = c ? (c.kind === "off" ? OFF_CLASS[c.offType as OffType] : SHIFT_CLASSES[shiftIndex(c.shiftTypeId) % SHIFT_CLASSES.length]) : "";
                        const title = c ? (c.kind === "off" ? t(`schedule:off.${c.offType}`) : `${c.shiftName} ${c.startTime}~${c.endTime}`) : "";
                        return (
                          <td key={d.date} className="p-0.5 text-center">
                            <div title={title || undefined} className={`mx-auto h-7 w-8 rounded text-xs leading-7 ${cls}`}>{c ? (c.kind === "off" ? OFF_SHORT[c.offType as OffType] : c.shiftLabel ?? "") : ""}</div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
};

export default TeamSchedule;
