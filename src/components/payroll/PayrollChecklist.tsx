import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import CompensationDialog from "@/components/employees/CompensationDialog";
import { payrollApi } from "@/services/payrollApi";
import { ChecklistItem, PayrollChecklistResult } from "@/types/payroll";

const icon = (level: ChecklistItem["level"]) => level === "error" ? <AlertCircle className="h-4 w-4 text-red-600" /> : level === "warn" ? <AlertTriangle className="h-4 w-4 text-amber-600" /> : level === "info" ? <Info className="h-4 w-4 text-sky-600" /> : <CheckCircle2 className="h-4 w-4 text-green-600" />;

// 月結檢查：送審、鎖定前，把還沒處理或可能出錯的事一次列出來（只提示、不阻擋）
const PayrollChecklist = ({ month, refreshKey = 0 }: { month: string; refreshKey?: number }) => {
  const { t } = useTranslation(["payroll", "common"]);
  const [result, setResult] = useState<PayrollChecklistResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compFor, setCompFor] = useState<{ employeeId: string; name: string } | null>(null); // 從名單直接開薪資與投保視窗

  const load = useCallback(async () => {
    if (!month) return;
    try { setLoading(true); setError(null); setResult(await payrollApi.checklist(month)); }
    catch (e) { setResult(null); setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, [month]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const label = (item: ChecklistItem) => {
    if (item.key === "snapshot") return t(`payroll:checklist.snapshotState.${item.status ?? "none"}`, { at: item.generatedAt ? String(item.generatedAt).replace("T", " ").slice(0, 16) : "" });
    return t(`payroll:checklist.items.${item.key}.title`, { count: item.count });
  };
  const open = result?.items.filter((i) => i.level !== "ok") ?? [];
  const passed = result?.items.filter((i) => i.level === "ok") ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between space-y-0">
        <div>
          <CardTitle>{t("payroll:checklist.title", { month })}</CardTitle>
          <CardDescription>{t("payroll:checklist.hint")}</CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={load} disabled={loading}><RefreshCw className="mr-1 h-4 w-4" />{t("payroll:checklist.refresh")}</Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && <p className="text-sm text-red-600">{error}</p>}
        {result && (
          <>
            <div className="flex flex-wrap gap-2 text-sm">
              {result.errors > 0 && <Badge variant="destructive">{t("payroll:checklist.errors", { count: result.errors })}</Badge>}
              {result.warnings > 0 && <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-800">{t("payroll:checklist.warnings", { count: result.warnings })}</Badge>}
              {result.errors === 0 && result.warnings === 0 && <Badge variant="outline" className="border-green-400 bg-green-50 text-green-800">{t("payroll:checklist.allClear")}</Badge>}
            </div>
            <ul className="space-y-2">
              {open.map((item) => (
                <li key={item.key} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    {icon(item.level)}
                    <span className="font-medium">{label(item)}</span>
                    {item.key !== "snapshot" && item.count > 0 && <Badge variant="secondary">{item.count}</Badge>}
                    {item.link && item.key !== "snapshot" && <Link className="ml-auto text-xs font-medium text-blue-600 hover:underline" to={item.link}>{t("payroll:checklist.go")}</Link>}
                  </div>
                  {item.key !== "snapshot" && <p className="mt-1 text-xs text-muted-foreground">{t(`payroll:checklist.items.${item.key}.hint`)}</p>}
                  {item.details.length > 0 && (
                    <ul className="mt-1 list-disc pl-6 text-xs">
                      {item.details.map((d, i) => (
                        <li key={i}>
                          {d}
                          {item.ids?.[i] && <button type="button" className="ml-2 font-medium text-blue-600 hover:underline" onClick={() => setCompFor({ employeeId: item.ids![i], name: d.split(/[：（]/)[0] })}>{t("payroll:checklist.openComp")}</button>}
                        </li>
                      ))}
                      {item.more > 0 && <li className="list-none text-muted-foreground">{t("payroll:checklist.more", { count: item.more })}</li>}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
            {passed.length > 0 && <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground"><CheckCircle2 className="h-3 w-3 text-green-600" />{t("payroll:checklist.passed", { count: passed.length })}：{passed.map((p) => t(`payroll:checklist.items.${p.key}.short`)).join("、")}</p>}
          </>
        )}
      </CardContent>
      <CompensationDialog employeeId={compFor?.employeeId ?? null} employeeName={compFor?.name} onClose={() => setCompFor(null)} onChanged={load} />
    </Card>
  );
};

export default PayrollChecklist;
