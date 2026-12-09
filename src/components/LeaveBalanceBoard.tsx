import { ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useLeaveAmount } from "@/lib/leaveAmount";
import { leaveApi } from "@/services/leaveApi";
import { LeaveBalance, LeaveLimitRow } from "@/types/leave";

interface Props {
  balances: LeaveBalance[];
  own?: boolean; // 我的入口：一人，以清單呈現
  renderActions?: (balance: LeaveBalance) => ReactNode;
}

type Cell = { used: number; total: number; hours?: boolean; carried?: number; kind: "balance" | "limit" };

const tone = (cell: Cell) => {
  if (cell.kind === "balance") {
    const left = cell.total - cell.used;
    return cell.total > 0 && left <= 0 ? "text-red-600 font-medium" : cell.total > 0 && left / cell.total < 0.2 ? "text-amber-700" : "";
  }
  return cell.used > cell.total ? "text-red-600 font-medium" : cell.used >= cell.total * 0.8 ? "text-amber-700" : "";
};

// 假別餘額與年度用量合成一張表：一位員工一列、每個假別一格「已用 / 額度」。
// 特休、補休看餘額（按期間／額度）；病假、事假等有每年上限的假別看當年（曆年）已核准合計 / 上限
const LeaveBalanceBoard = ({ balances, own = false, renderActions }: Props) => {
  const { t } = useTranslation(["leaveManagement", "common"]);
  const fmt = useLeaveAmount();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [limits, setLimits] = useState<LeaveLimitRow[]>([]);
  useEffect(() => { leaveApi.getLeaveLimits(year).then(setLimits).catch(() => setLimits([])); }, [year, balances]);

  const types = useMemo(() => {
    const map = new Map<number, { name: string; code: string }>();
    for (const r of limits) map.set(r.leaveTypeId, { name: r.leaveTypeName, code: r.leaveTypeCode });
    return [...map].map(([id, v]) => ({ id, ...v }));
  }, [limits]);
  const limitOf = useMemo(() => new Map(limits.map((r) => [`${r.employeeId}|${r.leaveTypeId}`, r])), [limits]);
  const hasSickType = types.some((x) => x.code === "SL");

  const cellsOf = (b: LeaveBalance): { key: string; label: string; cell: Cell | null }[] => [
    { key: "annual", label: t("leaveManagement:board.annual"), cell: { used: Number(b.annualLeaveUsed), total: Number(b.annualLeave), carried: Number(b.annualCarriedIn), kind: "balance" } },
    { key: "comp", label: t("leaveManagement:board.comp"), cell: Number(b.compensatoryLeave) > 0 ? { used: Number(b.compensatoryLeaveUsed), total: Number(b.compensatoryLeave), hours: true, kind: "balance" } : null },
    // 病假沒設每年上限時，退回用餘額裡的病假額度
    ...(hasSickType ? [] : [{ key: "sick", label: t("leaveManagement:board.sick"), cell: { used: Number(b.sickLeaveUsed), total: Number(b.sickLeave), kind: "limit" as const } }]),
    ...types.map((x) => {
      const r = limitOf.get(`${b.employeeId}|${x.id}`);
      return { key: `t${x.id}`, label: x.name, cell: r ? { used: r.usedDays, total: r.limitDays, kind: "limit" as const } : null };
    }),
  ];
  const show = (c: Cell | null) => (c ? `${fmt(c.used, c.hours)} / ${fmt(c.total, c.hours)}` : "—");
  const headers = balances[0] ? cellsOf(balances[0]).map(({ key, label }) => ({ key, label })) : [];

  const yearSelect = (
    <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
      <SelectTrigger className="h-8 w-28"><SelectValue /></SelectTrigger>
      <SelectContent>{[thisYear, thisYear - 1].map((y) => <SelectItem key={y} value={String(y)}>{t("leaveManagement:board.yearOption", { year: y })}</SelectItem>)}</SelectContent>
    </Select>
  );

  if (own) {
    const b = balances[0];
    if (!b) return null;
    return (
      <div className="space-y-2">
        <div className="flex justify-end">{yearSelect}</div>
        <ul className="space-y-1 text-sm">
          {cellsOf(b).filter((x) => x.cell).map((x) => (
            <li key={x.key} className="flex justify-between border-b py-1 last:border-0"><span>{x.label}</span><span className={tone(x.cell!)}>{show(x.cell)}</span></li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">{t("leaveManagement:board.hint")}</p>
        {yearSelect}
      </div>
      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="sticky left-0 bg-background">{t("leaveManagement:balance.columns.name")}</TableHead>
              {headers.map((h) => <TableHead key={h.key} className="whitespace-nowrap text-right">{h.label}</TableHead>)}
              {renderActions && <TableHead className="text-right">{t("leaveManagement:balance.columns.actions")}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {balances.map((b) => (
              <TableRow key={b.id}>
                <TableCell className="sticky left-0 whitespace-nowrap bg-background">{b.employee}<span className="ml-1 text-xs text-muted-foreground">{b.employeeId}</span></TableCell>
                {cellsOf(b).map(({ key, cell }) => (
                  <TableCell key={key} className={`whitespace-nowrap text-right ${cell ? tone(cell) : ""}`}>
                    {show(cell)}
                    {cell?.carried ? <span className="ml-1 text-xs text-muted-foreground">{t("leaveManagement:balance.carriedTag", { days: cell.carried })}</span> : null}
                  </TableCell>
                ))}
                {renderActions && <TableCell className="whitespace-nowrap text-right">{renderActions(b)}</TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};

export default LeaveBalanceBoard;
