import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { todayStr } from "@/lib/taipeiDate";
import { compensationApi } from "@/services/compensationApi";
import { Compensation, FixedItem, InsuredSuggestion } from "@/types/compensation";

interface Props {
  employeeId: string | null;
  employeeName?: string;
  onClose: () => void;
  onChanged?: () => void;
}

const emptyForm = {
  effectiveDate: "", monthlySalary: "", laborInsuredSalary: "", healthInsuredSalary: "",
  pensionWage: "", voluntaryPensionRate: "", healthDependents: "", mealExempt: "", notes: "",
  payType: "monthly" as "monthly" | "hourly", hourlyRate: "", hourlyMode: "flex" as "shift" | "flex", hourlyBreakMinutes: "",
};

type ItemRow = { name: string; amount: string; kind: "add" | "deduct"; includeInInsured: boolean; includeInHourly: boolean; taxable: boolean };
const toRow = (i: FixedItem): ItemRow => ({ name: i.name, amount: String(i.amount), kind: i.kind, includeInInsured: i.includeInInsured, includeInHourly: i.includeInHourly, taxable: i.taxable });
const INSURED_KEYS = ["laborInsuredSalary", "healthInsuredSalary", "pensionWage"] as const;
const num = (v: string) => (v === "" ? null : Number(v));
const money = (v: number | null) => (v === null ? "—" : v.toLocaleString());
const errorDescription = (error: unknown) => (error instanceof Error ? error.message : undefined);

