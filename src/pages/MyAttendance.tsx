import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import AttendanceDayTable from "@/components/AttendanceDayTable";
import { correctionText } from "@/lib/correctionText";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import PeriodQuickButtons from "@/components/attendance/PeriodQuickButtons";
import { attendanceConfirmApi } from "@/services/attendanceConfirmApi";
import { ConfirmContext, ConfirmDay, ConfirmMonthDetail, ExplanationCategory } from "@/types/attendanceConfirm";

const CATEGORIES: ExplanationCategory[] = ["forgot", "outing", "traffic", "system", "other"];
const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);
const previousMonth = () => {
  const d = new Date(new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }).slice(0, 7) + "-01T00:00:00");
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

// 我的考勤：每月逐筆說明遲到、早退、缺卡，說明完按「確認本月考勤」，再由人資核對
const MyAttendance = () => {
  const { t } = useTranslation(["reports", "common"]);
  const { user } = useAuth();
  // 要看哪個期間：預設是「最近一個已結束的期間」（日曆月基準＝上個月；計薪區間基準＝剛結束的那一期薪資）
  const [ctx, setCtx] = useState<ConfirmContext | null>(null);
  const [month, setMonth] = useState("");
  // 自訂查看區間（選填，起迄日一起填才有效）：不受期間限制，避免漏看；確認仍以期間為單位
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const custom = !!rangeFrom && !!rangeTo;
  useEffect(() => {
    attendanceConfirmApi.context().then((c) => { setCtx(c); setMonth((m) => m || c.defaultMonth); }).catch(() => setMonth((m) => m || previousMonth()));
  }, []);
  const [detail, setDetail] = useState<ConfirmMonthDetail | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { category: ExplanationCategory; reason: string }>>({});
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<{ category: ExplanationCategory; reason: string }>({ category: "forgot", reason: "" });
  const [fix, setFix] = useState<{ date: string; clockIn: string; clockOut: string; reason: string } | null>(null);
  const back = user?.role === "employee" ? "/my" : "/my-portal";

  const load = useCallback(async () => {
    if (!month && !custom) { setDetail(null); return; }   // 月份清掉、也沒填起迄日：沒有東西可以看
    try { setDetail(await attendanceConfirmApi.mine(month || "auto", custom ? rangeFrom : undefined, custom ? rangeTo : undefined)); setDrafts({}); setPicked(new Set()); }
    catch (error) { setDetail(null); toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [month, custom, rangeFrom, rangeTo, t]);
  useEffect(() => { load(); }, [load]);

  const editable = custom ? true : detail?.status === "open";   // 自訂區間裡每一天各屬於哪個期間由後端判斷
  const days = useMemo(() => (detail?.days ?? []).filter((d) => showAll || d.kinds.length > 0 || !!d.mismatch), [detail, showAll]);
  const draftOf = (d: ConfirmDay) => drafts[d.date] ?? (d.explanation && d.explanation.category !== "hr" ? { category: d.explanation.category, reason: d.explanation.reason } : { category: "forgot" as ExplanationCategory, reason: "" });

  const act = async (action: () => Promise<unknown>, success: string) => {
    try { setBusy(true); await action(); toast.success(success); await load(); }
    catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };

  const statusBadge = detail && (
    detail.status === "verified" ? <Badge title={detail.forced ? (detail.forceNote ?? "") : ""}>{t(detail.forced ? "reports:attendanceConfirm.statusForced" : "reports:attendanceConfirm.statusVerified")}</Badge>
    : detail.status === "confirmed" ? <Badge variant="secondary">{t("reports:attendanceConfirm.statusConfirmed")}</Badge>
    : <Badge variant="outline">{t("reports:attendanceConfirm.statusOpen")}</Badge>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <Link to={back} className="text-sm text-muted-foreground hover:underline">← {t("reports:attendanceConfirm.back")}</Link>
      <Card>
        <CardHeader>
          <CardTitle>{t("reports:attendanceConfirm.myTitle")}</CardTitle>
          <CardDescription>{t("reports:attendanceConfirm.myHint")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1"><Label>{t(ctx?.basis === "payPeriod" ? "reports:attendanceConfirm.payMonth" : "reports:attendanceRecords.month")}</Label><Input type="month" className="w-44" value={month} onChange={(e) => setMonth(e.target.value)} /></div>
            <div className="space-y-1"><Label>{t("reports:attendanceConfirm.rangeFrom")}</Label><Input type="date" className="w-40" value={rangeFrom} onChange={(e) => setRangeFrom(e.target.value)} /></div>
            <div className="space-y-1"><Label>{t("reports:attendanceConfirm.rangeTo")}</Label><Input type="date" className="w-40" value={rangeTo} onChange={(e) => setRangeTo(e.target.value)} /></div>
            <PeriodQuickButtons ctx={ctx} onPickMonth={(m) => { setMonth(m); setRangeFrom(""); setRangeTo(""); }} onPickRange={(f, t2) => { setRangeFrom(f); setRangeTo(t2); }} />
            {(rangeFrom || rangeTo) && <Button variant="outline" onClick={() => { setRangeFrom(""); setRangeTo(""); }}>{t("reports:attendanceConfirm.rangeReset")}</Button>}
            {!custom && statusBadge}
            {detail && !custom && <span className="text-sm text-muted-foreground">{t(ctx?.basis === "payPeriod" ? "reports:attendanceConfirm.periodLabel" : "reports:attendanceConfirm.rangeText", { from: detail.from, to: detail.to })}</span>}
            {detail && !custom && <span className="text-sm text-muted-foreground">{t("reports:attendanceConfirm.deadline", { date: detail.deadline })}</span>}
            <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />{t("reports:attendanceConfirm.showAll")}</label>
          </div>
          {detail && custom && <p className="rounded-md border bg-muted/40 p-2 text-sm text-muted-foreground">{t("reports:attendanceConfirm.customNotice", { from: detail.from, to: detail.to, pFrom: detail.periodFrom, pTo: detail.periodTo })}</p>}
          {!detail && !month && !custom && <p className="py-6 text-center text-sm text-muted-foreground">{t("reports:attendanceConfirm.needMonthOrRange")}</p>}
          {detail && detail.days.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t("reports:attendanceConfirm.noRecords")}</p>}
          {detail && detail.days.length > 0 && (
            <>
              <p className="text-sm">{t("reports:attendanceConfirm.summary", { abnormal: detail.abnormalDays, todo: detail.unexplained })}</p>
              {detail.mismatchDays > 0 && <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-800">{t("reports:attendanceConfirm.mismatchNotice", { count: detail.mismatchDays })}</p>}
              {days.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">{t("reports:attendanceConfirm.noAbnormal")}</p>}
              {days.length > 0 && editable && (
                <div className="flex flex-wrap items-end gap-2 rounded-md border bg-muted/30 p-3">
                  <span className="pb-2 text-sm font-medium">{t("reports:attendanceConfirm.bulk.title", { count: picked.size })}</span>
                  <Select value={bulk.category} onValueChange={(v) => setBulk({ ...bulk, category: v as ExplanationCategory })}>
                    <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{t(`reports:attendanceConfirm.category.${c}`)}</SelectItem>)}</SelectContent>
                  </Select>
                  <Input className="w-64" value={bulk.reason} placeholder={t("reports:attendanceConfirm.reasonPlaceholder")} onChange={(e) => setBulk({ ...bulk, reason: e.target.value })} />
                  <Button disabled={busy || picked.size === 0 || !bulk.reason.trim()} onClick={async () => {
                    try {
                      setBusy(true);
                      const r = await attendanceConfirmApi.saveExplanationsBatch({ dates: [...picked], ...bulk });
                      toast.success(t("reports:attendanceConfirm.bulk.done", { count: r.saved }));
                      if (r.skipped.length > 0) toast.info(t("reports:attendanceConfirm.bulk.skipped", { count: r.skipped.length }), { description: r.skipped.map((s) => `${s.date.slice(5)}：${s.reason}`).join("\n"), duration: 10000 });
                      await load();
                    } catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
                    finally { setBusy(false); }
                  }}>{t("reports:attendanceConfirm.bulk.apply")}</Button>
                </div>
              )}
              {days.length > 0 && (
                <AttendanceDayTable
                  selection={editable ? {
                    selected: picked,
                    canSelect: (d) => d.kinds.length > 0 && d.explanation?.status !== "accepted",
                    onToggle: (date) => setPicked((s) => { const n = new Set(s); if (n.has(date)) n.delete(date); else n.add(date); return n; }),
                    onToggleAll: (checked) => setPicked(checked ? new Set(days.filter((d) => d.kinds.length > 0 && d.explanation?.status !== "accepted").map((d) => d.date)) : new Set()),
                  } : undefined}
                  days={days}
                  actionHeader={t("reports:attendanceConfirm.explanation")}
                  renderAction={(d) => {
                    if (d.kinds.length === 0) return null;
                    const draft = draftOf(d);
                    const c = d.correction;
                    const correction = c && (
                      <div className="flex w-full flex-wrap items-center gap-2 text-xs">
                        <Badge variant={c.status === "approved" ? "default" : c.status === "rejected" ? "destructive" : "outline"}>{t(`reports:attendanceConfirm.correction.${c.status}`)}</Badge>
                        <span>{t("reports:attendanceConfirm.correction.requested", { times: correctionText(c) })}</span>
                        {c.status === "rejected" && c.reviewNote && <span className="text-red-600">{c.reviewNote}</span>}
                        {c.status === "pending" && editable && <Button size="sm" variant="ghost" className="h-6 px-2" disabled={busy} onClick={() => act(() => attendanceConfirmApi.cancelCorrection(c.id), t("reports:attendanceConfirm.correction.cancelled"))}>{t("reports:attendanceConfirm.correction.cancel")}</Button>}
                      </div>
                    );
                    if (!editable) return <div className="space-y-1"><span className="text-sm">{d.explanation?.category === "hr" ? t("reports:attendanceConfirm.category.hr") : `${t(`reports:attendanceConfirm.category.${d.explanation?.category ?? "other"}`)}：${d.explanation?.reason ?? ""}`}{d.explanation?.reviewNote ? `（${d.explanation.reviewNote}）` : ""}</span>{correction}</div>;
                    return (
                      <div className="flex min-w-[22rem] flex-wrap items-center gap-2">
                        <Select value={draft.category} onValueChange={(v) => setDrafts({ ...drafts, [d.date]: { ...draft, category: v as ExplanationCategory } })}>
                          <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                          <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{t(`reports:attendanceConfirm.category.${c}`)}</SelectItem>)}</SelectContent>
                        </Select>
                        <Input className="w-56" value={draft.reason} placeholder={t("reports:attendanceConfirm.reasonPlaceholder")} onChange={(e) => setDrafts({ ...drafts, [d.date]: { ...draft, reason: e.target.value } })} />
                        <Button size="sm" variant="outline" disabled={busy || !draft.reason.trim()} onClick={() => act(() => attendanceConfirmApi.saveExplanation({ date: d.date, ...draft }), t("common:common.saveSuccess"))}>{t("common:actions.save")}</Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setFix({ date: d.date, clockIn: d.clockIn ? String(d.clockIn).slice(0, 5) : "", clockOut: d.clockOut ? String(d.clockOut).slice(0, 5) : "", reason: "" })}>{t("reports:attendanceConfirm.correction.button")}</Button>
                        {d.explanation?.status === "returned" && <span className="w-full text-xs text-red-600">{t("reports:attendanceConfirm.returnedNote", { note: d.explanation.reviewNote ?? "" })}</span>}
                        {correction}
                      </div>
                    );
                  }}
                />
              )}
              <div className="flex flex-wrap gap-2 pt-2">
                {!custom && detail.status === "open" && <Button disabled={busy || detail.unexplained > 0} onClick={() => act(() => attendanceConfirmApi.confirm(month), t("reports:attendanceConfirm.confirmed"))}>{t("reports:attendanceConfirm.confirmButton")}</Button>}
                {!custom && detail.status === "confirmed" && <Button variant="outline" disabled={busy} onClick={() => act(() => attendanceConfirmApi.unconfirm(month), t("reports:attendanceConfirm.unconfirmed"))}>{t("reports:attendanceConfirm.unconfirmButton")}</Button>}
                {!custom && detail.status === "open" && detail.unexplained > 0 && <span className="self-center text-xs text-muted-foreground">{t("reports:attendanceConfirm.needExplain")}</span>}
                {!custom && detail.status === "open" && detail.periodTo >= new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }) && <span className="self-center text-xs text-muted-foreground">{t("reports:attendanceConfirm.monthNotEnded", { to: detail.periodTo })}</span>}
              </div>
            </>
          )}
        </CardContent>
      </Card>
      <Dialog open={!!fix} onOpenChange={(o) => !o && setFix(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("reports:attendanceConfirm.correction.title", { date: fix?.date })}</DialogTitle>
            <DialogDescription>{t("reports:attendanceConfirm.correction.hint")}</DialogDescription>
          </DialogHeader>
          {fix && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1"><Label>{t("reports:attendanceConfirm.correction.clockIn")}</Label><Input type="time" value={fix.clockIn} onChange={(e) => setFix({ ...fix, clockIn: e.target.value })} /></div>
                <div className="space-y-1"><Label>{t("reports:attendanceConfirm.correction.clockOut")}</Label><Input type="time" value={fix.clockOut} onChange={(e) => setFix({ ...fix, clockOut: e.target.value })} /></div>
              </div>
              <div className="space-y-1"><Label>{t("reports:attendanceConfirm.correction.reason")}</Label><Input value={fix.reason} placeholder={t("reports:attendanceConfirm.correction.reasonPlaceholder")} onChange={(e) => setFix({ ...fix, reason: e.target.value })} /></div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setFix(null)}>{t("common:actions.cancel")}</Button>
                <Button disabled={busy || !fix.reason.trim() || (!fix.clockIn && !fix.clockOut)} onClick={() => { const body = fix; setFix(null); act(() => attendanceConfirmApi.requestCorrection(body), t("reports:attendanceConfirm.correction.sent")); }}>{t("reports:attendanceConfirm.correction.submit")}</Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default MyAttendance;
