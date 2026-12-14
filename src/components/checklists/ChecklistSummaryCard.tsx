import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ListChecks } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DueBadge } from "@/components/checklists/DueBadge";
import { checklistApi } from "@/services/checklistApi";
import { ChecklistSummary } from "@/types/checklist";

// 儀表板（人資與管理員）：逾期或 7 天內到期的到離職待辦；沒有就不佔版面
const ChecklistSummaryCard = () => {
  const { t } = useTranslation("checklists");
  const [summary, setSummary] = useState<ChecklistSummary | null>(null);
  useEffect(() => { checklistApi.summary().then(setSummary).catch(() => setSummary(null)); }, []);
  if (!summary || summary.overdue + summary.soon === 0) return null;
  return (
    <Card className="border-blue-200">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base"><ListChecks className="h-5 w-5 text-blue-600" />{t("card.title")}
          {summary.overdue > 0 && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700">{t("card.overdue", { count: summary.overdue })}</span>}
          {summary.soon > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">{t("card.soon", { count: summary.soon })}</span>}
        </CardTitle>
        <Link to="/checklists" className="text-sm font-medium text-blue-600 hover:underline">{t("card.all")}</Link>
      </CardHeader>
      <CardContent>
        <ul className="divide-y text-sm">
          {summary.items.map((task) => (
            <li key={task.id}>
              <Link to="/checklists" className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 hover:bg-muted/40">
                <span className="font-medium">{task.employeeName}</span>
                <span className="text-muted-foreground">{t(`kind.${task.kind}`)}：{task.title}</span>
                <span className="text-xs text-muted-foreground">{task.assigneeType === "hr" ? t("assignee.hr") : task.assigneeName}</span>
                <span className="ml-auto"><DueBadge task={task} /></span>
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
};

export default ChecklistSummaryCard;
