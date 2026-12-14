import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ArrowRight, Check, Plus, SkipForward, Trash2, Undo2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DueBadge } from "@/components/checklists/DueBadge";
import EmployeeAssetsPanel from "@/components/employees/EmployeeAssetsPanel";
import { checklistApi } from "@/services/checklistApi";
import { ASSIGNEE_TYPES, ChecklistRun, ChecklistTask, TaskStatus } from "@/types/checklist";

const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);
interface Option { value: string; label: string }

// 一位員工的一份清單：進度、逾期數與每個項目（完成、略過、還原、前往、刪除、新增項目）
const RunCard = ({ run, people, defaultOpen, onChanged }: { run: ChecklistRun; people: Option[]; defaultOpen: boolean; onChanged: () => void }) => {
  const { t } = useTranslation(["checklists", "common"]);
  const [open, setOpen] = useState(defaultOpen);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<ChecklistTask | null>(null);
  const [form, setForm] = useState({ title: "", description: "", assigneeType: "hr", assigneeEmployeeId: "", dueDate: "" });

  const act = async (fn: () => Promise<unknown>, success?: string) => {
    try { await fn(); if (success) toast.success(success); onChanged(); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
  };
  const setStatus = (task: ChecklistTask, status: TaskStatus) => act(() => checklistApi.setStatus(task.id, status));
  const percent = run.total === 0 ? 0 : Math.round((run.finished / run.total) * 100);
  const assigneeLabel = (task: ChecklistTask) => task.assigneeType === "hr" ? t("checklists:assignee.hr") : `${task.assigneeName ?? task.assigneeEmployeeId}`;

  const addTask = async () => {
    await act(async () => {
      await checklistApi.addTask(run.batchId, { title: form.title.trim(), description: form.description.trim() || undefined, assigneeType: form.assigneeType, assigneeEmployeeId: form.assigneeType === "person" ? form.assigneeEmployeeId : null, dueDate: form.dueDate });
      setAdding(false); setForm({ title: "", description: "", assigneeType: "hr", assigneeEmployeeId: "", dueDate: "" });
    }, t("checklists:addTask.done"));
  };

  return (
    <Card>
      <CardHeader className="cursor-pointer space-y-2 pb-3" onClick={() => setOpen((o) => !o)}>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Badge variant="secondary">{t(`checklists:kind.${run.kind}`)}</Badge>
          <span>{run.employeeName}</span><span className="text-xs font-normal text-muted-foreground">{run.employeeId}{run.department ? ` · ${run.department}` : ""}{!run.employeeActive && ` · ${t("checklists:runs.inactive")}`}</span>
          <span className="text-xs font-normal text-muted-foreground">{t(`checklists:anchor.${run.kind}`)} {run.anchorDate}</span>
          {run.overdue > 0 && <Badge variant="destructive">{t("checklists:runs.overdue", { count: run.overdue })}</Badge>}
          {run.complete && <Badge variant="outline" className="border-green-300 bg-green-50 text-green-800">{t("checklists:runs.complete")}</Badge>}
          <span className="ml-auto text-sm font-normal tabular-nums text-muted-foreground">{t("checklists:runs.progress", { done: run.finished, total: run.total })}</span>
        </CardTitle>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted"><div className={`h-full ${run.overdue > 0 ? "bg-red-500" : "bg-green-500"}`} style={{ width: `${percent}%` }} /></div>
      </CardHeader>
      {open && (
        <CardContent className="space-y-3">
          {run.kind === "offboarding" && !run.complete && <EmployeeAssetsPanel employeeId={run.employeeId} offboarding />}
          <ul className="divide-y">
            {run.tasks.map((task) => (
              <li key={task.id} className={`grid items-start gap-x-3 gap-y-1 py-2 text-sm md:grid-cols-[minmax(12rem,1fr)_6rem_6.5rem_6.5rem_19rem] ${task.status !== "open" ? "text-muted-foreground" : ""}`}>
                <div>
                  <span className={task.status === "done" ? "line-through" : task.status === "skipped" ? "italic" : "font-medium"}>{task.title}</span>
                  {task.description && <p className="text-xs text-muted-foreground">{task.description}</p>}
                  {task.status !== "open" && task.doneAt && <p className="text-xs">{t("checklists:runs.doneBy", { by: task.doneBy, at: task.doneAt })}{task.note ? ` · ${task.note}` : ""}</p>}
                </div>
                <span className="text-xs">{assigneeLabel(task)}</span>
                <span className="text-xs tabular-nums">{task.dueDate}</span>
                <span><DueBadge task={task} />{task.status !== "open" && <Badge variant="outline">{t(`checklists:status.${task.status}`)}</Badge>}</span>
                <span className="flex flex-nowrap items-center justify-end gap-1 whitespace-nowrap">
                  {task.actionLink && task.status === "open" && <Button size="sm" variant="ghost" asChild><Link to={task.actionLink}>{t("checklists:runs.go")}<ArrowRight className="ml-1 h-3 w-3" /></Link></Button>}
                  {task.status === "open" ? (<>
                    <Button size="sm" variant="outline" onClick={() => setStatus(task, "done")}><Check className="mr-1 h-4 w-4" />{t("checklists:runs.done")}</Button>
                    <Button size="icon" variant="ghost" title={t("checklists:runs.skip")} onClick={() => setStatus(task, "skipped")}><SkipForward className="h-4 w-4" /></Button>
                  </>) : <Button size="icon" variant="ghost" title={t("checklists:runs.reopen")} onClick={() => setStatus(task, "open")}><Undo2 className="h-4 w-4" /></Button>}
                  <Button size="icon" variant="ghost" title={t("checklists:runs.delete")} onClick={() => setDeleting(task)}><Trash2 className="h-4 w-4 text-hrms-danger" /></Button>
                </span>
              </li>
            ))}
          </ul>
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus className="mr-1 h-4 w-4" />{t("checklists:runs.addTask")}</Button>
        </CardContent>
      )}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("checklists:addTask.title")}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1"><Label>{t("checklists:addTask.name")}</Label><Input value={form.title} maxLength={100} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
            <div className="space-y-1"><Label>{t("checklists:addTask.description")}</Label><Input value={form.description} maxLength={500} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>{t("checklists:addTask.assignee")}</Label>
                <Select value={form.assigneeType} onValueChange={(v) => setForm({ ...form, assigneeType: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{ASSIGNEE_TYPES.map((k) => <SelectItem key={k} value={k}>{t(`checklists:assignee.${k}`)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1"><Label>{t("checklists:addTask.due")}</Label><Input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></div>
            </div>
            {form.assigneeType === "person" && (
              <div className="space-y-1">
                <Label>{t("checklists:addTask.person")}</Label>
                <Select value={form.assigneeEmployeeId} onValueChange={(v) => setForm({ ...form, assigneeEmployeeId: v })}>
                  <SelectTrigger><SelectValue placeholder={t("checklists:addTask.person")} /></SelectTrigger>
                  <SelectContent>{people.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setAdding(false)}>{t("common:actions.cancel")}</Button>
              <Button disabled={!form.title.trim() || !form.dueDate || (form.assigneeType === "person" && !form.assigneeEmployeeId)} onClick={addTask}>{t("checklists:addTask.confirm")}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("checklists:confirmDelete.title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("checklists:confirmDelete.body", { title: deleting?.title })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const d = deleting; setDeleting(null); if (d) act(() => checklistApi.removeTask(d.id), t("checklists:confirmDelete.done")); }}>{t("checklists:confirmDelete.confirm")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

export default RunCard;
