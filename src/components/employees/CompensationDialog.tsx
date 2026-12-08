import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Plus, Trash2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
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
  pensionWage: "", voluntaryPensionRate: "", healthDependents: "", notes: "",
};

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
  const [items, setItems] = useState<{ name: string; amount: string; includeInInsured: boolean }[]>([]);
  const [suggestion, setSuggestion] = useState<InsuredSuggestion | null>(null);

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
    setItems((latest?.fixedItems ?? []).map((i) => ({ name: i.name, amount: String(i.amount), includeInInsured: i.includeInInsured })));
    setSuggestion(null);
    setForm(latest ? {
      effectiveDate: today, monthlySalary: String(latest.monthlySalary),
      laborInsuredSalary: latest.laborInsuredSalary === null ? "" : String(latest.laborInsuredSalary),
      healthInsuredSalary: latest.healthInsuredSalary === null ? "" : String(latest.healthInsuredSalary),
      pensionWage: latest.pensionWage === null ? "" : String(latest.pensionWage),
      voluntaryPensionRate: latest.voluntaryPensionRate === null ? "" : String(latest.voluntaryPensionRate),
      healthDependents: latest.healthDependents === null ? "" : String(latest.healthDependents), notes: "",
    } : { ...emptyForm, effectiveDate: today });
    setEditingId(null);
  };

  const openEdit = (r: Compensation) => {
    setItems(r.fixedItems.map((i) => ({ name: i.name, amount: String(i.amount), includeInInsured: i.includeInInsured })));
    setSuggestion(null);
    setForm({
      effectiveDate: r.effectiveDate, monthlySalary: String(r.monthlySalary),
      laborInsuredSalary: r.laborInsuredSalary === null ? "" : String(r.laborInsuredSalary),
      healthInsuredSalary: r.healthInsuredSalary === null ? "" : String(r.healthInsuredSalary),
      pensionWage: r.pensionWage === null ? "" : String(r.pensionWage),
      voluntaryPensionRate: r.voluntaryPensionRate === null ? "" : String(r.voluntaryPensionRate),
      healthDependents: r.healthDependents === null ? "" : String(r.healthDependents), notes: r.notes ?? "",
    });
    setEditingId(r.id);
  };

  const cleanItems = (): FixedItem[] =>
    items.filter((i) => i.name.trim() || i.amount).map((i) => ({ name: i.name.trim(), amount: Number(i.amount), includeInInsured: i.includeInInsured }));

  const updateItem = (index: number, patch: Partial<(typeof items)[number]>) => {
    setItems((list) => list.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    setSuggestion(null);
  };

  // 依「月薪＋計入投保的津貼」算出建議級距（只在這裡顯示，由 HR 決定是否套用）
  const suggest = async () => {
    if (!form) return;
    try {
      setSuggestion(await compensationApi.suggest(Number(form.monthlySalary), cleanItems(), form.effectiveDate));
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: errorDescription(error) });
    }
  };

  const applySuggestion = () => {
    if (!suggestion || !form) return;
    setForm({
      ...form,
      laborInsuredSalary: suggestion.labor === null ? form.laborInsuredSalary : String(suggestion.labor),
      healthInsuredSalary: suggestion.health === null ? form.healthInsuredSalary : String(suggestion.health),
      pensionWage: suggestion.pension === null ? form.pensionWage : String(suggestion.pension),
    });
    setSuggestion(null);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || !employeeId) return;
    const data = {
      effectiveDate: form.effectiveDate, monthlySalary: Number(form.monthlySalary),
      laborInsuredSalary: num(form.laborInsuredSalary), healthInsuredSalary: num(form.healthInsuredSalary),
      pensionWage: num(form.pensionWage), voluntaryPensionRate: num(form.voluntaryPensionRate),
      healthDependents: num(form.healthDependents), notes: form.notes.trim() || null,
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

  const field = (key: keyof typeof emptyForm, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1">
      <Label>{label}</Label>
      <Input value={form?.[key] ?? ""} onChange={(e) => setForm((f) => (f ? { ...f, [key]: e.target.value } : f))} {...props} />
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
              {field("monthlySalary", t("employees:compensation.monthlySalary"), { type: "number", min: 1, step: 1, required: true })}
              {field("healthDependents", t("employees:compensation.healthDependents"), { type: "number", min: 0, step: 1 })}
              {field("laborInsuredSalary", t("employees:compensation.laborInsuredSalary"), { type: "number", min: 0, step: 1 })}
              {field("healthInsuredSalary", t("employees:compensation.healthInsuredSalary"), { type: "number", min: 0, step: 1 })}
              {field("pensionWage", t("employees:compensation.pensionWage"), { type: "number", min: 0, step: 1 })}
              {field("voluntaryPensionRate", t("employees:compensation.voluntaryPensionRate"), { type: "number", min: 0, max: 6, step: 0.5 })}
            </div>
            <div className="space-y-2 rounded-md border bg-muted/30 p-3">
              <div className="flex items-center justify-between">
                <Label>{t("employees:compensation.fixedItems")}</Label>
                <Button type="button" size="sm" variant="outline" onClick={() => setItems((l) => [...l, { name: "", amount: "", includeInInsured: true }])}>
                  <Plus className="mr-1 h-3 w-3" /> {t("employees:compensation.addFixedItem")}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t("employees:compensation.fixedItemsHint")}</p>
              {items.map((item, index) => (
                <div key={index} className="flex flex-wrap items-center gap-2">
                  <Input className="w-48" placeholder={t("employees:compensation.fixedItemName")} value={item.name} onChange={(e) => updateItem(index, { name: e.target.value })} />
                  <Input className="w-32" type="number" min={1} step={1} placeholder={t("employees:compensation.fixedItemAmount")} value={item.amount} onChange={(e) => updateItem(index, { amount: e.target.value })} />
                  <label className="flex items-center gap-1 text-xs">
                    <Checkbox checked={item.includeInInsured} onCheckedChange={(v) => updateItem(index, { includeInInsured: v === true })} />
                    {t("employees:compensation.includeInInsured")}
                  </label>
                  <Button type="button" size="icon" variant="ghost" onClick={() => { setItems((l) => l.filter((_, i) => i !== index)); setSuggestion(null); }}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button type="button" size="sm" variant="outline" disabled={!form.monthlySalary} onClick={suggest}>
                  <Wand2 className="mr-1 h-3 w-3" /> {t("employees:compensation.suggest")}
                </Button>
                {suggestion && (
                  <span className="text-xs">
                    {t("employees:compensation.suggestResult", { base: suggestion.base.toLocaleString(), labor: suggestion.labor?.toLocaleString() ?? "—", health: suggestion.health?.toLocaleString() ?? "—", pension: suggestion.pension?.toLocaleString() ?? "—" })}
                    <Button type="button" size="sm" className="ml-2 h-6 px-2 text-xs" onClick={applySuggestion}>{t("employees:compensation.applySuggestion")}</Button>
                  </span>
                )}
              </div>
            </div>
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
                  <TableCell className="font-medium">{money(r.monthlySalary)}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs">
                    {r.fixedItems.length === 0 ? "—" : r.fixedItems.map((i) => `${i.name} ${i.amount.toLocaleString()}${i.includeInInsured ? "" : t("employees:compensation.notInsuredMark")}`).join("、")}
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
