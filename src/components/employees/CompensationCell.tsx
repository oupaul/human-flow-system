import { useTranslation } from "react-i18next";
import { Employee } from "@/types/employee";

const money = (v: number | undefined) => (v === undefined ? "—" : v.toLocaleString());

// 員工列表的「薪資與投保」格：顯示目前月薪與投保是否完整，點一下直接開薪資視窗
const CompensationCell = ({ employee, onOpen, reveal }: { employee: Employee; onOpen: () => void; reveal: boolean }) => {
  const { t } = useTranslation(["employees", "common"]);
  const c = employee.compSummary;
  if (!c) return null;
  if (employee.excludeFromPayroll) {
    return <button type="button" onClick={onOpen} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-600 hover:bg-slate-200">{t("employees:table.comp.excluded")}</button>;
  }
  const missing = c.status === "incomplete"
    ? ([["laborInsuredSalary", c.laborInsuredSalary], ["healthInsuredSalary", c.healthInsuredSalary], ["pensionWage", c.pensionWage]] as const)
        .filter(([, v]) => v === null || v === undefined).map(([k]) => t(`employees:compensation.${k}`)).join("、")
    : "";
  return (
    <button type="button" onClick={onOpen} title={missing ? t("employees:table.comp.missing", { items: missing }) : t("employees:table.comp.open")} className="flex flex-col items-start gap-0.5 rounded-md px-1 py-0.5 text-left hover:bg-muted">
      {c.status !== "none" && <span className="text-sm font-medium tabular-nums">{reveal ? money(c.monthlySalary) : "••••••"}</span>}
      <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${c.status === "ok" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>
        {c.status === "ok" ? t("employees:table.comp.ok") : c.status === "incomplete" ? t("employees:table.comp.incomplete") : t("employees:table.comp.none")}
      </span>
    </button>
  );
};

export default CompensationCell;
