import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { groupLeaveTypes, LEAVE_TYPE_CATEGORIES, LeaveTypeCategory } from "@/lib/leaveTypeGroups";
import { leaveApi } from "@/services/leaveApi";
import { payrollApi } from "@/services/payrollApi";
import { LeaveType } from "@/types/leave";

const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);

interface Props {
  leaveTypes: LeaveType[];
  canSeePay: boolean; // 人資與管理員才看得到、改得動扣薪比例
  readOnly: boolean; // 受限的主管只能看
  onChanged: () => void;
}

// 假別設定：依分類分組，每個假別一張卡，把這個假別所有規則集中在一起（單位、有薪或無薪、扣薪比例、每年上限、證明與分次、額度核給方式）
const LeaveTypesTab = ({ leaveTypes, canSeePay, readOnly, onChanged }: Props) => {
  const { t } = useTranslation(["leaveManagement", "common"]);
  const [ratios, setRatios] = useState<Record<number, number | null>>({});

  const loadRatios = useCallback(async () => {
    if (!canSeePay) return;
    try { const rules = await payrollApi.getRules(); setRatios(Object.fromEntries(rules.leaveDeductions.map((d) => [d.leaveTypeId, d.deductRatio]))); }
    catch { setRatios({}); }
  }, [canSeePay]);
  useEffect(() => { loadRatios(); }, [loadRatios]);

  const run = async (action: () => Promise<unknown>) => {
    try { await action(); toast.success(t("common:common.saveSuccess")); onChanged(); }
    catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
  };

  const row = (label: string, value: React.ReactNode) => (
    <div className="flex items-center justify-between gap-3 border-b py-1.5 text-sm last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  );
  const yes = (v: boolean) => (v ? t("leaveManagement:typeCard.yes") : t("leaveManagement:typeCard.no"));

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t("leaveManagement:types.title")}</CardTitle>
          <CardDescription>{t("leaveManagement:typeCard.description")}</CardDescription>
        </CardHeader>
      </Card>
      {groupLeaveTypes(leaveTypes).map((group) => (
        <section key={group.category} className="space-y-3">
          <h3 className="text-base font-semibold">{t(`leaveManagement:category.${group.category}`)}<span className="ml-2 text-xs font-normal text-muted-foreground">{t(`leaveManagement:categoryHint.${group.category}`)}</span></h3>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {group.items.map((type) => (
              <Card key={type.id}>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="text-base">{type.name}<span className="ml-2 text-xs font-normal text-muted-foreground">{type.code}</span></CardTitle>
                    <Select value={(type.category ?? "other") as LeaveTypeCategory} disabled={readOnly} onValueChange={(v) => run(() => leaveApi.setLeaveTypeCategory(type.id, v as LeaveTypeCategory))}>
                      <SelectTrigger className="h-7 w-28 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>{LEAVE_TYPE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{t(`leaveManagement:category.${c}`)}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </CardHeader>
                <CardContent>
                  {row(t("leaveManagement:types.columns.unit"), type.unit)}
                  {row(t("leaveManagement:types.columns.paidStatus"), <Badge variant={type.isPaid ? "default" : "secondary"}>{type.isPaid ? t("leaveManagement:types.paid") : t("leaveManagement:types.unpaid")}</Badge>)}
                  {canSeePay && row(t("leaveManagement:typeCard.deductRatio"), (
                    <span className="flex items-center gap-1">
                      <Input
                        key={`${type.id}-${ratios[type.id] ?? ""}`} className="h-7 w-20" type="number" min={0} max={1} step={0.1} disabled={readOnly}
                        defaultValue={ratios[type.id] ?? ""} placeholder="0–1"
                        onBlur={(e) => {
                          const raw = e.target.value.trim();
                          if (raw === "" || Number(raw) === ratios[type.id]) return;
                          run(async () => { await payrollApi.saveLeaveDeductions([{ leaveTypeId: type.id, deductRatio: Number(raw) }]); await loadRatios(); });
                        }}
                      />
                      <span className="text-xs text-muted-foreground">{t("leaveManagement:typeCard.deductHint")}</span>
                    </span>
                  ))}
                  {row(t("leaveManagement:limits.column"), (
                    <Input
                      key={`${type.id}-${type.annualLimitDays ?? ""}`} className="h-7 w-24" type="number" min={0} step={0.5} disabled={readOnly}
                      defaultValue={type.annualLimitDays ?? ""} placeholder={t("leaveManagement:limits.unlimited")}
                      onBlur={(e) => {
                        const raw = e.target.value.trim();
                        if (raw === String(type.annualLimitDays ?? "")) return;
                        run(() => leaveApi.setLeaveTypeLimit(type.id, raw === "" ? null : Number(raw)));
                      }}
                    />
                  ))}
                  {row(t("leaveManagement:types.columns.maxDays"), type.maxDays)}
                  {row(t("leaveManagement:types.columns.advanceApply"), type.advanceApply)}
                  {row(t("leaveManagement:types.columns.needProof"), yes(type.needProof))}
                  {row(t("leaveManagement:typeCard.canSplit"), yes(type.canSplit))}
                  {row(t("leaveManagement:types.columns.affectAttendance"), yes(type.affectAttendance))}
                  {type.needProof && <p className="mt-2 text-xs text-muted-foreground">{t("leaveManagement:typeCard.grantHint")}</p>}
                  {type.code === "COMP" && <p className="mt-2 text-xs text-muted-foreground">{t("leaveManagement:typeCard.compHint")}</p>}
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
};

export default LeaveTypesTab;
