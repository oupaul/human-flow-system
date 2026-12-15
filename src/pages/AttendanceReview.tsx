import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import AttendanceDayTable from "@/components/AttendanceDayTable";
import { correctionText } from "@/lib/correctionText";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
  // 從人事成本的遲到明細跳來：?month=&employee=&date=，自動開啟該員工的核對視窗並標示那一天
  const [params] = useSearchParams();
  const linkMonth = /^\d{4}-\d{2}$/.test(params.get("month") ?? "") ? params.get("month")! : null;
  const [linkTarget, setLinkTarget] = useState<{ employeeId: string; date: string | null } | null>(() => (params.get("employee") ? { employeeId: params.get("employee")!, date: /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date") : null } : null));
  const [focusDate, setFocusDate] = useState<string | null>(linkTarget?.date ?? null);
  const [month, setMonth] = useState(linkMonth ?? previousMonth());
  const [list, setList] = useState<ConfirmList | null>(null);
  const [deadlineDays, setDeadlineDays] = useState("3");
  const [target, setTarget] = useState<ConfirmPerson | null>(null);
  const [detail, setDetail] = useState<ConfirmMonthDetail | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [reopenNote, setReopenNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [listQuery, setListQuery] = useState("");
  const [listStatus, setListStatus] = useState<"all" | "open" | "confirmed" | "verified" | "attention">("all");
  const [pickedDays, setPickedDays] = useState<Set<string>>(new Set());
  const [bulkNote, setBulkNote] = useState("");
  const [confirmExempt, setConfirmExempt] = useState(false);
  const [pickedPeople, setPickedPeople] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    try { const l = await attendanceConfirmApi.list(month); setList(l); setDeadlineDays(String(l.deadlineDays)); setPickedPeople(new Set()); }
    catch (error) { setList(null); toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [month, t]);
  useEffect(() => { load(); }, [load]);

  const loadDetail = useCallback(async (p: ConfirmPerson) => {
    try { setDetail(await attendanceConfirmApi.employee(p.employeeId, month)); setNotes({}); setPickedDays(new Set()); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [month, t]);
  const open = (p: ConfirmPerson, keepFocus = false) => { setTarget(p); setDetail(null); setReopenNote(""); if (!keepFocus) setFocusDate(null); loadDetail(p); };
  // 名單載入後，自動開啟連結指定的員工（只做一次）
  useEffect(() => {
    if (!linkTarget || !list) return;
    const person = list.rows.find((x) => x.employeeId === linkTarget.employeeId);
    setLinkTarget(null);
    if (person) open(person, true);
    else toast.error(t("reports:attendanceConfirm.linkNotFound", { id: linkTarget.employeeId, month }));
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps
  // 明細載入後，把標示的那一天捲到視野內
  useEffect(() => {
    if (!detail || !focusDate) return;
    const timer = window.setTimeout(() => document.getElementById(`day-${focusDate}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 150);
    return () => window.clearTimeout(timer);
  }, [detail, focusDate]);

  const act = async (action: () => Promise<unknown>, success: string) => {
    try { setBusy(true); await action(); toast.success(success); await load(); if (target) await loadDetail(target); }
    catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };

  const badge = (s: ConfirmPerson["status"], extra?: { forced?: boolean; overdue?: boolean }) => extra?.forced && s === "verified" ? <Badge title={t("reports:attendanceConfirm.forcedHint")}>{t("reports:attendanceConfirm.statusForced")}</Badge> : s === "open" && extra?.overdue ? <Badge variant="outline" className="border-red-300 text-red-700">{t("reports:attendanceConfirm.statusOverdue")}</Badge> : s === "verified" ? <Badge>{t("reports:attendanceConfirm.statusVerified")}</Badge> : s === "confirmed" ? <Badge variant="secondary">{t("reports:attendanceConfirm.statusConfirmed")}</Badge> : <Badge variant="outline">{t("reports:attendanceConfirm.statusOpen")}</Badge>;
  const count = (s: ConfirmPerson["status"]) => list?.rows.filter((r) => r.status === s).length ?? 0;
  const runBulk = async (decision: "exempt" | "counted" | "returned") => {
    if (!detail) return;
    try {
      setBusy(true);
      const r = await attendanceConfirmApi.reviewBatch(detail.employeeId, { dates: [...pickedDays], decision, note: bulkNote });
      toast.success(t("reports:attendanceConfirm.bulk.reviewed", { count: r.reviewed }));
      if (r.skipped.length > 0) toast.info(t("reports:attendanceConfirm.bulk.skipped", { count: r.skipped.length }), { description: r.skipped.map((s) => `${s.date.slice(5)}：${s.reason}`).join("\n"), duration: 10000 });
      setBulkNote("");
      await load();
      if (target) await loadDetail(target);
    } catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const runVerifyBatch = async (force = false) => {
    try {
      setBusy(true);
      const r = await attendanceConfirmApi.verifyBatch(month, [...pickedPeople], force);
      toast.success(t("reports:attendanceConfirm.bulk.verifiedMany", { count: r.verified }));
      if (r.skipped.length > 0) {
        const names = new Map((list?.rows ?? []).map((p) => [p.employeeId, p.employeeName]));
        toast.info(t("reports:attendanceConfirm.bulk.skippedPeople", { count: r.skipped.length }), { description: r.skipped.map((s) => `${names.get(s.employeeId) ?? s.employeeId}：${s.reason}`).join("\n"), duration: 12000 });
      }
      await load();
    } catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const shownRows = (list?.rows ?? []).filter((p) =>
    (!listQuery.trim() || `${p.employeeName}${p.employeeId}${p.department ?? ""}`.toLowerCase().includes(listQuery.trim().toLowerCase()))
    && (listStatus === "all" || (listStatus === "attention" ? p.pendingReview + p.pendingCorrections + p.mismatchDays > 0 : p.status === listStatus)));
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
            <Button disabled={busy || pickedPeople.size === 0} onClick={() => runVerifyBatch(false)}>{t("reports:attendanceConfirm.bulk.verifyMany", { count: pickedPeople.size })}</Button>
            {(list?.rows ?? []).some((r) => r.overdue) && <Button variant="secondary" disabled={busy || pickedPeople.size === 0} title={t("reports:attendanceConfirm.forceHint")} onClick={() => runVerifyBatch(true)}>{t("reports:attendanceConfirm.bulk.forceMany", { count: pickedPeople.size })}</Button>}
            <Button variant="outline" disabled={busy || count("open") === 0} onClick={() => act(async () => { const r = await attendanceConfirmApi.remind(month); toast.info(t("reports:attendanceConfirm.reminded", { pending: r.pending, sent: r.sent })); }, t("reports:attendanceConfirm.remindDone"))}>{t("reports:attendanceConfirm.remind")}</Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Input className="w-48" value={listQuery} placeholder={t("reports:attendanceConfirm.searchPlaceholder")} onChange={(e) => setListQuery(e.target.value)} />
            <Select value={listStatus} onValueChange={(v) => setListStatus(v as typeof listStatus)}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("reports:attendanceConfirm.filterAll")}</SelectItem>
                <SelectItem value="open">{t("reports:attendanceConfirm.statusOpen")}</SelectItem>
                <SelectItem value="confirmed">{t("reports:attendanceConfirm.statusConfirmed")}</SelectItem>
                <SelectItem value="verified">{t("reports:attendanceConfirm.statusVerified")}</SelectItem>
                <SelectItem value="attention">{t("reports:attendanceConfirm.filterAttention")}</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">{t("reports:attendanceConfirm.shownCount", { count: shownRows.length })}</span>
          </div>
          {list && <CardDescription>{t("reports:attendanceConfirm.progress", { open: count("open"), confirmed: count("confirmed"), verified: count("verified") })}</CardDescription>}
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader><TableRow>
                <TableHead className="w-8"><Checkbox aria-label={t("reports:attendanceConfirm.selectAll")} checked={(list?.rows.length ?? 0) > 0 && pickedPeople.size === list?.rows.length} onCheckedChange={(v) => setPickedPeople(v === true ? new Set((list?.rows ?? []).map((p) => p.employeeId)) : new Set())} /></TableHead>
                <TableHead>{t("reports:attendanceConfirm.employee")}</TableHead><TableHead>{t("reports:attendanceConfirm.department")}</TableHead>
                <TableHead className="text-right">{t("reports:attendanceConfirm.abnormalDays")}</TableHead><TableHead className="text-right">{t("reports:attendanceConfirm.todoReview")}</TableHead><TableHead className="text-right">{t("reports:attendanceConfirm.correction.pendingColumn")}</TableHead><TableHead className="text-right">{t("reports:attendanceConfirm.mismatchColumn")}</TableHead>
                <TableHead>{t("reports:attendanceConfirm.status")}</TableHead><TableHead className="text-right">{t("common:table.actions")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {shownRows.length === 0 && <TableRow><TableCell colSpan={9} className="h-20 text-center text-muted-foreground">{t("reports:attendanceConfirm.noRecords")}</TableCell></TableRow>}
                {shownRows.map((p) => (
                  <TableRow key={p.employeeId}>
                    <TableCell className="w-8"><Checkbox checked={pickedPeople.has(p.employeeId)} onCheckedChange={() => setPickedPeople((s) => { const n = new Set(s); if (n.has(p.employeeId)) n.delete(p.employeeId); else n.add(p.employeeId); return n; })} /></TableCell>
                    <TableCell className="font-medium">{p.employeeName}<span className="ml-1 text-xs text-muted-foreground">{p.employeeId}</span></TableCell>
                    <TableCell>{p.department}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.abnormalDays}</TableCell>
                    <TableCell className={`text-right tabular-nums ${p.pendingReview > 0 ? "font-medium text-amber-700" : ""}`}>{p.pendingReview}</TableCell>
                    <TableCell className={`text-right tabular-nums ${p.pendingCorrections > 0 ? "font-medium text-amber-700" : ""}`}>{p.pendingCorrections}</TableCell>
                    <TableCell className={`text-right tabular-nums ${p.mismatchDays > 0 ? "font-medium text-amber-700" : ""}`}>{p.mismatchDays}</TableCell>
                    <TableCell>{badge(p.status, p)}</TableCell>
                    <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => open(p)}>{t("reports:attendanceConfirm.review")}</Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
        <DialogContent className="max-h-[92vh] w-[96vw] max-w-7xl">
          <DialogHeader>
            <DialogTitle>{target?.employeeName}（{target?.employeeId}）{month}</DialogTitle>
            <DialogDescription>{t("reports:attendanceConfirm.dialogHint")}</DialogDescription>
            {focusDate && <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">{t("reports:attendanceConfirm.fromPayrollHint")}</p>}
          </DialogHeader>
          {detail && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm">{badge(detail.status, detail)}{detail.status === "open" && <span className="text-muted-foreground">{t("reports:attendanceConfirm.notConfirmedYet")}</span>}</div>
              {detail.days.filter((d) => d.kinds.length > 0).length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">{t("reports:attendanceConfirm.noAbnormal")}</p>}
              <div className="flex flex-wrap items-end gap-2 rounded-md border bg-muted/30 p-3">
                <span className="pb-2 text-sm font-medium">{t("reports:attendanceConfirm.bulk.reviewTitle", { count: pickedDays.size })}</span>
                <Input className="w-56" placeholder={t("reports:attendanceConfirm.bulk.notePlaceholder")} value={bulkNote} onChange={(e) => setBulkNote(e.target.value)} />
                <Button size="sm" disabled={busy || pickedDays.size === 0 || detail.status === "verified"} onClick={() => setConfirmExempt(true)}>{t("reports:attendanceConfirm.acceptExempt")}</Button>
                <Button size="sm" variant="outline" disabled={busy || pickedDays.size === 0 || detail.status === "verified"} onClick={() => runBulk("counted")}>{t("reports:attendanceConfirm.acceptCounted")}</Button>
                <Button size="sm" variant="outline" disabled={busy || pickedDays.size === 0 || detail.status === "verified" || !bulkNote.trim()} title={t("reports:attendanceConfirm.returnNeedsNote")} onClick={() => runBulk("returned")}>{t("reports:attendanceConfirm.returnIt")}</Button>
              </div>
              <AttendanceDayTable
                selection={{
                  selected: pickedDays,
                  canSelect: (d) => d.kinds.length > 0 && detail.status !== "verified",
                  onToggle: (date) => setPickedDays((s) => { const n = new Set(s); if (n.has(date)) n.delete(date); else n.add(date); return n; }),
                  onToggleAll: (checked) => setPickedDays(checked ? new Set(detail.days.filter((d) => d.kinds.length > 0).map((d) => d.date)) : new Set()),
                }}
                highlightDate={focusDate ?? undefined}
                days={detail.days.filter((d) => d.kinds.length > 0 || !!d.mismatch || d.date === focusDate)}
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
                  if (!x) return (
                    <div className="min-w-[20rem] space-y-1">
                      <span className="text-xs text-muted-foreground">{t("reports:attendanceConfirm.notExplained")}</span>
                      {d.kinds.length > 0 && detail.status !== "verified" && (
                        <>
                        <p className="text-xs text-muted-foreground">{t("reports:attendanceConfirm.directHint")}</p>
                        <div className="flex flex-wrap items-center gap-2">
                          <Input className="h-8 w-40" placeholder={t("reports:attendanceConfirm.directNote")} value={notes[d.date] ?? ""} onChange={(e) => setNotes({ ...notes, [d.date]: e.target.value })} />
                          <Button size="sm" disabled={busy} onClick={() => act(() => attendanceConfirmApi.review(detail.employeeId, d.date, "exempt", notes[d.date] ?? ""), t("common:common.saveSuccess"))}>{t("reports:attendanceConfirm.directExempt")}</Button>
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => attendanceConfirmApi.review(detail.employeeId, d.date, "counted", notes[d.date] ?? ""), t("common:common.saveSuccess"))}>{t("reports:attendanceConfirm.directCounted")}</Button>
                        </div>
                        </>
                      )}
                      {correction}
                    </div>
                  );
                  return (
                    <div className="min-w-[20rem] space-y-1">
                      {correction}
                      <p className="text-sm">{x.category === "hr" ? t("reports:attendanceConfirm.category.hr") : `${t(`reports:attendanceConfirm.category.${x.category}`)}：${x.reason}`}</p>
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
                {detail.status === "open" && detail.overdue ? (
                  <Button variant="secondary" disabled={busy || !allReviewed} title={allReviewed ? "" : t("reports:attendanceConfirm.forceNeedJudge")} onClick={() => act(() => attendanceConfirmApi.forceVerify(detail.employeeId, month, reopenNote), t("reports:attendanceConfirm.forced"))}>{t("reports:attendanceConfirm.forceVerify")}</Button>
                ) : null}
                <Button disabled={busy || detail.status !== "confirmed" || !allReviewed} onClick={() => act(() => attendanceConfirmApi.verify(detail.employeeId, month), t("reports:attendanceConfirm.verified"))}>{t("reports:attendanceConfirm.verify")}</Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmExempt} onOpenChange={setConfirmExempt}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("reports:attendanceConfirm.bulk.exemptTitle", { count: pickedDays.size })}</AlertDialogTitle>
            <AlertDialogDescription>{t("reports:attendanceConfirm.bulk.exemptBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmExempt(false); runBulk("exempt"); }}>{t("common:actions.confirm")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default AttendanceReview;
