import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { GraduationCap } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/training/StatusBadge";
import { trainingApi } from "@/services/trainingApi";
import { ComplianceSummary } from "@/types/training";

// 儀表板（人資與管理員）：過期、必修尚未完成、快到期的教育訓練；沒有需要處理的就不佔版面
const TrainingSummaryCard = () => {
  const { t } = useTranslation("training");
  const [s, setS] = useState<ComplianceSummary | null>(null);
  useEffect(() => { trainingApi.summary().then(setS).catch(() => setS(null)); }, []);
  if (!s || s.expired + s.missing + s.expiring === 0) return null;
  return (
    <Card className="border-violet-200">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base"><GraduationCap className="h-5 w-5 text-violet-600" />{t("card.title")}
          {s.expired > 0 && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700">{t("card.expired", { count: s.expired })}</span>}
          {s.missing > 0 && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700">{t("card.missing", { count: s.missing })}</span>}
          {s.expiring > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">{t("card.expiring", { count: s.expiring })}</span>}
        </CardTitle>
        <Link to="/training" className="text-sm font-medium text-blue-600 hover:underline">{t("card.all")}</Link>
      </CardHeader>
      <CardContent>
        <ul className="divide-y text-sm">
          {s.items.map((r) => (
            <li key={`${r.courseId}-${r.employeeId}`}>
              <Link to={`/training?employeeId=${encodeURIComponent(r.employeeId)}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 hover:bg-muted/40">
                <span className="font-medium">{r.employeeName}</span><span className="text-muted-foreground">{r.courseName}</span><span className="ml-auto"><StatusBadge row={r} /></span>
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
};

export default TrainingSummaryCard;
