import { Fragment, ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import DayLink from "@/components/payroll/DayLink";
import { dayLinks } from "@/lib/dayLinks";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { useLeaveAmount } from "@/lib/leaveAmount";
import { LeaveGroup, leaveGroupOf } from "@/lib/leaveGroup";
import { AdjustDetailLine, AllowanceDetailLine, FixedDetailLine, LateDetail, LeaveDetailLine, OvertimeDetailLine, PayrollItem } from "@/types/payroll";

export type HoverKind = "hours" | "late" | "adjust" | "fixed" | "overtime" | "allowance" | "leave" | "labor" | "health" | "pension";

interface Props {
  item: PayrollItem;
  kind: HoverKind;
  children: ReactNode;
  onOpen: () => void; // 點一下（或觸控）開啟完整明細視窗
  leaveGroup?: LeaveGroup; // 請假欄位只列這一組（事假、病假、其他）；不指定就列全部
  onEditLeave?: (date: string) => void; // 草稿月份：點請假日期直接開啟該員工的請假紀錄視窗；沒給就改開假別管理的請假申請列表
}

const money = (n: number | null | undefined) => (n === null || n === undefined ? "—" : Number(n).toLocaleString());

interface Lines { hours: { source: string; hours: number; autoHours: number; mode: string; breakMinutes: number; days: { date: string; minutes: number; source: string }[] } | null; late: LateDetail | null; adjust: AdjustDetailLine[]; fixed: FixedDetailLine[]; overtime: OvertimeDetailLine[]; leave: LeaveDetailLine[]; allowance: AllowanceDetailLine[] }

const parse = (raw: string | null): Lines => {
  try {
    const data = raw ? JSON.parse(raw) : {};
    return { hours: data.hours ?? null, late: data.late ?? null, adjust: data.adjust ?? [], fixed: data.fixed ?? [], overtime: data.overtime ?? [], leave: data.leave ?? [], allowance: data.allowance ?? [] };
  } catch {
    return { hours: null, late: null, adjust: [], fixed: [], overtime: [], leave: [], allowance: [] };
  }
};

// 試算明細表的數字：滑鼠移上去，彈出是哪幾天的加班、請假、津貼，或勞健退的計算基準
const DetailHover = ({ item, kind, children, onOpen, leaveGroup, onEditLeave }: Props) => {
  const { t } = useTranslation(["payroll", "common"]);
  const fmtLeave = useLeaveAmount();
  const lines = useMemo(() => parse(item.variableDetail), [item.variableDetail]);

  const weekday = (date: string) => {
    const day = new Date(`${date}T00:00:00Z`).getUTCDay();
    return t(`payroll:weekdays.${day === 0 ? 7 : day}`);
  };
  const dateCell = (date: string, end?: string) => (
    <>{date.slice(5)}（{weekday(date).replace("週", "")}）{end && end !== date ? ` ~ ${end.slice(5)}` : ""}</>
  );

  const linked = (date: string, to: string | undefined, end?: string, onClick?: () => void) =>
    to || onClick ? <DayLink to={to} onClick={onClick}>{dateCell(date, end)}</DayLink> : dateCell(date, end);
  const id = item.employeeId;

  let body: ReactNode = null;
  if (kind === "hours" && lines.hours) {
    const h = lines.hours;
    const fmtMin = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
    body = (
      <Rows heading={`${t("payroll:detail.hoursLines")}（${t(`payroll:detail.hoursMode.${h.mode}`)}${h.breakMinutes > 0 ? `，${t("payroll:detail.hoursBreak", { minutes: h.breakMinutes })}` : ""}）`}
        head={[t("common:table.date"), t("payroll:detail.hoursWork"), t("payroll:detail.hoursSource")]}
        rows={h.days.map((d) => [dateCell(d.date), fmtMin(d.minutes), t(`payroll:detail.hoursSources.${d.source}`)])}
        total={h.source === "manual" ? `${h.hours}h（${t("payroll:detail.hoursManualTotal", { auto: h.autoHours })}）` : `${h.hours}h`} />
    );
  } else if (kind === "late" && lines.late) {
    const late = lines.late;
    body = (
      <Rows heading={`${t("payroll:detail.lateLines")}（${t(`payroll:detail.lateSource.${late.source}`)}，${late.hours}h）`} head={[t("common:table.date"), t("payroll:detail.lateWhy"), t("payroll:detail.lateMinutes")]}
        rows={(late.days.length > 0 ? late.days : []).map((d) => [linked(d.date, dayLinks.late(id, d.date)), d.rawMinutes !== undefined ? t(d.rule ? "payroll:detail.lateByRule" : "payroll:detail.lateByDefault", { raw: d.rawMinutes, grace: d.grace ?? 0, rule: d.rule ?? "" }) : "", d.minutes])} total={`${late.hours}h`} />
    );
  } else if (kind === "adjust" && lines.adjust.length > 0) {
    const net = lines.adjust.reduce((s, l) => s + (l.kind === "add" ? l.amount : -l.amount), 0);
    body = (
      <Rows heading={t("payroll:detail.adjustLines")} head={[t("payroll:detail.fixedName"), t("payroll:detail.adjustSource"), t("payroll:detail.amount")]}
        rows={lines.adjust.map((l) => [l.name, t(`payroll:detail.adjustSources.${l.source}`), `${l.kind === "deduct" ? "-" : "+"}${money(l.amount)}`])} total={`${net < 0 ? "-" : "+"}${money(Math.abs(net))}`} />
    );
  } else if (kind === "fixed" && lines.fixed.length > 0) {
    body = (
      <Rows heading={t("payroll:detail.fixedLines")} head={[t("payroll:detail.fixedName"), t("payroll:detail.fixedInsured"), t("payroll:detail.amount")]}
        rows={lines.fixed.map((l) => [l.name, l.includeInInsured ? t("common:common.yes") : t("common:common.no"), money(l.amount)])} total={money(lines.fixed.reduce((s, l) => s + l.amount, 0))} />
    );
  } else if (kind === "overtime" && lines.overtime.length > 0) {
    const total = lines.overtime.reduce((s, l) => s + l.amount, 0);
    body = (
      <Rows heading={t("payroll:detail.overtimeLines")} head={[t("common:table.date"), t("payroll:detail.dayType"), t("common:table.hours"), t("payroll:detail.factor"), t("payroll:detail.amount")]}
        rows={lines.overtime.map((l) => [linked(l.date, dayLinks.overtime(id, l.date)), t(`payroll:dayTypes.${l.dayType}`), l.hours, l.factor, money(l.amount)])} total={money(total)} />
    );
  } else if (kind === "allowance" && lines.allowance.length > 0) {
    const total = lines.allowance.reduce((s, l) => s + l.amount, 0);
    body = (
      <Rows heading={t("payroll:detail.allowanceLines")} head={[t("common:table.date"), t("payroll:detail.allowanceRule"), t("payroll:detail.amount")]}
        rows={lines.allowance.map((l) => [linked(l.date, dayLinks.allowance(id, l.date)), l.rule, money(l.amount)])} total={money(total)} />
    );
  } else if (kind === "leave" && lines.leave.length > 0) {
    const shown = leaveGroup ? lines.leave.filter((l) => l.amount > 0 && leaveGroupOf(l.leaveType) === leaveGroup) : lines.leave;
    const total = shown.reduce((s, l) => s + l.amount, 0);
    body = (
      <Rows heading={t("payroll:detail.leaveLines")} head={[t("common:table.date"), t("payroll:detail.leaveType"), t("common:table.days"), t("payroll:detail.ratio"), t("payroll:detail.amount")]}
        rows={shown.map((l) => [linked(l.date, onEditLeave ? undefined : dayLinks.leave(id, l.date, l.endDate), l.endDate, onEditLeave ? () => onEditLeave(l.date) : undefined), l.leaveType, fmtLeave(l.days, l.leaveType === "補休"), l.ratio, `-${money(l.amount)}`])} total={`-${money(total)}`} />
    );
  } else if (kind === "labor") {
    body = <Facts heading={t("payroll:hover.labor")} rows={[[t("payroll:hover.insuredSalary"), money(item.laborInsured)], [t("payroll:hover.employee"), money(item.laborEmployee)], [t("payroll:hover.employer"), money(item.laborEmployer)]]} />;
  } else if (kind === "health") {
    body = <Facts heading={t("payroll:hover.health")} rows={[[t("payroll:hover.insuredSalary"), money(item.healthInsured)], [t("payroll:hover.dependents"), item.healthDependents ?? 0], [t("payroll:hover.employee"), money(item.healthEmployee)], [t("payroll:hover.employer"), money(item.healthEmployer)]]} />;
  } else if (kind === "pension") {
    body = <Facts heading={t("payroll:hover.pension")} rows={[[t("payroll:hover.pensionWage"), money(item.pensionWage)], [t("payroll:hover.voluntary"), `${item.voluntaryPensionRate ?? 0}%`], [t("payroll:hover.employee"), money(item.pensionEmployee)], [t("payroll:hover.employer"), money(item.pensionEmployer)]]} />;
  }

  if (!body) return <>{children}</>;
  return (
    <HoverCard openDelay={120} closeDelay={80}>
      <HoverCardTrigger asChild>
        <button type="button" onClick={onOpen} className="cursor-help whitespace-nowrap border-b border-dotted border-muted-foreground text-left">{children}</button>
      </HoverCardTrigger>
      <HoverCardContent align="start" className="w-[26rem] max-h-80 overflow-auto text-xs">{body}</HoverCardContent>
    </HoverCard>
  );
};

const Rows = ({ heading, head, rows, total }: { heading: string; head: string[]; rows: ReactNode[][]; total: string }) => {
  const { t } = useTranslation("payroll");
  return (
    <div className="space-y-1">
      <div className="font-semibold">{heading}</div>
      <table className="w-full">
        <thead>
          <tr className="text-left text-muted-foreground">{head.map((h, i) => <th key={i} className={`py-0.5 font-medium ${i === head.length - 1 ? "text-right" : ""}`}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((cells, r) => (
            <tr key={r} className="border-t">
              {cells.map((c, i) => <td key={i} className={`py-0.5 tabular-nums ${i === cells.length - 1 ? "text-right" : ""}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t font-semibold"><td colSpan={head.length - 1} className="py-0.5">{t("hover.total", { count: rows.length })}</td><td className="py-0.5 text-right tabular-nums">{total}</td></tr>
        </tfoot>
      </table>
      <div className="text-muted-foreground">{t("hover.clickHint")}</div>
    </div>
  );
};

const Facts = ({ heading, rows }: { heading: string; rows: [string, ReactNode][] }) => (
  <div className="space-y-1">
    <div className="font-semibold">{heading}</div>
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5">
      {rows.map(([k, v]) => (<Fragment key={k}><dt className="text-muted-foreground">{k}</dt><dd className="text-right tabular-nums">{v}</dd></Fragment>))}
    </dl>
  </div>
);

export default DetailHover;
