import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import RevokedNotice from "@/components/RevokedNotice";
import { usePermissions } from "@/hooks/usePermissions";
import CreateDialog from "@/components/bonus/CreateDialog";
import SheetDetail from "@/components/bonus/SheetDetail";
import { bonusApi } from "@/services/bonusApi";
import { departmentApi } from "@/services/departmentApi";
import { employeeApi } from "@/services/employeeApi";
import { BonusDetail, BonusSummary } from "@/types/bonus";
import { Employee } from "@/types/employee";

// 績效獎金（人資與管理員）：每季一張獎金表，獎金池依績效評比分配，核定後隨發放月份薪資發放
const BonusPage = () => {
  const { t } = useTranslation(["bonus", "common"]);
  const [params, setParams] = useSearchParams();
  const sheetId = Number(params.get("sheet")) || null;
  const [list, setList] = useState<BonusSummary[]>([]);
  const [detail, setDetail] = useState<BonusDetail | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  const loadList = useCallback(async () => { try { setList(await bonusApi.list()); } catch (error) { toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined }); } }, [t]);
  useEffect(() => { loadList(); employeeApi.getEmployees().then(setEmployees).catch(() => setEmployees([])); departmentApi.getDepartments().then((d) => setDepartments(d.map((x) => x.name))).catch(() => setDepartments([])); }, [loadList]);
  useEffect(() => {
    if (!sheetId) { setDetail(null); return; }
    bonusApi.get(sheetId).then(setDetail).catch((error) => { toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined }); setParams({}); });
  }, [sheetId, setParams, t]);

  const open = (id: number | null) => { if (id) setParams({ sheet: String(id) }); else setParams({}); loadList(); };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <h1 className="text-2xl font-bold tracking-tight">{t("bonus:title")}</h1>
          <p className="text-sm text-muted-foreground">{t("bonus:description")}</p>
        </div>
        {!sheetId && <Button onClick={() => setCreating(true)}><Plus className="mr-1 h-4 w-4" />{t("bonus:list.add")}</Button>}
      </div>

      {sheetId && detail ? (
        <SheetDetail data={detail} employees={employees} departments={departments} onChange={(d) => { if (d) { setDetail(d); loadList(); } else open(null); }} onBack={() => open(null)} />
      ) : !sheetId && (
        list.length === 0 ? <p className="rounded-md border p-8 text-center text-sm text-muted-foreground">{t("bonus:list.empty")}</p> : (
          <Card><CardContent className="p-0">
            <Table>
              <TableHeader><TableRow>
                {(["period", "payout", "pool", "people", "total", "status"] as const).map((k) => <TableHead key={k}>{t(`bonus:list.columns.${k}`)}</TableHead>)}
                <TableHead />
              </TableRow></TableHeader>
              <TableBody>
                {list.map((s) => (
                  <TableRow key={s.id} className="cursor-pointer" onClick={() => open(s.id)}>
                    <TableCell className="font-medium">{s.year} Q{s.quarter}</TableCell>
                    <TableCell className="tabular-nums">{s.payoutMonth}</TableCell>
                    <TableCell className="tabular-nums">{s.poolAmount.toLocaleString()}</TableCell>
                    <TableCell className="tabular-nums">{s.totals.paidCount} / {s.rowCount}</TableCell>
                    <TableCell className="tabular-nums">{s.totals.total.toLocaleString()}</TableCell>
                    <TableCell><Badge variant={s.status === "approved" ? "default" : "outline"}>{t(`bonus:status.${s.status}`)}</Badge></TableCell>
                    <TableCell className="text-right"><Button size="sm" variant="ghost">{t("bonus:list.open")}</Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent></Card>
        )
      )}
      <CreateDialog open={creating} employees={employees} departments={departments} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); open(id); }} />
    </div>
  );
};

// 管理員收回「績效獎金」時只顯示說明
const Bonus = () => (usePermissions().can("payroll.bonus") ? <BonusPage /> : <RevokedNotice />);

export default Bonus;
