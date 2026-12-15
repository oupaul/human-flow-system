import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { trainingApi } from "@/services/trainingApi";
import { CATEGORIES, TrainingCategory, TrainingCourse } from "@/types/training";

const ALL = "__all__";
const blank = { name: "", category: "legal" as TrainingCategory, description: "", defaultHours: "", mandatory: false, requiredDepartment: ALL, dueDays: "", validMonths: "", remindDaysBefore: "60", active: true };
const num = (v: string) => (v.trim() === "" ? null : Number(v));

// 新增或修改課程：必修、對象部門、到職後完成期限、有效月數與提前提醒
const CourseDialog = ({ open, course, departments, onClose, onSaved }: { open: boolean; course: TrainingCourse | null; departments: string[]; onClose: () => void; onSaved: () => void }) => {
  const { t } = useTranslation(["training", "common"]);
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setF(course ? { name: course.name, category: course.category, description: course.description ?? "", defaultHours: String(course.defaultHours || ""), mandatory: course.mandatory, requiredDepartment: course.requiredDepartment ?? ALL, dueDays: course.dueDays === null ? "" : String(course.dueDays), validMonths: course.validMonths === null ? "" : String(course.validMonths), remindDaysBefore: String(course.remindDaysBefore), active: course.active } : blank);
  }, [open, course]);
  const set = <K extends keyof typeof blank>(k: K, v: (typeof blank)[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = async () => {
    const payload = { name: f.name.trim(), category: f.category, description: f.description, defaultHours: Number(f.defaultHours || 0), mandatory: f.mandatory, requiredDepartment: f.requiredDepartment === ALL ? null : f.requiredDepartment, dueDays: num(f.dueDays), validMonths: num(f.validMonths), remindDaysBefore: Number(f.remindDaysBefore || 60), active: f.active };
    try {
      setBusy(true);
      if (course) await trainingApi.updateCourse(course.id, payload); else await trainingApi.createCourse(payload);
      toast.success(t("training:courseForm.saved")); onSaved(); onClose();
    } catch (error) { toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined }); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader><DialogTitle>{course ? t("training:courseForm.editTitle") : t("training:courseForm.addTitle")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1"><Label>{t("training:courseForm.name")}</Label><Input value={f.name} maxLength={100} placeholder={t("training:courseForm.namePlaceholder")} onChange={(e) => set("name", e.target.value)} /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>{t("training:courseForm.category")}</Label>
              <Select value={f.category} onValueChange={(v) => set("category", v as TrainingCategory)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{t(`training:category.${c}`)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label>{t("training:courseForm.hours")}</Label><Input type="number" min={0} step={0.5} value={f.defaultHours} onChange={(e) => set("defaultHours", e.target.value)} /></div>
          </div>
          <div className="space-y-1"><Label>{t("training:courseForm.description")}</Label><Input value={f.description} maxLength={500} onChange={(e) => set("description", e.target.value)} /></div>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={f.mandatory} onCheckedChange={(on) => set("mandatory", !!on)} className="mt-0.5" />
            <span className="font-medium">{t("training:courseForm.mandatory")}<span className="block text-xs font-normal text-muted-foreground">{t("training:courseForm.mandatoryHint")}</span></span>
          </label>
          {f.mandatory && (
            <div className="grid gap-4 rounded-md border bg-muted/30 p-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>{t("training:courseForm.department")}</Label>
                <Select value={f.requiredDepartment} onValueChange={(v) => set("requiredDepartment", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value={ALL}>{t("training:courseForm.allDepartments")}</SelectItem>{departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1"><Label>{t("training:courseForm.due")}</Label><Input type="number" min={0} max={730} value={f.dueDays} onChange={(e) => set("dueDays", e.target.value)} /><p className="text-xs text-muted-foreground">{t("training:courseForm.dueHint")}</p></div>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1"><Label>{t("training:courseForm.valid")}</Label><Input type="number" min={1} max={240} value={f.validMonths} onChange={(e) => set("validMonths", e.target.value)} /><p className="text-xs text-muted-foreground">{t("training:courseForm.validHint")}</p></div>
            <div className="space-y-1"><Label>{t("training:courseForm.remind")}</Label><Input type="number" min={0} max={365} value={f.remindDaysBefore} onChange={(e) => set("remindDaysBefore", e.target.value)} /></div>
          </div>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.active} onCheckedChange={(on) => set("active", !!on)} />{t("training:courseForm.active")}</label>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
            <Button disabled={busy || !f.name.trim()} onClick={save}>{t("training:courseForm.save")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default CourseDialog;
