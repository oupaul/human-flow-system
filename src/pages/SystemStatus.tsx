import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CheckCircle2, AlertTriangle, XCircle, MinusCircle, RefreshCw, Copy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { systemStatusApi } from "@/services/systemStatusApi";
import { StatusItem, StatusLevel, SystemStatus as Status } from "@/types/systemStatus";

const GROUPS = ["core", "backup", "notify", "jobs", "integrations", "storage"] as const;
// 有問題時可以直接去處理的頁面
const FIX_LINK: Record<string, string> = {
  "backup.worker": "/settings?tab=backup", "backup.last": "/settings?tab=backup", "backup.upload": "/settings?tab=backup", "backup.disk": "/settings?tab=backup",
  "notify.channel": "/settings?tab=notify", "integration.assetSource": "/settings?tab=integrations",
};
const ICON: Record<StatusLevel, JSX.Element> = {
  ok: <CheckCircle2 className="h-5 w-5 text-green-600" />, warn: <AlertTriangle className="h-5 w-5 text-amber-500" />,
  error: <XCircle className="h-5 w-5 text-red-600" />, off: <MinusCircle className="h-5 w-5 text-slate-400" />,
};
const BADGE: Record<StatusLevel, string> = {
  ok: "border-green-300 text-green-800", warn: "border-amber-300 text-amber-800 bg-amber-50", error: "border-red-300 text-red-800 bg-red-50", off: "border-slate-300 text-slate-500",
};
const OVERALL_BOX: Record<"ok" | "warn" | "error", string> = { ok: "border-green-300 bg-green-50 text-green-900", warn: "border-amber-300 bg-amber-50 text-amber-900", error: "border-red-300 bg-red-50 text-red-900" };

