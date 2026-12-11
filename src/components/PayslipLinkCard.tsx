import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { payslipApi } from "@/services/payslipApi";

// 我的入口上的提醒：有已發布的薪資單時顯示最新一個月，點進去到「我的薪資單」
const PayslipLinkCard = () => {
  const { t } = useTranslation("payroll");
  const { user } = useAuth();
  const [latest, setLatest] = useState<{ month: string; payDate: string | null } | null>(null);
  useEffect(() => { payslipApi.list().then((l) => setLatest(l.payslips[0] ?? null)).catch(() => setLatest(null)); }, []);
  if (!latest) return null;
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">{t("payslip.cardTitle")}</CardTitle></CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3 text-sm">
        <span>{t("payslip.cardBody", { month: latest.month })}</span>
        <Link to={user?.role === "employee" ? "/my/payslips" : "/my-payslips"} className="font-medium text-blue-600 hover:underline">{t("payslip.cardGo")}</Link>
      </CardContent>
    </Card>
  );
};

export default PayslipLinkCard;
