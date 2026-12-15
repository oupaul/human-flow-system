import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { ComplianceRow } from "@/types/training";

// 必修達成狀態標籤：過期紅、尚未完成紅、快到期橘、寬限中灰、有效綠
export const StatusBadge = ({ row }: { row: Pick<ComplianceRow, "status" | "daysLeft" | "dueDate"> }) => {
  const { t } = useTranslation("training");
  const d = row.daysLeft ?? 0;
  switch (row.status) {
    case "expired": return <Badge variant="destructive">{t("compliance.badge.expired", { days: Math.abs(d) })}</Badge>;
    case "missing": return row.dueDate && row.daysLeft !== null ? <Badge variant="destructive">{t("compliance.badge.missingDue", { days: Math.abs(d) })}</Badge> : <Badge variant="destructive">{t("compliance.badge.missing")}</Badge>;
    case "expiring": return <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-800">{t("compliance.badge.expiring", { days: d })}</Badge>;
    case "pending": return <Badge variant="outline">{t("compliance.badge.pending", { days: d })}</Badge>;
    default: return <Badge variant="outline" className="border-green-300 bg-green-50 text-green-800">{t("compliance.badge.ok")}</Badge>;
  }
};
