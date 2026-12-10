import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { attendanceConfirmApi } from "@/services/attendanceConfirmApi";
import { ConfirmMonthDetail } from "@/types/attendanceConfirm";

const previousMonth = () => {
  const d = new Date(new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }).slice(0, 7) + "-01T00:00:00");
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

// 我的入口上的提醒：上個月的考勤還沒確認時顯示，點進去到「我的考勤」說明並確認
const AttendanceConfirmCard = () => {
  const { t } = useTranslation("reports");
  const { user } = useAuth();
  const month = previousMonth();
  const [detail, setDetail] = useState<ConfirmMonthDetail | null>(null);
  useEffect(() => { attendanceConfirmApi.mine(month).then(setDetail).catch(() => setDetail(null)); }, [month]);
  if (!detail || detail.days.length === 0) return null;
  const to = user?.role === "employee" ? "/my/attendance" : "/my-attendance";
  return (
    <Card className={detail.status === "open" ? "border-amber-300" : ""}>
      <CardHeader className="pb-2"><CardTitle className="text-base">{t("attendanceConfirm.cardTitle", { month })}</CardTitle></CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3 text-sm">
        {detail.status === "open" ? <Badge variant="outline" className="border-amber-400 text-amber-700">{t("attendanceConfirm.statusOpen")}</Badge>
          : detail.status === "confirmed" ? <Badge variant="secondary">{t("attendanceConfirm.statusConfirmed")}</Badge> : <Badge>{t("attendanceConfirm.statusVerified")}</Badge>}
        <span>{t("attendanceConfirm.summary", { abnormal: detail.abnormalDays, todo: detail.unexplained })}</span>
        <span className="text-muted-foreground">{t("attendanceConfirm.deadline", { date: detail.deadline })}</span>
        <Link to={to} className="font-medium text-blue-600 hover:underline">{t("attendanceConfirm.goConfirm")}</Link>
      </CardContent>
    </Card>
  );
};

export default AttendanceConfirmCard;
