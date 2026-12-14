import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { assetSourceApi, AssetSettings } from "@/services/assetSourceApi";

const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);

// 資產來源：離職清單與員工資料查「借用中的設備」的外部系統（目前是庫存系統的唯讀 API）。只有管理員能改；金鑰加密保存、不顯示
const AssetSourceCard = () => {
  const { t } = useTranslation(["settings", "common"]);
  const [data, setData] = useState<AssetSettings | null>(null);
  const [mode, setMode] = useState<"none" | "http">("none");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);

  const apply = (s: AssetSettings) => { setData(s); setMode(s.mode); setBaseUrl(s.baseUrl); setApiKey(""); };
  const load = useCallback(async () => {
    try { apply(await assetSourceApi.settings()); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: errorText(error) }); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    try { setBusy(true); apply(await assetSourceApi.save({ mode, baseUrl, apiKey })); toast.success(t("settings:assetSource.saved")); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const test = async () => {
    try { setBusy(true); const r = await assetSourceApi.test(); toast.success(t("settings:assetSource.testOk", { service: r.service, version: r.version })); }
    catch (error) { toast.error(t("settings:assetSource.testFail"), { description: errorText(error) }); }
    finally { setBusy(false); }
  };
  const dirty = !!data && (mode !== data.mode || baseUrl !== data.baseUrl || apiKey !== "");

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings:assetSource.title")}</CardTitle>
        <CardDescription>{t("settings:assetSource.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="max-w-xs space-y-1">
          <Label>{t("settings:assetSource.mode")}</Label>
          <Select value={mode} onValueChange={(v) => setMode(v as "none" | "http")}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("settings:assetSource.modeNone")}</SelectItem>
              <SelectItem value="http">{t("settings:assetSource.modeHttp")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {mode === "none" ? <p className="text-sm text-muted-foreground">{t("settings:assetSource.noneNote")}</p> : (
          <>
            <div className="max-w-xl space-y-1">
              <Label>{t("settings:assetSource.baseUrl")}</Label>
              <Input value={baseUrl} placeholder="http://10.0.0.5:5000" onChange={(e) => setBaseUrl(e.target.value)} />
              <p className="text-xs text-muted-foreground">{t("settings:assetSource.baseUrlHint")}</p>
            </div>
            <div className="max-w-xl space-y-1">
              <Label>{t("settings:assetSource.apiKey")}</Label>
              <Input type="password" autoComplete="new-password" value={apiKey} placeholder={data?.hasKey ? t("settings:assetSource.apiKeySaved") : t("settings:assetSource.apiKeyPlaceholder")} onChange={(e) => setApiKey(e.target.value)} />
              <p className="text-xs text-muted-foreground">{t("settings:assetSource.apiKeyHint")}</p>
            </div>
            <p className="rounded-md bg-muted/40 p-3 text-xs text-muted-foreground">{t("settings:assetSource.guide")}</p>
          </>
        )}
        <div className="flex gap-2">
          <Button disabled={busy || !dirty} onClick={save}>{t("settings:assetSource.save")}</Button>
          {data?.enabled && !dirty && <Button variant="outline" disabled={busy} onClick={test}>{t("settings:assetSource.test")}</Button>}
        </div>
      </CardContent>
    </Card>
  );
};

export default AssetSourceCard;
