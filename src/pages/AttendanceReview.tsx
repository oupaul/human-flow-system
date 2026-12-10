import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import AttendanceDayTable from "@/components/AttendanceDayTable";
import { correctionText } from "@/lib/correctionText";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { attendanceConfirmApi } from "@/services/attendanceConfirmApi";
import { ConfirmList, ConfirmMonthDetail, ConfirmPerson } from "@/types/attendanceConfirm";

const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);
const previousMonth = () => {
  const d = new Date(new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }).slice(0, 7) + "-01T00:00:00");
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

// 考勤核對（人資、管理員）：看每個人本月的確認進度，逐筆核對員工的異常說明
const AttendanceReview = () => {
  const { t } = useTranslation(["reports", "common"]);
  const [month, setMonth] = useState(previousMonth());
  const [list, setList] = useState<ConfirmList | null>(null);
  const [deadlineDays, setDeadlineDays] = useState("3");
  const [target, setTarget] = useState<ConfirmPerson | null>(null);
  const [detail, setDetail] = useState<ConfirmMonthDetail | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [reopenNote, setReopenNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { const l = await attendanceConfirmApi.list(month); setList(l); setDeadlineDays(String(l.deadlineDays)); }
    catch (error) { setList(null); toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [month, t]);
  useEffect(() => { load(); }, [load]);

  const loadDetail = useCallback(async (p: ConfirmPerson) => {
    try { setDetail(await attendanceConfirmApi.employee(p.employeeId, month)); setNotes({}); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [month, t]);
  const open = (p: ConfirmPerson) => { setTarget(p); setDetail(null); setReopenNote(""); loadDetail(p); };

  const act = async (action: () => Promise<unknown>, success: string) => {
    try { setBusy(true); await action(); toast.success(success); await load(); if (target) await loadDetail(target); }
    catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };

  const badge = (s: ConfirmPerson["status"]) => s === "verified" ? <Badge>{t("reports:attendanceConfirm.statusVerified")}</Badge> : s === "confirmed" ? <Badge variant="secondary">{t("reports:attendanceConfirm.statusConfirmed")}</Badge> : <Badge variant="outline">{t("reports:attendanceConfirm.statusOpen")}</Badge>;
  const count = (s: ConfirmPerson["status"]) => list?.rows.filter((r) => r.status === s).length ?? 0;
  const allReviewed = detail ? detail.days.filter((d) => d.kinds.length > 0).every((d) => d.explanation?.status === "accepted") && detail.pendingCorrections === 0 : false;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("reports:attendanceConfirm.reviewTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("reports:attendanceConfirm.reviewHint")}</p>
      </div>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1"><Label>{t("reports:attendanceRecords.month")}</Label><Input type="month" className="w-44" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
            {list && <span className="pb-2 text-sm text-muted-foreground">{t("reports:attendanceConfirm.deadline", { date: list.deadline })}</span>}
            <div className="space-y-1"><Label>{t("reports:attendanceConfirm.deadlineDays")}</Label>
              <div className="flex gap-2"><Input type="number" min={0} max={30} className="w-20" value={deadlineDays} onChange={(e) => setDeadlineDays(e.target.value)} />
                <Button variant="outline" disabled={busy} onClick={() => act(() => attendanceConfirmApi.saveSettings(Number(deadlineDays)), t("common:common.saveSuccess"))}>{t("common:actions.save")}</Button></div></div>
            <Button variant="outline" disabled={busy || count("open") === 0} onClick={() => act(async () => { const r = await attendanceConfirmApi.remind(month); toast.info(t("reports:attendanceConfirm.reminded", { pending: r.pending, sent: r.sent })); }, t("reports:attendanceConfirm.remindDone"))}>{t("reports:attendanceConfirm.remind")}</Button>
          </div>
          {list && <CardDescription>{t("reports:attendanceConfirm.progress", { open: count("open"), confirmed: count("confirmed"), verified: count("verified") })}</CardDescription>}
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader><TableRow>
                <TableHead>{t("reports:attendanceConfirm.employee")}</TableHead><TableHead>{t("reports:attendanceConfirm.department")}</TableHead>
                <TableHead className="text-right">{t("reports:attendanceConfirm.abnormalDays")}</TableHead><TableHead className="text-right">{t("reports:attendanceConfirm.todoReview")}</TableHead><TableHead className="text-right">{t("reports:attendanceConfirm.correction.pendingColumn")}</TableHead>
                <TableHead>{t("reports:attendanceConfirm.status")}</TableHead><TableHead className="text-right">{t("common:table.actions")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {(list?.rows ?? []).length === 0 && <TableRow><TableCell colSpan={7} className="h-20 text-center text-muted-foreground">{t("reports:attendanceConfirm.noRecords")}</TableCell></TableRow>}
                {(list?.rows ?? []).map((p) => (
                  <TableRow key={p.employeeId}>
                    <TableCell className="font-medium">{p.employeeName}<span className="ml-1 text-xs text-muted-foreground">{p.employeeId}</span></TableCell>
                    <TableCell>{p.department}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.abnormalDays}</TableCell>
                    <TableCell className={`text-right tabular-nums ${p.pendingReview > 0 ? "font-medium text-amber-700" : ""}`}>{p.pendingReview}</TableCell>
                    <TableCell className={`text-right tabular-nums ${p.pendingCorrections > 0 ? "font-medium text-amber-700" : ""}`}>{p.pendingCorrections}</TableCell>
                    <TableCell>{badge(p.status)}</TableCell>
                    <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => open(p)}>{t("reports:attendanceConfirm.review")}</Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
        <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{target?.employeeName}（{target?.employeeId}）{month}</DialogTitle>
            <DialogDescription>{t("reports:attendanceConfirm.dialogHint")}</DialogDescription>
          </DialogHeader>
          {detail && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm">{badge(detail.status)}{detail.status === "open" && <span className="text-muted-foreground">{t("reports:attendanceConfirm.notConfirmedYet")}</span>}</div>
              {detail.days.filter((d) => d.kinds.length > 0).length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">{t("reports:attendanceConfirm.noAbnormal")}</p>}
              <AttendanceDayTable
                days={detail.days.filter((d) => d.kinds.length > 0)}
                actionHeader={t("reports:attendanceConfirm.explanation")}
                renderAction={(d) => {
                  const x = d.explanation;
                  const c = d.correction;
                  const correction = c && (
                    <div className="space-y-1 rounded border border-amber-200 bg-amber-50/60 p-2 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={c.status === "approved" ? "default" : c.status === "rejected" ? "destructive" : "outline"}>{t(`reports:attendanceConfirm.correction.${c.status}`)}</Badge>
                        <span>{t("reports:attendanceConfirm.correction.requested", { times: correctionText(c) })}</span>
                      </div>
                      <p className="text-xs text-muted-foreground">{c.reason}{c.reviewNote ? `（${c.reviewNote}）` : ""}</p>
                      {c.status === "pending" && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Input className="h-8 w-40" placeholder={t("reports:attendanceConfirm.notePlaceholder")} value={notes[`c${c.id}`] ?? ""} onChange={(e) => setNotes({ ...notes, [`c${c.id}`]: e.target.value })} />
                          <Button size="sm" disabled={busy} onClick={() => act(() => attendanceConfirmApi.approveCorrection(c.id, notes[`c${c.id}`] ?? ""), t("reports:attendanceConfirm.correction.approvedDone"))}>{t("reports:attendanceConfirm.correction.approve")}</Button>
                          <Button size="sm" variant="outline" disabled={busy || !(notes[`c${c.id}`] ?? "").trim()} title={t("reports:attendanceConfirm.returnNeedsNote")} onClick={() => act(() => attendanceConfirmApi.rejectCorrection(c.id, notes[`c${c.id}`] ?? ""), t("common:common.saveSuccess"))}>{t("reports:attendanceConfirm.correction.reject")}</Button>
                        </div>
                      )}
                    </div>
                  );
                  if (!x) return <div className="space-y-1"><span className="text-xs text-muted-foreground">{t("reports:attendanceConfirm.notExplained")}</span>{correction}</div>;
                  return (
                    <div className="min-w-[20rem] space-y-1">
                      {correction}
                      <p className="text-sm">{t(`reports:attendanceConfirm.category.${x.category}`)}：{x.reason}</p>
                      {x.reviewNote && <p className="text-xs text-muted-foreground">{t("reports:attendanceConfirm.reviewNote", { note: x.reviewNote })}</p>}
                      <div className="flex flex-wrap items-center gap-2">
                        <Input className="h-8 w-40" placeholder={t("reports:attendanceConfirm.notePlaceholder")} value={notes[d.date] ?? ""} onChange={(e) => setNotes({ ...notes, [d.date]: e.target.value })} />
                        <Button size="sm" disabled={busy || detail.status === "verified"} onClick={() => act(() => attendanceConfirmApi.review(detail.employeeId, d.date, "exempt", notes[d.date] ?? ""), t("common:common.saveSuccess"))}>{t("reports:attendanceConfirm.acceptExempt")}</Button>
                        <Button size="sm" variant="outline" disabled={busy || detail.status === "verified"} onClick={() => act(() => attendanceConfirmApi.review(detail.employeeId, d.date, "counted", notes[d.date] ?? ""), t("common:common.saveSuccess"))}>{t("reports:attendanceConfirm.acceptCounted")}</Button>
                        <Button size="sm" variant="outline" disabled={busy || detail.status === "verified" || !(notes[d.date] ?? "").trim()} title={t("reports:attendanceConfirm.returnNeedsNote")} onClick={() => act(() => attendanceConfirmApi.review(detail.employeeId, d.date, "returned", notes[d.date] ?? ""), t("common:common.saveSuccess"))}>{t("reports:attendanceConfirm.returnIt")}</Button>
                      </div>
                    </div>
                  );
                }}
              />
              <DialogFooter className="flex-wrap gap-2 sm:justify-between">
                <div className="flex items-center gap-2">
                  <Input className="w-56" placeholder={t("reports:attendanceConfirm.reopenReason")} value={reopenNote} onChange={(e) => setReopenNote(e.target.value)} />
                  <Button variant="outline" disabled={busy || detail.status === "open" || !reopenNote.trim()} onClick={() => act(() => attendanceConfirmApi.reopen(detail.employeeId, month, reopenNote), t("reports:attendanceConfirm.reopened"))}>{t("reports:attendanceConfirm.reopen")}</Button>
                </div>
                <Button disabled={busy || detail.status !== "confirmed" || !allReviewed} onClick={() => act(() => attendanceConfirmApi.verify(detail.employeeId, month), t("reports:attendanceConfirm.verified"))}>{t("reports:attendanceConfirm.verify")}</Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AttendanceReview;
