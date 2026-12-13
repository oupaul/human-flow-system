import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { payslipApi } from "@/services/payslipApi";
import { MailSettings } from "@/types/payslip";

// 薪資單 PDF 寄送：公司層級的開關與允許寄送的 email 網域（只有這些網域的信箱會收到），只有管理員能改
const PayslipMailCard = () => {
  const { t } = useTranslation(["settings", "common"]);
  const [data, setData] = useState<MailSettings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [domains, setDomains] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  const apply = (s: MailSettings) => { setData(s); setEnabled(s.enabled); setDomains(s.allowedDomains.join(", ")); setDirty(false); };
  const load = useCallback(async () => {
    try { apply(await payslipApi.mailSettings()); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined }); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    try { setBusy(true); apply(await payslipApi.saveMailSettings({ enabled, allowedDomains: domains })); toast.success(t("settings:payslipMail.saved")); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined }); }
    finally { setBusy(false); }
  };
  const addDomain = (d: string) => {
    const list = domains.split(/[\s,;，、；]+/).filter(Boolean);
    if (!list.includes(d)) { setDomains([...list, d].join(", ")); setDirty(true); }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings:payslipMail.title")}</CardTitle>
        <CardDescription>{t("settings:payslipMail.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {data && !data.smtpReady && (
          <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{t("settings:payslipMail.noSmtp")}</div>
        )}
        <div className="flex items-center gap-3">
          <Switch id="payslipMailEnabled" checked={enabled} onCheckedChange={(v) => { setEnabled(v); setDirty(true); }} />
          <Label htmlFor="payslipMailEnabled">{t("settings:payslipMail.enable")}</Label>
        </div>
        <div className="space-y-2">
          <Label htmlFor="payslipMailDomains">{t("settings:payslipMail.domains")}</Label>
          <Input id="payslipMailDomains" placeholder="example.com" value={domains} onChange={(e) => { setDomains(e.target.value); setDirty(true); }} />
          <p className="text-xs text-muted-foreground">{t("settings:payslipMail.domainsHint")}</p>
          {data && data.suggestedDomains.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">{t("settings:payslipMail.suggested")}</span>
              {data.suggestedDomains.map((s) => <Button key={s.domain} type="button" size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => addDomain(s.domain)}>{s.domain}（{s.count}）</Button>)}
            </div>
          )}
        </div>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          <li>{t("settings:payslipMail.note1")}</li>
          <li>{t("settings:payslipMail.note2")}</li>
          <li>{t("settings:payslipMail.note3")}</li>
        </ul>
        <Button onClick={save} disabled={busy || !dirty}>{t("common:actions.save")}</Button>
      </CardContent>
    </Card>
  );
};

export default PayslipMailCard;
