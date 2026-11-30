import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";

type Props =
  | { employeeId: string; entityType?: never; entityId?: never; label?: boolean }
  | { employeeId?: never; entityType: string; entityId: string | number; label?: boolean };

// 從資料本身跳到它的操作歷程（只有 admin 看得到操作紀錄）
const HistoryLink = ({ employeeId, entityType, entityId, label }: Props) => {
  const { t } = useTranslation("audit");
  const { user } = useAuth();
  if (user?.role !== "admin") return null;
  const query = new URLSearchParams(employeeId ? { employeeId } : { entityType: entityType!, entityId: String(entityId) });
  return (
    <Button asChild variant={label ? "outline" : "ghost"} size={label ? "default" : "icon"} title={t("history.button")}>
      <Link to={`/audit-logs?${query}`} aria-label={t("history.button")}>
        <History className={label ? "mr-2 h-4 w-4" : "h-4 w-4"} />
        {label && t("history.button")}
      </Link>
    </Button>
  );
};

export default HistoryLink;
