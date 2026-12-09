import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useLeaveAmount } from "@/lib/leaveAmount";
import { leaveApi } from "@/services/leaveApi";
import { LeaveLimitRow } from "@/types/leave";

interface Props {
  own?: boolean; // 我的入口：只列自己，用清單呈現
}

const tone = (used: number, limit: number) => (used > limit ? "text-red-600 font-medium" : used >= limit * 0.8 ? "text-amber-700" : "");

// 有每年上限的假別（事假 14 日等）：當年（曆年）已核准的請假合計 / 上限。用量由請假紀錄即時合計，匯入、系統申請都算
const LeaveLimitsCard = ({ own = false }: Props) => {
  const { t } = useTranslation(["leaveManagement", "common"]);
  const fmt = useLeaveAmount();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [rows, setRows] = useState<LeaveLimitRow[]>([]);
  useEffect(() => { leaveApi.getLeaveLimits(year).then(setRows).catch(() => setRows([])); }, [year]);

  const types = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of rows) map.set(r.leaveTypeId, r.leaveTypeName);
    return [...map];
  }, [rows]);
  const people = useMemo(() => {
    const map = new Map<string, { name: string; byType: Map<number, LeaveLimitRow> }>();
    for (const r of rows) {
      const entry = map.get(r.employeeId) ?? { name: r.name, byType: new Map() };
      entry.byType.set(r.leaveTypeId, r);
      map.set(r.employeeId, entry);
    }
    return [...map];
  }, [rows]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle>{t("leaveManagement:limits.title")}</CardTitle>
          <CardDescription>{t("leaveManagement:limits.description")}</CardDescription>
        </div>
        <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
          <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
          <SelectContent>{[thisYear, thisYear - 1].map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
        </Select>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">{t("leaveManagement:limits.none")}</p> : own ? (
          <ul className="space-y-1 text-sm">
            {rows.map((r) => (
              <li key={r.leaveTypeId} className="flex justify-between"><span>{r.leaveTypeName}</span><span className={tone(r.usedDays, r.limitDays)}>{fmt(r.usedDays)} / {fmt(r.limitDays)}</span></li>
            ))}
          </ul>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader><TableRow><TableHead>{t("common:table.name")}</TableHead>{types.map(([id, name]) => <TableHead key={id} className="text-right">{name}</TableHead>)}</TableRow></TableHeader>
              <TableBody>
                {people.map(([id, p]) => (
                  <TableRow key={id}>
                    <TableCell>{p.name}<span className="ml-1 text-xs text-muted-foreground">{id}</span></TableCell>
                    {types.map(([typeId]) => {
                      const r = p.byType.get(typeId);
                      return <TableCell key={typeId} className={`whitespace-nowrap text-right ${r ? tone(r.usedDays, r.limitDays) : ""}`}>{r ? `${fmt(r.usedDays)} / ${fmt(r.limitDays)}` : "—"}</TableCell>;
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default LeaveLimitsCard;
