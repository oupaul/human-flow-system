import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, ExternalLink, Package, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { assetSourceApi, AssetHoldings } from "@/services/assetSourceApi";

// 「借用中的設備」：資產來源（庫存系統）查到的這位同仁還沒歸還的設備。沒有設定資產來源時整塊不顯示；
// 查不到只提示「暫時查不到」，不擋任何流程。離職清單（強調提醒歸還）與員工詳細資料共用
const EmployeeAssetsPanel = ({ employeeId, offboarding = false, onLoaded }: { employeeId: string; offboarding?: boolean; onLoaded?: (h: AssetHoldings) => void }) => {
  const { t } = useTranslation("employees");
  const [data, setData] = useState<AssetHoldings | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    try { setLoading(true); const h = await assetSourceApi.holdings(employeeId); setData(h); onLoaded?.(h); }
    catch { setData({ enabled: true, error: t("assets.errorHint") }); }
    finally { setLoading(false); }
  }, [employeeId, onLoaded, t]);
  useEffect(() => { load(); }, [load]);

  if (!data || !data.enabled) return null;
  const items = data.items ?? [];
  const warn = offboarding && items.length > 0;
  return (
    <div className={`rounded-lg border p-3 text-sm ${warn ? "border-amber-300 bg-amber-50/60" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="flex items-center gap-2 font-semibold"><Package className="h-4 w-4" />{t("assets.title")}</h4>
        {!data.error && items.length > 0 && <Badge variant="secondary">{t("assets.count", { count: items.length })}</Badge>}
        {!!data.overdueCount && <Badge variant="destructive">{t("assets.overdue", { count: data.overdueCount })}</Badge>}
        <span className="ml-auto flex items-center gap-1">
          {data.baseUrl && <Button size="sm" variant="ghost" asChild><a href={`${data.baseUrl}/loans`} target="_blank" rel="noreferrer">{t("assets.open")}<ExternalLink className="ml-1 h-3 w-3" /></a></Button>}
          <Button size="icon" variant="ghost" title={t("assets.refresh")} disabled={loading} onClick={load}><RefreshCw className="h-4 w-4" /></Button>
        </span>
      </div>
      {data.error ? (
        <p className="mt-2 flex items-start gap-1 text-xs text-muted-foreground"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{t("assets.error", { error: data.error })}<br />{t("assets.errorHint")}</p>
      ) : items.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">{t("assets.none")}</p>
      ) : (
        <>
          {warn && <p className="mt-2 text-xs text-amber-800">{t("assets.returnHint")}</p>}
          <ul className="mt-2 divide-y">
            {items.map((i, index) => (
              <li key={index} className="flex flex-wrap items-baseline gap-x-3 py-1">
                <span className="font-medium">{t("assets.item", { name: i.partName, code: i.partNumber, qty: i.quantity })}</span>
                {i.outDate && <span className="text-xs text-muted-foreground">{t("assets.out", { date: i.outDate })}</span>}
                <span className={`text-xs ${i.overdue ? "font-medium text-red-600" : "text-muted-foreground"}`}>{i.dueDate ? t("assets.due", { date: i.dueDate }) : t("assets.noDue")}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
};

export default EmployeeAssetsPanel;
