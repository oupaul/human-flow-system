import { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { useLeaveAmount } from "@/lib/leaveAmount";
import { leaveWindowText } from "@/lib/leaveWindowText";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDuration } from "@/lib/workTime";
import { ConfirmDay } from "@/types/attendanceConfirm";

const hhmm = (v: string | null) => (v ? String(v).slice(0, 5) : "—");

// 員工端與人資端共用的逐日表：日期、班別、打卡、異常標籤與說明狀態；最後一欄由呼叫端決定（填說明或核對）
const kindBadges = (day: ConfirmDay, t: (k: string, o?: Record<string, unknown>) => string) => (
  <>
    {day.kinds.includes("late") && <Badge variant="destructive">{t("reports:attendanceRecords.lateMin", { minutes: day.lateMinutes })}</Badge>}
    {day.kinds.includes("early") && <Badge variant="destructive" className="ml-1">{t(day.flex ? "reports:attendanceRecords.shortMin" : "reports:attendanceRecords.earlyMin", { minutes: day.earlyMinutes })}</Badge>}
    {day.kinds.includes("missing") && <Badge variant="destructive">{t("reports:attendanceRecords.status.missing")}</Badge>}
    {day.needLeave && <Badge variant="outline" className="border-orange-400 text-orange-700" title={t("reports:attendanceRecords.needLeaveHint")}>{t("reports:attendanceRecords.needLeave")}</Badge>}
    {day.kinds.length === 0 && !day.needLeave && <Badge variant="secondary">{t(`reports:attendanceRecords.status.${day.status}`, { defaultValue: day.status })}</Badge>}
  </>
);

const explanationBadge = (day: ConfirmDay, t: (k: string, o?: Record<string, unknown>) => string) => {
  const x = day.explanation;
  if (!x) return day.kinds.length > 0 ? <Badge variant="outline" className="border-red-300 text-red-700">{t("reports:attendanceConfirm.notExplained")}</Badge> : null;
  if (x.status === "returned") return <Badge variant="outline" className="border-red-300 text-red-700" title={x.reviewNote ?? ""}>{t("reports:attendanceConfirm.returned")}</Badge>;
  if (x.status === "pending") return <Badge variant="outline" className="border-amber-400 text-amber-700">{t("reports:attendanceConfirm.pending")}</Badge>;
  return <Badge variant={x.decision === "exempt" ? "default" : "secondary"} title={x.reviewNote ?? ""}>{t(x.decision === "exempt" ? "reports:attendanceConfirm.acceptedExempt" : "reports:attendanceConfirm.acceptedCounted")}</Badge>;
};

interface Selection {
  selected: Set<string>;
  canSelect: (day: ConfirmDay) => boolean;
  onToggle: (date: string) => void;
  onToggleAll: (checked: boolean) => void;
}

interface Props {
  selection?: Selection;
  days: ConfirmDay[];
  actionHeader: string;
  renderAction: (day: ConfirmDay) => ReactNode;
  highlightDate?: string; // 從別的頁面跳來要看的那一天：標示底色並捲到視野內
  missingDates?: Set<string>; // 按「確認」時還沒說明的日子：標成紅色
}

const AttendanceDayTable = ({ days, actionHeader, renderAction, selection, highlightDate, missingDates }: Props) => {
  const { t } = useTranslation(["reports", "common"]);
  const fmt = useLeaveAmount();
  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            {selection && (() => {
              const selectable = days.filter(selection.canSelect);
              const all = selectable.length > 0 && selectable.every((d) => selection.selected.has(d.date));
              return <TableHead className="w-8"><Checkbox aria-label={t("reports:attendanceConfirm.selectAll")} checked={all} disabled={selectable.length === 0} onCheckedChange={(v) => selection.onToggleAll(v === true)} /></TableHead>;
            })()}
            <TableHead>{t("reports:attendanceConfirm.date")}</TableHead>
            <TableHead>{t("reports:attendanceRecords.shift")}</TableHead>
            <TableHead>{t("reports:attendanceRecords.clockIn")}</TableHead>
            <TableHead>{t("reports:attendanceRecords.clockOut")}</TableHead>
            <TableHead>{t("reports:attendanceRecords.workedTime")}</TableHead>
            <TableHead>{t("reports:attendanceConfirm.result")}</TableHead>
            <TableHead>{actionHeader}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {days.map((d) => (
            <TableRow key={d.date} id={`day-${d.date}`} className={d.date === highlightDate ? "bg-amber-100 ring-2 ring-inset ring-amber-400" : missingDates?.has(d.date) ? "bg-red-100 ring-2 ring-inset ring-red-400" : d.kinds.length > 0 ? "bg-red-50/40" : ""}>
              {selection && <TableCell className="w-8">{selection.canSelect(d) && <Checkbox checked={selection.selected.has(d.date)} onCheckedChange={() => selection.onToggle(d.date)} />}</TableCell>}
              <TableCell className="whitespace-nowrap">{d.date.slice(5)}</TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">{hhmm(d.shiftStart)}–{hhmm(d.shiftEnd)}</TableCell>
              <TableCell className="tabular-nums" title={d.clockInLocation ?? ""}>{hhmm(d.clockIn)}</TableCell>
              <TableCell className="tabular-nums" title={d.clockOutLocation ?? ""}>{hhmm(d.clockOut)}</TableCell>
              <TableCell className="tabular-nums">{fmtDuration(d.totalMinutes)}</TableCell>
              <TableCell>
                <div className="whitespace-nowrap">{kindBadges(d, t)} {explanationBadge(d, t)}</div>
                {d.leave && <Badge variant="outline" className="mt-1 border-sky-300 text-sky-700">{d.leave.full ? t("reports:attendanceConfirm.leaveFull") : leaveWindowText(d.leave) ? t("reports:attendanceConfirm.leaveWindow", { times: leaveWindowText(d.leave), amount: fmt(d.leave.minutes / 480) }) : t("reports:attendanceConfirm.leavePart", { amount: fmt(d.leave.minutes / 480) })}</Badge>}
                {d.mismatch && <p className="mt-1 max-w-xs text-xs text-amber-700">{t(`reports:attendanceConfirm.mismatch.${d.mismatch}`)}</p>}
              </TableCell>
              <TableCell>{renderAction(d)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
};

export default AttendanceDayTable;
