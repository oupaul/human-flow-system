import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Printer } from "lucide-react";
import PayslipView from "@/components/PayslipView";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { payslipApi } from "@/services/payslipApi";
import { Payslip } from "@/types/payslip";

// 薪資單列印頁（A4 直式，可存成 PDF）：要先在「我的薪資單」驗證過身分
const PayslipPrint = () => {
  const { month = "" } = useParams();
  const { t } = useTranslation("payroll");
  const { user } = useAuth();
  const [slip, setSlip] = useState<Payslip | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { payslipApi.open(month).then(setSlip).catch((e) => setError(e instanceof Error ? e.message : String(e))); }, [month]);

  return (
    <div className="mx-auto max-w-[760px] p-4 print:p-0">
      <style>{"@page { size: A4 portrait; margin: 12mm; } @media print { body { background: white !important; } }"}</style>
      <div className="mb-3 flex items-center justify-between print:hidden">
        <Link to={user?.role === "employee" ? "/my/payslips" : "/my-payslips"} className="text-sm text-muted-foreground hover:underline">← {t("payslip.myTitle")}</Link>
        <Button onClick={() => window.print()} disabled={!slip}><Printer className="mr-2 h-4 w-4" />{t("payslip.printNow")}</Button>
      </div>
      {error && <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">{error}</p>}
      {slip && <PayslipView slip={slip} />}
    </div>
  );
};

export default PayslipPrint;
