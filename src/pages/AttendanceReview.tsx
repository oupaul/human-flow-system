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
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import RevokedNotice from "@/components/RevokedNotice";
import { usePermissions } from "@/hooks/usePermissions";
import ExplanationOptionsDialog from "@/components/attendance/ExplanationOptionsDialog";
import { fmtDuration } from "@/lib/workTime";
import PeriodQuickButtons from "@/components/attendance/PeriodQuickButtons";
import { useExplanationOptions } from "@/hooks/useExplanationOptions";
import { attendanceConfirmApi } from "@/services/attendanceConfirmApi";
import { ConfirmBasis, ConfirmContext, ConfirmList, ConfirmMonthDetail, ConfirmPerson } from "@/types/attendanceConfirm";

const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);
const previousMonth = () => {
  const d = new Date(new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }).slice(0, 7) + "-01T00:00:00");
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

// 考勤核對（人資、管理員）：看每個人本月的確認進度，逐筆核對員工的異常說明
const AttendanceReviewPage = () => {
  const { t } = useTranslation(["reports", "common"]);
  // 從人事成本的遲到明細跳來：?month=&employee=&date=，自動開啟該員工的核對視窗並標示那一天
  const [params] = useSearchParams();
  const linkMonth = /^\d{4}-\d{2}$/.test(params.get("month") ?? "") ? params.get("month")! : null;
  const [linkTarget, setLinkTarget] = useState<{ employeeId: string; date: string | null } | null>(() => (params.get("employee") ? { employeeId: params.get("employee")!, date: /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date") : null } : null));
  const [focusDate, setFocusDate] = useState<string | null>(linkTarget?.date ?? null);
  // 預設看「最近一個已結束的期間」（日曆月基準＝上個月；計薪區間基準＝剛結束的那一期薪資）
  const [ctx, setCtx] = useState<ConfirmContext | null>(null);
  const [month, setMonth] = useState(linkMonth ?? "");
  useEffect(() => {
    // 從人事成本的日期連結跳來時，以那一天實際屬於的期間為準（計薪區間基準下，12/28 屬於下個月的薪資期間）
    attendanceConfirmApi.context(linkTarget?.date ?? undefined).then((c) => { setCtx(c); setMonth((m) => (linkTarget?.date && c.dateKey) || m || c.defaultMonth); }).catch(() => setMonth((m) => m || previousMonth()));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // 自訂查看區間（選填，起迄日一起填才有效）：把整個計薪區間或任意區間的異常一次看全；確認與核對完成仍以期間為單位
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const custom = !!rangeFrom && !!rangeTo;
  const { options, reload: reloadOptions, labelOf } = useExplanationOptions();
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [corr, setCorr] = useState<{ enabled: boolean; note: string }>({ enabled: true, note: "" });
  const [basisForm, setBasisForm] = useState<{ basis: ConfirmBasis; from: string }>({ basis: "calendar", from: "" });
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
    if (!month && !custom) { setList(null); return; }   // 月份清掉、也沒填起迄日：沒有東西可以看
    try { const l = await attendanceConfirmApi.list(month || "auto", custom ? rangeFrom : undefined, custom ? rangeTo : undefined); setList(l); setDeadlineDays(String(l.deadlineDays)); setBasisForm({ basis: l.basis, from: l.payPeriodFrom ?? "" }); setCorr({ enabled: l.correctionEnabled ?? true, note: l.correctionDisabledNote ?? "" }); setPickedPeople(new Set()); }
    catch (error) { setList(null); toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [month, custom, rangeFrom, rangeTo, t]);
  useEffect(() => { load(); }, [load]);

  const loadDetail = useCallback(async (p: ConfirmPerson) => {
    try { setDetail(await attendanceConfirmApi.employee(p.employeeId, month || "auto", custom ? rangeFrom : undefined, custom ? rangeTo : undefined)); setNotes({}); setPickedDays(new Set()); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [month, custom, rangeFrom, rangeTo, t]);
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
            <div className="space-y-1"><Label>{t(list?.basis === "payPeriod" ? "reports:attendanceConfirm.payMonth" : "reports:attendanceRecords.month")}</Label><Input type="month" className="w-44" value={month} onChange={(e) => setMonth(e.target.value)} /></div>
            <div className="space-y-1"><Label>{t("reports:attendanceConfirm.rangeFrom")}</Label><Input type="date" className="w-40" value={rangeFrom} onChange={(e) => setRangeFrom(e.target.value)} /></div>
            <div className="space-y-1"><Label>{t("reports:attendanceConfirm.rangeTo")}</Label><Input type="date" className="w-40" value={rangeTo} onChange={(e) => setRangeTo(e.target.value)} /></div>
            <PeriodQuickButtons ctx={ctx} onPickMonth={(m) => { setMonth(m); setRangeFrom(""); setRangeTo(""); }} onPickRange={(f, t2) => { setRangeFrom(f); setRangeTo(t2); }} />
            {(rangeFrom || rangeTo) && <Button variant="outline" onClick={() => { setRangeFrom(""); setRangeTo(""); }}>{t("reports:attendanceConfirm.rangeReset")}</Button>}
            {list && !custom && <span className="pb-2 text-sm text-muted-foreground">{t(list.basis === "payPeriod" ? "reports:attendanceConfirm.periodLabel" : "reports:attendanceConfirm.rangeText", { from: list.from, to: list.to })}</span>}
            {list && !custom && <span className="pb-2 text-sm text-muted-foreground">{t("reports:attendanceConfirm.deadline", { date: list.deadline })}</span>}
            <div className="space-y-1"><Label>{t("reports:attendanceConfirm.deadlineDays")}</Label>
              <div className="flex gap-2"><Input type="number" min={0} max={30} className="w-20" value={deadlineDays} onChange={(e) => setDeadlineDays(e.target.value)} />
                <Button variant="outline" disabled={busy} onClick={() => act(() => attendanceConfirmApi.saveSettings(Number(deadlineDays)), t("common:common.saveSuccess"))}>{t("common:actions.save")}</Button></div></div>
            <Button disabled={busy || custom || pickedPeople.size === 0} onClick={() => runVerifyBatch(false)}>{t("reports:attendanceConfirm.bulk.verifyMany", { count: pickedPeople.size })}</Button>
            {(list?.rows ?? []).some((r) => r.overdue) && <Button variant="secondary" disabled={busy || custom || pickedPeople.size === 0} title={t("reports:attendanceConfirm.forceHint")} onClick={() => runVerifyBatch(true)}>{t("reports:attendanceConfirm.bulk.forceMany", { count: pickedPeople.size })}</Button>}
            <Button variant="outline" disabled={busy || custom || count("open") === 0} onClick={() => act(async () => { const r = await attendanceConfirmApi.remind(month); toast.info(t("reports:attendanceConfirm.reminded", { pending: r.pending, sent: r.sent })); }, t("reports:attendanceConfirm.remindDone"))}>{t("reports:attendanceConfirm.remind")}</Button>
          </div>
          {custom && list && <p className="rounded-md border bg-muted/40 p-2 text-sm text-muted-foreground">{t("reports:attendanceConfirm.customNotice", { from: list.from, to: list.to, pFrom: list.periodFrom, pTo: list.periodTo })}</p>}
          <div className="flex flex-wrap items-end gap-2 rounded-md border bg-muted/20 p-2">
            <div className="space-y-1"><Label>{t("reports:attendanceConfirm.basis.title")}</Label>
              <Select value={basisForm.basis} onValueChange={(v) => setBasisForm({ ...basisForm, basis: v as ConfirmBasis })}>
                <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="calendar">{t("reports:attendanceConfirm.basis.calendar")}</SelectItem><SelectItem value="payPeriod">{t("reports:attendanceConfirm.basis.payPeriod")}</SelectItem></SelectContent>
              </Select></div>
            {basisForm.basis === "payPeriod" && <div className="space-y-1"><Label>{t("reports:attendanceConfirm.basis.from")}</Label><Input type="month" className="w-44" value={basisForm.from} onChange={(e) => setBasisForm({ ...basisForm, from: e.target.value })} /></div>}
            <Button variant="outline" disabled={busy || (basisForm.basis === "payPeriod" && !basisForm.from) || (basisForm.basis === (list?.basis ?? "calendar") && (basisForm.basis === "calendar" || basisForm.from === (list?.payPeriodFrom ?? "")))} onClick={() => act(() => attendanceConfirmApi.saveSettings(Number(deadlineDays), basisForm.basis, basisForm.basis === "payPeriod" ? basisForm.from : null), t("reports:attendanceConfirm.basis.saved"))}>{t("reports:attendanceConfirm.basis.save")}</Button>
            <p className="w-full text-xs text-muted-foreground">{t("reports:attendanceConfirm.basis.hint")}</p>
          </div>
          <div className="flex flex-wrap items-end gap-3 rounded-md border bg-muted/20 p-2">
            <label className="flex items-center gap-2 pb-2 text-sm"><Switch checked={corr.enabled} onCheckedChange={(v) => setCorr({ ...corr, enabled: v })} />{t("reports:attendanceConfirm.correction.allow")}</label>
            {!corr.enabled && <Input className="w-96" maxLength={200} value={corr.note} placeholder={t("reports:attendanceConfirm.correction.disabledDefault")} onChange={(e) => setCorr({ ...corr, note: e.target.value })} />}
            <Button variant="outline" disabled={busy || (corr.enabled === (list?.correctionEnabled ?? true) && (corr.enabled || corr.note === (list?.correctionDisabledNote ?? "")))} onClick={() => act(() => attendanceConfirmApi.saveCorrectionSettings(Number(deadlineDays), corr.enabled, corr.note), t("common:common.saveSuccess"))}>{t("common:actions.save")}</Button>
            <Button variant="outline" onClick={() => setOptionsOpen(true)}>{t("reports:attendanceConfirm.options.open")}</Button>
            <p className="w-full text-xs text-muted-foreground">{t("reports:attendanceConfirm.correction.allowHint")}</p>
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
                <TableHead className="text-right">{t("reports:attendanceConfirm.totalHours")}</TableHead><TableHead className="text-right">{t("reports:attendanceConfirm.avgHours")}</TableHead><TableHead className="text-right">{t("reports:attendanceConfirm.abnormalDays")}</TableHead><TableHead className="text-right">{t("reports:attendanceConfirm.todoReview")}</TableHead><TableHead className="text-right">{t("reports:attendanceConfirm.correction.pendingColumn")}</TableHead><TableHead className="text-right">{t("reports:attendanceConfirm.mismatchColumn")}</TableHead>
                <TableHead>{t("reports:attendanceConfirm.status")}</TableHead><TableHead className="text-right">{t("common:table.actions")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {shownRows.length === 0 && <TableRow><TableCell colSpan={11} className="h-20 text-center text-muted-foreground">{t(!list && !month && !custom ? "reports:attendanceConfirm.needMonthOrRange" : "reports:attendanceConfirm.noRecords")}</TableCell></TableRow>}
                {shownRows.map((p) => (
                  <TableRow key={p.employeeId}>
                    <TableCell className="w-8"><Checkbox checked={pickedPeople.has(p.employeeId)} onCheckedChange={() => setPickedPeople((s) => { const n = new Set(s); if (n.has(p.employeeId)) n.delete(p.employeeId); else n.add(p.employeeId); return n; })} /></TableCell>
                    <TableCell className="font-medium">{p.employeeName}<span className="ml-1 text-xs text-muted-foreground">{p.employeeId}</span></TableCell>
                    <TableCell>{p.department}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtDuration(p.totalMinutes)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtDuration(p.avgMinutes)}</TableCell>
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
            <DialogTitle>{target?.employeeName}（{target?.employeeId}）{detail?.custom ? `${detail.from} ～ ${detail.to}` : month}</DialogTitle>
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
                      <p className="text-sm">{x.category === "hr" ? t("reports:attendanceConfirm.category.hr") : `${labelOf(x.category)}${x.reason ? `：${x.reason}` : ""}`}</p>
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
                  <Button variant="outline" disabled={busy || detail.custom || detail.status === "open" || !reopenNote.trim()} onClick={() => act(() => attendanceConfirmApi.reopen(detail.employeeId, month, reopenNote), t("reports:attendanceConfirm.reopened"))}>{t("reports:attendanceConfirm.reopen")}</Button>
                </div>
                {!detail.custom && detail.status === "open" && detail.overdue ? (
                  <Button variant="secondary" disabled={busy || !allReviewed} title={allReviewed ? "" : t("reports:attendanceConfirm.forceNeedJudge")} onClick={() => act(() => attendanceConfirmApi.forceVerify(detail.employeeId, month, reopenNote), t("reports:attendanceConfirm.forced"))}>{t("reports:attendanceConfirm.forceVerify")}</Button>
                ) : null}
                <Button disabled={busy || detail.custom || detail.status !== "confirmed" || !allReviewed} onClick={() => act(() => attendanceConfirmApi.verify(detail.employeeId, month), t("reports:attendanceConfirm.verified"))}>{t("reports:attendanceConfirm.verify")}</Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ExplanationOptionsDialog open={optionsOpen} onOpenChange={setOptionsOpen} options={options} onChanged={reloadOptions} />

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

// 管理員收回「考勤核對」時只顯示說明（選單已隱藏，這是直接開網址的情況）
const AttendanceReview = () => (usePermissions().can("attendance.confirmReview") ? <AttendanceReviewPage /> : <RevokedNotice />);

export default AttendanceReview;
