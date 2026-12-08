import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { payrollApi } from "@/services/payrollApi";
import { MonthInputs, PayrollEmployeeList } from "@/types/payroll";

interface Props {
  open: boolean;
  month: string;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);

// 這個月的當月加扣項（獎金、借支、更正補發等一次性項目）與遲到時數（自動計算結果可人工覆寫）。
// 每月固定的項目請放在員工薪資紀錄的固定津貼／固定扣項
const AdjustmentsDialog = ({ open, month, onOpenChange, onChanged }: Props) => {
  const { t } = useTranslation(["payroll", "common"]);
  const [inputs, setInputs] = useState<MonthInputs | null>(null);
  const [people, setPeople] = useState<PayrollEmployeeList["employees"]>([]);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({ employeeId: "", kind: "add" as "add" | "deduct", name: "", amount: "", note: "" });
  const [lateDraft, setLateDraft] = useState<Record<string, string>>({});
  const [hoursDraft, setHoursDraft] = useState<Record<string, string>>({});

  const nameOf = useMemo(() => new Map(people.map((p) => [p.employeeId, p.name])), [people]);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const [data, list] = await Promise.all([payrollApi.monthInputs(month), payrollApi.employees(month)]);
      setInputs(data);
      setPeople(list.employees);
      setLateDraft({});
      setHoursDraft({});
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: errorText(error) });
    } finally {
      setLoading(false);
    }
  }, [month, t]);

  useEffect(() => { if (open) load(); }, [open, load]);

  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
      toast.success(t("common:common.saveSuccess"));
      await load();
      onChanged();
    } catch (error) {
      toast.error(t("common:common.saveFailed"), { description: errorText(error) });
    }
  };

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      await payrollApi.createAdjustment({ month, employeeId: form.employeeId, kind: form.kind, name: form.name.trim(), amount: Number(form.amount), note: form.note.trim() || null });
      setForm({ ...form, name: "", amount: "", note: "" });
    });
  };

  // 遲到清單：有自動計算結果或有人工覆寫的人
  const lateIds = useMemo(() => {
    const ids = new Set<string>([...Object.keys(inputs?.lateAuto ?? {}), ...(inputs?.lateOverrides ?? []).map((o) => o.employeeId)]);
    return [...ids];
  }, [inputs]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("payroll:adjust.title", { month })}</DialogTitle>
          <DialogDescription>{t("payroll:adjust.hint")}</DialogDescription>
        </DialogHeader>
        {loading && !inputs ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : (
          <div className="space-y-6">
            {(inputs?.hourly ?? []).length > 0 && (
              <section className="space-y-2">
                <h4 className="text-sm font-semibold">{t("payroll:adjust.hourlyTitle")}</h4>
                <p className="text-xs text-muted-foreground">{t("payroll:adjust.hourlyHint")}</p>
                <div className="rounded-md border">
                  <Table>
                    <TableHeader><TableRow>
                      <TableHead>{t("common:table.name")}</TableHead><TableHead className="text-right">{t("payroll:adjust.hourlyRate")}</TableHead>
                      <TableHead className="text-right">{t("payroll:adjust.punchHours")}</TableHead><TableHead>{t("payroll:adjust.workHours")}</TableHead><TableHead />
                    </TableRow></TableHeader>
                    <TableBody>
                      {inputs!.hourly.map((h) => {
                        const draft = hoursDraft[h.employeeId] ?? (h.hours === null ? "" : String(h.hours));
                        return (
                          <TableRow key={h.employeeId}>
                            <TableCell>{nameOf.get(h.employeeId) ?? h.employeeId}</TableCell>
                            <TableCell className="text-right tabular-nums">{h.hourlyRate}</TableCell>
                            <TableCell className="text-right tabular-nums">{h.autoHours}</TableCell>
                            <TableCell className="space-x-2">
                              <Input className="inline-block w-28" type="number" min={0} step={0.001} value={draft} placeholder={t("payroll:adjust.notEntered")} onChange={(e) => setHoursDraft({ ...hoursDraft, [h.employeeId]: e.target.value })} />
                              <Button size="sm" variant="outline" onClick={() => run(() => payrollApi.setWorkHours(month, h.employeeId, draft === "" ? null : Number(draft)))}>{t("common:actions.save")}</Button>
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">{draft !== "" ? `= ${Math.round(h.hourlyRate * Number(draft)).toLocaleString()}` : ""}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </section>
            )}
            <section className="space-y-2">
              <h4 className="text-sm font-semibold">{t("payroll:adjust.onceTitle")}</h4>
              <form onSubmit={add} className="flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <Label>{t("common:table.name")}</Label>
                  <Select value={form.employeeId} onValueChange={(v) => setForm({ ...form, employeeId: v })}>
                    <SelectTrigger className="w-44"><SelectValue placeholder={t("payroll:adjust.pickEmployee")} /></SelectTrigger>
                    <SelectContent>{people.map((p) => <SelectItem key={p.employeeId} value={p.employeeId}>{p.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>{t("payroll:adjust.kind")}</Label>
                  <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v as "add" | "deduct" })}>
                    <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="add">{t("payroll:adjust.add")}</SelectItem>
                      <SelectItem value="deduct">{t("payroll:adjust.deduct")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1"><Label>{t("payroll:adjust.itemName")}</Label><Input required className="w-40" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t("payroll:adjust.itemPlaceholder")} /></div>
                <div className="space-y-1"><Label>{t("payroll:detail.amount")}</Label><Input required className="w-28" type="number" min={1} step={1} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
                <div className="space-y-1"><Label>{t("common:table.note")}</Label><Input className="w-40" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
                <Button type="submit" disabled={!form.employeeId}>{t("common:actions.add")}</Button>
              </form>
              <div className="rounded-md border">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>{t("common:table.name")}</TableHead><TableHead>{t("payroll:adjust.kind")}</TableHead><TableHead>{t("payroll:adjust.itemName")}</TableHead>
                    <TableHead className="text-right">{t("payroll:detail.amount")}</TableHead><TableHead>{t("common:table.note")}</TableHead><TableHead />
                  </TableRow></TableHeader>
                  <TableBody>
                    {(inputs?.adjustments ?? []).length === 0 ? (
                      <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{t("common:common.none")}</TableCell></TableRow>
                    ) : inputs!.adjustments.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell>{nameOf.get(a.employeeId) ?? a.employeeId}</TableCell>
                        <TableCell>{a.kind === "add" ? t("payroll:adjust.add") : t("payroll:adjust.deduct")}</TableCell>
                        <TableCell>{a.name}</TableCell>
                        <TableCell className="text-right tabular-nums">{a.kind === "deduct" ? "-" : ""}{a.amount.toLocaleString()}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{a.note ?? ""}</TableCell>
                        <TableCell className="text-right"><Button size="icon" variant="ghost" onClick={() => run(() => payrollApi.deleteAdjustment(a.id))}><Trash2 className="h-4 w-4" /></Button></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>

            <section className="space-y-2">
              <h4 className="text-sm font-semibold">{t("payroll:adjust.lateTitle")}</h4>
              <p className="text-xs text-muted-foreground">{inputs?.lateEnabled ? t("payroll:adjust.lateHintOn") : t("payroll:adjust.lateHintOff")}</p>
              <div className="rounded-md border">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>{t("common:table.name")}</TableHead><TableHead className="text-right">{t("payroll:adjust.lateAuto")}</TableHead>
                    <TableHead>{t("payroll:adjust.lateManual")}</TableHead><TableHead />
                  </TableRow></TableHeader>
                  <TableBody>
                    {lateIds.length === 0 && (
                      <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">{t("payroll:adjust.lateNone")}</TableCell></TableRow>
                    )}
                    {lateIds.map((id) => {
                      const override = inputs?.lateOverrides.find((o) => o.employeeId === id);
                      const draft = lateDraft[id] ?? (override ? String(override.hours) : "");
                      return (
                        <TableRow key={id}>
                          <TableCell>{nameOf.get(id) ?? id}</TableCell>
                          <TableCell className="text-right tabular-nums">{inputs?.lateAuto[id] ?? 0}</TableCell>
                          <TableCell className="space-x-2">
                            <Input className="inline-block w-24" type="number" min={0} step={0.01} value={draft} placeholder={t("payroll:adjust.useAuto")} onChange={(e) => setLateDraft({ ...lateDraft, [id]: e.target.value })} />
                            <Button size="sm" variant="outline" onClick={() => run(() => payrollApi.setLateOverride(month, id, draft === "" ? null : Number(draft)))}>{t("common:actions.save")}</Button>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{override ? t("payroll:adjust.overridden") : ""}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <ManualLate month={month} people={people} onSave={(id, hours) => run(() => payrollApi.setLateOverride(month, id, hours))} />
            </section>
            <p className="text-xs text-muted-foreground">{t("payroll:adjust.regenerate")}</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

// 沒有自動結果的人（例如打卡資料不完整）也能直接補填遲到時數
const ManualLate = ({ people, onSave }: { month: string; people: PayrollEmployeeList["employees"]; onSave: (id: string, hours: number) => void }) => {
  const { t } = useTranslation(["payroll"]);
  const [id, setId] = useState("");
  const [hours, setHours] = useState("");
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Select value={id} onValueChange={setId}>
        <SelectTrigger className="w-44"><SelectValue placeholder={t("payroll:adjust.pickEmployee")} /></SelectTrigger>
        <SelectContent>{people.map((p) => <SelectItem key={p.employeeId} value={p.employeeId}>{p.name}</SelectItem>)}</SelectContent>
      </Select>
      <Input className="w-28" type="number" min={0} step={0.01} value={hours} placeholder={t("payroll:adjust.lateHours")} onChange={(e) => setHours(e.target.value)} />
      <Button size="sm" variant="outline" disabled={!id || hours === ""} onClick={() => { onSave(id, Number(hours)); setHours(""); }}>{t("payroll:adjust.addLate")}</Button>
    </div>
  );
};

export default AdjustmentsDialog;
