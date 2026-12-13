import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { KeyRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/apiClient";
import { payslipApi } from "@/services/payslipApi";
import { PdfPasswordStatus } from "@/types/payslip";

// 員工自訂「PDF 薪資單」的開啟密碼：公司用 email 寄加密 PDF 時，用這個密碼加密。只有公司啟用這個功能時才顯示；設定前要先驗證身分
const PdfPasswordCard = ({ unlocked, onLocked }: { unlocked: boolean; onLocked: () => void }) => {
  const { t } = useTranslation(["payroll", "common"]);
  const [status, setStatus] = useState<PdfPasswordStatus | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setStatus(await payslipApi.pdfPasswordStatus()); } catch { setStatus(null); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!status?.enabled) return null;
  const mismatch = confirm.length > 0 && confirm !== password;

  const run = async (action: () => Promise<unknown>, success: string) => {
    try {
      setBusy(true);
      await action();
      toast.success(success);
      setPassword("");
      setConfirm("");
      await load();
    } catch (error) {
      if (error instanceof ApiError && error.code === "LOCKED") onLocked();
      else toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined });
    } finally { setBusy(false); }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><KeyRound className="h-5 w-5" />{t("payroll:payslip.pdfPassword.title")}{status.set ? <Badge>{t("payroll:payslip.pdfPassword.isSet")}</Badge> : <Badge variant="outline" className="border-amber-400 text-amber-800">{t("payroll:payslip.pdfPassword.notSet")}</Badge>}</CardTitle>
        <CardDescription>{t("payroll:payslip.pdfPassword.hint")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!unlocked ? <p className="text-sm text-muted-foreground">{t("payroll:payslip.pdfPassword.verifyFirst")}</p> : (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!mismatch) run(() => payslipApi.setPdfPassword(password), t("payroll:payslip.pdfPassword.saved")); }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label>{status.set ? t("payroll:payslip.pdfPassword.newPassword") : t("payroll:payslip.pdfPassword.password")}</Label><Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
              <div className="space-y-1"><Label>{t("payroll:payslip.pdfPassword.confirm")}</Label><Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></div>
            </div>
            <p className="text-xs text-muted-foreground">{t("payroll:payslip.pdfPassword.rules", { min: status.minLength })}</p>
            {mismatch && <p className="text-xs text-red-600">{t("payroll:payslip.pdfPassword.mismatch")}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy || !password || mismatch || password.length < status.minLength}>{t("common:actions.save")}</Button>
              {status.set && <Button type="button" variant="outline" disabled={busy} onClick={() => run(() => payslipApi.clearPdfPassword(), t("payroll:payslip.pdfPassword.cleared"))}>{t("payroll:payslip.pdfPassword.clear")}</Button>}
            </div>
          </form>
        )}
        <p className="text-xs text-muted-foreground">{t("payroll:payslip.pdfPassword.warn")}</p>
      </CardContent>
    </Card>
  );
};

export default PdfPasswordCard;
