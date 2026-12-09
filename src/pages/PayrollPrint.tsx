import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { payrollApi } from "@/services/payrollApi";
import { PayrollItem, PayrollSnapshotDetail, ReviewSettings } from "@/types/payroll";

const money = (v: number | null | undefined) => (v === null || v === undefined ? "" : Math.round(Number(v)).toLocaleString());
const signed = (v: number | null | undefined, minus = false) => (v === null || v === undefined || Number(v) === 0 ? "" : `${minus ? "-" : ""}${Math.round(Number(v)).toLocaleString()}`);

// 薪資簽核表（A4 橫式列印）：每人一列、小計、備註（折算、時薪工時、加扣項），底下是簽核欄（製表人、覆核自動帶入姓名與日期）
const PayrollPrint = () => {
  const { month = "" } = useParams();
  const { t } = useTranslation(["payroll", "common"]);
  const [snapshot, setSnapshot] = useState<PayrollSnapshotDetail | null>(null);
  const [settings, setSettings] = useState<ReviewSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([payrollApi.getSnapshot(month), payrollApi.reviewSettings()])
      .then(([s, r]) => { setSnapshot(s); setSettings(r); })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [month]);

  if (error) return <p className="p-6 text-red-600">{error}</p>;
  if (!snapshot || !settings) return <p className="p-6">{t("common:common.loading")}</p>;

  const [year, mm] = month.split("-");
  const title = `${settings.companyName || settings.siteTitle || ""} ${year} ${t("payroll:print.yearMonth", { month: Number(mm) })}`;
  const notes = (i: PayrollItem) => {
    const parts: string[] = [];
    try {
      const detail = i.variableDetail ? JSON.parse(i.variableDetail) : {};
      if (i.payType === "hourly") parts.push(t("payroll:detail.hourlyCalc", { rate: i.hourlyRate, hours: i.workHours ?? 0 }));
      if (i.serviceDays !== null && i.serviceDays !== undefined) parts.push(t("payroll:detail.serviceDays", { days: i.serviceDays, base: 30 }));
      for (const a of (detail.adjust ?? []) as { name: string; kind: string; amount: number }[]) parts.push(`${a.name}${a.kind === "deduct" ? "-" : "+"}${a.amount.toLocaleString()}`);
      for (const f of (detail.fixed ?? []) as { name: string; amount: number }[]) parts.push(`${f.name}${f.amount.toLocaleString()}`);
    } catch { /* 明細壞掉就不顯示備註 */ }
    return parts.join("；");
  };
  const when = (v?: string | null) => (v ? String(v).slice(0, 10) : "");
  const signBox = (label: string) => {
    const maker = /製表|Prepared|作成/i.test(label);
    const reviewer = /覆核|Review|審査/i.test(label);
    const name = maker ? (snapshot.names?.submittedBy ?? snapshot.names?.generatedBy) : reviewer ? snapshot.names?.reviewedBy : null;
    const date = maker ? when(snapshot.submittedAt ?? snapshot.generatedAt) : reviewer ? when(snapshot.reviewedAt) : "";
    return { name, date };
  };
  const th = "border border-black px-1 py-0.5 text-center font-medium";
  const td = "border border-black px-1 py-0.5 text-right tabular-nums";
  const totals = snapshot.totals;

  return (
    <div className="mx-auto max-w-[1400px] bg-white p-4 text-[11px] text-black print:p-0">
      <style>{"@page { size: A4 landscape; margin: 8mm; } @media print { body { background: white !important; } }"}</style>
      <div className="mb-3 flex items-center justify-between print:hidden">
        <p className="text-sm text-muted-foreground">{t("payroll:print.hint")}</p>
        <Button onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />{t("payroll:print.printNow")}</Button>
      </div>

      <div className="relative">
        {snapshot.status !== "locked" && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-6xl font-bold text-gray-200 print:text-gray-300">
            {t(`payroll:print.watermark.${snapshot.status}`)}
          </div>
        )}
        <h1 className="text-center text-lg font-bold">{title}</h1>
        <p className="mb-2 text-center text-[10px]">
          {snapshot.periodStart && snapshot.periodEnd && `${t("payroll:detail.period", { start: snapshot.periodStart, end: snapshot.periodEnd })}  `}
          {t("payroll:print.headcount", { count: snapshot.headcount })}  {t("payroll:print.printedAt", { date: new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }) })}
        </p>
        <table className="w-full border-collapse">
          <thead>
            <tr>
              {["id", "name", "department", "salary", "fixed", "overtime", "allowance", "late", "leave", "adjustAdd", "adjustDeduct", "gross", "labor", "health", "pension", "net", "reported", "notes"].map((k) => (
                <th key={k} className={th}>{t(`payroll:print.col.${k}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {snapshot.items.map((i) => (
              <tr key={i.id}>
                <td className={`${td} text-left`}>{i.employeeId}</td>
                <td className={`${td} text-left`}>{i.employeeName}</td>
                <td className={`${td} text-left`}>{i.department}</td>
                <td className={td}>{money(i.monthlySalary)}</td>
                <td className={td}>{signed(i.fixedAllowance)}</td>
                <td className={td}>{signed(i.overtimePay)}</td>
                <td className={td}>{signed(i.allowancePay)}</td>
                <td className={td}>{signed(i.lateDeduction, true)}</td>
                <td className={td}>{signed(i.leaveDeduction, true)}</td>
                <td className={td}>{signed(i.adjustmentAdd)}</td>
                <td className={td}>{signed(i.adjustmentDeduct, true)}</td>
                <td className={`${td} font-medium`}>{money(i.grossPay)}</td>
                <td className={td}>{signed(i.laborEmployee, true)}</td>
                <td className={td}>{signed(i.healthEmployee, true)}</td>
                <td className={td}>{signed(i.pensionEmployee, true)}</td>
                <td className={`${td} font-bold`}>{money(i.netPay)}</td>
                <td className={td}>{money(i.reportedSalary)}</td>
                <td className="border border-black px-1 py-0.5 text-left text-[9px]">{notes(i)}</td>
              </tr>
            ))}
            <tr className="font-bold">
              <td className={`${td} text-center`} colSpan={3}>{t("payroll:print.subtotal")}</td>
              <td className={td}>{money(totals.salary)}</td>
              <td className={td}>{signed(totals.fixedAllowance)}</td>
              <td className={td}>{signed(totals.overtimePay)}</td>
              <td className={td}>{signed(totals.allowancePay)}</td>
              <td className={td}>{signed(totals.lateDeduction, true)}</td>
              <td className={td}>{signed(totals.leaveDeduction, true)}</td>
              <td className={td}>{signed(totals.adjustmentAdd)}</td>
              <td className={td}>{signed(totals.adjustmentDeduct, true)}</td>
              <td className={td}>{money(totals.gross)}</td>
              <td className={td} colSpan={3}>{signed(totals.employee, true)}</td>
              <td className={td}>{money(totals.net)}</td>
              <td className={td}>{money(totals.reportedSalary)}</td>
              <td className="border border-black" />
            </tr>
          </tbody>
        </table>
        <p className="mt-1 text-[9px]">{t("payroll:print.footnote")}</p>

        <div className="mt-6 flex gap-3 break-inside-avoid">
          {settings.signLabels.map((label) => {
            const { name, date } = signBox(label);
            return (
              <div key={label} className="flex-1 border border-black">
                <div className="border-b border-black bg-gray-100 px-2 py-0.5 text-center font-medium">{label}</div>
                <div className="flex h-20 flex-col items-center justify-end pb-1 text-[10px]">
                  {name && <span className="text-sm">{name}</span>}
                  {date && <span className="text-gray-600">{date}</span>}
                </div>
              </div>
            );
          })}
        </div>
        {snapshot.status === "locked" && snapshot.reviewNote && <p className="mt-2 text-[10px]">{t("payroll:print.reviewNote", { note: snapshot.reviewNote })}</p>}
      </div>
    </div>
  );
};

export default PayrollPrint;
