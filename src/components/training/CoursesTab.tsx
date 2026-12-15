import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import CourseDialog from "@/components/training/CourseDialog";
import { trainingApi } from "@/services/trainingApi";
import { TrainingCourse } from "@/types/training";

// 課程：名稱、類別、是否必修（對象與完成期限）、有效月數、預設時數
const CoursesTab = ({ courses, departments, onChanged }: { courses: TrainingCourse[]; departments: string[]; onChanged: () => void }) => {
  const { t } = useTranslation(["training", "common"]);
  const [editing, setEditing] = useState<TrainingCourse | null>(null);
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<TrainingCourse | null>(null);
  const remove = async () => {
    if (!deleting) return;
    try { await trainingApi.removeCourse(deleting.id); toast.success(t("training:courses.deleted")); setDeleting(null); onChanged(); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined }); setDeleting(null); }
  };
  return (
    <div className="space-y-4">
      <Button onClick={() => { setEditing(null); setOpen(true); }}><Plus className="mr-1 h-4 w-4" />{t("training:courses.add")}</Button>
      {courses.length === 0 && <p className="rounded-md border p-8 text-center text-sm text-muted-foreground">{t("training:courses.empty")}</p>}
      {courses.length > 0 && (
        <div className="rounded-md border">
          <Table>
            <TableHeader><TableRow>
              {(["name", "category", "rule", "hours", "records"] as const).map((k) => <TableHead key={k}>{t(`training:courses.columns.${k}`)}</TableHead>)}
              <TableHead className="text-right">{t("training:courses.columns.actions")}</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {courses.map((c) => (
                <TableRow key={c.id} className={c.active ? "" : "text-muted-foreground"}>
                  <TableCell className="font-medium">{c.name}{!c.active && <Badge variant="outline" className="ml-2">{t("training:courses.inactive")}</Badge>}{c.description && <span className="block text-xs font-normal text-muted-foreground">{c.description}</span>}</TableCell>
                  <TableCell>{t(`training:category.${c.category}`)}</TableCell>
                  <TableCell className="text-xs">
                    {c.mandatory ? <Badge variant="secondary">{t("training:courses.mandatory")}</Badge> : <span className="text-muted-foreground">{t("training:courses.optional")}</span>}
                    {c.mandatory && <span className="ml-2">{c.requiredDepartment ?? t("training:courses.scopeAll")} · {c.dueDays === null ? t("training:courses.noDue") : t("training:courses.due", { days: c.dueDays })}</span>}
                    <span className="block text-muted-foreground">{c.validMonths ? t("training:courses.valid", { months: c.validMonths }) : t("training:courses.forever")}</span>
                  </TableCell>
                  <TableCell className="tabular-nums">{c.defaultHours ? t("training:courses.hours", { hours: c.defaultHours }) : "—"}</TableCell>
                  <TableCell className="tabular-nums">{c.recordCount ?? 0}</TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    <Button size="icon" variant="ghost" title={t("common:actions.edit")} onClick={() => { setEditing(c); setOpen(true); }}><Pencil className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" title={t("common:actions.delete")} onClick={() => setDeleting(c)}><Trash2 className="h-4 w-4 text-hrms-danger" /></Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <CourseDialog open={open} course={editing} departments={departments} onClose={() => setOpen(false)} onSaved={onChanged} />
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("training:courses.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("training:courses.deleteBody", { name: deleting?.name })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={remove}>{t("common:actions.delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default CoursesTab;
