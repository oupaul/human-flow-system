import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import TemplateDialog from "@/components/checklists/TemplateDialog";
import { checklistApi } from "@/services/checklistApi";
import { ChecklistTemplate, KINDS } from "@/types/checklist";

const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);
interface Option { value: string; label: string }

// 範本分頁：依類型列出範本與項目，可新增、修改、刪除，或一鍵載入預設範本
const TemplatesTab = ({ departments, people }: { departments: string[]; people: Option[] }) => {
  const { t } = useTranslation(["checklists", "common"]);
  const [templates, setTemplates] = useState<ChecklistTemplate[]>([]);
  const [editing, setEditing] = useState<ChecklistTemplate | null>(null);
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<ChecklistTemplate | null>(null);

  const load = useCallback(async () => {
    try { setTemplates(await checklistApi.templates()); } catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const loadDefaults = async () => {
    try { await checklistApi.loadDefaults(); toast.success(t("checklists:templates.defaultsDone")); await load(); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
  };
  const remove = async () => {
    if (!deleting) return;
    try { await checklistApi.removeTemplate(deleting.id); toast.success(t("checklists:templates.deleted")); setDeleting(null); await load(); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
  };
  const personName = (id: string | null) => people.find((p) => p.value === id)?.label ?? id ?? "";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => { setEditing(null); setOpen(true); }}><Plus className="mr-1 h-4 w-4" />{t("checklists:templates.add")}</Button>
        <Button variant="outline" onClick={loadDefaults}>{t("checklists:templates.defaults")}</Button>
      </div>
      {templates.length === 0 && <p className="rounded-md border p-6 text-center text-sm text-muted-foreground">{t("checklists:templates.empty")}</p>}
      {KINDS.map((kind) => templates.filter((x) => x.kind === kind).map((tpl) => (
        <Card key={tpl.id} className={tpl.active ? "" : "opacity-60"}>
          <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <Badge variant="secondary">{t(`checklists:kind.${kind}`)}</Badge>{tpl.name}
              <Badge variant="outline">{tpl.department ?? t("checklists:templates.allDepartments")}</Badge>
              {!tpl.active && <Badge variant="outline">{t("checklists:templates.inactive")}</Badge>}
              <span className="text-xs font-normal text-muted-foreground">{t("checklists:templates.items", { count: tpl.items.length })}</span>
            </CardTitle>
            <div className="flex gap-1">
              <Button size="sm" variant="outline" onClick={() => { setEditing(tpl); setOpen(true); }}><Pencil className="mr-1 h-4 w-4" />{t("checklists:templates.edit")}</Button>
              <Button size="icon" variant="ghost" title={t("checklists:templates.delete")} onClick={() => setDeleting(tpl)}><Trash2 className="h-4 w-4 text-hrms-danger" /></Button>
            </div>
          </CardHeader>
          <CardContent>
            <ol className="space-y-1 text-sm">
              {tpl.items.map((it, i) => (
                <li key={it.id ?? i} className="flex flex-wrap items-baseline gap-x-3">
                  <span className="w-5 text-muted-foreground">{i + 1}.</span>
                  <span className="font-medium">{it.title}</span>
                  <span className="text-xs text-muted-foreground">{it.assigneeType === "person" ? personName(it.assigneeEmployeeId) : t(`checklists:assignee.${it.assigneeType}`)}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{t("checklists:templates.dueText", { anchor: t(`checklists:templates.dueRule.${kind}`), sign: it.dueOffsetDays < 0 ? "−" : "+", days: Math.abs(it.dueOffsetDays) })}</span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )))}

      <TemplateDialog open={open} template={editing} departments={departments} people={people} onClose={() => setOpen(false)} onSaved={load} />
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("checklists:templates.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("checklists:templates.deleteBody", { name: deleting?.name })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={remove}>{t("checklists:templates.delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default TemplatesTab;
