import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, GraduationCap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/training/StatusBadge";
import { trainingApi } from "@/services/trainingApi";
import { MyTrainings } from "@/types/training";

// 我的入口：自己的教育訓練（今年時數、需要完成的必修、最近的紀錄與證書）；沒有紀錄也沒有必修時不顯示
const MyTrainingCard = () => {
  const { t } = useTranslation("training");
  const [data, setData] = useState<MyTrainings | null>(null);
  useEffect(() => { trainingApi.mine().then(setData).catch(() => setData(null)); }, []);
  if (!data || (data.records.length === 0 && data.outstanding.length === 0)) return null;
  const download = async (id: number) => { try { window.open(URL.createObjectURL(await trainingApi.download(id)), "_blank"); } catch { /* 沒有檔案或權限不足時忽略 */ } };
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base"><GraduationCap className="h-5 w-5 text-violet-600" />{t("my.title")}
          <span className="text-xs font-normal text-muted-foreground">{t("my.yearHours", { hours: data.yearHours })}</span></CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {data.outstanding.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-semibold text-muted-foreground">{t("my.outstanding")}</p>
            <ul className="divide-y">
              {data.outstanding.map((r) => <li key={r.courseId} className="flex flex-wrap items-center gap-2 py-1"><span className="font-medium">{r.courseName}</span><StatusBadge row={r} />{r.dueDate && <span className="text-xs text-muted-foreground">{r.dueDate}</span>}</li>)}
            </ul>
            <p className="mt-1 text-xs text-muted-foreground">{t("my.contact")}</p>
          </div>
        )}
        {data.records.length === 0 ? <p className="text-xs text-muted-foreground">{t("my.none")}</p> : (
          <ul className="divide-y">
            {data.records.slice(0, 8).map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline gap-x-3 py-1">
                <span className="text-xs tabular-nums text-muted-foreground">{r.completedDate}</span><span className="font-medium">{r.courseName}</span>
                <span className="text-xs text-muted-foreground">{t("my.hours", { hours: r.hours })} · {t(`result.${r.result}`)}</span>
                {r.expiryDate && <span className="text-xs text-muted-foreground">{t("my.expiry", { date: r.expiryDate })}</span>}
                {r.hasAttachment && <Button size="sm" variant="ghost" className="ml-auto h-6" onClick={() => download(r.id)}><Download className="mr-1 h-3 w-3" />{t("my.certificate")}</Button>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
};

export default MyTrainingCard;
