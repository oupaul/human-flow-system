import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiFetch } from "@/lib/apiClient";

interface Rule { id: number; keyword: string; graceMinutes: number; exempt: boolean; priority: number; active: boolean; note: string | null }
interface Form { id: number | null; keyword: string; mode: "grace" | "exempt"; graceMinutes: string; priority: string; active: boolean; note: string }
const emptyForm: Form = { id: null, keyword: "", mode: "grace", graceMinutes: "30", priority: "100", active: true, note: "" };
const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);

// 遲到、早退的寬限例外：考勤地點名稱含有關鍵字就套用該規則；遲到看上班打卡地點，早退看下班打卡地點。
// 預設寬限在上方「計薪設定」的遲到區塊；超過寬限的部分才算
const GraceRulesCard = () => {
  const { t } = useTranslation(["payroll", "common"]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [mustLeave, setMustLeave] = useState({ enabled: false, after: "10:00", mode: "abnormal" as "mark" | "abnormal" });
  const loadMustLeave = useCallback(async () => {
    try { setMustLeave(await apiFetch("/attendance/must-leave-settings")); } catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [t]);
  useEffect(() => { loadMustLeave(); }, [loadMustLeave]);
  const saveMustLeave = async () => {
    try { await apiFetch("/attendance/must-leave-settings", { method: "PUT", body: JSON.stringify(mustLeave) }); toast.success(t("common:common.saveSuccess")); loadMustLeave(); }
    catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
  };
  const [offsite, setOffsite] = useState({ officeKeywords: "", mode: "exempt" as "grace" | "exempt", graceMinutes: "0" });
  const loadOffsite = useCallback(async () => {
    try {
      const s = await apiFetch<{ officeKeywords: string[]; exempt: boolean; graceMinutes: number }>("/attendance/grace-settings");
      setOffsite({ officeKeywords: s.officeKeywords.join("、"), mode: s.exempt ? "exempt" : "grace", graceMinutes: String(s.graceMinutes) });
    } catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [t]);
  useEffect(() => { loadOffsite(); }, [loadOffsite]);
  const saveOffsite = async () => {
    try {
      await apiFetch("/attendance/grace-settings", { method: "PUT", body: JSON.stringify({ officeKeywords: offsite.officeKeywords.split(/[、,，\n]/).map((k) => k.trim()).filter(Boolean), exempt: offsite.mode === "exempt", graceMinutes: Number(offsite.graceMinutes || 0) }) });
      toast.success(t("common:common.saveSuccess"));
      loadOffsite();
    } catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
  };

  const load = useCallback(async () => {
    try { setRules(await apiFetch<Rule[]>("/attendance/grace-rules")); } catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const body = { keyword: form.keyword.trim(), exempt: form.mode === "exempt", graceMinutes: Number(form.graceMinutes || 0), priority: Number(form.priority || 100), active: form.active, note: form.note.trim() || null };
    try {
      if (form.id) await apiFetch(`/attendance/grace-rules/${form.id}`, { method: "PUT", body: JSON.stringify(body) });
      else await apiFetch("/attendance/grace-rules", { method: "POST", body: JSON.stringify(body) });
      toast.success(t("common:common.saveSuccess"));
      setForm(null);
      load();
    } catch (error) {
      toast.error(t("common:common.saveFailed"), { description: errorText(error) });
    }
  };
  const remove = async (rule: Rule) => {
    try { await apiFetch(`/attendance/grace-rules/${rule.id}`, { method: "DELETE" }); toast.success(t("common:common.deleteSuccess")); load(); }
    catch (error) { toast.error(t("common:common.deleteFailed"), { description: errorText(error) }); }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between space-y-0">
        <div>
          <CardTitle>{t("payroll:grace.title")}</CardTitle>
          <CardDescription>{t("payroll:grace.description")}</CardDescription>
        </div>
        <Button size="sm" onClick={() => setForm({ ...emptyForm })}>{t("common:actions.add")}</Button>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-2 rounded-md border bg-muted/30 p-3">
          <p className="text-sm font-medium">{t("payroll:grace.offsiteTitle")}</p>
          <p className="text-xs text-muted-foreground">{t("payroll:grace.offsiteHint")}</p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1"><Label>{t("payroll:grace.officeKeywords")}</Label><Input className="w-64" value={offsite.officeKeywords} placeholder={t("payroll:grace.officePlaceholder")} onChange={(e) => setOffsite({ ...offsite, officeKeywords: e.target.value })} /></div>
            <div className="space-y-1"><Label>{t("payroll:grace.offsiteHandling")}</Label>
              <Select value={offsite.mode} onValueChange={(v) => setOffsite({ ...offsite, mode: v as "grace" | "exempt" })}>
                <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="exempt">{t("payroll:grace.modeExempt")}</SelectItem><SelectItem value="grace">{t("payroll:grace.modeGrace")}</SelectItem></SelectContent>
              </Select></div>
            {offsite.mode === "grace" && <div className="space-y-1"><Label>{t("payroll:grace.minutes")}</Label><Input className="w-24" type="number" min={0} max={600} value={offsite.graceMinutes} onChange={(e) => setOffsite({ ...offsite, graceMinutes: e.target.value })} /></div>}
            <Button onClick={saveOffsite}>{t("common:actions.save")}</Button>
          </div>
        </div>
        <div className="space-y-2 rounded-md border bg-muted/30 p-3">
          <p className="text-sm font-medium">{t("payroll:grace.mustLeaveTitle")}</p>
          <p className="text-xs text-muted-foreground">{t("payroll:grace.mustLeaveHint")}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex items-center gap-2 pb-2 text-sm"><Switch checked={mustLeave.enabled} onCheckedChange={(v) => setMustLeave({ ...mustLeave, enabled: v })} />{t("payroll:grace.mustLeaveEnabled")}</label>
            <div className="space-y-1"><Label>{t("payroll:grace.mustLeaveAfter")}</Label><Input className="w-28" type="time" value={mustLeave.after} disabled={!mustLeave.enabled} onChange={(e) => setMustLeave({ ...mustLeave, after: e.target.value })} /></div>
            <div className="space-y-1"><Label>{t("payroll:grace.mustLeaveMode")}</Label>
              <Select value={mustLeave.mode} disabled={!mustLeave.enabled} onValueChange={(v) => setMustLeave({ ...mustLeave, mode: v as "mark" | "abnormal" })}>
                <SelectTrigger className="w-72"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="abnormal">{t("payroll:grace.mustLeaveAbnormal")}</SelectItem><SelectItem value="mark">{t("payroll:grace.mustLeaveMark")}</SelectItem></SelectContent>
              </Select></div>
            <Button onClick={saveMustLeave}>{t("common:actions.save")}</Button>
          </div>
          {mustLeave.enabled && <p className="text-xs text-muted-foreground">{t(mustLeave.mode === "abnormal" ? "payroll:grace.mustLeaveAbnormalHint" : "payroll:grace.mustLeaveMarkHint", { time: mustLeave.after })}</p>}
        </div>
        {form && (
          <form onSubmit={save} className="flex flex-wrap items-end gap-3 rounded-md border p-3">
            <div className="space-y-1"><Label>{t("payroll:grace.keyword")}</Label><Input required className="w-44" value={form.keyword} placeholder={t("payroll:grace.keywordPlaceholder")} onChange={(e) => setForm({ ...form, keyword: e.target.value })} /></div>
            <div className="space-y-1"><Label>{t("payroll:grace.handling")}</Label>
              <Select value={form.mode} onValueChange={(v) => setForm({ ...form, mode: v as "grace" | "exempt" })}>
                <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="grace">{t("payroll:grace.modeGrace")}</SelectItem><SelectItem value="exempt">{t("payroll:grace.modeExempt")}</SelectItem></SelectContent>
              </Select></div>
            {form.mode === "grace" && <div className="space-y-1"><Label>{t("payroll:grace.minutes")}</Label><Input className="w-24" type="number" min={0} max={600} value={form.graceMinutes} onChange={(e) => setForm({ ...form, graceMinutes: e.target.value })} /></div>}
            <div className="space-y-1"><Label>{t("payroll:grace.priority")}</Label><Input className="w-24" type="number" min={0} max={9999} value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} /></div>
            <label className="flex items-center gap-2 pb-2 text-sm"><Checkbox checked={form.active} onCheckedChange={(v) => setForm({ ...form, active: v === true })} />{t("payroll:grace.active")}</label>
            <Button type="submit">{t("common:actions.save")}</Button>
            <Button type="button" variant="outline" onClick={() => setForm(null)}>{t("common:actions.cancel")}</Button>
          </form>
        )}
        <div className="rounded-md border">
          <Table>
            <TableHeader><TableRow>
              <TableHead>{t("payroll:grace.priority")}</TableHead><TableHead>{t("payroll:grace.keyword")}</TableHead><TableHead>{t("payroll:grace.handling")}</TableHead>
              <TableHead>{t("payroll:grace.active")}</TableHead><TableHead className="text-right">{t("common:table.actions")}</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rules.length === 0 ? <TableRow><TableCell colSpan={5} className="py-4 text-center text-muted-foreground">{t("payroll:grace.none")}</TableCell></TableRow> : rules.map((r) => (
                <TableRow key={r.id} className={r.active ? "" : "opacity-50"}>
                  <TableCell>{r.priority}</TableCell>
                  <TableCell className="font-medium">{r.keyword}</TableCell>
                  <TableCell>{r.exempt ? t("payroll:grace.modeExempt") : t("payroll:grace.graceOf", { minutes: r.graceMinutes })}</TableCell>
                  <TableCell>{r.active ? t("common:common.yes") : t("common:common.no")}</TableCell>
                  <TableCell className="space-x-2 text-right">
                    <Button size="sm" variant="outline" onClick={() => setForm({ id: r.id, keyword: r.keyword, mode: r.exempt ? "exempt" : "grace", graceMinutes: String(r.graceMinutes), priority: String(r.priority), active: r.active, note: r.note ?? "" })}>{t("common:actions.edit")}</Button>
                    <Button size="sm" variant="outline" onClick={() => remove(r)}>{t("common:actions.delete")}</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="text-xs text-muted-foreground">{t("payroll:grace.footer")}</p>
      </CardContent>
    </Card>
  );
};

export default GraceRulesCard;
