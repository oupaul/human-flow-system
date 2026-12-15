import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/training/StatusBadge";
import { trainingApi } from "@/services/trainingApi";
import { ComplianceResult, TrainingCourse } from "@/types/training";

const ALL = "__all__";

// 必修與到期：每位適用員工 × 每門必修課程的達成狀況，預設只列需處理的（過期、尚未完成、快到期、寬限中）
const ComplianceTab = ({ courses, departments, refreshKey, onRecord, onlyEmployee }: { courses: TrainingCourse[]; departments: string[]; refreshKey: number; onRecord: (courseId: number, employeeId: string) => void; onlyEmployee?: string }) => {
  const { t } = useTranslation(["training", "common"]);
  const [data, setData] = useState<ComplianceResult | null>(null);
  const [course, setCourse] = useState(ALL);
  const [dept, setDept] = useState(ALL);
  const [status, setStatus] = useState("attention");

  const load = useCallback(async () => {
    try { setData(await trainingApi.compliance({ courseId: course === ALL ? undefined : Number(course), department: dept === ALL ? undefined : dept, employeeId: onlyEmployee, all: true })); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined }); }
  }, [course, dept, onlyEmployee, t]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const mandatory = courses.filter((c) => c.mandatory && c.active);
  const order: Record<string, number> = { expired: 0, missing: 1, expiring: 2, pending: 3, ok: 4 };
  const rows = useMemo(() => (data?.rows ?? [])
    .filter((r) => (status === "all" ? true : status === "attention" ? r.status !== "ok" : r.status === status))
    .sort((a, b) => order[a.status] - order[b.status] || a.employeeId.localeCompare(b.employeeId)), [data, status]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("training:compliance.hint")}</p>
      {mandatory.length === 0 ? <p className="rounded-md border p-8 text-center text-sm text-muted-foreground">{t("training:compliance.noMandatory")}</p> : (<>
        <div className="flex flex-wrap items-center gap-3">
          <Select value={course} onValueChange={setCourse}>
            <SelectTrigger className="h-9 w-64"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>{t("training:compliance.allCourses")}</SelectItem>{mandatory.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
          </Select>
          {!onlyEmployee && (
            <Select value={dept} onValueChange={setDept}>
              <SelectTrigger className="h-9 w-40"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>{t("training:compliance.allDepartments")}</SelectItem>{departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
            </Select>
          )}
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="h-9 w-36"><SelectValue /></SelectTrigger>
            <SelectContent>{["attention", "expired", "missing", "expiring", "pending", "ok", "all"].map((k) => <SelectItem key={k} value={k}>{t(`training:status.${k}`)}</SelectItem>)}</SelectContent>
          </Select>
          {data && (["expired", "missing", "expiring"] as const).filter((k) => data.counts[k] > 0).map((k) => (
            <button key={k} type="button" onClick={() => setStatus(k)}><Badge variant={k === "expiring" ? "outline" : "destructive"} className={k === "expiring" ? "border-amber-400 bg-amber-50 text-amber-800" : ""}>{t(`training:status.${k}`)} {data.counts[k]}</Badge></button>
          ))}
          <span className="ml-auto text-xs text-muted-foreground">{t("training:compliance.count", { count: rows.length })}</span>
        </div>
        <div className="rounded-md border">
          <Table>
            <TableHeader><TableRow>
              {(["employee", "course", "status", "due", "last"] as const).map((k) => <TableHead key={k}>{t(`training:compliance.columns.${k}`)}</TableHead>)}
              <TableHead className="text-right">{t("training:compliance.columns.actions")}</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={6} className="h-20 text-center text-muted-foreground">{t("training:compliance.empty")}</TableCell></TableRow>}
              {rows.map((r) => (
                <TableRow key={`${r.courseId}-${r.employeeId}`}>
                  <TableCell><span className="font-medium">{r.employeeName}</span> <span className="text-xs text-muted-foreground">{r.employeeId}</span>{r.department && <span className="block text-xs text-muted-foreground">{r.department}</span>}</TableCell>
                  <TableCell>{r.courseName}</TableCell>
                  <TableCell><StatusBadge row={r} /></TableCell>
                  <TableCell className="whitespace-nowrap text-xs tabular-nums">{r.dueDate ?? t("training:compliance.never")}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs tabular-nums">{r.lastCompleted ?? t("training:compliance.never")}</TableCell>
                  <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => onRecord(r.courseId, r.employeeId)}>{t("training:compliance.record")}</Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </>)}
    </div>
  );
};

export default ComplianceTab;
