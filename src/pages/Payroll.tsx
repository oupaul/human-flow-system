import { useLeaveAmount } from "@/lib/leaveAmount";
import { LeaveGroup, leaveGroupTotals } from "@/lib/leaveGroup";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Download, Lock, LockOpen, RefreshCw, Trash2, Upload, AlertTriangle, CloudDownload, Printer, Send } from "lucide-react";
import RevokedNotice from "@/components/RevokedNotice";
import { usePermissions } from "@/hooks/usePermissions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/contexts/AuthContext";
import { payrollApi } from "@/services/payrollApi";
import { currentMonthStr } from "@/lib/taipeiDate";
import PayrollRulesPanel from "@/components/PayrollRulesPanel";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import OfficialBracketsDialog from "@/components/OfficialBracketsDialog";
import OfficialRatesDialog from "@/components/OfficialRatesDialog";
import GenerateSnapshotDialog from "@/components/payroll/GenerateSnapshotDialog";
import DayLink from "@/components/payroll/DayLink";
import DetailHover from "@/components/payroll/DetailHover";
import { dayLinks } from "@/lib/dayLinks";
import MonthInputsGrid from "@/components/payroll/MonthInputsGrid";
import { holidayBenefitApi, DueBenefits } from "@/services/holidayBenefitApi";
import InlineInputsPopover from "@/components/payroll/InlineInputsPopover";
import PayrollChecklist from "@/components/payroll/PayrollChecklist";
import PublishPayslipsPanel from "@/components/payroll/PublishPayslipsPanel";
import InlineRecordsDialog from "@/components/payroll/InlineRecordsDialog";
import { OfficialPending, AllowanceDetailLine, FixedDetailLine, LateDetail, AdjustDetailLine, BracketSet, InsuranceRate, LeaveDetailLine, OvertimeDetailLine, PayrollItem, PayrollSnapshotDetail, PayrollSnapshotSummary } from "@/types/payroll";

const RATE_KEYS = [
  "laborRate", "laborEmploymentRate", "laborEmployeeShare", "laborEmployerShare", "laborEmployerOnlyRate",
  "healthRate", "healthEmployeeShare", "healthEmployerShare", "healthAvgDependents", "healthDependentCap",
  "pensionEmployerRate",
] as const;

const errorDescription = (error: unknown) => (error instanceof Error ? error.message : undefined);
const money = (v: number | null | undefined) => (v === null || v === undefined ? "—" : Number(v).toLocaleString());
const currentMonth = () => currentMonthStr();

const downloadText = (filename: string, text: string) => {
  const url = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
};

