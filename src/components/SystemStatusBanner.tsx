import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { XCircle, AlertTriangle } from "lucide-react";
import { systemStatusApi } from "@/services/systemStatusApi";
import { SystemStatusSummary } from "@/types/systemStatus";

// 管理員儀表板頂端：系統有異常（紅）或需要注意（黃）才顯示，全部正常時什麼都不出現；點了到系統狀態頁
const SystemStatusBanner = () => {
  const { t } = useTranslation("systemStatus");
  const [s, setS] = useState<SystemStatusSummary | null>(null);
  useEffect(() => {
    const load = () => systemStatusApi.summary().then(setS).catch(() => setS(null));
    load();
    const timer = setInterval(load, 2 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);
  if (!s || s.overall === "ok") return null;
  const error = s.overall === "error";
  const count = error ? s.errorCount : s.warnCount;
  return (
    <Link to="/system-status" className={`flex flex-wrap items-center gap-3 rounded-md border p-4 text-sm hover:opacity-90 ${error ? "border-red-300 bg-red-50 text-red-900" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
      {error ? <XCircle className="h-5 w-5 shrink-0" /> : <AlertTriangle className="h-5 w-5 shrink-0" />}
      <span className="font-semibold">{t(error ? "banner.error" : "banner.warn", { count })}</span>
      <span className="ml-auto font-medium underline">{t("banner.go")}</span>
    </Link>
  );
};

export default SystemStatusBanner;
