import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";

// 我的入口：一般員工的「部門班表」連結（管理端人員有自己的「班表管理」，不顯示）
const TeamScheduleLinkCard = () => {
  const { t } = useTranslation("schedule");
  const { user } = useAuth();
  if (user?.role !== "employee") return null;
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">{t("team.cardTitle")}</CardTitle></CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3 text-sm">
        <span>{t("team.cardBody")}</span>
        <Link to="/my/schedule" className="font-medium text-blue-600 hover:underline">{t("team.cardGo")}</Link>
      </CardContent>
    </Card>
  );
};

export default TeamScheduleLinkCard;
