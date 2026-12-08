import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { payrollApi } from "@/services/payrollApi";
import { MonthInputs } from "@/types/payroll";

interface Props {
  month: string;
  employeeId: string;
  employeeName: string;
  onApplied: () => void; // 儲存完成後重新計算這個月的試算
}

type Row = { kind: "add" | "deduct"; name: string; amount: string; original: boolean };
const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);
const num = (v: string) => (v.trim() === "" ? null : Number(v));

// 試算明細表上的鉛筆：直接修改這個人這個月的遲到時數、工時（時薪人員）與加項／扣項，儲存後自動重新計算
const InlineInputsPopover = ({ month, employeeId, employeeName, onApplied }: Props) => {
  const { t } = useTranslation(["payroll", "common"]);
  const [open, setOpen] = useState(false);
  const [inputs, setInputs] = useState<MonthInputs | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [late, setLate] = useState("");
  const [hours, setHours] = useState("");
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const data = await payrollApi.monthInputs(month);
      setInputs(data);
      const merged = new Map<string, Row>();
      for (const a of data.adjustments.filter((x) => x.employeeId === employeeId)) {
        const key = `${a.kind}|${a.name}`;
        const prev = merged.get(key);
        merged.set(key, { kind: a.kind, name: a.name, amount: String((prev ? Number(prev.amount) : 0) + a.amount), original: true });
      }
      setRows([...merged.values()]);
      const override = data.lateOverrides.find((o) => o.employeeId === employeeId);
      setLate(override ? String(override.hours) : "");
      const hourly = data.hourly.find((h) => h.employeeId === employeeId);
      setHours(hourly?.hours == null ? "" : String(hourly.hours));
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: errorText(error) });
      setOpen(false);
    }
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) { setInputs(null); load(); }
  };

  const hourly = inputs?.hourly.find((h) => h.employeeId === employeeId);
  const autoLate = inputs?.lateAuto[employeeId];
  const currentOverride = inputs?.lateOverrides.find((o) => o.employeeId === employeeId);

  const save = async () => {
    if (!inputs) return;
    try {
      setSaving(true);
      const originals = new Set(inputs.adjustments.filter((a) => a.employeeId === employeeId).map((a) => `${a.kind}|${a.name}`));
      const kept = new Set(rows.filter((r) => r.name.trim()).map((r) => `${r.kind}|${r.name.trim()}`));
      const cells = [
        ...[...originals].filter((k) => !kept.has(k)).map((k) => ({ employeeId, kind: k.split("|")[0] as "add" | "deduct", name: k.slice(k.indexOf("|") + 1), amount: null as number | null })),
        ...rows.filter((r) => r.name.trim()).map((r) => ({ employeeId, kind: r.kind, name: r.name.trim(), amount: num(r.amount) })),
      ];
      if (cells.length > 0) await payrollApi.setAdjustmentCells(month, cells);
      if ((num(late) ?? null) !== (currentOverride?.hours ?? null)) await payrollApi.setLateOverride(month, employeeId, num(late));
      if (hourly && (num(hours) ?? null) !== hourly.hours) await payrollApi.setWorkHours(month, employeeId, num(hours));
      setOpen(false);
      onApplied();
    } catch (error) {
      toast.error(t("common:common.saveFailed"), { description: errorText(error) });
    } finally {
      setSaving(false);
    }
  };

  const update = (index: number, patch: Partial<Row>) => setRows((list) => list.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button type="button" title={t("payroll:inline.edit")} className="ml-1 inline-flex align-middle text-muted-foreground hover:text-primary"><Pencil className="h-3 w-3" /></button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[26rem] space-y-3 text-sm">
        <div className="font-semibold">{employeeName} · {t("payroll:inline.title", { month })}</div>
        {!inputs ? <Loader2 className="mx-auto h-5 w-5 animate-spin" /> : (
          <>
            {hourly && (
              <label className="flex items-center justify-between gap-2">
                <span>{t("payroll:adjust.workHours")}<span className="ml-1 text-xs text-muted-foreground">{t("payroll:inline.punched", { hours: hourly.autoHours })}</span></span>
                <Input className="h-8 w-28 text-right" value={hours} placeholder={t("payroll:adjust.notEntered")} onChange={(e) => setHours(e.target.value)} />
              </label>
            )}
            {!hourly && (
              <label className="flex items-center justify-between gap-2">
                <span>{t("payroll:adjust.lateHours")}<span className="ml-1 text-xs text-muted-foreground">{autoLate ? t("payroll:inline.auto", { hours: autoLate }) : ""}</span></span>
                <Input className={`h-8 w-28 text-right ${currentOverride ? "border-amber-400 bg-amber-50" : ""}`} value={late} placeholder={autoLate ? String(autoLate) : "0"} onChange={(e) => setLate(e.target.value)} />
              </label>
            )}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium">{t("payroll:inline.items")}</span>
                <Button type="button" size="sm" variant="outline" className="h-7 px-2" onClick={() => setRows((l) => [...l, { kind: "add", name: "", amount: "", original: false }])}><Plus className="mr-1 h-3 w-3" />{t("common:actions.add")}</Button>
              </div>
              {rows.length === 0 && <p className="text-xs text-muted-foreground">{t("payroll:inline.noItems")}</p>}
              <datalist id={`cols-${employeeId}`}>{(inputs.columns ?? []).map((c) => <option key={`${c.kind}|${c.name}`} value={c.name} />)}</datalist>
              {rows.map((r, i) => (
                <div key={i} className="flex items-center gap-1">
                  <Select value={r.kind} onValueChange={(v) => update(i, { kind: v as "add" | "deduct" })} disabled={r.original}>
                    <SelectTrigger className="h-8 w-20"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="add">{t("payroll:adjust.add")}</SelectItem><SelectItem value="deduct">{t("payroll:adjust.deduct")}</SelectItem></SelectContent>
                  </Select>
                  <Input className="h-8 flex-1" list={`cols-${employeeId}`} value={r.name} disabled={r.original} placeholder={t("payroll:adjust.itemPlaceholder")} onChange={(e) => update(i, { name: e.target.value })} />
                  <Input className="h-8 w-24 text-right" value={r.amount} onChange={(e) => update(i, { amount: e.target.value })} />
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={() => setRows((l) => l.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{t("payroll:inline.hint")}</span>
              <Button size="sm" disabled={saving} onClick={save}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : t("payroll:inline.saveRecalc")}</Button>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
};

export default InlineInputsPopover;
