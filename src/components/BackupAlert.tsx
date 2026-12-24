import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { apiFetch } from "@/lib/apiClient";

interface Summary { state: "ok" | "warn" | "down"; problems: string[]; staleHours?: number }

// 管理員畫面頂端的備份警示：備份有問題（超過 36 小時沒成功、備份服務沒在跑）才顯示，正常時什麼都不出現
const BackupAlert = () => {
  const { t } = useTranslation("settings");
  const [summary, setSummary] = useState<Summary | null>(null);
  useEffect(() => {
    const load = () => apiFetch<Summary>("/settings/backup/summary").then(setSummary).catch(() => setSummary(null));
    load();
    const timer = setInterval(load, 10 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);
  if (!summary || summary.state === "ok") return null;
  return (
    <div className={`mb-4 flex flex-wrap items-center gap-3 rounded-md border p-3 text-sm ${summary.state === "down" ? "border-red-300 bg-red-50 text-red-900" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
      <AlertTriangle className="h-4 w-4 shrink-0" />
      <span className="font-medium">{t("backup.alert.title")}</span>
      <span>{summary.problems.map((p) => t(`backup.history.problem.${p}`, { hours: 36 })).join("；")}</span>
      <Link to="/settings?tab=backup" className="ml-auto font-medium underline">{t("backup.alert.go")}</Link>
    </div>
  );
};

export default BackupAlert;