const PayrollPage = () => {
  const { t } = useTranslation(["payroll", "common"]);
  const fmtLeave = useLeaveAmount();
  const { user } = useAuth();
  const { can } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const activeTab = tabParam === "rates" || tabParam === "rules" ? tabParam : "snapshots";

  const [snapshots, setSnapshots] = useState<PayrollSnapshotSummary[]>([]);
  const [detail, setDetail] = useState<PayrollSnapshotDetail | null>(null);
  const [month, setMonth] = useState(currentMonth());
  const [detailItem, setDetailItem] = useState<PayrollItem | null>(null);
  const [recordsFor, setRecordsFor] = useState<{ item: PayrollItem; date: string } | null>(null); // 從明細的請假日期開啟的請假紀錄視窗
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: "lock" | "unlock" | "delete" | "regenerate" | "submit" | "withdraw"; month: string } | null>(null);
  const [confirmCheck, setConfirmCheck] = useState<{ errors: number; warnings: number } | null>(null);
  useEffect(() => {
    setConfirmCheck(null);
    if (confirm && (confirm.kind === "submit" || confirm.kind === "lock")) payrollApi.checklist(confirm.month).then((c) => setConfirmCheck({ errors: c.errors, warnings: c.warnings })).catch(() => setConfirmCheck(null));
  }, [confirm]);

  const [rates, setRates] = useState<InsuranceRate[]>([]);
  const [brackets, setBrackets] = useState<BracketSet[]>([]);
  const [ratesCsv, setRatesCsv] = useState("");
  const [bracketsCsv, setBracketsCsv] = useState("");
  const [officialOpen, setOfficialOpen] = useState(false);
  const [officialRatesOpen, setOfficialRatesOpen] = useState(false);
  const [pickOpen, setPickOpen] = useState(false);
  const [gridOpen, setGridOpen] = useState(false);
  const [reviewRequired, setReviewRequired] = useState(false);
  const [reviewNote, setReviewNote] = useState<{ kind: "approve" | "return"; month: string; note: string } | null>(null);
  useEffect(() => { payrollApi.reviewSettings().then((r) => setReviewRequired(r.reviewers.length > 0)).catch(() => setReviewRequired(false)); }, []);
  const [dueBenefits, setDueBenefits] = useState<DueBenefits | null>(null);
  useEffect(() => { if (month) holidayBenefitApi.due(month).then(setDueBenefits).catch(() => setDueBenefits(null)); }, [month]);
  const daysPerMonth = useMemo(() => {
    try { return Number(JSON.parse(detail?.ratesUsed ?? "{}")?.variable?.settings?.daysPerMonth) || 30; } catch { return 30; }
  }, [detail?.ratesUsed]);

  const loadSnapshots = useCallback(async () => {
    try {
      setSnapshots(await payrollApi.listSnapshots());
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: errorDescription(error) });
    }
  }, [t]);

  // 官方有新版本、還沒匯入的費率與級距（每日檢查的結果）：頁面頂端提示，不靠信件
  const [officialPending, setOfficialPending] = useState<OfficialPending | null>(null);
  const loadOfficialPending = useCallback(() => { payrollApi.officialPending().then(setOfficialPending).catch(() => setOfficialPending(null)); }, []);
  useEffect(() => { loadOfficialPending(); }, [loadOfficialPending]);
  const loadRates = useCallback(async () => {
    loadOfficialPending();
    try {
      const data = await payrollApi.getRates();
      setRates(data.rates);
      setBrackets(data.brackets);
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: errorDescription(error) });
    }
  }, [t, loadOfficialPending]);

  useEffect(() => { loadSnapshots(); loadRates(); }, [loadSnapshots, loadRates]);

  const openDetail = async (m: string) => {
    try {
      setDetail(await payrollApi.getSnapshot(m));
      setMonth(m); // 輸入表與重新計算跟著正在看的月份，不再停在本月
    } catch (error) {
      toast.error(t("common:common.loadFailed"), { description: errorDescription(error) });
    }
  };

  const run = async (action: () => Promise<{ message?: string }>, failTitle: string, after?: () => Promise<void> | void) => {
    try {
      setBusy(true);
      const result = await action();
      toast.success(result.message ?? t("common:common.saveSuccess"));
      await after?.();
    } catch (error) {
      toast.error(failTitle, { description: errorDescription(error) });
    } finally {
      setBusy(false);
    }
  };

  const generate = (m: string, employeeIds?: string[]) =>
    run(() => payrollApi.generate(m, employeeIds), t("payroll:snapshots.generateFailed"), async () => {
      setPickOpen(false);
      await loadSnapshots();
      await openDetail(m);
    });

  // 先選要試算的人；已鎖定的月份不能重新產生
  const handleGenerateClick = () => {
    const current = snapshots.find((s) => s.month === month)?.status;
    if (current === "locked" || current === "pending_review") toast.error(t(current === "locked" ? "payroll:snapshots.lockedCannotRegenerate" : "payroll:review.pendingCannotRegenerate"));
    else setPickOpen(true);
  };

  const handleConfirm = async () => {
    if (!confirm) return;
    const { kind, month: m } = confirm;
    setConfirm(null);
    if (kind === "regenerate") return generate(m);
    const action = kind === "lock" ? () => payrollApi.lock(m) : kind === "unlock" ? () => payrollApi.unlock(m) : kind === "submit" ? () => payrollApi.submit(m) : kind === "withdraw" ? () => payrollApi.withdraw(m) : () => payrollApi.remove(m);
    await run(action, t("common:common.operationFailed"), async () => {
      await loadSnapshots();
      if (kind === "delete") setDetail(null);
      else if (detail?.month === m) await openDetail(m);
    });
  };

  const exportXlsx = async (m: string) => {
    try {
      const blob = await payrollApi.exportXlsx(m);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `payroll-${m}.xlsx`; a.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(t("common:common.operationFailed"), { description: errorDescription(error) });
    }
  };

  const importCsv = (kind: "rates" | "brackets") => {
    const csv = kind === "rates" ? ratesCsv : bracketsCsv;
    run(
      () => (kind === "rates" ? payrollApi.importRates(csv) : payrollApi.importBrackets(csv)),
      t("payroll:rates.importFailed"),
      async () => { (kind === "rates" ? setRatesCsv : setBracketsCsv)(""); await loadRates(); }
    );
  };

  const rateTemplate = () => downloadText(
    "insurance-rates-template.csv",
    "effectiveDate,key,value,note\n" + RATE_KEYS.map((k) => `2026-01-01,${k},,${t(`payroll:rateKeys.${k}`).replace(/,/g, "，")}`).join("\n") + "\n"
  );
  const bracketTemplate = () => downloadText(
    "insurance-brackets-template.csv",
    "effectiveDate,type,amount\n2026-01-01,labor,\n2026-01-01,health,\n2026-01-01,pension,\n"
  );

  const statusBadge = (s: PayrollSnapshotSummary["status"]) =>
    <Badge variant={s === "locked" ? "default" : "outline"} className={s === "pending_review" ? "border-amber-400 bg-amber-50 text-amber-800" : ""}>{t(`payroll:status.${s}`)}</Badge>;

  const ratesByDate = rates.reduce<Record<string, InsuranceRate[]>>((acc, r) => {
    (acc[r.effectiveDate] ??= []).push(r);
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("common:nav.payroll")}</h1>
        <p className="text-sm text-muted-foreground">{t("payroll:disclaimer")}</p>
      </div>

      {officialPending && officialPending.rates.length + officialPending.brackets.length > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">{t("payroll:officialPending.title")}</p>
          <ul className="mt-1 list-disc pl-5 text-xs">
            {[...officialPending.rates, ...officialPending.brackets].map((p) => <li key={`${p.label}${p.effectiveDate}`}>{t("payroll:officialPending.item", { label: p.label, date: p.effectiveDate })}</li>)}
          </ul>
          <p className="mt-1 text-xs">{t("payroll:officialPending.hint")}</p>
          <button type="button" className="mt-1 text-xs font-medium underline" onClick={() => setSearchParams({ tab: "rates" })}>{t("payroll:officialPending.go")}</button>
        </div>
      )}

      <Tabs value={activeTab} onValueChange={(v) => setSearchParams(v === "snapshots" ? {} : { tab: v })}>
        <TabsList>
          <TabsTrigger value="snapshots">{t("payroll:tabs.snapshots")}</TabsTrigger>
          {can("payroll.edit") && <TabsTrigger value="rules">{t("payroll:tabs.rules")}</TabsTrigger>}
          {can("payroll.rates") && <TabsTrigger value="rates">{t("payroll:tabs.rates")}</TabsTrigger>}
        </TabsList>

        <TabsContent value="snapshots" className="space-y-6">
          {dueBenefits && dueBenefits.holiday.length + dueBenefits.seniority.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-medium">{t("payroll:benefitsDue.title", { month: dueBenefits.month, count: dueBenefits.holiday.length + dueBenefits.seniority.length })}</p>
              <ul className="mt-1 list-disc pl-5 text-xs">
                {dueBenefits.holiday.slice(0, 6).map((b) => <li key={`h${b.id}`}>{b.name}（{b.dueDate}）{b.estimatedTotal ? ` NT$ ${b.estimatedTotal.toLocaleString()}` : ""}</li>)}
                {dueBenefits.seniority.slice(0, 6).map((b) => <li key={`s${b.id}`}>{b.name} · {b.employeeName}（{b.dueDate}）{(b.installmentTotal ?? 1) > 1 ? ` ${t("payroll:benefitsDue.installment", { no: b.installmentNo, total: b.installmentTotal })}` : ""}</li>)}
              </ul>
              <Link className="mt-1 inline-block text-xs font-medium underline" to="/seniority-benefits?tab=holiday">{t("payroll:benefitsDue.go")}</Link>
            </div>
          )}
          <GenerateSnapshotDialog open={pickOpen} month={month} busy={busy} onOpenChange={setPickOpen} onConfirm={(ids) => generate(month, ids)} />
          <Card>
            <CardHeader>
              <CardTitle>{t("payroll:snapshots.generateTitle")}</CardTitle>
              <CardDescription>{t("payroll:snapshots.generateHint")}</CardDescription>
            </CardHeader>
            <CardContent className="flex items-center gap-3">
              <Input type="month" value={month} max={currentMonth()} onChange={(e) => setMonth(e.target.value)} className="w-48" />
              {can("payroll.edit") && <Button onClick={handleGenerateClick} disabled={busy || !month} className="bg-hrms-accent">
                <RefreshCw className="mr-2 h-4 w-4" /> {t("payroll:snapshots.generate")}
              </Button>}
              {can("payroll.edit") && <Button variant="outline" onClick={() => setGridOpen((v) => !v)} disabled={!month}>{gridOpen ? t("payroll:grid.hide") : t("payroll:grid.show")}</Button>}
            </CardContent>
          </Card>

          {month && <PayrollChecklist month={month} refreshKey={snapshots.length + (detail ? 1 : 0)} />}

          {month && gridOpen && <MonthInputsGrid month={month} busy={busy} onRecalculate={(ids) => generate(month, ids)} />}

          <div className="rounded-md border bg-white">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("payroll:snapshots.month")}</TableHead>
                  <TableHead>{t("common:table.status")}</TableHead>
                  <TableHead>{t("payroll:snapshots.headcount")}</TableHead>
                  <TableHead>{t("payroll:snapshots.period")}</TableHead>
                  <TableHead>{t("payroll:snapshots.salary")}</TableHead>
                  <TableHead>{t("payroll:snapshots.overtimePay")}</TableHead>
                  <TableHead>{t("payroll:snapshots.allowancePay")}</TableHead>
                  <TableHead>{t("payroll:snapshots.leaveDeduction")}</TableHead>
                  <TableHead>{t("payroll:snapshots.net")}</TableHead>
                  <TableHead>{t("payroll:snapshots.totalCost")}</TableHead>
                  <TableHead className="text-right">{t("common:table.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {snapshots.length === 0 ? (
                  <TableRow><TableCell colSpan={11} className="py-8 text-center text-muted-foreground">{t("payroll:snapshots.empty")}</TableCell></TableRow>
                ) : snapshots.map((s) => (
                  <TableRow key={s.id} className={detail?.month === s.month ? "bg-muted/40" : ""}>
                    <TableCell className="font-medium">{s.month}</TableCell>
                    <TableCell>{statusBadge(s.status)}</TableCell>
                    <TableCell>
                      {s.headcount}
                      {s.eligibleCount != null && s.headcount < s.eligibleCount && (
                        <Badge variant="outline" className="ml-1 border-amber-300 text-amber-700" title={t("payroll:pick.partialHint", { count: s.eligibleCount })}>
                          {t("payroll:pick.partial", { total: s.eligibleCount })}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{s.periodStart && s.periodEnd ? `${s.periodStart.slice(5)} ~ ${s.periodEnd.slice(5)}` : "—"}</TableCell>
                    <TableCell>{money(s.salary)}</TableCell>
                    <TableCell>{money(s.overtimePay)}</TableCell>
                    <TableCell>{money(s.allowancePay)}</TableCell>
                    <TableCell>{money(s.leaveDeduction)}</TableCell>
                    <TableCell>{money(s.netTotal)}</TableCell>
                    <TableCell className="font-medium">{money(s.totalCost)}</TableCell>
                    <TableCell className="space-x-2 text-right">
                      <Button size="sm" onClick={() => openDetail(s.month)}>{t("common:actions.view")}</Button>
                      <Button size="sm" variant="outline" onClick={() => exportXlsx(s.month)}><Download className="mr-1 h-4 w-4" />Excel</Button>
                      <Button size="sm" variant="outline" onClick={() => window.open(`/print/payroll/${s.month}`, "_blank")}><Printer className="mr-1 h-4 w-4" />{t("payroll:print.button")}</Button>
                      {s.status === "pending_review" ? null : s.status === "draft" ? (
                        <>
                          {reviewRequired
                            ? can("payroll.review") && <Button size="sm" variant="outline" onClick={() => setConfirm({ kind: "submit", month: s.month })}><Send className="mr-1 h-4 w-4" />{t("payroll:review.submit")}</Button>
                            : can("payroll.lock") && <Button size="sm" variant="outline" onClick={() => setConfirm({ kind: "lock", month: s.month })}><Lock className="mr-1 h-4 w-4" />{t("payroll:snapshots.lock")}</Button>}
                          {can("payroll.edit") && <Button size="sm" variant="outline" onClick={() => setConfirm({ kind: "delete", month: s.month })}><Trash2 className="h-4 w-4" /></Button>}
                        </>
                      ) : user?.role === "admin" ? (
                        <Button size="sm" variant="outline" onClick={() => setConfirm({ kind: "unlock", month: s.month })}><LockOpen className="mr-1 h-4 w-4" />{t("payroll:snapshots.unlock")}</Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {detail && (
            <Card>
              <CardHeader>
                <div className="flex items-center gap-3">
                  <CardTitle>{t("payroll:detail.title", { month: detail.month })}</CardTitle>
                  {statusBadge(detail.status)}
                  {detail.eligibleCount != null && detail.headcount < detail.eligibleCount && (
                    <Badge variant="outline" className="border-amber-300 text-amber-700">{t("payroll:pick.partialDetail", { count: detail.headcount, total: detail.eligibleCount })}</Badge>
                  )}
                </div>
                <CardDescription>
                  {detail.periodStart && detail.periodEnd && `${t("payroll:detail.period", { start: detail.periodStart, end: detail.periodEnd })} · `}
                  {t("payroll:detail.meta", { by: detail.generatedBy ?? "—", at: detail.generatedAt ?? "—" })}
                  {detail.status === "locked" && ` · ${t("payroll:detail.lockedMeta", { by: detail.names?.lockedBy ?? detail.lockedBy ?? "—", at: detail.lockedAt ?? "—" })}`}
                </CardDescription>
                {(detail.submittedBy || detail.reviewedBy || detail.returnNote) && (
                  <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                    {detail.submittedBy && <p>{t("payroll:review.submittedMeta", { by: detail.names?.submittedBy ?? detail.submittedBy, at: detail.submittedAt ?? "—" })}</p>}
                    {detail.reviewedBy && <p>{t("payroll:review.reviewedMeta", { by: detail.names?.reviewedBy ?? detail.reviewedBy, at: detail.reviewedAt ?? "—" })}{detail.reviewNote ? `（${detail.reviewNote}）` : ""}</p>}
                    {detail.status === "draft" && detail.returnNote && <p className="font-medium text-amber-700">{t("payroll:review.returnedMeta", { by: detail.names?.returnedBy ?? detail.returnedBy, at: detail.returnedAt ?? "—", note: detail.returnNote })}</p>}
                  </div>
                )}
                {detail.status === "locked" && <PublishPayslipsPanel month={detail.month} />}
                {detail.review && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {can("payroll.review") && detail.review.canSubmit && <Button size="sm" onClick={() => setConfirm({ kind: "submit", month: detail.month })}><Send className="mr-1 h-4 w-4" />{t("payroll:review.submit")}</Button>}
                    {can("payroll.review") && detail.review.canWithdraw && <Button size="sm" variant="outline" onClick={() => setConfirm({ kind: "withdraw", month: detail.month })}>{t("payroll:review.withdraw")}</Button>}
                    {can("payroll.review") && detail.review.canReview && (
                      <>
                        <Button size="sm" onClick={() => setReviewNote({ kind: "approve", month: detail.month, note: "" })}>{t("payroll:review.approve")}</Button>
                        <Button size="sm" variant="outline" onClick={() => setReviewNote({ kind: "return", month: detail.month, note: "" })}>{t("payroll:review.return")}</Button>
                      </>
                    )}
                    {detail.status === "pending_review" && !detail.review.canReview && <span className="self-center text-xs text-amber-700">{t("payroll:review.waiting")}</span>}
                    <Button size="sm" variant="outline" onClick={() => window.open(`/print/payroll/${detail.month}`, "_blank")}><Printer className="mr-1 h-4 w-4" />{t("payroll:print.button")}</Button>
                  </div>
                )}
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                  {([["salary", detail.totals.salary], ["fixedAllowance", detail.totals.fixedAllowance], ["overtimePay", detail.totals.overtimePay], ["allowancePay", detail.totals.allowancePay], ["leaveDeduction", detail.totals.leaveDeduction], ["lateDeduction", detail.totals.lateDeduction], ["adjustmentAdd", detail.totals.adjustmentAdd], ["adjustmentDeduct", detail.totals.adjustmentDeduct], ["reportedSalary", detail.totals.reportedSalary], ["gross", detail.totals.gross],
                    ["employee", detail.totals.employee], ["net", detail.totals.net], ["employer", detail.totals.employer], ["totalCost", detail.totals.totalCost]] as const).map(([k, v]) => (
                    <div key={k} className="rounded-md border p-3">
                      <p className="text-xs text-muted-foreground">{t(`payroll:snapshots.${k}`)}</p>
                      <p className="text-lg font-semibold">NT$ {money(v)}</p>
                    </div>
                  ))}
                </div>
                <div className="overflow-x-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("common:table.name")}</TableHead>
                        <TableHead>{t("payroll:detail.salary")}</TableHead>
                        <TableHead>{t("payroll:detail.fixed")}</TableHead>
                        <TableHead>{t("payroll:detail.overtime")}</TableHead>
                        <TableHead>{t("payroll:detail.allowance")}</TableHead>
                        <TableHead>{t("payroll:detail.late")}</TableHead>
                        <TableHead>{t("payroll:detail.leavePersonal")}</TableHead>
                        <TableHead>{t("payroll:detail.leaveSick")}</TableHead>
                        <TableHead>{t("payroll:detail.leaveOther")}</TableHead>
                        <TableHead>{t("payroll:detail.leave")}</TableHead>
                        <TableHead>{t("payroll:detail.adjust")}</TableHead>
                        <TableHead>{t("payroll:snapshots.gross")}</TableHead>
                        <TableHead>{t("payroll:detail.reported")}</TableHead>
                        <TableHead>{t("payroll:detail.labor")}</TableHead>
                        <TableHead>{t("payroll:detail.health")}</TableHead>
                        <TableHead>{t("payroll:detail.pension")}</TableHead>
                        <TableHead>{t("payroll:snapshots.net")}</TableHead>
                        <TableHead>{t("payroll:snapshots.employer")}</TableHead>
                        <TableHead>{t("payroll:detail.warnings")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {detail.items.map((i) => (
                        <TableRow key={i.id}>
                          <TableCell className="whitespace-nowrap">{i.employeeName}（{i.employeeId}）</TableCell>
                          <TableCell className="whitespace-nowrap">
                            {money(i.monthlySalary)}
                            {i.payType === "hourly" ? <span className="block text-xs text-muted-foreground"><DetailHover item={i} kind="hours" onOpen={() => setDetailItem(i)}>{t("payroll:detail.hourlyCalc", { rate: i.hourlyRate, hours: i.workHours ?? 0 })}</DetailHover></span> : null}
                            {i.serviceDays !== null && i.serviceDays !== undefined ? <span className="block text-xs text-amber-700">{t("payroll:detail.serviceDays", { days: i.serviceDays, base: daysPerMonth })}</span> : null}
                            {i.mealExempt ? <span className="block text-xs text-muted-foreground">{t("payroll:detail.mealIncluded", { amount: money(i.mealExempt) })}</span> : null}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {i.fixedAllowance === null ? "—" : <DetailHover item={i} kind="fixed" onOpen={() => setDetailItem(i)}>{money(i.fixedAllowance)}</DetailHover>}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {i.overtimePay === null ? "—" : <DetailHover item={i} kind="overtime" onOpen={() => setDetailItem(i)}>{money(i.overtimePay)}<span className="text-muted-foreground"> ({i.overtimeHours}h)</span></DetailHover>}
                            {detail.status === "draft" && can("payroll.edit") && <InlineRecordsDialog month={detail.month} employeeId={i.employeeId} employeeName={i.employeeName} onApplied={() => generate(detail.month, detail.items.map((x) => x.employeeId))} />}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {i.allowancePay === null ? "—" : <DetailHover item={i} kind="allowance" onOpen={() => setDetailItem(i)}>{money(i.allowancePay)}<span className="text-muted-foreground"> ({i.allowanceDays}{t("common:table.days")})</span></DetailHover>}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {i.lateDeduction === null ? "—" : <DetailHover item={i} kind="late" onOpen={() => setDetailItem(i)}>-{money(i.lateDeduction)}<span className="text-muted-foreground"> ({i.lateHours}h)</span></DetailHover>}
                            {detail.status === "draft" && can("payroll.edit") && <InlineInputsPopover month={detail.month} employeeId={i.employeeId} employeeName={i.employeeName} onApplied={() => generate(detail.month, detail.items.map((x) => x.employeeId))} />}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {(() => {
                              const g = leaveGroupTotals(i.variableDetail).personal;
                              return g.amount > 0 ? <DetailHover item={i} kind="leave" leaveGroup="personal" onEditLeave={detail.status === "draft" ? (date) => setRecordsFor({ item: i, date }) : undefined} onOpen={() => setDetailItem(i)}>-{money(g.amount)}<span className="text-muted-foreground"> ({fmtLeave(g.days)})</span></DetailHover> : "—";
                            })()}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {(() => {
                              const g = leaveGroupTotals(i.variableDetail).sick;
                              return g.amount > 0 ? <DetailHover item={i} kind="leave" leaveGroup="sick" onEditLeave={detail.status === "draft" ? (date) => setRecordsFor({ item: i, date }) : undefined} onOpen={() => setDetailItem(i)}>-{money(g.amount)}<span className="text-muted-foreground"> ({fmtLeave(g.days)})</span></DetailHover> : "—";
                            })()}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {(() => {
                              const g = leaveGroupTotals(i.variableDetail).other;
                              return g.amount > 0 ? <DetailHover item={i} kind="leave" leaveGroup="other" onEditLeave={detail.status === "draft" ? (date) => setRecordsFor({ item: i, date }) : undefined} onOpen={() => setDetailItem(i)}>-{money(g.amount)}<span className="text-muted-foreground"> ({fmtLeave(g.days)})</span></DetailHover> : "—";
                            })()}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {i.leaveDeduction === null ? "—" : <DetailHover item={i} kind="leave" onEditLeave={detail.status === "draft" ? (date) => setRecordsFor({ item: i, date }) : undefined} onOpen={() => setDetailItem(i)}>{i.leaveDeduction > 0 ? "-" : ""}{money(i.leaveDeduction)}<span className="text-muted-foreground"> ({fmtLeave(i.leaveDays)})</span></DetailHover>}
                            {detail.status === "draft" && can("payroll.edit") && <InlineRecordsDialog month={detail.month} employeeId={i.employeeId} employeeName={i.employeeName} onApplied={() => generate(detail.month, detail.items.map((x) => x.employeeId))} />}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {i.adjustmentAdd === null && i.adjustmentDeduct === null ? "—" : <DetailHover item={i} kind="adjust" onOpen={() => setDetailItem(i)}>{`+${money(i.adjustmentAdd ?? 0)} / -${money(i.adjustmentDeduct ?? 0)}`}</DetailHover>}
                            {detail.status === "draft" && can("payroll.edit") && <InlineInputsPopover month={detail.month} employeeId={i.employeeId} employeeName={i.employeeName} onApplied={() => generate(detail.month, detail.items.map((x) => x.employeeId))} />}
                          </TableCell>
                          <TableCell className="font-medium">{money(i.grossPay)}</TableCell>
                          <TableCell className="whitespace-nowrap text-xs">{money(i.reportedSalary)}</TableCell>
                          <TableCell className="whitespace-nowrap text-xs"><DetailHover item={i} kind="labor" onOpen={() => setDetailItem(i)}>{money(i.laborEmployee)} / {money(i.laborEmployer)}</DetailHover></TableCell>
                          <TableCell className="whitespace-nowrap text-xs"><DetailHover item={i} kind="health" onOpen={() => setDetailItem(i)}>{money(i.healthEmployee)} / {money(i.healthEmployer)}</DetailHover></TableCell>
                          <TableCell className="whitespace-nowrap text-xs"><DetailHover item={i} kind="pension" onOpen={() => setDetailItem(i)}>{money(i.pensionEmployee)} / {money(i.pensionEmployer)}</DetailHover></TableCell>
                          <TableCell className="font-medium">{money(i.netPay)}</TableCell>
                          <TableCell>{money(i.employerInsurance)}</TableCell>
                          <TableCell className="min-w-[220px] text-xs text-amber-700">
                            {i.variableDetail && <Button size="sm" variant="outline" className="mb-1 h-6 px-2 text-xs" onClick={() => setDetailItem(i)}>{t("payroll:detail.viewLines")}</Button>}
                            {i.warnings && <span className="flex gap-1"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{i.warnings}</span>}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <p className="text-xs text-muted-foreground">{t("payroll:detail.columnsHint")}</p>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="rules">
          <PayrollRulesPanel />
        </TabsContent>

        <TabsContent value="rates" className="space-y-6">
          <OfficialBracketsDialog open={officialOpen} onOpenChange={setOfficialOpen} onImported={loadRates} />
          <OfficialRatesDialog open={officialRatesOpen} onOpenChange={setOfficialRatesOpen} onImported={loadRates} />
          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{t("payroll:rates.ratesTitle")}</CardTitle>
                <CardDescription>{t("payroll:rates.ratesHint")}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Textarea rows={8} value={ratesCsv} onChange={(e) => setRatesCsv(e.target.value)} placeholder="effectiveDate,key,value,note&#10;2026-01-01,laborRate,..." />
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => importCsv("rates")} disabled={busy || !ratesCsv.trim()}><Upload className="mr-2 h-4 w-4" />{t("payroll:rates.import")}</Button>
                  <Button variant="outline" onClick={rateTemplate}><Download className="mr-2 h-4 w-4" />{t("payroll:rates.template")}</Button>
                  <Button variant="outline" className="ml-auto" onClick={() => setOfficialRatesOpen(true)}><CloudDownload className="mr-2 h-4 w-4" />{t("payroll:official.button")}</Button>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>{t("payroll:rates.bracketsTitle")}</CardTitle>
                <CardDescription>{t("payroll:rates.bracketsHint")}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Textarea rows={8} value={bracketsCsv} onChange={(e) => setBracketsCsv(e.target.value)} placeholder="effectiveDate,type,amount&#10;2026-01-01,labor,..." />
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => importCsv("brackets")} disabled={busy || !bracketsCsv.trim()}><Upload className="mr-2 h-4 w-4" />{t("payroll:rates.import")}</Button>
                  <Button variant="outline" onClick={bracketTemplate}><Download className="mr-2 h-4 w-4" />{t("payroll:rates.template")}</Button>
                  <Button variant="outline" className="ml-auto" onClick={() => setOfficialOpen(true)}><CloudDownload className="mr-2 h-4 w-4" />{t("payroll:official.button")}</Button>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{t("payroll:rates.currentTitle")}</CardTitle>
              <CardDescription>{t("payroll:rates.currentHint")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {Object.keys(ratesByDate).length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("payroll:rates.noRates")}</p>
              ) : Object.entries(ratesByDate).map(([date, list]) => (
                <div key={date}>
                  <h4 className="mb-1 text-sm font-semibold">{t("payroll:rates.effectiveFrom", { date })}</h4>
                  <div className="rounded-md border">
                    <Table>
                      <TableBody>
                        {list.map((r) => (
                          <TableRow key={r.rateKey}>
                            <TableCell>{t(`payroll:rateKeys.${r.rateKey}`, { defaultValue: r.label })}</TableCell>
                            <TableCell className="w-32 text-right font-medium">{r.value}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              ))}
              {brackets.length > 0 && (
                <div>
                  <h4 className="mb-1 text-sm font-semibold">{t("payroll:rates.bracketSets")}</h4>
                  <div className="rounded-md border">
                    <Table>
                      <TableBody>
                        {brackets.map((b) => (
                          <TableRow key={`${b.effectiveDate}-${b.bracketType}`}>
                            <TableCell>{b.effectiveDate}</TableCell>
                            <TableCell>{t(`payroll:bracketTypes.${b.bracketType}`)}</TableCell>
                            <TableCell>{t("payroll:rates.bracketSummary", { count: b.count, min: money(b.minAmount), max: money(b.maxAmount) })}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {recordsFor && detail && (
        <InlineRecordsDialog open month={detail.month} employeeId={recordsFor.item.employeeId} employeeName={recordsFor.item.employeeName} focusDate={recordsFor.date}
          onOpenChange={(o) => { if (!o) setRecordsFor(null); }} onApplied={() => generate(detail.month, detail.items.map((x) => x.employeeId))} />
      )}

      <Dialog open={!!detailItem} onOpenChange={(open) => !open && setDetailItem(null)}>
        <DialogContent className="max-h-[90vh] max-w-3xl">
          <DialogHeader>
            <DialogTitle>{detailItem?.employeeName}（{detailItem?.employeeId}）</DialogTitle>
            <DialogDescription>
              {detail?.periodStart && detail?.periodEnd ? t("payroll:detail.period", { start: detail.periodStart, end: detail.periodEnd }) : ""}
            </DialogDescription>
          </DialogHeader>
          {detailItem?.variableDetail && (() => {
            const lines = JSON.parse(detailItem.variableDetail) as { overtime?: OvertimeDetailLine[]; leave?: LeaveDetailLine[]; allowance?: AllowanceDetailLine[]; fixed?: FixedDetailLine[]; late?: LateDetail; adjust?: AdjustDetailLine[] };
            const overtimeLines = lines.overtime ?? [];
            const leaveLines = lines.leave ?? [];
            const allowanceLines = lines.allowance ?? [];
            const fixedLines = lines.fixed ?? [];
            const lateDetail = lines.late;
            const adjustLines = lines.adjust ?? [];
            return (
              <div className="space-y-4">
                {lateDetail && (
                  <div>
                    <h4 className="mb-1 text-sm font-semibold">{t("payroll:detail.lateLines")}（{t(`payroll:detail.lateSource.${lateDetail.source}`)}，{lateDetail.hours}h）</h4>
                    <div className="rounded-md border">
                      <Table>
                        <TableBody>
                          {lateDetail.days.length === 0 ? (
                            <TableRow><TableCell className="text-muted-foreground">{lateDetail.source === "manual" ? t("payroll:detail.lateManualNote", { auto: lateDetail.autoHours }) : t("common:common.none")}</TableCell></TableRow>
                          ) : lateDetail.days.map((d) => (
                            <TableRow key={d.date}><TableCell><DayLink to={dayLinks.late(detailItem.employeeId, d.date)}>{d.date}</DayLink></TableCell><TableCell className="text-right">{d.minutes} {t("payroll:detail.lateMinutes")}</TableCell></TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
                {adjustLines.length > 0 && (
                  <div>
                    <h4 className="mb-1 text-sm font-semibold">{t("payroll:detail.adjustLines")}</h4>
                    <div className="rounded-md border">
                      <Table>
                        <TableBody>
                          {adjustLines.map((a, idx) => (
                            <TableRow key={idx}>
                              <TableCell>{a.name}{a.note ? <span className="text-xs text-muted-foreground">（{a.note}）</span> : null}</TableCell>
                              <TableCell>{t(`payroll:detail.adjustSources.${a.source}`)}</TableCell>
                              <TableCell className="text-right">{a.kind === "deduct" ? "-" : "+"}{money(a.amount)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
                {fixedLines.length > 0 && (
                  <div>
                    <h4 className="mb-1 text-sm font-semibold">{t("payroll:detail.fixedLines")}</h4>
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>{t("payroll:detail.fixedName")}</TableHead>
                            <TableHead>{t("payroll:detail.fixedInsured")}</TableHead>
                            <TableHead className="text-right">{t("payroll:detail.amount")}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {fixedLines.map((f, idx) => (
                            <TableRow key={idx}>
                              <TableCell>{f.name}</TableCell>
                              <TableCell>{f.includeInInsured ? t("common:common.yes") : t("common:common.no")}</TableCell>
                              <TableCell className="text-right">{money(f.amount)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
                <div>
                  <h4 className="mb-1 text-sm font-semibold">{t("payroll:detail.overtimeLines")}</h4>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t("common:table.date")}</TableHead>
                          <TableHead>{t("payroll:detail.dayType")}</TableHead>
                          <TableHead>{t("common:table.hours")}</TableHead>
                          <TableHead>{t("payroll:detail.factor")}</TableHead>
                          <TableHead className="text-right">{t("payroll:detail.amount")}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {overtimeLines.length === 0 ? (
                          <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">{t("common:common.none")}</TableCell></TableRow>
                        ) : overtimeLines.map((o) => (
                          <TableRow key={o.id}>
                            <TableCell><DayLink to={dayLinks.overtime(detailItem.employeeId, o.date)}>{o.date}</DayLink></TableCell>
                            <TableCell>{t(`payroll:dayTypes.${o.dayType}`)}</TableCell>
                            <TableCell>{o.hours}</TableCell>
                            <TableCell>{o.factor}</TableCell>
                            <TableCell className="text-right">{money(o.amount)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
                {allowanceLines.length > 0 && (
                  <div>
                    <h4 className="mb-1 text-sm font-semibold">{t("payroll:detail.allowanceLines")}</h4>
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>{t("common:table.date")}</TableHead>
                            <TableHead>{t("payroll:detail.allowanceRule")}</TableHead>
                            <TableHead className="text-right">{t("payroll:detail.amount")}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {allowanceLines.map((a, idx) => (
                            <TableRow key={idx}>
                              <TableCell><DayLink to={dayLinks.allowance(detailItem.employeeId, a.date)}>{a.date}</DayLink></TableCell>
                              <TableCell>{a.rule}</TableCell>
                              <TableCell className="text-right">{money(a.amount)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
                <div>
                  <h4 className="mb-1 text-sm font-semibold">{t("payroll:detail.leaveLines")}</h4>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t("common:table.date")}</TableHead>
                          <TableHead>{t("payroll:detail.leaveType")}</TableHead>
                          <TableHead>{t("common:table.days")}</TableHead>
                          <TableHead>{t("payroll:detail.ratio")}</TableHead>
                          <TableHead className="text-right">{t("payroll:detail.amount")}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {leaveLines.length === 0 ? (
                          <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">{t("common:common.none")}</TableCell></TableRow>
                        ) : leaveLines.map((l) => (
                          <TableRow key={l.id}>
                            <TableCell>{detail?.status === "draft" ? <DayLink onClick={() => { setRecordsFor({ item: detailItem, date: l.date }); setDetailItem(null); }}>{l.date}</DayLink> : <DayLink to={dayLinks.leave(detailItem.employeeId, l.date, l.endDate)}>{l.date}</DayLink>}{l.endDate !== l.date ? ` ~ ${l.endDate}` : ""}</TableCell>
                            <TableCell>{l.leaveType}</TableCell>
                            <TableCell>{fmtLeave(l.days, l.leaveType === "補休")}</TableCell>
                            <TableCell>{l.ratio}</TableCell>
                            <TableCell className="text-right">{l.amount > 0 ? "-" : ""}{money(l.amount)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      <Dialog open={!!reviewNote} onOpenChange={(open) => !open && setReviewNote(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{reviewNote ? t(`payroll:review.${reviewNote.kind}Title`, { month: reviewNote.month }) : ""}</DialogTitle></DialogHeader>
          {reviewNote && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{t(`payroll:review.${reviewNote.kind}Body`)}</p>
              <Input value={reviewNote.note} placeholder={t(reviewNote.kind === "return" ? "payroll:review.returnReason" : "payroll:review.approveNote")} onChange={(e) => setReviewNote({ ...reviewNote, note: e.target.value })} />
              <DialogFooter>
                <Button variant="outline" onClick={() => setReviewNote(null)}>{t("common:actions.cancel")}</Button>
                <Button disabled={busy || (reviewNote.kind === "return" && !reviewNote.note.trim())} onClick={async () => {
                  const { kind, month: m, note } = reviewNote;
                  setReviewNote(null);
                  await run(() => (kind === "approve" ? payrollApi.approve(m, note) : payrollApi.returnBack(m, note)), t("common:common.operationFailed"), async () => { await loadSnapshots(); await openDetail(m); });
                }}>{t("common:actions.confirm")}</Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm ? t(`payroll:confirm.${confirm.kind}Title`, { month: confirm.month }) : ""}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm ? t(`payroll:confirm.${confirm.kind}Body`) : ""}
              {confirmCheck && (confirmCheck.errors > 0 || confirmCheck.warnings > 0) && (
                <span className="mt-2 block font-medium text-amber-700">{t("payroll:checklist.confirmWarning", { count: confirmCheck.errors + confirmCheck.warnings })}</span>
              )}
              {confirmCheck && confirmCheck.errors === 0 && confirmCheck.warnings === 0 && (
                <span className="mt-2 block text-green-700">{t("payroll:checklist.confirmClear")}</span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirm}>{t("common:actions.confirm")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

// 管理員收回「薪資（查看）」時只顯示說明
const Payroll = () => (usePermissions().can("payroll.view") ? <PayrollPage /> : <RevokedNotice />);

export default Payroll;
