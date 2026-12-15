import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { trainingApi } from "@/services/trainingApi";
import { todayStr } from "@/lib/taipeiDate";
import { RESULTS, TrainingCourse } from "@/types/training";
import { Employee } from "@/types/employee";

const ALL = "__all__";
export interface SessionPreset { courseId?: number; employeeIds?: string[] }

// 登錄上課紀錄：一場次一次登錄多位員工（同課程、日期、時數、結果）；到期日沒填會依課程有效月數自動算
const SessionDialog = ({ open, preset, courses, employees, departments, onClose, onSaved }: {
  open: boolean; preset: SessionPreset | null; courses: TrainingCourse[]; employees: Employee[]; departments: string[]; onClose: () => void; onSaved: () => void;
}) => {
  const { t } = useTranslation(["training", "common"]);
  const [courseId, setCourseId] = useState("");
  const [date, setDate] = useState(todayStr());
  const [hours, setHours] = useState("");
  const [result, setResult] = useState("pass");
  const [provider, setProvider] = useState("");
  const [expiry, setExpiry] = useState("");
  const [notes, setNotes] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [dept, setDept] = useState(ALL);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCourseId(preset?.courseId ? String(preset.courseId) : ""); setDate(todayStr()); setHours(""); setResult("pass"); setProvider(""); setExpiry(""); setNotes("");
    setPicked(new Set(preset?.employeeIds ?? [])); setQuery(""); setDept(ALL);
  }, [open, preset]);

  const active = useMemo(() => employees.filter((e) => e.active), [employees]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return active.filter((e) => (dept === ALL || e.department === dept) && (!q || `${e.name}${e.employeeId}`.toLowerCase().includes(q)));
  }, [active, query, dept]);
  const course = courses.find((c) => String(c.id) === courseId);
  const allShown = shown.length > 0 && shown.every((e) => picked.has(e.employeeId));
  const toggle = (id: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  const save = async () => {
    try {
      setBusy(true);
      const r = await trainingApi.addSession({ courseId: Number(courseId), completedDate: date, hours: hours === "" ? "" : Number(hours), result, provider, expiryDate: expiry, notes, employeeIds: [...picked] });
      toast.success(t("training:session.saved", { count: r.created })); onSaved(); onClose();
    } catch (error) { toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined }); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{t("training:session.title")}</DialogTitle><DialogDescription>{t("training:session.hint")}</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1">
            <Label>{t("training:session.course")}</Label>
            <Select value={courseId} onValueChange={setCourseId}>
              <SelectTrigger><SelectValue placeholder={t("training:session.coursePlaceholder")} /></SelectTrigger>
              <SelectContent>{courses.filter((c) => c.active).map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-4 sm:grid-cols-4">
            <div className="space-y-1"><Label>{t("training:session.date")}</Label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
            <div className="space-y-1"><Label>{t("training:session.hours")}</Label><Input type="number" min={0} step={0.5} value={hours} placeholder={course ? String(course.defaultHours) : ""} onChange={(e) => setHours(e.target.value)} /></div>
            <div className="space-y-1">
              <Label>{t("training:session.result")}</Label>
              <Select value={result} onValueChange={setResult}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{RESULTS.map((r) => <SelectItem key={r} value={r}>{t(`training:result.${r}`)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label>{t("training:session.expiry")}</Label><Input type="date" value={expiry} title={t("training:session.expiryHint")} onChange={(e) => setExpiry(e.target.value)} /></div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1"><Label>{t("training:session.provider")}</Label><Input value={provider} maxLength={100} placeholder={t("training:session.providerPlaceholder")} onChange={(e) => setProvider(e.target.value)} /></div>
            <div className="space-y-1"><Label>{t("training:session.notes")}</Label><Input value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} /></div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h4 className="text-sm font-semibold">{t("training:session.attendees")}</h4>
              <span className="text-xs text-muted-foreground">{t("training:session.selected", { count: picked.size })}</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Input className="h-8 w-52" placeholder={t("training:session.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
              <Select value={dept} onValueChange={setDept}>
                <SelectTrigger className="h-8 w-40"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={ALL}>{t("training:session.allDepartments")}</SelectItem>{departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
              </Select>
              <label className="flex items-center gap-2 text-sm"><Checkbox checked={allShown} onCheckedChange={(on) => setPicked((s) => { const n = new Set(s); for (const e of shown) { if (on) n.add(e.employeeId); else n.delete(e.employeeId); } return n; })} />{t("training:session.selectShown")}</label>
            </div>
            <ul className="max-h-56 divide-y overflow-auto rounded-md border text-sm">
              {shown.map((e) => (
                <li key={e.employeeId}><label className="flex cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-muted/40">
                  <Checkbox checked={picked.has(e.employeeId)} onCheckedChange={(on) => toggle(e.employeeId, !!on)} />
                  <span className="font-medium">{e.name}</span><span className="text-xs text-muted-foreground">{e.employeeId}</span><span className="ml-auto text-xs text-muted-foreground">{e.department}</span>
                </label></li>
              ))}
            </ul>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
            <Button disabled={busy || !courseId || !date || picked.size === 0} onClick={save}>{t("training:session.save")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default SessionDialog;
