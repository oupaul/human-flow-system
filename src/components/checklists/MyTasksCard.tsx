import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ArrowRight, Check, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DueBadge } from "@/components/checklists/DueBadge";
import { checklistApi } from "@/services/checklistApi";
import { ChecklistTask } from "@/types/checklist";

// 我的入口：指派給我的到職、離職待辦（直屬主管、員工本人或被指定的人）；沒有待辦就不顯示
const MyTasksCard = () => {
  const { t } = useTranslation(["checklists", "common"]);
  const [tasks, setTasks] = useState<ChecklistTask[]>([]);
  const load = useCallback(() => { checklistApi.myTasks().then(setTasks).catch(() => setTasks([])); }, []);
  useEffect(() => { load(); }, [load]);
  if (tasks.length === 0) return null;

  const complete = async (task: ChecklistTask) => {
    try { await checklistApi.setStatus(task.id, "done"); toast.success(t("checklists:my.done")); load(); }
    catch (error) { toast.error(t("common:common.operationFailed"), { description: error instanceof Error ? error.message : undefined }); }
  };
  return (
    <Card className="border-blue-200">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base"><ListChecks className="h-5 w-5 text-blue-600" />{t("checklists:my.title")}</CardTitle>
        <CardDescription>{t("checklists:my.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {tasks.map((task) => (
            <li key={task.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <div className="min-w-[14rem] flex-1">
                <span className="font-medium">{task.title}</span>
                <span className="block text-xs text-muted-foreground">{t(`checklists:kind.${task.kind}`)} · {t("checklists:my.about", { name: task.employeeName })}{task.description ? ` · ${task.description}` : ""}</span>
              </div>
              <span className="text-xs tabular-nums text-muted-foreground">{task.dueDate}</span>
              <DueBadge task={task} ns="my" />
              {task.actionLink && <Button size="sm" variant="ghost" asChild><Link to={task.actionLink}>{t("checklists:my.go")}<ArrowRight className="ml-1 h-3 w-3" /></Link></Button>}
              <Button size="sm" variant="outline" onClick={() => complete(task)}><Check className="mr-1 h-4 w-4" />{t("checklists:my.complete")}</Button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
};

export default MyTasksCard;
