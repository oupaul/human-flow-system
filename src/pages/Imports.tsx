import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FileDown, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import LeaveImportPreviewDialog from "@/components/LeaveImportPreviewDialog";
import DoorImportPanel from "@/components/imports/DoorImportPanel";
import GenericImportPanel from "@/components/imports/GenericImportPanel";
import SjdcCloudPanel from "@/components/imports/SjdcCloudPanel";
import ImportBatchesCard from "@/components/imports/ImportBatchesCard";
import { Link } from "react-router-dom";
import { attendanceAccountApi } from "@/services/attendanceAccountApi";
import { useLeaveImport } from "@/hooks/useLeaveImport";
import { attendanceApi } from "@/services/attendanceApi";
import { leaveImportApi } from "@/services/leaveImportApi";
import { LeaveImportResult } from "@/types/leaveImport";

const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = filename; link.click();
  URL.revokeObjectURL(url);
};
const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);

// 資料匯入：外部打卡系統（外勤筋斗雲）的請假、考勤、加班。每種都先預覽、確認後才寫入，並留下匯入紀錄
const Imports = () => {
  const { t } = useTranslation(["reports", "common"]);
  const [logTick, setLogTick] = useState(0);
  const [missingAccounts, setMissingAccounts] = useState(0);
  useEffect(() => { attendanceAccountApi.missing().then((m) => setMissingAccounts(m.count)).catch(() => setMissingAccounts(0)); }, []);
  const loadLogs = useCallback(() => setLogTick((n) => n + 1), []);

  // 請假與加班
  const leave = useLeaveImport(loadLogs, "leave");
  const overtime = useLeaveImport(loadLogs, "overtime");
  const [leaveFile, setLeaveFile] = useState<File | null>(null);
  const [overtimeFile, setOvertimeFile] = useState<File | null>(null);
  const [leavePreview, setLeavePreview] = useState<LeaveImportResult | null>(null);
  const [overtimePreview, setOvertimePreview] = useState<LeaveImportResult | null>(null);
  const [leaveMode, setLeaveMode] = useState<"apply" | "none">("apply");
  const [overtimeMode, setOvertimeMode] = useState<"apply" | "none">("apply");

  // 考勤
  const [attendanceFile, setAttendanceFile] = useState<File | null>(null);
  const [attendanceYear, setAttendanceYear] = useState(new Date().getFullYear());
  const [attendancePreview, setAttendancePreview] = useState<LeaveImportResult | null>(null);
  const [attendanceBusy, setAttendanceBusy] = useState(false);

  const previewAttendance = async () => {
    if (!attendanceFile) return;
    try {
      setAttendanceBusy(true);
      setAttendancePreview((await attendanceApi.importAttendance(attendanceFile, attendanceYear, true)) as LeaveImportResult);
    } catch (error) {
      toast.error(t("reports:attendance.toasts.importFailed"), { description: errorText(error) });
    } finally {
      setAttendanceBusy(false);
    }
  };
  const confirmAttendance = async () => {
    if (!attendanceFile) return;
    try {
      setAttendanceBusy(true);
      const result = await attendanceApi.importAttendance(attendanceFile, attendanceYear);
      toast.success(t("reports:attendance.toasts.importSuccess", { count: result.imported }));
      setAttendancePreview(null); setAttendanceFile(null); loadLogs();
    } catch (error) {
      toast.error(t("reports:attendance.toasts.importFailed"), { description: errorText(error) });
    } finally {
      setAttendanceBusy(false);
    }
  };

  const confirmOf = (hook: ReturnType<typeof useLeaveImport>, file: File | null, mode: "apply" | "none", reset: () => void) => async () => {
    if (!file) return;
    if (await hook.importFile(file, mode)) reset();
  };

  const fileInput = (id: string, onFile: (f: File | null) => void) => (
    <div className="space-y-2">
      <Label htmlFor={id}>{t("reports:leave.fileLabel")}</Label>
      <Input id={id} type="file" accept=".xls,.xlsx" className="w-64" onChange={(e) => onFile(e.target.files?.[0] || null)} />
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{t("reports:imports.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("reports:imports.description")}</p>
      </div>

      {missingAccounts > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {t("reports:imports.missingAccounts", { count: missingAccounts })}{" "}
          <Link className="font-medium underline" to="/employees?mapAccounts=1">{t("reports:imports.goSetAccounts")}</Link>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("reports:imports.step1")} {t("reports:leave.importTitle")}</CardTitle>
          <CardDescription>{t("reports:leave.importDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-end gap-4">
            {fileInput("leaveImportFile", setLeaveFile)}
            <Button disabled={!leaveFile || leave.isImporting} onClick={async () => leaveFile && setLeavePreview(await leave.preview(leaveFile, leaveMode))}>
              <Upload className="mr-2 h-4 w-4" />{leave.isImporting ? t("reports:leave.importing") : t("reports:leave.previewButton")}
            </Button>
            <Button variant="outline" onClick={async () => downloadBlob(await leaveImportApi.downloadImportTemplate(), "leave-import-template.xlsx")}>
              <FileDown className="mr-2 h-4 w-4" />{t("reports:leave.downloadTemplate")}
            </Button>
          </div>
          <LeaveImportPreviewDialog result={leavePreview} balanceMode={leaveMode} busy={leave.isImporting} onBalanceModeChange={setLeaveMode}
            onConfirm={confirmOf(leave, leaveFile, leaveMode, () => { setLeavePreview(null); setLeaveFile(null); })} onClose={() => setLeavePreview(null)}
            onRefresh={async () => leaveFile && setLeavePreview(await leave.preview(leaveFile, leaveMode))} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("reports:imports.step2")} {t("reports:attendance.importTitle")}</CardTitle>
          <CardDescription>{t("reports:attendance.importDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-2">
              <Label htmlFor="attendanceImportYear">{t("reports:attendance.yearLabel")}</Label>
              <Input id="attendanceImportYear" type="number" className="w-28" value={attendanceYear} onChange={(e) => setAttendanceYear(Number(e.target.value))} />
            </div>
            {fileInput("attendanceImportFile", setAttendanceFile)}
            <Button disabled={!attendanceFile || attendanceBusy} onClick={previewAttendance}>
              <Upload className="mr-2 h-4 w-4" />{attendanceBusy ? t("reports:attendance.importing") : t("reports:leave.previewButton")}
            </Button>
            <Button variant="outline" onClick={async () => downloadBlob(await attendanceApi.downloadImportTemplate(), "attendance-import-template.xlsx")}>
              <FileDown className="mr-2 h-4 w-4" />{t("reports:attendance.downloadTemplate")}
            </Button>
            <Button variant="outline" onClick={async () => downloadBlob(await attendanceApi.downloadDetailTemplate(), "attendance-detail-import-template.xlsx")}>
              <FileDown className="mr-2 h-4 w-4" />{t("reports:attendance.downloadDetailTemplate")}
            </Button>
          </div>
          <LeaveImportPreviewDialog kind="attendance" result={attendancePreview} balanceMode="apply" busy={attendanceBusy} onBalanceModeChange={() => undefined}
            onConfirm={confirmAttendance} onClose={() => setAttendancePreview(null)} onRefresh={previewAttendance} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("reports:imports.step3")} {t("reports:overtime.importTitle")}</CardTitle>
          <CardDescription>{t("reports:overtime.importDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-end gap-4">
            {fileInput("overtimeImportFile", setOvertimeFile)}
            <Button disabled={!overtimeFile || overtime.isImporting} onClick={async () => overtimeFile && setOvertimePreview(await overtime.preview(overtimeFile, overtimeMode))}>
              <Upload className="mr-2 h-4 w-4" />{overtime.isImporting ? t("reports:leave.importing") : t("reports:leave.previewButton")}
            </Button>
          </div>
          <LeaveImportPreviewDialog kind="overtime" result={overtimePreview} balanceMode={overtimeMode} busy={overtime.isImporting} onBalanceModeChange={setOvertimeMode}
            onConfirm={confirmOf(overtime, overtimeFile, overtimeMode, () => { setOvertimePreview(null); setOvertimeFile(null); })} onClose={() => setOvertimePreview(null)}
            onRefresh={async () => overtimeFile && setOvertimePreview(await overtime.preview(overtimeFile, overtimeMode))} />
        </CardContent>
      </Card>

      <SjdcCloudPanel onDone={loadLogs} />

      <DoorImportPanel onDone={loadLogs} />

      <GenericImportPanel onDone={loadLogs} />

      <ImportBatchesCard refreshKey={logTick} />
    </div>
  );
};

export default Imports;
