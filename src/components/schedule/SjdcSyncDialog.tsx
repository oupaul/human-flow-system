import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { scheduleSyncApi, ScheduleCompare, ScheduleSyncPlan, ScheduleSyncResult } from "@/services/scheduleSyncApi";

// 班表同步到筋斗雲（人資、管理員）：先預覽（不呼叫筋斗雲、不扣額度）→ 確認才推送
const SjdcSyncDialog = ({ open, onOpenChange, month, department }: { open: boolean; onOpenChange: (open: boolean) => void; month: string; department?: string }) => {
  const { t } = useTranslation(["schedule", "common"]);
  const [plan, setPlan] = useState<ScheduleSyncPlan | null>(null);
  const [result, setResult] = useState<ScheduleSyncResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [compare, setCompare] = useState<ScheduleCompare | null>(null);
  const [seed, setSeed] = useState(true);

  const load = useCallback(async () => {
    try { setBusy(true); setResult(null); setCompare(null); const p = await scheduleSyncApi.preview(month, department); setPlan(p); setPicked(new Set(p.eligible.slice(0, 3).map((e) => e.employeeId))); }
    catch (error) { setPlan(null); toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined }); }
    finally { setBusy(false); }
  }, [month, department, t]);
  useEffect(() => { if (open) load(); }, [open, load]);

  const runCompare = async () => {
    try { setBusy(true); const c = await scheduleSyncApi.compare(month, [...picked], seed); setCompare(c); if (seed) setPlan(await scheduleSyncApi.preview(month, department)); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined }); }
    finally { setBusy(false); }
  };
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const push = async (force = false) => {
    try {
      setBusy(true);
      const r = await scheduleSyncApi.push(month, department, force);
      setResult(r);
      if (r.failed.length === 0) toast.success(t("schedule:sjdc.done", { count: r.pushed })); else toast.warning(t("schedule:sjdc.partial", { ok: r.pushed, failed: r.failed.length }));
      setPlan(await scheduleSyncApi.preview(month, department));
    } catch (error) {
      toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined });
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("schedule:sjdc.title", { month })}</DialogTitle>
          <DialogDescription>{t("schedule:sjdc.hint")}</DialogDescription>
        </DialogHeader>
        {plan && (
          <div className="space-y-2 text-sm">
            <p className="font-medium">{plan.personsToPush === 0 ? t("schedule:sjdc.nothing") : t("schedule:sjdc.summary", { people: plan.personsToPush, cells: plan.changedCells })}</p>
            <p className="text-muted-foreground">{t("schedule:sjdc.range", { from: plan.from, to: plan.to })}</p>
            <p className={plan.quota.overCap ? "font-medium text-red-700" : "text-amber-800"}>{t("schedule:sjdc.quota", { estimate: plan.quota.estimate, used: plan.quota.usedThisMonth, cap: plan.quota.cap })}{plan.quota.overCap && ` ${t("schedule:sjdc.overCap")}`}</p>
            <p className="text-xs text-muted-foreground">{t("schedule:sjdc.blankRule", { derived: plan.summary.derivedWorkDays })}</p>
            {plan.summary.blankRestDays > 0 && <p className="text-amber-800">{t("schedule:sjdc.blankRest", { count: plan.summary.blankRestDays })}</p>}
            {plan.summary.unknownDays > 0 && <p className="text-amber-800">{t("schedule:sjdc.unknownDays", { count: plan.summary.unknownDays })}</p>}
            {plan.summary.draftDays > 0 && <p className="text-muted-foreground">{t("schedule:sjdc.draftDays", { count: plan.summary.draftDays })}</p>}
            {plan.summary.withoutCells > 0 && <p className="text-muted-foreground">{t("schedule:sjdc.withoutCells", { count: plan.summary.withoutCells })}</p>}
            {plan.groups.available && plan.eligible.length > 0 && <p className="text-xs text-muted-foreground">{t("schedule:sjdc.groupsSeen", { list: Object.entries(plan.eligible.reduce<Record<string, number>>((m, e) => { const g = e.group || t("schedule:sjdc.noGroup"); m[g] = (m[g] ?? 0) + 1; return m; }, {})).map(([g, n]) => `${g}×${n}`).join("、") })}</p>}
            {plan.groups.filter && plan.groups.available && <p className="text-amber-800">{t("schedule:sjdc.groupFilter", { group: plan.groups.filter, count: plan.groups.excluded.length })}{plan.groups.excluded.length > 0 && `：${plan.groups.excluded.map((e) => `${e.name}（${e.group || t("schedule:sjdc.noGroup")}）`).join("、")}`}</p>}
            {plan.groups.filter && !plan.groups.available && <p className="font-medium text-red-700">{t("schedule:sjdc.groupUnavailable", { group: plan.groups.filter })}{plan.groups.error ? `（${plan.groups.error}）` : ""}</p>}
            {!plan.groups.available && !plan.groups.filter && plan.groups.error && <p className="text-xs text-muted-foreground">{t("schedule:sjdc.groupUnknown", { error: plan.groups.error })}</p>}
            {plan.notEligible > 0 && <p className="text-muted-foreground">{t("schedule:sjdc.notEligible", { count: plan.notEligible })}</p>}
            {plan.orphans > 0 && <p className="text-amber-800">{t("schedule:sjdc.orphans", { count: plan.orphans })}</p>}
            {plan.unmapped.length > 0 && <p className="text-red-700">{t("schedule:sjdc.unmapped", { list: plan.unmapped.map((u) => u.key).join("、") })}</p>}
            {plan.people.length > 0 && <ul className="max-h-40 overflow-y-auto rounded-md border p-2 text-xs">{plan.people.map((p) => <li key={p.employeeId}>{p.name}（{p.account}）：{t("schedule:sjdc.person", { changed: p.changed })}</li>)}</ul>}
            <p className="text-xs text-muted-foreground">{t("schedule:sjdc.limits")}</p>
          </div>
        )}
        {plan && plan.eligible.length > 0 && (
          <div className="space-y-2 rounded-md border p-3 text-sm">
            <p className="font-medium">{t("schedule:sjdc.compareTitle")}</p>
            <p className="text-xs text-muted-foreground">{t("schedule:sjdc.compareHint")}</p>
            <div className="grid max-h-28 grid-cols-2 gap-1 overflow-y-auto text-xs">
              {plan.eligible.map((e) => <label key={e.employeeId} className="flex items-center gap-2"><Checkbox checked={picked.has(e.employeeId)} onCheckedChange={() => toggle(e.employeeId)} />{e.name}（{e.account}{e.group ? `・${e.group}` : ""}）</label>)}
            </div>
            <label className="flex items-center gap-2 text-xs"><Checkbox checked={seed} onCheckedChange={(v) => setSeed(v === true)} />{t("schedule:sjdc.seed")}</label>
            <Button size="sm" variant="outline" disabled={busy || picked.size === 0 || picked.size > 10} onClick={runCompare}>{t("schedule:sjdc.compareRun", { count: picked.size })}</Button>
            {compare && (
              <div className="space-y-1 text-xs">
                <p>{t("schedule:sjdc.cloudClasses", { list: compare.cloudClasses.map((c) => `${c.name || "—"}${c.hours ? `（${c.hours}）` : ""}×${c.count}`).join("、") || "—" })}</p>
                <p>{t("schedule:sjdc.cloudLocations", { list: compare.cloudLocations.map((c) => `${c.name || "—"}×${c.count}`).join("、") || "—" })}</p>
                {compare.seeded > 0 && <p className="text-green-700">{t("schedule:sjdc.seeded", { count: compare.seeded })}</p>}
                <p>{t("schedule:sjdc.cloudHolidays", { list: compare.cloudHolidays.map((c) => `${c.name || "—"}×${c.count}`).join("、") || "—" })}</p>
                {compare.people.map((p) => (
                  <div key={p.employeeId} className="rounded border p-2">
                    <p className="font-medium">{p.name}：{t("schedule:sjdc.compareResult", { days: p.days, same: p.same, differ: p.differ, cloudOnly: p.cloudOnly })}</p>
                    {p.diffs.length > 0 && <ul className="max-h-24 overflow-y-auto text-muted-foreground">{p.diffs.slice(0, 15).map((d) => <li key={d.date}>{d.date.slice(5)}：{t("schedule:sjdc.diffLine", { expected: d.expected.replace("class:", "").replace("holiday:", ""), cloud: d.cloud ? d.cloud.replace("class:", "").replace("holiday:", "") : t("schedule:sjdc.cloudNone") })}</li>)}</ul>}
                  </div>
                ))}
                <p className="text-muted-foreground">{t("schedule:sjdc.compareNote")}</p>
              </div>
            )}
          </div>
        )}
        {result && result.failed.length > 0 && (
          <div className="space-y-1 rounded-md border border-red-300 bg-red-50 p-2 text-xs text-red-800">
            <p className="font-medium">{t("schedule:sjdc.failedTitle", { count: result.failed.length })}</p>
            <ul className="max-h-32 overflow-y-auto">{result.failed.map((f) => <li key={f.employeeId}>{f.name}：{f.message}</li>)}</ul>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common:actions.close")}</Button>
          <Button variant="outline" disabled={busy} onClick={load}>{t("schedule:sjdc.refresh")}</Button>
          <Button disabled={busy || !plan || plan.personsToPush === 0 || (!!plan.groups.filter && !plan.groups.available)} onClick={() => push(plan?.quota.overCap)}>{plan?.quota.overCap ? t("schedule:sjdc.pushAnyway") : t("schedule:sjdc.push")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default SjdcSyncDialog;
