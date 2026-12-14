import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Eye, EyeOff, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import CompensationDialog from "@/components/employees/CompensationDialog";
import { compensationApi } from "@/services/compensationApi";
import { todayStr } from "@/lib/taipeiDate";
import { Compensation } from "@/types/compensation";

const money = (v: number | null | undefined, reveal: boolean) => (v === null || v === undefined ? "—" : reveal ? v.toLocaleString() : "••••••");

// 員工詳細資料頂端的「薪資與投保」摘要：目前生效的月薪與三項投保金額，缺的紅字標出，按鈕直接開薪資視窗
const CompensationSummaryCard = ({ employeeId, employeeName }: { employeeId: string; employeeName: string }) => {
  const { t } = useTranslation(["employees", "common"]);
  const [records, setRecords] = useState<Compensation[] | null>(null);
  const [open, setOpen] = useState(false);
  const [reveal, setReveal] = useState(false); // 金額預設隱藏

  const load = useCallback(async () => {
    try { setRecords(await compensationApi.list(employeeId)); } catch { setRecords([]); }
  }, [employeeId]);
  useEffect(() => { setRecords(null); load(); }, [load]);

  const today = todayStr();
  const current = (records ?? []).filter((r) => r.effectiveDate.slice(0, 10) <= today).sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))[0];
  const missing = current ? ([
    ["laborInsuredSalary", current.laborInsuredSalary], ["healthInsuredSalary", current.healthInsuredSalary], ["pensionWage", current.pensionWage],
  ] as const).filter(([, v]) => v === null).map(([k]) => t(`employees:compensation.${k}`)) : [];

  return (
    <div className="rounded-lg border bg-muted/30 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-semibold"><Wallet className="h-4 w-4" />{t("employees:compensation.summary.title")}
          {records && current && (missing.length === 0
            ? <Badge variant="outline" className="border-green-300 bg-green-50 text-green-800">{t("employees:compensation.summary.complete")}</Badge>
            : <Badge variant="destructive">{t("employees:table.comp.incomplete")}</Badge>)}
          {records && !current && <Badge variant="destructive">{t("employees:table.comp.none")}</Badge>}
        </h4>
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{t("employees:compensation.summary.open")}</Button>
      </div>
      {records && current && (
        <>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">{t("employees:compensation.summary.since", { date: current.effectiveDate.slice(0, 10) })}
            <button type="button" onClick={() => setReveal((v) => !v)} title={reveal ? t("employees:compensation.summary.hideAmounts") : t("employees:compensation.summary.showAmounts")} aria-label={reveal ? t("employees:compensation.summary.hideAmounts") : t("employees:compensation.summary.showAmounts")} className="rounded p-1 hover:bg-muted hover:text-foreground">{reveal ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
          </p>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
            <div><dt className="text-xs text-muted-foreground">{t("employees:compensation.summary.monthlySalary")}</dt><dd className="font-medium tabular-nums">{money(current.monthlySalary, reveal)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">{t("employees:compensation.laborInsuredSalary")}</dt><dd className={`tabular-nums ${current.laborInsuredSalary === null ? "font-medium text-red-600" : ""}`}>{money(current.laborInsuredSalary, reveal)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">{t("employees:compensation.healthInsuredSalary")}</dt><dd className={`tabular-nums ${current.healthInsuredSalary === null ? "font-medium text-red-600" : ""}`}>{money(current.healthInsuredSalary, reveal)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">{t("employees:compensation.pensionWage")}</dt><dd className={`tabular-nums ${current.pensionWage === null ? "font-medium text-red-600" : ""}`}>{money(current.pensionWage, reveal)}</dd></div>
          </dl>
          {missing.length > 0 && <p className="mt-2 text-xs text-red-600">{t("employees:compensation.summary.missing", { items: missing.join("、") })}</p>}
        </>
      )}
      {records && !current && <p className="mt-2 text-xs text-red-600">{t("employees:compensation.summary.none")}</p>}
      <CompensationDialog employeeId={open ? employeeId : null} employeeName={employeeName} onClose={() => setOpen(false)} onChanged={load} />
    </div>
  );
};

export default CompensationSummaryCard;
