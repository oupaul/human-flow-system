import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Plus, RefreshCw, Trash2, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { payrollApi } from "@/services/payrollApi";
import { MonthInputs, PayrollEmployeeList } from "@/types/payroll";

interface Props {
  month: string;
  busy: boolean;
  onRecalculate: (employeeIds?: string[]) => void;
}

type Kind = "add" | "deduct";
type Column = { type: "hours" } | { type: "late" } | { type: "adjust"; kind: Kind; name: string };
const keyOf = (employeeId: string, kind: Kind, name: string) => `${employeeId}|${kind}|${name}`;
const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);

// 單一儲存格：離開格子（或按 Enter）時儲存，沒改內容不送出；Enter 跳到下一列同欄，貼上多格資料時交給外層處理
const Cell = ({ value, placeholder, disabled, pos, highlight, onCommit, onPaste }: {
  value: string; placeholder?: string; disabled?: boolean; pos: string; highlight?: boolean;
  onCommit: (value: string) => void; onPaste: (text: string) => void;
}) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value) onCommit(draft); };
  return (
    <Input
      data-cell={pos} className={`h-8 w-24 text-right tabular-nums ${highlight ? "border-amber-400 bg-amber-50" : ""}`} type="text" inputMode="decimal"
      value={draft} placeholder={placeholder} disabled={disabled}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
          const [row, col] = pos.split("-").map(Number);
          (document.querySelector(`[data-cell="${row + 1}-${col}"]:not(:disabled)`) as HTMLInputElement | null)?.focus();
        }
        if (e.key === "Escape") setDraft(value);
      }}
      onPaste={(e) => {
        const text = e.clipboardData.getData("text");
        if (/[\t\n]/.test(text.trim())) { e.preventDefault(); onPaste(text); }
      }}
    />
  );
};

