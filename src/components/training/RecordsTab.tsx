import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Download, Pencil, Plus, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import RecordDialog from "@/components/training/RecordDialog";
import { trainingApi } from "@/services/trainingApi";
import { TrainingCourse, TrainingRecord } from "@/types/training";

const ALL = "__all__";
const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);

// 訓練紀錄：所有人的上課紀錄，可依課程與員工篩選、修改、刪除、下載證書
const RecordsTab = ({ courses, refreshKey, onAdd, onChanged, employeeId }: { courses: TrainingCourse[]; refreshKey: number; onAdd: () => void; onChanged: () => void; employeeId?: string }) => {
  const { t } = useTranslation(["training", "common"]);
  const [rows, setRows] = useState<TrainingRecord[]>([]);
  const [course, setCourse] = useState(ALL);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<TrainingRecord | null>(null);
  const [deleting, setDeleting] = useState<TrainingRecord | null>(null);

  const load = useCallback(async () => {
    try { setRows(await trainingApi.records({ employeeId, courseId: course === ALL ? undefined : Number(course) })); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [course, employeeId, t]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const shown = useMemo(() => { const q = query.trim().toLowerCase(); return rows.filter((r) => !q || `${r.employeeName}${r.employeeId}${r.courseName}`.toLowerCase().includes(q)); }, [rows, query]);
  const totalHours = shown.filter((r) => r.result !== "fail").reduce((s, r) => s + r.hours, 0);
  const download = async (r: TrainingRecord) => { try { window.open(URL.createObjectURL(await trainingApi.download(r.id)), "_blank"); } catch (error) { toast.error(t("training:records.downloadFailed"), { description: errorText(error) }); } };
  const remove = async () => {
    if (!deleting) return;
    try { await trainingApi.removeRecord(deleting.id); toast.success(t("training:records.deleted")); setDeleting(null); await load(); onChanged(); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {!employeeId && <Input className="h-9 w-64" placeholder={t("training:records.search")} value={query} onChange={(e) => setQuery(e.target.value)} />}
        <Select value={course} onValueChange={setCourse}>
          <SelectTrigger className="h-9 w-64"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value={ALL}>{t("training:compliance.allCourses")}</SelectItem>{courses.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">{t("training:records.count", { count: shown.length })} · {t("training:records.totalHours", { hours: Math.round(totalHours * 10) / 10 })}</span>
        <Button className="ml-auto" onClick={onAdd}><Plus className="mr-1 h-4 w-4" />{t("training:records.add")}</Button>
      </div>
      <div className="rounded-md border">
        <Table>
          <TableHeader><TableRow>
            {(["date", "employee", "course", "hours", "result", "expiry", "cert"] as const).map((k) => <TableHead key={k}>{t(`training:records.columns.${k}`)}</TableHead>)}
            <TableHead className="text-right">{t("training:records.columns.actions")}</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {shown.length === 0 && <TableRow><TableCell colSpan={8} className="h-20 text-center text-muted-foreground">{t("training:records.empty")}</TableCell></TableRow>}
            {shown.map((r) => (
              <TableRow key={r.id} className={r.result === "fail" ? "text-muted-foreground" : ""}>
                <TableCell className="whitespace-nowrap text-xs tabular-nums">{r.completedDate}</TableCell>
                <TableCell><span className="font-medium">{r.employeeName}</span> <span className="text-xs text-muted-foreground">{r.employeeId}</span></TableCell>
                <TableCell>{r.courseName}{r.provider && <span className="block text-xs text-muted-foreground">{r.provider}</span>}</TableCell>
                <TableCell className="tabular-nums">{r.hours}</TableCell>
                <TableCell>{r.result === "fail" ? <Badge variant="destructive">{t("training:result.fail")}</Badge> : <span className="text-xs">{t(`training:result.${r.result}`)}{r.score ? ` · ${r.score}` : ""}</span>}</TableCell>
                <TableCell className="whitespace-nowrap text-xs tabular-nums">{r.expiryDate ?? "—"}</TableCell>
                <TableCell>{r.hasAttachment ? <Button size="sm" variant="ghost" title={r.attachmentName ?? ""} onClick={() => download(r)}><Download className="mr-1 h-4 w-4" />{t("training:records.download")}</Button> : <span className="text-xs text-muted-foreground">{r.certificateNo ?? "—"}</span>}</TableCell>
                <TableCell className="whitespace-nowrap text-right">
                  <Button size="icon" variant="ghost" title={t("common:actions.edit")} onClick={() => setEditing(r)}><Pencil className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" title={t("common:actions.delete")} onClick={() => setDeleting(r)}><Trash2 className="h-4 w-4 text-hrms-danger" /></Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <RecordDialog record={editing} onClose={() => setEditing(null)} onSaved={() => { load(); onChanged(); }} />
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("training:records.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("training:records.deleteBody", { name: deleting?.employeeName, course: deleting?.courseName })}</AlertDialogDescription>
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

export default RecordsTab;
