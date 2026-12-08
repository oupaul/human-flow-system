import { useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { LeaveImportResult } from "@/types/leaveImport";
import { leaveImportApi } from "@/services/leaveImportApi";

export const useLeaveImport = (onImported?: () => void, kind: "leave" | "overtime" = "leave") => {
  const call = (file: File, options: { dryRun?: boolean; balanceMode?: "apply" | "none" }) => (kind === "overtime" ? leaveImportApi.importOvertime(file, options) : leaveImportApi.importLeaves(file, options));
  const { t } = useTranslation(["reports", "common"]);
  const [isImporting, setIsImporting] = useState(false);

  const fail = (error: unknown) => {
    console.error("Failed to import leave records:", error);
    toast.error(t("reports:leave.toasts.importFailed"), {
      description: error instanceof Error ? error.message : t("common:common.networkErrorHint"),
    });
    return null;
  };

  // 先預覽：不寫入，回傳會新增幾筆、略過哪些
  const preview = async (file: File, balanceMode: "apply" | "none"): Promise<LeaveImportResult | null> => {
    setIsImporting(true);
    try {
      return await call(file, { dryRun: true, balanceMode });
    } catch (error) {
      return fail(error);
    } finally {
      setIsImporting(false);
    }
  };

  const importFile = async (file: File, balanceMode: "apply" | "none" = "apply"): Promise<LeaveImportResult | null> => {
    setIsImporting(true);
    try {
      const result = await call(file, { balanceMode });
      onImported?.();
      toast.success(t("reports:leave.toasts.importSuccess", { count: result.imported }));
      return result;
    } catch (error) {
      return fail(error);
    } finally {
      setIsImporting(false);
    }
  };

  return { isImporting, importFile, preview };
};
