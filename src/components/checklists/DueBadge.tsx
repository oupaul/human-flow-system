import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { ChecklistTask } from "@/types/checklist";

// 待辦的期限標示：逾期紅、今天或 7 天內橘、其餘灰；已處理的不標
export const DueBadge = ({ task, ns = "runs" }: { task: Pick<ChecklistTask, "status" | "overdueDays">; ns?: "runs" | "my" }) => {
  const { t } = useTranslation("checklists");
  if (task.status !== "open") return null;
  const d = task.overdueDays;
  if (d > 0) return <Badge variant="destructive">{t(`${ns}.overdue${ns === "runs" ? "Days" : ""}`, { days: d })}</Badge>;
  if (d === 0) return <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-800">{t(`${ns}.dueToday`)}</Badge>;
  if (d >= -7) return <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-800">{t(`${ns}.dueIn`, { days: -d })}</Badge>;
  return <span className="text-xs text-muted-foreground">{t(`${ns}.dueIn`, { days: -d })}</span>;
};