// 本月輸入表：一人一列，工時（時薪人員）、遲到時數與自訂的加項／扣項欄位，直接點格子填寫
const MonthInputsGrid = ({ month, busy, onRecalculate }: Props) => {
  const { t } = useTranslation(["payroll", "common"]);
  const [inputs, setInputs] = useState<MonthInputs | null>(null);
  const [list, setList] = useState<PayrollEmployeeList | null>(null);
  const [newColumn, setNewColumn] = useState({ kind: "add" as Kind, name: "" });
  const [removing, setRemoving] = useState<{ kind: Kind; name: string } | null>(null);

  const load = useCallback(async () => {
    if (!month) return;
    try {
      const [data, employees] = await Promise.all([payrollApi.monthInputs(month), payrollApi.employees(month)]);
      setInputs(data);
      setList(employees);
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: errorText(error) });
    }
  }, [month, t]);

  useEffect(() => { setInputs(null); setList(null); load(); }, [load]);

  const locked = list?.snapshotStatus === "locked";
  const employees = useMemo(() => list?.employees ?? [], [list]);
  const hourlyMap = useMemo(() => new Map((inputs?.hourly ?? []).map((h) => [h.employeeId, h])), [inputs]);
  const overrideMap = useMemo(() => new Map((inputs?.lateOverrides ?? []).map((o) => [o.employeeId, o.hours])), [inputs]);
  const hasHourly = hourlyMap.size > 0;

  const columns = useMemo<Column[]>(() => [
    ...(hasHourly ? [{ type: "hours" } as Column] : []),
    { type: "late" },
    ...(inputs?.columns ?? []).map((c) => ({ type: "adjust", kind: c.kind, name: c.name }) as Column),
  ], [hasHourly, inputs]);

  const amounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of inputs?.adjustments ?? []) map.set(keyOf(a.employeeId, a.kind, a.name), (map.get(keyOf(a.employeeId, a.kind, a.name)) ?? 0) + a.amount);
    return map;
  }, [inputs]);

  const run = async (action: () => Promise<unknown>, success?: string) => {
    try {
      await action();
      if (success) toast.success(success);
      await load();
    } catch (error) {
      toast.error(t("common:common.saveFailed"), { description: errorText(error) });
      await load();
    }
  };

  const num = (v: string) => (v.trim() === "" ? null : Number(v));

  // 把一個儲存格的輸入轉成對應的儲存動作
  const save = (employeeId: string, column: Column, value: string) => {
    if (column.type === "late") return payrollApi.setLateOverride(month, employeeId, num(value));
    if (column.type === "hours") return payrollApi.setWorkHours(month, employeeId, num(value));
    return payrollApi.setAdjustmentCells(month, [{ employeeId, kind: column.kind, name: column.name, amount: num(value) }]);
  };

  const commit = (employeeId: string, column: Column, value: string) => run(() => save(employeeId, column, value));

  // 從 Excel 貼上：以目前儲存格為左上角，往右、往下填入；時薪欄只填時薪人員
  const paste = (row: number, col: number, text: string) => {
    const lines = text.replace(/\r/g, "").replace(/\n+$/, "").split("\n").map((l) => l.split("\t"));
    run(async () => {
      const adjust: { employeeId: string; kind: Kind; name: string; amount: number | null }[] = [];
      const others: Promise<unknown>[] = [];
      lines.forEach((cells, r) => cells.forEach((raw, c) => {
        const employee = employees[row + r];
        const column = columns[col + c];
        if (!employee || !column) return;
        const value = raw.trim().replace(/,/g, "");
        if (column.type === "hours" && !hourlyMap.has(employee.employeeId)) return;
        if (column.type === "adjust") adjust.push({ employeeId: employee.employeeId, kind: column.kind, name: column.name, amount: num(value) });
        else others.push(save(employee.employeeId, column, value));
      }));
      if (adjust.length > 0) await payrollApi.setAdjustmentCells(month, adjust);
      await Promise.all(others);
    }, t("payroll:grid.pasted"));
  };

  const sum = (column: Column) => {
    if (column.type === "adjust") return employees.reduce((s, e) => s + (amounts.get(keyOf(e.employeeId, column.kind, column.name)) ?? 0), 0);
    if (column.type === "late") return employees.reduce((s, e) => s + (overrideMap.get(e.employeeId) ?? inputs?.lateAuto[e.employeeId] ?? 0), 0);
    return employees.reduce((s, e) => s + (hourlyMap.get(e.employeeId)?.hours ?? 0), 0);
  };

  const addColumn = () => {
    const name = newColumn.name.trim();
    if (!name) return;
    run(async () => { await payrollApi.addAdjustmentColumn(month, newColumn.kind, name); setNewColumn({ ...newColumn, name: "" }); });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("payroll:grid.title", { month })}</CardTitle>
        <CardDescription>{t("payroll:grid.hint")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={newColumn.kind} onValueChange={(v) => setNewColumn({ ...newColumn, kind: v as Kind })}>
            <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="add">{t("payroll:adjust.add")}</SelectItem>
              <SelectItem value="deduct">{t("payroll:adjust.deduct")}</SelectItem>
            </SelectContent>
          </Select>
          <Input className="w-44" value={newColumn.name} disabled={locked} placeholder={t("payroll:grid.columnPlaceholder")}
            onChange={(e) => setNewColumn({ ...newColumn, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") addColumn(); }} />
          <Button variant="outline" disabled={locked || !newColumn.name.trim()} onClick={addColumn}><Plus className="mr-1 h-4 w-4" />{t("payroll:grid.addColumn")}</Button>
          <Button variant="outline" disabled={locked} onClick={() => run(() => payrollApi.copyAdjustmentColumns(month), t("payroll:grid.copied"))}><Copy className="mr-1 h-4 w-4" />{t("payroll:grid.copyPrevious")}</Button>
          <div className="ml-auto flex items-center gap-2">
            {locked && <span className="text-xs text-amber-700">{t("payroll:grid.locked")}</span>}
            <Button disabled={busy || locked || !list} className="bg-hrms-accent" onClick={() => onRecalculate(list && list.previous.length > 0 ? list.previous : undefined)}>
              <RefreshCw className="mr-1 h-4 w-4" />{t("payroll:grid.recalculate")}
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="sticky left-0 bg-background">{t("common:table.name")}</TableHead>
                {columns.map((c) => (
                  <TableHead key={c.type === "adjust" ? `${c.kind}|${c.name}` : c.type} className="whitespace-nowrap text-right">
                    {c.type === "hours" && t("payroll:adjust.workHours")}
                    {c.type === "late" && t("payroll:adjust.lateHours")}
                    {c.type === "adjust" && (
                      <span className="inline-flex items-center gap-1">
                        <span className={c.kind === "deduct" ? "text-red-600" : "text-emerald-700"}>{c.kind === "deduct" ? "−" : "+"}</span>{c.name}
                        {!locked && <button type="button" className="text-muted-foreground hover:text-destructive" onClick={() => setRemoving({ kind: c.kind, name: c.name })}><Trash2 className="h-3 w-3" /></button>}
                      </span>
                    )}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {!list ? (
                <TableRow><TableCell colSpan={columns.length + 1} className="text-center text-muted-foreground">{t("common:common.loading")}</TableCell></TableRow>
              ) : employees.map((e, row) => (
                <TableRow key={e.employeeId}>
                  <TableCell className="sticky left-0 whitespace-nowrap bg-background">{e.name}<span className="ml-1 text-xs text-muted-foreground">{e.employeeId}</span></TableCell>
                  {columns.map((c, col) => {
                    const pos = `${row}-${col}`;
                    const cellKey = c.type === "adjust" ? `${c.kind}|${c.name}` : c.type;
                    if (c.type === "hours") {
                      const h = hourlyMap.get(e.employeeId);
                      return <TableCell key={cellKey} className="text-right">{h
                        ? <Cell pos={pos} disabled={locked} value={h.hours === null ? "" : String(h.hours)} placeholder={String(h.autoHours)} onCommit={(v) => commit(e.employeeId, c, v)} onPaste={(txt) => paste(row, col, txt)} />
                        : <span className="text-muted-foreground">—</span>}</TableCell>;
                    }
                    if (c.type === "late") {
                      const override = overrideMap.get(e.employeeId);
                      const auto = inputs?.lateAuto[e.employeeId];
                      return <TableCell key={cellKey} className="text-right"><Cell pos={pos} disabled={locked} highlight={override !== undefined} value={override === undefined ? "" : String(override)}
                        placeholder={auto ? String(auto) : ""} onCommit={(v) => commit(e.employeeId, c, v)} onPaste={(txt) => paste(row, col, txt)} /></TableCell>;
                    }
                    const amount = amounts.get(keyOf(e.employeeId, c.kind, c.name));
                    return <TableCell key={cellKey} className="text-right"><Cell pos={pos} disabled={locked} value={amount === undefined ? "" : String(amount)} onCommit={(v) => commit(e.employeeId, c, v)} onPaste={(txt) => paste(row, col, txt)} /></TableCell>;
                  })}
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="sticky left-0 bg-muted/50 font-medium">{t("payroll:grid.total")}</TableCell>
                {columns.map((c) => (
                  <TableCell key={c.type === "adjust" ? `${c.kind}|${c.name}` : c.type} className="text-right font-medium tabular-nums">
                    {Math.round(sum(c) * 1000) / 1000 === 0 ? "—" : (Math.round(sum(c) * 1000) / 1000).toLocaleString()}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          </Table>
        </div>
        <p className="text-xs text-muted-foreground">{inputs?.lateEnabled ? t("payroll:grid.lateOn") : t("payroll:grid.lateOff")} {t("payroll:grid.tips")}</p>
      </CardContent>

      <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("payroll:grid.removeTitle", { name: removing?.name })}</AlertDialogTitle>
            <AlertDialogDescription>{t("payroll:grid.removeBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const r = removing; setRemoving(null); if (r) run(() => payrollApi.removeAdjustmentColumn(month, r.kind, r.name)); }}>{t("common:actions.delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

export default MonthInputsGrid;
