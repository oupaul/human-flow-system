import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { checklistApi } from "@/services/checklistApi";
import { ASSIGNEE_TYPES, ChecklistKind, ChecklistTemplate, KINDS, TemplateInput, TemplateItem } from "@/types/checklist";

interface Option { value: string; label: string }
const ALL = "__all__";
const emptyItem = (): TemplateItem => ({ title: "", description: null, assigneeType: "hr", assigneeEmployeeId: null, dueOffsetDays: 0, actionLink: null });
const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);

// 新增或修改範本：類型、名稱、適用部門與項目清單（負責人、相對期限、前往連結）
const TemplateDialog = ({ open, template, departments, people, onClose, onSaved }: {
  open: boolean; template: ChecklistTemplate | null; departments: string[]; people: Option[]; onClose: () => void; onSaved: () => void;
}) => {
  const { t } = useTranslation(["checklists", "common"]);
  const [form, setForm] = useState<TemplateInput>({ kind: "onboarding", name: "", department: null, active: true, items: [emptyItem()] });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setForm(template ? { kind: template.kind, name: template.name, department: template.department, active: template.active, items: template.items.map((i) => ({ ...i })) } : { kind: "onboarding", name: "", department: null, active: true, items: [emptyItem()] });
  }, [open, template]);

  const setItem = (index: number, patch: Partial<TemplateItem>) => setForm((f) => ({ ...f, items: f.items.map((it, i) => (i === index ? { ...it, ...patch } : it)) }));
  const move = (index: number, dir: -1 | 1) => setForm((f) => {
    const items = [...f.items]; const to = index + dir;
    if (to < 0 || to >= items.length) return f;
    [items[index], items[to]] = [items[to], items[index]];
    return { ...f, items };
  });
  const valid = form.name.trim() && form.items.length > 0 && form.items.every((i) => i.title.trim() && (i.assigneeType !== "person" || i.assigneeEmployeeId));

  const save = async () => {
    const payload: TemplateInput = { ...form, name: form.name.trim(), items: form.items.map((i) => ({ ...i, title: i.title.trim(), description: i.description?.trim() || null, actionLink: i.actionLink?.trim() || null, dueOffsetDays: Number(i.dueOffsetDays) || 0 })) };
    try {
      setBusy(true);
      if (template) await checklistApi.updateTemplate(template.id, payload); else await checklistApi.createTemplate(payload);
      toast.success(t("checklists:templates.saved"));
      onSaved(); onClose();
    } catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const anchor = t(`checklists:templates.dueRule.${form.kind}`);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{template ? t("checklists:form.editTitle") : t("checklists:form.addTitle")}</DialogTitle>
          <DialogDescription>{t("checklists:form.hint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1">
              <Label>{t("checklists:form.kind")}</Label>
              <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v as ChecklistKind })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{KINDS.map((k) => <SelectItem key={k} value={k}>{t(`checklists:kind.${k}`)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1 sm:col-span-2"><Label>{t("checklists:form.name")}</Label><Input value={form.name} maxLength={60} placeholder={t("checklists:form.namePlaceholder")} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1">
              <Label>{t("checklists:form.department")}</Label>
              <Select value={form.department ?? ALL} onValueChange={(v) => setForm({ ...form, department: v === ALL ? null : v })}>
                <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={ALL}>{t("checklists:templates.allDepartments")}</SelectItem>{departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <label className="flex items-center gap-2 pb-2 text-sm"><Checkbox checked={form.active} onCheckedChange={(on) => setForm({ ...form, active: !!on })} />{t("checklists:form.active")}</label>
          </div>

          <h4 className="pt-2 text-sm font-semibold">{t("checklists:form.itemsTitle")}</h4>
          <div className="space-y-3">
            {form.items.map((it, index) => (
              <div key={index} className="space-y-2 rounded-md border p-3">
                <div className="flex items-center gap-2">
                  <span className="w-6 text-sm text-muted-foreground">{index + 1}.</span>
                  <Input value={it.title} maxLength={100} placeholder={t("checklists:form.itemTitle")} onChange={(e) => setItem(index, { title: e.target.value })} />
                  <Button type="button" size="icon" variant="ghost" title={t("checklists:form.moveUp")} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp className="h-4 w-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" title={t("checklists:form.moveDown")} disabled={index === form.items.length - 1} onClick={() => move(index, 1)}><ArrowDown className="h-4 w-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" title={t("checklists:form.removeItem")} disabled={form.items.length === 1} onClick={() => setForm((f) => ({ ...f, items: f.items.filter((_, i) => i !== index) }))}><Trash2 className="h-4 w-4 text-hrms-danger" /></Button>
                </div>
                <div className="grid gap-2 pl-8 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label className="text-xs">{t("checklists:form.itemAssignee")}</Label>
                    <Select value={it.assigneeType} onValueChange={(v) => setItem(index, { assigneeType: v as TemplateItem["assigneeType"], assigneeEmployeeId: v === "person" ? it.assigneeEmployeeId : null })}>
                      <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                      <SelectContent>{ASSIGNEE_TYPES.map((k) => <SelectItem key={k} value={k}>{t(`checklists:assignee.${k}`)}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  {it.assigneeType === "person" ? (
                    <div className="space-y-1">
                      <Label className="text-xs">{t("checklists:form.itemPerson")}</Label>
                      <Select value={it.assigneeEmployeeId ?? ""} onValueChange={(v) => setItem(index, { assigneeEmployeeId: v })}>
                        <SelectTrigger className="h-8"><SelectValue placeholder={t("checklists:form.itemPerson")} /></SelectTrigger>
                        <SelectContent>{people.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                  ) : <div />}
                  <div className="space-y-1">
                    <Label className="text-xs">{t("checklists:form.itemOffset", { anchor })}</Label>
                    <Input className="h-8" type="number" min={-90} max={365} value={it.dueOffsetDays} onChange={(e) => setItem(index, { dueOffsetDays: Number(e.target.value) })} title={t("checklists:form.itemOffsetHint")} />
                  </div>
                </div>
                <div className="grid gap-2 pl-8 sm:grid-cols-2">
                  <Input className="h-8" value={it.description ?? ""} maxLength={500} placeholder={t("checklists:form.itemDescription")} onChange={(e) => setItem(index, { description: e.target.value })} />
                  <Input className="h-8" value={it.actionLink ?? ""} maxLength={100} placeholder={`${t("checklists:form.itemLink")} ${t("checklists:form.itemLinkHint")}`} onChange={(e) => setItem(index, { actionLink: e.target.value })} />
                </div>
              </div>
            ))}
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => setForm((f) => ({ ...f, items: [...f.items, emptyItem()] }))}><Plus className="mr-1 h-4 w-4" />{t("checklists:form.addItem")}</Button>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
            <Button disabled={busy || !valid} onClick={save}>{t("checklists:form.save")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default TemplateDialog;
