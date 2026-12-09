import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LeaveImportResult } from "@/types/leaveImport";
import { attendanceAccountApi } from "@/services/attendanceAccountApi";
import { toast } from "sonner";
import { useLeaveAmount } from "@/lib/leaveAmount";

interface Props {
  result: LeaveImportResult | null;
  kind?: "leave" | "overtime" | "attendance";
  balanceMode: "apply" | "none";
  busy: boolean;
  onBalanceModeChange: (mode: "apply" | "none") => void;
  onConfirm: () => void;
  onClose: () => void;
  onRefresh?: () => void; // 在預覽裡就地設定考勤帳號後，重新預覽
}

// 匯入前的預覽：顯示會新增幾筆、哪些會略過，確認後才寫入
const LeaveImportPreviewDialog = ({ result, kind = "leave", balanceMode, busy, onBalanceModeChange, onConfirm, onClose, onRefresh }: Props) => {
  const { t } = useTranslation(["reports", "common"]);
  const fmtLeave = useLeaveAmount();
  const rows: [string, string | number][] = result ? [
    [t("reports:leave.preview.total"), result.total ?? 0],
    [t("reports:leave.preview.willImport"), result.imported],
    [t("reports:leave.preview.existing"), result.existing ?? 0],
    [t("reports:leave.preview.skippedSystem"), (result.skippedSystem ?? result.skippedSystemEmployees)?.length ?? 0],
    ...(kind === "attendance" ? [[t("reports:leave.preview.skippedEdited"), result.skippedEdited ?? 0] as [string, string | number]] : []),
    [t("reports:leave.preview.skippedStatus"), Object.entries(result.skippedStatus ?? {}).map(([k, v]) => `${k} ${v}`).join("、") || 0],
    [t("reports:leave.preview.unmatchedAccounts"), result.unmatchedAccounts.join("、") || 0],
    ...(kind === "leave" ? [[t("reports:leave.preview.unmatchedTypes"), result.unmatchedTypes?.join("、") || 0] as [string, string | number]] : []),
    [t("reports:leave.preview.failed"), result.failed?.length ?? 0],
  ] : [];
  return (
    <Dialog open={!!result} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("reports:leave.preview.title")}</DialogTitle>
          <DialogDescription>{t("reports:leave.preview.description")}</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {rows.map(([k, v]) => (<div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="text-right">{v}</dd></div>))}
        </dl>
        {(result?.items?.length ?? 0) > 0 && (
          <div className="max-h-40 overflow-auto rounded-md border text-xs">
            <table className="w-full">
              <thead className="sticky top-0 bg-background text-left text-muted-foreground"><tr><th className="p-1">{t("reports:leave.preview.colPerson")}</th><th className="p-1">{t("reports:leave.preview.colLeave")}</th><th className="p-1">{t("reports:leave.preview.colDate")}</th><th className="p-1 text-right">{t("reports:leave.preview.colAmount")}</th></tr></thead>
              <tbody>
                {result!.items!.map((it, i) => (
                  <tr key={i} className="border-t">
                    <td className="p-1">{it.name ?? it.account}</td>
                    <td className="p-1">{it.leaveType}</td>
                    <td className="p-1 whitespace-nowrap">{it.startDate.slice(5)}{it.endDate !== it.startDate ? `~${it.endDate.slice(5)}` : ` ${it.startTime}-${it.endTime}`}</td>
                    <td className="p-1 text-right">{fmtLeave(it.amount, it.isHours)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(result?.suggestions?.length ?? 0) > 0 && (
          <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs">
            <p className="font-medium">{t("reports:leave.preview.suggestTitle")}</p>
            {result!.suggestions!.map((s) => (
              <div key={s.account} className="flex items-center justify-between gap-2">
                <span><span className="font-mono">{s.account}</span>（{s.key}）→ {s.employeeName ? `${s.employeeName}（${s.employeeId}）` : t(`reports:accountMap.status.${s.status}`)}{s.status === "conflict" || s.status === "ambiguous" ? `：${t(`reports:accountMap.status.${s.status}`)}` : ""}</span>
                {(s.status === "ok" || s.status === "changed") && (
                  <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={async () => {
                    try { await attendanceAccountApi.apply([{ employeeId: s.employeeId!, account: s.account }]); toast.success(t("reports:accountMap.done", { count: 1 })); onRefresh?.(); }
                    catch (error) { toast.error(t("common:common.saveFailed"), { description: error instanceof Error ? error.message : undefined }); }
                  }}>{t("reports:leave.preview.setAndRefresh")}</Button>
                )}
              </div>
            ))}
          </div>
        )}
        {kind !== "attendance" && <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={balanceMode === "none"} onCheckedChange={(v) => onBalanceModeChange(v === true ? "none" : "apply")} className="mt-0.5" />
          <span>{t("reports:leave.preview.noBalance")}<span className="block text-xs text-muted-foreground">{t("reports:leave.preview.noBalanceHint")}</span></span>
        </label>}
        {(result?.failed?.length ?? 0) > 0 && (
          <ul className="max-h-32 overflow-auto text-xs text-red-700">
            {result!.failed!.slice(0, 20).map((f, i) => <li key={i}>{f.account} {f.date}：{f.reason}</li>)}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
          <Button disabled={busy || !result || result.imported === 0} onClick={onConfirm}>{t("reports:leave.preview.confirm", { count: result?.imported ?? 0 })}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LeaveImportPreviewDialog;
