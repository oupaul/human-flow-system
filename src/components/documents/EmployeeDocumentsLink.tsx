import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { FileClock } from "lucide-react";
import { StateBadge } from "@/pages/Documents";
import { employeeDocumentApi } from "@/services/employeeDocumentApi";
import { EmployeeDocument } from "@/types/employeeDocument";

// 員工詳細資料裡的「合約與證照」摘要（人資與管理員）：列出目前有效的文件，連到管理頁
const EmployeeDocumentsLink = ({ employeeId }: { employeeId: string }) => {
  const { t } = useTranslation("documents");
  const [docs, setDocs] = useState<EmployeeDocument[] | null>(null);
  useEffect(() => { setDocs(null); employeeDocumentApi.list({ employeeId }).then(setDocs).catch(() => setDocs([])); }, [employeeId]);
  const active = (docs ?? []).filter((d) => d.state !== "done");
  return (
    <div className="rounded-lg border p-3">
      <div className="flex items-center justify-between">
        <h4 className="flex items-center gap-2 text-sm font-semibold"><FileClock className="h-4 w-4" />{t("employee.title")}</h4>
        <Link to={`/documents?employeeId=${encodeURIComponent(employeeId)}`} className="text-sm font-medium text-blue-600 hover:underline">{t("employee.manage")}</Link>
      </div>
      {docs && active.length === 0 && <p className="mt-1 text-xs text-muted-foreground">{t("employee.none")}</p>}
      <ul className="mt-1 space-y-1 text-sm">
        {active.slice(0, 5).map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-2"><span>{t(`type.${d.docType}`)}：{d.title}</span><span className="text-xs tabular-nums text-muted-foreground">{d.endDate}</span><span className="ml-auto"><StateBadge doc={d} /></span></li>
        ))}
      </ul>
    </div>
  );
};

export default EmployeeDocumentsLink;
