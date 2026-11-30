import i18n from "@/i18n/config";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import { OvertimeApplication, OvertimeApplicationFormData } from "@/types/overtime";
import { overtimeApi } from "@/services/overtimeApi";

// year 為選填的加班紀錄年度篩選，用途同 useLeaveManagement 的 year 參數
export const useOvertimeApplications = (year?: number) => {
  const [overtimeApplications, setOvertimeApplications] = useState<OvertimeApplication[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadOvertimeApplications();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year]);

  const loadOvertimeApplications = async () => {
    try {
      setLoading(true);
      const data = await overtimeApi.getOvertimeApplications(year);
      setOvertimeApplications(data);
    } catch (error) {
      console.error("Failed to load overtime applications:", error);
      toast.error(i18n.t("toast:overtimeLoadFailed"), {
        description: i18n.t("toast:networkHint"),
      });
    } finally {
      setLoading(false);
    }
  };

  const createOvertimeApplication = async (data: OvertimeApplicationFormData) => {
    try {
      await overtimeApi.createOvertimeApplication(data);
      await loadOvertimeApplications();
      toast.success(i18n.t("toast:overtimeSubmitted"), {
        description: i18n.t("toast:overtimeSubmittedDetail"),
      });
    } catch (error) {
      console.error("Failed to create overtime application:", error);
      toast.error(i18n.t("toast:overtimeSubmitFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
    }
  };

  const updateOvertimeStatus = async (id: number, status: "approved" | "rejected", approver: string, reviewNote?: string) => {
    try {
      const updated = await overtimeApi.updateOvertimeApplicationStatus(id, status, approver, reviewNote);
      await loadOvertimeApplications();
      toast.success(i18n.t("toast:reviewUpdated"), {
        description: i18n.t(updated.status === "pending" ? "toast:stepApproved" : status === "approved" ? "toast:overtimeApproved" : "toast:overtimeRejected"),
      });
    } catch (error) {
      console.error("Failed to update overtime status:", error);
      toast.error(i18n.t("toast:reviewFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
    }
  };

  return {
    overtimeApplications,
    loading,
    createOvertimeApplication,
    updateOvertimeStatus,
    reload: loadOvertimeApplications,
  };
};
