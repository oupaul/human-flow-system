import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LeaveImportResult } from "@/types/leaveImport";

interface Props {
  result: LeaveImportResult | null;
  kind?: "leave" | "overtime" | "attendance";
  balanceMode: "apply" | "none";
  busy: boolean;
  onBalanceModeChange: (mode: "apply" | "none") => void;
  onConfirm: () => void;
  onClose: () => void;
}

// 匯入前的預覽：顯示會新增幾筆、哪些會略過，確認後才寫入
const LeaveImportPreviewDialog = ({ result, kind = "leave", balanceMode, busy, onBalanceModeChange, onConfirm, onClose }: Props) => {
  const { t } = useTranslation(["reports", "common"]);
  const rows: [string, string | number][] = result ? [
    [t("reports:leave.preview.total"), result.total ?? 0],
    [t("reports:leave.preview.willImport"), result.imported],
    [t("reports:leave.preview.existing"), result.existing ?? 0],
    [t("reports:leave.preview.skippedSystem"), (result.skippedSystem ?? result.skippedSystemEmployees)?.length ?? 0],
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
