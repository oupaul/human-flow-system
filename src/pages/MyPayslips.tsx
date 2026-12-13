import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Printer } from "lucide-react";
import { toast } from "sonner";
import PayslipView from "@/components/PayslipView";
import PdfPasswordCard from "@/components/PdfPasswordCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { ApiError } from "@/lib/apiClient";
import { payslipApi } from "@/services/payslipApi";
import { MyPayslipList, Payslip } from "@/types/payslip";

// 我的薪資單：只列出人資已發布的月份；開啟前要再驗證身分（密碼登入的輸入密碼，Microsoft 登入的需在 30 分鐘內登入過），15 分鐘內有效
const MyPayslips = () => {
  const { t } = useTranslation(["payroll", "common"]);
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [list, setList] = useState<MyPayslipList | null>(null);
  const [password, setPassword] = useState("");
  const [slip, setSlip] = useState<Payslip | null>(null);
  const [needSso, setNeedSso] = useState(false);
  const [busy, setBusy] = useState(false);
  const back = user?.role === "employee" ? "/my" : "/my-portal";

  const load = useCallback(async () => {
    try { setList(await payslipApi.list()); } catch (error) { toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined }); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const open = async (month: string) => {
    try { setBusy(true); setSlip(await payslipApi.open(month)); }
    catch (error) {
      if (error instanceof ApiError && error.code === "LOCKED") { setList((l) => (l ? { ...l, unlocked: false } : l)); setSlip(null); }
      else toast.error(error instanceof Error ? error.message : String(error));
    } finally { setBusy(false); }
  };
  const unlock = async () => {
    try {
      setBusy(true);
      await payslipApi.unlock(password);
      setPassword(""); setNeedSso(false);
      setList((l) => (l ? { ...l, unlocked: true } : l));
    } catch (error) {
      if (error instanceof ApiError && error.code === "REAUTH_SSO") setNeedSso(true);
      else toast.error(error instanceof Error ? error.message : String(error));
    } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <Link to={back} className="text-sm text-muted-foreground hover:underline">← {t("payroll:payslip.back")}</Link>
      <Card>
        <CardHeader>
          <CardTitle>{t("payroll:payslip.myTitle")}</CardTitle>
          <CardDescription>{t("payroll:payslip.myHint")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {list && !list.unlocked && (
            <div className="space-y-2 rounded-md border bg-muted/30 p-3">
              <p className="text-sm font-medium">{t("payroll:payslip.verifyTitle")}</p>
              {list.via === "sso" ? (
                <>
                  <p className="text-xs text-muted-foreground">{t("payroll:payslip.verifySso")}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={busy} onClick={unlock}>{t("payroll:payslip.verifyNow")}</Button>
                    {needSso && <Button variant="outline" onClick={() => { logout(); navigate("/login", { replace: true }); }}>{t("payroll:payslip.reloginSso")}</Button>}
                  </div>
                  {needSso && <p className="text-xs text-amber-700">{t("payroll:payslip.ssoStale")}</p>}
                </>
              ) : (
                <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); unlock(); }}>
                  <div className="space-y-1"><Label>{t("payroll:payslip.password")}</Label><Input type="password" autoComplete="current-password" className="w-56" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
                  <Button type="submit" disabled={busy || !password}>{t("payroll:payslip.verifyNow")}</Button>
                </form>
              )}
            </div>
          )}
          {list && list.payslips.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t("payroll:payslip.none")}</p>}
          <ul className="divide-y rounded-md border">
            {(list?.payslips ?? []).map((p) => (
              <li key={p.month} className="flex items-center justify-between gap-3 p-3 text-sm">
                <span className="font-medium">{p.month}{p.payDate && <span className="ml-2 text-xs text-muted-foreground">{t("payroll:payslip.payDate", { date: p.payDate })}</span>}</span>
                <Button size="sm" variant={slip?.month === p.month ? "default" : "outline"} disabled={busy || !list?.unlocked} onClick={() => open(p.month)}>{t("payroll:payslip.view")}</Button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <PdfPasswordCard unlocked={!!list?.unlocked} onLocked={() => setList((l) => (l ? { ...l, unlocked: false } : l))} />
      {slip && (
        <div className="space-y-2">
          <div className="flex justify-end"><Button variant="outline" onClick={() => window.open(`/print/payslip/${slip.month}`, "_blank")}><Printer className="mr-2 h-4 w-4" />{t("payroll:payslip.print")}</Button></div>
          <PayslipView slip={slip} />
        </div>
      )}
    </div>
  );
};

export default MyPayslips;
