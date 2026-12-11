import i18n from "@/i18n/config";

import { useState, useEffect } from "react";
import { toast } from "sonner";
import { LeaveType, LeaveApplication, LeaveBalance, LeaveApplicationFormData } from "@/types/leave";
import { leaveApi } from "@/services/leaveApi";
import { leavePeriodApi } from "@/services/leavePeriodApi";

// year 為選填的請假紀錄年度篩選（只影響 leaveApplications，不影響假別類型/
// 餘額）；不帶時維持原本回傳全部紀錄的行為，供「假別管理」HR 檢視全公司歷史
// 紀錄使用，「我的入口」則會帶入年度，避免年資累積後個人紀錄無止盡拉長
export const useLeaveManagement = (year?: number, options?: { applications?: boolean }) => {
  const withApplications = options?.applications !== false; // 管理端的申請列表改用篩選＋分頁查詢，這裡不再整批載入
  const [version, setVersion] = useState(0);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [leaveApplications, setLeaveApplications] = useState<LeaveApplication[]>([]);
  const [leaveBalances, setLeaveBalances] = useState<LeaveBalance[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadAllData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year]);

  const loadAllData = async () => {
    try {
      setLoading(true);
      const [types, applications, balances] = await Promise.all([
        leaveApi.getLeaveTypes(),
        withApplications ? leaveApi.getLeaveApplications(year) : Promise.resolve([] as LeaveApplication[]),
        leaveApi.getLeaveBalances(),
      ]);
      
      setLeaveTypes(types);
      setLeaveApplications(applications);
      setLeaveBalances(balances);
      setVersion((v) => v + 1);
    } catch (error) {
      console.error('Failed to load leave data:', error);
      toast.error(i18n.t("toast:leaveLoadFailed"), {
        description: i18n.t("toast:networkHint"),
      });
    } finally {
      setLoading(false);
    }
  };

  const createLeaveApplication = async (applicationData: LeaveApplicationFormData, attachment?: File) => {
    try {
      const created = await leaveApi.createLeaveApplication(applicationData);
      if (attachment) {
        try {
          await leaveApi.uploadLeaveAttachment(created.id, attachment);
        } catch (uploadError) {
          console.error('Failed to upload leave attachment:', uploadError);
          toast.error(i18n.t("toast:attachmentFailed"), {
            description: i18n.t("toast:attachmentFailedDetail"),
          });
        }
      }
      await loadAllData();
      toast.success(i18n.t("toast:leaveSubmitted"), {
        description: i18n.t("toast:leaveSubmittedDetail"),
      });
    } catch (error) {
      console.error('Failed to create leave application:', error);
      toast.error(i18n.t("toast:leaveSubmitFailed"), {
        description: i18n.t("toast:networkHint"),
      });
    }
  };

  const updateApplicationStatus = async (id: number, status: 'approved' | 'rejected', approver: string, days?: number, reviewNote?: string) => {
    try {
      const updated = await leaveApi.updateLeaveApplicationStatus(id, status, approver, days, reviewNote);
      await loadAllData();
      toast.success(i18n.t("toast:reviewUpdated"), {
        description: i18n.t(updated.status === "pending" ? "toast:stepApproved" : status === "approved" ? "toast:leaveApproved" : "toast:leaveRejected"),
      });
    } catch (error) {
      console.error('Failed to update application status:', error);
      toast.error(i18n.t("toast:reviewFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
    }
  };

  const recalculateAnnualLeave = async () => {
    try {
      const result = await leaveApi.recalculateAnnualLeave();
      await loadAllData();
      toast.success(i18n.t("toast:recalculated"), {
        description: i18n.t("toast:recalculatedDetail", { count: result.updated }),
      });
    } catch (error) {
      console.error('Failed to recalculate annual leave:', error);
      toast.error(i18n.t("toast:recalculateFailed"), {
        description: i18n.t("toast:networkHint"),
      });
    }
  };

  const adjustLeaveBalance = async (
    balance: LeaveBalance,
    updates: { annualLeaveUsed: number; annualCarriedIn: number; sickLeave: number; sickLeaveUsed: number }
  ) => {
    try {
      if (balance.activePeriodId) {
        // 只送有變動的欄位，避免沒有權限調整遞延的角色因為送出遞延欄位而整筆被拒
        const periodChanges: { usedDays?: number; carriedInDays?: number } = {};
        if (updates.annualLeaveUsed !== balance.annualLeaveUsed) periodChanges.usedDays = updates.annualLeaveUsed;
        if (updates.annualCarriedIn !== balance.annualCarriedIn) periodChanges.carriedInDays = updates.annualCarriedIn;
        if (Object.keys(periodChanges).length > 0) {
          await leavePeriodApi.adjustPeriod(balance.activePeriodId, periodChanges);
        }
      }
      await leaveApi.updateLeaveBalance(balance.employeeId, {
        sickLeave: updates.sickLeave,
        sickLeaveUsed: updates.sickLeaveUsed,
      });
      await loadAllData();
      toast.success(i18n.t("toast:balanceAdjusted"));
    } catch (error) {
      console.error('Failed to adjust leave balance:', error);
      toast.error(i18n.t("toast:balanceAdjustFailed"), {
        description: error instanceof Error ? error.message : i18n.t("toast:networkHint"),
      });
    }
  };

  return {
    leaveTypes,
    leaveApplications,
    leaveBalances,
    version,
    loading,
    createLeaveApplication,
    updateApplicationStatus,
    recalculateAnnualLeave,
    adjustLeaveBalance,
    loadAllData,
  };
};
