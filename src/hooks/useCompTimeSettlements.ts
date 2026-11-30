import i18n from "@/i18n/config";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import { PendingCompTimeSettlement } from "@/types/compTime";
import { compTimeApi } from "@/services/compTimeApi";

export const useCompTimeSettlements = () => {
  const [pendingSettlements, setPendingSettlements] = useState<PendingCompTimeSettlement[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadPendingSettlements();
  }, []);

  const loadPendingSettlements = async () => {
    try {
      setLoading(true);
      const data = await compTimeApi.getPendingSettlements();
      setPendingSettlements(data);
    } catch (error) {
      console.error("Failed to load pending comp time settlements:", error);
      toast.error(i18n.t("toast:compPendingLoadFailed"), {
        description: i18n.t("toast:networkHint"),
      });
    } finally {
      setLoading(false);
    }
  };

  const settleGrant = async (id: number) => {
    try {
      const result = await compTimeApi.settleGrant(id);
      await loadPendingSettlements();
      toast.success(i18n.t("toast:settled"), {
        description: `${i18n.t("toast:compSettledDetail", { hours: result.cashOutHours })}${result.cashOutAmount != null ? i18n.t("toast:compSettledAmount", { amount: result.cashOutAmount.toLocaleString() }) : ""}${result.warning ? ` ${result.warning}` : ""}`,
        duration: 15000,
      });
    } catch (error) {
      console.error("Failed to settle comp time grant:", error);
      toast.error(i18n.t("toast:settleFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
    }
  };

  return {
    pendingSettlements,
    loading,
    settleGrant,
    reload: loadPendingSettlements,
  };
};
