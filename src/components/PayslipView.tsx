import { useTranslation } from "react-i18next";
import { Payslip, PayslipLine } from "@/types/payslip";

const money = (v: number) => Math.round(v).toLocaleString();

// 薪資單內容（員工查看與列印共用）：應領、扣項、實領；不含公司負擔的部分
const PayslipView = ({ slip }: { slip: Payslip }) => {
  const { t } = useTranslation("payroll");
  const name = (l: PayslipLine) => {
    const base = t(`payslip.lines.${l.key}`, { defaultValue: l.label ?? l.key });
    return l.key === "fixed" || l.key === "adjust" || l.key === "bonus" ? (l.label ?? base) : l.key === "leave" && l.label ? `${base}（${l.label}）` : base;
  };
  const note = (l: PayslipLine) => {
    if (l.key === "hourlyPay") return t("payslip.hourlyNote", { rate: l.hourlyRate, hours: l.workHours });
    if (l.key === "overtime" && l.hours) return t("payslip.hoursNote", { hours: l.hours });
    if (l.key === "allowance" && l.days) return t("payslip.daysNote", { days: l.days });
    if (l.key === "late" && l.hours) return t("payslip.hoursNote", { hours: l.hours });
    if (l.key === "bonus") return t("payslip.bonusNote");
    return "";
  };
  const section = (title: string, lines: PayslipLine[], total: number, totalLabel: string) => (
    <div className="space-y-1">
      <h3 className="text-sm font-semibold">{title}</h3>
      <table className="w-full text-sm">
        <tbody>
          {lines.map((l, i) => (
            <tr key={`${l.key}${i}`} className={l.key === "bonus" ? "border-b bg-amber-50 font-medium" : "border-b"}>
              <td className="py-1.5">{name(l)}{note(l) && <span className="ml-2 text-xs text-muted-foreground">{note(l)}</span>}</td>
              <td className="py-1.5 text-right tabular-nums">{money(l.amount)}</td>
            </tr>
          ))}
          <tr className="font-semibold"><td className="py-1.5">{totalLabel}</td><td className="py-1.5 text-right tabular-nums">{money(total)}</td></tr>
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="light-surface space-y-4 rounded-md border bg-white p-6 text-black">
      <div className="text-center">
        <h2 className="text-lg font-bold">{t("payslip.title", { month: slip.month })}</h2>
        <p className="text-sm">{slip.employeeName}（{slip.employeeId}）{slip.department ? ` · ${slip.department}` : ""}{slip.payDate ? ` · ${t("payslip.payDate", { date: slip.payDate })}` : ""}</p>
      </div>
      {section(t("payslip.earnings"), slip.earnings, slip.totalEarnings, t("payslip.totalEarnings"))}
      {section(t("payslip.deductions"), slip.deductions, slip.totalDeductions, t("payslip.totalDeductions"))}
      <div className="flex items-center justify-between rounded-md bg-muted p-3 text-base font-bold">
        <span>{t("payslip.net")}</span><span className="tabular-nums">NT$ {money(slip.net)}</span>
      </div>
      <div className="space-y-1 text-xs text-muted-foreground">
        {(slip.insured.labor || slip.insured.health || slip.insured.pension) && (
          <p>{t("payslip.insured", { labor: slip.insured.labor?.toLocaleString() ?? "—", health: slip.insured.health?.toLocaleString() ?? "—", pension: slip.insured.pension?.toLocaleString() ?? "—" })}</p>
        )}
        {slip.serviceDays !== null && slip.serviceDays !== undefined && <p>{t("payslip.prorated", { days: slip.serviceDays })}</p>}
        <p>{t("payslip.footer")}</p>
      </div>
    </div>
  );
};

export default PayslipView;
