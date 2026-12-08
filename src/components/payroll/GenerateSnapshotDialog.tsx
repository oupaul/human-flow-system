import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { payrollApi } from "@/services/payrollApi";
import { PayrollEmployeeList } from "@/types/payroll";

interface Props {
  open: boolean;
  month: string;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (employeeIds: string[]) => void;
}

const ALL = "all";

// 選擇這個月要試算哪些人。預設選取上次試算的人（沒有試算過就是全部），可依部門與姓名篩選
const GenerateSnapshotDialog = ({ open, month, busy, onOpenChange, onConfirm }: Props) => {
  const { t } = useTranslation(["payroll", "common"]);
  const [data, setData] = useState<PayrollEmployeeList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [department, setDepartment] = useState(ALL);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setData(null);
    setError(null);
    setDepartment(ALL);
    setQuery("");
    payrollApi.employees(month)
      .then((list) => {
        if (cancelled) return;
        setData(list);
        const previous = new Set(list.previous);
        const known = new Set(list.employees.map((e) => e.employeeId));
        // 上次試算過的人預設選取（已不在清單的略過）；沒試算過就全選
        setSelected(list.previous.length > 0 ? new Set([...previous].filter((id) => known.has(id))) : known);
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : t("common:common.loadFailed")); });
    return () => { cancelled = true; };
  }, [open, month, t]);

  const departments = useMemo(() => [...new Set((data?.employees ?? []).map((e) => e.department))].sort(), [data]);
  const shown = useMemo(() => (data?.employees ?? []).filter((e) => (
    (department === ALL || e.department === department)
    && (!query.trim() || `${e.name}${e.employeeId}`.toLowerCase().includes(query.trim().toLowerCase()))
  )), [data, department, query]);

  const setMany = (ids: string[], on: boolean) => setSelected((prev) => {
    const next = new Set(prev);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    return next;
  });
  const total = data?.employees.length ?? 0;
  const noCompensation = (data?.employees ?? []).filter((e) => selected.has(e.employeeId) && !e.hasCompensation).length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("payroll:pick.title", { month })}</DialogTitle>
          <DialogDescription>
            {data && data.previous.length > 0 ? t("payroll:pick.replaceDraft", { count: data.previous.length }) : t("payroll:pick.description")}
          </DialogDescription>
        </DialogHeader>

        {!data && !error && <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("common:common.loading")}</div>}
        {error && <p className="py-4 text-sm text-red-600">{error}</p>}

        {data && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input className="w-48 pl-8" placeholder={t("payroll:pick.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <Select value={department} onValueChange={setDepartment}>
                <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{t("payroll:pick.allDepartments")}</SelectItem>
                  {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button variant="outline" size="sm" onClick={() => setMany(shown.map((e) => e.employeeId), true)}>{t("payroll:pick.selectShown", { count: shown.length })}</Button>
              <Button variant="outline" size="sm" onClick={() => setMany(shown.map((e) => e.employeeId), false)}>{t("payroll:pick.clearShown")}</Button>
            </div>

            <div className="max-h-[45vh] overflow-auto rounded-md border">
              {shown.length === 0 ? (
                <p className="p-6 text-center text-sm text-muted-foreground">{t("payroll:pick.empty")}</p>
              ) : (
                <ul className="divide-y">
                  {shown.map((e) => (
                    <li key={e.employeeId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                      <Checkbox id={`pick-${e.employeeId}`} checked={selected.has(e.employeeId)} onCheckedChange={(v) => setMany([e.employeeId], v === true)} />
                      <label htmlFor={`pick-${e.employeeId}`} className="min-w-[10rem] flex-1 cursor-pointer">
                        {e.name}<span className="ml-1 text-muted-foreground">{e.employeeId}</span>
                        <span className="ml-2 text-xs text-muted-foreground">{e.department}</span>
                      </label>
                      {!e.hasCompensation && <Badge variant="outline" className="border-amber-300 text-amber-700">{t("payroll:pick.noCompensation")}</Badge>}
                      {e.joinedThisMonth && <Badge variant="outline">{t("payroll:pick.joined")}</Badge>}
                      {e.leftThisMonth && <Badge variant="outline">{t("payroll:pick.left")}</Badge>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{t("payroll:pick.count", { selected: selected.size, total })}</span>
              {noCompensation > 0 && <span className="text-amber-700">{t("payroll:pick.noCompensationWarning", { count: noCompensation })}</span>}
            </div>
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common:actions.cancel")}</Button>
          <Button className="bg-hrms-accent" disabled={busy || !data || selected.size === 0} onClick={() => onConfirm([...selected])}>
            {t("payroll:pick.confirm", { count: selected.size })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default GenerateSnapshotDialog;
