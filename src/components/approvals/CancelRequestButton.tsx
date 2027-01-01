import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { approvalApi, ApprovalKind } from "@/services/approvalApi";

// 申請人取消自己還在等審的申請（請假、加班、補卡、公出）。只在 cancellable 時顯示；伺服器會再檢查一次
const CancelRequestButton = ({ kind, id, cancellable, onDone }: { kind: ApprovalKind; id: number; cancellable?: boolean; onDone: () => void | Promise<void> }) => {
  const { t } = useTranslation("common");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!cancellable) return null;

  const run = async () => {
    setBusy(true);
    try {
      await approvalApi.cancel(kind, id);
      toast.success(t("cancelRequest.done"));
      setOpen(false);
      await onDone();
    } catch (error) {
      toast.error(t("common.operationFailed"), { description: error instanceof Error ? error.message : undefined, duration: 8000 });
      setOpen(false);
      await onDone();   // 多半是剛好被簽核了，重新載入讓畫面回到最新狀態
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{t("cancelRequest.button")}</Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("cancelRequest.title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("cancelRequest.description")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("cancelRequest.keep")}</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); void run(); }}>{t("cancelRequest.confirm")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default CancelRequestButton;
