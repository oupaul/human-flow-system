import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { employeeDocumentApi } from "@/services/employeeDocumentApi";
import { DEFAULT_REMIND_DAYS, DOC_TYPES, DocType, EmployeeDocument } from "@/types/employeeDocument";

export type DocumentDialogMode = { kind: "add"; employeeId?: string } | { kind: "edit"; doc: EmployeeDocument } | { kind: "renew"; doc: EmployeeDocument };
interface EmployeeOption { employeeId: string; name: string; department?: string }

const addDays = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);
const emptyForm = { employeeId: "", docType: "contract" as DocType, title: "", startDate: "", endDate: "", remindDaysBefore: String(DEFAULT_REMIND_DAYS.contract), notifyEmployee: false, notes: "" };

// 新增、修改、續約（建立下一份並把舊的標成已處理）共用的表單
const DocumentDialog = ({ mode, employees, onClose, onSaved }: { mode: DocumentDialogMode | null; employees: EmployeeOption[]; onClose: () => void; onSaved: () => void }) => {
  const { t } = useTranslation(["documents", "common"]);
  const [form, setForm] = useState(emptyForm);
  const [file, setFile] = useState<File | null>(null);
  const [existing, setExisting] = useState<EmployeeDocument | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!mode) return;
    setFile(null);
    if (mode.kind === "add") { setExisting(null); setForm({ ...emptyForm, employeeId: mode.employeeId ?? "" }); return; }
    const d = mode.doc;
    if (mode.kind === "edit") {
      setExisting(d);
      setForm({ employeeId: d.employeeId, docType: d.docType, title: d.title, startDate: d.startDate ?? "", endDate: d.endDate, remindDaysBefore: String(d.remindDaysBefore), notifyEmployee: d.notifyEmployee, notes: d.notes ?? "" });
    } else {
      // 續約：同一個人、同一類型與名稱，起始日接在舊的到期日隔天，到期日留給人資填
      setExisting(null);
      setForm({ employeeId: d.employeeId, docType: d.docType, title: d.title, startDate: addDays(d.endDate, 1), endDate: "", remindDaysBefore: String(d.remindDaysBefore), notifyEmployee: d.notifyEmployee, notes: "" });
    }
  }, [mode]);

  const set = <K extends keyof typeof emptyForm>(key: K, value: (typeof emptyForm)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const editing = mode?.kind === "edit";
  const valid = form.employeeId && form.title.trim() && form.endDate;

  const save = async () => {
    if (!mode) return;
    const input = { employeeId: form.employeeId, docType: form.docType, title: form.title.trim(), startDate: form.startDate || null, endDate: form.endDate, remindDaysBefore: Number(form.remindDaysBefore), notifyEmployee: form.notifyEmployee, notes: form.notes };
    try {
      setBusy(true);
      const saved = mode.kind === "edit" ? await employeeDocumentApi.update(mode.doc.id, input) : await employeeDocumentApi.create(input);
      if (file) await employeeDocumentApi.upload(saved.id, file);
      if (mode.kind === "renew") await employeeDocumentApi.resolve(mode.doc.id, `${t("documents:form.renewNote")} → ${form.endDate}`);
      toast.success(t("documents:form.saved"));
      onSaved();
      onClose();
    } catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const removeAttachment = async () => {
    if (!existing) return;
    try { await employeeDocumentApi.removeAttachment(existing.id); setExisting({ ...existing, hasAttachment: false, attachmentName: null }); toast.success(t("documents:form.removed")); onSaved(); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
  };

  const title = mode?.kind === "edit" ? t("documents:form.editTitle") : mode?.kind === "renew" ? t("documents:form.renewTitle") : t("documents:form.addTitle");
  return (
    <Dialog open={!!mode} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{mode?.kind === "renew" ? t("documents:form.renewHint") : t("documents:form.attachmentSensitive")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1">
            <Label>{t("documents:form.employee")}</Label>
            <Select value={form.employeeId} onValueChange={(v) => set("employeeId", v)} disabled={mode?.kind !== "add"}>
              <SelectTrigger><SelectValue placeholder={t("documents:form.employeePlaceholder")} /></SelectTrigger>
              <SelectContent>{employees.map((e) => <SelectItem key={e.employeeId} value={e.employeeId}>{e.name}（{e.employeeId}）{e.department ? ` ${e.department}` : ""}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>{t("documents:form.type")}</Label>
              <Select value={form.docType} onValueChange={(v) => { const type = v as DocType; setForm((f) => ({ ...f, docType: type, remindDaysBefore: mode?.kind === "add" ? String(DEFAULT_REMIND_DAYS[type]) : f.remindDaysBefore })); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{DOC_TYPES.map((k) => <SelectItem key={k} value={k}>{t(`documents:type.${k}`)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>{t("documents:form.title")}</Label>
              <Input value={form.title} maxLength={100} placeholder={t("documents:form.titlePlaceholder")} onChange={(e) => set("title", e.target.value)} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1"><Label>{t("documents:form.start")}</Label><Input type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} /></div>
            <div className="space-y-1"><Label>{t("documents:form.end")}</Label><Input type="date" value={form.endDate} onChange={(e) => set("endDate", e.target.value)} /></div>
            <div className="space-y-1"><Label>{t("documents:form.remind")}</Label><Input type="number" min={0} max={365} value={form.remindDaysBefore} onChange={(e) => set("remindDaysBefore", e.target.value)} /></div>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">{t("documents:form.remindHint")}</p>
          {form.docType === "probation" && <p className="rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">{t("documents:form.probationHint")}</p>}
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={form.notifyEmployee} onCheckedChange={(on) => set("notifyEmployee", !!on)} className="mt-0.5" />
            <span>{t("documents:form.notifyEmployee")}<span className="block text-xs text-muted-foreground">{t("documents:form.notifyEmployeeHint")}</span></span>
          </label>
          <div className="space-y-1"><Label>{t("documents:form.notes")}</Label><Textarea value={form.notes} maxLength={500} rows={2} onChange={(e) => set("notes", e.target.value)} /></div>
          <div className="space-y-1">
            <Label>{t("documents:form.attachment")}</Label>
            {editing && existing?.hasAttachment && (
              <p className="flex items-center gap-2 text-xs">{t("documents:form.attachmentCurrent", { name: existing.attachmentName })}
                <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-red-600" onClick={removeAttachment}>{t("documents:form.attachmentRemove")}</Button></p>
            )}
            <Input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
            <Button disabled={busy || !valid} onClick={save}>{t("documents:form.save")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default DocumentDialog;
