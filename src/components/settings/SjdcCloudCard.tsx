import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { sjdcCloudApi, SjdcSettings } from "@/services/sjdcCloudApi";

const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);

// 外勤筋斗雲 API 連線（管理員）：網址、apikey、登入帳號、密碼存在資料庫，畫面不顯示 apikey 與密碼；留空表示維持原值
const SjdcCloudCard = () => {
  const { t } = useTranslation(["settings", "common"]);
  const [data, setData] = useState<SjdcSettings | null>(null);
  const [website, setWebsite] = useState("");
  const [userid, setUserid] = useState("");
  const [apikey, setApikey] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const apply = (s: SjdcSettings) => { setData(s); setWebsite(s.website ?? ""); setUserid(s.userid ?? ""); setApikey(""); setPassword(""); };
  const load = useCallback(async () => {
    try { apply(await sjdcCloudApi.settings()); } catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    try { setBusy(true); await sjdcCloudApi.save({ website, userid, apikey, password }); toast.success(t("common:common.saveSuccess")); await load(); }
    catch (error) { toast.error(t("common:common.saveFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const test = async () => {
    try {
      setBusy(true);
      const r = await sjdcCloudApi.test();
      if (r.ok) toast.success(t("settings:sjdcCloud.testOk"));
      else toast.warning(t("settings:sjdcCloud.testReply"), { description: r.detail || undefined, duration: 10000 });
    } catch (error) { toast.error(t("settings:sjdcCloud.testFail"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings:sjdcCloud.title")}</CardTitle>
        <CardDescription>{t("settings:sjdcCloud.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="sjdcWebsite">{t("settings:sjdcCloud.website")}</Label><Input id="sjdcWebsite" placeholder="xxx.example.com" value={website} onChange={(e) => setWebsite(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="sjdcUserid">{t("settings:sjdcCloud.userid")}</Label><Input id="sjdcUserid" autoComplete="off" value={userid} onChange={(e) => setUserid(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="sjdcApikey">{t("settings:sjdcCloud.apikey")}</Label><Input id="sjdcApikey" type="password" autoComplete="new-password" placeholder={data?.hasApikey ? t("common:common.setKeepBlank") : t("common:common.unset")} value={apikey} onChange={(e) => setApikey(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="sjdcPassword">{t("settings:sjdcCloud.password")}</Label><Input id="sjdcPassword" type="password" autoComplete="new-password" placeholder={data?.hasPassword ? t("common:common.setKeepBlank") : t("common:common.unset")} value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        </div>
        <p className="text-xs text-muted-foreground">{t("settings:sjdcCloud.hint")}</p>
        <div className="flex gap-2">
          <Button disabled={busy || !website || !userid} onClick={save}>{t("settings:actions.saveSettings")}</Button>
          <Button variant="outline" disabled={busy || !data?.configured} onClick={test}>{t("settings:sjdcCloud.test")}</Button>
        </div>
      </CardContent>
    </Card>
  );
};

export default SjdcCloudCard;
