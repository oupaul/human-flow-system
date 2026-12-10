import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import AttendanceDayTable from "@/components/AttendanceDayTable";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { attendanceConfirmApi } from "@/services/attendanceConfirmApi";
import { ConfirmDay, ConfirmMonthDetail, ExplanationCategory } from "@/types/attendanceConfirm";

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
  const [month, setMonth] = useState(previousMonth());
  const [detail, setDetail] = useState<ConfirmMonthDetail | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { category: ExplanationCategory; reason: string }>>({});
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const back = user?.role === "employee" ? "/my" : "/my-portal";

  const load = useCallback(async () => {
    try { setDetail(await attendanceConfirmApi.mine(month)); setDrafts({}); }
    catch (error) { setDetail(null); toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [month, t]);
  useEffect(() => { load(); }, [load]);

  const editable = detail?.status === "open";
  const days = useMemo(() => (detail?.days ?? []).filter((d) => showAll || d.kinds.length > 0), [detail, showAll]);
  const draftOf = (d: ConfirmDay) => drafts[d.date] ?? { category: d.explanation?.category ?? "forgot", reason: d.explanation?.reason ?? "" };

  const act = async (action: () => Promise<unknown>, success: string) => {
    try { setBusy(true); await action(); toast.success(success); await load(); }
    catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };

  const statusBadge = detail && (
    detail.status === "verified" ? <Badge>{t("reports:attendanceConfirm.statusVerified")}</Badge>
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
            <div className="space-y-1"><Label>{t("reports:attendanceRecords.month")}</Label><Input type="month" className="w-44" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
            {statusBadge}
            {detail && <span className="text-sm text-muted-foreground">{t("reports:attendanceConfirm.deadline", { date: detail.deadline })}</span>}
            <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />{t("reports:attendanceConfirm.showAll")}</label>
          </div>
          {detail && detail.days.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t("reports:attendanceConfirm.noRecords")}</p>}
          {detail && detail.days.length > 0 && (
            <>
              <p className="text-sm">{t("reports:attendanceConfirm.summary", { abnormal: detail.abnormalDays, todo: detail.unexplained })}</p>
              {days.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">{t("reports:attendanceConfirm.noAbnormal")}</p>}
              {days.length > 0 && (
                <AttendanceDayTable
                  days={days}
                  actionHeader={t("reports:attendanceConfirm.explanation")}
                  renderAction={(d) => {
                    if (d.kinds.length === 0) return null;
                    const draft = draftOf(d);
                    if (!editable) return <span className="text-sm">{t(`reports:attendanceConfirm.category.${d.explanation?.category ?? "other"}`)}：{d.explanation?.reason}{d.explanation?.reviewNote ? `（${d.explanation.reviewNote}）` : ""}</span>;
                    return (
                      <div className="flex min-w-[22rem] flex-wrap items-center gap-2">
                        <Select value={draft.category} onValueChange={(v) => setDrafts({ ...drafts, [d.date]: { ...draft, category: v as ExplanationCategory } })}>
                          <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                          <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{t(`reports:attendanceConfirm.category.${c}`)}</SelectItem>)}</SelectContent>
                        </Select>
                        <Input className="w-56" value={draft.reason} placeholder={t("reports:attendanceConfirm.reasonPlaceholder")} onChange={(e) => setDrafts({ ...drafts, [d.date]: { ...draft, reason: e.target.value } })} />
                        <Button size="sm" variant="outline" disabled={busy || !draft.reason.trim()} onClick={() => act(() => attendanceConfirmApi.saveExplanation({ date: d.date, ...draft }), t("common:common.saveSuccess"))}>{t("common:actions.save")}</Button>
                        {d.explanation?.status === "returned" && <span className="w-full text-xs text-red-600">{t("reports:attendanceConfirm.returnedNote", { note: d.explanation.reviewNote ?? "" })}</span>}
                      </div>
                    );
                  }}
                />
              )}
              <div className="flex flex-wrap gap-2 pt-2">
                {detail.status === "open" && <Button disabled={busy || detail.unexplained > 0} onClick={() => act(() => attendanceConfirmApi.confirm(month), t("reports:attendanceConfirm.confirmed"))}>{t("reports:attendanceConfirm.confirmButton")}</Button>}
                {detail.status === "confirmed" && <Button variant="outline" disabled={busy} onClick={() => act(() => attendanceConfirmApi.unconfirm(month), t("reports:attendanceConfirm.unconfirmed"))}>{t("reports:attendanceConfirm.unconfirmButton")}</Button>}
                {detail.status === "open" && detail.unexplained > 0 && <span className="self-center text-xs text-muted-foreground">{t("reports:attendanceConfirm.needExplain")}</span>}
                {detail.status === "open" && month >= new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }).slice(0, 7) && <span className="self-center text-xs text-muted-foreground">{t("reports:attendanceConfirm.monthNotEnded")}</span>}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default MyAttendance;
