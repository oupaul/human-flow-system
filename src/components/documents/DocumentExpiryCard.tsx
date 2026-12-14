import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { FileClock } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StateBadge } from "@/pages/Documents";
import { employeeDocumentApi } from "@/services/employeeDocumentApi";
import { DocumentSummary } from "@/types/employeeDocument";

// 儀表板（人資與管理員）：已逾期與提醒期內的合約與證照，點了直接到該員工的文件。沒有需要處理的就不佔版面
const DocumentExpiryCard = () => {
  const { t } = useTranslation("documents");
  const [summary, setSummary] = useState<DocumentSummary | null>(null);
  useEffect(() => { employeeDocumentApi.summary().then(setSummary).catch(() => setSummary(null)); }, []);
  if (!summary || summary.expired + summary.soon === 0) return null;
  return (
    <Card className="border-amber-300">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="flex items-center gap-2 text-base"><FileClock className="h-5 w-5 text-amber-600" />{t("card.title")}
          {summary.expired > 0 && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700">{t("summary.expired", { count: summary.expired })}</span>}
          {summary.soon > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">{t("summary.soon", { count: summary.soon })}</span>}
        </CardTitle>
        <Link to="/documents?state=attention" className="text-sm font-medium text-blue-600 hover:underline">{t("card.all")}</Link>
      </CardHeader>
      <CardContent>
        <ul className="divide-y text-sm">
          {summary.items.map((d) => (
            <li key={d.id}>
              <Link to={`/documents?employeeId=${encodeURIComponent(d.employeeId)}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 hover:bg-muted/40">
                <span className="font-medium">{d.employeeName}</span>
                <span className="text-muted-foreground">{t(`type.${d.docType}`)}：{d.title}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{d.endDate}</span>
                <span className="ml-auto"><StateBadge doc={d} /></span>
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
};

export default DocumentExpiryCard;
