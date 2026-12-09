import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { accountsApi } from "@/services/accountsApi";
import { payrollApi } from "@/services/payrollApi";
import { ReviewSettings } from "@/types/payroll";

const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);

// 薪資覆核設定：指定覆核人員（需有管理員或人資帳號，製表人不能覆核自己的）、列印簽核欄名稱、列印抬頭的公司名稱。
// 只有管理員能修改；沒有指定任何人時，維持直接鎖定
const ReviewSettingsCard = () => {
  const { t } = useTranslation(["payroll", "common"]);
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [settings, setSettings] = useState<ReviewSettings | null>(null);
  const [candidates, setCandidates] = useState<{ employeeId: string; name: string; role: string }[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [labels, setLabels] = useState("");
  const [company, setCompany] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    payrollApi.reviewSettings().then((s) => {
      setSettings(s);
      setPicked(new Set(s.reviewers.map((r) => r.employeeId)));
      setLabels(s.signLabels.join("、"));
      setCompany(s.companyName);
    }).catch(() => setSettings(null));
    if (isAdmin) {
      accountsApi.list().then((accounts) => setCandidates(accounts
        .filter((a) => a.active && a.employeeId && (a.role === "admin" || a.role === "hr"))
        .map((a) => ({ employeeId: a.employeeId!, name: a.employeeName ?? a.username, role: a.role })))).catch(() => setCandidates([]));
    }
  }, [isAdmin]);

  const save = async () => {
    try {
      setSaving(true);
      await payrollApi.saveReviewSettings({
        reviewerEmployeeIds: [...picked],
        signLabels: labels.split(/[、,，\n]/).map((s) => s.trim()).filter(Boolean),
        companyName: company.trim(),
      });
      toast.success(t("common:common.saveSuccess"));
    } catch (error) {
      toast.error(t("common:common.saveFailed"), { description: errorText(error) });
    } finally {
      setSaving(false);
    }
  };

  if (!settings) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("payroll:reviewSettings.title")}</CardTitle>
        <CardDescription>{t("payroll:reviewSettings.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label>{t("payroll:reviewSettings.reviewers")}</Label>
          {isAdmin ? (
            <div className="flex flex-wrap gap-4">
              {candidates.map((c) => (
                <label key={c.employeeId} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={picked.has(c.employeeId)} onCheckedChange={(v) => setPicked((s) => { const n = new Set(s); if (v === true) n.add(c.employeeId); else n.delete(c.employeeId); return n; })} />
                  {c.name}<span className="text-xs text-muted-foreground">{c.role === "admin" ? t("payroll:reviewSettings.roleAdmin") : t("payroll:reviewSettings.roleHr")}</span>
                </label>
              ))}
              {candidates.length === 0 && <span className="text-sm text-muted-foreground">{t("payroll:reviewSettings.noCandidates")}</span>}
            </div>
          ) : (
            <p className="text-sm">{settings.reviewers.length > 0 ? settings.reviewers.map((r) => r.name).join("、") : t("payroll:reviewSettings.none")}</p>
          )}
          <p className="text-xs text-muted-foreground">{t("payroll:reviewSettings.reviewersHint")}</p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1">
            <Label>{t("payroll:reviewSettings.signLabels")}</Label>
            <Input disabled={!isAdmin} value={labels} onChange={(e) => setLabels(e.target.value)} />
            <p className="text-xs text-muted-foreground">{t("payroll:reviewSettings.signLabelsHint")}</p>
          </div>
          <div className="space-y-1">
            <Label>{t("payroll:reviewSettings.companyName")}</Label>
            <Input disabled={!isAdmin} value={company} placeholder={settings.siteTitle} onChange={(e) => setCompany(e.target.value)} />
          </div>
        </div>
        {isAdmin && <Button disabled={saving} onClick={save}>{t("common:actions.save")}</Button>}
      </CardContent>
    </Card>
  );
};

export default ReviewSettingsCard;
