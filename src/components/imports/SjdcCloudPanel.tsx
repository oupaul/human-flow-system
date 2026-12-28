import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Cloud } from "lucide-react";
import { Link } from "react-router-dom";
import PeriodQuickButtons from "@/components/attendance/PeriodQuickButtons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { attendanceConfirmApi } from "@/services/attendanceConfirmApi";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { sjdcCloudApi, SjdcKind, SjdcPerson, SjdcPreview, SjdcSheetPreview } from "@/services/sjdcCloudApi";
import { ConfirmContext } from "@/types/attendanceConfirm";

const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);

// 從外勤筋斗雲（API）匯入考勤：選起迄日與人員 → 看額度估算 → 取回並預覽（呼叫雲端一次，扣額度）→ 確認才寫入（不再呼叫雲端）
const SjdcCloudPanel = ({ onDone }: { onDone: () => void }) => {
  const { t } = useTranslation(["reports", "common"]);
  const [ctx, setCtx] = useState<ConfirmContext | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [people, setPeople] = useState<SjdcPerson[]>([]);
  const [months, setMonths] = useState(0);
  const [configured, setConfigured] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<SjdcPreview | SjdcSheetPreview | null>(null);
  const [kind, setKind] = useState<SjdcKind>("punch");
  const [balanceMode, setBalanceMode] = useState<"apply" | "none">("apply");
  const sheet = preview && "kind" in preview ? preview : null;
  const punch = preview && !("kind" in preview) ? preview : null;
  useEffect(() => { attendanceConfirmApi.context().then(setCtx).catch(() => setCtx(null)); }, []);

  const valid = !!from && !!to && from <= to;
  const loadPeople = useCallback(async () => {
    if (!valid) { setPeople([]); return; }
    try { const r = await sjdcCloudApi.people(from, to, kind); setPeople(r.people); setMonths(r.months); setConfigured(r.configured); setPicked(new Set(r.people.map((p) => p.employeeId))); }
    catch (error) { setPeople([]); toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [from, to, kind, valid, t]);
  useEffect(() => { loadPeople(); }, [loadPeople]);

  const quota = useMemo(() => picked.size * months, [picked, months]);
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const run = async () => {
    try { setBusy(true); setPreview(await sjdcCloudApi.preview({ kind, from, to, employeeIds: [...picked], balanceMode })); }
    catch (error) { toast.error(t("reports:sjdcCloud.fetchFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    if (!preview) return;
    try {
      setBusy(true);
      const r = await sjdcCloudApi.confirm(preview.token);
      toast.success(t(kind === "punch" ? "reports:sjdcCloud.done" : "reports:sjdcCloud.doneSheet", { count: r.imported }));
      setPreview(null); onDone();
    } catch (error) { toast.error(t("reports:attendance.toasts.importFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Cloud className="h-5 w-5" />{t("reports:sjdcCloud.title")}</CardTitle>
        <CardDescription>{t("reports:sjdcCloud.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!configured && <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{t("reports:sjdcCloud.notConfigured")} <Link className="font-medium underline" to="/settings?tab=integrations">{t("reports:sjdcCloud.goSettings")}</Link></p>}
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1"><Label>{t("reports:sjdcCloud.kind")}</Label>
            <Select value={kind} onValueChange={(v) => setKind(v as SjdcKind)}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="punch">{t("reports:sjdcCloud.kindPunch")}</SelectItem><SelectItem value="leave">{t("reports:sjdcCloud.kindLeave")}</SelectItem><SelectItem value="overtime">{t("reports:sjdcCloud.kindOvertime")}</SelectItem></SelectContent>
            </Select></div>
          {kind !== "punch" && (
            <div className="space-y-1"><Label>{t("reports:sjdcCloud.balanceMode")}</Label>
              <Select value={balanceMode} onValueChange={(v) => setBalanceMode(v as "apply" | "none")}>
                <SelectTrigger className="w-60"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="apply">{t("reports:sjdcCloud.balanceApply")}</SelectItem><SelectItem value="none">{t("reports:sjdcCloud.balanceNone")}</SelectItem></SelectContent>
              </Select></div>
          )}
          <div className="space-y-1"><Label>{t("reports:attendanceRecords.dateFrom")}</Label><Input type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="space-y-1"><Label>{t("reports:attendanceRecords.dateTo")}</Label><Input type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <PeriodQuickButtons ctx={ctx} rangeOnly onPickRange={(f, t2) => { setFrom(f); setTo(t2); }} />
        </div>
        {valid && people.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-medium">{t("reports:sjdcCloud.people", { picked: picked.size, total: people.length })}</span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(new Set(people.map((p) => p.employeeId)))}>{t("reports:sjdcCloud.selectAll")}</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(new Set())}>{t("reports:sjdcCloud.clear")}</Button>
            </div>
            <div className="grid max-h-48 grid-cols-2 gap-x-4 gap-y-1 overflow-y-auto rounded-md border p-2 text-sm md:grid-cols-4">
              {people.map((p) => <label key={p.employeeId} className="flex items-center gap-2"><Checkbox checked={picked.has(p.employeeId)} onCheckedChange={() => toggle(p.employeeId)} />{p.name}<span className="text-xs text-muted-foreground">{p.employeeId}</span></label>)}
            </div>
            <p className="text-sm text-amber-800">{kind === "punch" ? t("reports:sjdcCloud.quota", { people: picked.size, months, total: quota }) : t("reports:sjdcCloud.quotaSheet")}</p>
          </div>
        )}
        {valid && people.length === 0 && configured && <p className="text-sm text-muted-foreground">{t("reports:sjdcCloud.noPeople")}</p>}
        <Button disabled={busy || !valid || picked.size === 0 || !configured} onClick={run}><Cloud className="mr-2 h-4 w-4" />{busy ? t("reports:sjdcCloud.fetching") : t("reports:sjdcCloud.fetch")}</Button>

        <Dialog open={!!preview} onOpenChange={(o) => !o && !busy && setPreview(null)}>
          <DialogContent className="max-w-xl">
            <DialogHeader>
              <DialogTitle>{t("reports:sjdcCloud.previewTitle")}</DialogTitle>
              <DialogDescription>{t("reports:sjdcCloud.previewHint", { minutes: preview?.expiresInMinutes ?? 15 })}</DialogDescription>
            </DialogHeader>
            {punch && (
              <div className="space-y-2 text-sm">
                <p>{t("reports:sjdcCloud.summary", { from: punch.from, to: punch.to, people: punch.people, days: punch.days, count: punch.willImport })}</p>
                <p>{t("reports:sjdcCloud.noPunch", { noPunch: punch.noPunchDays, oneSide: punch.missingOneSide })}</p>
                {(punch.skippedEdited + punch.skippedLocked + punch.skippedHasPunch > 0) && <p className="text-muted-foreground">{t("reports:sjdcCloud.skipped", { edited: punch.skippedEdited, locked: punch.skippedLocked, hasPunch: punch.skippedHasPunch })}</p>}
                {punch.unmatchedAccounts.length > 0 && <p className="text-amber-800">{t("reports:sjdcCloud.unmatched", { accounts: punch.unmatchedAccounts.join("、") })}</p>}
                <p className="text-xs text-muted-foreground">{t("reports:sjdcCloud.quotaUsed", { total: punch.quotaUsed })}</p>
              </div>
            )}
            {sheet && (
              <div className="space-y-2 text-sm">
                <p>{t("reports:sjdcCloud.sheetSummary", { from: sheet.from, to: sheet.to, people: sheet.people, rows: sheet.fetchedRows, count: sheet.willImport, existing: sheet.existing })}</p>
                {Object.keys(sheet.skippedStatus).length > 0 && <p className="text-muted-foreground">{t("reports:sjdcCloud.sheetStatus", { list: Object.entries(sheet.skippedStatus).map(([k, v]) => `${k} ${v}`).join("、") })}</p>}
                {sheet.unmatchedTypes.length > 0 && <p className="text-amber-800">{t("reports:sjdcCloud.unmatchedTypes", { types: sheet.unmatchedTypes.join("、") })}</p>}
                {sheet.failed.length > 0 && <p className="text-red-700">{t("reports:sjdcCloud.failedRows", { count: sheet.failed.length, first: sheet.failed[0].reason })}</p>}
                {sheet.items.length > 0 && (
                  <ul className="max-h-40 overflow-y-auto rounded-md border p-2 text-xs">
                    {sheet.items.map((it, i) => <li key={i}>{[it.name ?? it.account, it.leaveType, it.startDate ? `${it.startDate}${it.endDate && it.endDate !== it.startDate ? `～${it.endDate}` : ""}` : null, it.amount].filter((x) => x !== undefined && x !== null && x !== "").join(" · ")}</li>)}
                  </ul>
                )}
                <p className="text-xs text-muted-foreground">{t(sheet.balanceMode === "apply" ? "reports:sjdcCloud.balanceApplyNote" : "reports:sjdcCloud.balanceNoneNote")}</p>
                <p className="text-xs text-muted-foreground">{t("reports:sjdcCloud.quotaUsedRows", { total: sheet.quotaUsed })}</p>
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setPreview(null)}>{t("common:actions.cancel")}</Button>
              <Button disabled={busy || !preview?.willImport} onClick={confirm}>{t(kind === "punch" ? "reports:sjdcCloud.confirm" : "reports:sjdcCloud.confirmSheet", { count: preview?.willImport ?? 0 })}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
};

export default SjdcCloudPanel;
