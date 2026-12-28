import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Download, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { apiFetch } from "@/lib/apiClient";
import { useLeaveAmount } from "@/lib/leaveAmount";
import { leaveWindowText } from "@/lib/leaveWindowText";
import RevokedNotice from "@/components/RevokedNotice";
import { usePermissions } from "@/hooks/usePermissions";
import { fmtDuration } from "@/lib/workTime";
import FillNoPunchDialog from "@/components/attendance/FillNoPunchDialog";
import PeriodQuickButtons from "@/components/attendance/PeriodQuickButtons";
import { attendanceApi } from "@/services/attendanceApi";
import { attendanceConfirmApi } from "@/services/attendanceConfirmApi";
import { ConfirmContext } from "@/types/attendanceConfirm";
import { AttendanceRecord, AttendanceStatus } from "@/types/attendance";

const ALL = "all";
const hhmm = (v: string | null) => (v ? String(v).slice(0, 5) : "");
const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);
const currentMonth = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }).slice(0, 7);
const weekdayOf = (date: string) => ["日", "一", "二", "三", "四", "五", "六"][new Date(`${date}T00:00:00Z`).getUTCDay()];
const fmtWork = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
const abnormal = (r: AttendanceRecord) => !!r.isLate || !!r.isEarlyLeave || !!r.needLeave || r.status === "missing";

interface Form { hourly?: boolean; workHours?: string; id: number | null; employeeId: string; date: string; status: AttendanceStatus; shiftStart: string; shiftEnd: string; clockIn: string; clockOut: string; note: string; reason: string }
const emptyForm: Form = { id: null, employeeId: "", date: "", status: "normal", shiftStart: "09:00", shiftEnd: "18:00", clockIn: "", clockOut: "", note: "", reason: "" };

