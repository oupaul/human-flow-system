import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { GraduationCap } from "lucide-react";
import { StatusBadge } from "@/components/training/StatusBadge";
import { trainingApi } from "@/services/trainingApi";
import { ComplianceRow } from "@/types/training";

// 員工詳細資料（人資與管理員）：這位員工需要處理的必修訓練，連到教育訓練頁
const EmployeeTrainingLink = ({ employeeId }: { employeeId: string }) => {
  const { t } = useTranslation("training");
  const [rows, setRows] = useState<ComplianceRow[] | null>(null);
  useEffect(() => { setRows(null); trainingApi.compliance({ employeeId }).then((r) => setRows(r.rows)).catch(() => setRows([])); }, [employeeId]);
  return (
    <div className="rounded-lg border p-3">
      <div className="flex items-center justify-between">
        <h4 className="flex items-center gap-2 text-sm font-semibold"><GraduationCap className="h-4 w-4" />{t("employee.title")}</h4>
        <Link to={`/training?employeeId=${encodeURIComponent(employeeId)}&tab=records`} className="text-sm font-medium text-blue-600 hover:underline">{t("employee.manage")}</Link>
      </div>
      {rows && rows.length === 0 && <p className="mt-1 text-xs text-muted-foreground">{t("employee.none")}</p>}
      <ul className="mt-1 space-y-1 text-sm">
        {(rows ?? []).filter((r) => r.status !== "pending").slice(0, 5).map((r) => <li key={r.courseId} className="flex flex-wrap items-center gap-2"><span>{r.courseName}</span><span className="ml-auto"><StatusBadge row={r} /></span></li>)}
      </ul>
    </div>
  );
};

export default EmployeeTrainingLink;
