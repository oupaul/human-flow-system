import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ArrowRight, Pencil, Plus, Trash2, X } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { approvalFlowApi, FlowInput } from "@/services/approvalFlowApi";
import { departmentApi } from "@/services/departmentApi";
import { leaveApi } from "@/services/leaveApi";
import { ApprovalFlow, FlowPerson, FlowPreview, FlowStep, RequestKind, StepType } from "@/types/approvalFlow";

const ANY = "any";
const KINDS: RequestKind[] = ["leave", "overtime", "correction", "outing"];
const STEP_TYPES: StepType[] = ["manager", "hr", "person", "final"];
const ROLES = ["admin", "hr", "manager", "employee"];
// 新增時先帶入最常見的例子：請假 3 天以上，直屬主管 → HR
const emptyFlow = (name: string): FlowInput => ({
  name, requestType: "leave", leaveTypeId: null, minAmount: 3, maxAmount: null, department: null, applicantRole: null,
  priority: 100, active: true, steps: [{ type: "manager" }, { type: "hr" }],
});

interface Option { value: string; label: string }

const Picker = ({ value, options, onChange, className }: { value: string; options: Option[]; onChange: (v: string) => void; className?: string }) => (
  <Select value={value} onValueChange={onChange}>
    <SelectTrigger className={className}><SelectValue /></SelectTrigger>
    <SelectContent>{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
  </Select>
);

// 簽核流程：依申請類型與條件指定關卡；清單由上往下比對，第一條符合的生效
const ApprovalFlowCard = () => {
  const { t } = useTranslation(["flows", "common"]);
  const [flows, setFlows] = useState<ApprovalFlow[]>([]);
  const [people, setPeople] = useState<FlowPerson[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<{ id: number; name: string }[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ id?: number; flow: FlowInput } | null>(null);
  const [removing, setRemoving] = useState<ApprovalFlow | null>(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState({ employeeId: "", requestType: "leave" as RequestKind, leaveTypeId: ANY, amount: "3" });
  const [preview, setPreview] = useState<FlowPreview | null>(null);

  const fail = useCallback((error: unknown) => toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined }), [t]);

  const load = useCallback(async () => {
    try {
      const data = await approvalFlowApi.list();
      setFlows(data.flows);
      setPeople(data.people);
    } catch (error) { fail(error); }
  }, [fail]);

  useEffect(() => {
    load();
    leaveApi.getLeaveTypes().then((types) => setLeaveTypes(types.map((x) => ({ id: Number(x.id), name: x.name })))).catch(fail);
    departmentApi.getDepartments().then((list) => setDepartments(list.map((d) => d.name))).catch(fail);
  }, [load, fail]);

  const nameOf = (id: string) => people.find((p) => p.employeeId === id)?.name ?? id;
  const stepLabel = (s: FlowStep) => (s.type === "person"
    ? `${(s.employeeIds ?? []).map(nameOf).join("、")}${s.mode === "all" ? `（${t("flows:mode.all")}）` : ""}`
    : t(`flows:stepType.${s.type}`));

  const conditions = (f: ApprovalFlow) => {
    const unit = f.requestType === "overtime" ? t("flows:unit.hours") : t("flows:unit.days");
    return [
      t(`flows:kind.${f.requestType}`),
      f.leaveTypeId ? leaveTypes.find((x) => x.id === f.leaveTypeId)?.name : null,
      f.minAmount !== null ? `≥ ${f.minAmount} ${unit}` : null,
      f.maxAmount !== null ? `< ${f.maxAmount} ${unit}` : null,
      f.department,
      f.applicantRole ? t(`common:role.${f.applicantRole}`) : null,
    ].filter(Boolean).join(" · ");
  };

  const set = (patch: Partial<FlowInput>) => setEditing((e) => (e ? { ...e, flow: { ...e.flow, ...patch } } : e));
  const setStep = (index: number, patch: Partial<FlowStep>) => editing && set({ steps: editing.flow.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)) });

  const save = async () => {
    if (!editing) return;
    try {
      setBusy(true);
      const result = await approvalFlowApi.save(editing.flow, editing.id);
      toast.success(result.message);
      setEditing(null);
      setPreview(null);
      await load();
    } catch (error) { fail(error); } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!removing) return;
    try {
      const result = await approvalFlowApi.remove(removing.id);
      toast.success(result.message);
      setPreview(null);
      await load();
    } catch (error) { fail(error); } finally { setRemoving(null); }
  };

  const runTest = async () => {
    try {
      setPreview(await approvalFlowApi.preview({ ...test, leaveTypeId: test.leaveTypeId === ANY ? null : Number(test.leaveTypeId) }));
    } catch (error) { fail(error); }
  };

  const numberOrNull = (v: string) => (v === "" ? null : Number(v));
  const flow = editing?.flow;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>{t("flows:card.title")}</CardTitle>
          <CardDescription>{t("flows:card.description")}</CardDescription>
        </div>
        <Button onClick={() => setEditing({ flow: emptyFlow(t("flows:card.exampleName")) })}><Plus className="mr-2 h-4 w-4" />{t("flows:card.add")}</Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {flows.length === 0 && <p className="text-sm text-muted-foreground">{t("flows:card.empty")}</p>}
        {flows.map((f) => (
          <div key={f.id} className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-3">
            <div className="space-y-1 text-sm">
              <div className="flex items-center gap-2">
                <span className="font-medium">{f.name}</span>
                <span className="text-xs text-muted-foreground">{t("flows:card.order", { order: f.priority })}</span>
                {!f.active && <Badge variant="secondary">{t("flows:card.disabled")}</Badge>}
              </div>
              <div className="text-muted-foreground">{conditions(f)}</div>
              <div className="flex flex-wrap items-center gap-1">
                {f.steps.map((s, i) => (
                  <span key={i} className="flex items-center gap-1">
                    {i > 0 && <ArrowRight className="h-3 w-3 text-muted-foreground" />}
                    <Badge variant="outline">{stepLabel(s)}</Badge>
                  </span>
                ))}
              </div>
            </div>
            <div className="flex gap-1">
              <Button variant="ghost" size="icon" aria-label={t("common:actions.edit")} onClick={() => setEditing({ id: f.id, flow: { ...f } })}><Pencil className="h-4 w-4" /></Button>
              <Button variant="ghost" size="icon" aria-label={t("flows:card.delete")} onClick={() => setRemoving(f)}><Trash2 className="h-4 w-4 text-red-500" /></Button>
            </div>
          </div>
        ))}

        <div className="space-y-3 rounded-md bg-muted/40 p-3">
          <div className="text-sm font-medium">{t("flows:test.title")}</div>
          <div className="flex flex-wrap items-end gap-2">
            <Picker className="w-56" value={test.employeeId} onChange={(v) => setTest({ ...test, employeeId: v })}
              options={people.map((p) => ({ value: p.employeeId, label: `${p.name}（${p.employeeId}）` }))} />
            <Picker className="w-32" value={test.requestType} onChange={(v) => setTest({ ...test, requestType: v as RequestKind })}
              options={KINDS.map((k) => ({ value: k, label: t(`flows:kind.${k}`) }))} />
            {test.requestType === "leave" && (
              <Picker className="w-36" value={test.leaveTypeId} onChange={(v) => setTest({ ...test, leaveTypeId: v })}
                options={[{ value: ANY, label: t("flows:form.anyLeaveType") }, ...leaveTypes.map((x) => ({ value: String(x.id), label: x.name }))]} />
            )}
            {test.requestType !== "correction" && (
              <div className="flex items-center gap-1">
                <Input type="number" min="0" step="0.5" className="w-24" aria-label={t("flows:test.amount")} value={test.amount} onChange={(e) => setTest({ ...test, amount: e.target.value })} />
                <span className="text-sm">{test.requestType === "overtime" ? t("flows:unit.hours") : t("flows:unit.days")}</span>
              </div>
            )}
            <Button variant="outline" onClick={runTest} disabled={!test.employeeId}>{t("flows:test.run")}</Button>
          </div>
          {preview && (preview.flowName === null ? (
            <p className="text-sm">{t("flows:test.none")}</p>
          ) : (
            <div className="space-y-1 text-sm">
              <div>{t("flows:test.matched", { name: preview.flowName })}</div>
              <ol className="list-decimal pl-5">
                {preview.steps.map((s, i) => (
                  <li key={i}>
                    {t(`flows:stepType.${s.type}`)}：{s.names.join("、") || "-"}
                    {s.mode === "all" && `（${t("flows:mode.all")}）`}
                    {s.fallback && <span className="text-amber-700">{"\u3000"}{t("flows:test.fallback")}</span>}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </CardContent>

      <Dialog open={!!editing} onOpenChange={(v) => !v && setEditing(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing?.id ? t("flows:form.editTitle") : t("flows:form.addTitle")}</DialogTitle>
            <DialogDescription>{t("flows:form.hint")}</DialogDescription>
          </DialogHeader>
          {flow && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1"><Label>{t("flows:form.name")}</Label><Input value={flow.name} onChange={(e) => set({ name: e.target.value })} /></div>
                <div className="space-y-1"><Label>{t("flows:form.order")}</Label><Input type="number" min="0" value={flow.priority} onChange={(e) => set({ priority: Number(e.target.value) })} /></div>
                <div className="space-y-1">
                  <Label>{t("flows:form.requestType")}</Label>
                  <Picker value={flow.requestType} onChange={(v) => set({ requestType: v as RequestKind, leaveTypeId: null, minAmount: null, maxAmount: null })}
                    options={KINDS.map((k) => ({ value: k, label: t(`flows:kind.${k}`) }))} />
                </div>
                {flow.requestType === "leave" && (
                  <div className="space-y-1">
                    <Label>{t("flows:form.leaveType")}</Label>
                    <Picker value={flow.leaveTypeId ? String(flow.leaveTypeId) : ANY} onChange={(v) => set({ leaveTypeId: v === ANY ? null : Number(v) })}
                      options={[{ value: ANY, label: t("flows:form.anyLeaveType") }, ...leaveTypes.map((x) => ({ value: String(x.id), label: x.name }))]} />
                  </div>
                )}
                {flow.requestType !== "correction" && (
                  <>
                    <div className="space-y-1">
                      <Label>{flow.requestType === "overtime" ? t("flows:form.minHours") : t("flows:form.minDays")}</Label>
                      <Input type="number" min="0" step="0.5" value={flow.minAmount ?? ""} onChange={(e) => set({ minAmount: numberOrNull(e.target.value) })} />
                    </div>
                    <div className="space-y-1">
                      <Label>{flow.requestType === "overtime" ? t("flows:form.maxHours") : t("flows:form.maxDays")}</Label>
                      <Input type="number" min="0" step="0.5" value={flow.maxAmount ?? ""} onChange={(e) => set({ maxAmount: numberOrNull(e.target.value) })} />
                    </div>
                  </>
                )}
                <div className="space-y-1">
                  <Label>{t("flows:form.department")}</Label>
                  <Picker value={flow.department ?? ANY} onChange={(v) => set({ department: v === ANY ? null : v })}
                    options={[{ value: ANY, label: t("flows:form.anyDepartment") }, ...departments.map((d) => ({ value: d, label: d }))]} />
                </div>
                <div className="space-y-1">
                  <Label>{t("flows:form.role")}</Label>
                  <Picker value={flow.applicantRole ?? ANY} onChange={(v) => set({ applicantRole: v === ANY ? null : v })}
                    options={[{ value: ANY, label: t("flows:form.anyRole") }, ...ROLES.map((r) => ({ value: r, label: t(`common:role.${r}`) }))]} />
                </div>
              </div>

              <div className="space-y-2">
                <Label>{t("flows:form.steps")}</Label>
                {flow.steps.map((s, i) => (
                  <div key={i} className="space-y-2 rounded-md border p-2">
                    <div className="flex items-center gap-2">
                      <span className="w-16 text-sm text-muted-foreground">{t("flows:form.stepNo", { no: i + 1 })}</span>
                      <Picker className="w-48" value={s.type} onChange={(v) => setStep(i, { type: v as StepType, employeeIds: [], mode: "any" })}
                        options={STEP_TYPES.map((x) => ({ value: x, label: t(`flows:stepType.${x}`) }))} />
                      <Button variant="ghost" size="icon" className="ml-auto" aria-label={t("flows:card.delete")} disabled={flow.steps.length === 1}
                        onClick={() => set({ steps: flow.steps.filter((_, x) => x !== i) })}><X className="h-4 w-4" /></Button>
                    </div>
                    {s.type === "person" && (
                      <div className="space-y-2 pl-[4.5rem]">
                        <div className="grid max-h-40 gap-1 overflow-auto sm:grid-cols-2">
                          {people.map((p) => {
                            const checked = (s.employeeIds ?? []).includes(p.employeeId);
                            return (
                              <label key={p.employeeId} className="flex items-center gap-2 text-sm">
                                <Checkbox checked={checked} onCheckedChange={(v) => setStep(i, { employeeIds: v ? [...(s.employeeIds ?? []), p.employeeId] : (s.employeeIds ?? []).filter((x) => x !== p.employeeId) })} />
                                {p.name}（{p.department}）
                              </label>
                            );
                          })}
                        </div>
                        {(s.employeeIds?.length ?? 0) > 1 && (
                          <Picker className="w-56" value={s.mode ?? "any"} onChange={(v) => setStep(i, { mode: v as "any" | "all" })}
                            options={[{ value: "any", label: t("flows:mode.any") }, { value: "all", label: t("flows:mode.all") }]} />
                        )}
                      </div>
                    )}
                  </div>
                ))}
                <Button variant="outline" size="sm" disabled={flow.steps.length >= 6} onClick={() => set({ steps: [...flow.steps, { type: "final" }] })}>
                  <Plus className="mr-2 h-4 w-4" />{t("flows:form.addStep")}
                </Button>
              </div>

              <div className="flex items-center gap-2">
                <Switch id="flowActive" checked={flow.active} onCheckedChange={(v) => set({ active: v })} />
                <Label htmlFor="flowActive">{t("flows:form.active")}</Label>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>{t("common:actions.cancel")}</Button>
            <Button onClick={save} disabled={busy}>{t("common:actions.save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!removing} onOpenChange={(v) => !v && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("flows:card.delete")}</AlertDialogTitle>
            <AlertDialogDescription>{t("flows:card.deleteConfirm", { name: removing?.name })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={remove}>{t("common:actions.confirm")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

export default ApprovalFlowCard;