// 考勤紀錄：看全部人（主管只看自己部門）每天的上下班時間，管理員、人資可手動修改、新增、還原或刪除單筆。
// 修改必填原因並留下紀錄；已手動修改的日期重新匯入時不會被覆蓋；已鎖定薪資月份不能改
const AttendanceRecordsPage = () => {
  const { t } = useTranslation(["reports", "common"]);
  const fmtLeave = useLeaveAmount();
  const { user } = useAuth();
  const { can } = usePermissions();
  const isStaff = user?.role === "admin" || user?.role === "hr";
  const canEdit = isStaff && can("attendance.recordsEdit");   // 手動新增、修改、刪除；管理員收回時整頁唯讀
  const [month, setMonth] = useState(currentMonth());
  // 日期範圍（選填，可跨月，最多 92 天）：只填起日就是從那天起到當月底，只填迄日就是從當月初到那天；兩個都沒填就看整個月
  const [fillOpen, setFillOpen] = useState(false);
  const [ctx, setCtx] = useState<ConfirmContext | null>(null);
  useEffect(() => { attendanceConfirmApi.context().then(setCtx).catch(() => setCtx(null)); }, []);   // 快速按鈕的日期取自計薪規則
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [rows, setRows] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [department, setDepartment] = useState(ALL);
  const [query, setQuery] = useState("");
  const [onlyAbnormal, setOnlyAbnormal] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [people, setPeople] = useState<{ employeeId: string; name: string }[]>([]);

  const load = useCallback(async () => {
    const [year, mm] = month.split("-").map(Number);
    if (!year || !mm) return;
    const last = new Date(year, mm, 0).getDate();
    const from = dateFrom || (dateTo ? `${month}-01` : "");
    const to = dateTo || (dateFrom ? `${month}-${String(last).padStart(2, "0")}` : "");
    try {
      setLoading(true);
      setRows(await attendanceApi.getRecords(year, mm, undefined, from && to ? { from, to } : undefined));
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: errorText(error) });
    } finally {
      setLoading(false);
    }
  }, [month, dateFrom, dateTo, t]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (canEdit) apiFetch<{ employeeId: string; name: string; active: boolean }[]>("/employees").then((list) => setPeople(list.filter((e) => e.active))).catch(() => setPeople([])); }, [canEdit]);

  const departments = useMemo(() => [...new Set(rows.map((r) => r.department).filter(Boolean))].sort(), [rows]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => (department === ALL || r.department === department)
      && (!q || r.employeeName?.toLowerCase().includes(q) || r.employeeId.toLowerCase().includes(q))
      && (!onlyAbnormal || abnormal(r)));
  }, [rows, department, query, onlyAbnormal]);

  const graceNote = (rule?: string | null, grace?: number) => (rule === "__offsite__" ? t("reports:attendanceRecords.byOffsite", { minutes: grace ?? 0 }) : rule ? t("reports:attendanceRecords.byRule", { rule, minutes: grace ?? 0 }) : t("reports:attendanceRecords.byDefault", { minutes: grace ?? 0 }));
  const statusLabel = (s: AttendanceStatus) => t(`reports:attendanceRecords.status.${s}`);
  // 出勤結果：遲到、早退直接寫出（不再同時顯示「正常」），其餘用狀態
  const resultText = (r: AttendanceRecord) => {
    const parts = [r.isLate ? t("reports:attendanceRecords.lateMin", { minutes: r.lateMinutes ?? 0 }) : "", r.isEarlyLeave ? t(r.flexShort ? "reports:attendanceRecords.shortMin" : "reports:attendanceRecords.earlyMin", { minutes: r.earlyMinutes ?? 0 }) : ""].filter(Boolean);
    return parts.length > 0 ? parts.join(t("reports:attendanceRecords.joiner")) : statusLabel(r.status);
  };
  const openEdit = (r: AttendanceRecord) => setForm({ hourly: r.workMinutes !== null && r.workMinutes !== undefined, workHours: r.workMinutesOverride === null || r.workMinutesOverride === undefined ? "" : String(r.workMinutesOverride / 60), id: r.id, employeeId: r.employeeId, date: String(r.date).slice(0, 10), status: r.status, shiftStart: hhmm(r.shiftStart), shiftEnd: hhmm(r.shiftEnd), clockIn: hhmm(r.clockIn), clockOut: hhmm(r.clockOut), note: r.note ?? "", reason: "" });

  const act = async (action: () => Promise<unknown>, success: string) => {
    try {
      setSaving(true);
      await action();
      toast.success(success);
      setForm(null);
      await load();
    } catch (error) {
      toast.error(t("common:common.saveFailed"), { description: errorText(error), duration: 8000 });
    } finally {
      setSaving(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const body = { employeeId: form.employeeId, date: form.date, status: form.status, shiftStart: form.shiftStart, shiftEnd: form.shiftEnd, clockIn: form.clockIn, clockOut: form.clockOut, note: form.note, reason: form.reason, workHours: form.hourly ? form.workHours : undefined };
    act(() => (form.id ? attendanceApi.updateRecord(form.id, body) : attendanceApi.createRecord(body)), t("common:common.saveSuccess"));
  };

  const exportCsv = () => {
    const columns = ["date", "employeeId", "name", "department", "shiftStart", "shiftEnd", "clockIn", "clockOut", "workedTime", "needLeave", "place", "status", "lateMinutes", "earlyMinutes", "result", "note", "edited", "editReason"];
    const header = columns.map((c) => t(`reports:attendanceRecords.export.${c}`));
    const lines = shown.map((r) => [String(r.date).slice(0, 10), r.employeeId, r.employeeName, r.department, hhmm(r.shiftStart), hhmm(r.shiftEnd), hhmm(r.clockIn), hhmm(r.clockOut), fmtDuration(r.totalMinutes), r.needLeave ? t("common:common.yes") : "", [r.clockInLocation, r.clockOutLocation && r.clockOutLocation !== r.clockInLocation ? r.clockOutLocation : ""].filter(Boolean).join(" → "), statusLabel(r.status), r.isLate ? r.lateMinutes ?? 0 : 0, r.isEarlyLeave ? r.earlyMinutes ?? 0 : 0, resultText(r), r.note ?? "", r.manualEdited ? t("common:common.yes") : "", r.editReason ?? ""]
      .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","));
    const url = URL.createObjectURL(new Blob(["﻿" + [header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `attendance-records-${dateFrom || dateTo ? `${dateFrom || month}_${dateTo || ""}` : month}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  const field = (label: string, node: React.ReactNode) => <div className="space-y-1"><Label>{label}</Label>{node}</div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">{t("reports:attendanceRecords.title")}</h1>
        <div className="flex gap-2">
          <Button variant="outline" onClick={exportCsv} disabled={shown.length === 0}><Download className="mr-2 h-4 w-4" />{t("common:actions.export")}</Button>
          {isStaff && can("attendance.fillNoPunch") && <Button variant="outline" onClick={() => setFillOpen(true)}>{t("reports:fillNoPunch.button")}</Button>}
          {canEdit && <Button className="bg-hrms-accent" onClick={() => setForm({ ...emptyForm, date: `${month}-01` })}><Plus className="mr-2 h-4 w-4" />{t("reports:attendanceRecords.add")}</Button>}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("reports:attendanceRecords.filters")}</CardTitle>
          <CardDescription>{t("reports:attendanceRecords.hint")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-4">
          {field(t("reports:attendanceRecords.month"), <Input type="month" className="w-44" value={month} onChange={(e) => { setMonth(e.target.value); setDateFrom(""); setDateTo(""); }} />)}
          {field(t("reports:attendanceRecords.dateFrom"), <Input type="date" className="w-40" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); if (e.target.value) setMonth(e.target.value.slice(0, 7)); }} />)}
          {field(t("reports:attendanceRecords.dateTo"), <Input type="date" className="w-40" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />)}
          <PeriodQuickButtons ctx={ctx} rangeOnly onPickRange={(f, to) => { setMonth(f.slice(0, 7)); setDateFrom(f); setDateTo(to); }} />
          <div className="flex gap-2 pb-0.5">
            <Button type="button" variant="outline" size="sm" onClick={() => { const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }); setMonth(today.slice(0, 7)); setDateFrom(today); setDateTo(today); }}>{t("reports:attendanceRecords.today")}</Button>
            {(dateFrom || dateTo) && <Button type="button" variant="ghost" size="sm" onClick={() => { setDateFrom(""); setDateTo(""); }}>{t("reports:attendanceRecords.clearDates")}</Button>}
          </div>
          {field(t("common:table.department"), (
            <Select value={department} onValueChange={setDepartment}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>{t("reports:attendanceRecords.allDepartments")}</SelectItem>{departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
            </Select>
          ))}
          {field(t("common:table.name"), <Input className="w-48" value={query} placeholder={t("reports:attendanceRecords.searchPlaceholder")} onChange={(e) => setQuery(e.target.value)} />)}
          <label className="flex items-center gap-2 pb-2 text-sm"><Checkbox checked={onlyAbnormal} onCheckedChange={(v) => setOnlyAbnormal(v === true)} />{t("reports:attendanceRecords.onlyAbnormal")}</label>
          <span className="pb-2 text-sm text-muted-foreground">{t("reports:attendanceRecords.count", { count: shown.length })}</span>
        </CardContent>
      </Card>

      <div className="overflow-x-auto rounded-md border bg-white">
        <Table>
          <TableHeader><TableRow>
            <TableHead>{t("common:table.date")}</TableHead><TableHead>{t("common:table.name")}</TableHead><TableHead>{t("common:table.department")}</TableHead>
            <TableHead>{t("reports:attendanceRecords.shift")}</TableHead><TableHead>{t("reports:attendanceRecords.clockIn")}</TableHead><TableHead>{t("reports:attendanceRecords.clockOut")}</TableHead><TableHead>{t("reports:attendanceRecords.workedTime")}</TableHead>
            <TableHead>{t("reports:attendanceRecords.place")}</TableHead><TableHead>{t("reports:attendanceRecords.workHours")}</TableHead><TableHead>{t("common:table.status")}</TableHead><TableHead>{t("common:table.note")}</TableHead>{canEdit && <TableHead className="text-right">{t("common:table.actions")}</TableHead>}
          </TableRow></TableHeader>
          <TableBody>
            {loading ? <TableRow><TableCell colSpan={12} className="py-8 text-center">{t("common:common.loading")}</TableCell></TableRow>
              : shown.length === 0 ? <TableRow><TableCell colSpan={12} className="py-8 text-center text-muted-foreground">{t("reports:attendanceRecords.empty")}</TableCell></TableRow>
              : shown.map((r) => (
                <TableRow key={r.id} className={abnormal(r) ? "bg-amber-50/50" : ""}>
                  <TableCell className="whitespace-nowrap">{String(r.date).slice(5, 10)}（{weekdayOf(String(r.date).slice(0, 10))}）</TableCell>
                  <TableCell className="whitespace-nowrap">{r.employeeName}<span className="ml-1 text-xs text-muted-foreground">{r.employeeId}</span></TableCell>
                  <TableCell>{r.department}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs">{r.flexTime && !!r.shiftStart ? <Badge variant="outline" className="border-violet-300 text-violet-700" title={t("reports:attendanceRecords.flexHint", { earliest: "", latest: "", required: r.requiredMinutes ?? "", worked: r.workedMinutes ?? "" })}>{t("reports:attendanceRecords.flexTag")}</Badge> : hhmm(r.shiftStart) && `${hhmm(r.shiftStart)}-${hhmm(r.shiftEnd)}`}</TableCell>
                  <TableCell className={`tabular-nums ${r.isLate ? "font-medium text-red-600" : ""}`}>{hhmm(r.clockIn) || "—"}</TableCell>
                  <TableCell className={`tabular-nums ${r.isEarlyLeave ? "font-medium text-red-600" : ""}`}>{hhmm(r.clockOut) || "—"}</TableCell>
                  <TableCell className="tabular-nums">{fmtDuration(r.totalMinutes)}</TableCell>
                  <TableCell className="max-w-[12rem] truncate text-xs text-muted-foreground" title={`${r.clockInLocation ?? ""} / ${r.clockOutLocation ?? ""}`}>
                    {r.clockInLocation || "—"}{r.clockOutLocation && r.clockOutLocation !== r.clockInLocation ? ` → ${r.clockOutLocation}` : ""}
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {r.workMinutes === null || r.workMinutes === undefined ? <span className="text-muted-foreground">—</span> : (
                      <>
                        <span className={r.workOver ? "font-medium text-amber-700" : ""}>{fmtWork(r.workMinutes)}</span>
                        {r.workMinutesOverride !== null && r.workMinutesOverride !== undefined && <Badge variant="outline" className="ml-1">{t("reports:attendanceRecords.workManual")}</Badge>}
                        {r.workOver && <Badge variant="outline" className="ml-1 border-amber-400 text-amber-700">{t("reports:attendanceRecords.workOver")}</Badge>}
                      </>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {!r.isLate && !r.isEarlyLeave && !r.needLeave && <Badge variant={r.status === "missing" ? "destructive" : r.status === "normal" ? "secondary" : "outline"}>{statusLabel(r.status)}</Badge>}
                    {!!r.needLeave && <Badge variant="outline" className="border-orange-400 text-orange-700" title={t("reports:attendanceRecords.needLeaveHint")}>{t("reports:attendanceRecords.needLeave")}</Badge>}
                    {!!r.isLate && <Badge variant="destructive" title={graceNote(r.lateRule, r.lateGrace)}>{t("reports:attendanceRecords.lateMin", { minutes: r.lateMinutes ?? 0 })}</Badge>}
                    {!!r.isEarlyLeave && <Badge variant="destructive" className={r.isLate ? "ml-1" : ""} title={r.flexShort ? t("reports:attendanceRecords.flexHint", { earliest: "", latest: "", required: r.requiredMinutes ?? 0, worked: r.workedMinutes ?? 0 }) : graceNote(r.earlyRule, r.earlyGrace)}>{t(r.flexShort ? "reports:attendanceRecords.shortMin" : "reports:attendanceRecords.earlyMin", { minutes: r.earlyMinutes ?? 0 })}</Badge>}
                    {!!r.leave && <Badge variant="outline" className="ml-1 border-sky-300 text-sky-700">{r.leave.full ? t("reports:attendanceConfirm.leaveFull") : leaveWindowText(r.leave) ? t("reports:attendanceConfirm.leaveWindow", { times: leaveWindowText(r.leave), amount: fmtLeave(r.leave.minutes / 480) }) : t("reports:attendanceConfirm.leavePart", { amount: fmtLeave(r.leave.minutes / 480) })}</Badge>}
                    {!!r.exempt && <Badge variant="outline" className="ml-1 border-green-400 text-green-700" title={t("reports:attendanceRecords.exemptHint")}>{t("reports:attendanceRecords.exempt")}</Badge>}
                    {!!r.manualEdited && <Badge variant="outline" className="ml-1 border-amber-400 text-amber-700" title={`${r.editedBy ?? ""}：${r.editReason ?? ""}`}>{t("reports:attendanceRecords.edited")}</Badge>}
                  </TableCell>
                  <TableCell className="max-w-[14rem] truncate text-xs text-muted-foreground" title={r.note ?? ""}>{r.note}</TableCell>
                  {canEdit && (
                    <TableCell className="whitespace-nowrap text-right">
                      <Button size="icon" variant="ghost" className="h-7 w-7" title={t("common:actions.edit")} onClick={() => openEdit(r)}><Pencil className="h-3 w-3" /></Button>
                      {r.canRestore && <Button size="icon" variant="ghost" className="h-7 w-7" title={t("reports:attendanceRecords.restore")} onClick={() => act(() => attendanceApi.restoreRecord(r.id), t("reports:attendanceRecords.restored"))}><RotateCcw className="h-3 w-3" /></Button>}
                      {!!r.manualEdited && !r.canRestore && <Button size="icon" variant="ghost" className="h-7 w-7" title={t("common:actions.delete")} onClick={() => act(() => attendanceApi.deleteRecord(r.id), t("common:common.deleteSuccess"))}><Trash2 className="h-3 w-3" /></Button>}
                    </TableCell>
                  )}
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </div>

      <Dialog open={!!form} onOpenChange={(open) => !open && setForm(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{form?.id ? t("reports:attendanceRecords.editTitle") : t("reports:attendanceRecords.add")}</DialogTitle>
            <DialogDescription>{t("reports:attendanceRecords.editHint")}</DialogDescription>
          </DialogHeader>
          {form && (
            <form onSubmit={save} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                {field(t("common:table.name"), form.id ? <Input disabled value={`${rows.find((r) => r.id === form.id)?.employeeName ?? ""} ${form.employeeId}`} /> : (
                  <Select value={form.employeeId} onValueChange={(v) => setForm({ ...form, employeeId: v })}>
                    <SelectTrigger><SelectValue placeholder={t("reports:attendanceRecords.pickEmployee")} /></SelectTrigger>
                    <SelectContent>{people.map((p) => <SelectItem key={p.employeeId} value={p.employeeId}>{p.name}（{p.employeeId}）</SelectItem>)}</SelectContent>
                  </Select>
                ))}
                {field(t("common:table.date"), <Input required type="date" disabled={!!form.id} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />)}
                {field(t("common:table.status"), (
                  <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v as AttendanceStatus })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{(["normal", "missing", "day_off", "leave"] as const).map((s) => <SelectItem key={s} value={s}>{statusLabel(s)}</SelectItem>)}</SelectContent>
                  </Select>
                ))}
                <span />
                {field(t("reports:attendanceRecords.shiftStart"), <Input type="time" value={form.shiftStart} onChange={(e) => setForm({ ...form, shiftStart: e.target.value })} />)}
                {field(t("reports:attendanceRecords.shiftEnd"), <Input type="time" value={form.shiftEnd} onChange={(e) => setForm({ ...form, shiftEnd: e.target.value })} />)}
                {field(t("reports:attendanceRecords.clockIn"), <Input type="time" value={form.clockIn} onChange={(e) => setForm({ ...form, clockIn: e.target.value })} />)}
                {field(t("reports:attendanceRecords.clockOut"), <Input type="time" value={form.clockOut} onChange={(e) => setForm({ ...form, clockOut: e.target.value })} />)}
              </div>
              {form.hourly && field(t("reports:attendanceRecords.workOverride"), <Input type="number" min={0} max={24} step={0.01} value={form.workHours ?? ""} placeholder={t("reports:attendanceRecords.workOverridePlaceholder")} onChange={(e) => setForm({ ...form, workHours: e.target.value })} />)}
              {field(t("common:table.note"), <Input value={form.note} maxLength={50} onChange={(e) => setForm({ ...form, note: e.target.value })} />)}
              {field(t("reports:attendanceRecords.reason"), <Input required value={form.reason} placeholder={t("reports:attendanceRecords.reasonPlaceholder")} onChange={(e) => setForm({ ...form, reason: e.target.value })} />)}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setForm(null)}>{t("common:actions.cancel")}</Button>
                <Button type="submit" disabled={saving || !form.employeeId || !form.reason.trim()}>{t("common:actions.save")}</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <FillNoPunchDialog open={fillOpen} onOpenChange={setFillOpen} defaultFrom={ctx?.periods?.previous.from ?? `${month}-01`} defaultTo={ctx?.periods?.previous.to ?? `${month}-28`} onDone={load} />
    </div>
  );
};

// 管理員收回「考勤紀錄（查看）」時只顯示說明
const AttendanceRecords = () => (usePermissions().can("attendance.recordsView") ? <AttendanceRecordsPage /> : <RevokedNotice />);

export default AttendanceRecords;
