import RevokedNotice from "@/components/RevokedNotice";
import { usePermissions } from "@/hooks/usePermissions";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import ComplianceTab from "@/components/training/ComplianceTab";
import CoursesTab from "@/components/training/CoursesTab";
import RecordsTab from "@/components/training/RecordsTab";
import SessionDialog, { SessionPreset } from "@/components/training/SessionDialog";
import { departmentApi } from "@/services/departmentApi";
import { employeeApi } from "@/services/employeeApi";
import { trainingApi } from "@/services/trainingApi";
import { TrainingCourse } from "@/types/training";
import { Employee } from "@/types/employee";

// 教育訓練（人資與管理員）：必修達成與到期、上課紀錄、課程目錄
const TrainingPage = () => {
  const { t } = useTranslation(["training", "common"]);
  const [params, setParams] = useSearchParams();
  const tab = ["records", "courses"].includes(params.get("tab") ?? "") ? (params.get("tab") as string) : "compliance";
  const [courses, setCourses] = useState<TrainingCourse[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [session, setSession] = useState<SessionPreset | null>(null);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const employeeFilter = params.get("employeeId") ?? undefined;

  const loadCourses = useCallback(async () => {
    try { setCourses(await trainingApi.courses()); } catch (error) { toast.error(t("common:common.loadFailed"), { description: error instanceof Error ? error.message : undefined }); }
  }, [t]);
  useEffect(() => { loadCourses(); employeeApi.getEmployees().then(setEmployees).catch(() => setEmployees([])); departmentApi.getDepartments().then((d) => setDepartments(d.map((x) => x.name))).catch(() => setDepartments([])); }, [loadCourses]);

  const changed = () => { setRefreshKey((k) => k + 1); loadCourses(); };
  const openSession = (preset: SessionPreset | null) => { setSession(preset); setSessionOpen(true); };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <h1 className="text-2xl font-bold tracking-tight">{t("training:title")}</h1>
          <p className="text-sm text-muted-foreground">{t("training:description")}</p>
        </div>
        <Button variant="outline" asChild><Link to="/imports">{t("training:importLink")}</Link></Button>
      </div>
      <Tabs value={tab} onValueChange={(v) => { params.set("tab", v); setParams(params, { replace: true }); }}>
        <TabsList>
          <TabsTrigger value="compliance">{t("training:tabs.compliance")}</TabsTrigger>
          <TabsTrigger value="records">{t("training:tabs.records")}</TabsTrigger>
          <TabsTrigger value="courses">{t("training:tabs.courses")}</TabsTrigger>
        </TabsList>
        <TabsContent value="compliance"><ComplianceTab courses={courses} departments={departments} refreshKey={refreshKey} onlyEmployee={employeeFilter} onRecord={(courseId, employeeId) => openSession({ courseId, employeeIds: [employeeId] })} /></TabsContent>
        <TabsContent value="records"><RecordsTab courses={courses} refreshKey={refreshKey} employeeId={employeeFilter} onAdd={() => openSession(null)} onChanged={changed} /></TabsContent>
        <TabsContent value="courses"><CoursesTab courses={courses} departments={departments} onChanged={changed} /></TabsContent>
      </Tabs>
      <SessionDialog open={sessionOpen} preset={session} courses={courses} employees={employees} departments={departments} onClose={() => setSessionOpen(false)} onSaved={changed} />
    </div>
  );
};

// 管理員收回「教育訓練」時只顯示說明（選單已隱藏，這是直接開網址的情況）
const Training = () => (usePermissions().can("people.training") ? <TrainingPage /> : <RevokedNotice />);

export default Training;