const CompensationDialog = ({ employeeId, employeeName, onClose, onChanged }: Props) => {
  const { t } = useTranslation(["employees", "common"]);
  const [records, setRecords] = useState<Compensation[]>([]);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState<typeof emptyForm | null>(null); // null = 不顯示表單
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<Compensation | null>(null);
  const [saving, setSaving] = useState(false);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [suggestion, setSuggestion] = useState<InsuredSuggestion | null>(null);
  const touched = useRef(new Set<string>()); // 使用者手動改過的投保欄位，自動帶入不再覆蓋

  const load = useCallback(async () => {
    if (!employeeId) return;
    try {
      setLoading(true);
      setRecords(await compensationApi.list(employeeId));
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: errorDescription(error) });
    } finally {
      setLoading(false);
    }
  }, [employeeId, t]);

  useEffect(() => {
    setForm(null);
    setEditingId(null);
    load();
  }, [load]);

  const today = todayStr();
  // 目前生效的是「生效日 <= 今天」中最新的一筆（列表已依生效日由新到舊排序）
  const currentId = records.find((r) => r.effectiveDate <= today)?.id;

  const openAdd = () => {
    const latest = records[0];
    // 預設帶入最新一筆的內容，只改有變動的欄位即可
    setItems((latest?.fixedItems ?? []).map(toRow));
    setSuggestion(null);
    touched.current.clear();
    setForm(latest ? {
      effectiveDate: today, monthlySalary: String(latest.monthlySalary),
      laborInsuredSalary: latest.laborInsuredSalary === null ? "" : String(latest.laborInsuredSalary),
      healthInsuredSalary: latest.healthInsuredSalary === null ? "" : String(latest.healthInsuredSalary),
      pensionWage: latest.pensionWage === null ? "" : String(latest.pensionWage),
      voluntaryPensionRate: latest.voluntaryPensionRate === null ? "" : String(latest.voluntaryPensionRate),
      healthDependents: latest.healthDependents === null ? "" : String(latest.healthDependents),
      mealExempt: latest.mealExempt === null ? "" : String(latest.mealExempt), notes: "",
      payType: latest.payType ?? "monthly", hourlyRate: latest.hourlyRate === null ? "" : String(latest.hourlyRate),
      hourlyMode: latest.hourlyMode ?? "flex", hourlyBreakMinutes: latest.payType === "hourly" ? String(latest.hourlyBreakMinutes ?? 0) : "",
    } : { ...emptyForm, effectiveDate: today });
    setEditingId(null);
  };

  const openEdit = (r: Compensation) => {
    setItems(r.fixedItems.map(toRow));
    setSuggestion(null);
    touched.current = new Set(INSURED_KEYS); // 編輯既有紀錄時，已存的金額視為人工確認過，不自動覆蓋
    setForm({
      effectiveDate: r.effectiveDate, monthlySalary: String(r.monthlySalary),
      laborInsuredSalary: r.laborInsuredSalary === null ? "" : String(r.laborInsuredSalary),
      healthInsuredSalary: r.healthInsuredSalary === null ? "" : String(r.healthInsuredSalary),
      pensionWage: r.pensionWage === null ? "" : String(r.pensionWage),
      voluntaryPensionRate: r.voluntaryPensionRate === null ? "" : String(r.voluntaryPensionRate),
      healthDependents: r.healthDependents === null ? "" : String(r.healthDependents),
      mealExempt: r.mealExempt === null ? "" : String(r.mealExempt), notes: r.notes ?? "",
      payType: r.payType ?? "monthly", hourlyRate: r.hourlyRate === null ? "" : String(r.hourlyRate),
      hourlyMode: r.hourlyMode ?? "flex", hourlyBreakMinutes: r.payType === "hourly" ? String(r.hourlyBreakMinutes ?? 0) : "",
    });
    setEditingId(r.id);
  };

  const cleanItems = (): FixedItem[] =>
    items.filter((i) => i.name.trim() || i.amount).map((i) => ({ name: i.name.trim(), amount: Number(i.amount), kind: i.kind, includeInInsured: i.includeInInsured, includeInHourly: i.includeInHourly, taxable: i.taxable }));

  const updateItem = (index: number, patch: Partial<(typeof items)[number]>) => {
    setItems((list) => list.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    setSuggestion(null);
  };

  // 月薪、津貼或生效日變動時，依「月薪＋計入投保的津貼」對級距表，自動帶入還沒被手動改過的投保欄位
  const itemsKey = JSON.stringify(cleanItems());
  const salaryKey = form?.monthlySalary ?? "";
  const dateKey = form?.effectiveDate ?? "";
  const open = form !== null;
  const hourlyMode = form?.payType === "hourly";
  useEffect(() => {
    const salary = Number(salaryKey);
    if (!open || hourlyMode || !Number.isInteger(salary) || salary <= 0) { setSuggestion(null); return; }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const s = await compensationApi.suggest(salary, JSON.parse(itemsKey), dateKey);
        if (cancelled) return;
        setSuggestion(s);
        const next: Partial<Record<(typeof INSURED_KEYS)[number], string>> = {};
        if (s.labor !== null && !touched.current.has("laborInsuredSalary")) next.laborInsuredSalary = String(s.labor);
        if (s.health !== null && !touched.current.has("healthInsuredSalary")) next.healthInsuredSalary = String(s.health);
        if (s.pension !== null && !touched.current.has("pensionWage")) next.pensionWage = String(s.pension);
        if (Object.keys(next).length > 0) setForm((f) => (f ? { ...f, ...next } : f));
      } catch { /* 沒有級距表時維持手動填寫 */ }
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, hourlyMode, salaryKey, itemsKey, dateKey]);

  // 手動改過的欄位不再自動覆蓋；按「重新帶入」可恢復自動
  const resetToSuggestion = () => {
    touched.current.clear();
    if (!suggestion || !form) return;
    setForm({
      ...form,
      laborInsuredSalary: suggestion.labor === null ? form.laborInsuredSalary : String(suggestion.labor),
      healthInsuredSalary: suggestion.health === null ? form.healthInsuredSalary : String(suggestion.health),
      pensionWage: suggestion.pension === null ? form.pensionWage : String(suggestion.pension),
    });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || !employeeId) return;
    const data = {
      effectiveDate: form.effectiveDate, monthlySalary: Number(form.monthlySalary), payType: form.payType, hourlyRate: form.payType === "hourly" ? Number(form.hourlyRate) : null,
      hourlyMode: form.hourlyMode, hourlyBreakMinutes: form.hourlyBreakMinutes === "" ? undefined : Number(form.hourlyBreakMinutes),
      laborInsuredSalary: num(form.laborInsuredSalary), healthInsuredSalary: num(form.healthInsuredSalary),
      pensionWage: num(form.pensionWage), voluntaryPensionRate: num(form.voluntaryPensionRate),
      healthDependents: num(form.healthDependents), mealExempt: num(form.mealExempt), notes: form.notes.trim() || null,
      fixedItems: cleanItems(),
    };
    try {
      setSaving(true);
      if (editingId) await compensationApi.update(editingId, data);
      else await compensationApi.create(employeeId, data);
      toast.success(t("common:common.saveSuccess"));
      setForm(null);
      setEditingId(null);
      await load();
      onChanged?.();
    } catch (error) {
      toast.error(t("common:common.saveFailed"), { description: errorDescription(error) });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    try {
      await compensationApi.remove(deleting.id);
      toast.success(t("common:common.deleteSuccess"));
      await load();
      onChanged?.();
    } catch (error) {
      toast.error(t("common:common.deleteFailed"), { description: errorDescription(error) });
    } finally {
      setDeleting(null);
    }
  };

  // 新增紀錄時，和上一筆比較：投保基準（月薪＋計入投保的津貼）或投保金額變了，明確告訴人資變了什麼、為什麼
  const insuredBase = (salary: number, list: { kind?: string; amount: number | string; includeInInsured?: boolean }[]) =>
    salary + list.filter((i) => i.kind === "add" && i.includeInInsured).reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
  const previous = !editingId && form && form.payType !== "hourly" ? records[0] : undefined;
  const insuredChange = previous && previous.payType !== "hourly" ? (() => {
    const labels: [keyof typeof emptyForm, "laborInsuredSalary" | "healthInsuredSalary" | "pensionWage", string][] = [
      ["laborInsuredSalary", "laborInsuredSalary", t("employees:compensation.insuredShort.labor")],
      ["healthInsuredSalary", "healthInsuredSalary", t("employees:compensation.insuredShort.health")],
      ["pensionWage", "pensionWage", t("employees:compensation.insuredShort.pension")],
    ];
    const changes = labels
      .map(([formKey, recKey, label]) => ({ label, before: previous[recKey], after: form[formKey] === "" ? null : Number(form[formKey]) }))
      .filter((c) => c.before !== null && c.after !== null && c.before !== c.after)
      .map((c) => `${c.label} ${Number(c.before).toLocaleString()} → ${Number(c.after).toLocaleString()}`);
    if (changes.length === 0) return null;
    const before = insuredBase(Number(previous.monthlySalary), previous.fixedItems as { kind?: string; amount: number; includeInInsured?: boolean }[]);
    const after = insuredBase(Number(form.monthlySalary) || 0, cleanItems() as { kind?: string; amount: number; includeInInsured?: boolean }[]);
    return { changes: changes.join("、"), before, after };
  })() : null;

  const field = (key: keyof typeof emptyForm, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1">
      <Label>{label}</Label>
      <Input value={form?.[key] ?? ""} onChange={(e) => { if ((INSURED_KEYS as readonly string[]).includes(key)) touched.current.add(key); setForm((f) => (f ? { ...f, [key]: e.target.value } : f)); }} {...props} />
    </div>
  );

  return (
    <Dialog open={!!employeeId} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("employees:compensation.title")}{employeeName ? ` · ${employeeName}` : ""}</DialogTitle>
          <DialogDescription>{t("employees:compensation.description")}</DialogDescription>
        </DialogHeader>

        <div className="flex justify-end">
          <Button onClick={openAdd} disabled={!!form} className="bg-hrms-accent">
            <Plus className="mr-2 h-4 w-4" /> {t("employees:compensation.add")}
          </Button>
        </div>

        {form && (
          <form onSubmit={save} className="space-y-4 rounded-md border p-4">
            <h4 className="font-semibold">{editingId ? t("employees:compensation.editTitle") : t("employees:compensation.addTitle")}</h4>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
              {field("effectiveDate", t("employees:compensation.effectiveDate"), { type: "date", required: true })}
              <div className="space-y-1">
                <Label>{t("employees:compensation.payType")}</Label>
                <Select value={form.payType} onValueChange={(v) => setForm({ ...form, payType: v as "monthly" | "hourly" })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monthly">{t("employees:compensation.payMonthly")}</SelectItem>
                    <SelectItem value="hourly">{t("employees:compensation.payHourly")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {form.payType === "hourly"
                ? field("hourlyRate", t("employees:compensation.hourlyRate"), { type: "number", min: 0.01, step: 0.01, required: true })
                : field("monthlySalary", t("employees:compensation.monthlySalary"), { type: "number", min: 1, step: 1, required: true })}
              {form.payType === "hourly" && (
                <>
                  <div className="space-y-1">
                    <Label>{t("employees:compensation.hourlyMode")}</Label>
                    <Select value={form.hourlyMode} onValueChange={(v) => setForm({ ...form, hourlyMode: v as "shift" | "flex", hourlyBreakMinutes: form.hourlyBreakMinutes === "" ? (v === "shift" ? "60" : "0") : form.hourlyBreakMinutes })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="shift">{t("employees:compensation.modeShift")}</SelectItem>
                        <SelectItem value="flex">{t("employees:compensation.modeFlex")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {field("hourlyBreakMinutes", t("employees:compensation.hourlyBreak"), { type: "number", min: 0, max: 180, step: 5, placeholder: form.hourlyMode === "shift" ? "60" : "0" })}
                </>
              )}
              {form.payType !== "hourly" && field("mealExempt", t("employees:compensation.mealExempt"), { type: "number", min: 0, step: 1 })}
              {field("healthDependents", t("employees:compensation.healthDependents"), { type: "number", min: 0, step: 1 })}
              {field("laborInsuredSalary", t("employees:compensation.laborInsuredSalary"), { type: "number", min: 0, step: 1 })}
              {field("healthInsuredSalary", t("employees:compensation.healthInsuredSalary"), { type: "number", min: 0, step: 1 })}
              {field("pensionWage", t("employees:compensation.pensionWage"), { type: "number", min: 0, step: 1 })}
              {field("voluntaryPensionRate", t("employees:compensation.voluntaryPensionRate"), { type: "number", min: 0, max: 6, step: 0.5 })}
            </div>
            {form.payType === "hourly"
              ? <p className="text-xs text-amber-700">{t("employees:compensation.hourlyHint")}</p>
              : <p className="text-xs text-muted-foreground">{t("employees:compensation.mealExemptHint")}</p>}
            <div className="space-y-2 rounded-md border bg-muted/30 p-3">
              <div className="flex items-center justify-between">
                <Label>{t("employees:compensation.fixedItems")}</Label>
                <Button type="button" size="sm" variant="outline" onClick={() => setItems((l) => [...l, { name: "", amount: "", kind: "add", includeInInsured: true, includeInHourly: false, taxable: true }])}>
                  <Plus className="mr-1 h-3 w-3" /> {t("employees:compensation.addFixedItem")}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t("employees:compensation.fixedItemsHint")}</p>
              {items.map((item, index) => (
                <div key={index} className="flex flex-wrap items-center gap-2">
                  <Select value={item.kind} onValueChange={(v) => updateItem(index, { kind: v as "add" | "deduct" })}>
                    <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="add">{t("employees:compensation.kindAdd")}</SelectItem>
                      <SelectItem value="deduct">{t("employees:compensation.kindDeduct")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input className="w-44" placeholder={t("employees:compensation.fixedItemName")} value={item.name} onChange={(e) => updateItem(index, { name: e.target.value })} />
                  <Input className="w-28" type="number" min={1} step={1} placeholder={t("employees:compensation.fixedItemAmount")} value={item.amount} onChange={(e) => updateItem(index, { amount: e.target.value })} />
                  {item.kind === "add" && (
                    <>
                      <label className="flex items-center gap-1 text-xs"><Checkbox checked={item.includeInInsured} onCheckedChange={(v) => updateItem(index, { includeInInsured: v === true })} />{t("employees:compensation.includeInInsured")}</label>
                      <label className="flex items-center gap-1 text-xs"><Checkbox checked={item.includeInHourly} onCheckedChange={(v) => updateItem(index, { includeInHourly: v === true })} />{t("employees:compensation.includeInHourly")}</label>
                      <label className="flex items-center gap-1 text-xs"><Checkbox checked={item.taxable} onCheckedChange={(v) => updateItem(index, { taxable: v === true })} />{t("employees:compensation.taxable")}</label>
                    </>
                  )}
                  <Button type="button" size="icon" variant="ghost" onClick={() => { setItems((l) => l.filter((_, i) => i !== index)); setSuggestion(null); }}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>{suggestion ? t("employees:compensation.autoFilled", { base: suggestion.base.toLocaleString() }) : t("employees:compensation.autoFillOff")}</span>
              {suggestion && <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={resetToSuggestion}>{t("employees:compensation.refill")}</Button>}
            </div>
            {insuredChange && (
              <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
                {insuredChange.before !== insuredChange.after
                  ? t("employees:compensation.insuredChangedBase", { before: insuredChange.before.toLocaleString(), after: insuredChange.after.toLocaleString(), changes: insuredChange.changes })
                  : t("employees:compensation.insuredChangedSame", { changes: insuredChange.changes })}
              </p>
            )}
            <p className="text-xs text-muted-foreground">{t("employees:compensation.formHint")}</p>
            <div className="space-y-1">
              <Label>{t("common:table.note")}</Label>
              <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => { setForm(null); setEditingId(null); }}>{t("common:actions.cancel")}</Button>
              <Button type="submit" disabled={saving}>{t("common:actions.save")}</Button>
            </div>
          </form>
        )}

        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("employees:compensation.effectiveDate")}</TableHead>
                <TableHead>{t("employees:compensation.monthlySalary")}</TableHead>
                <TableHead>{t("employees:compensation.fixedItems")}</TableHead>
                <TableHead>{t("employees:compensation.laborInsuredSalary")}</TableHead>
                <TableHead>{t("employees:compensation.healthInsuredSalary")}</TableHead>
                <TableHead>{t("employees:compensation.pensionWage")}</TableHead>
                <TableHead>{t("employees:compensation.voluntaryPensionRate")}</TableHead>
                <TableHead>{t("employees:compensation.healthDependents")}</TableHead>
                <TableHead>{t("employees:compensation.changedBy")}</TableHead>
                <TableHead className="text-right">{t("common:table.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={10} className="py-6 text-center">{t("common:common.loading")}</TableCell></TableRow>
              ) : records.length === 0 ? (
                <TableRow><TableCell colSpan={10} className="py-6 text-center text-muted-foreground">{t("employees:compensation.empty")}</TableCell></TableRow>
              ) : records.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    {r.effectiveDate}
                    {r.id === currentId && <Badge className="ml-2">{t("employees:compensation.current")}</Badge>}
                    {r.effectiveDate > today && <Badge variant="outline" className="ml-2">{t("employees:compensation.scheduled")}</Badge>}
                  </TableCell>
                  <TableCell className="font-medium">
                    {r.payType === "hourly" ? t("employees:compensation.hourlyWithMode", { rate: r.hourlyRate, mode: t(r.hourlyMode === "shift" ? "employees:compensation.modeShiftShort" : "employees:compensation.modeFlexShort") }) : money(r.monthlySalary)}
                    {r.mealExempt ? <span className="block text-xs font-normal text-muted-foreground">{t("employees:compensation.mealIncluded", { amount: r.mealExempt.toLocaleString() })}</span> : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs">
                    {r.fixedItems.length === 0 ? "—" : r.fixedItems.map((i) => `${i.name} ${i.amount.toLocaleString()}${i.kind === "deduct" ? t("employees:compensation.deductMark") : i.includeInInsured ? "" : t("employees:compensation.notInsuredMark")}`).join("、")}
                  </TableCell>
                  <TableCell>{money(r.laborInsuredSalary)}</TableCell>
                  <TableCell>{money(r.healthInsuredSalary)}</TableCell>
                  <TableCell>{money(r.pensionWage)}</TableCell>
                  <TableCell>{r.voluntaryPensionRate === null ? "—" : `${r.voluntaryPensionRate}%`}</TableCell>
                  <TableCell>{r.healthDependents ?? "—"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{r.changedBy ?? "—"}</TableCell>
                  <TableCell className="space-x-2 text-right">
                    <Button size="sm" variant="outline" onClick={() => openEdit(r)}>{t("common:actions.edit")}</Button>
                    <Button size="sm" variant="outline" onClick={() => setDeleting(r)}>{t("common:actions.delete")}</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("common:common.confirmDelete")}</AlertDialogTitle>
              <AlertDialogDescription>{t("employees:compensation.deleteHint", { date: deleting?.effectiveDate })}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
              <AlertDialogAction onClick={remove}>{t("common:actions.delete")}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
};

export default CompensationDialog;
