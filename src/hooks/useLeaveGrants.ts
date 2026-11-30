import i18n from "@/i18n/config";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import { LeaveGrant, LeaveGrantFormData } from "@/types/leaveGrant";
import { leaveGrantApi } from "@/services/leaveGrantApi";

export const useLeaveGrants = () => {
  const [leaveGrants, setLeaveGrants] = useState<LeaveGrant[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadLeaveGrants();
  }, []);

  const loadLeaveGrants = async () => {
    try {
      setLoading(true);
      const data = await leaveGrantApi.getLeaveGrants();
      setLeaveGrants(data);
    } catch (error) {
      console.error("Failed to load leave grants:", error);
      toast.error(i18n.t("toast:grantsLoadFailed"), {
        description: i18n.t("toast:networkHint"),
      });
    } finally {
      setLoading(false);
    }
  };

  const createLeaveGrant = async (data: LeaveGrantFormData) => {
    try {
      await leaveGrantApi.createLeaveGrant(data);
      await loadLeaveGrants();
      toast.success(i18n.t("toast:granted"), {
        description: i18n.t("toast:grantedDetail", { days: data.totalDays }),
      });
    } catch (error) {
      console.error("Failed to create leave grant:", error);
      toast.error(i18n.t("toast:grantFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
    }
  };

  const deleteLeaveGrant = async (id: number) => {
    try {
      await leaveGrantApi.deleteLeaveGrant(id);
      await loadLeaveGrants();
      toast.success(i18n.t("toast:grantDeleted"));
    } catch (error) {
      console.error("Failed to delete leave grant:", error);
      toast.error(i18n.t("toast:deleteFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
    }
  };

  return {
    leaveGrants,
    loading,
    createLeaveGrant,
    deleteLeaveGrant,
    reload: loadLeaveGrants,
  };
};
