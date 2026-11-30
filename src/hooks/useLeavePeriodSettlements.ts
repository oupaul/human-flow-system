import i18n from "@/i18n/config";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import { PendingLeavePeriodSettlement } from "@/types/leavePeriod";
import { leavePeriodApi } from "@/services/leavePeriodApi";

export const useLeavePeriodSettlements = () => {
  const [pendingSettlements, setPendingSettlements] = useState<PendingLeavePeriodSettlement[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadPendingSettlements();
  }, []);

  const loadPendingSettlements = async () => {
    try {
      setLoading(true);
      const data = await leavePeriodApi.getPendingSettlements();
      setPendingSettlements(data);
    } catch (error) {
      console.error("Failed to load pending leave period settlements:", error);
      toast.error(i18n.t("toast:periodsLoadFailed"), {
        description: i18n.t("toast:networkHint"),
      });
    } finally {
      setLoading(false);
    }
  };

  const settlePeriod = async (id: number, carryOverDays: number) => {
    try {
      const result = await leavePeriodApi.settlePeriod(id, carryOverDays);
      await loadPendingSettlements();
      toast.success(i18n.t("toast:settled"), {
        description: `${i18n.t("toast:periodSettledDetail", { days: result.cashOutDays })}${result.cashOutAmount != null ? i18n.t("toast:periodSettledAmount", { amount: result.cashOutAmount.toLocaleString() }) : ""}${i18n.t("toast:periodSettledCarried", { days: result.carriedOutDays })}${result.warning ? ` ${result.warning}` : ""}`,
        duration: 15000,
      });
    } catch (error) {
      console.error("Failed to settle leave period:", error);
      toast.error(i18n.t("toast:settleFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
    }
  };

  return {
    pendingSettlements,
    loading,
    settlePeriod,
    reload: loadPendingSettlements,
  };
};
