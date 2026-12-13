import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiFetch } from "@/lib/apiClient";

interface FlexEmployee { employeeId: string; name: string; department: string | null; flexTime: boolean }
interface FlexData { earliest: string; latest: string; requiredMinutes: number; breakMinutes: number; employees: FlexEmployee[] }
const ALL = "__all__";
const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);

// 彈性工時（指定人員）：規則（最早、最晚上班、每天應上班時數、午休）與適用的人員。判定見 server/flexWork.js
const FlexWorkCard = () => {
  const { t } = useTranslation(["punch", "common"]);
  const [data, setData] = useState<FlexData | null>(null);
  const [rule, setRule] = useState({ earliest: "08:00", latest: "10:00", hours: "8", breakMinutes: "90" });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [dept, setDept] = useState(ALL);
  const [busy, setBusy] = useState(false);

  const apply = (d: FlexData) => {
    setData(d);
    setRule({ earliest: d.earliest, latest: d.latest, hours: String(d.requiredMinutes / 60), breakMinutes: String(d.breakMinutes) });
    setPicked(new Set(d.employees.filter((e) => e.flexTime).map((e) => e.employeeId)));
  };
  const load = useCallback(async () => {
    try { apply(await apiFetch<FlexData>("/attendance/flex-settings")); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const departments = useMemo(() => [...new Set((data?.employees ?? []).map((e) => e.department).filter(Boolean) as string[])].sort(), [data]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.employees ?? []).filter((e) => (dept === ALL || e.department === dept) && (!q || `${e.name}${e.employeeId}`.toLowerCase().includes(q)));
  }, [data, query, dept]);

  const saveRule = async () => {
    try {
      setBusy(true);
      await apiFetch("/attendance/flex-settings", { method: "PUT", body: JSON.stringify({ earliest: rule.earliest, latest: rule.latest, requiredMinutes: Math.round(Number(rule.hours) * 60), breakMinutes: Number(rule.breakMinutes) }) });
      toast.success(t("punch:flex.ruleSaved"));
      await load();
    } catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const saveEmployees = async () => {
    if (!data) return;
    const before = new Set(data.employees.filter((e) => e.flexTime).map((e) => e.employeeId));
    const on = [...picked].filter((id) => !before.has(id));
    const off = [...before].filter((id) => !picked.has(id));
    try {
      setBusy(true);
      if (on.length > 0) await apiFetch("/attendance/flex-employees", { method: "PUT", body: JSON.stringify({ employeeIds: on, enabled: true }) });
      if (off.length > 0) await apiFetch("/attendance/flex-employees", { method: "PUT", body: JSON.stringify({ employeeIds: off, enabled: false }) });
      toast.success(t("punch:flex.employeesSaved", { on: on.length, off: off.length }));
      await load();
    } catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const toggle = (id: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const allShownPicked = shown.length > 0 && shown.every((e) => picked.has(e.employeeId));
  const dirty = !!data && (picked.size !== data.employees.filter((e) => e.flexTime).length || data.employees.some((e) => e.flexTime !== picked.has(e.employeeId)));
  const spanHours = (Number(rule.hours) * 60 + Number(rule.breakMinutes)) / 60;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("punch:flex.title")}</CardTitle>
        <CardDescription>{t("punch:flex.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-3">
          <div className="grid gap-4 sm:grid-cols-4">
            <div className="space-y-1"><Label>{t("punch:flex.earliest")}</Label><Input type="time" value={rule.earliest} onChange={(e) => setRule({ ...rule, earliest: e.target.value })} /></div>
            <div className="space-y-1"><Label>{t("punch:flex.latest")}</Label><Input type="time" value={rule.latest} onChange={(e) => setRule({ ...rule, latest: e.target.value })} /></div>
            <div className="space-y-1"><Label>{t("punch:flex.hours")}</Label><Input type="number" min={1} max={12} step={0.5} value={rule.hours} onChange={(e) => setRule({ ...rule, hours: e.target.value })} /></div>
            <div className="space-y-1"><Label>{t("punch:flex.breakMinutes")}</Label><Input type="number" min={0} max={240} step={5} value={rule.breakMinutes} onChange={(e) => setRule({ ...rule, breakMinutes: e.target.value })} /></div>
          </div>
          <p className="rounded-md bg-muted/40 p-3 text-xs text-muted-foreground">{t("punch:flex.example", { earliest: rule.earliest, latest: rule.latest, span: Number.isFinite(spanHours) ? spanHours : 0, hours: rule.hours, breakMinutes: rule.breakMinutes })}</p>
          <p className="text-xs text-muted-foreground">{t("punch:flex.rulesNote")}</p>
          <Button disabled={busy} onClick={saveRule}>{t("punch:flex.saveRule")}</Button>
        </div>

        <div className="space-y-3">
          <div>
            <h4 className="text-sm font-semibold">{t("punch:flex.employeesTitle", { count: picked.size })}</h4>
            <p className="text-xs text-muted-foreground">{t("punch:flex.employeesHint")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Input className="h-8 w-56" placeholder={t("punch:flex.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
            <Select value={dept} onValueChange={setDept}>
              <SelectTrigger className="h-8 w-44"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>{t("punch:flex.allDepartments")}</SelectItem>{departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
            </Select>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={allShownPicked} onCheckedChange={(on) => setPicked((s) => { const n = new Set(s); for (const e of shown) { if (on) n.add(e.employeeId); else n.delete(e.employeeId); } return n; })} />
              {t("punch:flex.selectShown", { count: shown.length })}
            </label>
          </div>
          <div className="max-h-72 overflow-auto rounded-md border">
            <ul className="divide-y text-sm">
              {shown.length === 0 && <li className="p-4 text-center text-muted-foreground">{t("punch:flex.noEmployees")}</li>}
              {shown.map((e) => (
                <li key={e.employeeId}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-muted/40">
                    <Checkbox checked={picked.has(e.employeeId)} onCheckedChange={(on) => toggle(e.employeeId, !!on)} />
                    <span className="font-medium">{e.name}</span><span className="text-xs text-muted-foreground">{e.employeeId}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{e.department}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
          <Button disabled={busy || !dirty} onClick={saveEmployees}>{t("punch:flex.saveEmployees")}</Button>
        </div>
      </CardContent>
    </Card>
  );
};

export default FlexWorkCard;