// 系統狀態（管理員）：各項服務目前是否正常；每分鐘自動更新，「立即檢查」略過 30 秒的快取
const SystemStatus = () => {
  const { t } = useTranslation(["systemStatus", "common"]);
  const [data, setData] = useState<Status | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async (force = false) => {
    try { setLoading(true); setData(await systemStatusApi.get(force)); }
    catch (error) { toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined }); }
    finally { setLoading(false); }
  }, [t]);
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(); }, 60 * 1000);
    return () => clearInterval(timer);
  }, [load]);

  const ago = (minutes: number | null | undefined) => {
    if (minutes === null || minutes === undefined) return "";
    if (minutes < 1) return t("systemStatus:ago.justNow");
    if (minutes < 120) return t("systemStatus:ago.minutes", { n: minutes });
    if (minutes < 48 * 60) return t("systemStatus:ago.hours", { n: Math.round(minutes / 60) });
    return t("systemStatus:ago.days", { n: Math.round(minutes / 1440) });
  };
  const every = (minutes: number) => (minutes % 1440 === 0 ? t("systemStatus:every.days", { n: minutes / 1440 }) : minutes % 60 === 0 ? t("systemStatus:every.hours", { n: minutes / 60 }) : t("systemStatus:every.minutes", { n: minutes }));
  const duration = (seconds: number) => {
    const d = Math.floor(seconds / 86400); const h = Math.floor((seconds % 86400) / 3600); const m = Math.floor((seconds % 3600) / 60);
    return [d > 0 && t("systemStatus:dur.d", { n: d }), (d > 0 || h > 0) && t("systemStatus:dur.h", { n: h }), t("systemStatus:dur.m", { n: m })].filter(Boolean).join(" ");
  };
  const channelName = (c: unknown) => (c === "smtp" ? "Email" : c === "teams" ? "Teams" : String(c ?? ""));

  const labelOf = (i: StatusItem) => i.key.startsWith("job:") ? t(`systemStatus:jobs.${i.key.slice(4)}`, { defaultValue: i.label ?? i.key }) : t(`systemStatus:labels.${i.key}`, { defaultValue: i.key });
  const detailOf = (i: StatusItem) => {
    const base = i.key.startsWith("job:") ? "job" : i.key;
    const p = i.params as Record<string, string | number | null | undefined>;
    return t(`systemStatus:items.${base}.${i.code}`, {
      ...p, channel: channelName(p.channel), ago: ago(p.minutesAgo as number | null), every: every(Number(p.interval ?? 0)),
      error: String(p.error ?? ""), service: String(p.service ?? ""), version: String(p.version ?? ""), at: String(p.at ?? "").replace("T", " ").slice(0, 16),
      defaultValue: i.code,
    });
  };

  const monitorUrl = `${window.location.origin}/api/health/status`;
  const copy = async () => { try { await navigator.clipboard.writeText(monitorUrl); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* 沒有剪貼簿權限就讓使用者自己選取 */ } };
  const api = data?.items.find((i) => i.key === "core.api");
  const counts = data ? { error: data.items.filter((i) => i.status === "error").length, warn: data.items.filter((i) => i.status === "warn").length } : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("systemStatus:title")}</h1>
          <p className="text-sm text-muted-foreground">{t("systemStatus:description")}</p>
        </div>
        <Button variant="outline" disabled={loading} onClick={() => load(true)}><RefreshCw className={`mr-1 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{loading ? t("systemStatus:refreshing") : t("systemStatus:refresh")}</Button>
      </div>

      {data && (
        <div className={`flex flex-wrap items-center gap-3 rounded-md border p-4 ${OVERALL_BOX[data.overall]}`}>
          {data.overall === "ok" ? <CheckCircle2 className="h-6 w-6" /> : data.overall === "warn" ? <AlertTriangle className="h-6 w-6" /> : <XCircle className="h-6 w-6" />}
          <div>
            <p className="text-lg font-semibold">{t(`systemStatus:overall.${data.overall}`)}{counts && counts.error + counts.warn > 0 ? `（${[counts.error > 0 && `${t("systemStatus:status.error")} ${counts.error}`, counts.warn > 0 && `${t("systemStatus:status.warn")} ${counts.warn}`].filter(Boolean).join("、")}）` : ""}</p>
            <p className="text-xs opacity-80">{t("systemStatus:checkedAt", { at: new Date(data.checkedAt).toLocaleString() })}{api ? ` · ${t("systemStatus:startedAt", { duration: duration(Number(api.params.uptimeSeconds ?? 0)) })}` : ""}</p>
          </div>
        </div>
      )}

      {GROUPS.map((g) => {
        const items = (data?.items ?? []).filter((i) => i.group === g);
        if (items.length === 0) return null;
        return (
          <Card key={g}>
            <CardHeader className="pb-2"><CardTitle className="text-base">{t(`systemStatus:groups.${g}`)}</CardTitle></CardHeader>
            <CardContent className="divide-y p-0">
              {items.map((i) => (
                <div key={i.key} className="flex flex-wrap items-center gap-3 px-6 py-3">
                  {ICON[i.status]}
                  <div className="min-w-[12rem] flex-1">
                    <p className="text-sm font-medium">{labelOf(i)}</p>
                    <p className="text-xs text-muted-foreground">{detailOf(i)}</p>
                  </div>
                  <Badge variant="outline" className={BADGE[i.status]}>{t(`systemStatus:status.${i.status}`)}</Badge>
                  {(i.status === "error" || i.status === "warn") && FIX_LINK[i.key] && <Button asChild size="sm" variant="outline"><Link to={FIX_LINK[i.key]}>{t("systemStatus:fix")}</Link></Button>}
                </div>
              ))}
            </CardContent>
          </Card>
        );
      })}

      <Card>
        <CardHeader><CardTitle className="text-base">{t("systemStatus:alerts.title")}</CardTitle><CardDescription>{t("systemStatus:alerts.body")}</CardDescription></CardHeader>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">{t("systemStatus:external.title")}</CardTitle><CardDescription>{t("systemStatus:external.body")}</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{t("systemStatus:external.url")}</span>
          <Input readOnly className="max-w-md font-mono text-xs" value={monitorUrl} onFocus={(e) => e.target.select()} />
          <Button variant="outline" size="sm" onClick={copy}><Copy className="mr-1 h-4 w-4" />{copied ? t("systemStatus:external.copied") : t("systemStatus:external.copy")}</Button>
        </CardContent>
      </Card>
    </div>
  );
};

export default SystemStatus;
