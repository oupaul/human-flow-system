import { useTranslation } from "react-i18next";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

// 管理員在「權限對照表」收回整個功能時，直接開網址會看到這個說明（後端也會擋下，不會有資料）
const RevokedNotice = () => {
  const { t } = useTranslation("common");
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("permission.revokedTitle")}</CardTitle>
        <CardDescription>{t("permission.revokedBody")}</CardDescription>
      </CardHeader>
      <CardContent />
    </Card>
  );
};

export default RevokedNotice;
