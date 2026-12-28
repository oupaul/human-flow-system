import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { reloadLoginMode } from "@/hooks/useLoginMode";
import { apiFetch } from "@/lib/apiClient";

interface LoginSettings { ssoOnly: boolean; ssoAvailable: boolean; providers: { microsoft: boolean; google: boolean } }
const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);

// 登入方式（管理員）：僅單一登入＝一般帳號不用密碼（隱藏重設與修改密碼），管理員保留密碼登入當備援
const LoginModeCard = () => {
  const { t } = useTranslation(["settings", "common"]);
  const [data, setData] = useState<LoginSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setData(await apiFetch<LoginSettings>("/settings/login")); } catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const change = async (ssoOnly: boolean) => {
    try {
      setBusy(true);
      await apiFetch("/settings/login", { method: "PUT", body: JSON.stringify({ ssoOnly }) });
      toast.success(t("common:common.saveSuccess"));
      await load(); await reloadLoginMode();
    } catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings:loginMode.title")}</CardTitle>
        <CardDescription>{t("settings:loginMode.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={!!data?.ssoOnly} disabled={busy || !data || (!data.ssoAvailable && !data.ssoOnly)} onCheckedChange={change} />
          {t("settings:loginMode.ssoOnly")}
        </label>
        {data && !data.ssoAvailable && <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{t("settings:loginMode.noSso")}</p>}
        {data?.ssoAvailable && <p className="text-xs text-muted-foreground">{t("settings:loginMode.providers", { list: [data.providers.microsoft ? "Microsoft" : "", data.providers.google ? "Google" : ""].filter(Boolean).join("、") })}</p>}
        <p className="text-xs text-muted-foreground">{t("settings:loginMode.effect")}</p>
      </CardContent>
    </Card>
  );
};

export default LoginModeCard;
