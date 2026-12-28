import RevokedNotice from "@/components/RevokedNotice";
import { usePermissions } from "@/hooks/usePermissions";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import RunCard from "@/components/checklists/RunCard";
import TemplatesTab from "@/components/checklists/TemplatesTab";
import { checklistApi } from "@/services/checklistApi";
import { departmentApi } from "@/services/departmentApi";
import { employeeApi } from "@/services/employeeApi";
import { ChecklistKind, ChecklistRun, KINDS } from "@/types/checklist";
import { Employee } from "@/types/employee";

const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);

// 到離職清單（人資與管理員）：新增員工與辦理離職時依範本自動產生的待辦，與範本維護
const ChecklistsPage = () => {
  const { t } = useTranslation(["checklists", "common"]);
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "templates" ? "templates" : "runs";
  const [runs, setRuns] = useState<ChecklistRun[]>([]);
  const [kind, setKind] = useState("all");
  const [state, setState] = useState(params.get("state") ?? "open");
  const [query, setQuery] = useState("");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState({ employeeId: "", kind: "onboarding" as ChecklistKind, anchorDate: "" });

  const load = useCallback(async () => {
    try { setRuns(await checklistApi.runs({ kind, state })); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [kind, state, t]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    employeeApi.getEmployees().then(setEmployees).catch(() => setEmployees([]));
    departmentApi.getDepartments().then((d) => setDepartments(d.map((x) => x.name))).catch(() => setDepartments([]));
  }, []);

  const people = useMemo(() => employees.filter((e) => e.active).map((e) => ({ value: e.employeeId, label: `${e.name}（${e.employeeId}）` })), [employees]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return runs.filter((r) => !q || `${r.employeeName}${r.employeeId}`.toLowerCase().includes(q));
  }, [runs, query]);

  const create = async () => {
    try {
      const r = await checklistApi.generate(createForm.employeeId, createForm.kind, createForm.anchorDate);
      toast.success(t("checklists:create.done", { count: r.created }));
      setCreating(false); await load();
    } catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
  };

  return (
    <div className="space-y-6">
      <div className="max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight">{t("checklists:title")}</h1>
        <p className="text-sm text-muted-foreground">{t("checklists:description")}</p>
      </div>
      <Tabs value={tab} onValueChange={(v) => { params.set("tab", v); setParams(params, { replace: true }); }}>
        <TabsList>
          <TabsTrigger value="runs">{t("checklists:tabs.runs")}</TabsTrigger>
          <TabsTrigger value="templates">{t("checklists:tabs.templates")}</TabsTrigger>
        </TabsList>

        <TabsContent value="runs" className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Input className="h-9 w-64" placeholder={t("checklists:runs.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
            <Select value={kind} onValueChange={setKind}>
              <SelectTrigger className="h-9 w-32"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">{t("checklists:kind.all")}</SelectItem>{KINDS.map((k) => <SelectItem key={k} value={k}>{t(`checklists:kind.${k}`)}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={state} onValueChange={setState}>
              <SelectTrigger className="h-9 w-32"><SelectValue /></SelectTrigger>
              <SelectContent>{["open", "done", "all"].map((k) => <SelectItem key={k} value={k}>{t(`checklists:state.${k}`)}</SelectItem>)}</SelectContent>
            </Select>
            <Button className="ml-auto" onClick={() => { setCreateForm({ employeeId: "", kind: "onboarding", anchorDate: "" }); setCreating(true); }}><Plus className="mr-1 h-4 w-4" />{t("checklists:runs.create")}</Button>
          </div>
          {shown.length === 0 && (
            <div className="rounded-md border p-8 text-center text-sm text-muted-foreground">
              <p>{t("checklists:runs.empty")}</p>
              <p className="mt-1">{t("checklists:runs.templateMissing")}</p>
            </div>
          )}
          {shown.map((run, i) => <RunCard key={run.batchId} run={run} people={people} defaultOpen={run.overdue > 0 || (run.kind === "offboarding" && !run.complete) || i === 0} onChanged={load} />)}
        </TabsContent>

        <TabsContent value="templates"><TemplatesTab departments={departments} people={people} /></TabsContent>
      </Tabs>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("checklists:create.title")}</DialogTitle><DialogDescription>{t("checklists:create.hint")}</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>{t("checklists:create.employee")}</Label>
              <Select value={createForm.employeeId} onValueChange={(v) => setCreateForm({ ...createForm, employeeId: v })}>
                <SelectTrigger><SelectValue placeholder={t("checklists:create.employeePlaceholder")} /></SelectTrigger>
                <SelectContent>{employees.map((e) => <SelectItem key={e.employeeId} value={e.employeeId}>{e.name}（{e.employeeId}）{!e.active ? ` · ${t("checklists:runs.inactive")}` : ""}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>{t("checklists:create.kind")}</Label>
                <Select value={createForm.kind} onValueChange={(v) => setCreateForm({ ...createForm, kind: v as ChecklistKind })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{KINDS.map((k) => <SelectItem key={k} value={k}>{t(`checklists:kind.${k}`)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1"><Label>{t("checklists:create.anchor")}</Label><Input type="date" value={createForm.anchorDate} onChange={(e) => setCreateForm({ ...createForm, anchorDate: e.target.value })} /></div>
            </div>
            <p className="text-xs text-muted-foreground">{t("checklists:create.anchorHint")}</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setCreating(false)}>{t("common:actions.cancel")}</Button>
              <Button disabled={!createForm.employeeId} onClick={create}>{t("checklists:create.confirm")}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

// 管理員收回「到離職清單」時只顯示說明
const Checklists = () => (usePermissions().can("people.checklists") ? <ChecklistsPage /> : <RevokedNotice />);

export default Checklists;
